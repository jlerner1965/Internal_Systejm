import { Hono } from 'hono';
import { get, all, run, blobBytes } from '../db.js';
import { requireRole } from '../auth.js';
import { badReq, isStr, isPos, isDate, isId, today, addDays, businessDate, readBody, billingAddress } from '../validate.js';
import * as svc from '../services.js';
import * as notify from '../notify.js';
import * as deletion from '../deletion.js';

// Samples program: sales steps (request, follow-ups, close) are open to every
// signed-in user; approve/reject and pull/ship are manager+ — the operations
// tier. Every status rule lives in services.js, not here and not in the UI.
// Mirrors server/src/routes/samples.js.
const router = new Hono();

const DETAIL_SQL = `
  SELECT s.*, c.name AS customer_name, c.pipeline_stage AS account_stage,
         ct.name AS contact_name, ct.email AS contact_email, ct.phone AS contact_phone,
         m.name AS mineral_name, m.code AS mineral_code, m.grade AS mineral_grade, m.unit AS mineral_unit, m.standard_grade,
         w.name AS warehouse_name, o.order_number,
         uc.full_name AS created_by_name, ua.full_name AS approved_by_name,
         up.full_name AS pulled_by_name, us.full_name AS shipped_by_name, ux.full_name AS closed_by_name
  FROM samples s
  JOIN customers c ON c.id = s.customer_id
  JOIN minerals m ON m.id = s.mineral_id
  LEFT JOIN contacts ct ON ct.id = s.contact_id
  LEFT JOIN warehouses w ON w.id = s.warehouse_id
  LEFT JOIN orders o ON o.id = s.order_id
  LEFT JOIN users uc ON uc.id = s.created_by
  LEFT JOIN users ua ON ua.id = s.approved_by
  LEFT JOIN users up ON up.id = s.pulled_by
  LEFT JOIN users us ON us.id = s.shipped_by
  LEFT JOIN users ux ON ux.id = s.closed_by`;

const fullRow = (id) => get(`${DETAIL_SQL} WHERE s.id = ?`, id);

const withFlags = (sample) => ({ ...sample, ...svc.sampleFlags(sample) });

async function detail(id) {
  const sample = await fullRow(id);
  if (!sample) return null;
  const followups = await all(
    `SELECT f.*, u.full_name AS created_by_name FROM sample_followups f
     LEFT JOIN users u ON u.id = f.created_by WHERE f.sample_id = ? ORDER BY f.date DESC, f.id DESC`,
    id
  );
  const documents = await all(
    `SELECT d.id, d.doc_type, d.filename, d.mime, d.size, d.created_at, u.full_name AS uploaded_by_name
     FROM sample_documents d JOIN users u ON u.id = d.uploaded_by WHERE d.sample_id = ? ORDER BY d.id`,
    id
  );
  return { ...withFlags(sample), followups, documents };
}

router.get('/meta', (c) =>
  c.json({
    outcomes: svc.SAMPLE_OUTCOMES,
    rejection_reasons: svc.SAMPLE_REJECTION_REASONS,
    segments: svc.SAMPLE_SEGMENTS,
    followup_methods: svc.SAMPLE_FOLLOWUP_METHODS,
    auto_approve_max_lb: svc.SAMPLE_AUTO_APPROVE_MAX_LB,
    followup_days: svc.SAMPLE_FOLLOWUP_DAYS,
    followup_ladder_days: svc.SAMPLE_FOLLOWUP_LADDER_DAYS,
    feedback_days: svc.SAMPLE_FEEDBACK_DAYS,
    overdue_rules: svc.SAMPLE_OVERDUE_RULES,
    pipeline_stages: svc.PIPELINE_STAGES,
  })
);

// Everything the dashboard needs in one call: the open pipeline, the four
// attention lists, and the cohort funnel (samples requested in a month →
// how many of them ever shipped → how many converted, whenever that happened).
router.get('/metrics', async (c) => {
  const rows = (await all(`${DETAIL_SQL} ORDER BY s.id`)).map(withFlags);
  const pick = (s) => ({
    id: s.id, sample_no: s.sample_no, customer_name: s.customer_name, mineral_name: s.mineral_name,
    status: s.status, quantity_lb: s.quantity_lb, created_at: s.created_at,
    shipped_at: s.shipped_at, next_followup_at: s.next_followup_at,
    overdue: s.overdue, overdueReason: s.overdueReason, stale: s.stale,
  });

  const pipeline = { requested: 0, approved: 0, pulled: 0, shipped: 0 };
  for (const s of rows) if (pipeline[s.status] !== undefined) pipeline[s.status] += 1;

  const todayISO = today();
  const weekEndISO = addDays(todayISO, 6);
  const dayMs = 86400000;

  const overdue = rows.filter((s) => s.overdue).map(pick);
  const staleShipped = rows
    .filter((s) => s.stale)
    .map((s) => ({ ...pick(s), days_shipped: Math.round((Date.parse(`${todayISO}T00:00:00Z`) - Date.parse(`${s.shipped_at}T00:00:00Z`)) / dayMs) }));
  const followupsDue = rows
    .filter((s) => s.status === 'shipped' && s.next_followup_at && s.next_followup_at <= weekEndISO)
    .sort((a, b) => (a.next_followup_at < b.next_followup_at ? -1 : 1))
    .map(pick);

  // ?month=YYYY-MM ends the six-month funnel window at that month (default:
  // the current month). Attention lists are always current state.
  const months = [];
  const monthParam = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(c.req.query('month'))) ? String(c.req.query('month')) : null;
  const [endYear, endMonth] = (monthParam || todayISO.slice(0, 7)).split('-').map(Number);
  for (let i = 5; i >= 0; i--) {
    months.push(new Date(Date.UTC(endYear, endMonth - 1 - i, 1)).toISOString().slice(0, 7));
  }
  // Converted = a trial order came out of the cohort — the sample-to-order
  // KPI. Spec approvals advance the account's pipeline stage instead.
  const funnel = months.map((month) => {
    const cohort = rows.filter((s) => businessDate(s.created_at).slice(0, 7) === month);
    return {
      month,
      requested: cohort.length,
      shipped: cohort.filter((s) => s.shipped_at).length,
      converted: cohort.filter((s) => s.outcome === 'trial_order').length,
    };
  });

  return c.json({ pipeline, overdue, staleShipped, followupsDue, funnel });
});

router.get('/', async (c) => {
  const clauses = [];
  const params = [];
  if (c.req.query('status')) {
    clauses.push('s.status = ?');
    params.push(String(c.req.query('status')));
  }
  if (c.req.query('customer_id')) {
    clauses.push('s.customer_id = ?');
    params.push(Number(c.req.query('customer_id')));
  }
  if (c.req.query('mineral_id')) {
    clauses.push('s.mineral_id = ?');
    params.push(Number(c.req.query('mineral_id')));
  }
  if (c.req.query('segment')) {
    clauses.push('s.segment = ?');
    params.push(String(c.req.query('segment')));
  }
  if (c.req.query('owner')) {
    clauses.push('s.created_by = ?');
    params.push(Number(c.req.query('owner')));
  }
  if (c.req.query('site')) {
    clauses.push('s.site_code = ?');
    params.push(String(c.req.query('site')));
  }
  if (isStr(c.req.query('q'))) {
    clauses.push('(s.sample_no LIKE ? OR c.name LIKE ?)');
    const like = `%${c.req.query('q').trim()}%`;
    params.push(like, like);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = (
    await all(
      `${DETAIL_SQL} ${where}
       ORDER BY CASE s.status WHEN 'requested' THEN 0 WHEN 'approved' THEN 1 WHEN 'pulled' THEN 2 WHEN 'shipped' THEN 3 ELSE 4 END,
                s.created_at DESC, s.id DESC
       LIMIT 500`,
      ...params
    )
  ).map(withFlags);
  return c.json(c.req.query('overdue') === '1' ? rows.filter((r) => r.overdue) : rows);
});

router.get('/:id', async (c) => {
  const row = await detail(Number(c.req.param('id')));
  if (!row) return c.json({ error: 'Sample not found' }, 404);
  return c.json(row);
});

router.get('/:id/documents/:docId', async (c) => {
  const row = await get(
    'SELECT filename, mime, data FROM sample_documents WHERE id = ? AND sample_id = ?',
    Number(c.req.param('docId')), Number(c.req.param('id'))
  );
  if (!row) return c.json({ error: 'Document not found' }, 404);
  return new Response(blobBytes(row.data), {
    headers: {
      'Content-Type': row.mime,
      'Content-Disposition': `inline; filename="${row.filename.replace(/"/g, '')}"`,
      'Cache-Control': 'private, max-age=300',
    },
  });
});

// Documents on a sample (COA, spec sheet, SDS) follow the attachments
// pattern: small blobs in the same D1 database, base64 over JSON, photos
// downscaled client-side. The COA is what the ship gate checks; once the
// sample has shipped, its documents are part of the record and cannot be
// removed.
const DOC_TYPES = ['coa', 'spec_sheet', 'sds', 'other'];
const DOC_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
// 800 KB, and the client compresses to the same number — see MAX_BYTES in
// client/src/components/Attachments.jsx. If the two ever disagree the
// compressor targets a size the server refuses, which reads to the user as a
// photo that simply will not upload. A test holds them together.
const DOC_MAX_BYTES = 800 * 1024;
const DOC_MAX_PER_SAMPLE = 10;

const cleanName = (name) =>
  String(name || 'document').split(/[\\/]/).pop().slice(0, 120) || 'document';

function decodeBase64(b64) {
  let bin;
  try {
    bin = atob(String(b64));
  } catch {
    throw badReq('File data is not valid base64');
  }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

router.post('/:id/documents', async (c) => {
  const id = Number(c.req.param('id'));
  const sample = await get('SELECT * FROM samples WHERE id = ?', id);
  if (!sample) return c.json({ error: 'Sample not found' }, 404);
  if (['rejected', 'closed'].includes(sample.status)) {
    return c.json({ error: `Documents cannot be added to a ${sample.status} sample` }, 409);
  }
  const b = await readBody(c);
  if (!DOC_TYPES.includes(b.doc_type)) throw badReq('Document type must be coa, spec_sheet, sds or other');
  if (!DOC_MIMES.includes(b.mime)) throw badReq('Only photos (JPEG/PNG/WebP) and PDFs can be attached');
  const bytes = decodeBase64(b.data_base64);
  if (bytes.length < 1) throw badReq('The file is empty');
  if (bytes.length > DOC_MAX_BYTES) {
    throw badReq(`File is too large (${Math.round(bytes.length / 1024)} KB — the limit is ${Math.round(DOC_MAX_BYTES / 1024)} KB). Photos are compressed automatically; for a large PDF, photograph the pages instead.`);
  }
  const count = (await get('SELECT COUNT(*) AS c FROM sample_documents WHERE sample_id = ?', id)).c;
  if (count >= DOC_MAX_PER_SAMPLE) throw badReq(`No more than ${DOC_MAX_PER_SAMPLE} documents per sample`);
  const r = await run(
    'INSERT INTO sample_documents (sample_id, doc_type, filename, mime, size, data, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
    id, b.doc_type, cleanName(b.filename), b.mime, bytes.length, bytes, c.get('user').id
  );
  const created = await get(
    `SELECT d.id, d.doc_type, d.filename, d.mime, d.size, d.created_at, u.full_name AS uploaded_by_name
     FROM sample_documents d JOIN users u ON u.id = d.uploaded_by WHERE d.id = ?`,
    Number(r.lastInsertRowid)
  );
  return c.json(created, 201);
});

router.delete('/:id/documents/:docId', requireRole('admin'), async (c) => {
  const id = Number(c.req.param('id'));
  const doc = await get('SELECT * FROM sample_documents WHERE id = ? AND sample_id = ?', Number(c.req.param('docId')), id);
  if (!doc) return c.json({ error: 'Document not found' }, 404);
  const sample = await get('SELECT status FROM samples WHERE id = ?', id);
  if (['shipped', 'closed'].includes(sample.status)) {
    return c.json({ error: 'Documents on a shipped sample are part of the record and cannot be removed' }, 409);
  }
  await run('DELETE FROM sample_documents WHERE id = ?', doc.id);
  return c.json({ ok: true });
});

async function requireSiteCode(raw) {
  const code = isStr(raw) ? raw.trim() : 'CA-STK-01';
  if (!(await get('SELECT id FROM mine_sites WHERE code = ?', code))) {
    throw badReq(`Unknown site code ${code} — every sample must carry the code of an existing site`);
  }
  return code;
}

router.post('/', async (c) => {
  const b = await readBody(c);
  if (!isId(b.mineral_id) || !(await get('SELECT id FROM minerals WHERE id = ?', b.mineral_id))) throw badReq('Unknown product');
  if (!isPos(b.quantity_lb)) throw badReq('Quantity (lb) must be greater than 0');
  if (!isStr(b.purpose)) throw badReq('What the customer will evaluate is required — it drives the follow-up conversation');
  if (isStr(b.segment) && !svc.SAMPLE_SEGMENTS.includes(b.segment)) {
    throw badReq(`Segment must be one of: ${svc.SAMPLE_SEGMENTS.join(', ')}`);
  }
  const site_code = await requireSiteCode(b.site_code);

  const newAccount = b.new_account && isStr(b.new_account.name) ? b.new_account : null;
  if (!newAccount) {
    if (!isId(b.customer_id) || !(await get('SELECT id FROM customers WHERE id = ?', b.customer_id))) {
      throw badReq('Pick an account or create a new one');
    }
  } else if (b.customer_id) {
    throw badReq('Pick an existing account or create a new one — not both');
  }
  let contact_id = null;
  if (b.contact_id != null && b.contact_id !== '') {
    if (newAccount) throw badReq('A new account has no contacts yet — add the contact inline instead');
    if (!isId(b.contact_id) || !(await get('SELECT id FROM contacts WHERE id = ? AND customer_id = ?', b.contact_id, b.customer_id))) {
      throw badReq('That contact does not belong to the selected account');
    }
    contact_id = b.contact_id;
  }
  const newContact = b.new_contact && isStr(b.new_contact.name) ? b.new_contact : null;
  if (contact_id && newContact) throw badReq('Pick an existing contact or add a new one — not both');
  const newAddress = newAccount ? billingAddress(newAccount.address) : undefined;

  let id;
  try {
    id = await svc.createSample(
      {
        customer_id: newAccount ? null : b.customer_id,
        new_account: newAccount && {
          name: newAccount.name.trim(),
          contact_name: newAccount.contact_name?.trim(),
          email: newAccount.email?.trim(),
          phone: newAccount.phone?.trim(),
          country: newAccount.country?.trim(),
          address: newAddress,
          notes: newAccount.notes?.trim(),
        },
        contact_id,
        new_contact: newContact && {
          name: newContact.name.trim(),
          title: newContact.title?.trim(),
          email: newContact.email?.trim(),
          phone: newContact.phone?.trim(),
        },
        mineral_id: b.mineral_id,
        segment: isStr(b.segment) ? b.segment : 'other',
        quantity_lb: b.quantity_lb,
        purpose: b.purpose.trim(),
        ship_to: isStr(b.ship_to) ? b.ship_to.trim() : null,
        site_code,
        notes: isStr(b.notes) ? b.notes.trim() : null,
      },
      c.get('user').id
    );
  } catch (err) {
    if (/UNIQUE constraint/.test(String(err?.message))) {
      return c.json({ error: 'An account with that name already exists — pick it from the list instead' }, 409);
    }
    throw err;
  }
  const made = await detail(id);
  const user = c.get('user');
  await notify.raise('sample.requested', {
    ref: { type: 'sample', id },
    subject: `Sample request: ${made.customer_name}, ${made.quantity_lb} lb ${made.mineral_name}`,
    body: `${user.full_name} requested ${made.quantity_lb} lb of ${made.mineral_name} for ${made.customer_name} (${made.sample_no}).\n`
      + `Evaluating: ${made.purpose}\n`
      + (made.status === 'requested' ? 'It needs a manager to approve or decline it.' : 'It was approved automatically (a standard grade, 50 lb or under).')
      + `\n\nOpen it: ${notify.link('/samples?status=' + made.status)}`,
  });
  return c.json(made, 201);
});

router.post('/:id/approve', requireRole('manager'), async (c) => {
  const id = Number(c.req.param('id'));
  await svc.decideSample(id, c.get('user'), 'approved');
  return c.json(await detail(id));
});

router.post('/:id/reject', requireRole('manager'), async (c) => {
  const id = Number(c.req.param('id'));
  const b = await readBody(c);
  await svc.decideSample(id, c.get('user'), 'rejected', b?.reason);
  return c.json(await detail(id));
});

router.post('/:id/pull', requireRole('manager'), async (c) => {
  const id = Number(c.req.param('id'));
  const b = await readBody(c);
  // The warehouse is optional — a note of where it came from, nothing more.
  if (b.warehouse_id != null && (!isId(b.warehouse_id) || !(await get('SELECT id FROM warehouses WHERE id = ?', b.warehouse_id)))) throw badReq('Unknown warehouse');
  if (b.date != null && !isDate(b.date)) throw badReq('Date must be YYYY-MM-DD');
  await svc.pullSample(id, { warehouse_id: b.warehouse_id ?? null, lot_no: b.lot_no, date: b.date || today() }, c.get('user').id);
  return c.json(await detail(id));
});

router.post('/:id/ship', requireRole('manager'), async (c) => {
  const id = Number(c.req.param('id'));
  const b = await readBody(c);
  if (b.date != null && !isDate(b.date)) throw badReq('Date must be YYYY-MM-DD');
  await svc.shipSample(
    id,
    {
      ship_to: isStr(b.ship_to) ? b.ship_to : null,
      carrier: isStr(b.carrier) ? b.carrier.trim() : null,
      tracking_number: b.tracking_number,
      date: b.date || today(),
    },
    c.get('user').id
  );
  return c.json(await detail(id));
});

router.post('/:id/close', async (c) => {
  const id = Number(c.req.param('id'));
  const b = await readBody(c);
  if (b.date != null && !isDate(b.date)) throw badReq('Date must be YYYY-MM-DD');
  if (b.order_id != null && b.order_id !== '' && !isId(b.order_id)) throw badReq('Linked order must be a valid order');
  await svc.closeSample(
    id,
    {
      outcome: b.outcome,
      rejection_reason: isStr(b.rejection_reason) ? b.rejection_reason : null,
      outcome_notes: isStr(b.outcome_notes) ? b.outcome_notes.trim() : null,
      order_id: isId(b.order_id) ? b.order_id : null,
      date: b.date || today(),
    },
    c.get('user').id
  );
  return c.json(await detail(id));
});

// Delivered on, and feedback expected by: anyone following the sample up.
router.post('/:id/delivery', async (c) => {
  const id = Number(c.req.param('id'));
  const b = await readBody(c);
  const date = (v, label) => {
    if (v == null || v === '') return null;
    if (!isDate(v)) throw badReq(`${label} must be YYYY-MM-DD`);
    return v;
  };
  await svc.setSampleDelivery(id, { delivered_at: date(b.delivered_at, 'Delivered on'), feedback_due_at: date(b.feedback_due_at, 'Feedback expected by') });
  return c.json(await detail(id));
});

router.post('/:id/followups', async (c) => {
  const id = Number(c.req.param('id'));
  const b = await readBody(c);
  if (b.date != null && !isDate(b.date)) throw badReq('Date must be YYYY-MM-DD');
  if (!isStr(b.summary)) throw badReq('A short summary of the conversation is required');
  if (b.next_followup_at != null && b.next_followup_at !== '' && !isDate(b.next_followup_at)) {
    throw badReq('Next follow-up must be YYYY-MM-DD (or empty for no further follow-up)');
  }
  await svc.logSampleFollowup(
    id,
    {
      date: b.date || today(),
      method: b.method || 'call',
      summary: b.summary,
      next_followup_at: isStr(b.next_followup_at) ? b.next_followup_at : null,
    },
    c.get('user').id
  );
  return c.json(await detail(id));
});

// An admin deletes a sample whatever its status; a copy of it, its COAs and
// follow-ups is kept in deleted_records (deletion.js).
router.delete('/:id', requireRole('admin'), async (c) => {
  const b = await c.req.json().catch(() => ({}));
  return c.json({ ok: true, ...(await deletion.remove('sample', Number(c.req.param('id')), c.get('user').id, b?.reason)) });
});

export default router;
