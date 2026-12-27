-- Migration 001: Zoom Integration — Meets
-- Idempotent PostgreSQL 16 schema for multi-company Zoom OAuth, meetings,
-- transcripts, AI summaries, action items, chats, contacts, webhooks, and jobs.

CREATE TABLE IF NOT EXISTS company_zoom_integrations (
  company_id INTEGER PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  connected BOOLEAN NOT NULL DEFAULT FALSE,
  zoom_account_id VARCHAR(128),
  zoom_user_id VARCHAR(128),
  zoom_user_email VARCHAR(255),
  zoom_user_name VARCHAR(255),
  oauth_scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
  token_expires_at TIMESTAMPTZ,
  capabilities JSONB NOT NULL DEFAULT '{}'::jsonb,
  auto_sync_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  auto_analyze_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_tested_at TIMESTAMPTZ,
  last_status VARCHAR(40) NOT NULL DEFAULT 'disconnected',
  last_error TEXT,
  last_sync_at TIMESTAMPTZ,
  last_sync_status VARCHAR(40) NOT NULL DEFAULT 'idle',
  last_sync_error TEXT,
  last_sync_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_reconciled_at TIMESTAMPTZ,
  connected_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS zoom_oauth_states (
  state VARCHAR(128) PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_verifier VARCHAR(128),
  redirect_after VARCHAR(255) NOT NULL DEFAULT '/admin/settings/zoom',
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_zoom_oauth_states_expires ON zoom_oauth_states(expires_at);

CREATE TABLE IF NOT EXISTS zoom_meetings (
  id BIGSERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  zoom_meeting_key VARCHAR(255) NOT NULL,
  zoom_meeting_id VARCHAR(64) NOT NULL,
  zoom_meeting_uuid VARCHAR(255),
  topic VARCHAR(500) NOT NULL DEFAULT 'Untitled Meeting',
  agenda TEXT,
  meeting_type INTEGER,
  status VARCHAR(32) NOT NULL DEFAULT 'scheduled',
  is_past BOOLEAN NOT NULL DEFAULT FALSE,
  host_id VARCHAR(128),
  host_email VARCHAR(255),
  host_name VARCHAR(255),
  start_time TIMESTAMPTZ,
  end_time TIMESTAMPTZ,
  duration_minutes INTEGER,
  timezone VARCHAR(100),
  join_url TEXT,
  start_url TEXT,
  password VARCHAR(100),
  participant_count INTEGER NOT NULL DEFAULT 0,
  participants_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  has_recording BOOLEAN NOT NULL DEFAULT FALSE,
  recording_share_url TEXT,
  recording_files_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  has_transcript BOOLEAN NOT NULL DEFAULT FALSE,
  transcript_text TEXT,
  transcript_vtt TEXT,
  transcript_source VARCHAR(40),
  transcript_synced_at TIMESTAMPTZ,
  has_ai_summary BOOLEAN NOT NULL DEFAULT FALSE,
  ai_summary_title VARCHAR(500),
  ai_summary_overview TEXT,
  ai_summary_details_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  ai_notes TEXT,
  zoom_next_steps_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  ai_summary_synced_at TIMESTAMPTZ,
  ai_analysis_status VARCHAR(32) NOT NULL DEFAULT 'idle',
  ai_analysis_error TEXT,
  ai_analysis_model VARCHAR(100),
  ai_analyzed_at TIMESTAMPTZ,
  ai_analysis_json JSONB,
  customer_id BIGINT REFERENCES customers(id) ON DELETE SET NULL,
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  colab_project_slug VARCHAR(160),
  colab_project_name VARCHAR(255),
  suggested_links_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  generated_colab_project_slug VARCHAR(160),
  raw_payload_json JSONB,
  last_synced_at TIMESTAMPTZ,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, zoom_meeting_key)
);

CREATE INDEX IF NOT EXISTS idx_zoom_meetings_company_past_start
  ON zoom_meetings(company_id, is_past, start_time DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS idx_zoom_meetings_company_meeting_id
  ON zoom_meetings(company_id, zoom_meeting_id);
CREATE INDEX IF NOT EXISTS idx_zoom_meetings_company_uuid
  ON zoom_meetings(company_id, zoom_meeting_uuid);
CREATE INDEX IF NOT EXISTS idx_zoom_meetings_company_customer
  ON zoom_meetings(company_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_zoom_meetings_company_project
  ON zoom_meetings(company_id, project_id);
CREATE INDEX IF NOT EXISTS idx_zoom_meetings_company_colab
  ON zoom_meetings(company_id, colab_project_slug);
CREATE INDEX IF NOT EXISTS idx_zoom_meetings_fts
  ON zoom_meetings USING GIN (
    to_tsvector(
      'english',
      coalesce(topic, '') || ' ' ||
      coalesce(agenda, '') || ' ' ||
      coalesce(ai_summary_title, '') || ' ' ||
      coalesce(ai_summary_overview, '') || ' ' ||
      coalesce(ai_notes, '') || ' ' ||
      coalesce(transcript_text, '')
    )
  );

CREATE TABLE IF NOT EXISTS zoom_action_items (
  id BIGSERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  meeting_id BIGINT NOT NULL REFERENCES zoom_meetings(id) ON DELETE CASCADE,
  item_type VARCHAR(32) NOT NULL DEFAULT 'action_item',
  source VARCHAR(32) NOT NULL DEFAULT 'ai',
  title VARCHAR(300) NOT NULL,
  detail TEXT,
  assignee_name VARCHAR(255),
  assignee_email VARCHAR(255),
  due_hint VARCHAR(120),
  priority VARCHAR(20) NOT NULL DEFAULT 'medium',
  approval_status VARCHAR(24) NOT NULL DEFAULT 'pending',
  target_project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  target_colab_project_slug VARCHAR(160),
  target_colab_section_id INTEGER,
  created_colab_task_id INTEGER,
  approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  dedupe_hash VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (meeting_id, dedupe_hash)
);

CREATE INDEX IF NOT EXISTS idx_zoom_action_items_company_status
  ON zoom_action_items(company_id, approval_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_zoom_action_items_meeting
  ON zoom_action_items(company_id, meeting_id);

CREATE TABLE IF NOT EXISTS zoom_contacts (
  id BIGSERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  zoom_contact_id VARCHAR(128) NOT NULL,
  email VARCHAR(255),
  first_name VARCHAR(150),
  last_name VARCHAR(150),
  display_name VARCHAR(255) NOT NULL,
  contact_type VARCHAR(32) NOT NULL DEFAULT 'company',
  department VARCHAR(255),
  job_title VARCHAR(255),
  company_name VARCHAR(255),
  phone_number VARCHAR(100),
  presence_status VARCHAR(50),
  customer_id BIGINT REFERENCES customers(id) ON DELETE SET NULL,
  suggested_customer_id BIGINT REFERENCES customers(id) ON DELETE SET NULL,
  suggestion_reason VARCHAR(255),
  raw_payload_json JSONB,
  last_synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, zoom_contact_id)
);

CREATE INDEX IF NOT EXISTS idx_zoom_contacts_company_email
  ON zoom_contacts(company_id, LOWER(email));
CREATE INDEX IF NOT EXISTS idx_zoom_contacts_company_customer
  ON zoom_contacts(company_id, customer_id);

CREATE TABLE IF NOT EXISTS zoom_chat_channels (
  id BIGSERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  zoom_channel_id VARCHAR(255) NOT NULL,
  channel_kind VARCHAR(32) NOT NULL DEFAULT 'channel',
  name VARCHAR(255) NOT NULL,
  zoom_channel_type INTEGER,
  meeting_id BIGINT REFERENCES zoom_meetings(id) ON DELETE SET NULL,
  contact_email VARCHAR(255),
  member_count INTEGER NOT NULL DEFAULT 0,
  last_message_at TIMESTAMPTZ,
  last_message_preview TEXT,
  customer_id BIGINT REFERENCES customers(id) ON DELETE SET NULL,
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  colab_project_slug VARCHAR(160),
  raw_payload_json JSONB,
  last_synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, zoom_channel_id)
);

CREATE INDEX IF NOT EXISTS idx_zoom_chat_channels_company_last
  ON zoom_chat_channels(company_id, last_message_at DESC NULLS LAST);

CREATE TABLE IF NOT EXISTS zoom_chat_messages (
  id BIGSERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  channel_id BIGINT NOT NULL REFERENCES zoom_chat_channels(id) ON DELETE CASCADE,
  zoom_message_id VARCHAR(255) NOT NULL,
  sender_id VARCHAR(128),
  sender_name VARCHAR(255),
  sender_email VARCHAR(255),
  message_text TEXT NOT NULL DEFAULT '',
  sent_at TIMESTAMPTZ NOT NULL,
  reply_main_message_id VARCHAR(255),
  files_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  raw_payload_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, channel_id, zoom_message_id)
);

CREATE INDEX IF NOT EXISTS idx_zoom_chat_messages_channel_sent
  ON zoom_chat_messages(company_id, channel_id, sent_at DESC);

CREATE TABLE IF NOT EXISTS zoom_webhook_events (
  id BIGSERIAL PRIMARY KEY,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  dedupe_key VARCHAR(128) NOT NULL UNIQUE,
  event_type VARCHAR(120) NOT NULL,
  event_ts BIGINT,
  zoom_account_id VARCHAR(128),
  zoom_meeting_id VARCHAR(64),
  zoom_meeting_uuid VARCHAR(255),
  status VARCHAR(32) NOT NULL DEFAULT 'received',
  error_message TEXT,
  payload_json JSONB NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_zoom_webhook_events_company_received
  ON zoom_webhook_events(company_id, received_at DESC);

CREATE TABLE IF NOT EXISTS zoom_sync_jobs (
  id BIGSERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  job_type VARCHAR(64) NOT NULL,
  dedupe_key VARCHAR(255),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(24) NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  run_after TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  last_error TEXT,
  result_json JSONB,
  triggered_by VARCHAR(40) NOT NULL DEFAULT 'system',
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_zoom_jobs_active_dedupe
  ON zoom_sync_jobs(company_id, job_type, dedupe_key)
  WHERE dedupe_key IS NOT NULL AND status IN ('queued', 'running');

CREATE INDEX IF NOT EXISTS idx_zoom_jobs_poll
  ON zoom_sync_jobs(status, run_after ASC);

CREATE INDEX IF NOT EXISTS idx_zoom_jobs_company_created
  ON zoom_sync_jobs(company_id, created_at DESC);
