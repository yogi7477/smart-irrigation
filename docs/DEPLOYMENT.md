# Free public deployment: Render + Neon

This guide puts the Smart Irrigation website on a free public link. The link keeps all pages, farmer and admin accounts, farm lands, alerts, reports, CSV exports, and the simulation. Data is stored in Neon Postgres, so accounts and farm lands stay after the free Render service sleeps or restarts.

The local app is unchanged. Without `DATABASE_URL`, the backend still uses `backend/data/irrigation.db`. Local progress and data are not deleted.

## What is free

- **Render free web service:** $0. It sleeps after 15 minutes with no visitors. The first open may take about 1 minute to wake. The link does not change.
- **Neon free Postgres:** $0, no card, no 30-day limit. 1 GB storage per project and 100 compute hours per month. It wakes on demand.
- **GitHub free account:** needed because Render deploys from a Git repository.

Real ESP32 USB and Bluetooth control will **not** work on Render. The cloud backend cannot open a USB or Bluetooth port on your PC. Use the local app for real hardware. The cloud site supports simulation, accounts, farm lands, alerts, reports, exports, and all pages.

## Files added for deployment

- `Dockerfile` builds the React frontend and runs the FastAPI backend with PostgreSQL support in one service.
- `.dockerignore` keeps local secrets, databases, build output, backups, and large tools out of the Docker build.
- `render.yaml` defines the free Render Docker web service and asks for the Neon URL and admin password.
- `backend/requirements.txt` includes `psycopg[binary]` for PostgreSQL.
- `backend/app/config.py` accepts `postgres://` and `postgresql://` URLs and uses the psycopg 3 driver.
- `backend/app/database/session.py` disables prepared statements for Neon poolers and reconnects cleanly after idle wake-up.

## Step 1 — Create the GitHub repository and push the project

1. Sign up or sign in at <https://github.com>.
2. Click **+** → **New repository**.
3. Name it `smart-irrigation`. Choose **Private**. Do not add a README, `.gitignore`, or license. Click **Create repository**.
4. Open a terminal in `D:\DTI\smart-irrigation` and run these commands. Replace `YOUR_USERNAME` with your GitHub username:

```bash
cd /d/DTI/smart-irrigation
git init
git branch -M main
git add .
git commit -m "Prepare Render and Neon deployment"
git remote add origin https://github.com/YOUR_USERNAME/smart-irrigation.git
git push -u origin main
```

Git will ask you to sign in to GitHub the first time. `.env`, `backend/data`, `backups`, `frontend/dist`, `node_modules`, and `.venv` are ignored. They do not go to GitHub.

Alternative: use **GitHub Desktop** → **File** → **Add local repository** → choose `D:\DTI\smart-irrigation` → create the first commit on `main` → **Publish repository**.

## Step 2 — Create the free Neon database

1. Go to <https://console.neon.tech> and sign up with Google, GitHub, or email. Choose the **Free** plan. No card is needed.
2. Click **New Project**.
3. Name it `smart-irrigation`. Pick the region closest to your Render service (for example Singapore if Render is in Singapore, or a US region if Render is in Oregon). Keep the default PostgreSQL version.
4. Click **Create project**.
5. On the project dashboard, click **Connect**.
6. Keep **Connection pooling** on (the host name contains `-pooler`), and copy the full connection string. It starts with `postgresql://` and includes `sslmode=require` and `channel_binding=require`.
7. Keep this string private. You will paste it into Render as `DATABASE_URL`.

You do not need to create tables. The app creates all tables on the first start.

## Step 3 — Deploy on Render

1. Go to <https://dashboard.render.com/register> and sign up with GitHub. No card is needed for the free plan.
2. In the Render dashboard, click **New +** → **Blueprint**.
3. Connect your GitHub account when Render asks. Select the `smart-irrigation` repository.
4. Render reads `render.yaml`. It creates one free Docker web service named `dti-smart-irrigation`.
5. When Render asks for environment variables, enter:
   - `DATABASE_URL`: paste the full Neon connection string from Step 2.
   - `ADMIN_PASSWORD`: choose a strong password of at least 8 characters. Use it for the admin login. Do not use `admin12345`.
   - `ADMIN_USERNAME` is already set to `admin`. You can change it in `render.yaml` before pushing if you want another name.
6. Click **Apply** or **Deploy Blueprint**. The first deploy builds the frontend and installs the backend, so it can take several minutes.
7. Wait until the service shows **Live**. Open the service URL shown at the top, similar to:

```text
https://dti-smart-irrigation.onrender.com
```

If Render says the service name is already taken, change `name:` in `render.yaml` to something unique (for example `dti-smart-irrigation-yourname`) and push again. The URL uses that name.

### If the Blueprint does not work

Create the service by hand:

1. Click **New +** → **Web Service** → connect the repository.
2. Set **Runtime** to **Docker**, **Plan** to **Free**, **Health Check Path** to `/api/health`.
3. Add the same environment variables: `DATABASE_URL`, `ADMIN_USERNAME=admin`, `ADMIN_PASSWORD`, `SESSION_TTL_HOURS=168`.
4. Click **Create Web Service**.

## Step 4 — Check the public site

1. Open the Render URL. The login page should show the farmer card on top and the restricted admin card below.
2. Click **Create account** on the farmer card. Make a farmer account and sign in.
3. Open **My Lands**, add a farm land, and refresh the page. The land should still be there.
4. Sign out, then open **Admin access** and sign in with `admin` and the `ADMIN_PASSWORD` you entered in Render.
5. Open **Device Connectivity** and click **Start simulated ESP32**. The dashboard should show telemetry and the simulation banner.
6. Open **Farm Lands** as admin. The farmer's land should be visible with the owner name.
7. Wait at least 15 minutes with no visitors, then open the link again. The first load may take about 1 minute. After wake-up, sign in again and check that the farmer account and land still exist.

If a page shows a server error, open the Render service → **Logs** and check the last lines. The most common causes are a wrong `DATABASE_URL` or a missing Neon password.

## Notes and limits

- The free Render service sleeps after 15 minutes without traffic. The database data remains in Neon. The link stays the same.
- Simulation state (such as the simulated pump and live session) is kept in memory and resets when Render restarts or sleeps. Accounts, farm lands, configuration, schedules, notifications, readings, and sessions are stored in Neon.
- Cloud access is public on the HTTPS link, so keep the admin password strong. Farmer accounts can be created by anyone who has the link; do not share the link publicly unless you want that.
- USB Serial and Bluetooth hardware pages are visible, but they cannot connect to a physical ESP32 from Render. Use the local app at `http://127.0.0.1:8000/` for hardware.
- Local data in `backend/data/irrigation.db` is not copied automatically to Neon. The local app keeps using it.
