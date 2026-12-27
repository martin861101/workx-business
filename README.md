![Workx by Hookitup Solutions](frontend/public/assets/img/login.png)

# Workx Business

[![GitHub stars](https://img.shields.io/github/stars/martin861101/workx-business?style=flat-square&logo=github)](https://github.com/martin861101/workx-business/stargazers)
[![GitHub forks](https://img.shields.io/github/forks/martin861101/workx-business?style=flat-square&logo=github)](https://github.com/martin861101/workx-business/forks)
[![GitHub issues](https://img.shields.io/github/issues/martin861101/workx-business?style=flat-square&logo=github)](https://github.com/martin861101/workx-business/issues)
[![GitHub last commit](https://img.shields.io/github/last-commit/martin861101/workx-business?style=flat-square&logo=github)](https://github.com/martin861101/workx-business/commits/main/)

![React 19](https://img.shields.io/badge/React-19-087EA4?logo=react&style=flat-square)
![Node.js](https://img.shields.io/badge/Node.js-22_%7C_24-43853D?logo=nodedotjs&logoColor=white&style=flat-square)
![PostgreSQL 16](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white&style=flat-square)
![Docker Compose](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white&style=flat-square)

Workx is a self-hosted business management platform for teams that deliver client projects and bill for their work. A team can prepare an estimate, share files with a client, link the project to an invoice and track payments from one workspace.

[Installation](docs/DEPLOYMENT.md) · [Technical documentation](#technical-documentation) · [Screenshot gallery](#screenshots) · [Report an issue](https://github.com/martin861101/workx-business/issues)

## What you can do

| Area | Workflow |
| --- | --- |
| Sales | Maintain customer records and a reusable item catalogue. Send estimates with selectable options and track acceptance. |
| Billing | Create invoices and recurring schedules, record payments and expenses, and customise PDF layouts, numbering and taxes. |
| Projects | Create Colab workspaces, organise milestones and files, and control who can upload or comment. Use the AI builder to draft a project from source material. |
| Meetings | Link Zoom meetings to projects and review synced meeting material alongside the work it supports. |
| Client portal | Give clients a company-specific sign-in page to review estimates, invoices, balances and payment history. |
| Reporting | Review profit and loss, overdue balances, collections, sales by customer or item, and project progress. |
| Administration | Switch companies, manage users and project permissions, configure integrations and manage backups. |

[![Workx dashboard with demonstration data](docs/screenshots/dashboard.png)](docs/screenshots/dashboard.png)

## Getting started

Install Git, Docker with Compose v2, OpenSSL and Bash. Start with a fresh checkout and private configuration files.

```bash
git clone https://github.com/martin861101/workx-business.git
cd workx-business
umask 077
cp .env.example .env
cp colab/.env.example colab/.env
```

Follow the [first installation guide](docs/DEPLOYMENT.md) to set credentials, create the shared encryption key, configure the Docker network and provision the first company. The screenshots use sample records. A new database starts without those accounts or transactions.

Once configured, run the following from the repository root.

```bash
docker compose config --quiet
docker compose up -d --build --wait
docker compose ps
```

Open [Workx](http://localhost:8086/login), [API documentation](http://localhost:8086/api/docs/) or [Colab](http://localhost:3080) on the Docker host using the default port bindings.

## Technical documentation

| Guide | Contents |
| --- | --- |
| [Installation and operations](docs/DEPLOYMENT.md) | Environment files, first administrator, health checks, updates and recovery |
| [Architecture and API](docs/ARCHITECTURE.md) | Service boundaries, request routing, database schemas, OpenAPI and build commands |
| [Integration guide](docs/INTEGRATIONS.md) | Colab permissions, Zoom OAuth and webhooks, SMTP, Paystack and Gemini |
| [Workx configuration](.env.example) · [Colab configuration](colab/.env.example) | Environment variables and default values |
| [Compose services](docker-compose.yml) · [Nginx routes](nginx/default.conf) | Ports, persistent volumes, network membership and proxy rules |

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
- [Settings · Appearance & Theme](docs/screenshots/settings.png)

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
