import pg from 'pg';

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is required in .env');
}

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 12,
});

export async function query(text, params) {
  return pool.query(text, params);
}

export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function ensureSchema() {
  const company = Number(process.env.COLAB_COMPANY_ID);
  if (!Number.isSafeInteger(company) || company < 1) throw new Error('Set COLAB_COMPANY_ID to the reviewed legacy company');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS projects (
      id SERIAL PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      business_name TEXT NOT NULL DEFAULT '',
      contact_email TEXT NOT NULL DEFAULT '',
      intro TEXT NOT NULL DEFAULT '',
      logo_path TEXT NOT NULL DEFAULT '',
      accent_color TEXT NOT NULL DEFAULT '#4F46E5',
      references_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL,
      account_type TEXT NOT NULL CHECK (account_type IN ('developer', 'client')),
      project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
      role TEXT NOT NULL DEFAULT 'client' CHECK (role IN ('owner', 'client')),
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS credential_invites (
      id SERIAL PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      recipient_email TEXT NOT NULL,
      encrypted_payload TEXT NOT NULL,
      created_by TEXT NOT NULL DEFAULT '',
      viewed_at TIMESTAMPTZ,
      expires_at TIMESTAMPTZ NOT NULL,
      email_sent BOOLEAN NOT NULL DEFAULT FALSE,
      email_error TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS project_sections (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      group_name TEXT NOT NULL DEFAULT 'General',
      intro TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS project_tasks (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      section_id INTEGER NOT NULL REFERENCES project_sections(id) ON DELETE CASCADE,
      legacy_key TEXT,
      title TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'active', 'done')),
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS task_subtasks (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      task_id INTEGER NOT NULL REFERENCES project_tasks(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      done BOOLEAN NOT NULL DEFAULT FALSE,
      role TEXT NOT NULL CHECK (role IN ('owner', 'client')),
      author TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS project_activity (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      task_id INTEGER REFERENCES project_tasks(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('owner', 'client')),
      author TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'comment',
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS collab_messages (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('owner', 'client')),
      author TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      link_url TEXT NOT NULL DEFAULT '',
      link_title TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS collab_links (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      url TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      note TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL CHECK (role IN ('owner', 'client')),
      author TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS collab_screenshots (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      filename TEXT NOT NULL UNIQUE,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      caption TEXT NOT NULL DEFAULT '',
      message_id INTEGER REFERENCES collab_messages(id) ON DELETE SET NULL,
      role TEXT NOT NULL CHECK (role IN ('owner', 'client')),
      author TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS project_files (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source_type TEXT NOT NULL DEFAULT 'upload' CHECK (source_type IN ('upload', 'external')),
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'General',
      filename TEXT UNIQUE,
      original_name TEXT NOT NULL DEFAULT '',
      mime_type TEXT NOT NULL DEFAULT '',
      file_ext TEXT NOT NULL DEFAULT '',
      size_bytes INTEGER NOT NULL DEFAULT 0,
      external_url TEXT NOT NULL DEFAULT '',
      provider TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL CHECK (role IN ('owner', 'client')),
      author TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS api_keys (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      key_prefix TEXT NOT NULL,
      key_hash TEXT NOT NULL UNIQUE,
      scopes TEXT[] NOT NULL DEFAULT ARRAY['read', 'write'],
      project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
      created_by TEXT NOT NULL DEFAULT '',
      last_used_at TIMESTAMPTZ,
      expires_at TIMESTAMPTZ,
      revoked BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE projects ADD COLUMN IF NOT EXISTS company_id INTEGER NOT NULL DEFAULT ${company};
    ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS company_id INTEGER NOT NULL DEFAULT ${company};
    ALTER TABLE users ADD COLUMN IF NOT EXISTS company_id INTEGER NOT NULL DEFAULT ${company};
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS client_upload BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS client_comment BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE project_files ADD COLUMN IF NOT EXISTS object_key TEXT UNIQUE;
    -- Existing workspace files were shared with that project's customers.
    ALTER TABLE project_files ADD COLUMN IF NOT EXISTS shared BOOLEAN NOT NULL DEFAULT true;
    ALTER TABLE project_files ALTER COLUMN shared SET DEFAULT false;
    CREATE TABLE IF NOT EXISTS project_staff(
      project_id INTEGER REFERENCES projects ON DELETE CASCADE,
      membership_id BIGINT NOT NULL, PRIMARY KEY(project_id,membership_id)
    );
    CREATE TABLE IF NOT EXISTS company_integrations(
      company_id INTEGER PRIMARY KEY, credentials BYTEA NOT NULL, updated_at TIMESTAMPTZ DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS project_storage(
      company_id INTEGER PRIMARY KEY, account TEXT NOT NULL, bucket TEXT NOT NULL,
      credentials BYTEA, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS project_audit(
      company_id INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT now()
    );
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS workx_customer_id INTEGER;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS workx_customer_id INTEGER;
    CREATE TABLE IF NOT EXISTS project_client_members (
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (project_id, user_id)
    );
    ALTER TABLE project_client_members ADD COLUMN IF NOT EXISTS collaborator BOOLEAN NOT NULL DEFAULT false;
    DO $$
    DECLARE
      deltype "char";
    BEGIN
      SELECT confdeltype INTO deltype
      FROM pg_constraint
      WHERE conname = 'users_project_id_fkey' AND conrelid = 'users'::regclass;
      IF deltype IS NOT NULL AND deltype <> 'n' THEN
        ALTER TABLE users DROP CONSTRAINT users_project_id_fkey;
        ALTER TABLE users ADD CONSTRAINT users_project_id_fkey
          FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL;
      END IF;
    END $$;
    INSERT INTO project_client_members (project_id, user_id, created_at)
    SELECT u.project_id, u.id, COALESCE(u.created_at, NOW())
    FROM users u
    JOIN projects p ON p.id = u.project_id AND p.company_id = u.company_id
    WHERE u.account_type = 'client' AND u.project_id IS NOT NULL
    ON CONFLICT (project_id, user_id) DO NOTHING;
    CREATE TABLE IF NOT EXISTS project_folders (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      parent_id INTEGER REFERENCES project_folders(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      description TEXT NOT NULL DEFAULT '',
      shared BOOLEAN NOT NULL DEFAULT FALSE,
      role TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner', 'client')),
      author TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE project_files ADD COLUMN IF NOT EXISTS contributor_id INTEGER;
    ALTER TABLE project_folders ADD COLUMN IF NOT EXISTS contributor_id INTEGER;
    ALTER TABLE project_files ADD COLUMN IF NOT EXISTS folder_id INTEGER REFERENCES project_folders(id) ON DELETE SET NULL;
    ALTER TABLE collab_messages ADD COLUMN IF NOT EXISTS mentions_json JSONB NOT NULL DEFAULT '[]'::jsonb;
    ALTER TABLE collab_messages ADD COLUMN IF NOT EXISTS references_json JSONB NOT NULL DEFAULT '[]'::jsonb;
    CREATE TABLE IF NOT EXISTS project_team_contacts (
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      external_user_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      role_label TEXT NOT NULL DEFAULT 'Team',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (project_id, external_user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_folders_project ON project_folders(project_id, parent_id);
    CREATE INDEX IF NOT EXISTS idx_files_folder ON project_files(folder_id);
    CREATE INDEX IF NOT EXISTS idx_team_contacts_project ON project_team_contacts(project_id);
    CREATE INDEX IF NOT EXISTS idx_project_client_members_user ON project_client_members(user_id);
    CREATE INDEX IF NOT EXISTS idx_project_client_members_project ON project_client_members(project_id);
    CREATE INDEX IF NOT EXISTS idx_projects_workx_customer ON projects(company_id, workx_customer_id);
    CREATE INDEX IF NOT EXISTS idx_users_workx_customer ON users(company_id, workx_customer_id);
    -- Existing client-visible workstreams remain visible after migration; newly
    -- created workstreams default to internal until explicitly granted.
    ALTER TABLE project_sections ADD COLUMN IF NOT EXISTS access JSONB NOT NULL DEFAULT '{"clientVisible":true,"memberIds":[],"teamIds":[]}';
    ALTER TABLE project_sections ALTER COLUMN access SET DEFAULT '{"clientVisible":false,"memberIds":[],"teamIds":[]}';
    ALTER TABLE project_tasks ADD COLUMN IF NOT EXISTS access JSONB;
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS collab_teams JSONB NOT NULL DEFAULT '[]';
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS owner_name TEXT NOT NULL DEFAULT '';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS collaborator BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar TEXT NOT NULL DEFAULT '';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 0;
    CREATE INDEX IF NOT EXISTS idx_users_project ON users(project_id);
    CREATE INDEX IF NOT EXISTS idx_sections_project ON project_sections(project_id, sort_order);
    CREATE INDEX IF NOT EXISTS idx_tasks_project ON project_tasks(project_id, section_id, sort_order);
    CREATE INDEX IF NOT EXISTS idx_subtasks_task ON task_subtasks(task_id);
    CREATE INDEX IF NOT EXISTS idx_activity_project ON project_activity(project_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_messages_project ON collab_messages(project_id, id ASC);
    CREATE INDEX IF NOT EXISTS idx_links_project ON collab_links(project_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_screenshots_project ON collab_screenshots(project_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_files_project ON project_files(project_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_api_keys_hash ON api_keys(key_hash);
    CREATE INDEX IF NOT EXISTS idx_api_keys_project ON api_keys(project_id);
  `);
}
