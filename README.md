![Workx by Hookitup Solutions](frontend/public/assets/img/login.png)

# Workx

Workx brings project delivery and billing into one workspace. Teams can manage customer records, prepare estimates, share project files, schedule meetings and track invoices across multiple companies.

## Screenshots

These views use fictional demo data. Select a tab to open its full screenshot.

### Workspace

- [Sign in](docs/screenshots/login.png)
- [Dashboard](docs/screenshots/dashboard.png)
- [Customers](docs/screenshots/customers.png)
- [Items](docs/screenshots/items.png)
- [Estimates](docs/screenshots/estimates.png)
- [Projects](docs/screenshots/colab.png)
- [AI Project Builder](docs/screenshots/colab-ai.png)
- [Files](docs/screenshots/files.png)
- [Meets](docs/screenshots/meets.png)
- [Invoices](docs/screenshots/invoices.png)
- [Recurring Invoices](docs/screenshots/recurring-invoices.png)
- [Payments](docs/screenshots/payments.png)
- [Expenses](docs/screenshots/expenses.png)
- [Reports](docs/screenshots/reports.png)
- [Users](docs/screenshots/users.png)
- [Settings · Appearance](docs/screenshots/settings.png)

### Settings

- [Account](docs/screenshots/settings-account.png)
- [Company Info](docs/screenshots/settings-company.png)
- [Preferences & Numbering](docs/screenshots/settings-preferences.png)
- [Email & Public Links](docs/screenshots/settings-email.png)
- [PDF Theme Builder](docs/screenshots/settings-pdf.png)
- [Banking Details](docs/screenshots/settings-banking.png)
- [Project Permissions](docs/screenshots/settings-project.png)
- [Taxes, Methods & Custom Fields](docs/screenshots/settings-taxes.png)
- [Integrations](docs/screenshots/settings-integrations.png)
- [Companies](docs/screenshots/settings-companies.png)
- [Database Backups](docs/screenshots/settings-database.png)

### Client portal

- [Dashboard](docs/screenshots/portal-dashboard.png)
- [Invoices](docs/screenshots/portal-invoices.png)
- [Estimates](docs/screenshots/portal-estimates.png)
- [Payments](docs/screenshots/portal-payments.png)

## Running Workx

Docker Compose runs the React frontend, Node.js API, Colab service and PostgreSQL databases.

1. Copy `.env.example` to `.env`. Configure your URLs and proxy network. Set matching PostgreSQL credentials in `POSTGRES_PASSWORD` and `DATABASE_URL`.
2. Generate separate secrets for JWT, cron authentication, the Colab database and Colab sessions. For a fresh installation, create a private master key at `MASTER_KEY_FILE` and keep a secure backup.
3. Ensure the external Docker network specified by `NPM_NETWORK` exists. Run `docker compose up -d --build` and open the web service on port 8086.
