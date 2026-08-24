const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const { db, DATA_DIR } = require('../db');
const { requireRole } = require('../auth');

const router = express.Router();

// Streams a consistent snapshot of the database (safe while the app is live —
// VACUUM INTO produces a clean copy even in WAL mode). Admin only.
router.get('/', requireRole('admin'), (req, res) => {
  const stamp = new Date().toISOString().slice(0, 10);
  const tmp = path.join(DATA_DIR, `backup-tmp-${process.pid}-${Date.now()}.db`);
  try {
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
  res.download(tmp, `aragocor-backup-${stamp}.db`, () => fs.rm(tmp, { force: true }, () => {}));
});

module.exports = router;
