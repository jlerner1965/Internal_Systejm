// The in-app guide: what each page is for, how to do the everyday jobs on it,
// and the rules worth knowing — in the words the team uses, not the code's.
//
// One source for two places: the Help page shows all of it, and "How this
// page works" in each page header shows the entry whose `path` matches.
// Button names are written exactly as they appear on screen, in **bold**
// (the only markup; <Rich> in components/ui.jsx renders it). When a button
// or a rule changes, change it here too — a guide that is wrong is worse than
// none.

// Who does what, by role — the Help page highlights the reader's own.
export const ROLE_STARTS = [
  {
    role: 'everyone',
    title: 'Everyone — your first ten minutes',
    steps: [
      'Change your password: the key icon at the bottom of the sidebar.',
      'Start each day on the **Dashboard**. **Needs you** shows what is waiting on you, and the buttons under it start the everyday jobs.',
      'On any page, **How this page works** (top right) explains it in a minute.',
      'Looking for a shared link or one of our domains? **Domains & links**, near the foot of the sidebar.',
      'Pages you set up once and rarely change — products and prices, warehouses, sites, the brand — wait under **Settings**, at the foot of the sidebar.',
    ],
  },
  {
    role: 'staff',
    title: 'Staff',
    intro: 'You submit and record.',
    steps: [
      'Spent company money? **Expenses & Budgets → Submit expense**, with the receipt. Someone else approves it — never you.',
      'Sending a prospect a sample: **Samples → New sample**, then log your follow-ups and close it with the outcome.',
      'Record what happens on site: stock movements, production, shipments and equipment maintenance.',
      'File outside paperwork — a COA, a certificate, a signed contract — with **Documents → Add a file**.',
      'Looking after marketing? Early each month, add last month’s figures on **Marketing** — its **Website analytics** and **Google Ads** tabs. The dashboard reminds you.',
    ],
  },
  {
    role: 'manager',
    title: 'Managers',
    intro: 'Everything staff do, plus approvals and the sales, stock and planning records.',
    steps: [
      'Work through **Needs you** on the dashboard: expenses, sample requests and documents waiting for your approval, and samples to pull and ship.',
      'Run a sale end to end: **New order** → **Confirm** → **Fulfill (issue stock)** → **Create invoice** → **Record payment**.',
      'Keep customers, budgets and plan numbers current — and products, prices and warehouses, under **Settings**.',
      'Each month, export the QuickBooks files for the bookkeeper, from Expenses & Budgets and from Invoices, and download the payment schedule from **Plan & payment schedule**.',
    ],
  },
  {
    role: 'admin',
    title: 'Executives & admins',
    intro: 'Everything managers do, plus the top approval tier and the settings.',
    steps: [
      'Your approval is required on spend over $10,000, on every capital equipment purchase, and on anything over budget.',
      'An expense that has waited 48 hours escalates, and you may then decide it alone — except a capital purchase, which always needs two executives.',
      'Add people and reset passwords in **Settings → Users & Access**, and download a backup there every week.',
      'Edit the brand, and open a new site with **Settings → Sites → New site (full setup)**.',
    ],
  },
];

// One entry per page. `path` is the route it explains; `section` groups the
// Help page the way the sidebar is grouped; `ordered` numbers steps that
// happen in sequence; `minRole` hides a guide from people who cannot open
// the page.
export const GUIDES = [
  {
    id: 'dashboard', path: '/', section: 'Getting around',
    title: 'Dashboard',
    summary: 'Where your day starts: what is waiting on you, then the whole company at a glance.',
    steps: [
      '**Needs you** lists what is waiting on you — approvals, samples to move, follow-ups and outcomes for your own samples, documents to sign off, drafts to finish, the month’s marketing figures, and for managers invoices past due and domains to renew. Click a line to go straight to those items.',
      'A line marked **late** is past its deadline. Late lines come first.',
      'The buttons under it start the everyday jobs: submit an expense, request a sample, file a document.',
      'Below it, **The company at a glance**: stock, production, orders, money customers owe, shipments, samples and the expense queue. Click a tile to open its page.',
      'Further down, each chart leads with its headline figure — production so far this month, and how many samples turned into a trial order — and the short lists show low stock, shipments on the way and the latest stock movements.',
    ],
    rules: [
      'A tile turns red only when something late in it is yours to act on — so it is also a late line in **Needs you**. The small print on a tile is the company-wide picture.',
      'Every late sample, whoever it is waiting on, is listed on Samples under **Overdue**.',
    ],
  },
  {
    id: 'locker', path: '/locker', section: 'Getting around',
    title: 'Domains & links',
    summary: 'Every domain the company owns, and links to where things live — the RFP tracker, the audit history, shared folders.',
    steps: [
      'Click a link to open it in a new tab. The grey line under it shows which website it goes to.',
      'Search finds any domain or link by any word in it.',
      'Managers: **Add link** — a title, the web address and a category. Choose a category that already exists to keep related links together.',
      'Managers: **Add domain** — the expiry date matters most: it is what puts a domain in managers’ **Needs you** before it lapses.',
    ],
    rules: [
      'Never put a password here. Record who holds a login; keep the login itself in a password manager.',
      'Files — PDFs, scans, contracts — go in **Documents**, not here.',
      'Deleting a domain here only removes the record. Nothing changes at the registrar.',
    ],
  },
  {
    id: 'customers', path: '/customers', section: 'Sales & marketing',
    title: 'Customers',
    summary: 'Everyone we sell to or are trying to, with where each stands in the sales pipeline.',
    steps: [
      'Managers: **Add customer**. Anyone can also create a new account, and a contact, right on the sample request form.',
      'The **Pipeline** column moves by itself: a sample request marks the account Sampling, and a spec approval or a trial order moves it on.',
    ],
    rules: [
      'Nobody edits the pipeline by hand — it follows what actually happened.',
      'A customer with orders, invoices, shipments or samples cannot be deleted.',
    ],
  },
  {
    id: 'samples', path: '/samples', section: 'Sales & marketing', ordered: true,
    title: 'Samples',
    summary: 'Trial quantities sent to prospects, from request to outcome — five steps, each with a one-day target.',
    steps: [
      '**New sample** — the account, product, market segment and pounds. Anyone can request.',
      'Approval: 50 lb or less of a standard grade approves itself. Anything bigger, or a specialty grade, waits for a manager to **Approve** or **Reject…**.',
      'Managers: **Pull from stock…** — the warehouse and lot number. The stock comes off as a sample, never as a sale.',
      'Managers: **Mark shipped…** — attach the COA first, then the carrier and tracking number. The first follow-up is scheduled 7 days later.',
      '**+ Log follow-up** after each call or email, then **Close with outcome…** — spec approved, trial order, rejected, or no response.',
    ],
    rules: [
      'Nobody approves their own request.',
      'No COA, no shipping.',
      'A rejection needs its reason — spec, price, freight, timing or competitor. That market intelligence is what the program is for.',
      'A late step shows red here, and as a late line in **Needs you** for whoever has to take it.',
    ],
  },
  {
    id: 'orders', path: '/orders', section: 'Sales & marketing', ordered: true,
    title: 'Sales Orders',
    summary: 'Customer orders, from draft to fulfilled.',
    steps: [
      'Managers: **New order** — the customer, the warehouse it ships from, and the product lines with their prices.',
      '**Confirm** once the customer has committed.',
      '**Fulfill (issue stock)** when it goes out — the stock leaves the warehouse by itself.',
      '**Create invoice** raises its invoice, which then appears in Invoices.',
    ],
    rules: [
      'Only managers create and move orders; everyone can see them.',
      'An order can be deleted only while it is a draft, or after it has been cancelled.',
    ],
  },
  {
    id: 'invoices', path: '/invoices', section: 'Sales & marketing',
    title: 'Invoices',
    summary: 'What customers owe us, and what they have paid.',
    steps: [
      'Most invoices come from an order (**Create invoice** there). Managers: **New invoice** makes one that stands alone.',
      'Managers: **Record payment** when money arrives. The status follows by itself — unpaid, partial, paid — and late ones are flagged overdue.',
      '**Generate** makes the branded PDF. It is approved on the same tiers as an expense of that amount; then a manager issues it, and it is filed in Documents.',
      'Managers: **Export → QB invoices CSV** and **QB payments CSV** are the files for the bookkeeper.',
    ],
    rules: [
      'A manager can delete an invoice until it has a payment; after that it is voided instead.',
    ],
  },
  {
    id: 'documents', path: '/documents', section: 'Sales & marketing',
    title: 'Documents',
    summary: 'Every document the company produces or files: invoices, quotations, data sheets — and outside files such as COAs, certificates and signed contracts.',
    steps: [
      'Search, or filter by type, status, customer or date. Click a row to see its approvals, every saved version and a preview.',
      '**Add a file** — file a COA, a certificate, a signed contract or a presentation, as a PDF or a photo. Anyone can.',
      'Managers: **New quotation** — build a priced quote, preview it and issue it. When the customer accepts, **To invoice** turns it into a real invoice.',
      'Managers: **New data sheet** — a technical data sheet. It needs a technical review before it is issued.',
    ],
    rules: [
      'Documents are never deleted. A wrong one is voided (by a manager, with a reason) and stays in the list, struck through.',
      'A number is given when a document is issued, so abandoned drafts leave no gaps.',
      'A document that commits to money is approved on the same tiers as an expense.',
    ],
  },
  {
    id: 'website', path: '/marketing/website', section: 'Sales & marketing',
    title: 'Website analytics',
    summary: 'How the website did each month — visitors, how they found us, and the enquiries it brought in — copied from Google Analytics. It is the Website analytics tab of Marketing.',
    steps: [
      'Early each month, **Add a month** and copy last month’s figures from Google Analytics. **Where these numbers are in Google Analytics**, on the page, says where each one is.',
      'Attach the exported report (PDF or CSV) on the same form. It is filed in Documents, so the original is always there to open.',
      'The tiles set the latest month against the month before: green is better, red is worse, and the arrow says which way it moved.',
      'Anyone can add or correct a month; a manager can delete one.',
    ],
    rules: [
      'One report per month. To correct a month, **Edit** it.',
      'Leave a figure empty if you do not have it — an empty figure is not a zero.',
      'Use **What happened this month** for anything that explains a jump: a trade show, a new page, an ad campaign starting.',
    ],
  },
  {
    id: 'ads', path: '/marketing/ads', section: 'Sales & marketing', ordered: true,
    title: 'Google Ads',
    summary: 'Our Google Ads campaigns: what each is for, what it may spend, and what it cost and brought in each month. It is the Google Ads tab of Marketing.',
    steps: [
      'Approve the money first: **Expenses & Budgets → Submit expense**, category Marketing, vendor “Google Ads”, dated in the month the ads run. Google charges the card by itself, so this is the only approval the spend gets.',
      '**New campaign** — named as it is in Google Ads, with its goal, the page the ads send people to, and the approved monthly budget.',
      'Early each month, **Add a month’s results** for each campaign that ran: Impr., Clicks, Cost and Conversions from Google Ads → Campaigns, last month.',
    ],
    rules: [
      'The page works out the click-through rate, cost per click and cost per conversion, and sets each month against the one before.',
      'If a month’s spend is more than Expenses approved for it, a warning says so, with a button that fills in the expense for the difference.',
      'A campaign with results cannot be deleted. Set it to **Ended** instead, so its history stays.',
      'Clicks can never be more than impressions — if the form says so, the two were swapped.',
    ],
  },
  {
    id: 'expenses', path: '/expenses', section: 'Finance',
    title: 'Expenses & Budgets',
    summary: 'Every dollar the company spends starts here, is approved here and is marked paid here. If it is not in here, it is not approved.',
    steps: [
      '**Submit expense** — the date, vendor, category, amount, site and the business purpose (required). Add the receipt photo or PDF on the same form.',
      'Figures not in yet? **Save as draft** keeps it as a placeholder; finish it later and **Submit for approval**.',
      'Approvers: open an expense and **Approve**, or **Reject…** with a reason — the reason goes back to whoever submitted it.',
      'Managers: mark approved expenses paid when the money goes out, and set the monthly caps with **Set budgets**.',
      'Managers: the monthly files for the bookkeeper are under **Export** — **QB expenses CSV**, **QB bank feed** and the **Payment schedule XLSX**.',
    ],
    rules: [
      'Under $500 approves itself if the budget has room. $500–$2,500 needs one approver; $2,501–$10,000 needs two.',
      'Over $10,000 — and every capital equipment purchase, whatever the amount — needs three approvers, at least two of them executives, and a written justification. Rentals and leases follow the normal amounts.',
      'Nobody approves their own expense, and each approver votes once.',
      'The same vendor and category within 7 days count as one amount, so splitting a purchase does not lower its tier.',
      'Spend over the month’s budget needs an executive’s override.',
      'With no decision in 48 hours an expense escalates, and an executive may then decide it alone — never a capital purchase.',
      'Submit within 10 business days; later ones are accepted but flagged.',
    ],
  },
  {
    id: 'plan', path: '/plan', section: 'Finance',
    title: 'Plan & payment schedule',
    summary: 'The agreed planning numbers for each site — run rates, packaging mix, costs, markets, the equipment schedule and the FOB & freight obligation — and each month’s payment schedule.',
    steps: [
      'Choose the site at the top. Each card — site inputs, markets, equipment schedule, FOB & freight — has its own **Edit** for managers.',
      'Every number shows how solid it is — **Confirmed**, **Estimate** or **Needs a number** — with a note saying where it came from.',
      '**Plan vs actual** compares the budget with approved and paid spend, by category and month.',
      'Managers: choose the month at the top, then **Payment schedule** — approved expenses by vendor, receipts and the month’s shortfall or surplus, as **Payment schedule XLSX** or **Payment schedule CSV**.',
    ],
    rules: [
      'If you change a number, say why in its note.',
      'Money is approved in Expenses, the books are in QuickBooks, and scenarios stay in the Excel model. The Plan holds the agreed inputs only.',
    ],
  },
  {
    id: 'stock', path: '/stock', section: 'Operations',
    title: 'Stock & Movements',
    summary: 'How much of each product is in each warehouse, and every movement in and out.',
    steps: [
      'The first table is current stock, by product and warehouse.',
      '**Record movement** — stock in (a delivery), stock out, or an adjustment, for example after a physical count.',
      '**Transfer** — moves stock from one warehouse to another; both sides are recorded together.',
      'Production, order fulfillment and sample pulls move stock by themselves — they are not recorded here.',
    ],
    rules: [
      'Stock can never go below zero: a movement that would do that is refused.',
      'A manager can delete a wrong line; deleting a transfer removes both sides. A movement made by production or an order is fixed on that record instead.',
    ],
  },
  {
    id: 'production', path: '/production', section: 'Operations',
    title: 'Production',
    summary: 'What each site produced. Every record adds its output into warehouse stock.',
    steps: [
      '**Record production** — the site, product, warehouse, date and quantity.',
    ],
    rules: [
      'A manager can delete a wrong record, unless that would take stock below zero.',
    ],
  },
  {
    id: 'shipments', path: '/shipments', section: 'Operations',
    title: 'Shipments',
    summary: 'Outbound deliveries: scheduled, then in transit, then delivered.',
    steps: [
      '**New shipment** — the customer or order, the warehouse it leaves from, the destination, the carrier and the date.',
      'Move its status on as it travels.',
    ],
    rules: [
      'A manager can delete a shipment while it is scheduled, or after it has been cancelled.',
    ],
  },
  {
    id: 'equipment', path: '/equipment', section: 'Operations',
    title: 'Equipment',
    summary: 'Plant, mobile equipment and rentals, each with its maintenance history.',
    steps: [
      'Managers: **Add equipment** — what it is, its plate or serial number, its site and its status.',
      'Anyone: **Maintenance** on a row logs a job with its date and cost.',
    ],
    rules: [
      'Equipment assigned to a shipment cannot be deleted.',
    ],
  },
  {
    id: 'minerals', path: '/minerals', section: 'Settings',
    title: 'Products & prices',
    summary: 'The product catalog: each grade and pack size, its price, and the stock level that counts as low.',
    steps: [
      'Managers: **Add product** — the name, code, unit (tonnes or bags), price per unit and the low-stock level.',
      'When stock falls below that level, the product shows on the dashboard’s low-stock list.',
    ],
    rules: [
      'A product that has stock movements, order lines or production cannot be deleted.',
    ],
  },
  {
    id: 'warehouses', path: '/warehouses', section: 'Settings',
    title: 'Warehouses',
    summary: 'The places stock is kept. Stock, orders, production and shipments all point at one.',
    steps: [
      'Managers: **Add warehouse** — a name, where it is, and its capacity if known.',
    ],
    rules: [
      'A warehouse that stock, orders, production or shipments use cannot be deleted.',
    ],
  },
  {
    id: 'sites', path: '/sites', section: 'Settings',
    title: 'Sites',
    summary: 'Our processing sites and material sources.',
    steps: [
      'Each site has a code such as **CA-STK-01**. Every expense, budget and report carries one.',
      'Admins: **New site (full setup)** opens a site with everything it needs — plan inputs, budgets to fill in, an empty equipment schedule. Expenses can be submitted against it straight away.',
    ],
    rules: [
      'A site with production, equipment or expenses cannot be deleted.',
    ],
  },
  {
    id: 'brand', path: '/brand', section: 'Settings',
    title: 'Brand',
    summary: 'What every generated document looks like: colors, type, logo, company details and legal footers.',
    steps: [
      'Everyone can look. Executives: **Edit brand**.',
      'Each save creates a new version. Documents already issued keep the version they were made with, so an old invoice still prints the way it was sent.',
    ],
    rules: [],
  },
  {
    id: 'users', path: '/users', section: 'Settings', minRole: 'admin',
    title: 'Users & Access',
    summary: 'Accounts, roles, passwords and backups. Admins only.',
    steps: [
      '**New user** — choose the role. Staff submit and record; managers also approve, sell and plan; admins are the executives, with the top approval tier, users and settings.',
      '**Reset password** when someone is locked out. Everyone changes their own with the key icon at the bottom of the sidebar.',
      '**Download backup** every week, and keep the file somewhere safe.',
    ],
    rules: [],
  },
];

export const SECTIONS = ['Getting around', 'Sales & marketing', 'Finance', 'Operations', 'Settings'];

// A trailing slash is the same page: the Express server redirects /brand to
// /brand/, because public/brand/ also holds the logo files.
export const guideFor = (pathname) => {
  const path = pathname.replace(/\/+$/, '') || '/';
  return GUIDES.find((g) => g.path === path) || null;
};

// Mistakes are normal while people learn. What can be undone, and how.
export const FIXES = [
  ['A wrong expense', 'A draft can be deleted by whoever made it; a pending or rejected one by an admin. An approved expense can never be deleted — it is the audit record — so post an adjusting entry instead.'],
  ['Clicked Approve by mistake', 'Open the expense while it is still pending and choose **Withdraw my approval**. Once it is decided, votes stay.'],
  ['A wrong stock movement', 'A manager deletes the line on Stock & Movements. Deleting a transfer removes both sides.'],
  ['Wrong production, maintenance or payment', 'A manager deletes it — each has its own Delete — as long as stock would not go below zero.'],
  ['A wrong order, shipment or invoice', 'A manager deletes it: orders and shipments while draft or scheduled, or after cancelling; an invoice until it has a payment. After that, the invoice is voided instead.'],
  ['A wrong document', 'A manager voids it, with a reason. It keeps its number and stays in the list.'],
  ['A wrong budget or plan figure', 'Type the right number and say why in its note, or set it back to Needs a number.'],
  ['A wrong website or ad figure', 'Anyone can **Edit** that month and type the right number. A manager can delete a month entered by mistake.'],
];

export const GLOSSARY = [
  ['Approval tier', 'How many approvals an expense or document needs, set by its amount (see Expenses & Budgets).'],
  ['Avg. CPC', 'Average cost per click: what the ads cost, divided by the clicks they got.'],
  ['Capital purchase', 'Buying equipment outright, not renting or leasing it. Always the top approval tier.'],
  ['Clicks', 'How many times people clicked an ad through to our website.'],
  ['COA', 'Certificate of Analysis: the lab report for a production lot. A sample cannot ship without one.'],
  ['Confirmed · Estimate · Needs a number', 'How solid a planning figure is: backed by a document; our best number; no number yet (it warns, but never blocks).'],
  ['Conversion', 'Something Google Ads counts as a result of an ad — for us, an enquiry from someone who clicked one. It can have decimals, because Google shares the credit between ads.'],
  ['Cost per conversion', 'What each conversion cost: the month’s ad spend divided by its conversions.'],
  ['CTR', 'Click-through rate: the share of the people shown an ad who clicked it.'],
  ['Draft', 'Saved but not yet submitted (an expense) or not yet issued (a document).'],
  ['Engagement rate', 'The share of website visits in which someone actually engaged: stayed at least 10 seconds, viewed a second page, or did a key event.'],
  ['Escalated', 'No decision for 48 hours. An executive may then decide alone, except on a capital purchase.'],
  ['FOB & Freight', 'The price of the cargo as loaded at the port of origin (Free On Board), plus the ocean freight to bring it here. The Plan tracks what is still owed.'],
  ['Impressions', 'How many times an ad was shown (“Impr.” in Google Ads).'],
  ['Issued', 'Official: numbered, approved and filed. An issued document is voided, never edited or deleted.'],
  ['Key event', 'Something on the website Google Analytics counts as a result, such as sending the contact form. Google used to call these conversions.'],
  ['Lot number', 'Which production batch a sample or shipment came from.'],
  ['OMRI listing', 'The certificate that a product may be used in organic growing.'],
  ['Pipeline stage', 'Prospect, sampling, spec approved, customer. It moves by itself as samples progress.'],
  ['Related series', 'Purchases from the same vendor in the same category within 7 days, approved at their combined amount.'],
  ['Segment', 'The market a sample is for: aquaculture, ag & poultry, oilfield, water treatment, filler, cement, or other.'],
  ['Session', 'One visit to the website. One person can make several.'],
  ['Site code', 'A site’s short code, such as CA-STK-01 (state, place, number). Every expense and budget carries one.'],
  ['TDS', 'Technical Data Sheet: a product’s published specifications, with the test methods behind them.'],
  ['Users', 'The number of different people who visited the website (“Active users” in Google Analytics).'],
  ['Views', 'Pages viewed on the website, counting every repeat.'],
  ['Void', 'Withdrawn. A voided document keeps its number and stays in the list, struck through.'],
];
