# Hosting the AragoCor Internal System

The system is a Node.js server with its database in a single SQLite file, so it
needs a host with a **persistent disk**. Serverless platforms (Vercel, Netlify,
AWS Lambda) wipe local files on every restart and would lose your data — do not
deploy there without first migrating the database layer.

## Where to host — comparison

| Option | Cost | Effort | Best when |
|---|---|---|---|
| **Render** (recommended) | ~$7/mo | ~10 min, no server admin | You want a URL for the whole team with HTTPS, auto-deploy on every git push, and zero maintenance |
| **Railway** | ~$5/mo usage-based | ~10 min | Same idea as Render; slightly more hands-on volume setup |
| **VPS with Docker** (DigitalOcean, Lightsail, Hetzner) | ~$6–12/mo | ~30–45 min, some Linux comfort | You want full control and your own server |
| **Office PC with Docker** | $0 | ~15 min | Only people on the office network need access |

All four run the identical code; you can start on Render and move later — the
database is one file you can download (backup) and restore anywhere.

---

## Option A — Render (recommended)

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
