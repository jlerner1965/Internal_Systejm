import { ApiError } from './services.js';

// In the Hono port, validation failures throw; the app-level error handler
// renders them as { error } JSON with the right status.
export function badReq(msg) {
  return new ApiError(400, msg);
}

export const isStr = (v) => typeof v === 'string' && v.trim() !== '';
export const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
export const isPos = (v) => isNum(v) && v > 0;
export const isNonNeg = (v) => isNum(v) && v >= 0;
export const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
export const isId = (v) => Number.isInteger(v) && v > 0;

export function today() {
  return new Date().toISOString().slice(0, 10);
}

export async function readBody(c) {
  return c.req.json().catch(() => ({}));
}
