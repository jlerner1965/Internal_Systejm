// A write already on its way is not sent again. A double-click, a second
// Enter or an impatient second tap on a slow phone would otherwise record a
// payment, a stock movement or an order twice — each passing the server's
// checks on its own. An identical request (same method, path and body) made
// while the first is still in flight shares its answer; once that answer is
// back, the same request can be made again.
const inFlight = new Map();

export function api(path, { method = 'GET', body } = {}) {
  if (method === 'GET') return send(path, method, body);
  const key = `${method} ${path} ${body === undefined ? '' : JSON.stringify(body)}`;
  if (!inFlight.has(key)) {
    inFlight.set(key, send(path, method, body).finally(() => inFlight.delete(key)));
  }
  return inFlight.get(key);
}

async function send(path, method, body) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  if (res.status === 401 && !path.startsWith('/auth/')) {
    window.dispatchEvent(new Event('auth:expired'));
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}
