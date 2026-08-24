const {
  Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, Table, TableRow, TableCell,
  WidthType, BorderStyle, ShadingType, LevelFormat, PageBreak, TableOfContents, Footer, PageNumber,
} = require('docx');
const fs = require('fs');

const ACCENT = 'B45326';
const INK = '1C2430';
const MUTED = '6B7280';
const LIGHT = 'F4F5F7';
const FONT = 'Arial';

const PAGE = { size: { width: 12240, height: 15840 }, margin: { top: 1440, bottom: 1440, left: 1440, right: 1440 } };
const TW = 9360; // table width inside 1" margins

const fmt$ = (n) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt$0 = (n) => '$' + Math.round(n).toLocaleString('en-US');
const fmtN = (n) => n.toLocaleString('en-US');

const P = (text, opts = {}) =>
  new Paragraph({
    spacing: { after: opts.after ?? 160, before: opts.before ?? 0 },
    alignment: opts.align,
    children: [new TextRun({ text, font: FONT, size: opts.size ?? 21, bold: opts.bold, italics: opts.italic, color: opts.color ?? INK })],
    ...(opts.extra || {}),
  });

const Runs = (runs, opts = {}) =>
  new Paragraph({
    spacing: { after: opts.after ?? 160, before: opts.before ?? 0 },
    children: runs.map((r) => new TextRun({ font: FONT, size: r.size ?? 21, color: r.color ?? INK, ...r })),
  });

const H1 = (text) =>
  new Paragraph({
    heading: HeadingLevel.HEADING_1,
    spacing: { before: 360, after: 200 },
    children: [new TextRun({ text, font: FONT, size: 32, bold: true, color: ACCENT })],
  });

const H2 = (text) =>
  new Paragraph({
    heading: HeadingLevel.HEADING_2,
    spacing: { before: 280, after: 160 },
    children: [new TextRun({ text, font: FONT, size: 25, bold: true, color: INK })],
  });

const bullet = (text, opts = {}) =>
  new Paragraph({
    numbering: { reference: 'bullets', level: opts.level ?? 0 },
    spacing: { after: 90 },
    children: (opts.runs || [{ text }]).map((r) => new TextRun({ font: FONT, size: 21, color: INK, ...r })),
  });

const noteP = (text) =>
  new Paragraph({
    spacing: { after: 160 },
    children: [new TextRun({ text, font: FONT, size: 19, italics: true, color: MUTED })],
  });

const thin = { style: BorderStyle.SINGLE, size: 4, color: 'D8DCE1' };
const cellBorders = { top: thin, bottom: thin, left: thin, right: thin };

function cell(content, { w, bold, align, shade, color, size } = {}) {
  return new TableCell({
    width: { size: w, type: WidthType.DXA },
    borders: cellBorders,
    shading: shade ? { type: ShadingType.CLEAR, fill: shade } : undefined,
    margins: { top: 70, bottom: 70, left: 110, right: 110 },
    children: [
      new Paragraph({
        alignment: align,
        spacing: { after: 0 },
        children: [new TextRun({ text: String(content), font: FONT, size: size ?? 19, bold, color: color ?? INK })],
      }),
    ],
  });
}

function table(colWidths, rows, { headerShade = LIGHT } = {}) {
  return new Table({
    width: { size: TW, type: WidthType.DXA },
    columnWidths: colWidths,
    rows: rows.map(
      (r, ri) =>
        new TableRow({
          children: r.cells.map((c, ci) =>
            cell(c.text, {
              w: colWidths[ci],
              bold: c.bold ?? (ri === 0 && r.header !== false),
              align: c.align,
              shade: c.shade ?? (ri === 0 && r.header !== false ? headerShade : undefined),
              color: c.color,
              size: c.size,
            })
          ),
        })
    ),
  });
}

const row = (cells, extra = {}) => ({ cells, ...extra });
const L = (text, o = {}) => ({ text, ...o });
const R = (text, o = {}) => ({ text, align: AlignmentType.RIGHT, ...o });

// ---------------------------------------------------------------------------
const children = [];

// ---- Cover ----------------------------------------------------------------
children.push(
  new Paragraph({ spacing: { before: 2400, after: 0 }, children: [new TextRun({ text: 'ARAGOCOR MINERALS LLC', font: FONT, size: 52, bold: true, color: INK })] }),
  new Paragraph({ spacing: { before: 120, after: 0 }, children: [new TextRun({ text: 'Business Plan — Growth, Buildout & Marketing', font: FONT, size: 30, color: ACCENT, bold: true })] }),
  new Paragraph({
    spacing: { before: 300, after: 0 },
    border: { top: { style: BorderStyle.SINGLE, size: 8, color: ACCENT } },
    children: [new TextRun({ text: '', size: 2 })],
  }),
  P('The 3,000-ton-per-month processing & sales operating model, and the transferable site playbook for expansion across the United States.', { size: 23, before: 200, after: 300 }),
  P('Version 1.1 — August 24, 2026', { color: MUTED }),
  P('Status: WORKING DRAFT for internal review. Figures marked [ACTUAL] come from the April–July 2026 Stockton payment schedules; [MODEL] figures come from the AragoCor operating model workbook (23 sheets: P&L, cash flow, working capital, scenarios, risk register, model checks), to which this version is reconciled; [EST] figures are planning assumptions still to be validated.', { color: MUTED, size: 19 }),
  P('The internal system is live with real data at aragocor.jameslerner7.workers.dev (since August 24, 2026), enforcing the Section 8 policy.', { color: MUTED, size: 19 }),
  P('Confidential — internal use only.', { color: MUTED, size: 19, after: 0 }),
  new Paragraph({ children: [new PageBreak()] })
);

// ---- TOC ------------------------------------------------------------------
children.push(
  H1('Contents'),
  new TableOfContents('Contents', { hyperlink: true, headingStyleRange: '1-2' }),
  noteP('In Word: right-click the table of contents and choose "Update Field" to populate page numbers.'),
  new Paragraph({ children: [new PageBreak()] })
);

// ---- 1. Executive summary --------------------------------------------------
children.push(
  H1('1. Executive Summary'),
  P('AragoCor Minerals LLC imports marine oolitic aragonite by bulk vessel, processes it (drying, screening, packaging) at the Port of Stockton, California, and sells it into industrial, water-treatment, agricultural and consumer channels. The operation is live: roughly 32,850 tons of cargo have been discharged [ACTUAL: April schedule — $44,676 of unloading at $1.36/ton], the dryer and Powerscreen line are running, and 1,500 tons per month are being sold to GEO at $260/ton ($240/ton in April).'),
  P('The business currently runs at a small monthly cash shortfall — $9,303.62 in the May cycle and $22,944.11 in the June cycle [ACTUAL] — because the cost structure is dominated by fixed monthly items (leases, equipment leases, labor, insurance) and by paydown of the cargo, freight and stevedoring obligations. The plan in this document is built on one central thesis:'),
  Runs([{ text: 'Doubling throughput to 3,000 tons per month — and shifting part of it into higher-value packaged products (super sacks and 50 lb bags) — converts the same fixed base into an estimated ', bold: false }, { text: '$70,000–110,000 of monthly operating profit [EST]', bold: true }, { text: ', and produces a documented, repeatable site model that can be transferred to additional U.S. locations.' }]),
  Runs([
    { text: 'That thesis is achievable but not yet proven. The operating model workbook rates the business ', bold: false },
    { text: 'NOT DECISION READY [MODEL]', bold: true, color: ACCENT },
    { text: ': with every unquoted cost loaded at stress values, the base case is −$77,047/month EBITDA with a break-even of $285.68/ton against the $260/ton realized today, and the 24-month liquidity model needs ~$537,000 of incremental funding in month one, peaking near $1.46 million when replacement cargo must be financed. The distance between the pro-forma above and that loaded base case is precisely the list of unverified inputs — bag pricing, bagging line cost and capacity, packaging materials, funding terms — so the plan’s first deliverables are evidence, not spend (Section 4 reconciliation and decision gates).' },
  ]),
  H2('Plan pillars'),
  bullet('Scale processing and sales to 3,000 tons/month, keeping the GEO bulk offtake as the base load and adding packaged channels on top.'),
  bullet('Buildout: a defined monthly equipment budget, replacing rentals with owned equipment (conveyors first), then automated bagging and a bag house.'),
  bullet('A monthly budget for FOB and freight paydown — the combined cargo FOB and ocean freight obligation totals $5,319,323 [ACTUAL], with stevedoring of ~$434,558 [ACTUAL] on top.'),
  bullet('Marketing: markets, price points and packaging (50 lb bags), led by the OMRI organic listing application already filed [ACTUAL: $1,480 application fee, April].'),
  bullet('Governance: the Expense Authorization & Approval Policy v1.0 (Section 8), live and enforced in the company’s internal system — categories, tiered approvals, split-purchase detection, 48-hour escalation, budget controls — so every dollar is categorized, approved at the right level, and auditable at Stockton and at every future site.'),
  bullet('Funding: close the near-term ~$537,000 liquidity gap and pre-arrange the replacement-cargo facility (peak ~$1.46M) before scaling spend [MODEL].'),
  P('')
);

// ---- 2. Company & product ---------------------------------------------------
children.push(
  H1('2. Company, Product & Supply Chain'),
  H2('Product'),
  P('Aragonite is a naturally occurring, high-purity crystalline form of calcium carbonate (CaCO₃). AragoCor’s marine oolitic aragonite is valued for purity, grain shape and solubility, serving:'),
  bullet('Aquarium & reef substrate — premium consumer channel, sold in 50 lb bags through pet/aquatics distribution.'),
  bullet('Water treatment — pH correction / remineralization media, typically in super sacks.'),
  bullet('Agriculture — soil amendment and calcium input; the OMRI (organic) listing application has been filed, opening the organic input market.'),
  bullet('Glass and industrial fillers — glass-grade lab samples are already under evaluation [ACTUAL: DP Engineering, $800/month lab work].'),
  bullet('Construction & landscape — bulk and bagged decorative/functional aggregate.'),
  H2('Supply chain (as operating today)'),
  bullet('Source: marine aragonite delivered by bulk vessel; cargo cost is FOB plus ocean freight (totals below).'),
  bullet('Discharge: SSA stevedoring at the Port of Stockton; material is stacked on the leased concrete pad (LSI/Transhold lease, $22,215.60/month including warehouse).'),
  bullet('Processing: natural-gas rotary dryer (owned; final payment of 3 × $9,178.50 nearly complete) and portable Powerscreen (36-month lease-to-own at $18,530/month).'),
  bullet('Handling: wheel loader (Zaxis lease, $5,568.69/month, 36 months), plus rented conveyors, Bobcat and generator from LSI at $6,000/month — to be replaced by owned equipment (Section 5).'),
  bullet('Packaging: super sack filling by LSI at $10/ton; 50 lb bagging currently manual/pilot, automated line planned.'),
  bullet('Outbound: LSI trucking at $155/hour; inbound-outbound handling at $4.00/ton.'),
  H2('Key commercial relationships'),
  table([2200, 7160], [
    row([L('Party'), L('Role')]),
    row([L('GEO', { bold: true }), L('Bulk offtake — 1,500 T/month at $260/ton (April at $240/ton). Invoices 2026003–2026006 to date.')], { header: false }),
    row([L('LSI (formerly Transhold)'), L('Pad & warehouse lease, equipment rental, trucking, super sack filling, fuel. Note: current invoice being revised — $7,963.20 to be removed and each line re-itemized (e.g. the $6,000 charge is rental of two conveyors, a Bobcat and a generator).')], { header: false }),
    row([L('SSA'), L('Stevedoring / vessel discharge (~$434,558 total for the campaign).')], { header: false }),
    row([L('LHT / LTH'), L('Cargo financing: $70,000 bridge repayment (May), cargo insurance $5,300/quarter, retained payment of $20/ton on sales.')], { header: false }),
    row([L('DMCT'), L('Cargo commission ($36,000 April + $18,000 May).')], { header: false }),
    row([L('Working People'), L('Porters & engineer — $13,000/month site labor.')], { header: false }),
  ]),
  P('')
);

// ---- 3. Baseline ------------------------------------------------------------
children.push(
  new Paragraph({ children: [new PageBreak()] }),
  H1('3. Current Operating Baseline [ACTUAL]'),
  P('The table below consolidates the three payment schedules provided (payments made 4/13, ~6/15 and 7/15/2026 for the April, May and June operating cycles). It is the empirical foundation of the model.'),
  table([4160, 1700, 1700, 1800], [
    row([L('Line item'), R('April cycle'), R('May cycle'), R('June cycle')]),
    row([L('Stevedore (SSA) — partial payments'), R('100,000.00'), R('217,278.76'), R('109,000.00')], { header: false }),
    row([L('FOB cargo payments (incl. $40,000 tug deposit in June)'), R('—'), R('—'), R('150,000.00')], { header: false }),
    row([L('Concrete pad & warehouse lease (LSI)'), R('10,850.00'), R('22,215.60'), R('22,215.60')], { header: false }),
    row([L('Porters & engineer (Working People)'), R('13,000.00'), R('13,000.00'), R('13,000.00')], { header: false }),
    row([L('Dryer purchase installments & set-up'), R('6,800.00'), R('9,178.50'), R('9,178.50')], { header: false }),
    row([L('Dryer maintenance (Big Dawg Diesel)'), R('—'), R('—'), R('7,844.00')], { header: false }),
    row([L('Powerscreen rental (+ delivery in April)'), R('22,382.00'), R('18,530.00'), R('18,530.00')], { header: false }),
    row([L('Loader (3 payloaders April; Zaxis lease after)'), R('16,086.00'), R('11,137.38'), R('5,568.69')], { header: false }),
    row([L('Unloading/stacking $1.36/t (April) · I/O $4.00/t (June)'), R('44,676.00'), R('—'), R('3,456.00')], { header: false }),
    row([L('Super sack filling $10/t (576 t in June)'), R('—'), R('—'), R('5,760.00')], { header: false }),
    row([L('LSI equipment rental (conveyors, Bobcat, generator)'), R('—'), R('—'), R('6,000.00')], { header: false }),
    row([L('Fuel (diesel) & natural gas'), R('3,901.00'), R('6,522.13'), R('6,827.12')], { header: false }),
    row([L('Contractor licenses, permits, operators (Transhold)'), R('16,000.00'), R('—'), R('—')], { header: false }),
    row([L('Insurance ($60,000/yr)'), R('1,978.00'), R('1,949.00'), R('1,949.00')], { header: false }),
    row([L('Office, computer, software (QuickBooks in June)'), R('4,980.00'), R('3,000.00'), R('3,700.00')], { header: false }),
    row([L('Materials lab (DP Engineering)'), R('2,500.00'), R('1,250.00'), R('800.00')], { header: false }),
    row([L('Warehouse lease deposit'), R('26,000.00'), R('—'), R('—')], { header: false }),
    row([L('Hopper-Auger (American River) balance'), R('—'), R('1,630.00'), R('—')], { header: false }),
    row([L('DMCT cargo commission'), R('36,000.00'), R('18,000.00'), R('—')], { header: false }),
    row([L('LHT bridge repayment / cargo insurance'), R('—'), R('75,300.00'), R('—')], { header: false }),
    row([L('LHT retained payment ($20/t × 1,500 t)'), R('—'), R('—'), R('30,000.00')], { header: false }),
    row([L('LSI “other” (disputed, being re-invoiced)'), R('—'), R('—'), R('9,115.20')], { header: false }),
    row([L('Equipment delivery / freight'), R('2,800.00'), R('—'), R('—')], { header: false }),
    row([L('Marketing (Andrew) · OMRI application'), R('1,480.00'), R('312.25'), R('—')], { header: false }),
    row([L('Shane (in lieu of BRS processing fee)'), R('—'), R('10,000.00'), R('10,000.00')], { header: false }),
    row([L('Total payments', { bold: true }), R('304,453.00', { bold: true }), R('399,303.62', { bold: true }), R('412,944.11', { bold: true })], { header: false }),
    row([L('GEO revenue (1,500 T/month)', { bold: true }), R('360,000.00', { bold: true }), R('390,000.00', { bold: true }), R('390,000.00', { bold: true })], { header: false }),
    row([L('Cash surplus / (shortfall)', { bold: true }), R('55,547.00', { bold: true }), R('(9,303.62)', { bold: true, color: ACCENT }), R('(22,944.11)', { bold: true, color: ACCENT })], { header: false }),
  ]),
  noteP('Cycle groupings follow each schedule’s own line items; April’s surplus reflects prepaid GEO invoices 2026003/2026004 and start-up timing rather than steady-state profitability. Remainder in bank on 7/22/2026: $12,800 [ACTUAL].'),
  H2('Source-data notes from the model reconciliation [MODEL]'),
  bullet('An estimated $108,278.76 stevedore (SSA) balance is unscheduled — obtain the vendor statement and put an approved payment plan into the FOB & Freight budget.'),
  bullet('The expected $7,963.20 LSI credit is not booked and is excluded from the forecast until the corrected, re-itemized invoice arrives.'),
  bullet('April’s office amount is stored as text ("$4.980.00") in the source schedule and is excluded from that schedule’s own total — confirm $4,980 and correct the source.'),
  bullet('May’s $10,000 processing payment is excluded by the schedule’s displayed total; the normalized May shortfall is $19,303.62 rather than $9,303.62.'),
  bullet('The 32,850 cargo tons are inferred from the unloading invoice ($44,676 at $1.36/ton) — tie to the bill of lading and vessel manifest.'),
  H2('The campaign obligations behind the monthly payments'),
  table([5200, 1900, 2260], [
    row([L('Obligation'), R('Total'), R('Per ton (32,850 t)')]),
    row([L('FOB cargo cost'), R('$3,077,040'), R('$93.67')], { header: false }),
    row([L('Ocean freight'), R('$2,242,283'), R('$68.26')], { header: false }),
    row([L('Combined FOB + freight', { bold: true }), R('$5,319,323', { bold: true }), R('$161.93', { bold: true })], { header: false }),
    row([L('Stevedoring (SSA)'), R('~$434,558'), R('$13.23')], { header: false }),
    row([L('DMCT commission'), R('$54,000'), R('$1.64')], { header: false }),
    row([L('Landed material cost', { bold: true }), R('~$5,807,881', { bold: true }), R('~$176.80', { bold: true })], { header: false }),
  ]),
  P('At $260/ton bulk, landed material of ~$176.80/ton leaves ~$83/ton before site operating costs. The fixed site base (~$73,000/month steady-state: leases, Powerscreen, loader, labor, insurance, office, site-lead compensation) and per-ton operating costs (~$30/ton including the $20/ton LHT retained payment, $4/ton handling, gas, diesel and maintenance) explain why 1,500 tons/month sits near breakeven while 3,000 tons/month is decisively profitable.'),
  P('')
);

// ---- 4. Operating model -----------------------------------------------------
children.push(
  new Paragraph({ children: [new PageBreak()] }),
  H1('4. The 3,000 Ton/Month Operating Model'),
  P('The model is defined for 3,000 tons per month of both processing and sales, with a channel mix that lifts realized price per ton above the bulk-only baseline. Two scenarios frame the range:'),
  H2('Monthly pro-forma [EST — derived from the actuals in Section 3]'),
  table([4360, 2500, 2500], [
    row([L(''), R('Scenario A — bulk only'), R('Scenario B — target mix')]),
    row([L('GEO bulk offtake @ $260/t'), R('3,000 t · $780,000'), R('1,500 t · $390,000')], { header: false }),
    row([L('Super sacks @ $280/t (water treatment / industrial)'), R('—'), R('750 t · $210,000')], { header: false }),
    row([L('50 lb bags @ $9.50/bag wholesale (44 bags/t ≈ $418/t)'), R('—'), R('600 t · $250,800')], { header: false }),
    row([L('Fines @ $45/t (ag / soil amendment)'), R('—'), R('150 t · $6,750')], { header: false }),
    row([L('Revenue', { bold: true }), R('$780,000', { bold: true }), R('$857,550', { bold: true })], { header: false }),
    row([L('Material (landed) ~$176.80/t × 3,000 t'), R('($530,400)'), R('($530,400)')], { header: false }),
    row([L('Variable site costs ~$30.55/t × 3,000 t'), R('($91,650)'), R('($91,650)')], { header: false }),
    row([L('Super sack filling $10/t · bag film/pallets/labor'), R('—'), R('($41,820)')], { header: false }),
    row([L('Fixed site costs (incl. second-shift labor)'), R('($85,000)'), R('($85,000)')], { header: false }),
    row([L('Operating profit / month', { bold: true }), R('$72,950', { bold: true }), R('$108,680', { bold: true })], { header: false }),
    row([L('Annualized', { bold: true }), R('~$875,000', { bold: true }), R('~$1,304,000', { bold: true })], { header: false }),
  ]),
  noteP('[EST] Assumptions to validate: bag wholesale price (see Section 6 price points), bag consumable cost ~$0.80/bag and bagging labor/amortization ~$0.50/bag, second-shift labor +$12,000/month over current. The $20/ton LHT retained payment is included in variable costs; if it ends when the cargo financing is repaid, add up to $60,000/month at 3,000 t.'),
  H2('Reconciliation with the operating model workbook [MODEL]'),
  P('The pro-forma above is the operational target. The operating model workbook prices the same operation with every unquoted input loaded at stress values, and the difference is the work plan. Its core steady state at full ramp is +$45,352/month EBITDA — but that figure charges zero for the 50 lb bagging machine and labor, zero for bags, pallets, film and labels, and nothing for outbound freight or commercial costs, because no quotes exist yet. Loading those at stress values gives the scenario range:'),
  table([3120, 3120, 3120], [
    row([L('Scenario'), R('Monthly EBITDA'), R('Break-even $/ton')]),
    row([L('Downside'), R('($150,460)', { color: ACCENT }), R('$340.31')], { header: false }),
    row([L('Base — loaded', { bold: true }), R('($77,047)', { bold: true, color: ACCENT }), R('$285.68', { bold: true })], { header: false }),
    row([L('Upside'), R('$80,453'), R('$273.18')], { header: false }),
  ]),
  P('Against the $260/ton realized price, the loaded base case loses money. What moves the business from the loaded base toward the pro-forma is evidence, in order of leverage: a verified 50 lb bag price at or above $9.50/bag wholesale with signed recurring orders; an installed bagging line with an all-in quoted cost and witnessed throughput (30,000 bags/month at 100% bagged product, ≥201 bags per productive hour); packaging materials quotes; and the end or renegotiation of the $20/ton retained payment when the cargo financing retires.'),
  H2('Funding requirement [MODEL]'),
  bullet('Opening position: $12,800 in bank on 7/22/2026 [ACTUAL]. The 24-month working-capital model (30-day collections, inventory reserve, supplier terms) shows ~$537,000 of incremental funding required in month one, peaking near $675,000 around December 2026.'),
  bullet('The requirement clears by mid-2027 as the ramp reaches full volume — then returns at up to $1,458,558 when the current ~32,850-ton cargo runs out (~mid-2028) and a replacement cargo must be deposited and financed (maximum full-cargo deposit exposure memo: ~$1,063,865).'),
  bullet('Sequencing rule: secure the near-term facility and the replacement-cargo plan before committing buildout capital — funding is a decision gate, not a footnote.'),
  H2('Decision gates [MODEL]'),
  table([2500, 2900, 3960], [
    row([L('Gate'), L('Status'), L('What clears it')]),
    row([L('Product / capacity'), L('BLOCKED', { bold: true, color: ACCENT }), L('Current COA, permits, bagging/line quotes, witnessed stage capacities (discharge, drying, screening, bagging, dispatch)')], { header: false }),
    row([L('Commercial demand'), L('INSUFFICIENT', { bold: true, color: ACCENT }), L('Signed, format-specific recurring orders beyond the single bulk buyer; verified 50 lb channel pricing')], { header: false }),
    row([L('Funding / cargo'), L('GAP — TERMS UNVERIFIED', { bold: true, color: ACCENT }), L('Vendor balances and statements, actual installment and deposit terms, committed facility for the funding curve above')], { header: false }),
    row([L('Capital approval'), L('ENFORCED IN SYSTEM', { bold: true }), L('No capital order without Donald AND Amit AND Nick on an itemized quote — the internal system’s capital tier implements exactly this')], { header: false }),
  ]),
  H2('Monthly budgets in the model (policy §7)'),
  P('Two budget lines anchor the model. All six are live in the internal system for August–October 2026 and enforce the policy §7 controls:'),
  bullet('FOB & Freight budget — $215,389/month [MODEL]: the workbook’s straight-line cap that retires the $5,169,323 still outstanding on the $5,319,323 FOB + ocean freight obligation ($150,000 paid to date) over 24 months. It is a placeholder, not an agreed installment: confirm against LHT/DMCT statements, add the ~$108,278.76 unscheduled stevedore balance on an approved plan, and step the budget down as the obligation retires.'),
  bullet('Equipment budget — $50,000/month during the buildout [EST]: covers lease payments (Powerscreen, loader) and the purchase program in Section 5. Purchases above budget require executive override per policy; capital orders take the three-approval tier regardless of budget.'),
  bullet('Supporting budgets, live in the system: Processing Supplies $35,000 · Other Operating $60,000 · Marketing $5,000 · Travel & Entertainment $5,000 — raise Marketing when the 50 lb bag channel launches (Section 6).'),
  H2('What 3,000 t/month requires operationally'),
  bullet('Dryer at ~150 t/day effective (two shifts, 20 operating days) — within nameplate; natural-gas cost scales with throughput.'),
  bullet('Second screening/bagging shift: porters headcount +2, one additional operator.'),
  bullet('Owned conveyors (on order) to de-bottleneck feed and eliminate the $6,000/month rental.'),
  bullet('Automated bagging (super sack + 50 lb) — manual pilot runs cap bagged volume today.'),
  bullet('Bag house for dust control as bagged volume rises (compliance & product recovery).'),
  bullet('Inventory discipline: raw pad stock, processed bulk, and bagged goods tracked in the internal system with minimum-stock alerts (already configured).'),
  P('')
);

// ---- 5. Growth / buildout ---------------------------------------------------
children.push(
  new Paragraph({ children: [new PageBreak()] }),
  H1('5. Growth & Buildout Plan'),
  H2('Phase 1 — Stabilize & de-rent (months 1–3)'),
  bullet('Purchase 2 × new conveyors — $18,000 + ~$7,000 freight from PA [ACTUAL: quoted in schedules]. Eliminates $6,000/month LSI rental; ~4-month payback.'),
  bullet('Complete dryer purchase (final $9,178.50 installment) and hire a direct mechanic to replace ad-hoc dryer maintenance [ACTUAL: flagged in June schedule].'),
  bullet('Resolve the LSI invoice revision (remove $7,963.20; re-itemize) and re-baseline the vendor contract.'),
  bullet('Lift throughput from 1,500 to ~2,000 t/month with current line plus owned conveyors.'),
  H2('Phase 2 — Package & scale (months 4–6)'),
  bullet('Automated bagging system (super sacks + 50 lb line) — total [EST] $75,000–150,000; no quote exists yet [MODEL: bagging cost carried at zero in the core model — a CRITICAL open check]. The only priced equipment today is the $25,000 itemized conveyor proposal (incl. shipping); a separate $78,000 equipment memo is unverified and must be reconciled against Shane’s updated equipment sheet before any order.'),
  bullet('Bag house installation — [EST] $40,000–80,000, sized with the bagging line; no quote yet.'),
  bullet('Every Phase 2 capital order goes through the system’s capital tier: Donald and Amit plus Nick, on an itemized quote, within (or overriding) the $50,000/month Equipment budget [MODEL decision gate].'),
  bullet('Second shift; reach 3,000 t/month processing and the Scenario B channel mix.'),
  bullet('OMRI listing completion; launch organic ag channel for fines and granular product.'),
  H2('Phase 3 — Replicate (months 7–18)'),
  P('The end goal is a fully transferable model. The Stockton actuals define the replication template for each new U.S. site:'),
  table([4680, 4680], [
    row([L('Site requirement'), L('Stockton benchmark [ACTUAL]')]),
    row([L('Port/rail access + concrete pad & warehouse lease'), L('$22,215.60/month (LSI)')], { header: false }),
    row([L('Discharge contract (stevedoring)'), L('~$13.23/ton (SSA)')], { header: false }),
    row([L('Dryer (owned)'), L('~$27,500 + set-up + gas supply')], { header: false }),
    row([L('Screen (lease-to-own)'), L('$18,530/month, 36 months')], { header: false }),
    row([L('Loader (lease)'), L('$5,568.69/month, 36 months')], { header: false }),
    row([L('Conveyors, skid steer, generator (owned)'), L('~$35,000 one-time')], { header: false }),
    row([L('Site labor (porters + engineer)'), L('$13,000/month')], { header: false }),
    row([L('Licenses, permits, operators'), L('$34,000 one-time')], { header: false }),
    row([L('Deposits, insurance, office/software'), L('~$35,000 first month')], { header: false }),
    row([L('Governance: expense policy + internal system'), L('Site code per location; same approval matrix')], { header: false }),
  ]),
  P('Estimated mobilization cash to open a second site, excluding cargo: ~$150,000–250,000 [EST], with the same ~$73,000/month fixed base and the same unit economics once running. Site selection criteria: inbound ocean/barge economics, target-market adjacency (aquarium distribution hubs, ag regions), gas availability, and lease terms.'),
  P('')
);

// ---- 6. Marketing -----------------------------------------------------------
children.push(
  new Paragraph({ children: [new PageBreak()] }),
  H1('6. Marketing Plan'),
  H2('Positioning'),
  P('U.S.-processed marine oolitic aragonite with verifiable purity, consistent port-based supply, and (pending) OMRI organic listing — a differentiated alternative to imported bagged product and to mined limestone/calcite substitutes.'),
  H2('Markets & price points'),
  table([2900, 2130, 2130, 2200], [
    row([L('Market'), L('Format'), R('Price point'), L('Status')]),
    row([L('Bulk industrial offtake'), L('Bulk, truck/barge'), R('$240–280/t'), L('ACTIVE — GEO at $260/t [ACTUAL]')], { header: false }),
    row([L('Water treatment / remineralization'), L('Super sacks'), R('$280–350/t [EST]'), L('Samples & first order in system')], { header: false }),
    row([L('Aquarium & reef substrate'), L('50 lb bags'), R('$8.50–12.00/bag wholesale; $20–35 retail [EST]'), L('Pilot order shipped')], { header: false }),
    row([L('Organic agriculture (OMRI)'), L('Bulk & 50 lb bags'), R('$45–120/t blended [EST]'), L('OMRI application filed [ACTUAL]')], { header: false }),
    row([L('Landscape / hardscape'), L('50 lb bags & bulk'), R('$6.50–9.00/bag wholesale [EST]'), L('Prospecting')], { header: false }),
    row([L('Glass / industrial fillers'), L('Bulk, spec-tested'), R('Spec-dependent'), L('Lab evaluation underway [ACTUAL]')], { header: false }),
  ]),
  noteP('[EST] price points are planning assumptions pending distributor quotes; validate before committing volume. 1 tonne ≈ 44 × 50 lb bags, so $9.50/bag ≈ $418/t — the strongest realized price per ton in the mix.'),
  H2('The 50 lb bag program'),
  bullet('Launch SKU: 50 lb poly bag, branded AragoCor aragonite; later add 15–20 lb aquarium retail sizes.'),
  bullet('Channel: regional aquatics/pet distributors first (pilot shipped to Pacific-coast distributor), then ag/landscape yards; direct e-commerce and private label as bagging capacity allows.'),
  bullet('Automated bagging line (Section 5) is the volume gate — manual pilots cap output today.'),
  H2('Demand generation'),
  bullet('Spec sheets & lab certificates from DP Engineering testing; purity is the story.'),
  bullet('OMRI listing announcement to organic input distributors and certifiers.'),
  bullet('Trade presence: West Coast aquatics trade show booth (budgeted $2,800, pending approval in the expense system).'),
  bullet('Samples program (Andrew) — small-cost, high-conversion; $312.25 spent to date [ACTUAL].'),
  bullet('Simple product site with dealer locator and freight-quoted bulk inquiries.'),
  H2('Marketing budget & KPIs'),
  P('Budget: $5,000/month is live in the system’s Marketing category; raise it when the 50 lb bag channel launches. KPIs tracked monthly in the internal system: realized $/ton blended, bags sold/month, active customers per channel, sample-to-order conversion, and receivables aging (GEO balance visible on the dashboard today).'),
  P('The commercial demand gate [MODEL] makes marketing the critical path: the workbook will not clear the plan for capital spend until there are signed, format-specific recurring orders beyond the single bulk buyer. June’s actuals already show 38.4% of tonnage moving as super sacks (576 t of 1,500 t) — evidence the packaged thesis is real; the bag channel now needs the same proof.'),
  P('')
);

// ---- 7. Organization --------------------------------------------------------
children.push(
  H1('7. Organization & Governance'),
  P('Roles as implemented in the expense approval matrix and the internal system:'),
  table([2600, 3300, 3460], [
    row([L('Person'), L('Role'), L('System authority')]),
    row([L('Donald'), L('Executive'), L('Admin — executive approver & budget override')], { header: false }),
    row([L('Amit'), L('Executive'), L('Admin — executive approver & budget override')], { header: false }),
    row([L('Shane'), L('Site Lead — Stockton ($10,000/month in lieu of BRS processing fee [ACTUAL])'), L('Manager — first-line approver, operations')], { header: false }),
    row([L('Nick'), L('Finance'), L('Manager — approver, billing & budgets')], { header: false }),
    row([L('Andrew'), L('Marketing'), L('Staff — submits expenses, runs samples program')], { header: false }),
  ]),
  P('Accounting: QuickBooks (purchased June [ACTUAL]) as the ledger of record; the internal system is the operational system of record for inventory, orders, shipments, production and expense authorization, with monthly export/reconciliation to QuickBooks.'),
  P('The internal system went live with real data on August 24, 2026 at aragocor.jameslerner7.workers.dev — named accounts for the five people above plus a system administrator login, the five real products, three warehouses, three sites, GEO as the sole customer, the Stockton equipment register, and the Section 4 budgets loaded for August–October. Opening stock balances are entered from a physical count; operational history accrues from real use.'),
  P('')
);

// ---- 8. Policy --------------------------------------------------------------
const policyBullets = (items) => items.map((t) => bullet(t));
children.push(
  new Paragraph({ children: [new PageBreak()] }),
  H1('8. Expense Authorization & Approval Policy'),
  P('AragoCor Minerals LLC — Effective Date: [Insert Date] — Version 1.0', { bold: true }),
  noteP('This policy is live and enforced in the internal system (Expenses & Budgets module) at aragocor.jameslerner7.workers.dev. The matrix below maps every clause to its implementation; the full policy text follows.'),
  H2('Implementation coverage matrix'),
  table([2350, 4650, 2360], [
    row([L('Policy clause'), L('How the system covers it'), L('Status')]),
    row([L('§3 Categories'), L('Exactly the six policy categories, enforced at entry (form + server validation + database constraint).'), L('Enforced', { bold: true })], { header: false }),
    row([L('§4 Approval matrix'), L('Under $500 auto-approved subject to budget · $500–2,500 one approver · $2,501–10,000 two approvers · over $10,000 or capital equipment (Equipment over $2,500) three approvers of whom at least two executives. Tier computed per expense and shown to everyone.'), L('Enforced', { bold: true })], { header: false }),
    row([L('§4 Written justification'), L('Business purpose required on every expense; the capital tier rejects submissions without a fuller written justification linking the purchase to the operating model.'), L('Enforced', { bold: true })], { header: false }),
    row([L('§4 No self-approval'), L('The server blocks approving your own submission, and blocks double-voting.'), L('Enforced', { bold: true })], { header: false }),
    row([L('§4 Split transactions'), L('Expenses for the same vendor and category within a 7-day window approve at the tier of the combined amount ("related series"), with the series flagged to approvers — splitting cannot lower the approval bar, and it suppresses auto-approval.'), L('Enforced', { bold: true })], { header: false }),
    row([L('§5 Submission fields'), L('Date, vendor, category, amount, purpose, site/location code (multi-site ready) and receipt/invoice reference are captured on every submission.'), L('Enforced', { bold: true })], { header: false }),
    row([L('§5 Receipt image'), L('Receipt photos and PDFs upload directly onto the expense (and onto invoices) — from the submission form or the record; photos are compressed automatically. Documents on approved expenses and paid invoices cannot be removed. Reference number also captured.'), L('Enforced', { bold: true })], { header: false }),
    row([L('§5 10-business-day timeliness'), L('Submission dates are recorded; timeliness is a conduct rule for staff.'), L('Procedural')], { header: false }),
    row([L('§6 Routing & decisions'), L('The system routes by matrix and remaining budget automatically; approvers approve or reject in-app; rejection requires a written explanation returned to the submitter; approvals post immediately against the monthly budget meters.'), L('Enforced', { bold: true })], { header: false }),
    row([L('§6 48-hour escalation'), L('Requests pending over 48 hours are flagged “escalated” on every approver’s queue and detail view, and counted on the executive dashboard.'), L('Enforced', { bold: true })], { header: false }),
    row([L('§7 Budget controls'), L('Monthly budgets per category (live for Aug–Oct 2026); spend that would exceed the remaining budget requires an executive approval recorded as an override; real-time budget dashboard with meters, committed vs approved.'), L('Enforced', { bold: true })], { header: false }),
    row([L('§8 Prohibited expenses'), L('Policy text carried in-app; exceptions route to Donald or Amit by the executive tiers.'), L('Procedural')], { header: false }),
    row([L('§9 Recordkeeping'), L('Approved expenses and their approval histories cannot be deleted (post an adjusting entry instead); full audit trail per expense; database point-in-time recovery plus one-click JSON backups. Keep monthly backup exports for the 7-year retention rule.'), L('Enforced', { bold: true })], { header: false }),
    row([L('§10 Exceptions · §11 Review'), L('Written exceptions and the annual review are management conduct; version-control the policy alongside the plan in the company repository.'), L('Procedural')], { header: false }),
  ]),
  noteP('“Enforced” = the software will not allow the violation. “Procedural” = the system records the data but the rule is a management practice. The same enforcement applies unchanged at any future site — only the site code differs.'),
  H2('1. Purpose'),
  P('This policy establishes a clear, consistent, and auditable process for authorizing and approving company expenses. It supports the 3,000-ton-per-month operating model and is designed to be fully transferable to additional processing and sales sites across the United States.'),
  H2('2. Scope'),
  P('This policy applies to all employees, contractors, and authorized agents of AragoCor Minerals LLC and its affiliates who incur or approve expenses on behalf of the company. It covers equipment purchases, FOB and freight costs, processing supplies, marketing, travel, and all other operating expenditures.'),
  H2('3. Expense Categories'),
  table([2600, 3400, 3360], [
    row([L('Category'), L('Description'), L('Typical examples')]),
    row([L('Equipment'), L('Capital or major operating equipment'), L('Machinery, vehicles, major tools')], { header: false }),
    row([L('FOB & Freight'), L('Inbound/outbound transportation and related fees'), L('Ocean freight, trucking, demurrage, FOB')], { header: false }),
    row([L('Processing Supplies'), L('Materials and consumables used in processing'), L('Chemicals, packaging, maintenance parts')], { header: false }),
    row([L('Marketing'), L('Customer acquisition and promotional activity'), L('Advertising, trade shows, samples')], { header: false }),
    row([L('Travel & Entertainment'), L('Business travel and client-related costs'), L('Flights, lodging, meals')], { header: false }),
    row([L('Other Operating'), L('Administrative and miscellaneous costs'), L('Software, professional services, utilities')], { header: false }),
  ]),
  H2('4. Spending Limits and Approval Matrix'),
  P('Amounts are per individual transaction or related series of transactions.'),
  table([2400, 3800, 3160], [
    row([L('Amount'), L('Required approval'), L('Notes')]),
    row([L('Under $500'), L('Auto-approved or single designated manager'), L('Subject to budget availability')], { header: false }),
    row([L('$500 – $2,500'), L('One approver (Site Lead or Shane)'), L('')], { header: false }),
    row([L('$2,501 – $10,000'), L('Two approvers (Shane + Nick, or designated equivalents)'), L('')], { header: false }),
    row([L('Over $10,000 or any capital equipment'), L('Donald and Amit (or their designated alternates), plus Nick'), L('Written justification required')], { header: false }),
  ]),
  ...policyBullets([
    'All approvals must be completed within the designated software platform (or documented equivalent).',
    'No employee may approve their own expenses.',
    'Split transactions to circumvent thresholds are prohibited.',
  ]),
  H2('5. Submission Requirements'),
  ...policyBullets([
    'Accurate amount, date, vendor, and category.',
    'Clear business purpose / justification.',
    'Site or location code (e.g., Stockton).',
    'Itemized receipt or invoice (photo or PDF acceptable).',
    'For freight/FOB: supporting rate confirmation or bill of lading when available.',
    'For equipment over $2,500: brief note linking the purchase to the operating model or budget.',
    'Submissions should be made as soon as practicable and no later than 10 business days after the expense is incurred.',
  ]),
  H2('6. Approval Process'),
  ...policyBullets([
    'Submitter enters the expense in the approved expense platform.',
    'System routes the request according to the approval matrix and remaining monthly budget.',
    'Approver(s) review and Approve, Reject, or Request Additional Information.',
    'Upon final approval, the expense posts to the accounting system and updates the relevant monthly budget.',
    'Rejected items are returned to the submitter with a brief explanation.',
    'Escalation: if an approver does not act within 48 hours, the request automatically escalates to the next level.',
  ]),
  H2('7. Budget Controls'),
  ...policyBullets([
    'Monthly budgets for Equipment and for FOB & Freight will be established as part of the operating model.',
    'Expenses that would exceed the remaining monthly budget in their category require explicit override approval from Donald or Amit.',
    'A real-time or weekly budget dashboard will be maintained and reviewed by the management team.',
  ]),
  H2('8. Prohibited Expenses'),
  P('Not reimbursable or payable without prior written exception from Donald or Amit:'),
  ...policyBullets([
    'Personal expenses.',
    'Political contributions.',
    'Fines or penalties arising from personal misconduct.',
    'Lavish or extravagant entertainment.',
    'Any expense lacking a clear business purpose.',
  ]),
  H2('9. Documentation and Recordkeeping'),
  P('All expense records, receipts, and approval histories will be retained for a minimum of seven (7) years (or longer if required by law or contract). The system of record is the designated expense platform integrated with the company’s accounting system.'),
  H2('10. Exceptions'),
  P('Any exception to this policy must be requested in writing and approved by Donald or Amit before the expense is incurred whenever possible. Exceptions will be documented and retained with the related expense record.'),
  H2('11. Policy Review'),
  P('This policy will be reviewed at least annually, or sooner if the operating model, organizational structure, or regulatory requirements change. Updates will be version-controlled and communicated to all affected personnel.'),
  P('')
);

// ---- 9. Open items ----------------------------------------------------------
children.push(
  new Paragraph({ children: [new PageBreak()] }),
  H1('9. Open Items & Inputs Still Needed'),
  H2('Received and incorporated in v1.1'),
  bullet('The three Stockton payment schedules (April, June, and July "actual") — the Section 3 baseline.'),
  bullet('The AragoCor operating model workbook (23 sheets: P&L, cash flow, 24-month working capital, scenario analysis, buildout roadmap, site rollout, risk register, model checks) — this plan is reconciled to it throughout [MODEL], including the scenario range, funding curve and decision gates in Section 4.'),
  bullet('The internal system, live with real data and the Section 8 policy enforced (August 24, 2026).'),
  H2('Still needed to close the [EST] figures and the decision gates'),
  bullet('Shane’s updated equipment spreadsheet — and a reconciliation of the $25,000 itemized conveyor proposal against the unverified $78,000 equipment memo, so the Phase 2 list and the $50,000/month Equipment budget are grounded in quotes.'),
  bullet('Shane’s version of costs — reconcile against the Section 3 baseline and the workbook’s COGS build.'),
  bullet('The revised Transhold/LSI invoice — the $7,963.20 credit stays unbooked until the corrected, re-itemized invoice arrives (e.g. $6,000 = rental of two conveyors, a Bobcat and a generator).'),
  bullet('This month’s AragoCor invoice with backup — extends the actuals table by one cycle.'),
  bullet('LHT/DMCT statements and the SSA balance (~$108,278.76 unscheduled) — replace the $215,389/month straight-line placeholder with agreed installments and an approved stevedore plan.'),
  bullet('Distributor quotes validating the 50 lb bag and super sack price points, and signed, format-specific recurring orders (the commercial demand gate).'),
  bullet('Bagging line and bag house quotes with witnessed capacities, current COA and permits (the product/capacity gate).'),
  bullet('A committed funding plan for the ~$537,000 near-term requirement and the ~$1.46M replacement-cargo cycle (the funding gate).'),
  P('As each item lands, refresh Section 3, the Section 4 pro-forma and budgets, and the workbook — the plan, the model and the system are maintained together in the company repository.'),
  P('')
);

const doc = new Document({
  styles: {
    default: { document: { run: { font: FONT, size: 21, color: INK } } },
  },
  numbering: {
    config: [
      {
        reference: 'bullets',
        levels: [
          { level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 360, hanging: 200 } } } },
          { level: 1, format: LevelFormat.BULLET, text: '◦', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 720, hanging: 200 } } } },
        ],
      },
    ],
  },
  features: { updateFields: true },
  sections: [
    {
      properties: { page: PAGE },
      footers: {
        default: new Footer({
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [
                new TextRun({ text: 'AragoCor Minerals LLC — Business Plan (Confidential)   ·   Page ', font: FONT, size: 16, color: MUTED }),
                new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 16, color: MUTED }),
              ],
            }),
          ],
        }),
      },
      children,
    },
  ],
});

Packer.toBuffer(doc).then((buf) => {
  fs.writeFileSync(`${__dirname}/AragoCor_Minerals_Business_Plan.docx`, buf);
  console.log('written', buf.length, 'bytes');
});
