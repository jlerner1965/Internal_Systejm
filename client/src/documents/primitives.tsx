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

/* ----------------------------------------------------------------- fonts */

/**
 * react-pdf hyphenates long words at line ends by default, which turns a
 * chemical name into "poly-morph" and a grade code into something a reader has
 * to reassemble. These are reference documents; nothing here is set justified,
 * so hyphenation buys no evenness and costs precision.
 */
Font.registerHyphenationCallback((word) => [word]);

let fontsRegistered = false;

/**
 * Call once at app start. Fonts must be served from your own origin — react-pdf
 * fetches them at render time. If a registration throws, templates fall back to
 * the built-in Helvetica/Times-Roman/Courier and still render correctly, just
 * less distinctively.
 */
export function registerBrandFonts(basePath = '/fonts') {
  if (fontsRegistered) return;
  try {
    Font.register({
      family: 'Source Serif 4',
      fonts: [
        { src: `${basePath}/SourceSerif4-SemiBold.ttf`, fontWeight: 600 },
        { src: `${basePath}/SourceSerif4-Regular.ttf`,  fontWeight: 400 },
      ],
    });
    Font.register({
      family: 'Inter',
      fonts: [
        { src: `${basePath}/Inter-Regular.ttf`,  fontWeight: 400 },
        { src: `${basePath}/Inter-Medium.ttf`,   fontWeight: 500 },
        { src: `${basePath}/Inter-SemiBold.ttf`, fontWeight: 600 },
      ],
    });
    Font.register({
      family: 'IBM Plex Mono',
      fonts: [{ src: `${basePath}/IBMPlexMono-Regular.ttf`, fontWeight: 400 }],
    });
    fontsRegistered = true;
  } catch (err) {
    console.warn('[brand] font registration failed, using PDF base fonts', err);
  }
}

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

/* ---------------------------------------------------------------- styles */

const heading = () => 'Times-Roman';
const body    = () => 'Helvetica';
const mono    = () => 'Courier';

/**
 * The callout ground is `sand` laid over white — a tint, not a token, so it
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

function makeStyles(b: DocumentBrand) {
  const { colors, type: t, page: pg, wordmarkLockup } = b;
  return StyleSheet.create({
    page: {
      backgroundColor: colors.paper,
      paddingBottom: pg.marginBottomPt + pg.footerPt,
      fontFamily: body(),
      fontSize: t.body.size,
      color: colors.ink,
    },
    bandFirst: {
      height: pg.headerBandPt,
      backgroundColor: colors.ink,
      paddingHorizontal: pg.marginLeftPt,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    bandCont: {
      height: pg.headerBandContinuationPt,
      backgroundColor: colors.ink,
      paddingHorizontal: pg.marginLeftPt,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    eyebrow: {
      fontFamily: mono(),
      fontSize: t.eyebrow.size,
      letterSpacing: t.eyebrow.letterSpacing,
      color: colors.shore,
    },
    eyebrowOnDark: {
      fontFamily: mono(),
      fontSize: t.eyebrow.size,
      letterSpacing: t.eyebrow.letterSpacing,
      color: colors.sand,
    },
    docNumber: {
      fontFamily: body(),
      fontSize: 10,
      color: colors.bone,
      marginTop: 3,
      textAlign: 'right',
    },
    body: { fontFamily: body(), fontSize: t.body.size, lineHeight: t.body.lineHeight, color: colors.ink },
    content: { paddingHorizontal: pg.marginLeftPt, paddingTop: 28 },
    footer: {
      position: 'absolute',
      bottom: pg.marginBottomPt,
      left: pg.marginLeftPt,
      right: pg.marginRightPt,
      paddingTop: 6,
      borderTopWidth: 0.5,
      borderTopColor: colors.shore,
      flexDirection: 'row',
      justifyContent: 'space-between',
    },
    footerText: { fontFamily: body(), fontSize: 7.5, color: colors.shore },
    h1: { fontFamily: heading(), fontSize: 22, color: colors.ink, letterSpacing: t.heading.letterSpacing },
    h2: { fontFamily: heading(), fontSize: 13, color: colors.ink, marginBottom: 6 },
    rule: { borderBottomWidth: 0.5, borderBottomColor: colors.shore, marginTop: 24, marginBottom: 16 },
    calloutWrap: { flexDirection: 'row', marginVertical: 12 },
    calloutBar: { width: 3, backgroundColor: colors.aqua },
    calloutBody: { flex: 1, backgroundColor: tintOnWhite(colors.sand, 0.275), padding: 10 },
    tableHeadRow: { flexDirection: 'row', backgroundColor: colors.ink, paddingVertical: 6, paddingHorizontal: 8 },
    tableHeadCell: { fontFamily: body(), fontSize: 8, color: colors.bone, letterSpacing: 0.6 },
    tableRow: {
      flexDirection: 'row',
      paddingVertical: 7,
      paddingHorizontal: 8,
      borderBottomWidth: 0.5,
      borderBottomColor: colors.shore,
    },
    tableCell: { fontFamily: body(), fontSize: t.data.size, color: colors.ink },
    lockPrimary: { fontFamily: heading(), fontSize: 30, color: colors.bone, letterSpacing: wordmarkLockup.primary.letterSpacing },
    lockSecondary: { fontFamily: mono(), fontSize: 9, color: colors.sand, letterSpacing: wordmarkLockup.secondary.letterSpacing, marginTop: 5 },
    lockRule: { height: wordmarkLockup.rule.widthPt, backgroundColor: colors.aqua, width: 46, marginTop: 10 },
  });
}

// One stylesheet per brand object, not per component render.
const styleCache = new WeakMap<DocumentBrand, ReturnType<typeof makeStyles>>();

export function useStyles() {
  const brand = useBrand();
  let s = styleCache.get(brand);
  if (!s) {
    s = makeStyles(brand);
    styleCache.set(brand, s);
  }
  return s;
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
  docType: string;      // "INVOICE", "QUOTATION", "TECHNICAL DATA SHEET"
  docNumber: string;    // "INV-2026-0041"
}

export function DocHeader({ docType, docNumber }: DocHeaderProps) {
  const s = useStyles();
  return (
    <View style={s.bandFirst} fixed>
      <BrandMark />
      <View>
        <Text style={s.eyebrowOnDark}>{docType}</Text>
        <Text style={s.docNumber}>{docNumber}</Text>
      </View>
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
        style={s.footerText}
        render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`}
      />
      <Text style={s.footerText}>{docNumber}</Text>
    </View>
  );
}

/* ------------------------------------------------------------ page shell */

export interface DocPageProps {
  docType: string;
  docNumber: string;
  legal?: string;
  children: React.ReactNode;
}

export function DocPage({ docType, docNumber, legal, children }: DocPageProps) {
  const s = useStyles();
  const { page: pg } = useBrand();
  return (
    <Page size={pg.size} style={s.page}>
      <DocHeader docType={docType} docNumber={docNumber} />
      <View style={s.content}>{children}</View>
      <DocFooter docNumber={docNumber} legal={legal} />
    </Page>
  );
}

/* -------------------------------------------------------- content pieces */

export const Eyebrow = ({ children }: { children: React.ReactNode }) => <Text style={useStyles().eyebrow}>{children}</Text>;
export const H1      = ({ children }: { children: React.ReactNode }) => <Text style={useStyles().h1}>{children}</Text>;
export const H2      = ({ children }: { children: React.ReactNode }) => <Text style={useStyles().h2}>{children}</Text>;
export const Body    = ({ children }: { children: React.ReactNode }) => <Text style={useStyles().body}>{children}</Text>;
export const SectionRule = () => <View style={useStyles().rule} />;

export const Callout = ({ children }: { children: React.ReactNode }) => {
  const s = useStyles();
  return (
    <View style={s.calloutWrap}>
      <View style={s.calloutBar} />
      <View style={s.calloutBody}>{children}</View>
    </View>
  );
};

export interface Column {
  key: string;
  label: string;
  width: number;              // flex weight
  align?: 'left' | 'right';
  numeric?: boolean;
}

export function SpecTable<T extends Record<string, any>>({
  columns, rows,
}: { columns: Column[]; rows: T[] }) {
  const s = useStyles();
  return (
    <View>
      <View style={s.tableHeadRow}>
        {columns.map((c) => (
          <Text key={c.key} style={[s.tableHeadCell, { flex: c.width, textAlign: c.align ?? 'left' }]}>
            {c.label}
          </Text>
        ))}
      </View>
      {rows.map((r, i) => (
        <View key={i} style={s.tableRow} wrap={false}>
          {columns.map((c) => (
            <Text
              key={c.key}
              style={[s.tableCell, { flex: c.width, textAlign: c.align ?? (c.numeric ? 'right' : 'left') }]}
            >
              {r[c.key]}
            </Text>
          ))}
        </View>
      ))}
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
