/**
 * AragoCor Minerals — invoice template
 *
 * Reads the Sales module record and the brand it is handed. Renders nothing
 * brand-specific of its own: pass the version a document was generated under
 * and it reproduces that letterhead; pass nothing and it uses the static config.
 *
 * Design v2 (design/SPEC.md, "Customer documents"): the seller's block under
 * the band; readable sentence-case labels; "2 Sep 2026" dates; quantity and
 * unit in one right-aligned cell; a totals block that never splits; and the
 * "How to pay" block, which an invoice cannot be issued without.
 */

import React from 'react';
import { View, Text } from '@react-pdf/renderer';
import {
  BrandedDocument, DocPage, H2, Note, Callout, SpecTable, TotalsBlock,
  AddressBlock, KeyValues, Column, useBrand, useStyles,
  fmtDate, fmtMoney, fmtQtyUnit,
  type DocumentBrand, type TotalLine,
} from '../primitives';

/* ----------------------------------------------------------------- types */

export interface InvoiceLine {
  description: string;
  grade?: string;        // ARG-B, ARG-50, ARG-SS…
  quantity: number;
  unit: string;          // "tons" (catalogue unit "t"), "bag"
  unitPrice: number;
  amount: number;
}

/**
 * How to pay. Supplied with the invoice — the template fills nothing in.
 * Until finance supplies the bank details they travel as bracketed
 * placeholders ("[Bank name]"), so a draft shows the gap instead of hiding it,
 * and paymentGaps() keeps the invoice from being issued.
 */
export interface PaymentDetails {
  bank: string;
  routing: string;
  account: string;
  /** Defaults to the brand's legal name. */
  chequePayableTo?: string;
  /** Defaults to the brand's address. */
  remitTo?: string[];
}

export interface InvoiceData {
  docNumber: string;
  issueDate: string;             // ISO date; printed "2 Sep 2026"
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
  payment?: PaymentDetails;      // the "How to pay" block
  remittance: string[];          // any further payment lines, printed under it
  /** What the unit abbreviation means, printed once under the table ("t = …"). */
  unitNote?: string;
  notes?: string;
}

/** A value that has not been supplied, or is still a bracketed placeholder. */
const isGap = (v?: string) => !v || /^\[.*\]$/.test(v.trim());

/**
 * What stops this invoice being issued: the bank details How to pay needs,
 * missing or still placeholders. The builder disables "Issue invoice" while
 * this is not empty.
 */
export function paymentGaps(data: Pick<InvoiceData, 'payment'>): string[] {
  const p = data.payment;
  return [
    isGap(p?.bank) && 'bank name',
    isGap(p?.routing) && 'routing number',
    isGap(p?.account) && 'account number',
  ].filter(Boolean) as string[];
}

/* -------------------------------------------------------------- template */

const columns: Column[] = [
  { key: 'description', label: 'Description', width: 2.7 },
  { key: 'grade',       label: 'Grade',       width: 0.9 },
  { key: 'quantity',    label: 'Quantity',    width: 1.5, numeric: true }, // room for "12.5 short tons"
  { key: 'unitPrice',   label: 'Unit price',  width: 1.2, numeric: true },
  { key: 'amount',      label: 'Amount',      width: 1.3, numeric: true },
];

function HowToPay({ data }: { data: InvoiceData }) {
  const s = useStyles();
  const { company } = useBrand();
  const p = data.payment;
  const a = company.address;
  const remitTo = p?.remitTo?.length ? p.remitTo : [
    a.line1, a.line2, `${a.city}, ${a.state} ${a.postal}`,
  ].filter(Boolean);
  const row = (label: string, value: string) => (
    <View style={s.kvRow}>
      <Text style={[s.kvLabel, { width: 58 }]}>{label}</Text>
      <Text style={s.kvValue}>{value}</Text>
    </View>
  );

  return (
    <View style={{ marginTop: 22 }} wrap={false}>
      <H2>How to pay</H2>
      <View style={s.box}>
        <View style={[s.boxCol, { flex: 1.1 }]}>
          <Text style={s.boxHead}>Bank transfer</Text>
          {row('Bank', p?.bank || '[Bank name]')}
          {row('Routing', p?.routing || '[Routing number]')}
          {row('Account', p?.account || '[Account number]')}
        </View>
        <View style={[s.boxCol, { flex: 1.3 }]}>
          <Text style={s.boxHead}>Cheque</Text>
          {row('Payable to', p?.chequePayableTo || company.legalName)}
          <View style={s.kvRow}>
            <Text style={[s.kvLabel, { width: 58 }]}>Remit to</Text>
            <View style={{ flex: 1 }}>
              {remitTo.map((l, i) => <Text key={i} style={s.value}>{l}</Text>)}
            </View>
          </View>
        </View>
        <View style={[s.boxCol, { flex: 0.6, paddingRight: 0 }]}>
          <Text style={s.boxHead}>Payment due</Text>
          <Text style={s.valueStrong}>{fmtDate(data.dueDate)}</Text>
          <Text style={[s.note, { marginTop: 2 }]}>{data.terms}</Text>
        </View>
      </View>
      {data.remittance.filter(Boolean).map((l, i) => (
        <Text key={i} style={[s.note, { marginTop: i === 0 ? 8 : 0 }]}>{l}</Text>
      ))}
    </View>
  );
}

/** The page body. Split out so it sits inside the brand provider. */
function InvoiceBody({ data }: { data: InvoiceData }) {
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

  return (
    <DocPage docType="Invoice" docNumber={data.docNumber} title="Invoice">

      <View style={s.metaRow}>
        <View style={s.metaCol}>
          <AddressBlock
            label="Bill to"
            name={data.customer.name}
            lines={[
              data.customer.attention ? `Attn: ${data.customer.attention}` : '',
              ...data.customer.address,
              data.customer.country ?? '',
            ]}
          />
        </View>

        {data.shipTo && (
          <View style={s.metaCol}>
            <AddressBlock
              label="Ship to"
              name={data.shipTo.name}
              lines={[...data.shipTo.address, data.shipTo.country ?? '']}
            />
          </View>
        )}

        <KeyValues rows={[
          ['Issued', fmtDate(data.issueDate)],
          ['Due', fmtDate(data.dueDate)],
          ['Terms', data.terms],
          ['Customer PO', data.poNumber],
          ['Origin site', data.siteCode],
        ]} />
      </View>

      <View style={{ marginTop: 24 }}>
        <SpecTable columns={columns} rows={rows} />
      </View>

      <TotalsBlock
        lines={totals}
        grandLabel="Total due"
        grand={data.total}
        currency={data.currency}
        notes={[data.unitNote, data.taxNote]}
      />

      {data.notes && (
        <Callout>
          <Note>{data.notes}</Note>
        </Callout>
      )}

      <HowToPay data={data} />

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
