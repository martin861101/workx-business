import { canViewAccess, effectiveAccess, visibleTaskRows } from './workstream-access.mjs';
import { pool } from './db.mjs';
import { sendChatMentionEmail, sendMilestoneCompletedEmail } from './mailer.mjs';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function cleanEmail(v) {
  const s = String(v || '').trim().toLowerCase();
  return EMAIL_RE.test(s) ? s : '';
}

export async function syncProjectTeamContacts(projectId, contacts = []) {
  const cleaned = [];
  const seen = new Set();
  for (const c of Array.isArray(contacts) ? contacts : []) {
    const extId = Number(c?.externalUserId ?? c?.id);
    if (!Number.isSafeInteger(extId) || extId < 1 || seen.has(extId)) continue;
    seen.add(extId);
    const name = String(c?.name || '').trim().slice(0, 120);
    if (!name) continue;
    const email = String(c?.email || '').trim().slice(0, 180);
    const roleLabel = String(c?.roleLabel || 'Team').trim().slice(0, 40) || 'Team';
    cleaned.push({ externalUserId: extId, name, email, roleLabel });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (cleaned.length === 0) {
      await client.query('DELETE FROM project_team_contacts WHERE project_id = $1', [projectId]);
    } else {
      const keepIds = cleaned.map(c => c.externalUserId);
      await client.query(
        'DELETE FROM project_team_contacts WHERE project_id = $1 AND NOT (external_user_id = ANY($2::int[]))',
        [projectId, keepIds]
      );
      for (const c of cleaned) {
        await client.query(
          `INSERT INTO project_team_contacts(project_id, external_user_id, name, email, role_label, updated_at)
           VALUES($1, $2, $3, $4, $5, NOW())
           ON CONFLICT (project_id, external_user_id) DO UPDATE
           SET name = EXCLUDED.name, email = EXCLUDED.email, role_label = EXCLUDED.role_label, updated_at = NOW()`,
          [projectId, c.externalUserId, c.name, c.email, c.roleLabel]
        );
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function getProjectParticipants(projectId, companyId, { includeEmails = false } = {}) {
  const [clientsRes, teamRes] = await Promise.all([
    pool.query(
      `SELECT u.id, u.username, u.display_name, u.email
       FROM project_client_members m
       JOIN users u ON u.id = m.user_id
       WHERE m.project_id = $1 AND u.company_id = $2 AND u.account_type = 'client' AND u.active = TRUE
         AND NOT (u.collaborator OR m.collaborator)
       ORDER BY u.display_name ASC, u.username ASC`,
      [projectId, companyId]
    ),
    pool.query(
      `SELECT external_user_id, name, email, role_label
       FROM project_team_contacts
       WHERE project_id = $1
       ORDER BY name ASC`,
      [projectId]
    ),
  ]);

  const out = [];
  const seenKeys = new Set();

  for (const t of teamRes.rows) {
    const key = `team:${t.external_user_id}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const email = cleanEmail(t.email);
    const handle = email
      ? email.split('@')[0]
      : t.name.toLowerCase().replace(/[^a-z0-9._-]+/g, '');
    const item = {
      key,
      name: t.name,
      handle,
      roleLabel: t.role_label || 'Team',
    };
    if (includeEmails) item.email = email;
    out.push(item);
  }

  for (const c of clientsRes.rows) {
    const key = `client:${c.id}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const email = cleanEmail(c.email) || cleanEmail(c.username);
    const item = {
      key,
      name: c.display_name || c.username,
      handle: c.username,
      roleLabel: 'Client',
    };
    if (includeEmails) item.email = email;
    out.push(item);
  }

  return out;
}

export async function resolveChatMentionsAndRefs({
  project,
  role,
  body = '',
  rawMentions = [],
  rawReferences = [],
}) {
  const participants = await getProjectParticipants(project.id, project.company_id, {
    includeEmails: true,
  });
  const byKey = new Map(participants.map(p => [p.key, p]));

  const matchedMap = new Map();
  if (Array.isArray(rawMentions)) {
    for (const m of rawMentions) {
      const k = typeof m === 'string' ? m : String(m?.key || '');
      if (k && byKey.has(k)) {
        matchedMap.set(k, byKey.get(k));
        continue;
      }
      const mName = typeof m === 'object' ? String(m?.name || '').trim().toLowerCase() : '';
      const mHandle = typeof m === 'object' ? String(m?.handle || '').trim().toLowerCase() : '';
      for (const p of participants) {
        if (
          (mHandle && p.handle.toLowerCase() === mHandle) ||
          (mName && p.name.toLowerCase() === mName)
        ) {
          matchedMap.set(p.key, p);
        }
      }
    }
  }

  // Also detect @handle or @Name inline inside the body text
  const lowerBody = String(body || '').toLowerCase();
  if (lowerBody.includes('@')) {
    for (const p of participants) {
      const needles = [
        `@${p.handle.toLowerCase()}`,
        `@${p.name.toLowerCase()}`,
      ].filter(n => n.length > 2);
      if (needles.some(n => lowerBody.includes(n))) {
        matchedMap.set(p.key, p);
      }
    }
  }

  const matchedParticipants = [...matchedMap.values()];
  const storedMentions = matchedParticipants.map(({ key, name, handle, roleLabel }) => ({
    key,
    name,
    handle,
    roleLabel,
  }));

  const recipientByEmail = new Map();
  for (const p of matchedParticipants) {
    if (p.email && !recipientByEmail.has(p.email)) {
      recipientByEmail.set(p.email, { email: p.email, name: p.name, roleLabel: p.roleLabel });
    }
  }
  const recipientTargets = [...recipientByEmail.values()];

  // Validate file & screenshot references against project ownership (and shared=true for client)
  const fileIds = [];
  const shotIds = [];
  for (const r of Array.isArray(rawReferences) ? rawReferences.slice(0, 12) : []) {
    const id = Number(r?.id);
    if (!Number.isSafeInteger(id) || id < 1) continue;
    if (r?.kind === 'file') fileIds.push(id);
    else if (r?.kind === 'screenshot') shotIds.push(id);
  }

  const storedReferences = [];
  if (fileIds.length > 0) {
    const fRes = await pool.query(
      `SELECT id, title, category, original_name, source_type, shared
       FROM project_files
       WHERE project_id = $1 AND id = ANY($2::int[])`,
      [project.id, [...new Set(fileIds)]]
    );
    for (const f of fRes.rows) {
      if (role !== 'owner' && !f.shared) continue;
      storedReferences.push({
        kind: 'file',
        id: f.id,
        title: f.title,
        category: f.category,
        originalName: f.original_name || '',
        sourceType: f.source_type,
      });
    }
  }
  if (shotIds.length > 0) {
    const sRes = await pool.query(
      `SELECT id, filename, original_name, caption
       FROM collab_screenshots
       WHERE project_id = $1 AND id = ANY($2::int[])`,
      [project.id, [...new Set(shotIds)]]
    );
    for (const s of sRes.rows) {
      storedReferences.push({
        kind: 'screenshot',
        id: s.id,
        title: s.caption || s.original_name || `Image #${s.id}`,
        originalName: s.original_name || '',
        filename: s.filename,
      });
    }
  }

  return { storedMentions, storedReferences, recipientTargets };
}

export async function dispatchMentionEmails({
  project,
  senderName,
  messageBody,
  portalUrl,
  recipientTargets = [],
  references = [],
}) {
  if (!recipientTargets.length) {
    return { recipients: [], emailSent: false, emailErrors: [], portalUrl };
  }
  let anySent = false;
  const emailErrors = [];
  for (const r of recipientTargets) {
    const res = await sendChatMentionEmail({
      company: project.company_id,
      to: r.email,
      recipientName: r.name,
      senderName,
      projectName: project.name,
      messageBody,
      portalUrl,
      references,
    });
    if (res.sent) anySent = true;
    else if (res.error) emailErrors.push(`${r.email}: ${res.error}`);
  }
  return {
    recipients: recipientTargets,
    emailSent: anySent,
    emailErrors,
    portalUrl,
  };
}

export async function notifyMilestoneCompleted({
  project,taskId,taskTitle,completedBy,portalUrl,
}) {
  // Read current grants before selecting recipients. End clients and external
  // collaborators get only progress counts and milestone titles they may see.
  const [liveRes,taskRes,clientRes] = await Promise.all([
    pool.query('SELECT collab_teams,contact_email FROM projects WHERE id=$1 AND company_id=$2',[project.id,project.company_id]),
    pool.query(`SELECT t.id,t.section_id,t.status,t.title,t.access,s.access AS section_access,s.name AS section_name
       FROM project_tasks t JOIN project_sections s ON s.id=t.section_id AND s.project_id=t.project_id WHERE t.project_id=$1`,[project.id]),
    pool.query(`SELECT u.id,u.email,u.username,(u.collaborator OR m.collaborator) AS collaborator FROM project_client_members m JOIN users u ON u.id=m.user_id
       WHERE m.project_id=$1 AND u.company_id=$2 AND u.account_type='client' AND u.active`,[project.id,project.company_id]),
  ]);
  const live=liveRes.rows[0];
  const task=taskRes.rows.find(t=>t.id===taskId);
  if(!live||!task||task.status!=='done') return {triggered:false,recipients:[],emailSent:false,emailErrors:[],portalUrl};
  const access=t=>effectiveAccess({access:t.section_access},t);
  function counts(tasks) {
    const section=tasks.filter(t=>t.section_id===task.section_id);
    const projectTotal=tasks.length,projectDone=tasks.filter(t=>t.status==='done').length;
    const sectionTotal=section.length,sectionDone=section.filter(t=>t.status==='done').length;
    return {projectTotal,projectDone,sectionTotal,sectionDone,sectionCompleted:sectionTotal>0&&sectionDone===sectionTotal,
      percentComplete:projectTotal?Math.round(projectDone/projectTotal*100):0};
  }
  const recipients=new Map();
  for(const row of clientRes.rows) {
    const user={id:row.id,role:'client',collaborator:row.collaborator};
    if(!canViewAccess(user,access(task),live.collab_teams)) continue;
    const email=cleanEmail(row.email)||cleanEmail(row.username);
    if(email) {
      const visible=visibleTaskRows(taskRes.rows,user,live.collab_teams);
      // If one address represents several accounts, send counts from the
      // intersection of their visible tasks rather than the broadest account.
      const previous=recipients.get(email);
      recipients.set(email,previous?previous.filter(t=>visible.some(v=>v.id===t.id)):visible);
    }
  }
  const contact=cleanEmail(live.contact_email);
  const scopedContact=clientRes.rows.some(row=>row.collaborator &&
    (cleanEmail(row.email)===contact || cleanEmail(row.username)===contact));
  if(contact && !scopedContact && access(task).clientVisible===true) {
    const visible=taskRes.rows.filter(t=>access(t).clientVisible===true);
    const previous=recipients.get(contact);
    recipients.set(contact,previous?previous.filter(t=>visible.some(v=>v.id===t.id)):visible);
  }
  let anySent=false;
  const emailErrors=[];
  for(const [to,visible] of recipients) {
    const res=await sendMilestoneCompletedEmail({company:project.company_id,to,projectName:project.name,businessName:project.business_name,
      sectionName:task.section_name,taskTitle:task.title,...counts(visible),completedBy,portalUrl});
    if(res.sent)anySent=true;
    else if(res.error)emailErrors.push(`${to}: ${res.error}`);
  }
  return {triggered:true,sectionName:task.section_name,taskTitle:task.title,...counts(taskRes.rows),
    completedBy,portalUrl,recipients:[...recipients.keys()],emailSent:anySent,emailErrors};
}
