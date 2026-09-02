// Object storage for document bytes, on the Express deployment.
//
// The Cloudflare deployment puts these in R2; there is no R2 here, so they go
// on the same persistent volume as the database (DATA_DIR, the Render disk or
// the Docker /data mount). Same keys, same interface — what differs is only
// where the bytes land, which is the point of keeping the index separate.
const fs = require('node:fs');
const path = require('node:path');
const { DATA_DIR } = require('./db');

const ROOT = path.join(DATA_DIR, 'documents');

/** Where a version of a document's file lives. Stable, unique, never reused. */
function objectKey(documentId, version, format) {
  return `documents/${documentId}/v${version}.${format}`;
}

// A key is repo-controlled, never user input — but it ends up as a path, so it
// is checked rather than trusted.
function resolve(key) {
  const full = path.resolve(ROOT, String(key).replace(/^documents\//, ''));
  if (!full.startsWith(path.resolve(ROOT) + path.sep)) {
    throw new Error(`Refusing to resolve an object key outside the store: ${key}`);
  }
  return full;
}

function put(key, bytes) {
  const full = resolve(key);
  try {
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, bytes);
  } catch (err) {
    // A full or read-only volume is a misconfiguration too, and deserves to be
    // named rather than surfaced as a generic failure.
    const e = new Error(`Could not write to the document store at ${ROOT}: ${err.message}`);
    e.status = 503;
    throw e;
  }
  return key;
}

/** The object, or null when the index and the store disagree. */
function get(key) {
  let full;
  try {
    full = resolve(key);
  } catch {
    return null;
  }
  if (!fs.existsSync(full)) return null;
  const bytes = fs.readFileSync(full);
  return { bytes, size: bytes.length };
}

function remove(key) {
  try {
    fs.rmSync(resolve(key), { force: true });
  } catch { /* already gone */ }
}

const isConfigured = () => true;

module.exports = { objectKey, put, get, remove, isConfigured, ROOT };
