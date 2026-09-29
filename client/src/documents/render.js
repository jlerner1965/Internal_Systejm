// Rendering documents in the browser.
//
// Spec §6: render client-side. That keeps us clear of the Workers CPU limit
// and off a headless browser entirely — the PDF is built in the user's tab and
// uploaded as bytes.
//
// Fonts: the documents are set in Geist, with the title in Source Serif 4
// (design v2). registerBrandFonts() in primitives.tsx points react-pdf at the
// static TTFs in client/public/fonts (served as /fonts/*.ttf). react-pdf
// fetches a face the first time a render needs it, and a face that 404s fails
// that render rather than falling back — so those files have to ship with the
// build (the list is in primitives.tsx). Registering here, once, before any
// render, is what switches the stylesheet from the PDF base-14 faces to the
// brand's.

import { pdf } from '@react-pdf/renderer';
import { registerBrandFonts } from './primitives';

registerBrandFonts();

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
