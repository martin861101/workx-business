CREATE TABLE workx_files (
  id UUID PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  parent UUID REFERENCES workx_files(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  object_id UUID,
  bytes INTEGER NOT NULL DEFAULT 0,
  token UUID UNIQUE,
  updated TIMESTAMPTZ(3) NOT NULL DEFAULT now()
);
CREATE INDEX workx_files_folder ON workx_files(company_id,parent);
CREATE UNIQUE INDEX workx_folder_name ON workx_files(company_id,coalesce(parent::text,''),lower(name)) WHERE object_id IS NULL;
