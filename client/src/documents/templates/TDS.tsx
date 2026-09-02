/**
 * AragoCor Minerals — technical data sheet
 *
 * The sheet's structure is not written here. It is read from tds-format.ts —
 * the same definition emitted for the website resources library (spec §5) — so
 * a sheet published to aragocorminerals.com and one attached to a quote report
 * the same sections, in the same order, with the same units and test methods.
 * Changing the format means changing that file, and both follow.
 *
 * This renderer carries no measured values either. Where the lab has given no
 * figure the sheet says so, because a technical data sheet is a claim (spec §7)
 * and a blank cell invites a reader to assume.
 */

import React, { useMemo } from 'react';
import { View, Text, StyleSheet } from '@react-pdf/renderer';
import {
  BrandedDocument, DocPage, H1, H2, SectionRule, Callout,
  useBrand, type DocumentBrand,
} from '../primitives';
import {
  TDS_SECTIONS, NOT_ESTABLISHED, COMPLIANCE_LABELS,
  type TdsData, type TdsProperty, type TdsSection,
} from '../tds-format';

export type { TdsData };

/* ---------------------------------------------------------------- styles */

function makeStyles(colors: DocumentBrand['colors']) {
  return StyleSheet.create({
    identity: { flexDirection: 'row', marginTop: 16, marginBottom: 4 },
    identityCol: { flex: 1, paddingRight: 18 },
    label: { fontFamily: 'Courier', fontSize: 7.5, letterSpacing: 0.9, color: colors.shore, marginBottom: 3 },
    value: { fontFamily: 'Helvetica', fontSize: 10, color: colors.ink, lineHeight: 1.4 },
    body: { fontFamily: 'Helvetica', fontSize: 9.5, color: colors.ink, lineHeight: 1.5 },
    small: { fontFamily: 'Helvetica', fontSize: 8.5, color: colors.tide, lineHeight: 1.5 },

    // Property tables: analyte, value, unit, method. Units get their own column
    // (spec §4, SpecTable) so the numbers stay in one line of sight.
    headRow: { flexDirection: 'row', backgroundColor: colors.ink, paddingVertical: 6, paddingHorizontal: 8, marginTop: 6 },
    headCell: { fontFamily: 'Helvetica', fontSize: 8, color: colors.bone, letterSpacing: 0.6 },
    row: {
      flexDirection: 'row', paddingVertical: 6, paddingHorizontal: 8,
      borderBottomWidth: 0.5, borderBottomColor: colors.shore,
    },
    cell: { fontFamily: 'Helvetica', fontSize: 9.5, color: colors.ink },
    // An unreported figure is stated, not left blank for a reader to fill in.
    cellAbsent: { fontFamily: 'Helvetica', fontSize: 9.5, color: colors.tide },
    bullet: { flexDirection: 'row', marginTop: 3 },
    bulletMark: { fontFamily: 'Helvetica', fontSize: 9.5, color: colors.shore, width: 12 },

    revision: {
      flexDirection: 'row', marginTop: 14, paddingTop: 8,
      borderTopWidth: 0.5, borderTopColor: colors.shore,
    },
    revisionCol: { flex: 1 },
  });
}

const COLS = { label: 4.6, value: 2, unit: 1.4, method: 2.2 };

function PropertyTable({
  rows, values, s, showMethod = true,
}: {
  rows: TdsProperty[];
  values: Record<string, string> | undefined;
  s: ReturnType<typeof makeStyles>;
  showMethod?: boolean;
}) {
  return (
    <View>
      {/* fixed: a data table that continues onto the next page carries its
          header with it, rather than leaving a reader to guess the columns. */}
      <View style={s.headRow} fixed>
        <Text style={[s.headCell, { flex: COLS.label }]}>PROPERTY</Text>
        <Text style={[s.headCell, { flex: COLS.value, textAlign: 'right' }]}>TYPICAL</Text>
        <Text style={[s.headCell, { flex: COLS.unit }]}>UNIT</Text>
        {showMethod && <Text style={[s.headCell, { flex: COLS.method }]}>METHOD</Text>}
      </View>
      {rows.map((r) => {
        const v = values?.[r.key];
        return (
          <View key={r.key} style={s.row} wrap={false}>
            <Text style={[s.cell, { flex: COLS.label }]}>{r.label}</Text>
            <Text style={[v ? s.cell : s.cellAbsent, { flex: COLS.value, textAlign: 'right' }]}>
              {v || NOT_ESTABLISHED}
            </Text>
            <Text style={[s.cell, { flex: COLS.unit }]}>{v ? (r.unit ?? '') : ''}</Text>
            {showMethod && <Text style={[s.cell, { flex: COLS.method }]}>{r.method ?? '—'}</Text>}
          </View>
        );
      })}
    </View>
  );
}

/* -------------------------------------------------------------- template */

function TdsBody({ data }: { data: TdsData }) {
  const { colors, company } = useBrand();
  const s = useMemo(() => makeStyles(colors), [colors]);

  // The order and headings come from the shared format, not from this file.
  const renderSection = (section: TdsSection) => {
    switch (section.kind) {
      case 'prose': {
        const text = section.key === 'description' ? data.description
          : section.key === 'handling' ? data.handling
          : section.key === 'packaging' ? data.packaging
          : undefined;
        if (!text) return null;
        return (
          <View key={section.key}>
            <H2>{section.heading}</H2>
            <Text style={s.body}>{text}</Text>
          </View>
        );
      }
      case 'properties':
      case 'sieve': {
        const values = section.key === 'analysis' ? data.analysis
          : section.key === 'physical' ? data.physical
          : data.gradation;
        return (
          <View key={section.key}>
            <H2>{section.heading}</H2>
            <PropertyTable rows={section.rows ?? []} values={values} s={s} showMethod={section.kind === 'properties'} />
            {section.note && <Text style={[s.small, { marginTop: 6 }]}>{section.note}</Text>}
          </View>
        );
      }
      case 'list': {
        if (!data.applications?.length) return null;
        return (
          <View key={section.key}>
            <H2>{section.heading}</H2>
            {data.applications.map((a, i) => (
              <View key={i} style={s.bullet}>
                <Text style={s.bulletMark}>—</Text>
                <Text style={[s.body, { flex: 1 }]}>{a}</Text>
              </View>
            ))}
          </View>
        );
      }
      case 'compliance': {
        if (!data.compliance?.length) return null;
        return (
          <View key={section.key}>
            <H2>{section.heading}</H2>
            {/* Each position states where it stands. An application that has
                been filed must not read as one that has been granted. */}
            {data.compliance.map((c, i) => (
              <View key={i} style={s.bullet}>
                <Text style={s.bulletMark}>—</Text>
                {/* One string, not three children: the label and its state
                    must not wrap apart, or "OMRI listing:" could sit on one
                    line and "Application filed" on the next. */}
                <Text style={[s.body, { flex: 1 }]}>
                  {`${c.label}: ${COMPLIANCE_LABELS[c.state]}${c.detail ? ` — ${c.detail}` : ''}`}
                </Text>
              </View>
            ))}
          </View>
        );
      }
      default:
        return null;
    }
  };

  return (
    <DocPage docType="TECHNICAL DATA SHEET" docNumber={data.docNumber}>

      <H1>{data.productName}</H1>

      <View style={s.identity}>
        <View style={s.identityCol}>
          <Text style={s.label}>GRADE</Text>
          <Text style={s.value}>{data.gradeCode}</Text>
          {data.origin && (
            <>
              <Text style={[s.label, { marginTop: 8 }]}>ORIGIN</Text>
              <Text style={s.value}>{data.origin}</Text>
            </>
          )}
        </View>
        <View style={s.identityCol}>
          {data.chemicalName && (
            <>
              <Text style={s.label}>CHEMICAL NAME</Text>
              <Text style={s.value}>{data.chemicalName}</Text>
            </>
          )}
          {data.casNumber && (
            <>
              <Text style={[s.label, { marginTop: 8 }]}>CAS NUMBER</Text>
              <Text style={s.value}>{data.casNumber}</Text>
            </>
          )}
        </View>
        <View style={[s.identityCol, { paddingRight: 0 }]}>
          <Text style={s.label}>SHEET</Text>
          <Text style={s.value}>{data.docNumber}</Text>
          <Text style={[s.label, { marginTop: 8 }]}>REVISION</Text>
          <Text style={s.value}>{data.revision.revision} · {data.revision.date}</Text>
        </View>
      </View>

      {data.synonyms && <Text style={s.small}>Also known as: {data.synonyms}</Text>}

      <SectionRule />

      {TDS_SECTIONS.map(renderSection)}

      <View style={s.revision} wrap={false}>
        <View style={s.revisionCol}>
          <Text style={s.label}>REVISION</Text>
          <Text style={s.small}>
            {data.revision.revision} · {data.revision.date}
            {data.revision.supersedes ? ` · supersedes ${data.revision.supersedes}` : ''}
          </Text>
        </View>
        {data.revision.preparedBy && (
          <View style={s.revisionCol}>
            <Text style={s.label}>PREPARED BY</Text>
            <Text style={s.small}>{data.revision.preparedBy}</Text>
          </View>
        )}
        <View style={s.revisionCol}>
          <Text style={s.label}>ENQUIRIES</Text>
          <Text style={s.small}>{company.email} · {company.phone}</Text>
        </View>
      </View>

      <Callout>
        {/* The standard limitation. It is not legal copy about payment or
            liability terms — those are still unapproved (spec §9) — it is the
            statement that typical values are not a specification, which is what
            makes the numbers above honest. */}
        <Text style={s.small}>
          Values shown are typical results from routine production testing and do not constitute a
          specification. Material is sold subject to the grade agreed in the relevant supply
          agreement. Users are responsible for determining suitability for their own application.
        </Text>
      </Callout>

    </DocPage>
  );
}

export function TDS({ data, brand }: { data: TdsData; brand?: DocumentBrand }) {
  return (
    <BrandedDocument title={`${data.docNumber} — ${data.productName}`} brand={brand}>
      <TdsBody data={data} />
    </BrandedDocument>
  );
}

export default TDS;
