// Fresh random passwords for the six demo accounts — used at deploy time so
// a publicly reachable URL never carries guessable credentials. Prints
// "username password" lines and writes passwords.sql with PBKDF2 updates.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const USERS = ['admin', 'donald', 'amit', 'shane', 'nick', 'andrew'];
const ITERATIONS = 40000;

function newPassword() {
  // 10 chars, unambiguous alphanumerics.
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.randomBytes(10), (b) => alphabet[b % alphabet.length]).join('');
}

let sql = '';
const lines = [];
for (const username of USERS) {
  const password = newPassword();
  const salt = crypto.randomBytes(16);
  const hash = crypto.pbkdf2Sync(password, salt, ITERATIONS, 32, 'sha256');
  sql += `UPDATE users SET password_hash = 'pbkdf2:${ITERATIONS}:${salt.toString('hex')}:${hash.toString('hex')}' WHERE username = '${username}';\n`;
  lines.push(`${username} ${password}`);
}

const outFile = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'passwords.sql');
fs.writeFileSync(outFile, sql);
console.log(lines.join('\n'));
