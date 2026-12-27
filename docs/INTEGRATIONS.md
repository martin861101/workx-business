# Integration guide

[Workx Business](../README.md) · [Deployment](DEPLOYMENT.md) · [Architecture and API](ARCHITECTURE.md)

Select the company that should own the connection before opening **Settings → Integrations**. Keep provider credentials in the company's integration settings. The [root environment template](../.env.example) lists shared URLs and feature switches.

## Colab

1. Match `COLAB_COMPANY_ID` to the Workx company and set `COLAB_PUBLIC_URL` to the browser-facing Colab origin.
2. Sign in to Colab as the owner. Create a company API key with the scopes the team needs. Start with `read` for browsing and add `write` for editing. Review `admin`, `storage` and `integrations` separately.
3. Save and test the key in Workx. Compose sets the internal service URL to `http://colab:3080/api/v1`.
4. Under **Settings → Project Permissions**, assign staff access and review customer upload and comment permissions. Verify access with a sample project and a client account.

See the [Colab server](../colab/server/index.mjs) and [bootstrap settings](../colab/.env.example).

## Zoom

Use a public HTTPS origin for OAuth and event delivery. For an installation at `https://platform.example.com`, register these default endpoints with the Zoom app.

| Purpose | URL |
| --- | --- |
| OAuth redirect | `https://platform.example.com/api/v1/zoom/oauth/callback` |
| Event notifications | `https://platform.example.com/api/v1/zoom/webhook` |

Use the exact callback and webhook URLs displayed for the company. The [Zoom router](../backend/src/routes/zoom.ts) also accepts a company slug after the webhook path. If overriding the redirect URL, keep `ZOOM_OAUTH_CALLBACK_URL` in sync with the provider registration.

Enter the client ID, client secret and webhook secret token in the company's Zoom settings. Authorise the account, validate event delivery and confirm a test meeting appears in Meets. Review the sync interval and lookback window in [.env.example](../.env.example) if historical meetings are missing.

## Email and public documents

Set `APP_URL` to the address recipients should open. Configure sender details and SMTP for the selected company. Send a test email and open an estimate link in a separate browser session. Review **Settings → Email & Public Links** for customer-facing wording and **PDF Theme Builder** for downloadable documents.

## Paystack

Configure company credentials and use test mode to check the payment flow before enabling live checkout. The default `PAYSTACK_CHECKOUT_ENABLED=false` keeps checkout disabled. When enabled, the callback defaults to `APP_URL` followed by `/payments/success` unless `PAYSTACK_CALLBACK_URL` overrides it. Verify the payment record and outstanding balance after a test transaction.

## Gemini

Configure the provider credential in Workx and optionally set `GEMINI_MODEL` in `colab/.env`. Test the AI Project Builder with sample material, then review the proposed milestones and tasks before sharing the project. Only select source material the company permits sending to the provider.
