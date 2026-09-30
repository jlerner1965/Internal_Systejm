// A request body as text, read up to a limit and no further (S9, S10). The
// public form and the two scripts' keys are checked before the body is read,
// so an unknown caller costs nothing; a known one cannot send more than its
// endpoint expects. Counted as it arrives: a body sent in pieces has no length
// to go by, and reading it whole first would hold all of it in memory.
export async function readCapped(req, max) {
  if (Number(req.header('Content-Length')) > max) return null;
  if (!req.raw.body) return '';
  const reader = req.raw.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}
