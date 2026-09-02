/**
 * AragoCor Minerals — invoice template
 *
 * Reads the Sales module record and the brand it is handed. Renders nothing
 * brand-specific of its own: pass the version a document was generated under
 * and it reproduces that letterhead; pass nothing and it uses the static config.
 */

import React, { useMemo } from 'react';
import { View, Text, StyleSheet } from '@react-pdf/renderer';
import {
  BrandedDocument, DocPage, Eyebrow, H1, H2, Body, SectionRule,
  SpecTable, Callout, Column, useBrand, useStyles,
  type DocumentBrand,
} from '../primitives';

/* ----------------------------------------------------------------- types */

export interface InvoiceLine {
  description: string;
  grade?: string;        // AG-CAL, WT-CAL, GL-CAL, PL-CAL
  quantity: number;
  unit: string;          // "tons", "50 lb bags"
  unitPrice: number;
  amount: number;
}

export interface InvoiceData {
  docNumber: string;
  issueDate: string;
  dueDate: string;
  terms: string;                 // "Net 30"
  poNumber?: string;
  siteCode?: string;             // CA-STK-01
  customer: {
    name: string;
    attention?: string;
    address: string[];
    country?: string;
  };
  shipTo?: { name: string; address: string[]; country?: string };
  lines: InvoiceLine[];
  subtotal: number;
  freight?: number;
  tax?: number;
  taxNote?: string;              // e.g. export exemption basis
  total: number;
  currency: string;              // "USD"
  remittance: string[];          // payment instructions, line per row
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

/** The page body. Split out so it sits inside the brand provider. */
function InvoiceBody({ data }: { data: InvoiceData }) {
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
    <DocPage docType="INVOICE" docNumber={data.docNumber}>

      <H1>Invoice</H1>

      <View style={[s.metaRow, { marginTop: 18 }]}>
        <View style={s.metaCol}>
          <Text style={s.metaLabel}>BILL TO</Text>
          <Text style={s.metaValue}>{data.customer.name}</Text>
          {data.customer.attention && (
            <Text style={s.metaValue}>Attn: {data.customer.attention}</Text>
          )}
          {data.customer.address.map((l, i) => (
            <Text key={i} style={s.metaValue}>{l}</Text>
          ))}
          {data.customer.country && <Text style={s.metaValue}>{data.customer.country}</Text>}
        </View>

        {data.shipTo && (
          <View style={s.metaCol}>
            <Text style={s.metaLabel}>SHIP TO</Text>
            <Text style={s.metaValue}>{data.shipTo.name}</Text>
            {data.shipTo.address.map((l, i) => (
              <Text key={i} style={s.metaValue}>{l}</Text>
            ))}
            {data.shipTo.country && <Text style={s.metaValue}>{data.shipTo.country}</Text>}
          </View>
        )}

        <View style={[s.metaCol, { paddingRight: 0 }]}>
          <Text style={s.metaLabel}>ISSUED</Text>
          <Text style={s.metaValue}>{data.issueDate}</Text>
          <Text style={[s.metaLabel, { marginTop: 8 }]}>DUE</Text>
          <Text style={s.metaValue}>{data.dueDate}</Text>
          <Text style={[s.metaLabel, { marginTop: 8 }]}>TERMS</Text>
          <Text style={s.metaValue}>{data.terms}</Text>
          {data.poNumber && (
            <>
              <Text style={[s.metaLabel, { marginTop: 8 }]}>CUSTOMER PO</Text>
              <Text style={s.metaValue}>{data.poNumber}</Text>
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
            <Text style={s.grandLabel}>Total due</Text>
            <Text style={s.grandValue}>{money(data.total, data.currency)}</Text>
          </View>
        </View>
      </View>

      {data.taxNote && (
        <Text style={[s.small, { marginTop: 10 }]}>{data.taxNote}</Text>
      )}

      <SectionRule />

      <H2>Remittance</H2>
      {data.remittance.map((l, i) => (
        <Text key={i} style={s.small}>{l}</Text>
      ))}

      {data.notes && (
        <Callout>
          <Text style={s.small}>{data.notes}</Text>
        </Callout>
      )}

      <Text style={[s.small, { marginTop: 16 }]}>
        Questions on this invoice: {company.email} · {company.phone}
      </Text>

    </DocPage>
  );
}

export function Invoice({ data, brand }: { data: InvoiceData; brand?: DocumentBrand }) {
  return (
    <BrandedDocument title={`Invoice ${data.docNumber}`} brand={brand}>
      <InvoiceBody data={data} />
    </BrandedDocument>
  );
}

export default Invoice;
