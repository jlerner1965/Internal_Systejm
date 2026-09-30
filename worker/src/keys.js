// Keys for the outside services — the Worker port of server/src/keys.js. A
// manager sets them in the app (Settings → Notify, Marketing → Website and
// Website history); a wrangler secret of the same name still wins. Never sent
// back to a browser, never in a backup.
import { get, run, currentEnv, memo, forget } from './db.js';

export const ENV_NAME = {
  resend_api_key: 'RESEND_API_KEY', ga_service_account: 'GA_SERVICE_ACCOUNT_JSON', website_repo_token: 'WEBSITE_REPO_TOKEN',
};

const env = () => { try { return currentEnv(); } catch { return {}; } };

export async function stored(name) {
  const row = await memo(`key:${name}`, () => get('SELECT value FROM connection_keys WHERE name = ?', name));
  return row ? row.value : null;
}

/** The key to use: the Worker's own secret, else the one set in the app. */
export const keyValue = async (name) => env()[ENV_NAME[name]] || (await stored(name));

/** 'server', 'app' or null — so a page can say where the key lives. */
export const keySource = async (name) => (env()[ENV_NAME[name]] ? 'server' : (await stored(name)) ? 'app' : null);

export async function setKey(name, value, userId) {
  await run(
    `INSERT INTO connection_keys (name, value, updated_by, updated_at) VALUES (?, ?, ?, datetime('now'))
     ON CONFLICT (name) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    name, value, userId ?? null
  );
  forget(`key:${name}`);
}

export async function clearKey(name) {
  await run('DELETE FROM connection_keys WHERE name = ?', name);
  forget(`key:${name}`);
}
