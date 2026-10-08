# The website's earlier enquiries, onto Leads & customers

The website has saved every enquiry in its own database (Supabase, table `leads`) since 8 Aug 2026. It began passing each one to this system only on 28–29 Sep 2026. Enquiries from the seven weeks before are in Supabase and nowhere here. So are the old site's document requests (August 2026: people who gave their details to download a data sheet or white paper), which never reached this system at all.

Two read-only queries turn them into a file that **Leads & customers → Import from Excel or CSV** takes as it is. Nothing on either side is changed until the import's preview has been checked and **Import** pressed. It takes about ten minutes. The session that wrote this could not do it itself: reading Supabase needs its service key, and a session never handles a key.

## What you get

- One row per company, named as the website's form names it here: the company given; for a Gmail-type address with no real company, the person.
- **Where they came from** reads Website and **Stage** reads Lead, which the import matches to Website and Prospect by itself.
- **What they asked for** has each enquiry, dated, in the words the website now sends: the request type and grade, then application, volume, tonnage and the rest, then the message.
- **Notes** say how many enquiries there were and when, anyone else from the same company who wrote (the import keeps only one contact person), and the pages and ad campaigns they came from.
- The import sends no emails and starts no "enquiry not answered" reminders: these are old, and following them up is a person's call.

## Steps

1. **Check where the website's enquiries begin here.** On Leads & customers, choose **Where they came from: Website** and look at the oldest. If its first enquiry is before 28 Sep 2026, change `2026-09-28` near the top of the first query to that date. Anything from that date on is already here.
2. **Run the first query.** In Supabase, open the website's project ([`gvzaeqzpxukrrmgurclq`](https://supabase.com/dashboard/project/gvzaeqzpxukrrmgurclq), the one the website's code is linked to; also on Assets → Links). Go to **SQL Editor → New query**, paste [`sql/website-enquiries-export.sql`](sql/website-enquiries-export.sql), and press **Run**. Then **Export → Download CSV**.
3. **Import it.** On Leads & customers, press **Import from Excel or CSV** and choose the file. Every column should be matched to its field by name. Under Match the values, Website should read Website and Lead should read Prospect. Fill in an **Owner** in the file first if you want one; it is blank. Look through the rows and press **Import**.
   - A company already on the list is skipped, because the import matches on the name. A company already here under another name would arrive twice: delete its row from the file before importing.
   - Two spellings of one company ("Reef Supply", "Reef Supply LLC") arrive as two companies, as they would from the form. Delete one row from the file, or put the two together afterwards.
4. **Run the second query** the same way, [`sql/document-requests-export.sql`](sql/document-requests-export.sql), and import its file the same way. If Supabase answers `relation "public.document_requests" does not exist`, that table was empty and the website removed it on 13 Sep 2026. There is nothing to bring in.
5. **Tick it off** under "Needs James" in `STATUS.md`.

Both queries were tested on 8 Oct 2026. They ran against the website's own table definitions (`supabase/full-schema.sql` in aragocor-site) in Postgres 16, with test rows covering:

- a company with two enquiries;
- Gmail senders with and without a company;
- a company given as "N/A" or as "gmail.com";
- an enquiry after the cut-off.

The files they produced were then read by this system's own import code, and every column and value was matched with no row refused.
