// Search everything: one box, at the top of every page, that finds a company,
// a document or quote, a sample, a file, a link or a domain by any word in it
// and takes the person to it. Each group is capped so the answer stays a
// short list, not a report. Mirrored for the Worker in worker/src/routes/search.js.
const express = require('express');
const { all } = require('../db');

const router = express.Router();
const LIMIT = 6;

// LIKE with the person's own % and _ taken literally.
const like = (q) => `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;

const STAGE = { prospect: 'Lead', sampling: 'Sampling', spec_approved: 'Spec approved', customer: 'Customer' };
const DOC_LABEL = { invoice: 'Invoice', quote: 'Quote', purchase_order: 'Purchase order', sample_dispatch: 'Sample dispatch', tds: 'TDS', presentation: 'Presentation', letter: 'Letter', uploaded: 'File' };

// The queries, one per group, each returning rows with the fields `shape`
// turns into an item. Shared word for word with the Worker.
const GROUPS = [
  {
    kind: 'company', label: 'Leads & customers',
    sql: `SELECT c.id, c.name, c.contact_name, c.pipeline_stage, l.closed_reason
            FROM customers c LEFT JOIN lead_details l ON l.customer_id = c.id
           WHERE c.name LIKE ? ESCAPE '\\' OR c.contact_name LIKE ? ESCAPE '\\' OR c.email LIKE ? ESCAPE '\\'
           ORDER BY c.name LIMIT ${LIMIT}`,
    params: 3,
    shape: (r) => ({ id: r.id, title: r.name, sub: [r.contact_name, r.closed_reason ? 'not a fit' : STAGE[r.pipeline_stage] || 'Lead'].filter(Boolean).join(' · '), to: `/customers?open=${r.id}` }),
  },
  {
    kind: 'document', label: 'Documents & quotes',
    sql: `SELECT d.id, d.doc_number, d.title, d.doc_type, d.status, cu.name AS customer
            FROM documents d LEFT JOIN customers cu ON d.linked_type = 'customer' AND cu.id = d.linked_id
           WHERE d.status <> 'void' AND NOT EXISTS (SELECT 1 FROM asset_files f WHERE f.document_id = d.id) -- a shelved file is under Files
             AND (d.doc_number LIKE ? ESCAPE '\\' OR d.title LIKE ? ESCAPE '\\' OR cu.name LIKE ? ESCAPE '\\')
           ORDER BY d.id DESC LIMIT ${LIMIT}`,
    params: 3,
    shape: (r) => ({
      id: r.id, title: r.doc_number ? `${r.doc_number} — ${r.title}` : r.title,
      sub: [DOC_LABEL[r.doc_type] || r.doc_type, r.customer, r.status === 'draft' ? 'draft' : null].filter(Boolean).join(' · '),
      to: r.doc_type === 'quote' ? `/quotes?q=${encodeURIComponent(r.doc_number || r.title)}` : `/documents?q=${encodeURIComponent(r.doc_number || r.title)}`,
    }),
  },
  {
    kind: 'sample', label: 'Samples',
    sql: `SELECT s.id, s.sample_no, s.status, s.quantity_lb, cu.name AS customer, m.name AS mineral
            FROM samples s JOIN customers cu ON cu.id = s.customer_id JOIN minerals m ON m.id = s.mineral_id
           WHERE s.sample_no LIKE ? ESCAPE '\\' OR cu.name LIKE ? ESCAPE '\\' OR s.purpose LIKE ? ESCAPE '\\'
           ORDER BY s.id DESC LIMIT ${LIMIT}`,
    params: 3,
    shape: (r) => ({ id: r.id, title: `${r.sample_no} — ${r.customer}`, sub: `${r.mineral} · ${r.quantity_lb} lb · ${r.status}`, to: `/samples?q=${encodeURIComponent(r.sample_no)}` }),
  },
  {
    kind: 'file', label: 'Files',
    sql: `SELECT f.id, f.title, f.shelf, f.tags, d.file_format
            FROM asset_files f JOIN documents d ON d.id = f.document_id
           WHERE f.title LIKE ? ESCAPE '\\' OR f.tags LIKE ? ESCAPE '\\' OR f.shelf LIKE ? ESCAPE '\\' OR f.notes LIKE ? ESCAPE '\\'
           ORDER BY f.title LIMIT ${LIMIT}`,
    params: 4,
    shape: (r) => ({ id: r.id, title: r.title, sub: `${r.shelf} · ${String(r.file_format || '').toUpperCase()}`, to: `/assets?q=${encodeURIComponent(r.title)}` }),
  },
  {
    kind: 'link', label: 'Links',
    sql: `SELECT id, title, url, category FROM asset_links
           WHERE title LIKE ? ESCAPE '\\' OR url LIKE ? ESCAPE '\\' OR category LIKE ? ESCAPE '\\' OR notes LIKE ? ESCAPE '\\'
           ORDER BY title LIMIT ${LIMIT}`,
    params: 4,
    shape: (r) => ({ id: r.id, title: r.title, sub: r.category, to: `/assets?q=${encodeURIComponent(r.title)}`, href: r.url }),
  },
  {
    kind: 'domain', label: 'Domains',
    sql: `SELECT id, domain, purpose FROM domains WHERE domain LIKE ? ESCAPE '\\' OR purpose LIKE ? ESCAPE '\\' ORDER BY domain LIMIT ${LIMIT}`,
    params: 2,
    shape: (r) => ({ id: r.id, title: r.domain, sub: r.purpose, to: `/assets?q=${encodeURIComponent(r.domain)}` }),
  },
  {
    kind: 'expense', label: 'Spend',
    sql: `SELECT id, date, vendor, purpose, amount FROM expenses
           WHERE status <> 'draft' AND (vendor LIKE ? ESCAPE '\\' OR purpose LIKE ? ESCAPE '\\')
           ORDER BY date DESC LIMIT ${LIMIT}`,
    params: 2,
    shape: (r) => ({ id: r.id, title: `${r.vendor} — $${Number(r.amount).toFixed(2)}`, sub: [r.date, r.purpose].filter(Boolean).join(' · '), to: `/expenses?q=${encodeURIComponent(r.vendor)}` }),
  },
  {
    kind: 'task', label: 'Tasks',
    sql: `SELECT t.id, t.title, t.due_on, t.done_at, u.full_name AS assignee FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
           WHERE t.title LIKE ? ESCAPE '\\' OR t.notes LIKE ? ESCAPE '\\'
           ORDER BY (t.done_at IS NOT NULL), t.id DESC LIMIT ${LIMIT}`,
    params: 2,
    shape: (r) => ({ id: r.id, title: r.title, sub: [r.assignee, r.done_at ? 'done' : r.due_on ? `due ${r.due_on}` : null].filter(Boolean).join(' · '), to: `/tasks?open=${r.id}` }),
  },
];

function search(q) {
  const needle = like(q);
  const groups = [];
  for (const g of GROUPS) {
    const items = all(g.sql, ...Array(g.params).fill(needle)).map(g.shape);
    if (items.length) groups.push({ kind: g.kind, label: g.label, items });
  }
  return groups;
}

router.get('/', (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json([]);
  res.json(search(q));
});

module.exports = router;
module.exports.GROUPS = GROUPS;
module.exports.like = like;
