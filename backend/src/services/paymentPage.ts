import { getCompanyLogoDataUri } from '../pdf/templates'
import { escapeHtml, formatMoney } from '../utils/money'

const styles = `
*{box-sizing:border-box}
body{margin:0;min-height:100vh;min-height:100svh;display:grid;place-items:center;padding:32px 16px;
  font:1rem/1.5 system-ui,sans-serif;color:#101b3d;background:#f5f7ff}
.waves{position:fixed;inset:0;width:100%;height:100%;z-index:-1}
main{width:min(100%,32rem);min-width:0;text-align:center;overflow-wrap:anywhere}
article{background:white;border:1px solid #dfe4f3;border-radius:24px;box-shadow:0 16px 52px #27347010,0 3px 10px #27347006;
  --pad:clamp(20px,6vw,36px);padding:var(--pad)}
header,.row,button,.note,a,footer{display:flex;align-items:center;gap:8px}
header,.row{justify-content:space-between}
header{font-weight:700;text-align:left}
.brand{width:10rem;max-width:52%;max-height:4rem;object-fit:contain;object-position:left;margin:-6px 0 -6px -8px}
a{color:#4930bf;min-height:44px;font-size:.875rem;text-decoration:none;flex-shrink:0;font-weight:600}
a:hover{text-decoration:underline}
svg{flex:none}
h1{font-size:1rem;font-weight:500;color:#54617d;margin:32px 0 0}
.amount{font-size:clamp(1.85rem,8.8vw,2.875rem);font-weight:700;letter-spacing:-.045em;line-height:1.25;margin:4px 0 28px}
.amount.long{font-size:clamp(1.35rem,6.5vw,2rem)}
dl{margin:0;font-size:.9375rem;display:grid;gap:12px}
.row{gap:16px}
dt{color:#54617d;flex-shrink:0}
dd{margin:0;text-align:right;font-weight:600;font-variant-numeric:tabular-nums}
.actions{position:relative;border-top:1px dashed #c4cbe0;margin-top:26px;padding-top:26px}
.actions:before,.actions:after{content:"";position:absolute;top:-11px;width:10px;height:20px;background:#f5f7ff;
  border:1px solid #dfe4f3;border-left:0;border-radius:0 12px 12px 0}
.actions:before{left:calc(-1 * var(--pad) - 1px)}
.actions:after{right:calc(-1 * var(--pad) - 1px);transform:rotate(180deg)}
button,.note,footer{justify-content:center}
button{width:100%;font:inherit;font-weight:600;min-height:54px;padding:12px;border:none;border-radius:12px;
  background:#5133d9;color:white;cursor:pointer;gap:12px}
button:hover{background:#4226c0}
button:active{background:#351d9d}
:focus-visible{outline:3px solid #136cc7;outline-offset:4px}
.note,footer{font-size:.8125rem;color:#56617c;margin:15px 0 0;gap:6px}
footer{margin-top:22px;font-size:.75rem}
footer img{width:7.5rem}
.status{padding:clamp(32px,8vw,56px) var(--pad)}
.status svg{color:#5133d9}
.status .paid{color:#148263}
.status h1{font-weight:700;font-size:1.5rem;letter-spacing:-.03em;margin:12px 0 8px;color:inherit}
p{margin:0;color:#54617d}
@media(max-width:380px){
  body{padding:16px 12px}
  dl,button{font-size:.875rem}
  .note{font-size:.75rem}
  .row{gap:10px}
}
`

function icon(path: string, size: number, className = '') {
  return `<svg aria-hidden="true" class="${className}" width="${size}" height="${size}" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`
}

function page(title: string, content: string) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer">
<link rel="icon" type="image/png" href="/favicon-32x32.png">
<title>${escapeHtml(title)} · workx</title><style>${styles}</style></head>
<body>
<svg class="waves" aria-hidden="true" viewBox="0 0 1440 900" preserveAspectRatio="none" fill="none">
  <defs><linearGradient id="ink"><stop stop-color="#39b2ff"/><stop offset="1" stop-color="#9262ff"/></linearGradient></defs>
  <g stroke="url(#ink)" stroke-opacity=".16">
    ${Array.from({length: 16}, (_, i) =>
      `<path d="M-10 ${530+i*15} C390 ${155+i*20} 950 ${930-i*21} 1450 ${175+i*15}"/>`).join('')}
  </g>
</svg>
<main>${content}
<footer>Powered by <img src="/assets/img/workx-logo.png" alt="workx"></footer>
</main></body></html>`
}

export function paymentNotice(title: string, message: string, paid = false) {
  const mark = paid ? 'M8 12l3 3 5-6' : 'M12 11v5M12 8h.01'
  return page(title, `<article class="status">
    ${icon('M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 ' + mark, 44, paid ? 'paid' : '')}
    <h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>
  </article>`)
}

interface PaymentInvoice {
  company_id: number
  invoice_number: string
  due_date: Date | null
  total: number
  code: string
  precision: number
  banking_snapshot: unknown
  unique_hash: string | null
}

export async function paymentPage(inv: PaymentInvoice, company: string, due: number, enabled: boolean) {
  const logo = await getCompanyLogoDataUri(inv.company_id)
  const brand = logo ? `<img class="brand" src="${escapeHtml(logo)}" alt="${escapeHtml(company)}">` : escapeHtml(company)
  const money = (amount: number) => escapeHtml(formatMoney(amount, {symbol: inv.code, precision: inv.precision}))
  const row = (label: string, value: string) => `<div class="row"><dt>${label}</dt><dd>${value}</dd></div>`
  const pdf = inv.unique_hash && inv.banking_snapshot
    ? `<a href="/invoices/pdf/${encodeURIComponent(inv.unique_hash)}" target="_blank" rel="noopener noreferrer">
        View invoice ${icon('M6 18 18 6M7 6h11v11', 17)}</a>` : ''
  const amount = money(due)
  // pg reads a DATE at local midnight. Converting it to UTC can move the due date back a day.
  const dueDate = inv.due_date?.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  return page('Invoice payment', `<article>
    <header>${brand}${pdf}</header>
    <h1>Balance due</h1>
    <div class="amount${amount.length > 14 ? ' long' : ''}">${amount}</div>
    <dl>
      ${row('Invoice number', escapeHtml(inv.invoice_number))}
      ${dueDate ? row('Due date', escapeHtml(dueDate)) : ''}
      ${due < inv.total ? row('Invoice total', money(inv.total)) + row('Already paid', money(inv.total - due)) : ''}
    </dl>
    <div class="actions">
      ${enabled ? `<form method="post">
        <input type="hidden" name="amount" value="${due}">
        <input type="hidden" name="currency" value="${escapeHtml(inv.code)}">
        <button type="submit">Continue to Paystack ${icon('M5 12h14m-6-6 6 6-6 6', 20)}</button>
      </form>
      <p class="note">${icon('M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3', 15)} Confirm your payment securely on Paystack.</p>`
      : '<p>Online payment is unavailable. Please contact the sender for payment options.</p>'}
    </div>
  </article>`)
}
