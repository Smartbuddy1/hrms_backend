# Aarya Innovtech HRMS

The React frontend calls the Node.js/Express API over HTTP. The backend stores application data and private document bytes in PostgreSQL on Supabase. The six reference PDFs live in `docs/`. Use a current Node.js 22 or newer release.

## Resume Matching AI service

The FastAPI service lives in `backend/ai-service/` so it is included with the backend repository. It remains a separate Python process; Express calls it through `AI_SERVICE_URL` and `AI_SERVICE_TOKEN`.

From the project root, create its environment and install dependencies:

```powershell
py -3 -m venv backend/ai-service/.venv
backend/ai-service/.venv/Scripts/python.exe -m pip install -r backend/ai-service/requirements.txt
```

Download the model once, then start the service:

```powershell
backend/ai-service/.venv/Scripts/python.exe backend/ai-service/download_models.py
npm.cmd --prefix backend run start:ai
```

On Linux/macOS use `python3 -m venv backend/ai-service/.venv` and `backend/ai-service/.venv/bin/python`. Git ignores `.venv/` and downloaded model files; source and `requirements.txt` are included.

## Configure the Supabase connection

Run this from the project root. If you already have `backend/.env`, keep it and add the new settings from `.env.example`.

```powershell
Set-Location backend
npm.cmd ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
notepad.exe .env
```

Set these values in `backend/.env`.

| Variable | Value |
|---|---|
| `DATABASE_MIGRATION_URL` | Owner connection string from the Supabase **Connect** panel. Use **Direct** when the machine can reach it, or **Session pooler** on port `5432` when it needs IPv4. |
| `DATABASE_URL` | Connection string for the restricted `hrms_app` role. Use the direct connection or the session pooler. For the session pooler, change the username from `postgres.<project-ref>` to `hrms_app.<project-ref>` and use the app role's password. |
| `SUPABASE_PROJECT_REF` | The intended Supabase project reference. The backend checks it against the connection URL. |
| `DATABASE_SSL_CA_FILE` | Absolute path to the PEM certificate downloaded from Supabase Database Settings. The driver verifies the server certificate and hostname with or without this additional CA. |
| `SOURCE_MYSQL_URL` | Read-only source URL of the form `mysql://USER:PASSWORD@HOST:3306/DB_NAME`, if there is an existing MySQL database to inspect or transfer. |
| `AADHAAR_KEY` | Keep the exact existing key for imported profiles. For a confirmed fresh install, generate a new one with `node -p "require('node:crypto').randomBytes(32).toString('hex')"` and store it in the local environment file. |
| `DB_ENGINE` | Keep `mysql` during preparation. Set it to `postgres` after destination verification. |
| `SUPABASE_PUBLISHABLE_KEY` | Optional publishable key for testing anonymous REST access with `verify:db`. |

Use URL-encoded credentials when they contain reserved URL characters. Keep both PostgreSQL URLs, the MySQL URL and the Aadhaar key in the backend environment. Supabase recommends a direct connection for long-lived applications and migrations, with the session pooler as the IPv4 alternative. The application and migration runner use these connections on port 5432. [Supabase connection modes and TLS](https://supabase.com/docs/guides/database/connecting-to-postgres)

## Inspect MySQL and apply the PostgreSQL schema

Run from `backend/`.

```powershell
npm.cmd run transfer:mysql -- --source-only
npm.cmd run migrate
```

The source inspection reports row counts and checks the existing MySQL migration ledger. The original SQL files remain in `backend/migrations/`. PostgreSQL tracks its own migrations in `hrms.schema_migrations` and records the copied MySQL migration history in `hrms.mysql_schema_migrations`.

PostgreSQL migrations create `hrms_app` with schema access and row-level security policies for the Node.js API. For a new role, connect as the migration owner with a password prompt, then set the app role password in `psql`. Replace the sample host, user, database and certificate path with the same non-secret settings from your connection panel.

```powershell
psql "host=YOUR_SESSION_POOLER_HOST port=5432 dbname=postgres user=postgres.YOUR_PROJECT_REF sslmode=verify-full sslrootcert=C:/path/to/supabase-ca.pem" -W
```

```text
\password hrms_app
ALTER ROLE hrms_app LOGIN;
\q
```

Set the password in `DATABASE_URL` with the runtime username. In Supabase, leave `hrms` out of the Data API's exposed schemas. For a project dedicated to this HRMS, disable the Data API in its integration settings. The migration also revokes public and Data API role privileges in `hrms`, and the verifier checks RLS and grants. [Supabase Data API security](https://supabase.com/docs/guides/api/securing-your-api)

## Transfer, verify and cut over

For an existing source, review the transfer plan first. Pause application writes to MySQL before the final plan, transfer and verification. Keep writes to the PostgreSQL destination paused during the transfer.

```powershell
npm.cmd run transfer:mysql -- --plan
npm.cmd run transfer:mysql -- --apply
npm.cmd run transfer:mysql -- --verify
npm.cmd run verify:db
```

The transfer compares populated destination rows before copying. It skips identical rows and stops if it finds a differing row or a row present only in PostgreSQL. Review those records before deciding how to reconcile them. The copy runs in one PostgreSQL transaction, compares values and document SHA-256 checksums, checks relationships, and advances the identity sequences past the original MySQL IDs. A rolled-back test insert verifies that PostgreSQL can generate a new ID. The source is read through a read-only snapshot. Run the comparison before signing in or writing UI test records on the destination, since sessions and business rows will change once the app is used.

For a confirmed fresh install, run `npm.cmd run migrate` and `npm.cmd run verify:db`, then switch the backend and create the first HR login below. For an existing installation, keep its imported logins and Aadhaar key.

Set `DB_ENGINE=postgres` in `backend/.env` after the transfer and checks pass. Start the apps from separate terminals. The backend commands are run from `backend/`.

```powershell
npm.cmd run verify:db -- --runtime
npm.cmd start
```

From the project root in the other terminal:

```powershell
Set-Location frontend
npm.cmd ci
npm.cmd run dev
```

Open `http://localhost:5175/login`. Vite proxies `/api` to `http://127.0.0.1:5005`. If port 5175 is busy, include `http://localhost:5379` in `FRONTEND_ORIGINS` and run `npm.cmd run dev -- --port 5379` instead. For a production build, run `npm.cmd run build` in `frontend/` and serve `dist/` with an SPA history fallback and the Node.js API proxy. Set the production HTTPS origin in `FRONTEND_ORIGINS` and `SESSION_SECURE=true`.

Normal development opens the signed-in HRMS flow. To opt in to the separate dashboard-only preview, set `VITE_HRMS_LOCAL_PREVIEW=true` before starting Vite. The preview tries port 5175 first and uses the next free port when needed. Leave the variable unset for regular use.

### Start with the existing local PostgreSQL database

For a locally managed cluster, set `LOCAL_POSTGRES_PG_CTL` to the PostgreSQL `pg_ctl` executable and `LOCAL_POSTGRES_DATA_DIR` to its existing data directory in `backend/.env`. Paths relative to `backend/` are supported. With these settings, `npm run dev` starts the configured local cluster if needed and reuses its saved port and TLS settings. Managed databases such as Supabase use their connection URL with both local startup settings left blank.

From the project root, use separate terminals:

```powershell
npm.cmd --prefix backend run dev
npm.cmd --prefix frontend run dev
```

Open `http://localhost:5175/login`. A Vite proxy error to `127.0.0.1:5005` means the backend API is unavailable. Check the backend terminal for its startup error.

## JWT and private S3 documents

Set `JWT_SECRET` in `backend/.env` to a persistent random 32-byte key encoded as 64 hexadecimal characters. From `backend/` on PowerShell, set it once if the line is missing or blank. Keep the same key across backend instances and restarts.

```powershell
if (-not (Select-String -LiteralPath .env -Pattern '^JWT_SECRET=[a-fA-F0-9]{64}$' -Quiet)) {
    $jwtSecret = node -p "require('node:crypto').randomBytes(32).toString('hex')"
    Add-Content -LiteralPath .env -Value "`nJWT_SECRET=$jwtSecret"
    Remove-Variable jwtSecret
}
```

Login sets an eight-hour JWT in an HttpOnly cookie. Existing accounts sign in with their saved password. Sign in again when upgrading from the old opaque sessions. The backend verifies the token and the active database session on each request, so logout and password changes revoke access. Deploy behind HTTPS with `SESSION_SECURE=true`.

For a frontend calling an API on a different site (for example, Vercel and a separate API host), configure the backend with `SESSION_SAME_SITE=none` and `FRONTEND_ORIGINS=https://your-frontend.vercel.app`. Use the exact frontend origin, without a path or trailing slash. Set `VITE_HRMS_API_URL=https://your-api.example/api` in the frontend build environment. Replace both example hosts, restart the backend, rebuild the frontend and sign in again. This mode issues a host-only, partitioned, Secure session cookie on login and clears it with the same attributes on logout.

For local HTTP or a same-site deployment, keep `SESSION_SAME_SITE=lax`. If browser policy blocks cross-site storage, proxy `/api` through the frontend host and build with `VITE_HRMS_API_URL=/api`. Place that proxy rule before the SPA fallback.

Set `S3_BUCKET` and `AWS_REGION` in `backend/.env` to the private bucket and its region. `S3_KEY_PREFIX` defaults to `aarya-hrms`. Use the backend's AWS execution role, IAM Identity Center profile, or an SDK-supported environment credential provider. Grant `s3:GetObject`, `s3:PutObject`, and `s3:DeleteObject` on `arn:aws:s3:::<bucket>/<prefix>/*`. Enable S3 Block Public Access, use bucket-owner-enforced ownership, and keep bucket encryption enabled. The backend does not send bucket URLs or credentials to React. Keep the bucket and prefix stable after uploading. If bucket versioning is enabled, configure a noncurrent-version lifecycle for replaced or deleted documents to match your retention policy.

From `backend/`, apply the schema, review the existing document inventory, and migrate once the intended private bucket is configured:

```powershell
npm.cmd ci
npm.cmd run migrate
npm.cmd run migrate:documents -- --plan
npm.cmd run migrate:documents -- --apply
npm.cmd run migrate:documents -- --verify
npm.cmd start
```

For a MySQL compatibility installation, use `npm.cmd run migrate:mysql` in place of `npm.cmd run migrate`. Finish and verify any MySQL-to-PostgreSQL data transfer before migrating documents to S3. Back up the database before applying the document migration. The document migration copies and reads back each object byte-for-byte before clearing its legacy database bytes. It preserves the file ID, owner, filename, uploader, and timestamp and can be rerun after an interruption. Existing database documents can still be read during the migration. New uploads require S3 configuration. Replaced or deleted objects are removed by the backend cleanup queue after a short grace period.

Employee photos, signatures, onboarding documents, candidate résumés, photos, and supporting documents all use the same private upload path. The report export buttons generate on-demand downloads. `S3_ENDPOINT` is reserved for loopback S3 emulators during development.

Use a disposable copy or staging project for fictional UI writes. Sign in as HR, add an employee, restart the backend, and select the employee in Employee Master, Leave and OD. Check recruitment feedback and onboarding documents, sign in as an Employee to test access boundaries, verify CL/PL usage, and check an OD visit that crosses a month boundary. The OD entry should leave the CL/PL balance unchanged.

If the cutover fails **before accepting new PostgreSQL writes**, stop the backend, set `DB_ENGINE=mysql` in `backend/.env`, and restart with `npm.cmd start` from `backend/`. The compatibility path uses the original `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` and `AADHAAR_KEY`. Once new PostgreSQL writes exist, reconcile them before reverting.

## Create the first HR login on a fresh install

Run this from `backend/` with `DB_ENGINE=postgres`. The password prompt masks input and the temporary credentials are cleared afterward.

```powershell
$env:HR_NAME = Read-Host 'HR full name'
$env:HR_MOBILE = Read-Host 'HR mobile number'
$env:HR_PASSWORD = [Net.NetworkCredential]::new('', (Read-Host 'HR password (at least 10 characters)' -AsSecureString)).Password
try {
    npm.cmd run create-hr
} finally {
    Remove-Item Env:HR_NAME, Env:HR_MOBILE, Env:HR_PASSWORD -ErrorAction SilentlyContinue
}
```

Employees with provisioned accounts sign in with their registered mobile number.

## Run checks

From `backend/`, use `npm.cmd test`. From `frontend/`, use `npm.cmd run build`.

## Workflow rules used

- Leave allocates 6 CL and 6 PL per calendar year. It uses inclusive calendar days and records usage once both approvals are Yes. Monthly and yearly totals recalculate from the saved dates.
- OD totals count recorded days. The HR dashboard counts distinct employees on site today using Management-approved visits.
- The checklist counts missing required categories and applies the previous employment, PF and ESIC settings on the employee profile.
- HR and Admin manage private files and recruitment. Employees can view their own company-issued letters. Document bytes are stored in private S3 and served through the authorized Node.js routes.
- The HR sidebar includes the proposed Resignations screen for review. Its draft and exit checklist stay in the browser, with submission disabled pending HR approval.


### Temporary private local document storage

Set `DOCUMENT_STORAGE=local` in `backend/.env`. Files are stored in
`backend/private-uploads/` (or `LOCAL_UPLOAD_DIR`, relative to backend).
This folder is ignored by Git and is never served as static content: authenticated
file routes still enforce HR/employee permissions. Back up this folder together
with the database; the database stores the original filename and private object key.
Existing database attachments can be transferred without changing document IDs:

```powershell
npm.cmd --prefix backend run migrate:documents -- --plan
npm.cmd --prefix backend run migrate:documents -- --apply
npm.cmd --prefix backend run migrate:documents -- --verify
```

When AWS is ready, set `DOCUMENT_STORAGE=s3`, `S3_BUCKET`, `AWS_REGION` and the
backend AWS credentials/profile, then restart the backend. New uploads use S3;
existing `local/` keys continue reading the private local folder, so retain that
folder until a separately verified local-to-S3 transfer is complete.

Employee deletion is HR-only and requires three UI confirmations. It deletes the
employee's profile, Employee login/sessions, leave/OD records and document metadata
in one transaction. Unreferenced files are removed by the background cleanup queue.
HR/Admin-linked employees and employees who uploaded other owners' documents cannot
be deleted here. Cancel at any confirmation makes no changes.

### Resignation submissions

PostgreSQL migration `004_resignations.sql` enables HR-only resignation records.
Run `npm.cmd --prefix backend run migrate` with `DATABASE_MIGRATION_URL` configured
for the schema owner. The normal restricted API connection cannot run DDL migrations.
The UI requires employee, received date, proposed/confirmed last working dates and
handover/asset statuses. Both last working dates must be on or after receipt.
A repeat submission for the same employee and received date updates the record;
PDF/Excel exports use saved records. Saving does not deactivate the employee login,
change leave/OD balances or perform payroll settlement. Those exit policies remain
separate from recording the resignation and checklist.
