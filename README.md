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

- Uploads are checked server-side: real PDF, at most 100 MB, only Aadhaar and insurance card, and
  not after the session is submitted.
- Submit copies the pending PDFs into the patient's folder before it records the submission, then
  deletes the pending copies. Blob name, size and SHA-256 are kept on `amala.intake_documents`.
- Without a MEDISEP ID the folder is `no-medisep-id[_<FirstName>]`.
- PDFs of registrations that are never submitted stay under `pending-intake/`; a lifecycle
  management rule on that prefix should delete them after a few days.

## Aadhaar encryption key

`AADHAAR_ENCRYPTION_KEY` (same value in `server/.env` and `.env`) encrypts every stored Aadhaar
number. The API refuses to start without it. Back it up: if it is lost or changed, stored numbers
can never be decrypted.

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
