// A PDF's first page as a picture, the way Google Drive shows a document:
// drawn in the browser by pdf.js, only when its card scrolls into view, two
// at a time (the latest asked for first, so what is on screen after a scroll
// comes before what was scrolled past). pdf.js loads only on a page that
// shows one, with one worker shared by every drawing. Where the copy answers
// byte ranges (the website's files), only the parts of the file the first
// page needs are fetched. A PDF that cannot be drawn (not in this system,
// damaged, too slow) tells its card, which then shows no preview at all.
import { useEffect, useRef, useState } from 'react';

// Scanned pages (JBIG2, JPEG 2000) and the standard fonts come from files
// the build copies beside the app (vite.config.js).
const FILES = '/pdfjs';
const WIDTH = 200; // CSS px: the sheet is at most 190 px wide
const TIMEOUT_MS = 30000;

let lib = null;
function pdfjs() {
  if (!lib) {
    // The legacy build: the main one needs JavaScript newer than today's
    // Chrome and Safari have (Map.getOrInsertComputed).
    lib = Promise.all([import('pdfjs-dist/legacy/build/pdf.min.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')])
      .then(([m, worker]) => {
        m.GlobalWorkerOptions.workerSrc = worker.default;
        return { m, worker: new m.PDFWorker() };
      })
      .catch((err) => {
        lib = null; // a new deploy renamed the chunk, say: try again next time
        throw err;
      });
  }
  return lib;
}

let running = 0;
const waiting = [];
const turn = () => new Promise((resolve) => { if (running < 2) { running += 1; resolve(); } else waiting.push(resolve); });
const done = () => { const next = waiting.pop(); if (next) next(); else running -= 1; };

async function draw(url) {
  await turn();
  let task = null;
  let timer = null;
  try {
    const { m, worker } = await pdfjs();
    task = m.getDocument({
      url, worker, isEvalSupported: false, enableXfa: false, disableAutoFetch: true, disableStream: true,
      wasmUrl: `${FILES}/wasm/`, standardFontDataUrl: `${FILES}/standard_fonts/`,
    });
    const drawing = (async () => {
      const doc = await task.promise;
      const page = await doc.getPage(1);
      const scale = (WIDTH * Math.min(window.devicePixelRatio || 1, 2)) / page.getViewport({ scale: 1 }).width;
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: context, canvas, viewport }).promise;
      return canvas.toDataURL('image/jpeg', 0.86);
    })();
    drawing.catch(() => {}); // after a timeout, its own end is of no interest
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('took too long')), TIMEOUT_MS); });
    return await Promise.race([drawing, late]);
  } finally {
    clearTimeout(timer);
    task?.destroy();
    done();
  }
}

// One drawing per address while the page is open; a failure is not kept, so
// the next time the card is shown it is tried again.
const drawn = new Map();
function thumbOf(url) {
  if (!drawn.has(url)) {
    drawn.set(url, draw(url).catch((err) => {
      drawn.delete(url);
      console.warn('No preview for', url, err?.message || err);
      return null;
    }));
  }
  return drawn.get(url);
}

/**
 * The first page of the PDF at `url`, or nothing (and `onFail`) if it cannot
 * be drawn. Only this system's own addresses are drawn: a file still on the
 * website is left to the website.
 */
export function PdfThumb({ url, onFail }) {
  const ref = useRef(null);
  const [src, setSrc] = useState(null);
  useEffect(() => {
    setSrc(null);
    if (!String(url).startsWith('/')) { onFail?.(); return undefined; }
    const el = ref.current;
    if (!el) return undefined;
    let alive = true;
    const go = () => thumbOf(url).then((s) => {
      if (!alive) return;
      if (s) setSrc(s);
      else onFail?.();
    });
    if (!('IntersectionObserver' in window)) { go(); return () => { alive = false; }; }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { io.disconnect(); go(); }
    }, { rootMargin: '200px' });
    io.observe(el);
    return () => { alive = false; io.disconnect(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);
  return (
    <span className={`pdf-page${src ? ' ready' : ''}`} ref={ref}>
      {src && <img src={src} alt="" />}
    </span>
  );
}
