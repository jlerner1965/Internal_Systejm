# Hosting the AragoCor Internal System

The system is a Node.js server with its database in a single SQLite file, so it
needs a host with a **persistent disk**. Serverless platforms (Vercel, Netlify,
AWS Lambda) wipe local files on every restart and would lose your data — do not
deploy there without first migrating the database layer. The same applies to
**free tiers of Render/Railway/Fly**: their free instances have no persistent
disk, so the database would be erased on every restart. Do not use them.

## Where to host — comparison

| Option | Cost | Effort | Best when |
|---|---|---|---|
| **Oracle Cloud Always Free VM** | **$0 forever** | ~30 min once | You want free with 24/7 access for the whole team (card required at signup for identity, not charged) |
| **Google Cloud free e2-micro VM** | **$0 forever** | ~30 min once | Same as Oracle; alternative if Oracle signup gives trouble |
| **Office PC with Docker** | $0 | ~15 min | A PC at the site stays on; simplest free option |
| **Render** | ~$7/mo | ~10 min | You want zero server admin: managed HTTPS URL, auto-deploy on git push |
| **Railway** | ~$5/mo usage-based | ~10 min | Same idea as Render |
| **VPS** (DigitalOcean, Lightsail, Hetzner) | ~$6–12/mo | ~30 min | Paid server with more headroom |

All options run the identical code; you can start free and move later — the
database is one file you can download (backup) and restore anywhere.

---

## Free Option 1 — Oracle Cloud Always Free server (recommended free)

Oracle's Always Free tier includes small VMs that are free permanently (not a
trial). Signup requires a credit card for identity verification — it is not
charged on Always Free resources.

1. **Get a free domain name** (2 min): go to **duckdns.org**, sign in with
   Google or GitHub, and create a subdomain, e.g. `aragocor.duckdns.org`.
   Leave the tab open — you'll paste the server IP into it in step 3.
2. **Create the free server** (~15 min):
   - Sign up at **oracle.com/cloud/free** (choose a home region near you,
     e.g. US West — San Jose).
   - Console → **Compute → Instances → Create instance**.
   - Image: **Ubuntu 24.04**. Shape: **Ampere A1.Flex** (up to 4 cores /
     24 GB is free — pick 2 cores / 8 GB; if "out of capacity", use
     **VM.Standard.E2.1.Micro** instead).
   - Under Networking, keep the defaults ("Create new VCN", assign a public
     IPv4 address). Download/generate the SSH key it offers. Create.
   - Open the web ports: on the instance page click the **subnet** → its
     **security list** → **Add Ingress Rules**: Source `0.0.0.0/0`, protocol
     TCP, destination ports `80,443`.
3. **Point your DuckDNS name at the server**: copy the instance's public IP
   into the "current ip" box on duckdns.org.
4. **Install the system** — SSH in (`ssh -i <key> ubuntu@<public-ip>`, or use
   the browser-based Cloud Shell console connection) and run:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/jlerner1965/Internal_Systejm/claude/aragocor-minerals-system-38y24z/deploy/setup-server.sh -o setup-server.sh
   sudo DOMAIN=aragocor.duckdns.org bash setup-server.sh
   ```

   The script installs Docker, adds swap on small VMs, opens the firewall,
   downloads the code and starts the system behind automatic HTTPS
   (Let's Encrypt via Caddy). First build takes a few minutes.
5. Open `https://aragocor.duckdns.org`, sign in, and **change every password
   immediately**.

**Updating later:** SSH in and run the same `sudo DOMAIN=... bash
setup-server.sh` again — it pulls the latest code and rebuilds.

Google Cloud works the same way: create the always-free **e2-micro** VM
(regions us-west1 / us-central1 / us-east1, standard persistent disk ≤ 30 GB),
allow HTTP/HTTPS traffic in its firewall settings, then run the same script.

## Free Option 2 — a PC at the office

If a PC at the site stays on, install **Docker Desktop**, then in a terminal:

```bash
git clone https://github.com/jlerner1965/Internal_Systejm.git
cd Internal_Systejm
docker compose up -d --build
```

Everyone on the office network can use `http://<that-PC's-IP>:4000`. For
access from outside the office, prefer Free Option 1 — exposing a home/office
PC to the internet safely requires extra setup (a Cloudflare Tunnel with your
own domain, or router port-forwarding plus the HTTPS compose file).

**Free-hosting honesty note:** free servers come with you being the backup
plan. Use **Users & Access → Download backup** weekly and keep the file
somewhere safe (the expense policy's 7-year retention depends on it). If the
team would rather never think about servers, Render at ~$7/month below is the
managed version of exactly this setup.

---

## Option A — Render (easiest managed option, ~$7/mo)

The repository already contains `render.yaml`, so setup is a "Blueprint"
deploy:

1. Go to **render.com** and sign up (choose **Sign in with GitHub** and allow
   access to the `Internal_Systejm` repository).
2. Click **New +** → **Blueprint**.
3. Select the `Internal_Systejm` repository (and the default branch).
4. Render reads `render.yaml` and shows one service, `aragocor-internal-system`,
   on the **Starter** plan (~$7/month — needed for the persistent disk).
   Click **Apply**.
5. Wait for the first build (~3–5 minutes). Your system is live at
   `https://aragocor-internal-system.onrender.com` (exact URL shown on the
   service page).
6. Sign in with the demo accounts and **change every password immediately**
   (key icon at the bottom of the sidebar; admins can reset others under
   Users & Access).

From then on, every push to the default branch redeploys automatically.
The database lives on the attached disk and survives deploys and restarts.

**Custom domain (optional):** service → Settings → Custom Domains → add
`system.yourdomain.com`, then create the CNAME record it shows you at your DNS
provider. HTTPS is automatic.

---

## Option B — Railway

1. railway.app → **New Project** → **Deploy from GitHub repo** → select the
   repository (it auto-detects the `Dockerfile`).
2. In the service: **Variables** → add
   `COOKIE_SECURE=1`, `TRUST_PROXY=1`, `SEED_DEMO=1`, and a long random
   `JWT_SECRET`.
3. **Volumes** → attach a volume mounted at `/data`.
4. **Settings → Networking** → Generate Domain.

---

## Option C — Docker on a VPS or office PC

With Docker installed:

```bash
git clone https://github.com/jlerner1965/Internal_Systejm.git
cd Internal_Systejm
docker compose up -d --build
```

The system is now on port 4000 of that machine (`http://SERVER-IP:4000`).
Data persists in the `aragocor-data` Docker volume.

For internet-facing HTTPS on a VPS, put Caddy in front (automatic
certificates):

```bash
# after pointing system.yourdomain.com at the server's IP
docker run -d --network host caddy caddy reverse-proxy \
  --from system.yourdomain.com --to localhost:4000
```

then set `COOKIE_SECURE=1` and `TRUST_PROXY=1` in `docker-compose.yml` and
`docker compose up -d` again.

---

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4000` | HTTP port |
| `DB_PATH` | `server/data/aragocor.db` (`/data/aragocor.db` in Docker) | SQLite file location — point at the persistent disk |
| `DATA_DIR` | directory of `DB_PATH` | Where the JWT secret file and backup temp files live |
| `JWT_SECRET` | auto-generated, stored in `DATA_DIR` | Session signing key; set explicitly on hosted platforms |
| `COOKIE_SECURE` | `0` | Set `1` when serving over HTTPS |
| `TRUST_PROXY` | `0` | Set `1` behind a reverse proxy / hosted platform so rate limiting sees real IPs |
| `SEED_DEMO` | `1` | `0` = clean start: empty system + one `admin` account |
| `ADMIN_PASSWORD` | generated & printed in logs | Admin password for the clean start (min 8 chars) |

## Backups

- Any admin can click **Users & Access → Download backup** (or fetch
  `/api/backup`) to download a consistent snapshot of the database — safe to do
  while the system is in use. Do this **weekly**, and before any change you're
  unsure about; the expense policy (§9) expects records retained for 7 years.
- **Restore:** stop the app, replace the database file (`DB_PATH`) with the
  backup file, start the app. On Render use the service Shell, or contact the
  disk snapshot feature; on Docker: `docker compose stop`, copy the file into
  the volume, `docker compose start`.

## Go-live checklist

0. **Make the GitHub repository private** (repo → Settings → General → Danger
   Zone → Change visibility): it contains the business plan and operating
   figures. If a free server clones the repo after that, use a fine-grained
   read-only personal access token in `REPO_URL` (see `deploy/setup-server.sh`).
1. Deploy with `SEED_DEMO=1` first and let the team practice on the demo data.
2. When ready for real records: set `SEED_DEMO=0` (and optionally
   `ADMIN_PASSWORD`), delete the database file on the disk, and redeploy —
   you get an empty system with a single admin account.
3. Admin creates the real users (Users & Access) — roles follow the expense
   policy matrix.
4. Set the current month's budgets (Expenses & Budgets → Set budgets).
5. Enter opening stock as `Receive (in)` movements (reference: "Opening
   balance"), add customers/vendors/equipment as needed.
6. Download a first backup and store it somewhere safe.
