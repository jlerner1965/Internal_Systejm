// Rendering documents in the browser.
//
// Spec §6: render client-side. That keeps us clear of the Workers CPU limit
// and off a headless browser entirely — the PDF is built in the user's tab and
// uploaded as bytes.
//
// Fonts: registerBrandFonts() in primitives.tsx points at /fonts/*.ttf, which
// this deployment does not serve yet. react-pdf fetches font files lazily at
// render time, so registering faces that 404 fails the render rather than
// falling back. Until the font files are in place the templates use the PDF
// base-14 faces (Helvetica / Times-Roman / Courier), which is what
// primitives.tsx already names in its stylesheet — so nothing here calls
// registerBrandFonts.

import { pdf } from '@react-pdf/renderer';

/** Render a react-pdf element to a Blob. */
export async function renderToBlob(element) {
  return pdf(element).toBlob();
}

/** An object URL for previewing in an <iframe>. Revoke it when done. */
export async function renderToPreviewUrl(element) {
  return URL.createObjectURL(await renderToBlob(element));
}

/**
 * Base64 for upload. Chunked because a PDF is comfortably large enough to blow
 * the argument limit of String.fromCharCode(...bytes) in one call.
 */
export async function renderToBase64(element) {
  const blob = await renderToBlob(element);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return { base64: btoa(binary), size: bytes.length };
}
