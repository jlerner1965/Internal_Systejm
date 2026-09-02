/**
 * AragoCor Minerals — shared document primitives (@react-pdf/renderer)
 *
 * Every template composes from these. If a template reaches for a raw color or
 * a raw font size, that's the signal something belongs here instead.
 */

import React from 'react';
import {
  Document, Page, View, Text, Image, StyleSheet, Font,
} from '@react-pdf/renderer';
import brand, {
  colors, type as t, logo, wordmarkLockup, company, page as pg,
} from '../brand/brand.config';

/* ----------------------------------------------------------------- fonts */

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

const heading = () => (fontsRegistered ? t.heading.family : t.heading.fallback);
const body    = () => (fontsRegistered ? t.body.family    : t.body.fallback);
const mono    = () => (fontsRegistered ? t.eyebrow.family : t.eyebrow.fallback);

/* ---------------------------------------------------------------- styles */

const s = StyleSheet.create({
  page: {
    backgroundColor: colors.paper,
    paddingBottom: pg.marginBottomPt + pg.footerPt,
    fontFamily: 'Helvetica',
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
    fontFamily: 'Courier',
    fontSize: t.eyebrow.size,
    letterSpacing: t.eyebrow.letterSpacing,
    color: colors.shore,
  },
  eyebrowOnDark: {
    fontFamily: 'Courier',
    fontSize: t.eyebrow.size,
    letterSpacing: t.eyebrow.letterSpacing,
    color: colors.sand,
  },
  docNumber: {
    fontFamily: 'Helvetica',
    fontSize: 10,
    color: colors.bone,
    marginTop: 3,
    textAlign: 'right',
  },
  body: { fontFamily: 'Helvetica', fontSize: t.body.size, lineHeight: t.body.lineHeight, color: colors.ink },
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
  footerText: { fontFamily: 'Helvetica', fontSize: 7.5, color: colors.shore },
  h1: { fontFamily: 'Times-Roman', fontSize: 22, color: colors.ink, letterSpacing: t.heading.letterSpacing },
  h2: { fontFamily: 'Times-Roman', fontSize: 13, color: colors.ink, marginBottom: 6 },
  rule: { borderBottomWidth: 0.5, borderBottomColor: colors.shore, marginTop: 24, marginBottom: 16 },
  calloutWrap: { flexDirection: 'row', marginVertical: 12 },
  calloutBar: { width: 3, backgroundColor: colors.aqua },
  calloutBody: { flex: 1, backgroundColor: '#F4EFE3', padding: 10 }, // sand @ ~25%
  tableHeadRow: { flexDirection: 'row', backgroundColor: colors.ink, paddingVertical: 6, paddingHorizontal: 8 },
  tableHeadCell: { fontFamily: 'Helvetica', fontSize: 8, color: colors.bone, letterSpacing: 0.6 },
  tableRow: {
    flexDirection: 'row',
    paddingVertical: 7,
    paddingHorizontal: 8,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.shore,
  },
  tableCell: { fontFamily: 'Helvetica', fontSize: t.data.size, color: colors.ink },
  lockPrimary: { fontFamily: 'Times-Roman', fontSize: 30, color: colors.bone, letterSpacing: wordmarkLockup.primary.letterSpacing },
  lockSecondary: { fontFamily: 'Courier', fontSize: 9, color: colors.sand, letterSpacing: wordmarkLockup.secondary.letterSpacing, marginTop: 5 },
  lockRule: { height: wordmarkLockup.rule.widthPt, backgroundColor: colors.aqua, width: 46, marginTop: 10 },
});

/* -------------------------------------------------------------- BrandMark */

const IN = 72; // pt per inch

/**
 * The raster logo, capped at brand.logo.maxWidthIn. Always on a dark ground —
 * the asset's white outline and pale sky fill disappear on bone or paper.
 */
export function BrandMark({ widthIn = logo.maxWidthIn }: { widthIn?: number }) {
  const w = Math.min(widthIn, logo.maxWidthIn) * IN;
  return <Image src={logo.full} style={{ width: w, height: w / logo.aspect }} />;
}

/**
 * Vector substitute for anything larger than the raster can carry — cover
 * pages, title slides, one-pager mastheads.
 */
export function WordmarkLockup() {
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
  return (
    <Page size={pg.size} style={s.page}>
      <DocHeader docType={docType} docNumber={docNumber} />
      <View style={s.content}>{children}</View>
      <DocFooter docNumber={docNumber} legal={legal} />
    </Page>
  );
}

/* -------------------------------------------------------- content pieces */

export const Eyebrow  = ({ children }: { children: React.ReactNode }) => <Text style={s.eyebrow}>{children}</Text>;
export const H1       = ({ children }: { children: React.ReactNode }) => <Text style={s.h1}>{children}</Text>;
export const H2       = ({ children }: { children: React.ReactNode }) => <Text style={s.h2}>{children}</Text>;
export const Body     = ({ children }: { children: React.ReactNode }) => <Text style={s.body}>{children}</Text>;
export const SectionRule = () => <View style={s.rule} />;

export const Callout = ({ children }: { children: React.ReactNode }) => (
  <View style={s.calloutWrap}>
    <View style={s.calloutBar} />
    <View style={s.calloutBody}>{children}</View>
  </View>
);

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

export function BrandedDocument({
  title, children,
}: { title: string; children: React.ReactNode }) {
  return (
    <Document title={title} author={company.legalName} producer={company.legalName}>
      {children}
    </Document>
  );
}

export { colors, brand };
