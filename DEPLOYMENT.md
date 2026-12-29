# Vercel Functions and MySQL deployment

## Requirements

- A hosted MySQL database (for example Railway MySQL)
- A Vercel project connected to this repository
- Persistent private S3-compatible object storage
- Optional Paystack credentials for the existing monthly subscription workflow

## Database setup

1. Create the MySQL database and least-privileged application user.
2. Set `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_DATABASE`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_SSL`, and `MYSQL_CONNECTION_LIMIT` in Vercel.
3. From a trusted machine with the same environment variables, run:

```sh
pnpm db:migrate
pnpm db:export
pnpm db:import
```

`db:migrate` creates or updates the schema without dropping existing records. `db:export` reads the preserved Django SQLite database. `db:import` is idempotent and uses parameterized MySQL upserts.

Existing PDF records are migrated as metadata. Their old Django file paths are preserved, but each PDF must also be uploaded to S3 and the `storage_key` updated before the resource can be opened. No PDF is silently discarded or exposed.

## Authentication and environment variables

Set `AUTH_SECRET` and `EMAIL_VERIFICATION_SECRET` to separate long random values. Set `COOKIE_SECURE=true`, `COOKIE_SAMESITE=lax`, and `FRONTEND_ORIGINS` to the exact production Vercel origin.

The `/api/csrf` endpoint supplies the CSRF token used by state-changing requests.

## Administrator creation

Public administrator registration is intentionally disabled. Create or convert an administrator securely through the migrated `users` and `student_profiles` tables or with a one-time database administration procedure. Set `users.is_staff=1` or `users.is_superuser=1`, and set `student_profiles.role='administrator'` for the corresponding account.

## Object storage

Set `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, and optionally `S3_ENDPOINT` and `S3_FORCE_PATH_STYLE=true`. For AWS S3, private bucket access is recommended. The application never exposes storage credentials to the browser.

## Paystack

Set `PAYSTACK_SECRET_KEY`. Set `PAYSTACK_CALLBACK_URL` to the production origin. Configure the webhook as:

```text
https://your-vercel-domain.example/api/payments/paystack/webhook
```

Subscription activation is accepted only after server-side Paystack verification or signed webhook processing.

## Vercel deployment

Import the GitHub repository into Vercel. The build command is `pnpm build`, and the output directory is `dist`. Vercel serves `api/[...path].ts` as the backend. The existing frontend continues to use relative `/api` paths.

For local Vercel Functions development, use `vercel dev`. Set `API_DEV_PROXY` only if a separate local API server is intentionally used.

## Verification

Before production:

1. Run `pnpm build`.
2. Apply migrations.
3. Run the export and import with record-count validation.
4. Test health, registration, login, logout, public academic data, and administrator permissions.
5. Upload and approve a PDF, then verify its signed URL and subscription restrictions.
6. Test Paystack checkout and webhook activation only with the provider credentials.
