// Keys for the outside services: the Resend key that sends mail, and the
// Google service-account key that reads Analytics. A manager can set them in
// the app (Settings → Notify, Marketing → Website), so connecting a service
// never needs the server's settings; a value set on the server itself still
// wins. They are written here and read by the code that uses them — never
// sent back to a browser, and left out of every backup. Mirrored for the
// Worker in worker/src/keys.js.
const { get, run } = require('./db');

// Where each key is looked for on the server first.
const ENV_NAME = { resend_api_key: 'RESEND_API_KEY', ga_service_account: 'GA_SERVICE_ACCOUNT_JSON' };

function stored(name) {
  const row = get('SELECT value FROM connection_keys WHERE name = ?', name);
  return row ? row.value : null;
}

/** The key to use: the server's own setting, else the one set in the app. */
const keyValue = (name, env = process.env) => env[ENV_NAME[name]] || stored(name);

/** 'server', 'app' or null — so a page can say where the key lives. */
const keySource = (name, env = process.env) => (env[ENV_NAME[name]] ? 'server' : stored(name) ? 'app' : null);

function setKey(name, value, userId) {
  run(
    `INSERT INTO connection_keys (name, value, updated_by, updated_at) VALUES (?, ?, ?, datetime('now'))
     ON CONFLICT (name) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    name, value, userId ?? null
  );
}

const clearKey = (name) => run('DELETE FROM connection_keys WHERE name = ?', name);

module.exports = { ENV_NAME, stored, keyValue, keySource, setKey, clearKey };
