import { useRef, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLoad, Badge } from './ui.jsx';
import { personName } from '../format.js';

// Documents on an expense or invoice, and on a sample: receipt photos, COAs and
// PDFs. These stay in the system database — they are small evidence sitting next
// to the record they support, inside the same point-in-time recovery (policy §5).
// Generated documents and vault files went to object storage; these did not.
//
// Because they stay in a database row they are capped, and photos are downscaled
// here before upload so a phone camera shot fits rather than being rejected.
// This number must match MAX_BYTES on the server routes — a compressor aiming at
// a size the server refuses reads to the user as a photo that will not upload.
export const MAX_BYTES = 800 * 1024;

function downscale(file, maxDim, quality) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not read the image'))), 'image/jpeg', quality);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read the image'));
    };
    img.src = url;
  });
}

export async function toBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

export async function prepareFile(file) {
  if (file.type === 'application/pdf') {
    if (file.size > MAX_BYTES) {
      throw new Error(`${file.name} is too large (${Math.round(file.size / 1024)} KB — limit ${Math.round(MAX_BYTES / 1024)} KB). Photograph the pages instead.`);
    }
    return { blob: file, mime: 'application/pdf', filename: file.name };
  }
  if (!/^image\//.test(file.type)) {
    throw new Error(`${file.name}: only photos and PDFs can be attached`);
  }
  for (const [dim, q] of [[1600, 0.82], [1200, 0.7], [900, 0.6]]) {
    const blob = await downscale(file, dim, q);
    if (blob.size <= MAX_BYTES) {
      return { blob, mime: 'image/jpeg', filename: file.name.replace(/\.[^.]+$/, '') + '.jpg' };
    }
  }
  throw new Error(`${file.name}: could not compress under the size limit`);
}

export async function uploadDocument(parentType, parentId, file) {
  const prepared = await prepareFile(file);
  return api(`/attachments/${parentType}/${parentId}`, {
    method: 'POST',
    body: { filename: prepared.filename, mime: prepared.mime, data_base64: await toBase64(prepared.blob) },
  });
}

const fmtKB = (n) => `${Math.max(1, Math.round(n / 1024))} KB`;

// canAttach mirrors the server's rule (routes/attachments.js): staff attach to
// their own expenses only, and files on an invoice are a manager's.
export default function Attachments({ parentType, parentId, locked = false, canAttach = true }) {
  const { can } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const inputRef = useRef(null);
  const { data: files, reload } = useLoad(
    () => api(`/attachments/${parentType}/${parentId}`),
    [parentType, parentId]
  );

  const onPick = async (e) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (!picked.length) return;
    setBusy(true);
    setError(null);
    for (const file of picked) {
      try {
        await uploadDocument(parentType, parentId, file);
      } catch (err) {
        setError(err.message);
        break;
      }
    }
    setBusy(false);
    reload();
  };

  const remove = async (id) => {
    setError(null);
    try {
      await api(`/attachments/${id}`, { method: 'DELETE' });
      reload();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <>
      <div className="section-label">
        Attachments{' '}
        {canAttach && (
          <label className="btn small" style={{ marginLeft: 8, cursor: 'pointer' }}>
            {busy ? 'Uploading…' : '+ Attach photo / PDF'}
            <input
              ref={inputRef} type="file" multiple accept="image/*,application/pdf"
              style={{ display: 'none' }} onChange={onPick} disabled={busy}
            />
          </label>
        )}
      </div>
      {error && <div className="form-error">{error}</div>}
      {(files || []).length === 0 ? (
        <div className="dim" style={{ fontSize: 12.5, marginBottom: 10 }}>
          Nothing attached yet. Attach a photo or PDF.
        </div>
      ) : (
        <ul className="mini-list" style={{ marginBottom: 12 }}>
          {(files || []).map((f) => (
            <li key={f.id}>
              <div className="who">
                <div className="t">
                  <a href={`/api/attachments/file/${f.id}`} target="_blank" rel="noreferrer">{f.filename}</a>
                </div>
                <div className="s">{fmtKB(f.size)} · {personName(f.uploaded_by_name)}</div>
              </div>
              <span>
                <Badge kind={f.mime === 'application/pdf' ? 'muted' : 'ok'}>{f.mime === 'application/pdf' ? 'PDF' : 'photo'}</Badge>{' '}
                {can('admin') && !locked && (
                  <button className="icon-btn" title="Remove attachment" onClick={() => remove(f.id)}>✕</button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
