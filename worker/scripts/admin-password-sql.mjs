#!/usr/bin/env node
// A way back in after a restore (WP-8). A backup never carries a real password
// hash (backups.js), so a restored system has no password that works. This
// prints the SQL that gives one admin a new password: James runs it against the
// restored database, signs in, and resets everyone else's on Users & Access.
//
//   cd worker && npm run admin-password -- <admin's username>
//
// The password is asked for in the terminal and not shown, never taken from
// the command line (which the shell's history keeps), and never printed: only
// its hash is, in the UPDATE. The rules are the app's own (12 characters or
// more, not a common password, not the username). The UPDATE touches only an
// active admin account of that name. Send it to a file and run that, so the
// hash stays out of the shell's history too:
//
//   npm run --silent admin-password -- <admin> > admin.sql
import fs from 'node:fs';
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { passwordProblem } from '../src/auth.js';

export const ITERATIONS = 100000; // auth.js's default and the most Workers allows
const USERNAME = /^[a-zA-Z0-9._-]{3,32}$/;

/** The UPDATE for one admin's new password, or an Error saying why not. */
export function adminPasswordSql(username, password) {
  if (!USERNAME.test(String(username || ''))) throw new Error('Give the admin’s username: 3–32 letters, numbers, . _ or -');
  const problem = passwordProblem(password, username);
  if (problem) throw new Error(problem);
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(password, salt, ITERATIONS, 32, 'sha256');
  return `UPDATE users SET password_hash = 'pbkdf2:${ITERATIONS}:${salt.toString('hex')}:${hash.toString('hex')}' WHERE username = '${username}' AND role = 'admin' AND active = 1;`;
}

// Asked on the terminal without echo; piped in, the first line is read. No
// line at all (the input ended) is null.
function ask(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: process.stdin.isTTY });
    let muted = false;
    let answered = false;
    rl._writeToOutput = (text) => { if (!muted) rl.output.write(text); };
    rl.on('close', () => { if (!answered) { process.stderr.write('\n'); resolve(null); } });
    rl.question(question, (answer) => { answered = true; rl.close(); process.stderr.write('\n'); resolve(answer); });
    muted = true;
  });
}

async function main() {
  const username = process.argv[2];
  if (!username) {
    process.stderr.write('Usage: npm run admin-password -- <admin username>\n');
    process.exit(2);
  }
  const password = await ask(`New password for ${username} (not shown): `);
  if (password === null) {
    process.stderr.write('No password was given. Nothing printed.\n');
    process.exit(1);
  }
  if (process.stdin.isTTY) {
    const again = await ask('Again: ');
    if (again !== password) {
      process.stderr.write('The two did not match. Nothing printed.\n');
      process.exit(1);
    }
  }
  let sql;
  try {
    sql = adminPasswordSql(username, password);
  } catch (err) {
    process.stderr.write(`${err.message}. Nothing printed.\n`);
    process.exit(1);
  }
  process.stderr.write('Run this against the restored database (docs/OPERATIONS.md, "Getting everything back"); it should change one row:\n');
  process.stdout.write(`${sql}\n`);
}

// Run as a command (also through a symlinked path), not when imported.
const isMain = () => { try { return import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1] || '')).href; } catch { return false; } };
if (isMain()) main();
