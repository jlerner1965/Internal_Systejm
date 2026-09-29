/**
 * AragoCor Minerals — shared document primitives (@react-pdf/renderer)
 *
 * Every template composes from these. If a template reaches for a raw color or
 * a raw font size, that's the signal something belongs here instead.
 *
 * Nothing here is bound to a particular brand version. The styles are built
 * from whatever brand the surrounding <BrandedDocument> was given, so a
 * document reissued against the version it was generated under reproduces that
 * version's letterhead rather than today's. With no brand supplied, the static
 * config in brand.config.ts is used — which is what a template rendered outside
 * the app gets.
 *
 * Design v2 (design/SPEC.md, "Customer documents"). The paperwork should read
 * like a company's paperwork:
 *   - Geist for everything a reader reads — labels, values, figures — and
 *     Source Serif 4 for the document title only. No Times, Helvetica or
 *     Courier once the faces are registered (see registerBrandFonts).
 *   - Labels are readable: Geist 8.5pt/500 in ink-2, sentence case. No spaced
 *     capitals.
 *   - One date format, "2 Sep 2026" — the app's own fmtDate.
 *   - A 56pt band on page 1 and a 36pt band on continuation pages, with the
 *     seller's block under it.
 *   - Tables: the header uses the same 8pt side padding and the same alignment
 *     as the cells below it, and repeats on every page.
 */

import React, { createContext, useContext } from 'react';
import {
  Document, Page, View, Text, Image, StyleSheet, Font,
} from '@react-pdf/renderer';
import brandConfig, {
  colors as staticColors, type as staticType, logo as staticLogo,
  wordmarkLockup as staticLockup, company as staticCompany,
  legalFooter as staticFooter, legalFooterInternal as staticFooterInternal,
  page as staticPage,
} from '../brand/brand.config';
// The same helper the app's screens (and so the emails' "2 Sep 2026") use.
import { fmtDate } from '../format.js';

export { fmtDate };

/* ----------------------------------------------------------------- fonts */

/**
 * react-pdf hyphenates long words at line ends by default, which turns a
 * chemical name into "poly-morph" and a grade code into something a reader has
 * to reassemble. These are reference documents; nothing here is set justified,
 * so hyphenation buys no evenness and costs precision.
 */
Font.registerHyphenationCallback((word) => [word]);

/** The two document faces, by the names the stylesheet asks for. */
export const FONT_SANS = 'Geist';
export const FONT_SERIF = 'Source Serif 4';

let fontsRegistered = false;

/**
 * Registers Geist (400/500/600) and Source Serif 4 (600, the title). Call it
 * once before the first render — documents/render.js does, for the app.
 *
 * The files are served from the app's own origin, because react-pdf fetches
 * them at render time. react-pdf reads static TTF or WOFF files, not WOFF2 and
 * not variable fonts, so these live in client/public/fonts as:
 *   Geist-Regular.ttf, Geist-Medium.ttf, Geist-SemiBold.ttf
 *     (vercel/geist-font, fonts/Geist/ttf — Latin and Vietnamese)
 *   SourceSerif4Subhead-SemiBold.ttf
 *     (adobe-fonts/source-serif, the opsz-32 "Subhead" cut: the title is set
 *     at 24pt, and a 24pt title is exactly what that cut is drawn for)
 *
 * A face that fails to load fails the render rather than falling back, so the
 * files must ship with the build. Until this has been called the stylesheet
 * names the PDF base-14 faces instead, so a template rendered without the files
 * (the Node template tests, say) still renders — plainly, in Helvetica.
 */
export function registerBrandFonts(basePath = '/fonts') {
  if (fontsRegistered) return;
  Font.register({
    family: FONT_SANS,
    fonts: [
      { src: `${basePath}/Geist-Regular.ttf`, fontWeight: 400 },
      { src: `${basePath}/Geist-Medium.ttf`, fontWeight: 500 },
      { src: `${basePath}/Geist-SemiBold.ttf`, fontWeight: 600 },
    ],
  });
  Font.register({
    family: FONT_SERIF,
    fonts: [{ src: `${basePath}/SourceSerif4Subhead-SemiBold.ttf`, fontWeight: 600 }],
  });
  fontsRegistered = true;
  styleCache = new WeakMap(); // styles built before this named the fallback faces
}

const sans = () => (fontsRegistered ? FONT_SANS : 'Helvetica');
const serif = () => (fontsRegistered ? FONT_SERIF : 'Times-Roman');

/* ----------------------------------------------------------------- brand */

/** The shape the styles need. The loader's payload satisfies it as-is. */
export interface DocumentBrand {
  version?: number;
  colors: typeof staticColors;
  type: typeof staticType;
  logo: typeof staticLogo;
  wordmarkLockup: typeof staticLockup;
  company: typeof staticCompany;
  page: typeof staticPage;
  legalFooter: string;
  legalFooterInternal?: string;
}

/**
 * brand.config.ts is the fallback, and the only brand a template gets when it
 * is rendered outside the app. brandConfig itself carries no wordmark lockup or
 * internal footer, so they are folded in here.
 */
export const STATIC_BRAND: DocumentBrand = {
  ...brandConfig,
  wordmarkLockup: staticLockup,
  legalFooterInternal: staticFooterInternal,
  legalFooter: staticFooter,
};

const BrandContext = createContext<DocumentBrand>(STATIC_BRAND);

export const useBrand = (): DocumentBrand => useContext(BrandContext);

/* ------------------------------------------------------------ type scale */

/**
 * The document type scale, in points. Sizes live here, not in brand.type:
 * a brand version changes colours, contact details and the footer, but the
 * reading sizes of the paperwork are the design, not the brand.
 */
export const DOC_TYPE = {
  title: 24,        // Source Serif 4 600 — the document's name
  heading: 11,      // Geist 600 — "How to pay", "Acceptance", data-sheet sections
  value: 10,        // Geist — values, table cells, body text
  label: 8.5,       // Geist 500, ink-2 — "Bill to", "Issued", "Due"…
  seller: 9,        // Geist, ink-2 — the seller's block under the band
  note: 9,          // Geist, ink-2 — "Amounts in US dollars", callouts, notes
  footer: 8,        // Geist, ink-2
  total: 14,        // Geist 600 — "Total due"
  bandType: 8.5,    // Geist 600, sand — "Invoice"
  bandNumber: 13,   // Geist 600, white — "INV-2026-0041"
} as const;

/** Cell side padding, the same for header and body cells. */
export const CELL_PAD = 8;

/** The space between the band and the first line of content, on every page. */
const BAND_GAP = 24;

/** Logo widths in the two bands (the raster tops out at brand.logo.maxWidthIn). */
const CONT_LOGO_IN = 0.8;

/* ---------------------------------------------------------------- styles */

/**
 * Secondary text: SPEC v2's --ink-2 (#4A5F65, 6.74:1 on white). A brand
 * version may carry its own as colors.ink2; the brand's `tide` and `shore`
 * are too faint for labels a customer has to read.
 */
const INK_2 = '#4A5F65';

/**
 * A tint of a brand colour laid over white — a rule or a callout ground that
 * follows the palette instead of being pinned to one hex.
 */
function tintOnWhite(hex: string, ratio: number): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex));
  if (!m) return '#FFFFFF';
  const mix = (c: string) => {
    const v = 255 - (255 - parseInt(c, 16)) * ratio;
    return Math.floor(v).toString(16).padStart(2, '0');
  };
  return `#${mix(m[1])}${mix(m[2])}${mix(m[3])}`.toUpperCase();
}

/** Figures that line up in columns (Geist's default figures are proportional). */
const TABULAR = { fontFeatureSettings: ['tnum'] };

function makeStyles(b: DocumentBrand) {
  const { colors, page: pg, wordmarkLockup } = b;
  const ink2 = (colors as Record<string, string>).ink2 ?? INK_2;
  const rule = tintOnWhite(colors.shore, 0.5);
  const T = DOC_TYPE;

  const band = {
    position: 'absolute' as const,
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: colors.ink,
    paddingHorizontal: pg.marginLeftPt,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
  };

  return StyleSheet.create({
    // Every page starts below the continuation band; page 1 adds the
    // difference to its taller band as a spacer at the head of the flow.
    page: {
      backgroundColor: colors.paper,
      paddingTop: pg.headerBandContinuationPt + BAND_GAP,
      paddingBottom: pg.marginBottomPt + pg.footerPt,
      paddingLeft: pg.marginLeftPt,
      paddingRight: pg.marginRightPt,
      fontFamily: sans(),
      fontSize: T.value,
      color: colors.ink,
    },
    bandFirst: { ...band, height: pg.headerBandPt },
    bandCont: { ...band, height: pg.headerBandContinuationPt },
    firstPageSpacer: { height: Math.max(0, pg.headerBandPt - pg.headerBandContinuationPt) },
    bandRight: { alignItems: 'flex-end' },
    bandRowRight: { flexDirection: 'row', alignItems: 'center' },
    bandType: { fontFamily: sans(), fontWeight: 600, fontSize: T.bandType, color: colors.sand },
    bandNumber: {
      fontFamily: sans(), fontWeight: 600, fontSize: T.bandNumber, color: colors.paper,
      marginTop: 2, textAlign: 'right',
    },
    bandNumberCont: {
      fontFamily: sans(), fontWeight: 600, fontSize: T.value, color: colors.paper, marginLeft: 8,
    },

    // Title on the left, the seller's block on the right.
    titleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
    h1: {
      fontFamily: serif(), fontWeight: 600, fontSize: T.title, lineHeight: 1.15,
      color: colors.ink, flex: 1, paddingRight: 24,
    },
    seller: { alignItems: 'flex-end', paddingTop: 2 },
    sellerName: { fontFamily: sans(), fontWeight: 600, fontSize: T.seller, lineHeight: 1.4, color: ink2, textAlign: 'right' },
    sellerLine: { fontFamily: sans(), fontSize: T.seller, lineHeight: 1.4, color: ink2, textAlign: 'right' },

    h2: { fontFamily: sans(), fontWeight: 600, fontSize: T.heading, lineHeight: 1.3, color: colors.ink, marginBottom: 6 },
    body: { fontFamily: sans(), fontSize: T.value, lineHeight: 1.45, color: colors.ink },
    note: { fontFamily: sans(), fontSize: T.note, lineHeight: 1.45, color: ink2 },

    // Labels and values.
    label: { fontFamily: sans(), fontWeight: 500, fontSize: T.label, lineHeight: 1.3, color: ink2, marginBottom: 3 },
    value: { fontFamily: sans(), fontSize: T.value, lineHeight: 1.4, color: colors.ink },
    valueStrong: { fontFamily: sans(), fontWeight: 600, fontSize: T.value, lineHeight: 1.4, color: colors.ink },
    metaRow: { flexDirection: 'row', marginTop: 20 },
    metaCol: { flex: 1, paddingRight: 18 },
    kvList: { width: 252 },
    kvRow: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 1.5 },
    kvLabel: { fontFamily: sans(), fontWeight: 500, fontSize: T.label, lineHeight: 1.65, color: ink2, width: 86 },
    kvValue: { fontFamily: sans(), fontSize: T.value, lineHeight: 1.4, color: colors.ink, flex: 1 },

    rule: { borderBottomWidth: 0.5, borderBottomColor: rule, marginTop: 20, marginBottom: 16 },
    topRule: { borderTopWidth: 0.5, borderTopColor: rule },
    bulletMark: { fontFamily: sans(), fontSize: T.value, lineHeight: 1.45, color: ink2, width: 14 },

    // Tables (the invoice and quote lines, the data-sheet properties).
    tableHeadRow: { flexDirection: 'row', backgroundColor: colors.ink, paddingVertical: 6 },
    tableHeadCell: {
      fontFamily: sans(), fontWeight: 600, fontSize: T.label, lineHeight: 1.3, color: colors.paper,
      paddingHorizontal: CELL_PAD,
    },
    tableRow: {
      flexDirection: 'row', paddingVertical: 7,
      borderBottomWidth: 0.5, borderBottomColor: rule,
    },
    tableCell: {
      fontFamily: sans(), fontSize: T.value, lineHeight: 1.35, color: colors.ink,
      paddingHorizontal: CELL_PAD,
    },
    tableCellNum: { ...TABULAR },
    // An unreported figure is stated, not left blank for a reader to fill in.
    tableCellAbsent: { color: ink2 },

    // Under a line table: the currency note on the left, the totals on the right.
    underTable: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginTop: 10 },
    underTableNote: { flex: 1, paddingRight: 24, paddingTop: 4 },
    totals: { width: 228 },
    totalRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3, paddingHorizontal: CELL_PAD },
    totalLabel: { fontFamily: sans(), fontSize: T.value, lineHeight: 1.4, color: ink2 },
    totalValue: { fontFamily: sans(), fontSize: T.value, lineHeight: 1.4, color: colors.ink, textAlign: 'right', ...TABULAR },
    grandRow: {
      flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end',
      marginTop: 6, paddingTop: 8, paddingHorizontal: CELL_PAD,
      borderTopWidth: 1, borderTopColor: colors.ink,
    },
    grandLabel: { fontFamily: sans(), fontWeight: 600, fontSize: T.total, lineHeight: 1.2, color: colors.ink },
    grandValue: { fontFamily: sans(), fontWeight: 600, fontSize: T.total, lineHeight: 1.2, color: colors.ink, textAlign: 'right', ...TABULAR },

    // A boxed block (How to pay).
    box: { borderWidth: 0.75, borderColor: rule, borderRadius: 4, paddingVertical: 12, paddingHorizontal: 14, flexDirection: 'row' },
    boxCol: { flex: 1, paddingRight: 14 },
    boxHead: { fontFamily: sans(), fontWeight: 600, fontSize: T.label, lineHeight: 1.3, color: colors.ink, marginBottom: 5 },

    calloutWrap: { flexDirection: 'row', marginTop: 16 },
    calloutBar: { width: 2, backgroundColor: colors.aqua },
    calloutBody: { flex: 1, backgroundColor: tintOnWhite(colors.sand, 0.275), paddingVertical: 9, paddingHorizontal: 12 },

    footer: {
      position: 'absolute',
      bottom: pg.marginBottomPt,
      left: pg.marginLeftPt,
      right: pg.marginRightPt,
      paddingTop: 6,
      borderTopWidth: 0.5,
      borderTopColor: rule,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
    },
    // No lineHeight here: with one, react-pdf 4.9 lays the fixed, absolutely
    // positioned footer out thousands of points above the page, and it never
    // prints (found on the first real render; the HTML stand-in did not show it).
    footerText: { fontFamily: sans(), fontSize: DOC_TYPE.footer, color: ink2, flex: 1, paddingRight: 12 },
    footerRight: { fontFamily: sans(), fontSize: DOC_TYPE.footer, color: ink2, textAlign: 'right' },

    lockPrimary: { fontFamily: serif(), fontWeight: 600, fontSize: 30, color: colors.bone, letterSpacing: wordmarkLockup.primary.letterSpacing },
    lockSecondary: { fontFamily: sans(), fontWeight: 600, fontSize: 9, color: colors.sand, letterSpacing: wordmarkLockup.secondary.letterSpacing, marginTop: 5 },
    lockRule: { height: wordmarkLockup.rule.widthPt, backgroundColor: colors.aqua, width: 46, marginTop: 10 },
  });
}

// One stylesheet per brand object, not per component render. Replaced when the
// faces are registered, since the stylesheet names them.
let styleCache = new WeakMap<DocumentBrand, ReturnType<typeof makeStyles>>();

export function useStyles() {
  const brand = useBrand();
  let s = styleCache.get(brand);
  if (!s) {
    s = makeStyles(brand);
    styleCache.set(brand, s);
  }
  return s;
}

/* ------------------------------------------------------------- formatting */

/** "$3,000.00" — the currency's own symbol, grouped, always two decimals. */
export function fmtMoney(n: number, currency = 'USD'): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2,
    }).format(n ?? 0);
  } catch {
    return `${currency} ${(n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
}

/** Printed once under a line table. */
export function currencyNote(currency = 'USD'): string {
  return currency === 'USD' ? 'Amounts in US dollars.' : `Amounts in ${currency}.`;
}

const qtyNum = (n: number) =>
  n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

// The unit as the business records it. The catalogue's unit for bulk grades is
// "t" (the lines arrive as "tons"); what a "t" is — metric or short — is spelled
// out once under the table (unitNote), not guessed at here.
const UNIT_ABBR: Record<string, string> = { t: 't', ton: 't', tons: 't', tonne: 't', tonnes: 't' };
const UNIT_PLURAL: Record<string, string> = {
  bag: 'bags', sack: 'sacks', 'super sack': 'super sacks', pallet: 'pallets', drum: 'drums', unit: 'units',
  'short ton': 'short tons',
};

/** "12 t", "40 bags" — the quantity and its unit in one cell. */
export function fmtQtyUnit(n: number, unit?: string): string {
  const u = String(unit ?? '').trim();
  const key = u.toLowerCase();
  const label = UNIT_ABBR[key] ?? (n !== 1 && UNIT_PLURAL[key] ? UNIT_PLURAL[key] : u);
  return label ? `${qtyNum(n)} ${label}` : qtyNum(n);
}

/* -------------------------------------------------------------- BrandMark */

const IN = 72; // pt per inch

/**
 * The raster logo, capped at brand.logo.maxWidthIn. Always on a dark ground —
 * the asset's white outline and pale sky fill disappear on bone or paper.
 */
export function BrandMark({ widthIn }: { widthIn?: number }) {
  const { logo } = useBrand();
  const w = Math.min(widthIn ?? logo.maxWidthIn, logo.maxWidthIn) * IN;
  return <Image src={logo.full} style={{ width: w, height: w / logo.aspect }} />;
}

/**
 * Vector substitute for anything larger than the raster can carry — cover
 * pages, title slides, one-pager mastheads.
 */
export function WordmarkLockup() {
  const s = useStyles();
  const { wordmarkLockup } = useBrand();
  return (
    <View>
      <Text style={s.lockPrimary}>{wordmarkLockup.primary.text}</Text>
      <Text style={s.lockSecondary}>{wordmarkLockup.secondary.text}</Text>
      <View style={s.lockRule} />
    </View>
  );
}

/* -------------------------------------------------------------- DocHeader */

export interface DocHeaderProps {
  docType: string;      // "Invoice", "Quotation", "Technical data sheet"
  docNumber: string;    // "INV-2026-0041"
}

/**
 * The bands. Both sit out of the flow, at the top edge, full bleed:
 *   - the 36pt continuation band is `fixed`, so it repeats on every page;
 *   - page 1's 56pt band follows it in the tree, is not fixed, and so is drawn
 *     once, over the continuation band, on the first page only.
 * The page's top padding clears the short band; DocPage adds a spacer at the
 * head of the flow for the difference on page 1.
 */
export function DocHeader({ docType, docNumber }: DocHeaderProps) {
  const s = useStyles();
  return (
    <>
      <View style={s.bandCont} fixed>
        <BrandMark widthIn={CONT_LOGO_IN} />
        <View style={s.bandRowRight}>
          <Text style={s.bandType}>{docType}</Text>
          <Text style={s.bandNumberCont}>{docNumber}</Text>
        </View>
      </View>
      <View style={s.bandFirst}>
        <BrandMark />
        <View style={s.bandRight}>
          <Text style={s.bandType}>{docType}</Text>
          <Text style={s.bandNumber}>{docNumber}</Text>
        </View>
      </View>
    </>
  );
}

/* ------------------------------------------------------------ SellerBlock */

/** Who the paperwork is from — under the band, right-aligned. */
export function SellerBlock() {
  const s = useStyles();
  const { company } = useBrand();
  const a = company.address;
  const street = [a.line1, a.line2].filter(Boolean).join(' ');
  const city = [a.city, [a.state, a.postal].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return (
    <View style={s.seller}>
      <Text style={s.sellerName}>{company.legalName}</Text>
      {street ? <Text style={s.sellerLine}>{street}</Text> : null}
      {city ? <Text style={s.sellerLine}>{city}</Text> : null}
      {company.phone ? <Text style={s.sellerLine}>{company.phone}</Text> : null}
      {company.email ? <Text style={s.sellerLine}>{company.email}</Text> : null}
    </View>
  );
}

/* -------------------------------------------------------------- DocFooter */

export function DocFooter({ docNumber, legal }: { docNumber: string; legal?: string }) {
  const s = useStyles();
  const brand = useBrand();
  return (
    <View style={s.footer} fixed>
      <Text style={s.footerText}>{legal ?? brand.legalFooter}</Text>
      <Text
        style={s.footerRight}
        render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages} · ${docNumber}`}
      />
    </View>
  );
}

/* ------------------------------------------------------------ page shell */

export interface DocPageProps {
  docType: string;
  docNumber: string;
  /** The document's name, set in the serif: "Invoice", or a product name. */
  title: string;
  legal?: string;
  children: React.ReactNode;
}

export function DocPage({ docType, docNumber, title, legal, children }: DocPageProps) {
  const s = useStyles();
  const { page: pg } = useBrand();
  return (
    <Page size={pg.size} style={s.page}>
      <DocHeader docType={docType} docNumber={docNumber} />
      <View style={s.firstPageSpacer} />
      <View style={s.titleRow}>
        <Text style={s.h1}>{title}</Text>
        <SellerBlock />
      </View>
      {children}
      <DocFooter docNumber={docNumber} legal={legal} />
    </Page>
  );
}

/* -------------------------------------------------------- content pieces */

export const H1   = ({ children }: { children: React.ReactNode }) => <Text style={useStyles().h1}>{children}</Text>;
/** A section heading. Kept with the first 36pt of what follows it. */
export const H2   = ({ children }: { children: React.ReactNode }) => <Text style={useStyles().h2} minPresenceAhead={36}>{children}</Text>;
export const Body = ({ children }: { children: React.ReactNode }) => <Text style={useStyles().body}>{children}</Text>;
export const Note = ({ children }: { children: React.ReactNode }) => <Text style={useStyles().note}>{children}</Text>;
export const Label = ({ children }: { children: React.ReactNode }) => <Text style={useStyles().label}>{children}</Text>;
export const SectionRule = () => <View style={useStyles().rule} />;

/** Kept for anything outside the three templates that still asks for one. */
export const Eyebrow = Label;

export const Callout = ({ children }: { children: React.ReactNode }) => {
  const s = useStyles();
  return (
    <View style={s.calloutWrap} wrap={false}>
      <View style={s.calloutBar} />
      <View style={s.calloutBody}>{children}</View>
    </View>
  );
};

/** A labelled address: "Bill to", then the name (semibold) and its lines. */
export function AddressBlock({ label, name, lines }: { label: string; name: string; lines: string[] }) {
  const s = useStyles();
  return (
    <View>
      <Text style={s.label}>{label}</Text>
      <Text style={s.valueStrong}>{name}</Text>
      {lines.filter(Boolean).map((l, i) => <Text key={i} style={s.value}>{l}</Text>)}
    </View>
  );
}

/** Label/value rows — the dates and terms beside an address. Empty values are left out. */
export function KeyValues({ rows }: { rows: [string, React.ReactNode | undefined | null][] }) {
  const s = useStyles();
  return (
    <View style={s.kvList}>
      {rows.filter(([, v]) => v != null && v !== '').map(([k, v]) => (
        <View key={k} style={s.kvRow}>
          <Text style={s.kvLabel}>{k}</Text>
          <Text style={s.kvValue}>{v}</Text>
        </View>
      ))}
    </View>
  );
}

export interface Column {
  key: string;
  label: string;
  width: number;              // flex weight
  align?: 'left' | 'right';
  numeric?: boolean;
}

const alignOf = (c: Column) => c.align ?? (c.numeric ? 'right' : 'left');

/**
 * A line table. The header row is `fixed`, so a table that runs onto another
 * page carries its header with it; a row never splits. Header cells take the
 * same padding and alignment as the cells under them.
 */
export function SpecTable<T extends Record<string, any>>({
  columns, rows,
}: { columns: Column[]; rows: T[] }) {
  const s = useStyles();
  return (
    <View>
      {/* minPresenceAhead: a head with no room for a row under it moves to the
          next page instead of standing alone at the foot of this one. */}
      <View style={s.tableHeadRow} fixed minPresenceAhead={40}>
        {columns.map((c) => (
          <Text key={c.key} style={[s.tableHeadCell, { flex: c.width, textAlign: alignOf(c) }]}>
            {c.label}
          </Text>
        ))}
      </View>
      {rows.map((r, i) => (
        <View key={i} style={s.tableRow} wrap={false}>
          {columns.map((c) => (
            <Text
              key={c.key}
              style={[s.tableCell, c.numeric ? s.tableCellNum : {}, { flex: c.width, textAlign: alignOf(c) }]}
            >
              {r[c.key]}
            </Text>
          ))}
        </View>
      ))}
    </View>
  );
}

export interface TotalLine { label: string; amount: number }

/**
 * The currency note (and any unit note) under a line table, with the totals
 * beside it. The block never splits across a page.
 */
export function TotalsBlock({
  lines, grandLabel, grand, currency, notes = [],
}: { lines: TotalLine[]; grandLabel: string; grand: number; currency: string; notes?: (string | undefined)[] }) {
  const s = useStyles();
  return (
    <View style={s.underTable} wrap={false}>
      <View style={s.underTableNote}>
        {[currencyNote(currency), ...notes].filter(Boolean).map((n, i) => (
          <Text key={i} style={s.note}>{n}</Text>
        ))}
      </View>
      <View style={s.totals}>
        {lines.map((l) => (
          <View key={l.label} style={s.totalRow}>
            <Text style={s.totalLabel}>{l.label}</Text>
            <Text style={s.totalValue}>{fmtMoney(l.amount, currency)}</Text>
          </View>
        ))}
        <View style={s.grandRow}>
          <Text style={s.grandLabel}>{grandLabel}</Text>
          <Text style={s.grandValue}>{fmtMoney(grand, currency)}</Text>
        </View>
      </View>
    </View>
  );
}

/* ------------------------------------------------------------ doc wrapper */

/**
 * The root of every document, and where the brand enters the tree.
 *
 * Pass the brand a document was generated under — `documents.brand_version`
 * pins it — and the whole page renders in that version's letterhead. Omit it
 * and the static config is used.
 */
export function BrandedDocument({
  title, brand = STATIC_BRAND, children,
}: { title: string; brand?: DocumentBrand; children: React.ReactNode }) {
  const legalName = brand.company.legalName;
  return (
    <Document title={title} author={legalName} producer={legalName}>
      <BrandContext.Provider value={brand}>{children}</BrandContext.Provider>
    </Document>
  );
}

export { BrandContext };
