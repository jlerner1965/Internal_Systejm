function bad(res, msg) {
  res.status(400).json({ error: msg });
  return null;
}

const isStr = (v) => typeof v === 'string' && v.trim() !== '';
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isPos = (v) => isNum(v) && v > 0;
const isNonNeg = (v) => isNum(v) && v >= 0;
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isId = (v) => Number.isInteger(v) && v > 0;

function today() {
  return new Date().toISOString().slice(0, 10);
}

module.exports = { bad, isStr, isNum, isPos, isNonNeg, isDate, isId, today };
