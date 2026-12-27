import { visibleTaskRows } from './workstream-access.mjs';
import { pool, withTransaction } from './db.mjs';

export function normalizeEmail(v) {
  return String(v || '').trim().toLowerCase();
}

export function parseWorkxCustomerId(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 1) return null;
  return n;
}

export async function getClientProjects(userId, companyId, db = pool) {
  const res = await db.query(
    `SELECT p.id,p.slug,p.name,p.business_name,p.intro,p.logo_path,p.accent_color,
            p.status,p.created_at,p.updated_at,p.collab_teams,(u.collaborator OR m.collaborator) AS collaborator,
            (SELECT count(*)::int FROM project_files f WHERE f.project_id=p.id AND f.shared=TRUE) AS file_count,
            (SELECT count(*)::int FROM collab_messages msg WHERE msg.project_id=p.id) AS message_count
     FROM project_client_members m JOIN projects p ON p.id=m.project_id
     JOIN users u ON u.id=m.user_id AND u.company_id=p.company_id
     WHERE m.user_id=$1 AND p.company_id=$2 AND u.active AND u.account_type='client'
     ORDER BY CASE WHEN p.status='active' THEN 0 ELSE 1 END,p.updated_at DESC,p.created_at DESC`,
    [userId,companyId]
  );
  if(!res.rows.length) return [];
  const tasks=await db.query(
    'SELECT t.project_id,t.status,t.access,s.access AS section_access FROM project_tasks t JOIN project_sections s ON s.id=t.section_id AND s.project_id=t.project_id WHERE t.project_id=ANY($1::int[])',
    [res.rows.map(p=>p.id)]
  );
  return res.rows.map(p=>{
    const visible=visibleTaskRows(tasks.rows.filter(t=>t.project_id===p.id),{id:userId,role:'client',collaborator:p.collaborator},p.collab_teams);
    return {
      id:p.id,slug:p.slug,name:p.name,businessName:p.business_name,
      intro:p.collaborator?'':p.intro,logoPath:p.logo_path,accentColor:p.accent_color,
      status:p.status,collaborator:p.collaborator,createdAt:p.created_at,updatedAt:p.updated_at,
      stats:{totalTasks:visible.length,doneTasks:visible.filter(t=>t.status==='done').length,
        activeTasks:visible.filter(t=>t.status==='active').length,fileCount:p.collaborator?0:p.file_count,messageCount:p.collaborator?0:p.message_count}
    };
  });
}

export async function getClientProjectMembership(userId, projectId, companyId, db = pool) {
  const res = await db.query(
    `SELECT (u.collaborator OR m.collaborator) AS collaborator
     FROM project_client_members m
     JOIN projects p ON p.id = m.project_id
     JOIN users u ON u.id = m.user_id
     WHERE m.user_id = $1
       AND m.project_id = $2
       AND p.company_id = $3
       AND u.company_id = $3
       AND u.account_type = 'client'
       AND u.active = TRUE
     LIMIT 1`,
    [userId, projectId, companyId]
  );
  return res.rows[0] || null;
}

function mapClientSummary(u) {
  return {
    id: u.id,
    username: u.username,
    displayName: u.display_name || u.username,
    email: u.email || '',
    workxCustomerId: u.workx_customer_id ?? null,
  };
}

export async function linkClientsToProject({
  project,
  clientUserIds = [],
  autoMatch = true,
  workxCustomerId = null,
  contactEmail = null,
  db = pool,
}) {
  const companyId = project.company_id;
  const effectiveCustomerId = parseWorkxCustomerId(
    workxCustomerId !== undefined && workxCustomerId !== null
      ? workxCustomerId
      : project.workx_customer_id
  );
  const effectiveEmail = normalizeEmail(
    contactEmail !== undefined && contactEmail !== null ? contactEmail : project.contact_email
  );

  const cleanIds = Array.isArray(clientUserIds)
    ? [...new Set(clientUserIds.map(Number).filter(n => Number.isSafeInteger(n) && n > 0))]
    : [];

  const matchedMap = new Map();

  if (cleanIds.length > 0) {
    const explicitRes = await db.query(
      `SELECT id, username, display_name, email, workx_customer_id
       FROM users
       WHERE id = ANY($1::int[])
         AND company_id = $2
         AND account_type = 'client'
         AND NOT collaborator
         AND active = TRUE`,
      [cleanIds, companyId]
    );
    for (const u of explicitRes.rows) matchedMap.set(u.id, u);
  }

  if (autoMatch && (effectiveCustomerId != null || effectiveEmail !== '')) {
    const conds = [];
    const params = [companyId];
    if (effectiveCustomerId != null) {
      params.push(effectiveCustomerId);
      conds.push(`workx_customer_id = $${params.length}`);
    }
    if (effectiveEmail !== '') {
      params.push(effectiveEmail);
      const idx = params.length;
      conds.push(`(LOWER(TRIM(email)) = $${idx} OR LOWER(TRIM(username)) = $${idx})`);
    }
    if (conds.length > 0) {
      const autoRes = await db.query(
        `SELECT id, username, display_name, email, workx_customer_id
         FROM users
         WHERE company_id = $1
           AND account_type = 'client'
           AND NOT collaborator
           AND active = TRUE
           AND (${conds.join(' OR ')})`,
        params
      );
      for (const u of autoRes.rows) matchedMap.set(u.id, u);
    }
  }

  const targetUsers = [...matchedMap.values()];
  if (targetUsers.length === 0) {
    return { linkedUsers: [], newlyLinkedUsers: [] };
  }

  const targetIds = targetUsers.map(u => u.id);
  const insRes = await db.query(
    `INSERT INTO project_client_members (project_id, user_id)
     SELECT $1, unnest($2::int[])
     ON CONFLICT (project_id, user_id) DO NOTHING
     RETURNING user_id`,
    [project.id, targetIds]
  );
  const newlyLinkedSet = new Set(insRes.rows.map(r => r.user_id));

  await db.query(
    `UPDATE users
     SET project_id = $1
     WHERE id = ANY($2::int[]) AND project_id IS NULL`,
    [project.id, targetIds]
  );

  if (effectiveCustomerId != null) {
    await db.query(
      `UPDATE users
       SET workx_customer_id = $1
       WHERE id = ANY($2::int[]) AND workx_customer_id IS NULL`,
      [effectiveCustomerId, targetIds]
    );
    for (const u of targetUsers) {
      if (u.workx_customer_id == null) u.workx_customer_id = effectiveCustomerId;
    }
  }

  return {
    linkedUsers: targetUsers.map(mapClientSummary),
    newlyLinkedUsers: targetUsers.filter(u => newlyLinkedSet.has(u.id)).map(mapClientSummary),
  };
}

export async function linkClientToMatchingProjects({ user, companyId, db = pool }) {
  if (user.collaborator) return [];
  const customerId = parseWorkxCustomerId(user.workx_customer_id ?? user.workxCustomerId);
  const email = normalizeEmail(user.email);
  const username = normalizeEmail(user.username);
  const candidateEmails = [...new Set([email, username].filter(v => v && v.includes('@')))];

  const conds = [];
  const params = [companyId];
  if (customerId != null) {
    params.push(customerId);
    conds.push(`workx_customer_id = $${params.length}`);
  }
  if (candidateEmails.length > 0) {
    params.push(candidateEmails);
    conds.push(`(TRIM(contact_email) <> '' AND LOWER(TRIM(contact_email)) = ANY($${params.length}::text[]))`);
  }
  if (conds.length === 0) return [];

  const projRes = await db.query(
    `SELECT id, slug, name
     FROM projects
     WHERE company_id = $1 AND (${conds.join(' OR ')})`,
    params
  );
  if (projRes.rowCount === 0) return [];

  const projIds = projRes.rows.map(p => p.id);
  const insRes = await db.query(
    `INSERT INTO project_client_members (project_id, user_id)
     SELECT unnest($1::int[]), $2
     ON CONFLICT (project_id, user_id) DO NOTHING
     RETURNING project_id`,
    [projIds, user.id]
  );
  const newlyLinkedSet = new Set(insRes.rows.map(r => r.project_id));

  if (newlyLinkedSet.size > 0) {
    const firstPid = projRes.rows[0].id;
    await db.query(
      `UPDATE users SET project_id = $1 WHERE id = $2 AND project_id IS NULL`,
      [firstPid, user.id]
    );
  }

  return projRes.rows
    .filter(p => newlyLinkedSet.has(p.id))
    .map(p => ({ id: p.id, slug: p.slug, name: p.name }));
}

export async function autoLinkAllCompanyClients(companyId, db = pool) {
  const insRes = await db.query(
    `WITH inserted AS (
       INSERT INTO project_client_members (project_id, user_id)
       SELECT DISTINCT p.id, u.id
       FROM projects p
       JOIN users u
         ON u.company_id = p.company_id
        AND u.account_type = 'client'
        AND NOT u.collaborator
        AND u.active = TRUE
       WHERE p.company_id = $1
         AND (
           (p.workx_customer_id IS NOT NULL AND u.workx_customer_id = p.workx_customer_id)
           OR (
             TRIM(p.contact_email) <> ''
             AND (
               LOWER(TRIM(u.email)) = LOWER(TRIM(p.contact_email))
               OR LOWER(TRIM(u.username)) = LOWER(TRIM(p.contact_email))
             )
           )
         )
       ON CONFLICT (project_id, user_id) DO NOTHING
       RETURNING project_id, user_id
     )
     SELECT i.project_id, p.slug AS project_slug, p.name AS project_name,
            i.user_id, u.username, u.display_name, u.email
     FROM inserted i
     JOIN projects p ON p.id = i.project_id
     JOIN users u ON u.id = i.user_id
     ORDER BY p.name ASC, u.username ASC`,
    [companyId]
  );

  if (insRes.rowCount > 0) {
    await db.query(
      `UPDATE users u
       SET project_id = (
         SELECT m.project_id
         FROM project_client_members m
         WHERE m.user_id = u.id
         ORDER BY m.created_at ASC
         LIMIT 1
       )
       WHERE u.company_id = $1 AND u.account_type = 'client' AND u.project_id IS NULL`,
      [companyId]
    );
  }

  return {
    linksCreated: insRes.rowCount,
    links: insRes.rows.map(r => ({
      projectId: r.project_id,
      projectSlug: r.project_slug,
      projectName: r.project_name,
      userId: r.user_id,
      username: r.username,
      displayName: r.display_name || r.username,
      email: r.email || '',
    })),
  };
}

export async function unlinkClientFromProject(projectId, userId, companyId, db = pool) {
  const delRes = await db.query(
    `DELETE FROM project_client_members m
     USING projects p
     WHERE m.project_id = p.id
       AND m.project_id = $1
       AND m.user_id = $2
       AND p.company_id = $3`,
    [projectId, userId, companyId]
  );

  const remaining = await db.query(
    `SELECT m.project_id
     FROM project_client_members m
     JOIN projects p ON p.id = m.project_id
     WHERE m.user_id = $1 AND p.company_id = $2
     ORDER BY m.created_at ASC
     LIMIT 1`,
    [userId, companyId]
  );
  const nextProjectId = remaining.rowCount > 0 ? remaining.rows[0].project_id : null;

  await db.query(
    `UPDATE users
     SET project_id = $1
     WHERE id = $2 AND company_id = $3 AND account_type = 'client' AND project_id = $4`,
    [nextProjectId, userId, companyId, projectId]
  );

  return delRes.rowCount > 0;
}

export async function unlinkEndClientFromProject(projectId, userId, companyId) {
  return withTransaction(async db => {
    await db.query('SELECT id FROM projects WHERE id=$1 AND company_id=$2 FOR UPDATE', [projectId, companyId]);
    const scoped = await db.query(
      `SELECT 1 FROM project_client_members m JOIN users u ON u.id=m.user_id
       WHERE m.project_id=$1 AND u.id=$2 AND u.company_id=$3 AND (u.collaborator OR m.collaborator)`,
      [projectId, userId, companyId]
    );
    if (scoped.rowCount) return false;
    await unlinkClientFromProject(projectId, userId, companyId, db);
    return true;
  });
}

export async function listProjectClients(projectId, companyId, db = pool) {
  const res = await db.query(
    `SELECT u.id, u.username, u.display_name, u.email, u.active, u.workx_customer_id, u.created_at,
            m.created_at AS linked_at, m.collaborator,
            COALESCE(
              (SELECT json_agg(
                 json_build_object('id', p2.id, 'slug', p2.slug, 'name', p2.name, 'status', p2.status)
                 ORDER BY p2.name ASC
               )
               FROM project_client_members m2
               JOIN projects p2 ON p2.id = m2.project_id
               WHERE m2.user_id = u.id AND p2.company_id = $2),
              '[]'::json
            ) AS projects
     FROM project_client_members m
     JOIN users u ON u.id = m.user_id
     WHERE m.project_id = $1
       AND u.company_id = $2
       AND u.account_type = 'client' AND NOT u.collaborator
     ORDER BY m.created_at DESC, u.created_at DESC`,
    [projectId, companyId]
  );

  return res.rows.map(u => {
    const projects = Array.isArray(u.projects) ? u.projects : [];
    return {
      id: u.id,
      username: u.username,
      displayName: u.display_name || u.username,
      email: u.email || '',
      active: u.active,
      collaborator: u.collaborator,
      workxCustomerId: u.workx_customer_id ?? null,
      createdAt: u.created_at,
      linkedAt: u.linked_at,
      projectCount: projects.length,
      projects,
    };
  });
}

export async function listCompanyClients(companyId, db = pool) {
  const res = await db.query(
    `SELECT u.id, u.username, u.display_name, u.email, u.active, u.workx_customer_id, u.created_at,
            COALESCE(
              (SELECT json_agg(
                 json_build_object('id', p.id, 'slug', p.slug, 'name', p.name, 'status', p.status)
                 ORDER BY p.name ASC
               )
               FROM project_client_members m
               JOIN projects p ON p.id = m.project_id
               WHERE m.user_id = u.id AND p.company_id = $1),
              '[]'::json
            ) AS projects
     FROM users u
     WHERE u.company_id = $1
       AND u.account_type = 'client' AND NOT u.collaborator
     ORDER BY u.created_at DESC, u.id DESC`,
    [companyId]
  );

  return res.rows.map(u => {
    const projects = Array.isArray(u.projects) ? u.projects : [];
    return {
      id: u.id,
      username: u.username,
      displayName: u.display_name || u.username,
      email: u.email || '',
      active: u.active,
      workxCustomerId: u.workx_customer_id ?? null,
      createdAt: u.created_at,
      projectCount: projects.length,
      projects,
    };
  });
}
