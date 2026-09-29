# Document fonts

The customer documents (invoice, quotation, technical data sheet) are set in
Geist, with the title in Source Serif 4. react-pdf reads static TrueType
files, not variable fonts, so these four cuts are served here as `/fonts/…`
and registered once by `client/src/documents/primitives.tsx`
(`registerBrandFonts`). A file that goes missing fails every render, so they
ship with the build.

| File | Source |
|---|---|
| `Geist-Regular.ttf`, `Geist-Medium.ttf`, `Geist-SemiBold.ttf` | github.com/vercel/geist-font, `fonts/Geist/ttf` |
| `SourceSerif4Subhead-SemiBold.ttf` | github.com/adobe-fonts/source-serif, `TTF/SourceSerif4Subhead-Semibold.ttf` (the opsz-32 cut, which is what a 24 pt title needs) |

Both families are licensed under the SIL Open Font License 1.1: `OFL-Geist.txt`
and `OFL-SourceSerif4.txt`.
