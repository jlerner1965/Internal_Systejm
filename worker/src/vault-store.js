// Object storage for document bytes, on R2.
//
// D1 holds the index (document_files); the bytes live here. A presentation or a
// scanned contract has no business in a database row, and R2 has no per-object
// size problem the way D1 does.
//
// Keys are never reused. A superseded version keeps its own object, so a link
// to version 2 still returns version 2 after version 3 lands.
import { currentEnv } from './db.js';
import { ApiError } from './services.js';

const bucket = () => {
  const b = currentEnv().VAULT;
  if (!b) {
    // A misconfiguration, not a bug: say which binding and how to fix it, and
    // say it in the response rather than burying it in a 500. Everything else
    // in the system keeps working.
    throw new ApiError(503,
      'Document storage is not configured: the VAULT R2 binding is missing. ' +
      'Create the bucket with "wrangler r2 bucket create aragocor-documents" and redeploy.');
  }
  return b;
};

/** Where a version of a document's file lives. Stable, unique, never reused. */
export function objectKey(documentId, version, format) {
  return `documents/${documentId}/v${version}.${format}`;
}

export async function put(key, bytes, { contentType, filename } = {}) {
  await bucket().put(key, bytes, {
    httpMetadata: {
      contentType: contentType || 'application/octet-stream',
      // The name the file should carry when someone saves it, not the key.
      contentDisposition: filename ? `inline; filename="${filename.replace(/"/g, '')}"` : undefined,
    },
  });
  return key;
}

/** The object, or null when the index and the bucket disagree. */
export async function get(key) {
  const obj = await bucket().get(key);
  if (!obj) return null;
  return { body: obj.body, size: obj.size, contentType: obj.httpMetadata?.contentType };
}

export async function remove(key) {
  await bucket().delete(key);
}

export const isConfigured = () => !!currentEnv().VAULT;
