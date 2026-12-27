-- Migration 002: Zoom Canvas & Hub Items (Files, Notes, Recordings, Transcripts, Whiteboards, Clips)
-- Idempotent PostgreSQL 16 schema for unified Zoom Canvas/Hub catalog,
-- project linking, Colab file sync, full-text search, and multi-source AI project building.

CREATE TABLE IF NOT EXISTS zoom_hub_items (
  id BIGSERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  zoom_item_key VARCHAR(255) NOT NULL,
  zoom_external_id VARCHAR(255) NOT NULL,
  source_api VARCHAR(40) NOT NULL,
  item_kind VARCHAR(40) NOT NULL,
  sub_type VARCHAR(60),
  title VARCHAR(500) NOT NULL DEFAULT 'Untitled Item',
  description TEXT,
  parent_external_id VARCHAR(255),
  folder_path VARCHAR(500),
  owner_id VARCHAR(128),
  owner_name VARCHAR(255),
  owner_email VARCHAR(255),
  mime_type VARCHAR(160),
  file_extension VARCHAR(32),
  file_size BIGINT NOT NULL DEFAULT 0,
  web_url TEXT,
  download_url TEXT,
  local_storage_path TEXT,
  content_format VARCHAR(32),
  content_text TEXT,
  content_synced_at TIMESTAMPTZ,
  content_error TEXT,
  user_notes TEXT,
  ai_analysis_status VARCHAR(32) NOT NULL DEFAULT 'idle',
  ai_analysis_error TEXT,
  ai_analysis_model VARCHAR(100),
  ai_analyzed_at TIMESTAMPTZ,
  ai_analysis_json JSONB,
  meeting_id BIGINT REFERENCES zoom_meetings(id) ON DELETE SET NULL,
  chat_channel_id BIGINT REFERENCES zoom_chat_channels(id) ON DELETE SET NULL,
  customer_id BIGINT REFERENCES customers(id) ON DELETE SET NULL,
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  colab_project_slug VARCHAR(160),
  colab_project_name VARCHAR(255),
  suggested_links_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  generated_colab_project_slug VARCHAR(160),
  synced_to_colab_file_id INTEGER,
  tags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  raw_payload_json JSONB,
  zoom_created_at TIMESTAMPTZ,
  zoom_modified_at TIMESTAMPTZ,
  last_synced_at TIMESTAMPTZ,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, zoom_item_key)
);

CREATE INDEX IF NOT EXISTS idx_zoom_hub_items_company_kind_mod
  ON zoom_hub_items(company_id, item_kind, COALESCE(zoom_modified_at, created_at) DESC);

CREATE INDEX IF NOT EXISTS idx_zoom_hub_items_company_project
  ON zoom_hub_items(company_id, project_id);

CREATE INDEX IF NOT EXISTS idx_zoom_hub_items_company_colab
  ON zoom_hub_items(company_id, colab_project_slug);

CREATE INDEX IF NOT EXISTS idx_zoom_hub_items_company_customer
  ON zoom_hub_items(company_id, customer_id);

CREATE INDEX IF NOT EXISTS idx_zoom_hub_items_company_meeting
  ON zoom_hub_items(company_id, meeting_id);

CREATE INDEX IF NOT EXISTS idx_zoom_hub_items_fts
  ON zoom_hub_items USING GIN (
    to_tsvector(
      'english',
      coalesce(title, '') || ' ' ||
      coalesce(description, '') || ' ' ||
      coalesce(folder_path, '') || ' ' ||
      coalesce(user_notes, '') || ' ' ||
      coalesce(content_text, '')
    )
  );
