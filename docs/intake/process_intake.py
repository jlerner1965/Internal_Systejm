"""Processes Shane's returned Equipment & Costs intake workbook.

    python3 docs/intake/process_intake.py <path-to-filled-workbook.xlsx>

Writes, next to the input file:
  intake-report.md        reconciliation against the plan baseline and the
                          $25,000 itemized proposal / $78,000 memo figures
  capital-requests.json   expense payloads ready for the approval queue
                          (POST /api/expenses in the internal system)

Totals are recomputed from the raw columns (qty x unit + freight), never
trusted from cached formula values, so a file mangled by another tool still
processes correctly.
"""
import json
import sys
from datetime import date
from pathlib import Path

import openpyxl

KNOWN_ITEMIZED = 25000      # conveyor proposal incl. freight
UNVERIFIED_MEMO = 78000     # separate equipment memo to be replaced
EQUIPMENT_BUDGET = 50000    # policy §7 monthly Equipment budget
SITE_CODE = 'CA-STK-01'

# Baseline steady-state reference: the June cycle, minus one-time/disputed
# lines (deposit, licenses, bridge, DMCT, LSI disputed) and minus the
# obligation paydowns tracked in the FOB & Freight budget.
JUNE_RECURRING = {
    'Concrete pad & warehouse lease (LSI)': 22215.60,
    'Porters & engineer (Working People)': 13000.00,
    'Dryer installments & set-up': 9178.50,
    'Dryer maintenance': 7844.00,
    'Powerscreen lease': 18530.00,
    'Loader': 5568.69,
    'Unloading / in-out handling': 3456.00,
    'Super sack filling ($10/t)': 5760.00,
    'LSI equipment rental (conveyors, Bobcat, generator)': 6000.00,
    'Fuel (diesel) & natural gas': 6827.12,
    'Insurance': 1949.00,
    'Office, computer, software': 3700.00,
    'Materials lab (DP Engineering)': 800.00,
    'LHT retained payment ($20/t)': 30000.00,
    'Shane (in lieu of BRS processing fee)': 10000.00,
}


def tier(amount):
    if amount > 2500:
        return 'CAPITAL — Donald + Amit + Nick on the itemized quote'
    if amount >= 500:
        return 'One approver'
    return 'Auto-approved (subject to budget)'


def num(v):
    try:
        return float(v) if v not in (None, '') else 0.0
    except (TypeError, ValueError):
        return 0.0


def main(path):
    wb = openpyxl.load_workbook(path, data_only=True)
    eq = wb['Equipment Proposal']
    cs = wb['Monthly Costs']

    # ---- equipment ---------------------------------------------------------
    items, flags = [], []
    for r in range(5, 60):
        name = eq.cell(row=r, column=1).value
        if name is None or str(name).startswith(('TOTAL', '—', '•')):
            if name and str(name).startswith('TOTAL'):
                break
            continue
        qty = num(eq.cell(row=r, column=2).value)
        vendor = (eq.cell(row=r, column=3).value or '').strip() if eq.cell(row=r, column=3).value else ''
        quote = (str(eq.cell(row=r, column=4).value).strip() if eq.cell(row=r, column=4).value else '')
        unit = num(eq.cell(row=r, column=5).value)
        freight = num(eq.cell(row=r, column=6).value)
        lead = eq.cell(row=r, column=8).value
        rental = num(eq.cell(row=r, column=9).value)
        purpose = (str(eq.cell(row=r, column=10).value).strip() if eq.cell(row=r, column=10).value else '')
        month = (str(eq.cell(row=r, column=11).value).strip() if eq.cell(row=r, column=11).value else '')
        total = (qty or 1) * unit + freight
        if total <= 0:
            if unit == 0 and str(name).strip():
                flags.append(f'"{name}" has no price — still unquoted; the product/capacity gate stays open for it.')
            continue
        if not vendor:
            flags.append(f'"{name}" (${total:,.0f}) has no vendor — needed before an order.')
        if total > 2500 and (not quote or quote.lower() == 'no quote'):
            flags.append(f'"{name}" (${total:,.0f}) has no quote reference — the capital tier requires an itemized quote.')
        if not purpose:
            flags.append(f'"{name}" needs a purpose note linking it to the operating model (policy §5).')
        items.append(dict(name=str(name).strip(), qty=qty or 1, vendor=vendor, quote=quote,
                          unit=unit, freight=freight, total=round(total, 2), lead=lead,
                          rental_saved=rental, purpose=purpose, month=month))

    grand = round(sum(i['total'] for i in items), 2)
    rental_saved = round(sum(i['rental_saved'] for i in items), 2)

    # ---- costs -------------------------------------------------------------
    deltas, newlines = [], []
    shane_total = 0.0
    for r in range(5, 60):
        name = cs.cell(row=r, column=1).value
        if name == 'TOTAL':
            break
        sh = cs.cell(row=r, column=5).value
        if sh in (None, ''):
            continue
        sh = num(sh)
        shane_total += sh
        kind = (str(cs.cell(row=r, column=6).value).strip() if cs.cell(row=r, column=6).value else '')
        note = (str(cs.cell(row=r, column=7).value).strip() if cs.cell(row=r, column=7).value else '')
        base = JUNE_RECURRING.get(str(name).strip() if name else '')
        if name and base is not None:
            d = sh - base
            if abs(d) >= max(500, 0.10 * base):
                deltas.append((str(name), base, sh, d, kind, note))
        elif name:
            newlines.append((str(name), sh, kind, note))
        else:
            newlines.append(('(unnamed added line, row %d)' % r, sh, kind, note))

    # ---- report ------------------------------------------------------------
    out_dir = Path(path).parent
    L = []
    L.append(f'# Intake reconciliation — {date.today().isoformat()}\n')
    L.append('## Equipment proposal\n')
    L.append('| Item | Vendor | Quote | Total | Rental saved /mo | Tier |')
    L.append('|---|---|---|---:|---:|---|')
    for i in items:
        L.append(f"| {i['name']} | {i['vendor'] or '—'} | {i['quote'] or '—'} | ${i['total']:,.0f} | "
                 f"${i['rental_saved']:,.0f} | {tier(i['total'])} |")
    L.append(f'\n**Proposed total: ${grand:,.0f}** · replaces the ${KNOWN_ITEMIZED:,} itemized proposal '
             f'and the ${UNVERIFIED_MEMO:,} unverified memo '
             f'(delta vs memo: ${grand - UNVERIFIED_MEMO:+,.0f}).')
    months = -(-grand // EQUIPMENT_BUDGET) if grand else 0
    L.append(f'\nAt the ${EQUIPMENT_BUDGET:,}/month Equipment budget this is **{int(months)} month(s)** of budget; '
             f'orders above a month\'s remaining budget need executive override (policy §7). '
             f'Rental replaced: ${rental_saved:,.0f}/month.')
    if flags:
        L.append('\n### Flags to resolve before ordering\n')
        for fl in flags:
            L.append(f'- {fl}')
    L.append('\n## Costs — Shane vs June baseline\n')
    L.append(f'Shane steady-state total: **${shane_total:,.2f}/month** '
             f'(June recurring baseline: ${sum(JUNE_RECURRING.values()):,.2f}).\n')
    if deltas:
        L.append('| Line | June actual | Shane | Delta | Kind | Note |')
        L.append('|---|---:|---:|---:|---|---|')
        for n, b, s, d, k, note in deltas:
            L.append(f'| {n} | ${b:,.2f} | ${s:,.2f} | ${d:+,.2f} | {k} | {note} |')
    else:
        L.append('No material deltas (≥ $500 or 10%) against the June baseline.')
    if newlines:
        L.append('\n### Lines Shane added (not in the baseline)\n')
        for n, s, k, note in newlines:
            L.append(f'- {n}: ${s:,.2f}/month ({k or "unclassified"}) {("— " + note) if note else ""}')
    L.append('\n## Next steps (LAUNCH.md runbook, step 3 onward)\n')
    L.append('1. Review this report with Nick; correct anything flagged.')
    L.append('2. Submit each equipment line as an Equipment expense in the system '
             '(capital-requests.json holds the drafted payloads).')
    L.append('3. Approvals per tier — capital items need Donald AND Amit plus Nick.')
    L.append('4. Update the operating model workbook and reissue the plan as v1.2.')
    (out_dir / 'intake-report.md').write_text('\n'.join(L))

    requests = [
        {
            'date': date.today().isoformat(),
            'vendor': i['vendor'] or 'TBD — fill before submitting',
            'category': 'Equipment',
            'amount': i['total'],
            'purpose': (i['purpose'] or f"{i['name']} — per the buildout plan (Section 5)")
                       + (f" Replaces ${i['rental_saved']:,.0f}/mo rental." if i['rental_saved'] else ''),
            'site_code': SITE_CODE,
            'receipt_ref': i['quote'] or None,
        }
        for i in items
    ]
    (out_dir / 'capital-requests.json').write_text(json.dumps(requests, indent=2))

    print(f'{len(items)} equipment items · ${grand:,.0f} proposed · {len(flags)} flags')
    print(f'costs: ${shane_total:,.2f}/mo from Shane · {len(deltas)} deltas · {len(newlines)} new lines')
    print(f'wrote {out_dir / "intake-report.md"} and {out_dir / "capital-requests.json"}')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
