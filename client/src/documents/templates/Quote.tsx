/**
 * AragoCor Minerals — quote / proforma template
 *
 * Shares its shell, palette and type with the invoice; the differences are
 * what a quote actually is rather than styling:
 *
 *   * a validity period instead of a due date — a quote expires, it does not
 *     fall due;
 *   * no "How to pay" block, because nothing is owed yet;
 *   * an acceptance block at the foot, which is the point of sending one.
 *
 * Design v2 (design/SPEC.md, "Customer documents"): the same system as the
 * invoice — seller's block, readable labels, "2 Sep 2026" dates (the validity
 * line included), quantity and unit in one cell, and a Freight line in the
 * totals whenever the quote carries freight.
 */

import React from 'react';
import { View, Text, StyleSheet } from '@react-pdf/renderer';
import {
  BrandedDocument, DocPage, H2, Body, Note, Callout, SpecTable, TotalsBlock,
  AddressBlock, KeyValues, Column, useBrand, useStyles,
  fmtDate, fmtMoney, fmtQtyUnit,
  type DocumentBrand, type TotalLine,
} from '../primitives';

/* ----------------------------------------------------------------- types */

export interface QuoteLine {
  description: string;
  grade?: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  amount: number;
}

export interface QuoteData {
  docNumber: string;
  issueDate: string;             // ISO date; printed "2 Sep 2026"
  validUntil: string;            // instead of a due date
  terms: string;                 // payment terms offered, e.g. "Net 30 from invoice"
  leadTime?: string;             // "6–8 weeks from acceptance"
  incoterms?: string;            // "FOB Freeport, Bahamas"
  siteCode?: string;
  reference?: string;            // the customer's enquiry reference
  customer: {
    name: string;
    attention?: string;
    address: string[];
    country?: string;
  };
  lines: QuoteLine[];
  subtotal: number;
  freight?: number;
  tax?: number;
  taxNote?: string;
  total: number;
  currency: string;
  /** What the unit abbreviation means, printed once under the table ("t = …"). */
  unitNote?: string;
  notes?: string;
}

/* ---------------------------------------------------------------- styles */

// Acceptance. Two ruled lines a customer signs and dates — the reason the
// document exists, so it gets room rather than a footnote.
const accept = StyleSheet.create({
  wrap: { marginTop: 4 },
  row: { flexDirection: 'row', marginTop: 26 },
  field: { flex: 2, marginRight: 24 },
  fieldNarrow: { flex: 1 },
});

/* -------------------------------------------------------------- template */

const columns: Column[] = [
  { key: 'description', label: 'Description', width: 2.7 },
  { key: 'grade',       label: 'Grade',       width: 0.9 },
  { key: 'quantity',    label: 'Quantity',    width: 1.5, numeric: true }, // room for "12.5 short tons"
  { key: 'unitPrice',   label: 'Unit price',  width: 1.2, numeric: true },
  { key: 'amount',      label: 'Amount',      width: 1.3, numeric: true },
];

function SignLine({ label, narrow }: { label: string; narrow?: boolean }) {
  const s = useStyles();
  const { colors } = useBrand();
  return (
    <View style={narrow ? accept.fieldNarrow : accept.field}>
      <View style={{ borderBottomWidth: 0.75, borderBottomColor: colors.ink, height: 1 }} />
      <Text style={[s.label, { marginTop: 5 }]}>{label}</Text>
    </View>
  );
}

function QuoteBody({ data }: { data: QuoteData }) {
  const s = useStyles();

  const rows = data.lines.map((l) => ({
    description: l.description,
    grade: l.grade ?? '—',
    quantity: fmtQtyUnit(l.quantity, l.unit),
    unitPrice: fmtMoney(l.unitPrice, data.currency),
    amount: fmtMoney(l.amount, data.currency),
  }));

  const totals: TotalLine[] = [
    { label: 'Subtotal', amount: data.subtotal },
    ...(data.freight != null ? [{ label: 'Freight', amount: data.freight }] : []),
    ...(data.tax != null ? [{ label: 'Tax', amount: data.tax }] : []),
  ];

  const validUntil = fmtDate(data.validUntil);

  return (
    <DocPage docType="Quotation" docNumber={data.docNumber} title="Quotation">

      <View style={s.metaRow}>
        <View style={s.metaCol}>
          <AddressBlock
            label="Prepared for"
            name={data.customer.name}
            lines={[
              data.customer.attention ? `Attn: ${data.customer.attention}` : '',
              ...data.customer.address,
              data.customer.country ?? '',
            ]}
          />
        </View>

        {/* A quote expires; it does not fall due. */}
        <KeyValues rows={[
          ['Issued', fmtDate(data.issueDate)],
          ['Valid until', validUntil],
          ['Lead time', data.leadTime],
          ['Payment terms', data.terms],
          ['Delivery', data.incoterms],
          ['Your reference', data.reference],
          ['Origin site', data.siteCode],
        ]} />
      </View>

      <View style={{ marginTop: 24 }}>
        <SpecTable columns={columns} rows={rows} />
      </View>

      <TotalsBlock
        lines={totals}
        grandLabel="Quoted total"
        grand={data.total}
        currency={data.currency}
        notes={[data.unitNote, data.taxNote]}
      />

      {data.notes && (
        <Callout>
          <Note>{data.notes}</Note>
        </Callout>
      )}

      {/* Nothing is owed until this is accepted and invoiced, so there is no
          How to pay block. What goes here instead is the acceptance — and it
          is the last thing on the page, because a signature block with content
          trailing after it reads as an afterthought. */}
      <View style={{ marginTop: 26 }} wrap={false}>
        <H2>Acceptance</H2>
        <Body>
          Valid until {validUntil}, subject to material availability at the time of acceptance.
          To proceed, sign below and return a copy — an invoice will follow against the accepted
          quantities.
        </Body>

        <View style={accept.wrap}>
          <View style={accept.row}>
            <SignLine label={`Signed for ${data.customer.name}`} />
            <SignLine label="Date" narrow />
          </View>
          <View style={accept.row}>
            <SignLine label="Name and position" />
            <SignLine label="Purchase order no." narrow />
          </View>
        </View>
      </View>

    </DocPage>
  );
}

export function Quote({ data, brand }: { data: QuoteData; brand?: DocumentBrand }) {
  return (
    <BrandedDocument title={`Quotation ${data.docNumber}`} brand={brand}>
      <QuoteBody data={data} />
    </BrandedDocument>
  );
}

export default Quote;
