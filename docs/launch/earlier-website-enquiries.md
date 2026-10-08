# The website's earlier enquiries, onto Leads & customers

The website has saved every enquiry in its own database (Supabase, table `leads`) since 8 Aug 2026. It began passing each one to this system only on 28–29 Sep 2026. Enquiries from the seven weeks before are in Supabase and nowhere here. So are the old site's document requests (August 2026: people who gave their details to download a data sheet or white paper), which never reached this system at all.

One read-only query turns both into a file that **Leads & customers → Import from Excel or CSV** takes as it is. Nothing on either side is changed until the import's preview has been checked and **Import** pressed. It takes about ten minutes. The session that wrote this could not do it itself: reading Supabase needs its service key, and a session never handles a key.

## What you get

- One row per company, named and matched as this system names a website enquiry:
  - one email address is one company, the one its first enquiry named;
  - otherwise the company given, its email's domain, or (for a Gmail-type address with no real company) the person;
  - a second person of the same name from another address becomes "Name (their email)".
- **Contact person**, **Email** and **Phone** are the company's first contact's own. Anyone else from the company who wrote is in the notes, because the import keeps one contact person.
- **Where they came from** reads Website and **Stage** reads Lead, which the import matches to Website and Prospect by itself.
- **What they asked for** has each enquiry and document request, dated, in the words the website now sends: the request type and grade, then application, volume, tonnage and the rest, then the message.
- **Notes** say how many enquiries and document requests there were and when, the first contact's job title, the others who wrote, and the pages and ad campaigns they came from.
- The import itself sends no emails and starts no "enquiry not answered" reminders.
  - A company left without an owner stays quiet.
  - Once you give one an owner, it is like any other lead. After two weeks with nothing logged and no next step, it shows as going cold in that owner's Inbox and morning email. Give each a next step, or close it.

## Steps

1. **Run the query.** In Supabase, open the website's project ([`gvzaeqzpxukrrmgurclq`](https://supabase.com/dashboard/project/gvzaeqzpxukrrmgurclq), the one the website's code is linked to; also on Assets → Links). Go to **SQL Editor → New query** and paste [`sql/website-enquiries-export.sql`](sql/website-enquiries-export.sql).
   - If the editor offers a row limit beside **Run**, set it to **No limit**, so the file is not cut short at 100 rows.
   - Press **Run**, then **Export → Download CSV**.
2. **Import it.** On Leads & customers, press **Import from Excel or CSV** and choose the file.
   - Every column should be matched to its field by name.
   - Under Match the values, Website should read Website and Lead should read Prospect.
   - **Owner** is blank. Fill it in in the file first if you want one (see going cold, above).
   - Look through the rows and press **Import**.
3. **Look at what was skipped.** The import matches on the name, so a company already on the list is skipped and left as it is. Almost always it is the same company, already here from the website since 28–29 Sep or typed in by hand. Rarely it is a different one with the same name (two people called the same, say, the second not yet here). Either way its row is not imported, and its earlier enquiries are not added: the preview shows which rows, and the file has the details if one matters.
   - A company already here under another name arrives twice. Delete its row from the file before importing.
4. **Tick it off** under "Needs James" in `STATUS.md`.

## The cut-off

The query takes enquiries made before **1 Oct 2026** (`forwarding_began`, near the top). The website started passing enquiries on here during 28–29 Sep. A cut-off a little after that costs nothing: companies already here are skipped. A cut-off before it would lose the enquiries in between. So change it only if Leads & customers shows website enquiries arriving later than that.

## Tested

The query was tested on 8 Oct 2026 in Postgres 16, against the website's own table definitions (`supabase/full-schema.sql` in aragocor-site), with `document_requests` both present and removed. The test rows covered:

- a company with two enquiries;
- one address under two spellings;
- two people of the same name on different free-mail addresses;
- a first contact with no phone beside a second with one;
- a company given as "N/A" or as "gmail.com";
- a message of 1,500 emoji;
- "&", "<" and ">" in a company name, a document title and a message;
- enquiries on either side of the cut-off.

The files it produced were then read by this system's own import code: every column and value was matched, and no row was refused.
