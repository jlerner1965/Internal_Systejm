import { cpSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// pdf.js's decoders for scanned pages (JBIG2, JPEG 2000, colour profiles) and
// its standard fonts, copied beside the build for the PDF previews on Assets
// (components/PdfThumb.jsx reads them from /pdfjs/). Its script engine
// (quickjs) is left out: previews never run a PDF's scripts.
function pdfjsFiles() {
  let outDir;
  return {
    name: 'pdfjs-files',
    apply: 'build',
    configResolved(config) { outDir = path.resolve(config.root, config.build.outDir); },
    closeBundle() {
      const from = fileURLToPath(new URL('./node_modules/pdfjs-dist/', import.meta.url));
      for (const dir of ['wasm', 'standard_fonts']) {
        cpSync(path.join(from, dir), path.join(outDir, 'pdfjs', dir), { recursive: true, filter: (src) => !/quickjs/i.test(path.basename(src)) });
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), pdfjsFiles()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:4000' },
  },
});
