/**
 * AragoCor Minerals — technical data sheet
 *
 * The sheet's structure is not written here. It is read from tds-format.ts —
 * the same definition emitted for the website resources library (spec §5) — so
 * a sheet published to aragocorminerals.com and one attached to a quote report
 * the same sections, in the same order, with the same units and test methods.
 * Changing the format means changing that file, and both follow.
 *
 * This renderer carries no measured values either. A technical data sheet is a
 * claim (spec §7), so nothing is ever filled in here:
 *   - a customer copy (omitEmpty, the default) leaves out every row the lab has
 *     not given a value for, and any section left with no values at all;
 *   - an internal copy (omitEmpty={false}) keeps every row of the format and
 *     states "Not established" where there is no figure, because a blank cell
 *     invites a reader to assume.
 *
 * Design v2 (design/SPEC.md, "Customer documents"): Geist throughout with the
 * product name in the serif; readable labels; "2 Sep 2026" dates; "Prepared by"
 * names the department, not a person.
 */

import React from 'react';
import { View, Text, StyleSheet } from '@react-pdf/renderer';
import {
  BrandedDocument, DocPage, H2, Body, Note, Callout, CELL_PAD,
  useStyles, fmtDate, type DocumentBrand,
} from '../primitives';
import {
  TDS_SECTIONS, NOT_ESTABLISHED, COMPLIANCE_LABELS,
  type TdsData, type TdsProperty, type TdsSection,
} from '../tds-format';

export type { TdsData };

/** Who a sheet is prepared by, when the sheet does not name a department. */
export const TDS_DEPARTMENT = 'AragoCor Technical';

/* ---------------------------------------------------------------- styles */

const t = StyleSheet.create({
  identity: { flexDirection: 'row', marginTop: 20 },
  identityCol: { flex: 1, paddingRight: 18 },
  identityGap: { marginTop: 9 },
  section: { marginTop: 18 },
  bullet: { flexDirection: 'row', marginTop: 3 },
});

// Property tables: analyte, value, unit, method. The unit keeps its own column
// (spec §4) so the figures stay in one line of sight: the value is set right,
// the unit left, and the 8pt padding on each cell keeps them apart. The value
// column is wide enough for a descriptive value ("Off-white granular solid")
// on one line.
const COLS = { label: 3.7, value: 2.8, unit: 1.3, method: 2.2 };

const hasValue = (v: unknown) => v != null && String(v).trim() !== '';

function PropertyTable({
  rows, values, firstColumn, showMethod = true,
}: {
  rows: TdsProperty[];
  values: Record<string, string> | undefined;
  firstColumn: string;
  showMethod?: boolean;
}) {
  const s = useStyles();
  const head = (label: string, flex: number, align: 'left' | 'right' = 'left') => (
    <Text style={[s.tableHeadCell, { flex, textAlign: align }]}>{label}</Text>
  );
  return (
    <View>
      {/* fixed: a data table that continues onto the next page carries its
          header with it, rather than leaving a reader to guess the columns. */}
      <View style={s.tableHeadRow} fixed minPresenceAhead={40}>
        {head(firstColumn, COLS.label)}
        {head('Typical', COLS.value, 'right')}
        {head('Unit', COLS.unit)}
        {showMethod && head('Method', COLS.method)}
      </View>
      {rows.map((r) => {
        const v = values?.[r.key];
        const given = hasValue(v);
        return (
          <View key={r.key} style={s.tableRow} wrap={false}>
            <Text style={[s.tableCell, { flex: COLS.label }]}>{r.label}</Text>
            <Text style={[s.tableCell, s.tableCellNum, given ? {} : s.tableCellAbsent, { flex: COLS.value, textAlign: 'right' }]}>
              {given ? v : NOT_ESTABLISHED}
            </Text>
            {/* A unit only stands against a figure that exists. */}
            <Text style={[s.tableCell, { flex: COLS.unit }]}>{given ? (r.unit ?? '') : ''}</Text>
            {showMethod && <Text style={[s.tableCell, { flex: COLS.method }]}>{r.method ?? '—'}</Text>}
          </View>
        );
      })}
    </View>
  );
}

/* -------------------------------------------------------------- template */

function TdsBody({ data, omitEmpty }: { data: TdsData; omitEmpty: boolean }) {
  const s = useStyles();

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
          <View key={section.key} style={t.section}>
            <H2>{section.heading}</H2>
            <Body>{text}</Body>
          </View>
        );
      }
      case 'properties':
      case 'sieve': {
        const values = section.key === 'analysis' ? data.analysis
          : section.key === 'physical' ? data.physical
          : data.gradation;
        const all = section.rows ?? [];
        // A customer copy states only what the lab has given; a section with
        // nothing given is left out, heading, note and all.
        const rows = omitEmpty ? all.filter((r) => hasValue(values?.[r.key])) : all;
        if (!rows.length) return null;
        return (
          <View key={section.key} style={t.section}>
            <H2>{section.heading}</H2>
            <PropertyTable
              rows={rows}
              values={values}
              firstColumn={section.kind === 'sieve' ? 'Sieve' : 'Property'}
              showMethod={section.kind === 'properties'}
            />
            {section.note && <View style={{ marginTop: 6 }}><Note>{section.note}</Note></View>}
          </View>
        );
      }
      case 'list': {
        if (!data.applications?.length) return null;
        return (
          <View key={section.key} style={t.section}>
            <H2>{section.heading}</H2>
            {data.applications.map((a, i) => (
              <View key={i} style={t.bullet}>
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
          <View key={section.key} style={t.section}>
            <H2>{section.heading}</H2>
            {/* Each position states where it stands. An application that has
                been filed must not read as one that has been granted. These
                are the company's stated positions, not lab values, so a
                customer copy keeps them all. */}
            {data.compliance.map((c, i) => (
              <View key={i} style={t.bullet}>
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

  const rev = data.revision;
  const revision = `${rev.revision} · ${fmtDate(rev.date)}${rev.supersedes ? ` · supersedes ${rev.supersedes}` : ''}`;

  return (
    <DocPage docType="Technical data sheet" docNumber={data.docNumber} title={data.productName}>

      <View style={t.identity}>
        <View style={t.identityCol}>
          <Text style={s.label}>Grade</Text>
          <Text style={s.valueStrong}>{data.gradeCode}</Text>
          {data.origin && (
            <View style={t.identityGap}>
              <Text style={s.label}>Origin</Text>
              <Text style={s.value}>{data.origin}</Text>
            </View>
          )}
        </View>
        <View style={t.identityCol}>
          {data.chemicalName && (
            <View>
              <Text style={s.label}>Chemical name</Text>
              <Text style={s.value}>{data.chemicalName}</Text>
            </View>
          )}
          {data.casNumber && (
            <View style={data.chemicalName ? t.identityGap : {}}>
              <Text style={s.label}>CAS number</Text>
              <Text style={s.value}>{data.casNumber}</Text>
            </View>
          )}
        </View>
        {/* Document control: the sheet, its revision, and who stands behind
            it — a department, not a person: the sheet outlives whoever typed it. */}
        <View style={[t.identityCol, { paddingRight: 0 }]}>
          <Text style={s.label}>Sheet</Text>
          <Text style={s.value}>{data.docNumber}</Text>
          <View style={t.identityGap}>
            <Text style={s.label}>Revision</Text>
            <Text style={s.value}>{revision}</Text>
          </View>
          <View style={t.identityGap}>
            <Text style={s.label}>Prepared by</Text>
            <Text style={s.value}>{rev.department || TDS_DEPARTMENT}</Text>
          </View>
        </View>
      </View>

      {data.synonyms && <View style={{ marginTop: 10 }}><Note>Also known as: {data.synonyms}</Note></View>}

      {TDS_SECTIONS.map(renderSection)}

      <Callout>
        {/* The standard limitation. It is not legal copy about payment or
            liability terms — those are still unapproved (spec §9) — it is the
            statement that typical values are not a specification, which is what
            makes the numbers above honest. */}
        <Note>
          Values shown are typical results from routine production testing and do not constitute a
          specification. Material is sold subject to the grade agreed in the relevant supply
          agreement. Users are responsible for determining suitability for their own application.
        </Note>
      </Callout>

    </DocPage>
  );
}

export function TDS({ data, brand, omitEmpty = true }: {
  data: TdsData;
  brand?: DocumentBrand;
  /** Customer copy (default): leave out rows and sections with no lab value. */
  omitEmpty?: boolean;
}) {
  return (
    <BrandedDocument title={`${data.docNumber} — ${data.productName}`} brand={brand}>
      <TdsBody data={data} omitEmpty={omitEmpty} />
    </BrandedDocument>
  );
}

export default TDS;
