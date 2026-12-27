import { deploymentUrls, env } from '../config/env'
import { pool, queryOne } from '../db/pool'
import { escapeHtml } from '../utils/money'

export type EmailPreset = 'crater_classic' | 'modern_card' | 'minimal_clean' | 'branded_banner'
export type PublicLinkPreset = 'crater_classic' | 'modern_card' | 'branded_hero'

export interface EmailAndLinkStyleConfig {
  email_template_preset: EmailPreset
  email_primary_color: string
  email_background_color: string
  email_button_radius: string
  email_show_logo: string
  email_footer_text: string
  email_footer_url: string
  public_link_template: PublicLinkPreset
  public_link_accent_color: string
  public_link_bg_color: string
  public_link_show_logo: string
  public_link_show_notes: string
  public_link_show_footer: string
  public_link_footer_text: string
  public_link_footer_url: string
}

export const DEFAULT_EMAIL_LINK_STYLE: EmailAndLinkStyleConfig = {
  email_template_preset: 'crater_classic',
  email_primary_color: '#5851D8',
  email_background_color: '#f8fafc',
  email_button_radius: '3px',
  email_show_logo: 'YES',
  email_footer_text: 'Hookitup Solutions',
  email_footer_url: deploymentUrls.public_website_url,
  public_link_template: 'crater_classic',
  public_link_accent_color: '#5851D8',
  public_link_bg_color: '#f8fafc',
  public_link_show_logo: 'YES',
  public_link_show_notes: 'YES',
  public_link_show_footer: 'YES',
  public_link_footer_text: 'Hookitup Solutions',
  public_link_footer_url: deploymentUrls.public_website_url,
}

export async function getEmailAndLinkStyleConfig(
  companyId: number,
  overrides?: Partial<EmailAndLinkStyleConfig>
): Promise<EmailAndLinkStyleConfig> {
  const keys = Object.keys(DEFAULT_EMAIL_LINK_STYLE)
  const res = await pool.query<{ option: string; value: string }>(
    `SELECT option, value FROM company_settings WHERE company_id = $1 AND option = ANY($2::text[])`,
    [companyId, keys]
  )
  const map: Record<string, string> = {}
  for (const r of res.rows) map[r.option] = r.value

  const style = {
    ...DEFAULT_EMAIL_LINK_STYLE,
    ...(map as Partial<EmailAndLinkStyleConfig>),
    ...(overrides || {}),
  }
  style.public_link_footer_url ||= deploymentUrls.public_website_url
  return style
}

export async function renderCompanyEmailHtml(params: {
  companyId: number
  bodyHtml: string
  buttonText?: string
  buttonUrl?: string
  showButton?: boolean
  overrides?: Partial<EmailAndLinkStyleConfig>
}): Promise<string> {
  const style = await getEmailAndLinkStyleConfig(params.companyId, params.overrides)
  const company = await queryOne<{ id: number; name: string }>('SELECT id, name FROM companies WHERE id = $1', [
    params.companyId,
  ])
  const logoMedia = await queryOne<{ id: number; file_name: string }>(
    `SELECT id, file_name FROM media WHERE model_type LIKE '%Company' AND model_id = $1 AND collection_name = 'logo' ORDER BY id DESC LIMIT 1`,
    [params.companyId]
  )

  const companyName = company?.name || 'Hookitup Solutions'
  const logoUrl = logoMedia
    ? `${env.appUrl}/storage/uploads/${logoMedia.id}/${encodeURIComponent(logoMedia.file_name)}`
    : null

  const primary = style.email_primary_color || '#5851D8'
  const bg = style.email_background_color || '#f8fafc'
  const radius = style.email_button_radius || '3px'
  const showLogo = style.email_show_logo !== 'NO'
  const showBtn = params.showButton !== false && Boolean(params.buttonUrl)
  const btnText = params.buttonText || 'View Document'
  const btnUrl = params.buttonUrl || '#'
  const footerText = style.email_footer_text || 'Hookitup Solutions'
  const footerUrl = style.email_footer_url || deploymentUrls.public_website_url

  const headerInner =
    showLogo && logoUrl
      ? `<img class="header-logo" src="${escapeHtml(logoUrl)}" alt="${escapeHtml(companyName)}" style="height:50px;max-width:100%;border:none;" />`
      : `<span style="font-weight:500;margin-left:4px;">${escapeHtml(companyName)}</span>`

  const ctaHtml = showBtn
    ? `<table class="action" align="center" width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:30px auto;padding:0;text-align:center;width:100%;">
        <tr>
          <td align="center">
            <table width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation">
              <tr>
                <td align="center">
                  <table border="0" cellpadding="0" cellspacing="0" role="presentation">
                    <tr>
                      <td>
                        <a href="${escapeHtml(btnUrl)}" class="button button-primary" target="_blank" style="border-radius:${escapeHtml(radius)};box-shadow:0 2px 3px rgba(0,0,0,0.16);color:#ffffff;display:inline-block;text-decoration:none;-webkit-text-size-adjust:none;background-color:${escapeHtml(primary)};border-top:10px solid ${escapeHtml(primary)};border-right:18px solid ${escapeHtml(primary)};border-bottom:10px solid ${escapeHtml(primary)};border-left:18px solid ${escapeHtml(primary)};font-size:15px;font-weight:500;">${escapeHtml(btnText)}</a>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>`
    : ''

  if (style.email_template_preset === 'modern_card') {
    return `<!DOCTYPE html>
<html>
<head><meta name="viewport" content="width=device-width, initial-scale=1.0" /><meta http-equiv="Content-Type" content="text/html; charset=UTF-8" /></head>
<body style="margin:0;padding:32px 12px;background-color:${escapeHtml(bg)};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#334155;">
  <table width="100%" cellpadding="0" cellspacing="0" role="presentation">
    <tr><td align="center">
      <table width="580" cellpadding="0" cellspacing="0" role="presentation" style="max-width:580px;width:100%;background:#ffffff;border-radius:16px;border:1px solid #e2e8f0;overflow:hidden;box-shadow:0 10px 25px rgba(15,23,42,0.06);">
        <tr><td style="height:6px;background:${escapeHtml(primary)};font-size:0;line-height:0;">&nbsp;</td></tr>
        <tr><td align="center" style="padding:28px 32px 12px;">${headerInner}</td></tr>
        <tr><td style="padding:16px 36px 28px;font-size:16px;line-height:1.6;color:#334155;text-align:center;">
          <div style="text-align:center;font-size:16px;color:#334155;">${params.bodyHtml}</div>
          ${ctaHtml}
        </td></tr>
      </table>
      <p style="margin:18px 0 0;font-size:12px;color:#94a3b8;text-align:center;">
        Powered by <a href="${escapeHtml(footerUrl)}" style="color:${escapeHtml(primary)};text-decoration:none;font-weight:600;">${escapeHtml(footerText)}</a>
      </p>
    </td></tr>
  </table>
</body>
</html>`
  }

  if (style.email_template_preset === 'branded_banner') {
    return `<!DOCTYPE html>
<html>
<head><meta name="viewport" content="width=device-width, initial-scale=1.0" /><meta http-equiv="Content-Type" content="text/html; charset=UTF-8" /></head>
<body style="margin:0;padding:28px 12px;background-color:${escapeHtml(bg)};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e293b;">
  <table width="100%" cellpadding="0" cellspacing="0" role="presentation">
    <tr><td align="center">
      <table width="580" cellpadding="0" cellspacing="0" role="presentation" style="max-width:580px;width:100%;background:#ffffff;border-radius:14px;border:1px solid #e2e8f0;overflow:hidden;">
        <tr><td align="center" style="padding:28px 32px;background:${escapeHtml(primary)};color:#ffffff;">
          ${showLogo && logoUrl ? `<div style="background:#ffffff;display:inline-block;padding:8px 16px;border-radius:10px;">${headerInner}</div>` : `<div style="font-size:22px;font-weight:700;color:#ffffff;">${escapeHtml(companyName)}</div>`}
        </td></tr>
        <tr><td style="padding:32px 36px;font-size:16px;line-height:1.65;color:#334155;text-align:center;">
          ${params.bodyHtml}
          ${ctaHtml}
        </td></tr>
      </table>
      <p style="margin:18px 0 0;font-size:12px;color:#94a3b8;text-align:center;">
        Powered by <a href="${escapeHtml(footerUrl)}" style="color:${escapeHtml(primary)};text-decoration:none;">${escapeHtml(footerText)}</a>
      </p>
    </td></tr>
  </table>
</body>
</html>`
  }

  if (style.email_template_preset === 'minimal_clean') {
    return `<!DOCTYPE html>
<html>
<head><meta name="viewport" content="width=device-width, initial-scale=1.0" /><meta http-equiv="Content-Type" content="text/html; charset=UTF-8" /></head>
<body style="margin:0;padding:32px 16px;background-color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1f2937;">
  <table width="100%" cellpadding="0" cellspacing="0" role="presentation">
    <tr><td align="center">
      <table width="540" cellpadding="0" cellspacing="0" role="presentation" style="max-width:540px;width:100%;border-top:3px solid ${escapeHtml(primary)};padding-top:24px;">
        <tr><td style="padding-bottom:18px;">${headerInner}</td></tr>
        <tr><td style="font-size:15px;line-height:1.65;color:#374151;">${params.bodyHtml}</td></tr>
        <tr><td>${ctaHtml}</td></tr>
        <tr><td style="padding-top:20px;border-top:1px solid #e5e7eb;font-size:12px;color:#9ca3af;">
          Powered by <a href="${escapeHtml(footerUrl)}" style="color:${escapeHtml(primary)};text-decoration:none;">${escapeHtml(footerText)}</a>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`
  }

  // Default: 'crater_classic' — exact match to Crater's vendor/mail/html/themes/default.css & layout.blade.php
  return `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html xmlns="http://www.w3.org/1999/xhtml">
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
  <style>
    body, body *:not(html):not(style):not(br):not(tr):not(code) {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif, 'Apple Color Emoji', 'Segoe UI Emoji', 'Segoe UI Symbol';
      box-sizing: border-box;
    }
    body { background-color: ${escapeHtml(bg)}; color: #74787e; height: 100%; line-height: 1.4; margin: 0; width: 100% !important; -webkit-text-size-adjust: none; word-break: break-word; }
    p { color: #3d4852; font-size: 16px; line-height: 1.5em; margin-top: 0; }
    a { color: #3869d4; }
    .subcopy p { text-align: center; font-size: 20px; }
    .header-logo { height: 50px; }
    .footer-link { text-decoration: none; color: ${escapeHtml(primary)}; }
    @media only screen and (max-width: 600px) {
      .inner-body { width: 100% !important; }
      .footer { width: 100% !important; }
    }
    @media only screen and (max-width: 500px) {
      .button { width: 100% !important; }
    }
  </style>
</head>
<body style="background-color:${escapeHtml(bg)};color:#74787e;height:100%;line-height:1.4;margin:0;width:100% !important;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table class="wrapper" width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background-color:${escapeHtml(bg)};margin:0;padding:0;width:100%;">
    <tr>
      <td align="center">
        <table class="content" width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:0;padding:0;width:100%;">
          <tr>
            <td class="header" style="padding:25px 0;text-align:center;color:#bbbfc3;font-size:25px;font-weight:400;text-transform:capitalize;text-decoration:none;text-shadow:0 1px 0 white;">
              ${headerInner}
            </td>
          </tr>
          <tr>
            <td class="body" width="100%" cellpadding="0" cellspacing="0" style="background-color:#ffffff;border-bottom:1px solid #edeff2;border-top:1px solid #edeff2;margin:0;padding:0;width:100%;">
              <table class="inner-body" align="center" width="570" cellpadding="0" cellspacing="0" role="presentation" style="background-color:#ffffff;margin:0 auto;padding:0;width:570px;">
                <tr>
                  <td class="content-cell" style="padding:35px;">
                    <table class="subcopy" width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin-top:0;padding-top:0;width:100%;">
                      <tr>
                        <td style="text-align:center;font-size:20px;color:#3d4852;line-height:1.5em;">
                          ${params.bodyHtml}
                          ${ctaHtml}
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td>
              <table class="footer" align="center" width="570" cellpadding="0" cellspacing="0" role="presentation" style="margin:0 auto;padding:0;text-align:center;width:570px;">
                <tr>
                  <td class="content-cell" align="center" style="padding:35px;">
                    <p style="color:#aeaeae;font-size:12px;text-align:center;margin:0;">
                      Powered by <a class="footer-link" href="${escapeHtml(footerUrl)}" style="text-decoration:none;color:${escapeHtml(primary)};">${escapeHtml(footerText)}</a>
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`
}
