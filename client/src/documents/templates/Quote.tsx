/**
 * AragoCor Minerals — quote / proforma template
 *
 * Shares its shell, palette and type with the invoice; the differences are
 * what a quote actually is rather than styling:
 *
 *   * a validity period instead of a due date — a quote expires, it does not
 *     fall due;
 *   * no remittance block, because nothing is owed yet;
 *   * an acceptance block at the foot, which is the point of sending one.
 */

import React, { useMemo } from 'react';
import { View, Text, StyleSheet } from '@react-pdf/renderer';
import {
  BrandedDocument, DocPage, H1, H2, SectionRule,
  SpecTable, Callout, Column, useBrand,
  type DocumentBrand,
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
  issueDate: string;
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
  notes?: string;
}

/* ---------------------------------------------------------------- styles */

function makeStyles(colors: DocumentBrand['colors']) {
  return StyleSheet.create({
    metaRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
    metaCol: { flex: 1, paddingRight: 18 },
    metaLabel: { fontFamily: 'Courier', fontSize: 7.5, letterSpacing: 0.9, color: colors.shore, marginBottom: 3 },
    metaValue: { fontFamily: 'Helvetica', fontSize: 10, color: colors.ink, lineHeight: 1.4 },
    totalsWrap: { marginTop: 14, flexDirection: 'row', justifyContent: 'flex-end' },
    totalsBox: { width: 240 },
    totalRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 },
    totalLabel: { fontFamily: 'Helvetica', fontSize: 9.5, color: colors.tide },
    totalValue: { fontFamily: 'Helvetica', fontSize: 9.5, color: colors.ink, textAlign: 'right' },
    grandRow: {
      flexDirection: 'row', justifyContent: 'space-between',
      paddingVertical: 8, marginTop: 4,
      borderTopWidth: 1, borderTopColor: colors.ink,
    },
    grandLabel: { fontFamily: 'Times-Roman', fontSize: 12, color: colors.ink },
    grandValue: { fontFamily: 'Helvetica', fontSize: 13, color: colors.ink, textAlign: 'right' },
    small: { fontFamily: 'Helvetica', fontSize: 8.5, color: colors.tide, lineHeight: 1.5 },

    // Acceptance. Two ruled lines a customer signs and dates — the reason the
    // document exists, so it gets room rather than a footnote.
    acceptWrap: { marginTop: 6 },
    acceptRow: { flexDirection: 'row', marginTop: 20 },
    acceptField: { flex: 2, marginRight: 24 },
    acceptFieldNarrow: { flex: 1 },
    acceptRule: { borderBottomWidth: 0.5, borderBottomColor: colors.ink, height: 1 },
    acceptLabel: {
      fontFamily: 'Courier', fontSize: 7.5, letterSpacing: 0.9,
      color: colors.shore, marginTop: 5,
    },
  });
}

const money = (n: number, ccy: string) =>
  `${ccy} ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const qty = (n: number) =>
  n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

/* -------------------------------------------------------------- template */

const columns: Column[] = [
  { key: 'description', label: 'DESCRIPTION', width: 4.2 },
  { key: 'grade',       label: 'GRADE',       width: 1.1 },
  { key: 'quantity',    label: 'QTY',         width: 1.1, numeric: true },
  { key: 'unit',        label: 'UNIT',        width: 1.2 },
  { key: 'unitPrice',   label: 'UNIT PRICE',  width: 1.5, numeric: true },
  { key: 'amount',      label: 'AMOUNT',      width: 1.6, numeric: true },
];

function QuoteBody({ data }: { data: QuoteData }) {
  const { colors, company } = useBrand();
  const s = useMemo(() => makeStyles(colors), [colors]);

  const rows = data.lines.map((l) => ({
    description: l.description,
    grade: l.grade ?? '—',
    quantity: qty(l.quantity),
    unit: l.unit,
    unitPrice: money(l.unitPrice, data.currency),
    amount: money(l.amount, data.currency),
  }));

  return (
    <DocPage docType="QUOTATION" docNumber={data.docNumber}>

      <H1>Quotation</H1>

      <View style={[s.metaRow, { marginTop: 18 }]}>
        <View style={s.metaCol}>
          <Text style={s.metaLabel}>PREPARED FOR</Text>
          <Text style={s.metaValue}>{data.customer.name}</Text>
          {data.customer.attention && (
            <Text style={s.metaValue}>Attn: {data.customer.attention}</Text>
          )}
          {data.customer.address.map((l, i) => (
            <Text key={i} style={s.metaValue}>{l}</Text>
          ))}
          {data.customer.country && <Text style={s.metaValue}>{data.customer.country}</Text>}
        </View>

        <View style={s.metaCol}>
          <Text style={s.metaLabel}>ISSUED</Text>
          <Text style={s.metaValue}>{data.issueDate}</Text>
          {/* A quote expires; it does not fall due. */}
          <Text style={[s.metaLabel, { marginTop: 8 }]}>VALID UNTIL</Text>
          <Text style={s.metaValue}>{data.validUntil}</Text>
          {data.leadTime && (
            <>
              <Text style={[s.metaLabel, { marginTop: 8 }]}>LEAD TIME</Text>
              <Text style={s.metaValue}>{data.leadTime}</Text>
            </>
          )}
        </View>

        <View style={[s.metaCol, { paddingRight: 0 }]}>
          <Text style={s.metaLabel}>PAYMENT TERMS</Text>
          <Text style={s.metaValue}>{data.terms}</Text>
          {data.incoterms && (
            <>
              <Text style={[s.metaLabel, { marginTop: 8 }]}>DELIVERY</Text>
              <Text style={s.metaValue}>{data.incoterms}</Text>
            </>
          )}
          {data.reference && (
            <>
              <Text style={[s.metaLabel, { marginTop: 8 }]}>YOUR REFERENCE</Text>
              <Text style={s.metaValue}>{data.reference}</Text>
            </>
          )}
          {data.siteCode && (
            <>
              <Text style={[s.metaLabel, { marginTop: 8 }]}>ORIGIN SITE</Text>
              <Text style={s.metaValue}>{data.siteCode}</Text>
            </>
          )}
        </View>
      </View>

      <SectionRule />

      <SpecTable columns={columns} rows={rows} />

      <View style={s.totalsWrap}>
        <View style={s.totalsBox}>
          <View style={s.totalRow}>
            <Text style={s.totalLabel}>Subtotal</Text>
            <Text style={s.totalValue}>{money(data.subtotal, data.currency)}</Text>
          </View>
          {data.freight != null && (
            <View style={s.totalRow}>
              <Text style={s.totalLabel}>Freight</Text>
              <Text style={s.totalValue}>{money(data.freight, data.currency)}</Text>
            </View>
          )}
          {data.tax != null && (
            <View style={s.totalRow}>
              <Text style={s.totalLabel}>Tax</Text>
              <Text style={s.totalValue}>{money(data.tax, data.currency)}</Text>
            </View>
          )}
          <View style={s.grandRow}>
            <Text style={s.grandLabel}>Quoted total</Text>
            <Text style={s.grandValue}>{money(data.total, data.currency)}</Text>
          </View>
        </View>
      </View>

      {data.taxNote && (
        <Text style={[s.small, { marginTop: 10 }]}>{data.taxNote}</Text>
      )}

      {data.notes && (
        <Callout>
          <Text style={s.small}>{data.notes}</Text>
        </Callout>
      )}

      <Text style={[s.small, { marginTop: 12 }]}>
        Questions on this quotation: {company.email} · {company.phone}
      </Text>

      <SectionRule />

      {/* No remittance block: nothing is owed until this is accepted and
          invoiced. What goes here instead is the acceptance — and it is the
          last thing on the page, because a signature block with content
          trailing after it reads as an afterthought. */}
      <View wrap={false}>
        <H2>Acceptance</H2>
        <Text style={s.small}>
          Valid until {data.validUntil}, subject to material availability at the time of
          acceptance. To proceed, sign below and return a copy — an invoice will follow against
          the accepted quantities.
        </Text>

        <View style={s.acceptWrap}>
          <View style={s.acceptRow}>
            <View style={s.acceptField}>
              <View style={s.acceptRule} />
              <Text style={s.acceptLabel}>SIGNED FOR {data.customer.name.toUpperCase()}</Text>
            </View>
            <View style={s.acceptFieldNarrow}>
              <View style={s.acceptRule} />
              <Text style={s.acceptLabel}>DATE</Text>
            </View>
          </View>
          <View style={s.acceptRow}>
            <View style={s.acceptField}>
              <View style={s.acceptRule} />
              <Text style={s.acceptLabel}>NAME AND POSITION</Text>
            </View>
            <View style={s.acceptFieldNarrow}>
              <View style={s.acceptRule} />
              <Text style={s.acceptLabel}>PURCHASE ORDER NO.</Text>
            </View>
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
