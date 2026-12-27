import { existsSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { ensureSchema, pool, withTransaction } from './db.mjs';
import { hashPassword } from './crypto.mjs';

const rootDir = fileURLToPath(new URL('../', import.meta.url));

export async function runMigration() {
  await ensureSchema();

  // Never recreate revoked users or deleted projects when a populated installation restarts.
  const existing = await pool.query('SELECT 1 FROM users LIMIT 1');
  if (existing.rowCount) return;

  // 1. Seed developer accounts only on an empty installation.
  const devDefs = [
    { username: 'owner', displayName: 'Owner', env: 'OWNER_PASSWORD' },
    { username: 'editor', displayName: 'Editor', env: 'EDITOR_PASSWORD' },
  ];

  for (const { env } of devDefs) {
    if (!(process.env[env]?.length >= 12)) {
      throw new Error(`Missing ${env} (must be at least 12 characters).`);
    }
  }
  for (const d of devDefs) {
    const pw = process.env[d.env];
    const existing = await pool.query('SELECT id FROM users WHERE username = $1', [d.username]);
    if (existing.rowCount === 0) {
      await pool.query(
        `INSERT INTO users(username, display_name, email, password_hash, account_type, project_id, role)
         VALUES($1, $2, '', $3, 'developer', NULL, 'owner')`,
        [d.username, d.displayName, hashPassword(pw)]
      );
    }
  }

  // 2. Migrate Connected Reporting project from plan.json + data/status.sqlite (idempotent)
  const existingProject = await pool.query(
    'SELECT id FROM projects WHERE slug = $1',
    ['connected-reporting']
  );

  let projectId;
  if (existingProject.rowCount === 0) {
    const planPath = path.join(rootDir, 'plan.json');
    const plan = JSON.parse(readFileSync(planPath, 'utf8'));
    const sqlitePath = path.join(rootDir, 'data', 'status.sqlite');
    const hasSqlite = existsSync(sqlitePath);
    const sdb = hasSqlite ? new DatabaseSync(sqlitePath, { open: true, readOnly: true }) : null;

    const sqliteStatuses = new Map();
    if (sdb) {
      for (const r of sdb.prepare('SELECT id, status FROM tasks').all()) {
        sqliteStatuses.set(r.id, r.status);
      }
    }

    const logoPath = existsSync(path.join(rootDir, 'clients', 'connected-reporting', 'logo.png'))
      ? '/client-assets/connected-reporting/logo.png'
      : '';

    projectId = await withTransaction(async client => {
      const pRes = await client.query(
        `INSERT INTO projects(slug, name, business_name, contact_email, intro, logo_path, accent_color, references_json)
         VALUES($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id`,
        [
          'connected-reporting',
          'Connected Reporting',
          'Connected Paediatrics',
          '',
          plan.intro || '',
          logoPath,
          '#1E408A',
          JSON.stringify(plan.references || []),
        ]
      );
      const pid = pRes.rows[0].id;

      const legacyToTaskId = new Map();
      let secOrder = 0;
      for (const sec of plan.sections || []) {
        const sRes = await client.query(
          `INSERT INTO project_sections(project_id, name, group_name, intro, sort_order, access)
           VALUES($1, $2, $3, $4, $5, '{"clientVisible":true,"memberIds":[],"teamIds":[]}'::jsonb)
           RETURNING id`,
          [pid, sec.name, sec.group || 'General', sec.intro || '', secOrder++]
        );
        const sid = sRes.rows[0].id;

        let taskOrder = 0;
        for (const t of sec.tasks || []) {
          const st = sqliteStatuses.get(t.id) || t.initial || 'open';
          const tRes = await client.query(
            `INSERT INTO project_tasks(project_id, section_id, legacy_key, title, detail, status, sort_order)
             VALUES($1, $2, $3, $4, $5, $6, $7)
             RETURNING id`,
            [pid, sid, t.id, t.title, t.detail || '', st, taskOrder++]
          );
          legacyToTaskId.set(t.id, tRes.rows[0].id);
        }
      }

      if (sdb) {
        const tables = new Set(
          sdb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name)
        );

        if (tables.has('subtasks')) {
          for (const st of sdb.prepare('SELECT * FROM subtasks ORDER BY id ASC').all()) {
            const tid = legacyToTaskId.get(st.task);
            if (!tid) continue;
            await client.query(
              `INSERT INTO task_subtasks(project_id, task_id, title, done, role, author, created_at, updated_at)
               VALUES($1, $2, $3, $4, $5, $6, $7, $8)`,
              [
                pid,
                tid,
                st.title,
                Boolean(st.done),
                st.role === 'owner' ? 'owner' : 'client',
                st.author || '',
                st.created_at || new Date().toISOString(),
                st.updated_at || new Date().toISOString(),
              ]
            );
          }
        }

        const msgIdMap = new Map();
        if (tables.has('collab_messages')) {
          for (const m of sdb.prepare('SELECT * FROM collab_messages ORDER BY id ASC').all()) {
            const mRes = await client.query(
              `INSERT INTO collab_messages(project_id, role, author, body, link_url, link_title, created_at)
               VALUES($1, $2, $3, $4, $5, $6, $7)
               RETURNING id`,
              [
                pid,
                m.role === 'owner' ? 'owner' : 'client',
                m.author || '',
                m.body || '',
                m.link_url || '',
                m.link_title || '',
                m.created_at || new Date().toISOString(),
              ]
            );
            msgIdMap.set(m.id, mRes.rows[0].id);
          }
        }

        if (tables.has('collab_links')) {
          for (const l of sdb.prepare('SELECT * FROM collab_links ORDER BY id ASC').all()) {
            await client.query(
              `INSERT INTO collab_links(project_id, title, url, category, note, role, author, created_at)
               VALUES($1, $2, $3, $4, $5, $6, $7, $8)`,
              [
                pid,
                l.title,
                l.url,
                l.category || 'General',
                l.note || '',
                l.role === 'owner' ? 'owner' : 'client',
                l.author || '',
                l.created_at || new Date().toISOString(),
              ]
            );
          }
        }

        if (tables.has('collab_screenshots')) {
          for (const s of sdb.prepare('SELECT * FROM collab_screenshots ORDER BY id ASC').all()) {
            await client.query(
              `INSERT INTO collab_screenshots(project_id, filename, original_name, mime_type, size_bytes, caption, message_id, role, author, created_at)
               VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
               ON CONFLICT (filename) DO NOTHING`,
              [
                pid,
                s.filename,
                s.original_name,
                s.mime_type,
                s.size_bytes,
                s.caption || '',
                s.message_id != null ? msgIdMap.get(s.message_id) || null : null,
                s.role === 'owner' ? 'owner' : 'client',
                s.author || '',
                s.created_at || new Date().toISOString(),
              ]
            );
          }
        }

        if (tables.has('activity')) {
          for (const a of sdb.prepare('SELECT * FROM activity ORDER BY id ASC').all()) {
            const tid = a.task && a.task !== 'collab' ? legacyToTaskId.get(a.task) || null : null;
            const kind = a.kind || (String(a.body || '').startsWith('Set status') ? 'status' : 'comment');
            await client.query(
              `INSERT INTO project_activity(project_id, task_id, role, author, kind, body, created_at)
               VALUES($1, $2, $3, $4, $5, $6, $7)`,
              [
                pid,
                tid,
                a.role === 'owner' ? 'owner' : 'client',
                a.author || '',
                kind,
                a.body || '',
                a.date || new Date().toISOString(),
              ]
            );
          }
        }

        sdb.close();
      }

      return pid;
    });
    console.log(`Migrated Connected Reporting project (id=${projectId}) into PostgreSQL.`);
  } else {
    projectId = existingProject.rows[0].id;
  }

  // 3. Seed existing Connected Reporting client users (client, Mike, Nicky) from .env if not present
  const clientDefs = [
    { username: 'client', displayName: 'Client', env: 'CLIENT_PASSWORD' },
    { username: 'mike', displayName: 'Mike', env: 'MIKE_PASSWORD' },
    { username: 'nicky', displayName: 'Nicky', env: 'NICKY_PASSWORD' },
  ];

  for (const c of clientDefs) {
    const pw = process.env[c.env];
    if (!pw || pw.length < 12) continue;
    const existing = await pool.query('SELECT id FROM users WHERE username = $1', [c.username]);
    if (existing.rowCount === 0) {
      await pool.query(
        `INSERT INTO users(username, display_name, email, password_hash, account_type, project_id, role)
         VALUES($1, $2, '', $3, 'client', $4, 'client')`,
        [c.username, c.displayName, hashPassword(pw), projectId]
      );
    }
  }
}

// Allow running directly via `npm run migrate`
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runMigration()
    .then(async () => {
      console.log('Migration complete.');
      await pool.end();
    })
    .catch(async err => {
      console.error('Migration failed:', err);
      await pool.end();
      process.exit(1);
    });
}
