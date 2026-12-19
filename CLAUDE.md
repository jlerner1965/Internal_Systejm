# Inside the Towns HQ
- Work only within this repository and the `hq/` implementation. The retired AragoCor production code and data are not part of this resource.
- Only build functions that directly improve Inside the Towns' public site or its sponsorship operations. No content library, duplicate CMS, publish buttons, or gratuitous automation.
- The website repository, analytics, and public site are read-only from HQ. Never modify another repo or publish content from HQ.
- Never expose secrets or reuse former infrastructure, records, database IDs, tokens or domain. Never delete business records; archive instead. Keep actual sponsor files in approved private storage.
- Production must be behind separate Cloudflare Access with explicit allowed identities, a fresh HQ D1 database and a distinct private address. Do not deploy to the retired Worker. Do not change account settings without authorization.
- No direct pushes to main. Verify branch tests before PR approval. Use `node --test hq/server.test.mjs`; use the optional browser smoke test when Chromium is available. See `hq/README.md` for manual launch gates.
