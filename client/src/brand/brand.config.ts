/**
 * AragoCor Minerals — brand configuration
 *
 * Single source of truth for every generated document. Nothing in a template
 * hardcodes a color, a face, or an address; templates read from here.
 *
 * This file is the SEED for the `brand_config` table. Once the Settings → Brand
 * screen is live, the DB row wins and this becomes the fallback / migration
 * default. Bump `version` on every change — documents pin the version they were
 * generated under so a reissue reproduces the letterhead of its own date.
 */

export interface BrandConfig {
  version: number;
  effectiveFrom: string;
  colors: typeof colors;
  type: typeof type;
  logo: typeof logo;
  company: typeof company;
  legalFooter: string;
  page: typeof page;
}

/* ------------------------------------------------------------------ colors */

export const colors = {
  ink:    '#0E3540', // primary — header bands, headings, table header fills
  abyss:  '#0D141C', // deepest ground — footer bands, cover slides
  tide:   '#526A70', // secondary text, sub-headings
  shore:  '#7C97A0', // captions, hairline rules, table borders, disclaimers
  sand:   '#D7C59C', // muted fills, section rules, callout grounds
  bone:   '#F7F4ED', // page ground for print and covers
  paper:  '#FFFFFF', // body ground for data-dense pages
  aqua:   '#42A7B9', // CONTROLLED ACCENT — links, data highlights
  leaf:   '#49613C', // CONTROLLED ACCENT — agricultural / soil context only
} as const;

/**
 * Accent discipline. These are enforced in the primitives, not just documented:
 *  - aqua and leaf are never page grounds and never fill more than a rule,
 *    badge, or single figure
 *  - aqua and leaf never touch
 *  - body copy is ink on bone/paper — never tide, never shore
 *  - one accent per page
 */
export const accentTokens = ['aqua', 'leaf'] as const;
export type AccentToken = (typeof accentTokens)[number];

/* -------------------------------------------------------------------- type */

/**
 * react-pdf ships only Helvetica, Times-Roman and Courier. Anything else must
 * be registered from a served font file before first render — see
 * registerBrandFonts() in primitives.tsx. `fallback` is what actually gets used
 * if registration fails, and what goes into DOCX/PPTX output where the
 * recipient's machine supplies the face.
 */
export const type = {
  heading: {
    family: 'Source Serif 4',
    fallback: 'Times-Roman',
    officeFallback: 'Georgia',
    weight: 600,
    letterSpacing: -0.15,
  },
  body: {
    family: 'Geist', // one sans across the app, the PDFs and (later) the website

    fallback: 'Helvetica',
    officeFallback: 'Calibri',
    weight: 400,
    size: 10.5,
    lineHeight: 1.45,
  },
  eyebrow: {
    family: 'IBM Plex Mono',
    fallback: 'Courier',
    officeFallback: 'Consolas',
    size: 8,
    letterSpacing: 0.96, // 0.12em at 8pt
    transform: 'uppercase' as const,
    color: colors.shore,
  },
  data: {
    family: 'Geist',
    fallback: 'Helvetica',
    officeFallback: 'Calibri',
    size: 9.5,
    tabularFigures: true,
  },
} as const;

/* -------------------------------------------------------------------- logo */

/**
 * Current asset is 398 x 94 px with a hard-thresholded alpha channel (no
 * anti-aliasing on the cutout). At 300dpi that is 1.33in wide and the edges
 * stair-step above that. Hence maxWidthIn below.
 *
 * The mark also has a photographic sky fill behind a white outline, so it is
 * illegible on bone or paper — it must sit on an ink or abyss ground. That is
 * why DocHeader is a filled band rather than a plain margin.
 *
 * When vector arrives: drop it at `full`, raise maxWidthIn, set
 * requiresDarkGround to false only if the vector version has its own contrast.
 */
export const logo = {
  full:      '/brand/aragocor-logo.png',
  knockout:  null as string | null, // flat single-color — TODO
  markOnly:  null as string | null, // globe only, for pages 2+ — TODO
  intrinsic: { w: 398, h: 94 },
  aspect: 398 / 94,
  maxWidthIn: 1.2,
  minWidthIn: 0.75,
  requiresDarkGround: true,
  clearSpaceEm: 1, // cap height of the "A" on all sides
};

/**
 * Large-format substitute. Anything above logo.maxWidthIn — cover pages, title
 * slides, one-pager mastheads — uses this instead of scaling the raster.
 * Clean vector at any size.
 */
export const wordmarkLockup = {
  primary:  { text: 'ARAGOCOR', role: 'heading' as const, letterSpacing: 2.2 },
  secondary:{ text: 'MINERALS', role: 'eyebrow' as const, letterSpacing: 3.4 },
  rule: { color: colors.aqua, widthPt: 2 },
};

/* ----------------------------------------------------------------- company */

export const company = {
  legalName: 'AragoCor Minerals LLC',
  displayName: 'AragoCor Minerals',
  address: {
    line1: '2453 Grand Canal Blvd.',
    line2: 'Ste 200',
    city: 'Stockton',
    state: 'CA',
    postal: '95207',
    country: 'USA',
  },
  phone: '+1 (209) 487-0110',
  email: 'info@aragocorminerals.com',
  web: 'aragocorminerals.com',
  siteCode: 'CA-STK-01',
  descriptor:
    'Bahamian-origin oolitic aragonite supplied for industrial and agricultural applications.',
};

/**
 * TODO — APPROVAL NEEDED. Draft only. Confirm wording, and confirm whether
 * internal documents should carry a different line (e.g. a confidentiality
 * notice) from customer-facing ones.
 */
export const legalFooter =
  'AragoCor Minerals LLC · 2453 Grand Canal Blvd. Ste 200, Stockton, CA 95207 · aragocorminerals.com';

export const legalFooterInternal =
  'AragoCor Minerals LLC — Internal. Not for distribution outside the company.';

/* -------------------------------------------------------------------- page */

export const page = {
  size: 'LETTER' as const, // 8.5 x 11 in
  marginLeftPt: 54,   // 0.75in
  marginRightPt: 54,
  marginBottomPt: 36, // 0.5in
  headerBandPt: 56,   // flush to top edge, full bleed (design v2; was 79)
  headerBandContinuationPt: 36, // on pages 2+ (design v2; was 40)
  footerPt: 36,
  slide: {
    wide:  { w: 13.33, h: 7.5 },
    phone: { w: 4.5,  h: 8   }, // keep — earned its place on the Vietnam deck
  },
};

/* ------------------------------------------------------------------ export */

export const brandConfig: BrandConfig = {
  version: 1,
  effectiveFrom: '2026-09-02',
  colors,
  type,
  logo,
  company,
  legalFooter,
  page,
};

export default brandConfig;
