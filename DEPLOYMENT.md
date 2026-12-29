# Django and MySQL deployment

The frontend is a Vite React application. Django provides authentication, authorization, academic data CRUD, file uploads, payments, and audit logging. MySQL is optional for local development and selected with environment variables for production.

## Frontend

1. Push the repository to a Git provider and import it into Vercel or your preferred frontend host.
2. Set `VITE_API_BASE_URL` to the public Django API origin, for example `https://api.example.com`.
3. Build with `pnpm build`; the output directory is `dist`.
4. Configure the frontend host to rewrite all application routes to `index.html`.

## Django API

Install the Python dependencies and run migrations:

```sh
cd backend
python manage.py migrate
python manage.py createsuperuser
```

Create an administrator profile for the Django user in Django admin or with a shell. The application recognizes users with `is_superuser=True` or a `StudentProfile.role=administrator`.

## Database

SQLite is used when `MYSQL_DATABASE` is unset. To use MySQL, set:

```sh
MYSQL_DATABASE=nsuk_archive
MYSQL_USER=archive_user
MYSQL_PASSWORD=change-me
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
```

The server also requires `DJANGO_SECRET_KEY`. Set `DJANGO_ALLOWED_HOSTS` and `DJANGO_CORS_ALLOWED_ORIGINS` for the deployed domains.

## File storage

Local file storage uses `MEDIA_ROOT`. For object storage, set `AWS_STORAGE_BUCKET_NAME` and the storage credentials required by Django. Keep resource files private and use verified, published status before exposing a public URL.

## Paystack

Set `PAYSTACK_SECRET_KEY` and `PAYSTACK_CALLBACK_URL` when enabling subscriptions. Configure the Paystack webhook URL as `https://api.example.com/api/payments/paystack/webhook`.

## Verify

Run `pnpm build`, Django migrations and checks, then test public browsing, administrator login, CRUD operations, PDF upload, and PDF access before launch.
