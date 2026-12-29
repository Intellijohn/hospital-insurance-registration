# Hospital patient registration

## Database: Azure Database for PostgreSQL

The API (`server/`, Express + Prisma) stores its data in the shared `amala_insurance` database on
the Azure Database for PostgreSQL – Flexible Server `amala-prototype-pg`, inside the existing
`amala` schema. That schema belongs to the Amala pre-authorisation app (`amala.cases`,
`amala.documents`, … with its own `amala.schema_migrations`), so this app only adds tables of its
own, all named `intake*`:

| Table | Holds |
| --- | --- |
| `amala.intake` | One row per submitted patient: Aadhaar details (number encrypted), MEDISEP / policy IDs, and the admission fields staff fill in later. `amala_case_id` links to `amala.cases` once a case exists. |
| `amala.intake_bed_preferences` | The patient's ranked bed choices. |
| `amala.intake_sessions` | One row per registration in progress: language, contact phone, relation, signature, submission status. |
| `amala.intake_documents` | Per-document OCR status and extracted fields while the patient registers. |

### Connecting

1. In the Azure portal, open the server → **Networking** → add a firewall rule for the public IP
   of every machine that runs the API (your dev machine, the hospital server).
2. Put the connection string in `server/.env` (for `npm run dev`) and the root `.env` (for
   `docker compose`):

   ```
   DATABASE_URL="postgresql://amalapgadmin:<password>@amala-prototype-pg.postgres.database.azure.com:5432/amala_insurance?sslmode=require&schema=amala&connect_timeout=30"
   ```

   URL-encode special characters in the password (`@` → `%40`, `$` → `%24`, `#` → `%23`).
   `schema=amala` is what makes Prisma read and write the `amala.intake*` tables.

### Changing the tables

Schema changes are plain SQL files in `server/sql/`, reviewed and applied by hand once:

```
cd server
npx prisma db execute --file sql/001_amala_intake_tables.sql
```

Keep `prisma/schema.prisma` in step with them, then run `npx prisma generate`.

**Never run `prisma migrate dev`, `prisma migrate deploy`, `prisma migrate reset` or
`prisma db push` against this database.** They treat every table they don't know about (all of
the Amala app's tables) as drift and offer to drop or reset them. `server/prisma/migrations/`
is the history of the old local database only.

## Document PDFs: Azure Blob Storage

When the Aadhaar (front + back) or the insurance card is accepted, the phone turns the cropped photos
into one A4 PDF per document (an uploaded PDF is kept as is) and uploads it to the existing
`preauth-documents` container in the `queryamala` storage account. The app never creates storage
accounts or containers; set `AZURE_STORAGE_CONNECTION_STRING` and `AZURE_STORAGE_CONTAINER` in
`server/.env` and `.env`.

```
preauth-documents/
├── pending-intake/<session>/aadhaar.pdf            while the patient is registering
└── <MEDISEP ID>_<FirstName>/                       after Submit
    ├── <reference>-aadhaar.pdf
    └── <reference>-insurance-card.pdf
```

- Uploads are checked server-side: real PDF, at most 25 MB, only Aadhaar and insurance card, and
  not after the session is submitted.
- Submit copies the pending PDFs into the patient's folder before it records the submission, then
  deletes the pending copies. Blob name, size and SHA-256 are kept on `amala.intake_documents`.
- Without a MEDISEP ID the folder is `no-medisep-id[_<FirstName>]`.
- PDFs of registrations that are never submitted stay under `pending-intake/`; a lifecycle
  management rule on that prefix should delete them after a few days.

## Recovering a registration after refresh

Before rolling out the API, review and apply the additive SQL change once on the target
database, following the process above. Run these commands from `server/`:

```sh
npx prisma db execute --file sql/004_intake_draft_access.sql
npx prisma generate
```

Deploy the web and API changes together. Use HTTPS with the same host for the app and
`/api`, leaving `VITE_API_BASE_URL` empty. Local development uses the Vite proxy on
localhost. Plain HTTP on a phone's LAN address cannot set the secure cookie.

- Starting a registration creates a server-generated session and a `__Host-intake`
  cookie (HttpOnly, Secure, SameSite=Strict). Only a hash of the secret is stored on the session.
  Existing sessions without that credential cannot be recovered.
- On startup `POST /api/draft` restores the current browser's saved steps into memory.
  A refresh during a capture or before saving edits can lose the unfinished work.
  Closing a tab does not revoke the cookie. The same browser can resume within the idle window.
- The API checks the cookie, requested ID, expiry and submission status for patient operations.
  Recovery and activity reports renew the 15-minute window. Starting over and submission
  revoke prior access. Expiry blocks recovery without deleting database rows or pending PDFs.
- Run `npm test` from `server/` for HTTP tests with a simulated database. From the repo root
  run `node --test tests/sessionPrivacy.test.mjs` for browser timer tests.

## Rate limits

Everyone on the hospital Wi-Fi shares one public IP address, so the strict limits count each registration,
not each address. Limits are per minute and set in `server/src/index.ts`:

| Action | Per registration | Per IP address |
| --- | --- | --- |
| Any request | 300 (own session) | 3000 |
| Start a registration | – | 120 |
| Read a photo (OCR) | 15 | 300 |
| Upload a PDF | 20 | 300 |
| Check eligibility | 5 | 40 |
| Submit | 10 | – |
| Staff API | – | 30 |

Over the limit the API answers 429. Counts are kept in memory, so each running copy of the API counts separately
and a restart clears them.

The API also caps how much memory request bodies may use at once (`server/src/lib/bodyLimits.ts`): 200 MB for photos and
PDFs, of which one IP address can use 150 MB, and 50 MB for everything else. These figures include working copies, so a
25 MB PDF counts as 50 MB. Over the cap the API answers 503 and the app offers "try again". Uploads that send nothing for
15 seconds are dropped. The API therefore needs at least 0.5 GB of memory.

Behind the Cloudflare Worker, set the same `PROXY_SECRET` (32+ characters) in both places. Without it the API can't
tell visitors' addresses apart and people share the per-address limits:

1. Add `PROXY_SECRET` to the API container's environment as a secret, and leave `TRUST_PROXY_HOPS` unset (or `1`).
2. Run `npx wrangler secret put PROXY_SECRET` and enter the same value.
3. Deploy the API, then the Worker.

## Aadhaar encryption key

Aadhaar numbers (in `amala.intake.aadhaarNumber` and the `fields.aadhaarNumber` entry of
`amala.intake_documents.extractedFields`) are encrypted with a keyring, set identically in
`server/.env` and `.env`:

| Variable | Meaning |
| --- | --- |
| `AADHAAR_ENCRYPTION_KEY_ID` | Id of the active key, e.g. `k2`. New values are encrypted with it. |
| `AADHAAR_ENCRYPTION_KEY` | The active key. The API refuses to start without it. |
| `AADHAAR_PREVIOUS_ENCRYPTION_KEYS` | Retired keys, `id:secret,id:secret`, used only to decrypt older values. |

Values are stored as `v2:<keyId>:…` (AES-256-GCM). Values from before key ids (`<iv>:<data>`,
AES-256-CBC) are still read, by trying each configured key.

### Rotating the key

Never replace or delete the old key in place; values encrypted with it would become unreadable.

1. Generate a new key and give it a new id:
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
2. Make it active (`AADHAAR_ENCRYPTION_KEY_ID` / `AADHAAR_ENCRYPTION_KEY`) and move the old key,
   unchanged, into `AADHAAR_PREVIOUS_ENCRYPTION_KEYS` under its old id. Do this in both `.env` files
   and restart the API. Old and new values both work from this point.
3. `cd server && npm run aadhaar:rotate` (dry run) must report `cannot decrypt: 0`.
4. `npm run aadhaar:rotate -- --apply` re-encrypts the old values in one transaction, verifies each
   one, and commits. A second dry run should report `Nothing to re-encrypt`. In the API container
   the command is `node dist/scripts/rotateAadhaarKey.js [--apply]`.
5. Back up the new key. Keep the previous key and its backup until you are sure no other copy of the
   data (database backups, exports) still needs it.

Rotation log: `k1` (2026-10-15) → `k2` (2026-10-16), 4 values re-encrypted.

## Staff API (`/api/amala`)

The staff routes under `/api/amala` (list, read, create, update, delete intake records) need a
shared staff key. Patients can start a registration without a staff login. The patient
routes for an existing draft and OCR require its cookie and the `X-Intake-Request: 1` header.

| Variable | Meaning |
| --- | --- |
| `STAFF_API_KEY` | Shared staff key, at least 32 characters, in `server/.env` and `.env`. Without it `/api/amala` answers 503. |

Generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` and send
it on every request:

```bash
curl -H "Authorization: Bearer $STAFF_API_KEY" http://localhost:4000/api/amala
```

- No key or a wrong key gets 401.
- Aadhaar numbers come back masked. Add `?unmask=true` to get the full number; that only works
  with a valid staff key. Treat unmasked responses as sensitive and don't log them.
- To rotate, set a new value in both `.env` files and restart the API; the old key stops working
  immediately.

---

# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `oxlint-tsgolint` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.
