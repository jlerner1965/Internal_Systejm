// A PDF's first page as a picture, the way Google Drive shows a document:
// drawn in the browser by pdf.js, only when its card scrolls into view, two
// at a time. pdf.js (and its worker) load only on a page that shows one.
// Where the copy answers byte ranges (the website's files), only the parts of
// the file the first page needs are fetched. A PDF that cannot be drawn (not
// reachable, damaged) tells its card, which then shows no preview at all.
import { useEffect, useRef, useState } from 'react';

let lib = null;
function pdfjs() {
  if (!lib) {
    // The legacy build: the main one needs JavaScript newer than today's
    // Chrome and Safari have (Map.getOrInsertComputed).
    lib = Promise.all([import('pdfjs-dist/legacy/build/pdf.min.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')]).then(([m, worker]) => {
      m.GlobalWorkerOptions.workerSrc = worker.default;
      return m;
    });
  }
  return lib;
}

// One drawing per address for as long as the page is open.
const drawn = new Map();
let running = 0;
const waiting = [];
const turn = () => new Promise((resolve) => { if (running < 2) { running += 1; resolve(); } else waiting.push(resolve); });
const done = () => { const next = waiting.shift(); if (next) next(); else running -= 1; };

async function draw(url, width) {
  await turn();
  try {
    const { getDocument } = await pdfjs();
    const task = getDocument({ url, isEvalSupported: false, disableAutoFetch: true, disableStream: true, enableXfa: false });
    try {
      const doc = await task.promise;
      const page = await doc.getPage(1);
      const scale = (width * Math.min(window.devicePixelRatio || 1, 2)) / page.getViewport({ scale: 1 }).width;
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: context, canvas, viewport }).promise;
      return canvas.toDataURL('image/jpeg', 0.86);
    } finally {
      task.destroy();
    }
  } finally {
    done();
  }
}

const thumbOf = (url, width) => {
  if (!drawn.has(url)) drawn.set(url, draw(url, width).catch((err) => { console.warn('No preview for', url, err?.name, err?.message); return null; }));
  return drawn.get(url);
};

/** The first page of the PDF at `url`, or nothing (and `onFail`) if it cannot be drawn. */
export function PdfThumb({ url, onFail }) {
  const ref = useRef(null);
  const [src, setSrc] = useState(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    let alive = true;
    const go = () => thumbOf(url, 320).then((s) => {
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
