import { escapeHtml, formatMoney } from '../utils/money'
import { getCompanyLogoDataUri, getCompanyPalette } from './templates'

export async function buildReportHtml(params: {
  companyId: number
  companyName: string
  title: string
  dateRangeLabel: string
  columns: string[]
  rows: Array<Array<string | number>>
  summaryCards?: Array<{ label: string; value: string }>
}): Promise<string> {
  const palette = getCompanyPalette(params.companyId)
  const logo = await getCompanyLogoDataUri(params.companyId)

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(params.title)}</title>
  <style>
    @page { margin: 28px 32px; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: "DejaVu Sans", Arial, sans-serif; font-size: 10px; color: ${palette.ink}; }
    .top { display: flex; justify-content: space-between; align-items: center; border-bottom: 3px solid ${palette.accent}; padding-bottom: 14px; margin-bottom: 18px; }
    .top img { max-height: 48px; }
    .title { text-align: right; }
    .title h1 { margin: 0; font-size: 20px; color: ${palette.ink}; }
    .title .sub { font-size: 9.5px; color: ${palette.muted}; margin-top: 3px; }
    .cards { display: flex; gap: 12px; margin-bottom: 18px; }
    .card { flex: 1; padding: 10px 14px; background: ${palette.panel}; border: 1px solid ${palette.rule}; border-radius: 8px; }
    .card .lbl { font-size: 8px; text-transform: uppercase; letter-spacing: 1px; color: ${palette.accent}; font-weight: 700; }
    .card .val { font-size: 15px; font-weight: 800; margin-top: 4px; color: ${palette.ink}; }
    table { width: 100%; border-collapse: collapse; }
    th { background: ${palette.tableHead}; color: #fff; text-align: left; padding: 8px 10px; font-size: 9px; text-transform: uppercase; }
    td { padding: 8px 10px; border-bottom: 1px solid ${palette.rule}; font-size: 9.5px; }
    tr:nth-child(even) td { background: ${palette.panel}; }
    .footer { margin-top: 24px; padding-top: 10px; border-top: 1px solid ${palette.rule}; text-align: center; font-size: 8.5px; color: ${palette.muted}; }
  </style>
</head>
<body>
  <div class="top">
    <div>
      ${logo ? `<img src="${logo}" alt="${escapeHtml(params.companyName)}" />` : `<strong>${escapeHtml(params.companyName)}</strong>`}
    </div>
    <div class="title">
      <h1>${escapeHtml(params.title)}</h1>
      <div class="sub">${escapeHtml(params.companyName)} &middot; ${escapeHtml(params.dateRangeLabel)}</div>
    </div>
  </div>
  ${
    params.summaryCards && params.summaryCards.length > 0
      ? `<div class="cards">${params.summaryCards
          .map(
            (c) => `<div class="card"><div class="lbl">${escapeHtml(c.label)}</div><div class="val">${escapeHtml(c.value)}</div></div>`
          )
          .join('')}</div>`
      : ''
  }
  <table>
    <thead>
      <tr>${params.columns.map((c) => `<th>${escapeHtml(c)}</th>`).join('')}</tr>
    </thead>
    <tbody>
      ${params.rows
        .map(
          (row) => `<tr>${row.map((cell) => `<td>${escapeHtml(String(cell))}</td>`).join('')}</tr>`
        )
        .join('')}
    </tbody>
  </table>
  <div class="footer">${escapeHtml(params.companyName)} &middot; Generated on ${new Date().toISOString().slice(0, 10)}</div>
</body>
</html>`
}

export { formatMoney }
