-- Migration 0013 (James, 8 Oct 2026: "populate the new Google Ads marketing
-- budget and strategy"): the Google Search pilot from the Q4 2026 marketing
-- budget (aragocor-marketing-2026-q4, line google-search-ads), on Marketing →
-- Google Ads as a planned campaign: its $300 monthly cap, its start date, its
-- targets as the goal, and the strategy and spending rules as its notes. The
-- budget is proposed, not approved, so the campaign is planned, not active,
-- and nothing else changes: no enforced budget, no spend. The rest of the
-- budget (assets, samples, tools, the reserve), its targets and milestones
-- were not loaded, as James chose: they stay in the package's workbook,
-- targets.csv and milestones.csv, which James puts on Assets → Files.
--
-- Add-only; safe to run again. A campaign of the same name already here is
-- left as it is.
INSERT INTO ad_campaigns (name, status, goal, landing_page, monthly_budget, start_date, owner, notes) VALUES (
  'Google Search pilot',
  'planned',
  'Qualified quote requests: a grade, volume and delivery point AragoCor can serve. Q4 targets, all channels: 10 qualified quote requests (Oct 2, Nov 4, Dec 4); 20 inquiries of any kind (5, 8, 7). The targets sheet puts Search clicks at 188 in Q4 (38, 75, 75), a middle-case estimate at $4 a click, not a forecast; the Google Ads plan sets no cost per click until Keyword Planner has been read.',
  NULL,
  300,
  '2026-10-15',
  NULL,
  'Q4 2026 marketing budget (aragocor-marketing-2026-q4, line google-search-ads): Proposed; not yet approved. Prepared by James Lerner, 8 Oct 2026. Name the campaign in Google Ads exactly as it is here, so the sync fills this row (or rename this one to match).

Spend: a cap, not a target. $300 a month from Oct 15 (about $9.86 a day): $150 in October, half a month; $750 in Q4. November money is released only if the Nov 2 review agrees, December''s only if the Dec 1 review agrees. Unspent money stays unspent. Google can spend more on a single day: check the billing month and pause at the cap. The overspend alert here, and the Google Ads page''s check of spend against what Expenses has approved, both read the $300, so October''s $150 is watched by hand.

Start on Oct 15 only once the buyer pages and the quote form are ready and a test inquiry has been answered.

Setup: Search only, with Search partners and Display expansion off. One segment first: bulk agricultural calcium and fertilizer-blender intent, in US regions freight can reach. Exact and phrase match; candidate terms: bulk aragonite supplier, oolitic aragonite supplier, agricultural calcium carbonate supplier (check the demand in Keyword Planner). Location: presence only, confirmed delivery areas. Landing page: the bulk supply page or the agriculture page, with its sample and quote routes. Bidding: capped Maximize Clicks or manual CPC, the limit set after Keyword Planner; never a made-up market CPC. Primary conversion: a successful relevant inquiry. Document and button clicks are watched separately, never optimised as if they were leads. Starting negatives, after reading the queries: free, jobs, definition, school, aquarium decor, jewellery, jewelry, Amazon. Ad copy: documented grades and samples; no carbon-negative, potable-certification or performance claims the grade does not support.

Weeks 1-2: read the search terms at least twice a week, trace each inquiry to its company on Leads & customers, and resolve poor-fit clicks promptly. Weeks 3-4: compare application, quantity, destination, samples and quotes; a few leads prove nothing yet. Glass waits for its own ad group and allocation. More money ($500-750 a month) only after repeated buyer fit, reliable tracking and the economics to pay for it; never automatically.

Still to confirm before launch: the claims (sieve basis, water certification scope, treatment capability), the offer and logistics (minimum order, stock or custom, packaging, sample policy, delivery area, freight), the lead chain (a test inquiry is saved and reaches sales), analytics (no inquiry counted twice), and the CPC limit.

Dates: ads start Oct 15; Review 1 Nov 2; Review 2 Dec 1; Q4 results read Jan 4, 2027.'
)
ON CONFLICT (name) DO NOTHING;
