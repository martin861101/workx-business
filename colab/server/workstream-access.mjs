// Resource-level policy for the standalone Colab portal. Workx API keys remain
// trusted internal actors; external collaborators authenticate as project users.
export const INTERNAL_ACCESS = Object.freeze({ clientVisible: false, memberIds: [], teamIds: [] });
export const LEGACY_ACCESS = Object.freeze({ clientVisible: true, memberIds: [], teamIds: [] });

export function effectiveAccess(section, task) {
  return task?.access ?? section?.access ?? LEGACY_ACCESS;
}

export function canViewAccess(user, access, teams = []) {
  if (user.role === 'owner') return true;
  if (!user.collaborator) return access.clientVisible === true;
  return (access.memberIds || []).includes(user.id) ||
    teams.some(t => (access.teamIds || []).includes(t.id) && t.memberIds.includes(user.id));
}

// Input rows contain the task override and its parent workstream policy.
export function visibleTaskRows(tasks, user, teams = []) {
  return tasks.filter(t => canViewAccess(user, effectiveAccess({access:t.section_access},t),teams));
}

export function filterWorkstreams(sections, user, teams = []) {
  if (user.role === 'owner') return sections;
  return sections.flatMap(section => {
    const visible = canViewAccess(user, effectiveAccess(section), teams);
    const tasks = section.tasks.filter(task => canViewAccess(user, effectiveAccess(section, task), teams))
      .map(({ access, ...task }) => ({
        ...task, canEdit: Boolean(user.collaborator),
        assignment: user.collaborator ? ((effectiveAccess(section, { access }).teamIds || []).length ? 'Team' : 'Individual') : 'Client',
      }));
    if (!visible && !tasks.length) return [];
    const { access, ...safeSection } = section;
    // A direct task grant does not expose private workstream descriptions.
    return [{ ...safeSection, intro: visible ? section.intro : '', tasks, canAddMilestone: visible, canEdit: Boolean(user.collaborator && visible) }];
  });
}

export function validateAccess(raw, users, teams) {
  if (!raw || typeof raw !== 'object' || typeof raw.clientVisible !== 'boolean' ||
      !Array.isArray(raw.memberIds) || !Array.isArray(raw.teamIds)) throw new Error('Invalid access policy.');
  const memberIds = [...new Set(raw.memberIds)];
  const teamIds = [...new Set(raw.teamIds)];
  if (memberIds.length > 100 || teamIds.length > 100 ||
      memberIds.some(id => !Number.isSafeInteger(id) || !users.some(u => u.id === id && u.active && u.collaborator)) ||
      teamIds.some(id => typeof id !== 'string' || !teams.some(t => t.id === id))) throw new Error('Select active collaborators and teams from this project.');
  return { clientVisible: raw.clientVisible, memberIds, teamIds };
}

export function validateTeams(raw, users) {
  if (!Array.isArray(raw) || raw.length > 50) throw new Error('Invalid teams.');
  const ids = new Set();
  return raw.map(t => {
    if (!t || typeof t.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(t.id) || ids.has(t.id) ||
        typeof t.name !== 'string' || !t.name.trim() || t.name.trim().length > 100 ||
        !Array.isArray(t.memberIds) || t.memberIds.length > 100 ||
        t.memberIds.some(id => !Number.isSafeInteger(id) || !users.some(u => u.id === id && u.collaborator && u.active))) throw new Error('Invalid team or collaborator.');
    ids.add(t.id);
    return { id:t.id, name:t.name.trim(), memberIds:[...new Set(t.memberIds)] };
  });
}

export async function hasAssignment(db, project, user) {
  const { rows } = await db.query(
    `SELECT s.access AS section_access, t.access
       FROM project_sections s
       LEFT JOIN project_tasks t ON t.section_id=s.id AND t.project_id=s.project_id
      WHERE s.project_id=$1`, [project.id]);
  return rows.some(row => {
    const section = { access: row.section_access };
    return canViewAccess(user, effectiveAccess(section), project.collab_teams)
      || canViewAccess(user, effectiveAccess(section, row), project.collab_teams);
  });
}

export async function taskAccess(db, project, user, taskId) {
  const r = await db.query(
    'SELECT t.*, s.access AS section_access FROM project_tasks t JOIN project_sections s ON s.id=t.section_id AND s.project_id=t.project_id WHERE t.project_id=$1 AND t.id=$2',
    [project.id, taskId]);
  const task = r.rows[0];
  if (!task || !canViewAccess(user, effectiveAccess({ access:task.section_access },task), project.collab_teams)) return null;
  return task;
}

export async function mutateWorkstream(db, project, user, method, subPath, body) {
  // All mutations and access changes serialize on this project row, so a grant
  // cannot be revoked mid-mutation. Check the live user again inside the lock.
  const locked = await db.query('SELECT * FROM projects WHERE id=$1 AND company_id=$2 FOR UPDATE', [project.id, user.companyId]);
  const current = locked.rows[0];
  const active = await db.query(`SELECT 1 FROM users u JOIN project_client_members m ON m.user_id=u.id
    WHERE u.id=$1 AND m.project_id=$2 AND u.company_id=$3 AND u.active
      AND (u.collaborator OR m.collaborator)=$4 AND u.account_type='client'`,
    [user.id, project.id, user.companyId, Boolean(user.collaborator)]);
  if (!current || !active.rowCount) return { code:403, error:'Access revoked.' };
  if (!user.collaborator && !(method === 'POST' && ['/milestones', '/subtasks'].includes(subPath))) {
    return { code:403, error:'Workstream permission required.' };
  }
  const match = subPath.match(/^\/subtasks\/(\d+)$/);
  const taskMatch = subPath.match(/^\/milestones\/(\d+)$/);
  const isCreate = method === 'POST' && subPath === '/subtasks';
  const isStatus = method === 'POST' && subPath === '/status';
  const isTaskCreate = method === 'POST' && subPath === '/milestones';
  const isTaskWrite = taskMatch && ['PATCH','DELETE'].includes(method);
  if (!isCreate && !isStatus && !isTaskCreate && !isTaskWrite && !(match && ['PATCH','DELETE'].includes(method))) return {code:403,error:'Workstream permission required.'};
  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  const detail = typeof body?.detail === 'string' ? body.detail.trim().slice(0,2000) : '';
  if (isTaskCreate) {
    const sectionId = Number(body.sectionId);
    if (!Number.isSafeInteger(sectionId)) return {code:400,error:'Invalid workstream.'};
    const section = (await db.query('SELECT * FROM project_sections WHERE id=$1 AND project_id=$2',[sectionId,project.id])).rows[0];
    if (!section || !canViewAccess(user,effectiveAccess(section),current.collab_teams)) return {code:403,error:'Workstream permission required.'};
    if (!title || title.length>200) return {code:400,error:'Enter a milestone title (1–200 characters).'};
    const created = (await db.query(`INSERT INTO project_tasks(project_id,section_id,title,detail,sort_order)
      VALUES($1,$2,$3,$4,(SELECT COALESCE(MAX(sort_order),-1)+1 FROM project_tasks WHERE section_id=$2)) RETURNING id`,[project.id,sectionId,title,detail])).rows[0];
    await db.query("INSERT INTO project_activity(project_id,task_id,role,author,kind,body) VALUES($1,$2,'client',$3,'scope',$4)",[project.id,created.id,user.displayName,'Added milestone: '+title]);
    return {code:201,saved:true};
  }
  let sub;
  if (match) sub = (await db.query('SELECT * FROM task_subtasks WHERE id=$1 AND project_id=$2',[Number(match[1]),project.id])).rows[0];
  const taskId = match ? sub?.task_id : taskMatch ? Number(taskMatch[1]) : Number(body.taskId);
  const task=Number.isSafeInteger(taskId) ? await taskAccess(db,current,user,taskId) : null;
  if (!task) return {code:403,error:'Milestone permission required.'};
  const audit = async (message,kind='subtask') => db.query("INSERT INTO project_activity(project_id,task_id,role,author,kind,body) VALUES($1,$2,'client',$3,$4,$5)",[project.id,taskId,user.displayName,kind,message]);
  if (isTaskWrite) {
    if (method==='DELETE') {
      // Preserve deletion attribution after cascade removes task activity.
      const deleted=(await db.query('DELETE FROM project_tasks WHERE id=$1 AND project_id=$2 RETURNING title',[taskId,project.id])).rows[0];
      await db.query('INSERT INTO project_audit(company_id,actor,action) VALUES($1,$2,$3)',[current.company_id,user.displayName,JSON.stringify({project:project.id,task:taskId,action:'milestone.deleted',title:deleted.title})]);
    } else {
      if (!title || title.length>200) return {code:400,error:'Enter a milestone title (1–200 characters).'};
      await db.query('UPDATE project_tasks SET title=$1,detail=$2,updated_at=NOW() WHERE id=$3 AND project_id=$4',[title,detail,taskId,project.id]);
      await audit('Edited milestone: '+title,'scope');
    }
  } else if (isStatus) {
    if (!['open','active','done'].includes(body.status)) return {code:400,error:'Invalid status.'};
    await db.query('UPDATE project_tasks SET status=$1,updated_at=NOW() WHERE id=$2 AND project_id=$3',[body.status,taskId,project.id]);
    await audit('Marked milestone as '+body.status+'.','status');
    if(body.status==='done' && task.status!=='done') return {code:200,saved:true,milestone:{id:taskId,title:task.title}};
  } else if (isCreate) {
    if (!title || title.length>240) return {code:400,error:'Enter a checklist item (1–240 characters).'};
    await db.query("INSERT INTO task_subtasks(project_id,task_id,title,role,author) VALUES($1,$2,$3,'client',$4)",[project.id,taskId,title,user.displayName]);
    await audit('Added checklist item: '+title);
  } else if (method==='DELETE') {
    await db.query('DELETE FROM task_subtasks WHERE id=$1 AND project_id=$2',[sub.id,project.id]);
    await audit('Removed checklist item: '+sub.title);
  } else {
    if (body.title !== undefined && (!title || title.length>240) || body.done !== undefined && typeof body.done !== 'boolean') return {code:400,error:'Invalid checklist update.'};
    const nextTitle = body.title === undefined ? sub.title : title;
    const done = body.done === undefined ? sub.done : body.done;
    await db.query('UPDATE task_subtasks SET title=$1,done=$2,updated_at=NOW() WHERE id=$3 AND project_id=$4',[nextTitle,done,sub.id,project.id]);
    await audit((done!==sub.done ? (done?'Completed: ':'Reopened: '):'Edited checklist item: ')+nextTitle);
  }
  return {code:200,saved:true};
}

// Scoped submissions belong to a single project member. Owners can review
// submissions, while regular clients see the project's shared library.
export function canReadSubmission(row, user) {
  if (user.role === 'owner') return true;
  if (user.collaborator) return row.contributor_id === user.id;
  return row.shared === true;
}
