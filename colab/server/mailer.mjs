import { integration,mailTransport } from './integrations.mjs';

export async function isSmtpConfigured(company) {
  const cfg=await integration(company);
  return Boolean(cfg.host && cfg.username && cfg.password);
}

function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

export async function sendCredentialInviteEmail({
  company,
  to,
  projectName,
  businessName,
  inviteUrl,
  usernames,
  expiresDays = 7,
}) {
  const cfg=await integration(company);
  if (!cfg.host || !cfg.username || !cfg.password) return {sent:false,configured:false,error:'Configure Colab mail in Settings.'};
  const transporter=mailTransport(cfg);
  const from=cfg.from || `Hookitup Colab <${cfg.username}>`;
  const userListHtml = usernames
    .map(
      u =>
        `<li style="margin:4px 0;color:#0f172a;font-weight:600;">${escHtml(u.displayName || u.username)} <span style="color:#64748b;font-weight:400;">(${escHtml(u.username)})</span></li>`
    )
    .join('');

  const subject = `Your Hookitup Colab login credentials — ${projectName}`;
  const text = [
    `Hello,`,
    ``,
    `You have been invited to collaborate on ${projectName}${businessName ? ` (${businessName})` : ''} in Hookitup Colab.`,
    ``,
    `Included accounts (${usernames.length}):`,
    ...usernames.map(u => `- ${u.displayName || u.username} (username: ${u.username})`),
    ``,
    `Open this secure one-time link to view and copy your login credentials:`,
    inviteUrl,
    ``,
    `IMPORTANT: For security, this link can only be viewed once and expires in ${expiresDays} days. Once saved, the same login unlocks all projects linked to your account.`,
    ``,
    `— Hookitup Solutions`,
  ].join('\n');

  const html = `
<!doctype html>
<html>
<body style="margin:0;padding:32px 16px;background:#f5f7fb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:32px;">
    <div style="margin-bottom:20px;">
      <img src="${escHtml(new URL(inviteUrl).origin + '/brand/colab-logo.png')}" alt="Hookitup Colab" style="height:38px;width:auto;display:block;" />
    </div>
    <h1 style="margin:0 0 10px;font-size:21px;line-height:1.3;color:#0f172a;">Your project workspace is ready</h1>
    <p style="margin:0 0 18px;font-size:14.5px;line-height:1.6;color:#475569;">
      You have been invited to track progress, tick off milestones, and collaborate on
      <strong style="color:#0f172a;">${escHtml(projectName)}</strong>${businessName ? ` for ${escHtml(businessName)}` : ''}.
    </p>
    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px 18px;margin-bottom:22px;">
      <div style="font-size:12px;font-weight:700;color:#64748b;margin-bottom:8px;">LOGIN ACCOUNTS INCLUDED (${usernames.length})</div>
      <ul style="margin:0;padding-left:18px;font-size:14px;">
        ${userListHtml}
      </ul>
    </div>
    <a href="${escHtml(inviteUrl)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;font-size:14.5px;padding:12px 22px;border-radius:10px;">
      View Login Credentials &rarr;
    </a>
    <p style="margin:20px 0 0;font-size:12.5px;line-height:1.55;color:#64748b;">
      <strong>One-time secure link:</strong> For your security, these credentials can only be viewed once and will expire after ${expiresDays} days. Please copy and save them immediately when revealed — the same login gives you access to all projects linked to your account.
    </p>
  </div>
</body>
</html>`;

  try {
    await transporter.sendMail({ from, to, subject, text, html });
    return { sent: true, configured: true, error: '' };
  } catch (err) {
    return {
      sent: false,
      configured: true,
      error: 'Failed to send SMTP email',
    };
  }
}

export async function sendProjectAccessGrantedEmail({
  company,
  to,
  projectName,
  businessName,
  portalUrl,
  usernames = [],
}) {
  const cfg = await integration(company);
  if (!cfg.host || !cfg.username || !cfg.password) {
    return { sent: false, configured: false, error: 'Configure Colab mail in Settings.' };
  }
  const transporter = mailTransport(cfg);
  const from = cfg.from || `Hookitup Colab <${cfg.username}>`;
  const cleanPortalUrl = String(portalUrl || '').trim() || 'https://colab.example.com/';
  let origin = 'https://colab.example.com';
  try {
    origin = new URL(cleanPortalUrl).origin;
  } catch {}

  const userListHtml = usernames
    .map(
      u =>
        `<li style="margin:4px 0;color:#0f172a;font-weight:600;">${escHtml(u.displayName || u.username)} <span style="color:#64748b;font-weight:400;">(${escHtml(u.username)})</span></li>`
    )
    .join('');

  const subject = `New project added to your Hookitup Colab workspace — ${projectName}`;
  const text = [
    `Hello,`,
    ``,
    `You have been granted access to ${projectName}${businessName ? ` (${businessName})` : ''} in Hookitup Colab.`,
    ``,
    ...(usernames.length > 0
      ? [
          `Sign in using your existing Hookitup Colab credentials:`,
          ...usernames.map(u => `- ${u.displayName || u.username} (username: ${u.username})`),
          ``,
        ]
      : [`Sign in using your existing Hookitup Colab credentials.`, ``]),
    `Open the client portal to select and view your projects:`,
    cleanPortalUrl,
    ``,
    `— Hookitup Solutions`,
  ].join('\n');

  const html = `
<!doctype html>
<html>
<body style="margin:0;padding:32px 16px;background:#f5f7fb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:32px;">
    <div style="margin-bottom:20px;">
      <img src="${escHtml(origin + '/brand/colab-logo.png')}" alt="Hookitup Colab" style="height:38px;width:auto;display:block;" />
    </div>
    <h1 style="margin:0 0 10px;font-size:21px;line-height:1.3;color:#0f172a;">New project added to your workspace</h1>
    <p style="margin:0 0 18px;font-size:14.5px;line-height:1.6;color:#475569;">
      You now have access to <strong style="color:#0f172a;">${escHtml(projectName)}</strong>${businessName ? ` for ${escHtml(businessName)}` : ''} in Hookitup Colab. Sign in with your existing login credentials to select and view your projects.
    </p>
    ${
      usernames.length > 0
        ? `<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px 18px;margin-bottom:22px;">
      <div style="font-size:12px;font-weight:700;color:#64748b;margin-bottom:8px;">EXISTING LOGIN${usernames.length === 1 ? '' : 'S'} LINKED</div>
      <ul style="margin:0;padding-left:18px;font-size:14px;">
        ${userListHtml}
      </ul>
    </div>`
        : ''
    }
    <a href="${escHtml(cleanPortalUrl)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;font-size:14.5px;padding:12px 22px;border-radius:10px;">
      Sign in to View Projects &rarr;
    </a>
    <p style="margin:20px 0 0;font-size:12.5px;line-height:1.55;color:#64748b;">
      No password change was made — continue using your default Hookitup Colab credentials.
    </p>
  </div>
</body>
</html>`;

  try {
    await transporter.sendMail({ from, to, subject, text, html });
    return { sent: true, configured: true, error: '' };
  } catch (err) {
    return {
      sent: false,
      configured: true,
      error: 'Failed to send SMTP email',
    };
  }
}

export async function sendChatMentionEmail({
  company,
  to,
  recipientName = '',
  senderName = 'A team member',
  projectName,
  messageBody = '',
  portalUrl = '',
  references = [],
}) {
  const cfg = await integration(company);
  if (!cfg.host || !cfg.username || !cfg.password) {
    return { sent: false, configured: false, error: 'Configure Colab mail in Settings.' };
  }
  const transporter = mailTransport(cfg);
  const from = cfg.from || `Hookitup Colab <${cfg.username}>`;
  const cleanPortalUrl = String(portalUrl || '').trim() || 'https://colab.example.com/';
  let origin = 'https://colab.example.com';
  try {
    origin = new URL(cleanPortalUrl).origin;
  } catch {}

  const refs = Array.isArray(references) ? references : [];
  const refsHtml =
    refs.length > 0
      ? `<div style="margin:14px 0 0;padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:#64748b;margin-bottom:6px;">Referenced Files &amp; Images</div>
          <ul style="margin:0;padding-left:18px;font-size:13px;color:#0f172a;">
            ${refs.map(r => `<li style="margin:3px 0;">${escHtml(r.title || r.originalName || 'Attachment')} <span style="color:#64748b;">(${r.kind === 'screenshot' ? 'Image' : 'File'})</span></li>`).join('')}
          </ul>
        </div>`
      : '';

  const subject = `${senderName} mentioned you in ${projectName} — Hookitup Colab`;
  const text = [
    `Hello${recipientName ? ` ${recipientName}` : ''},`,
    ``,
    `${senderName} mentioned you in ${projectName}:`,
    ``,
    messageBody || '(Shared a reference in team chat)',
    ...(refs.length > 0
      ? ['', 'Referenced files/images:', ...refs.map(r => `- ${r.title || r.originalName} (${r.kind})`)]
      : []),
    ``,
    `Open workspace: ${cleanPortalUrl}`,
    ``,
    `— Hookitup Colab`,
  ].join('\n');

  const html = `
<!doctype html>
<html>
<body style="margin:0;padding:32px 16px;background:#f5f7fb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:32px;">
    <div style="margin-bottom:18px;">
      <img src="${escHtml(origin + '/brand/colab-logo.png')}" alt="Hookitup Colab" style="height:36px;width:auto;display:block;" />
    </div>
    <h1 style="margin:0 0 8px;font-size:20px;line-height:1.3;color:#0f172a;">You were mentioned in ${escHtml(projectName)}</h1>
    <p style="margin:0 0 16px;font-size:14px;color:#475569;">
      <strong style="color:#0f172a;">${escHtml(senderName)}</strong> tagged you in team chat:
    </p>
    <div style="background:#f8fafc;border-left:4px solid #4f46e5;border-radius:8px;padding:14px 16px;font-size:14px;line-height:1.6;color:#0f172a;white-space:pre-wrap;">${escHtml(messageBody || 'Shared a file/image reference')}</div>
    ${refsHtml}
    <div style="margin-top:22px;">
      <a href="${escHtml(cleanPortalUrl)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 20px;border-radius:10px;">
        Open Project Chat &rarr;
      </a>
    </div>
  </div>
</body>
</html>`;

  try {
    await transporter.sendMail({ from, to, subject, text, html });
    return { sent: true, configured: true, error: '' };
  } catch {
    return { sent: false, configured: true, error: 'Failed to send mention email' };
  }
}

export async function sendMilestoneCompletedEmail({
  company,
  to,
  projectName,
  businessName = '',
  sectionName = '',
  taskTitle = '',
  sectionCompleted = false,
  sectionDone = 0,
  sectionTotal = 0,
  projectDone = 0,
  projectTotal = 0,
  percentComplete = 0,
  completedBy = 'Your delivery team',
  portalUrl = '',
}) {
  const cfg = await integration(company);
  if (!cfg.host || !cfg.username || !cfg.password) {
    return { sent: false, configured: false, error: 'Configure Colab mail in Settings.' };
  }
  const transporter = mailTransport(cfg);
  const from = cfg.from || `Hookitup Colab <${cfg.username}>`;
  const cleanPortalUrl = String(portalUrl || '').trim() || 'https://colab.example.com/';
  let origin = 'https://colab.example.com';
  try {
    origin = new URL(cleanPortalUrl).origin;
  } catch {}

  const subject = sectionCompleted
    ? `Milestone completed: ${sectionName} — ${projectName}`
    : `Progress update: "${taskTitle}" completed — ${projectName}`;

  const headline = sectionCompleted
    ? `Milestone complete: ${sectionName}`
    : `Checklist milestone completed`;

  const text = [
    `Hello,`,
    ``,
    sectionCompleted
      ? `Great news! The milestone "${sectionName}" (${sectionDone}/${sectionTotal} items) has been completed on ${projectName}${businessName ? ` (${businessName})` : ''}.`
      : `An item has been completed on ${projectName}${businessName ? ` (${businessName})` : ''}:`,
    ``,
    `Completed item: ${taskTitle}`,
    ...(sectionName ? [`Workstream / Milestone: ${sectionName} (${sectionDone}/${sectionTotal} done)`] : []),
    `Overall project progress: ${percentComplete}% (${projectDone}/${projectTotal} completed)`,
    `Updated by: ${completedBy}`,
    ``,
    `View live progress: ${cleanPortalUrl}`,
    ``,
    `— Hookitup Solutions`,
  ].join('\n');

  const pctWidth = Math.max(0, Math.min(100, Number(percentComplete) || 0));
  const html = `
<!doctype html>
<html>
<body style="margin:0;padding:32px 16px;background:#f5f7fb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:32px;">
    <div style="margin-bottom:18px;">
      <img src="${escHtml(origin + '/brand/colab-logo.png')}" alt="Hookitup Colab" style="height:36px;width:auto;display:block;" />
    </div>
    <div style="display:inline-block;padding:4px 10px;border-radius:99px;background:#e6f6f2;color:#0e6b5c;font-size:11px;font-weight:700;text-transform:uppercase;margin-bottom:10px;">
      ${sectionCompleted ? 'Milestone Phase 100% Complete' : 'Milestone Update'}
    </div>
    <h1 style="margin:0 0 8px;font-size:20px;line-height:1.3;color:#0f172a;">${escHtml(headline)}</h1>
    <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#475569;">
      <strong style="color:#0f172a;">${escHtml(completedBy)}</strong> marked <strong style="color:#0f172a;">${escHtml(taskTitle)}</strong> as completed on <strong style="color:#0f172a;">${escHtml(projectName)}</strong>.
    </p>
    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:16px 18px;margin-bottom:22px;">
      <div style="display:flex;justify-content:space-between;font-size:12px;font-weight:700;color:#475569;margin-bottom:8px;">
        <span>Overall Project Progress</span>
        <span style="color:#0e6b5c;">${pctWidth}% (${projectDone}/${projectTotal})</span>
      </div>
      <div style="height:8px;background:#e2e8f0;border-radius:99px;overflow:hidden;">
        <div style="height:8px;width:${pctWidth}%;background:#128a77;border-radius:99px;"></div>
      </div>
      ${sectionName ? `<div style="margin-top:10px;font-size:12px;color:#64748b;">Section: <strong>${escHtml(sectionName)}</strong> (${sectionDone}/${sectionTotal} completed)</div>` : ''}
    </div>
    <a href="${escHtml(cleanPortalUrl)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 20px;border-radius:10px;">
      View Project Progress &rarr;
    </a>
  </div>
</body>
</html>`;

  try {
    await transporter.sendMail({ from, to, subject, text, html });
    return { sent: true, configured: true, error: '' };
  } catch {
    return { sent: false, configured: true, error: 'Failed to send milestone email' };
  }
}
