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
      'Change your password: the key icon at the bottom of the sidebar (12 characters or more, not a common password, not your username). Click your name there to add your **email** — it is where your mentions, tasks and morning summary go.',
      'Start each day on the **Dashboard**. **Needs you** shows what is waiting on you, and the buttons under it start the everyday jobs.',
      'On any page, the **?** at the top right (How this page works) explains it in a minute.',
      'Talk to the team where the work is: every company, sample, quote, invoice, spend entry and campaign has a **Discussion** and **Tasks**. Type **@** and a name to bring someone in — they get it in their **Inbox** and by email.',
      'Your **Inbox** (top of the menu) is everything that is yours to see; **Tasks** is what is yours to do; the **Team board** is news for everyone.',
      'Looking for anything — a company, a quote number, a sample, a file, a link, a domain, a vendor? The **search box at the top of every page** finds it; press **/** from anywhere to jump to it, and Enter opens the first hit.',
      'A new lead — from the website form, a sample request, or a call — goes on **Leads & customers**. Own it, log what happens, give the next step a date.',
      'Looking for the logo files, a brochure, a shared link or one of our domains? **Assets**, near the foot of the sidebar.',
      'Pages you set up once and rarely change — products and prices, the brand — wait under **Settings**, at the foot of the sidebar.',
    ],
  },
  {
    role: 'staff',
    title: 'Staff',
    intro: 'You submit and record.',
    steps: [
      'Spent company money? **Expenses & Budgets → Log spend**, with the receipt. It is on the books at once.',
      'Sending a prospect a sample: **Samples → New sample**, then log your follow-ups and close it with the outcome.',
      'File outside paperwork — a COA, a certificate, a signed contract — with **Documents → Add a file**.',
      'Looking after marketing? Early each month, add last month’s figures on **Marketing** — its **Website analytics** and **Google Ads** tabs. The dashboard reminds you.',
    ],
  },
  {
    role: 'manager',
    title: 'Managers',
    intro: 'Everything staff do, plus the sales records, budgets and settings.',
    steps: [
      'Work through **Needs you** on the dashboard: sample requests and documents waiting on you, samples to pull and ship, invoices past due.',
      'Quote, then bill: **Quotes → New quote**, issue it, and when the customer accepts, **Raise invoice**. **Record payment** on Invoices when the money arrives.',
      'Keep customers and budgets current — and products and prices, under **Settings**.',
      'Each month, export the QuickBooks files for the bookkeeper, from Expenses & Budgets and from Invoices.',
    ],
  },
  {
    role: 'admin',
    title: 'Executives & admins',
    intro: 'Everything managers do, plus users and the brand.',
    steps: [
      'Add people and reset passwords in **Settings → Users & Access**, and download a backup there every week. Who gets emailed about what is **Settings → Notifications**.',
      'Edit the brand under **Settings → Brand**.',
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
      '**Needs you** lists what is waiting on you — your leads’ next steps, samples to move, follow-ups, late feedback and outcomes for your own samples, documents to sign off, drafts to finish, the month’s marketing figures, and for managers new leads with no owner, invoices past due and domains to renew. Click a line to go straight to those items.',
      'A line marked **late** is past its deadline. Late lines come first.',
      'The buttons under it start the everyday jobs: log spend, request a sample, file a document.',
      'Below it, **The company at a glance**: the accounts at each pipeline stage, samples out, quotes waiting on an answer, money customers owe, the website and Google Ads figures for the last full month (each says which month, and when its figures were last updated), and this month’s spend so far with the drafts still waiting. Click a tile to open its page.',
      'Further down, the website’s visitors by month, **What’s happening** — the newest lines on every company’s timeline: a lead arriving, a sample requested, a quote sent or answered, a call logged — and how many samples turned into a trial order.',
    ],
    rules: [
      'A tile turns red only when something late in it is yours to act on — so it is also a late line in **Needs you**. The small print on a tile is the company-wide picture.',
      'Every late sample, whoever it is waiting on, is listed on Samples under **Overdue**.',
      'A month with no figures says so (“No Google Ads figures for August yet”), and shows as a dashed mark on the visitors chart; a zero is only ever a real zero.',
    ],
  },
  {
    id: 'inbox', path: '/inbox', section: 'Getting around',
    title: 'Inbox',
    summary: 'Everything that is yours to see, in one list: someone @mentioned you, gave you a task or finished one you asked for, replied where you are part of the conversation, posted on the team board, or logged something on a lead you own.',
    steps: [
      'Click a line to open the thing it is about — it is marked read. **read** / **unread** on the right flips it without opening.',
      'The number beside **Inbox** in the menu is what is unread. **Mark all read** clears it.',
      'Mentions and tasks are also emailed to you, if your profile has an email — turn that off on your profile.',
    ],
    rules: [
      'You only ever see your own inbox.',
      'A reply reaches everyone already in that conversation, and the people the record belongs to (whoever requested the sample, drafted the quote, owns the lead).',
    ],
  },
  {
    id: 'tasks', path: '/tasks', section: 'Getting around',
    title: 'Tasks',
    summary: 'Something to do, by a date, about something — given to a teammate or kept for yourself. The small stuff that used to live in texts and sticky notes.',
    steps: [
      '**New task**: what needs doing, who it is for (you, unless you pick someone), when it is due, and — if it is about one — the company.',
      'On a company, sample, quote, invoice or campaign, **Add a task…** at the foot of it links the task to that record.',
      'Tick the box when it is done. Whoever asked for it hears.',
      'Click a task to see its notes and talk about it — **@name** works here too.',
    ],
    rules: [
      'A task given to someone else lands in their Inbox and their email, shows in their **Needs you** when it is due, and in their morning summary.',
      'Whoever asked, whoever it is for, or a manager can change or finish a task; whoever asked, or a manager, can delete it.',
      'The number beside **Tasks** in the menu is your tasks due today or late.',
    ],
  },
  {
    id: 'team', path: '/team', section: 'Getting around',
    title: 'Team board',
    summary: 'Updates for everyone — news, wins, questions, this week’s plan — and the team: who does what and how to reach them.',
    steps: [
      'Write in the box and **Post to the team**. Everyone sees it in their Inbox (and the team chat channel, if one is connected on Settings → Notifications).',
      '**Reply** under a post; the person who posted hears. **@name** brings someone in.',
      'On the right, the team: title, email and phone from each person’s profile.',
    ],
    rules: [
      'For something about one company, sample or quote, use its **Discussion** instead — it stays with the record.',
      'Whoever posted, or a manager, can remove a post; its replies go with it.',
    ],
  },
  {
    id: 'profile', path: '/profile', section: 'Getting around',
    title: 'Your profile',
    summary: 'Your email, phone and what you do — how the team reaches you — and which emails you get.',
    steps: [
      'Open it from your name at the foot of the menu.',
      'Add your **email**: it is where @mentions, tasks and the morning summary go. Your phone and title show on the Team board.',
      'Untick **Email me when someone @mentions me** or the **morning email** if you would rather keep to the Inbox.',
      '**On your phone**: put AragoCor on your home screen — on an iPhone, Safari → Share → **Add to Home Screen**; on Android, Chrome → ⋮ → **Install app**. It opens full screen, like an app.',
    ],
    rules: [
      'For managers, a company email here (on aragocorminerals.com) is also where replies come when you send a quote or an invoice to a customer from the system; any other address means replies go to the company’s own address.',
      'Teammates mention you as @ and your username (shown at the top of the page), or @ and your first name.',
      'The morning email comes only on days there is something: tasks due, follow-ups due, things waiting for a manager, or unread items.',
    ],
  },
  {
    id: 'locker', path: '/assets', section: 'Getting around',
    title: 'Assets',
    summary: 'Reusable files anyone can reach for (logos, product photos, website images, brochures, certificates), links to where things live (the RFP tracker, the audit history, shared folders), and every domain the company owns. Numbered business papers (quotes, invoices, COAs) are in Documents.',
    steps: [
      '**Add file** puts a file on a shelf — Brand, Website, Product photos, Sales material, Certifications, or a shelf you name. Give it the name people will look for, and tags search will find.',
      'Click a file to open it; **Download** saves it; **Copy link** copies an address any signed-in colleague can open — paste it in a message instead of attaching the file. A picture shows itself and a PDF its first page; other files show their name only.',
      '**Edit** a file to rename or reshelve it, or to replace it with a newer version — the old one stays as a version in Documents.',
      '**Add link** — a title, the web address and a category. Choose a category that already exists to keep related links together. Click a link to open it; the grey line under it shows which website it goes to.',
      'Managers: **Add domain** — the expiry date matters most: it is what puts a domain in managers’ **Needs you** before it lapses.',
      'Search finds any file, link or domain by any word in it.',
    ],
    rules: [
      'Anyone adds and edits files and links; deleting one, and anything about a domain, is a manager’s.',
      'Never put a password here. Record who holds a login; keep the login itself in a password manager.',
      'Every file here is also in **Documents** (as an uploaded file). Taking a file off a shelf leaves it there.',
      'Deleting a domain here only removes the record. Nothing changes at the registrar.',
      'The website’s own files — data sheets, brochures, photos, videos — are on the **From the website** tab, copied in each night.',
    ],
  },
  {
    id: 'website-files', path: '/assets/website', section: 'Getting around',
    title: 'Assets — from the website',
    summary: 'Every file the company website uses — technical data sheets, brochures, white papers, photos, logos and videos — found and copied here each night, so they are at hand without going to the website, and an earlier version is kept when the website replaces one.',
    steps: [
      'Files are on shelves: **Technical data sheets**, **Brochures** (with their covers), **White papers & briefs**, **Photos & images**, **Videos** and **Logos & icons**. **All**, **Documents**, **Images** and **Videos** narrow the page; search finds a file by its name, its description on the website, or a page it is on.',
      'Click a file to open it; **Download** saves the copy held here. A data sheet or paper shows its first page; a brochure its cover. A picture the website has in two formats shows both (**JPG** and **WEBP**); a brochure also offers its **Cover** image. Videos play on the page.',
      '**Website** opens the file on the live website; **On …** under a file lists the website pages that use it.',
      '**Versions** appears once the website has changed a file: every copy is kept, with the date it was copied.',
      'Managers: **Check the website now** runs the nightly check straight away — after the website changes, for example. **Copy the next files now** copies the next files still waiting.',
    ],
    rules: [
      'The check runs early each morning. It reads the website’s sitemap and every page on it, and copies up to 12 new or changed files a run; the rest follow each hour until all are copied.',
      '**Not copied yet** means the file shows from the website until it is copied. **Copy failed** is tried again at the next check.',
      'A file the website no longer uses moves to **No longer on the website** — its copy stays here. Nothing here changes the website.',
      'Files over 25 MB show **Too large to copy**: open those on the website. SVG drawings (small icons and line art) are left out, as they can carry code.',
    ],
  },
  {
    id: 'customers', path: '/customers', section: 'Sales & marketing',
    title: 'Leads & customers',
    summary: 'Every company, from first contact to customer, on one list — where each came from, who owns it, what it asked for and what happens next.',
    steps: [
      'A lead arrives three ways: the website form (it lands here by itself), a sample request, or **Add a company** after a call or a show. Anyone can add one.',
      'Have a list already? **Import** takes an Excel (.xlsx) or CSV file. Check which column is which (the company name is the one it needs), then **Match the values**: each different source, owner or stage in the file and what it becomes. Every row is listed as it will be saved, with the reason for any that cannot go in, before anything is saved. A company already on the list (the same name) is left as it is, so the same file can go in twice. A **Stage** column sets where each starts; from then on the stage moves by itself.',
      'Click a company to open it: its details, its people, everything that happened, and its samples, quotes and invoices.',
      'Give a customer its **Billing address** (**Edit…** on the company: the whole address, country included, one address line per line; a new account on a sample request can take it too). It prints under “Prepared for” on quotes and “Bill to” on invoices, in place of the location. Without it they show only the name, contact and location; the quote builder and the invoice document warn before anything is saved or issued, since a saved quote or an issued invoice keeps what it had.',
      'Log each call, email or meeting under **What happened**, and give the next step a date — it shows on your dashboard when it is due.',
      'Give every lead an **owner**. A lead nobody owns shows in managers’ **Needs you** until someone takes it.',
      'When a company will not buy, **Not a fit…** with the reason — spec, price, freight, timing, competitor. That is the market intelligence.',
      '**Came from** on a company shows where a website lead found us: Google Ads (with the campaign, the search and the page they landed on) or the campaign tags of their first visit. It is filled in by the website; a Google Ads lead is marked **from Google Ads** by itself.',
      '**Told Google Ads** on a company from an ad click shows what Google has heard about it. A good call, a real spec, a buyer with budget: **Mark qualified** tells Google that click was worth paying for.',
      '**Board** shows the pipeline as columns — Lead, Sampling, Spec approved, Customer — the hottest leads on top, with what each quote is worth. **Mine** narrows the list or the board to your own; **Hottest first** and **Quietest first** reorder the list.',
      '**Insights** — what turns into business: which sources and markets become customers, why quotes are declined and companies lost, what samples lead to, and how long a customer takes. Choose the period at the top.',
    ],
    rules: [
      'Every open lead has a **score** out of 100 — hot from 60, warm from 35 — from where it came from, a company email and a named contact, a sample asked for or passed, a quote waiting, and how recently anyone talked to them. **Why it scores** on the company lists every point, so nobody has to trust a number they cannot read.',
      'A lead of yours with no call, email or note for two weeks and nothing planned is **going cold**: it lands in your inbox (once a fortnight at most), your morning email and **Needs you**. A dated next step keeps it off.',
      'A website enquiry nobody has answered (no call, email, meeting or note logged on the company since it came in) reminds its owner after one business day, and the managers after two, in the inbox and by email. The clock starts when it came in, or at 8am on the next working day if that was outside working hours; reminders go out between 8am and 6pm, Monday to Friday. A lead nobody owns goes to the managers at the first reminder, after one business day.',
      'The stage moves by itself: a sample request makes a lead Sampling; a spec approval or a trial order moves it on to Customer. Nobody edits it by hand.',
      'Not a fit keeps the company and its history; it just leaves the active list. **Reopen** brings it back.',
      'A company with invoices or samples cannot be deleted; mark it not a fit instead.',
    ],
  },
  {
    id: 'samples', path: '/samples', section: 'Sales & marketing', ordered: true,
    title: 'Samples',
    summary: 'Trial quantities sent to prospects, from request to outcome — five steps, each with a one-day target.',
    steps: [
      '**New sample** — the account, product, market segment and pounds. Anyone can request.',
      'Approval: 50 lb or less of a standard grade approves itself. Anything bigger, or a specialty grade, waits for a manager to **Approve** or **Reject…**.',
      'Managers: **Record the pull…** — the lot number, which goes on the COA. The material is valued at list price as marketing spend; stock is not adjusted.',
      'Managers: **Mark shipped…** — attach the COA first, then the carrier and tracking number. The first follow-up is scheduled 7 days later.',
      'When it arrives, **Record delivery** on the sample: **Delivered on**, and **Feedback expected by** (two weeks later unless you set a date).',
      '**+ Log follow-up** after each call or email, then **Close with outcome…** — spec approved, trial order, rejected, or no response.',
    ],
    rules: [
      'Admins can **Delete** any sample request, whatever its status: its documents, follow-ups and discussion go with it, a copy is kept under Users & Access → Deleted records, and its number is not used again.',
      'Nobody approves their own request.',
      'Feedback past the date it was expected, with the sample still open, is **feedback past due**: whoever asked for the sample is reminded (inbox and email, once for each date) and it is a late line in their **Needs you**. **Change the dates** if the customer needs longer.',
      'No COA, no shipping.',
      'A rejection needs its reason — spec, price, freight, timing or competitor. That market intelligence is what the program is for.',
      'A late step shows red here, and as a late line in **Needs you** for whoever has to take it.',
    ],
  },
  {
    id: 'invoices', path: '/invoices', section: 'Sales & marketing',
    title: 'Invoices',
    summary: 'What customers owe us, and what they have paid.',
    steps: [
      'Most invoices come from an accepted quote (**Raise invoice** on Quotes, or **Create invoice** on the quote in Documents). Managers: **New invoice** makes one that stands alone.',
      'Managers: **Record payment** when money arrives. The status follows by itself — unpaid, partial, paid — and late ones are flagged overdue.',
      '**Generate** makes the branded PDF. It is approved on the same tiers as an expense of that amount; then a manager issues it, and it is filed in Documents. It prints **How to pay** from Settings → Brand, so until an executive has filled in the bank details there no invoice can be issued.',
      'Managers: **Export → QB invoices CSV** and **QB payments CSV** are the files for the bookkeeper.',
    ],
    rules: [
      'Admins can **Delete** an invoice outright, payments included: a copy is kept under Users & Access → Deleted records, its PDF goes void (as when an invoice is voided), and its number is not used again. To keep the record but take it off the books, **Void** it instead.',
      'A wrong invoice is voided (**Void** on the invoice, before any payment is recorded): it keeps its number, which is never used again, and its PDF is voided with it — nothing can be generated or emailed for it. Raise a new one. Only an admin can delete one outright (below).',
      'Money is kept to the cent: each line is rounded to the cent, the total is their sum, and an invoice is paid once its payments cover that (half a cent either way is settled). An invoice must come to more than $0.',
      'Files on an invoice — **Attach photo / PDF** — are a manager’s to add; staff attach receipts to their own expenses.',
    ],
  },
  {
    id: 'quotes', path: '/quotes', section: 'Sales & marketing', ordered: true,
    title: 'Quotes',
    summary: 'Every quotation and what the customer said to it — waiting, accepted, declined or expired.',
    steps: [
      '**New quote** — the customer, how long it is valid, the priced lines. Anyone can draft one; the preview is the document. “Prepared for” is the company’s billing address: a warning shows when the company has none.',
      'A manager issues it — that is the sign-off; nobody else has to vote. It goes out with its number and the team hears about it.',
      'Managers: **Email** sends it to the customer from here, from your name, with the PDF attached; replies come to your company email, or to the company’s own address if your profile email is elsewhere. Every send is on the company’s timeline.',
      'When the customer answers, mark it **Accepted** or **Declined…** with the reason. **Raise invoice** turns an accepted quote into a real invoice with the same lines, freight as a line of its own, the due date from the quote’s terms (“Net 30” means 30 days from the invoice date; otherwise set one) and the customer’s reference as the PO number on the invoice.',
    ],
    rules: [
      'Admins can **Delete** a quote, whatever its state: a copy is kept under Users & Access → Deleted records, and an invoice raised from it stays.',
      '**Win / loss** at the top: how many answered quotes are won, what was won and lost, what waits, and the reasons quotes are declined — sorted by their words into price, freight, spec, timing and competitor, with what to do about the biggest.',
      'A quote with no answer for a week, or about to run out, shows in **Needs you** for whoever drafted it — and for managers.',
      'Declined needs the reason — spec, price, freight, timing, competitor. That is the market intelligence.',
      'An accepted quote moves its company on to Customer. A quote is never edited once sent; a wrong one is voided on Documents and a new one issued.',
    ],
  },
  {
    id: 'documents', path: '/documents', section: 'Sales & marketing',
    title: 'Documents',
    summary: 'The company’s numbered business papers: invoices, quotations, data sheets, and outside papers filed against a record, such as COAs, certificates and signed contracts. Reusable files like logos and brochures are in Assets.',
    steps: [
      'Search, or filter by type, status, customer or date. Click a row to see its approvals, every saved version and a preview.',
      '**Add a file** — file a COA, a certificate, a signed contract or a presentation, as a PDF or a photo. Anyone can; filing one against an invoice is a manager’s.',
      'Quotes are built and answered on **Quotes**; every one is listed here as well.',
      'Managers: an issued quote, invoice or data sheet — **Email to customer** sends it with the file attached, from your name, and keeps a record of every send on the document. Replies go to your company email, or to the company’s own address if your profile email is elsewhere; uploaded files are not sent from here. Without mail connected (Settings → Notifications), it offers the file and your own email app instead.',
      'Managers: **New data sheet** — a technical data sheet. It needs a technical review before it is issued.',
    ],
    rules: [
      'Admins can **Delete** any document, whatever its status: a copy of it, and of where its files are kept, goes under Users & Access → Deleted records.',
      'A wrong document is voided (by a manager, with a reason) and stays in the list, struck through. Only an admin can delete one outright (below).',
      'A number is given when a document is issued, so abandoned drafts leave no gaps.',
      'A quote or invoice is signed off by a manager before it goes out.',
    ],
  },
  {
    id: 'website', path: '/marketing/website', section: 'Sales & marketing',
    title: 'Website analytics',
    summary: 'What marketing brought in, then how the website did: the month’s enquiries, sample requests, quotes and wins first; under them visitors, how they found us, the last 90 days by day and the pages people read, pulled from Google Analytics every morning once it is connected. It is the Website analytics tab of Marketing.',
    steps: [
      '**Business results** leads the page: **Website enquiries**, **Sample requests**, **Quotes sent** and **Wins** (quotes accepted), for the last full month, or this month so far against the same days of the month before. Click a tile to open its list.',
      'The **Google Analytics** card says whether it is connected; once it is, and sending, it is one line (**Details** opens it). Connecting is once, by a manager, with a **Google script** — no key file: **Copy the script**, paste it into a new project at script.google.com, add the **Google Analytics Data API** under Services, and run **setUp** as the Google account that can see Google Analytics. The card lists the steps (about five minutes). After that it sends the figures every morning by itself. The property id (555034543) is already filled in.',
      'The card also takes a Google service-account **key file** instead, collapsed under the script. Google organisations made since May 2024 block key files by default (“Service account key creation is disabled”) — then use the script. With a key file a manager can press **Sync now** at any time. To move from the script to a key file, press **stop using the script** first.',
      'Until it is connected, **Add a month by hand** early each month and copy last month’s figures; **Typing a month in by hand**, on the page, says where each one is in Google Analytics.',
      'The tiles set the latest month against the month before: green is better, red is worse, and the arrow says which way it moved.',
      '**Users by day** shows the last 90 days, with this week against last; **Top pages** is last month’s most-read pages and the enquiries each brought.',
      'Anyone can add notes to a month (**Edit** — what happened, a link to the report); a manager can delete one.',
    ],
    rules: [
      'One report per month. Google’s figures overwrite what was typed; your notes and report link stay.',
      'Leave a figure empty if you do not have it — an empty figure is not a zero.',
      'Use **What happened this month** for anything that explains a jump: a trade show, a new page, an ad campaign starting.',
    ],
  },
  {
    id: 'ads', path: '/marketing/ads', section: 'Sales & marketing', ordered: true,
    title: 'Google Ads',
    summary: 'Our Google Ads campaigns: what each is for and may spend, what it costs, and — once Google Ads is connected — what it brings in: leads, samples, quotes won, customers and what they paid. It is the Google Ads tab of Marketing.',
    steps: [
      'Log the spend first: **Expenses & Budgets → Log spend**, category Marketing, vendor “Google Ads”, dated in the month the ads run. Google charges the card by itself, so this is the only record the spend gets.',
      'A manager **connects Google Ads** once, in about five minutes: the script the page hands over, pasted into Google Ads → Tools → Bulk actions → Scripts and set to run daily. On its first run it makes the four conversion actions (secondary, so the bidding is unchanged until you make one primary) and turns auto-tagging on. The steps are on the page. From then on each campaign’s figures fill themselves in every day: the last 90 days on its first run, then the last 30 each day. A month whose figures someone typed in by hand stays as typed until the sync has had every day of it (a note alone does not count).',
      '**New campaign** — named as it is in Google Ads, with its goal, the page the ads send people to, and the monthly budget. Once connected, a campaign Google Ads reports that is not here yet is added by itself.',
      'Not connected yet? Early each month, **Add a month’s results** for each campaign that ran: Impr., Clicks, Cost and Conversions from Google Ads → Campaigns, last month.',
      'Act on what it shows: **What the ads bring in** says which campaigns bring customers and which spend without a lead; **What people searched** lists the terms to block (negative keywords) and the ones worth adding as keywords.',
    ],
    rules: [
      'Business goes back to Google Ads by the ad click it came from: a lead that qualified (a sample asked for, or **Mark qualified** on the company), a sample shipped, a quote accepted with its amount, and a customer paid with the invoice total — each once per company. Google then bids for the clicks that become customers, not just the ones that fill in a form.',
      'Only a lead that came from an ad click counts. A click more than 90 days old, or an iPhone click the script cannot upload, is kept as **not sent**, with the reason; a click under a day old waits for the next day’s run, because Google may not have it yet.',
      'The script carries its own key to this system. If it was shared by mistake, **Make a new key** under Script & settings — the old script stops until the new one is pasted.',
      'The page works out the click-through rate, cost per click and cost per conversion, and sets each month against the one before.',
      'If a month’s spend is more than Expenses has logged for it, a warning says so, with a button that fills in the expense for the difference.',
      'When the campaigns with a monthly budget spend more than those budgets in a month, whoever ticked **Google Ads spend passes what was budgeted for the month** on Settings → Notifications hears once, whether the figures were typed in or synced (after a sync, for this month and last). A campaign with results and no monthly budget asks for one, once, in the same way: give it a budget with **Edit** on the campaign.',
      'A campaign with results cannot be deleted. Set it to **Ended** instead, so its history stays.',
      'Clicks can never be more than impressions — if the form says so, the two were swapped.',
    ],
  },
  {
    id: 'website-history', path: '/marketing/history', section: 'Sales & marketing',
    title: 'Website history',
    summary: 'How the company website has changed, how well each page is built (checked every night), and what came after each change: visitors and website enquiries.',
    steps: [
      'The tiles at the top: the **Site score** (out of 100, the average of every page’s), the **Things to fix** across the pages, **Changes made, last 30 days**, and **Website enquiries, last 30 days** and **Visitors, last 30 days**, each against the 30 days before.',
      '**Week by week** sets three charts side by side over the same weeks: changes made, visitors and website enquiries — so a week of work can be read against the weeks after it.',
      '**What changed, and when** is the website’s history, newest first, a day at a time: the changes made (the website’s pull requests, and notes), what the nightly check saw change on the pages, and the audits. **Changes made**, **Found each night** and **Audits** narrow it; search finds any word in it.',
      'A day when something was changed shows visitors and enquiries a week, for the 4 weeks before against the weeks after (up to 4), once a week has passed.',
      '**Log a change** — what you changed on the website, when, the page, and why or what you expect. It goes into the history with your name; you (or a manager) can **Edit** it.',
      '**Things to fix** lists what the check found and on how many pages; **Pages** lists every page, worst score first, with what it is missing. Click a page to open it on the website.',
      'Managers: **Check the website now** runs the nightly check straight away (after changing the website, for example).',
    ],
    rules: [
      'The check runs early each morning with the website files check (Assets → From the website). Each page loses points for what a search engine or a phone would miss: no title or description, one that is cut off in search, no main heading, images with no description, no sharing image, not set up for phones, and so on.',
      'The history up to 29 Sep 2026 comes from the website’s repository: its merged pull requests and audit reports. From then on, each night’s check and the notes people add keep it going.',
      'Before and after is a guide, not proof: other changes, the season and ads move the numbers too. Visitors need Google Analytics connected (Marketing → Website analytics).',
      'Nothing here changes the website.',
    ],
  },
  {
    id: 'expenses', path: '/expenses', section: 'Spend',
    title: 'Expenses & Budgets',
    summary: 'The spend log: what the company spent, on what, with the receipt. Log it and it is on the books — nothing waits for an approval.',
    steps: [
      '**Log spend** — the date, vendor, category, amount and what it was for. Add the receipt photo or PDF on the same form.',
      'Figures not in yet? **Save as draft** keeps it as a placeholder; finish it later and **Log it**.',
      'Wrong figure? Open the entry and **Edit** it — a manager can edit anyone’s, you can edit your own.',
      '**Import** logs spend from an Excel (.xlsx) or CSV file: a date, vendor, category, amount and what it was for on each row. Check which column is which, which way dates like 03/04/2026 go, and **Match the values**: each different category (and site) in the file and what it becomes; a value that is exactly a category’s name, or a plain word for one (“shipping”), is filled in, and anything else waits for you to choose. Every value, filled in or not, is listed there to check. Every row is listed as it will be saved, with the reason for any that cannot go in, before anything is saved. Spend already logged (same date, vendor, category, amount, site and what it was for) is skipped, so the same file can go in twice.',
      'Managers: mark spend paid when the money goes out, set the budgets with **Set budgets** (or from a file: **Import from Excel or CSV** in that window, one row per category with its amount a month), and export the month for the bookkeeper under **Export**.',
    ],
    rules: [
      'Spend at or over the review figure (Settings → Notifications) emails whoever asked to hear about it. It is a heads-up, not a gate. An import sends one email for all its lines over the figure.',
      'A budget is one fixed amount per category for the site, the same every month until a manager changes it with **Set budgets**; every change is kept (**Changes** in that window). A category left empty has no budget.',
      'The budget meters show the month’s spend against each category’s budget. Over budget shows in red; nothing is blocked.',
      'Logged more than 10 business days after the date is marked late, so the bookkeeper knows. Imported spend follows the same rule.',
    ],
  },
  {
    id: 'minerals', path: '/minerals', section: 'Settings',
    title: 'Products & prices',
    summary: 'The product catalog: each grade and pack size, its price, and the stock level that counts as low.',
    steps: [
      'Managers: **Add product** — the name, code, unit (t for tons — metric or short, as set on Settings → Brand — or bags), price per unit and the low-stock level.',
      'When stock falls below that level, the product shows on the dashboard’s low-stock list.',
    ],
    rules: [
      'A product already used by a sample, quote or invoice cannot be deleted.',
    ],
  },
  {
    id: 'brand', path: '/brand', section: 'Settings',
    title: 'Brand',
    summary: 'What every generated document looks like: colors, type, logo, company details and legal footers.',
    steps: [
      'Everyone can look. Executives: **Edit brand**.',
      'Executives: fill in **How to pay** — bank, routing and account numbers, cheque payee and remit-to address — before the first invoice: invoices print it, and none can be issued until the bank details are in. The default payment terms go on new quotes; the tax note and invoice footer are optional and print on invoices when set.',
      '**We sell by the** metric ton or the short ton. It sets how pounds turn into tons on Samples and in the QuickBooks export, and what documents print under the lines (“t = metric ton (2,204.6 lb)” or “short ton = 2,000 lb”).',
      'Each save creates a new version. Documents already issued keep the version they were made with, so an old invoice still prints the way it was sent.',
    ],
    rules: [],
  },
  {
    id: 'notify', path: '/notify', section: 'Settings',
    title: 'Notifications',
    summary: 'Who hears about what. Nothing in the system waits for an approval: when something happens that someone asked to hear about, they get an email.',
    steps: [
      'Managers: **Add a person** — their name and email, then tick what they want to hear about: new leads, sample requests, quotes sent or accepted, spend over the review figure, ad spend past budget, invoices past due, domains about to lapse, and **Something failed** (server errors or a nightly job, at most once an hour; ticked for everyone who hears about anything, unless unticked).',
      'Set the **spend review figure** — spend logged at or over it emails whoever ticked it. It is a heads-up, not a gate.',
      '**Finance copy of customer emails** — an address that is blind-copied on every document a manager emails to a customer. Leave it empty for none.',
      'Managers, once: connect mail. At resend.com → API Keys (the account the website’s form already uses), create a key with Sending access, paste it into **Mail service** and **Save key**. It is kept on the server and never shown again; **Remove key** takes it out.',
      '**Send a test** to check mail arrives. **Check for overdue things now** runs the morning check straight away.',
      '**Team chat**: paste a Slack, Google Chat, Microsoft Teams or Discord channel’s incoming-webhook address and **Connect**; tick what the channel hears (a new lead, a sample request, a quote won or lost, team board posts) and **Save**. **Send a test** checks it.',
      '**The website form**: aragocorminerals.com sends its form submissions here as leads by itself — Vercel signs each request, from the live site only, so there is no key to copy. The key on the card is for other form tools (Wix, Zapier and the like), sent as the `X-Inbound-Key` header, never in the web address; **New key** replaces it, and those tools have to be given the new one. If INTERNAL_LEADS_KEY is still set on Vercel from before, delete it there and press **New key** — any preview deployment could read the old one. The card says whether the website still uses the key.',
      'The list at the bottom is every notification the system raised, with who it went to and whether it was sent.',
    ],
    rules: [
      'Until a mail service is connected, notifications are logged here rather than sent — the flow can be watched first.',
      'Mail is sent as the **sent as** address (AragoCor System at aragocorminerals.com unless changed). It has to be at a domain verified in Resend, or the mail fails and the log says why.',
      'The overdue checks — a sample request waiting over a day, a quote with no answer for a week, an invoice past due, a domain about to lapse — run by themselves every morning, and each thing is raised once.',
    ],
  },
  {
    id: 'setup', path: '/setup', section: 'Settings',
    title: 'Launch checklist',
    summary: 'Everything the system needs connected — email, the website, Google Analytics, Google Ads, backups, the team — each step ticking itself as it is done.',
    steps: [
      'Work down the list. Each step says what it found, and **How** says what to do; the button beside it opens the page where it is done.',
      'Most steps tick themselves: the first email that goes out, the first lead from the website, the first Google Analytics pull, the Google Ads script’s first run.',
      'Starter passwords are the one step the system cannot see: once everyone has their own, an admin presses **Confirm**.',
    ],
    rules: [
      'A step can turn amber after it was done — the last email failed, the Google Ads or Google Analytics script stopped, a conversion action was renamed. The page says what changed; managers see it in **Needs you** too.',
      'Two steps watch the system itself: **No server errors in the last 24 hours** and **Every nightly job ran** (the digest, the sweeps, the backups and the rest). A server error, a job that failed or one that did not run at its time also emails whoever ticked “Something failed” on Settings → Notifications, at most once an hour. The hourly jobs stopping altogether shows only here: nothing is left running to send the email.',
      'The Google Ads script also sets the account up and checks it for the launch checklist: it makes any of the four conversion actions that are missing, by their exact names, and turns auto-tagging on — never changing what is already there.',
    ],
  },
  {
    id: 'users', path: '/users', section: 'Settings', minRole: 'admin',
    title: 'Users & Access',
    summary: 'Accounts, roles, passwords and backups. Admins only.',
    steps: [
      '**New user** — choose the role. Staff log and record; managers also edit anyone’s entries, sign off documents and set budgets; admins add users and edit the brand.',
      '**Reset password** when someone is locked out (a new password is 12 characters or more, not a common one, not their username). Everyone changes their own with the key icon at the bottom of the sidebar. Eight wrong tries in a quarter of an hour, or twenty on one account in an hour, lock sign-in for a while.',
      '**Nightly backups**: a copy of everything is made every night by itself, in two parts an hour apart, kept 30 days and the first whole night of each month for a year. A night still missing a part once all were due (12:15 UTC) is marked **partial**: it could not be restored, so the page judges by the latest whole one. Tonight’s shows **in progress** while its parts are being made. The off-site copy (set up once by James, outside Cloudflare) takes the database, receipts and COAs included, and every document file every day; until it runs, once a month **Download** the latest and put it in the company Google Drive.',
      '**Download backup** makes a copy right now — before a big change, say.',
    ],
    rules: [
      '**Deleted records** lists every deleted sample, order, shipment, invoice, quote and document (an admin’s, and a manager’s draft order or scheduled shipment) with when, who and why. **Show copy** opens the full copy kept in the database and the backups, so it can be put back by hand.',
      'Since 30 Sep 2026 a backup never holds the keys for outside services (mail, Google, the website form) or anyone’s real password (the nightly copies from before then still do, until they age out): after a restore the keys are set again on their pages, one admin is let back in by hand (the restore guide says how), and that admin resets everyone else’s password here.',
      'If the latest whole nightly backup is more than two days old, or a night is missing a part, the page says so. Download one by hand and tell whoever looks after the system.',
    ],
  },
];

export const SECTIONS = ['Getting around', 'Sales & marketing', 'Spend', 'Settings'];

// A trailing slash is the same page: the Express server redirects /brand to
// /brand/, because public/brand/ also holds the logo files.
export const guideFor = (pathname) => {
  const path = pathname.replace(/\/+$/, '') || '/';
  return GUIDES.find((g) => g.path === path) || null;
};

// Mistakes are normal while people learn. What can be undone, and how.
export const FIXES = [
  ['A wrong expense', 'Open it and **Edit** the figure. A manager can delete an entry outright; you can delete your own drafts.'],
  ['A wrong payment', 'A manager deletes it — it has its own Delete on the invoice.'],
  ['A wrong invoice', 'A manager voids it (**Void** on the invoice, before any payment is recorded). It keeps its number, which is never reused, and its PDF is voided with it; raise a new one.'],
  ['Something deleted by mistake', 'Users & Access → **Deleted records** lists everything an admin deleted, each with a full copy: it can be put back by hand. Its number is never given to anything else.'],
  ['A wrong document', 'A manager voids it, with a reason. It keeps its number and stays in the list. An invoice’s PDF is the exception: void the invoice itself on Invoices.'],
  ['A wrong budget figure', 'A manager types the right amount in **Set budgets**. The old one stays in the list of changes.'],
  ['An import that went wrong', 'Each imported row is an ordinary entry or company: edit it like any other, or a manager deletes it. Fix the file and import it again: spend and companies already in are left as they are. A budget takes the amount in the file; the one before stays under **Changes** in Set budgets.'],
  ['A wrong website or ad figure', 'Anyone can **Edit** that month and type the right number. A manager can delete a month entered by mistake.'],
];

export const GLOSSARY = [
  ['Avg. CPC', 'Average cost per click: what the ads cost, divided by the clicks they got.'],
  ['Capital purchase', 'Buying equipment outright, not renting or leasing it.'],
  ['Clicks', 'How many times people clicked an ad through to our website.'],
  ['COA', 'Certificate of Analysis: the lab report for a production lot. A sample cannot ship without one.'],
  ['Confirmed · Estimate · Needs a number', 'How solid a planning figure is: backed by a document; our best number; no number yet (it warns, but never blocks).'],
  ['Conversion', 'Something Google Ads counts as a result of an ad — for us, an enquiry from someone who clicked one. It can have decimals, because Google shares the credit between ads.'],
  ['Cost per conversion', 'What each conversion cost: the month’s ad spend divided by its conversions.'],
  ['CTR', 'Click-through rate: the share of the people shown an ad who clicked it.'],
  ['Draft', 'Saved but not yet logged (spend) or not yet issued (a document).'],
  ['Engagement rate', 'The share of website visits in which someone actually engaged: stayed at least 10 seconds, viewed a second page, or did a key event.'],
  ['Impressions', 'How many times an ad was shown (“Impr.” in Google Ads).'],
  ['Issued', 'Official: numbered, approved and filed. An issued document is voided, never edited; only an admin can delete one, and a copy is kept.'],
  ['Key event', 'Something on the website Google Analytics counts as a result, such as sending the contact form. Google used to call these conversions.'],
  ['Going cold', 'An open lead with no call, email or note for two weeks and no next step planned. Its owner is reminded.'],
  ['Lead score', 'How close a lead is to buying, out of 100, from what is on its record — hot from 60, warm from 35. Each company shows the points behind it.'],
  ['Lot number', 'Which production batch a sample came from. It goes on the COA.'],
  ['Negative keyword', 'A word or phrase added in Google Ads so the ads are not shown to people who search it — for searches that click but never buy.'],
  ['Offline conversion', 'Business that happens after the click, away from the website — a sample shipped, a quote accepted, a customer who paid — reported back to Google Ads by the click it came from.'],
  ['OMRI listing', 'The certificate that a product may be used in organic growing.'],
  ['Stage', 'Lead, sampling, spec approved, customer — or not a fit. It moves by itself as samples and quotes progress.'],
  ['Lead', 'A company that has shown real interest — filled in the website form, asked for a sample, or talked to us — with where it came from, who owns it and what happens next.'],
  ['Search term', 'What someone actually typed into Google before clicking an ad. It is not the same as the keyword the ad was set to show for.'],
  ['Segment', 'The market a sample is for: aquaculture, ag & poultry, oilfield, water treatment, filler, cement, or other.'],
  ['Session', 'One visit to the website. One person can make several.'],
  ['Site code', 'A site’s short code, such as CA-STK-01 (state, place, number). Every expense and budget carries one.'],
  ['TDS', 'Technical Data Sheet: a product’s published specifications, with the test methods behind them.'],
  ['Users', 'The number of different people who visited the website (“Active users” in Google Analytics).'],
  ['Views', 'Pages viewed on the website, counting every repeat.'],
  ['Void', 'Withdrawn. A voided document keeps its number and stays in the list, struck through.'],
  ['Win rate', 'Of the quotes that got an answer — accepted, declined or expired — the share accepted.'],
];
