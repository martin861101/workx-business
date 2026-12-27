-- Cash-Track PostgreSQL 16 Schema (Complete Crater Parity + External API Integrations)

CREATE TABLE IF NOT EXISTS countries (
  id SERIAL PRIMARY KEY,
  code VARCHAR(20) NOT NULL,
  name VARCHAR(255) NOT NULL,
  phonecode INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS currencies (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  code VARCHAR(20) NOT NULL,
  symbol VARCHAR(20),
  precision INTEGER NOT NULL DEFAULT 2,
  thousand_separator VARCHAR(10) NOT NULL DEFAULT ',',
  decimal_separator VARCHAR(10) NOT NULL DEFAULT '.',
  swap_currency_symbol BOOLEAN NOT NULL DEFAULT FALSE,
  exchange_rate NUMERIC(16,8) DEFAULT 1.00000000,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS settings (
  id SERIAL PRIMARY KEY,
  option VARCHAR(255) NOT NULL UNIQUE,
  value TEXT NOT NULL,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  email VARCHAR(255) UNIQUE,
  phone VARCHAR(255),
  password VARCHAR(255),
  role VARCHAR(255) NOT NULL DEFAULT 'user',
  remember_token VARCHAR(100),
  facebook_id VARCHAR(255),
  google_id VARCHAR(255),
  github_id VARCHAR(255),
  contact_name VARCHAR(255),
  company_name VARCHAR(255),
  website VARCHAR(255),
  enable_portal BOOLEAN DEFAULT FALSE,
  currency_id INTEGER REFERENCES currencies(id) ON DELETE SET NULL,
  creator_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS user_settings (
  id BIGSERIAL PRIMARY KEY,
  key VARCHAR(255) NOT NULL,
  value TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  UNIQUE (user_id, key)
);

CREATE TABLE IF NOT EXISTS companies (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  logo VARCHAR(255),
  unique_hash VARCHAR(255) UNIQUE,
  slug VARCHAR(255) UNIQUE,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS user_company (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  UNIQUE (user_id, company_id)
);

CREATE TABLE IF NOT EXISTS company_settings (
  id SERIAL PRIMARY KEY,
  option VARCHAR(255) NOT NULL,
  value TEXT NOT NULL,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  UNIQUE (company_id, option)
);

CREATE TABLE IF NOT EXISTS company_smtp_settings (
  company_id INTEGER PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  smtp TEXT NOT NULL,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS roles (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  title VARCHAR(255),
  level INTEGER,
  scope INTEGER,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS abilities (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  title VARCHAR(255),
  entity_id BIGINT,
  entity_type VARCHAR(255),
  only_owned BOOLEAN NOT NULL DEFAULT FALSE,
  options JSONB,
  scope INTEGER,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS permissions (
  id BIGSERIAL PRIMARY KEY,
  ability_id BIGINT NOT NULL REFERENCES abilities(id) ON DELETE CASCADE,
  entity_id BIGINT,
  entity_type VARCHAR(255),
  forbidden BOOLEAN NOT NULL DEFAULT FALSE,
  scope INTEGER
);

CREATE TABLE IF NOT EXISTS assigned_roles (
  id BIGSERIAL PRIMARY KEY,
  role_id BIGINT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  entity_id BIGINT NOT NULL,
  entity_type VARCHAR(255) NOT NULL,
  restricted_to_id BIGINT,
  restricted_to_type VARCHAR(255),
  scope INTEGER
);

CREATE TABLE IF NOT EXISTS customers (
  id BIGSERIAL PRIMARY KEY,
  prefix VARCHAR(255),
  name VARCHAR(255) NOT NULL,
  email VARCHAR(255),
  phone VARCHAR(255),
  password VARCHAR(255),
  remember_token VARCHAR(100),
  facebook_id VARCHAR(255),
  google_id VARCHAR(255),
  github_id VARCHAR(255),
  contact_name VARCHAR(255),
  company_name VARCHAR(255),
  website VARCHAR(255),
  enable_portal BOOLEAN DEFAULT FALSE,
  currency_id INTEGER REFERENCES currencies(id) ON DELETE SET NULL,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  creator_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  additional_email_recipients JSONB DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS addresses (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(255),
  address_street_1 VARCHAR(255),
  address_street_2 VARCHAR(255),
  city VARCHAR(255),
  state VARCHAR(255),
  country_id INTEGER REFERENCES countries(id) ON DELETE SET NULL,
  zip VARCHAR(255),
  phone VARCHAR(255),
  fax VARCHAR(255),
  type VARCHAR(255),
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  customer_id BIGINT REFERENCES customers(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS units (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS items (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  description TEXT,
  price BIGINT NOT NULL DEFAULT 0,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  unit_id INTEGER REFERENCES units(id) ON DELETE SET NULL,
  creator_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  currency_id INTEGER REFERENCES currencies(id) ON DELETE SET NULL,
  tax_per_item BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS tax_types (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  percent NUMERIC(5,2) NOT NULL DEFAULT 0,
  compound_tax SMALLINT NOT NULL DEFAULT 0,
  collective_tax SMALLINT NOT NULL DEFAULT 0,
  description TEXT,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  type VARCHAR(20) NOT NULL DEFAULT 'GENERAL',
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS payment_methods (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  driver VARCHAR(255),
  type VARCHAR(20) NOT NULL DEFAULT 'GENERAL',
  settings JSONB,
  active BOOLEAN NOT NULL DEFAULT FALSE,
  use_test_env BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS expense_categories (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  description VARCHAR(255),
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS notes (
  id BIGSERIAL PRIMARY KEY,
  type VARCHAR(255) NOT NULL,
  name VARCHAR(255) NOT NULL,
  notes TEXT NOT NULL,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS custom_fields (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  slug VARCHAR(255) NOT NULL,
  label VARCHAR(255) NOT NULL,
  model_type VARCHAR(255) NOT NULL,
  type VARCHAR(255) NOT NULL,
  placeholder VARCHAR(255),
  options JSONB,
  boolean_answer BOOLEAN,
  date_answer DATE,
  time_answer TIME,
  string_answer TEXT,
  number_answer BIGINT,
  date_time_answer TIMESTAMPTZ,
  is_required BOOLEAN NOT NULL DEFAULT FALSE,
  "order" BIGINT NOT NULL DEFAULT 1,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS custom_field_values (
  id BIGSERIAL PRIMARY KEY,
  custom_field_valuable_type VARCHAR(255) NOT NULL,
  custom_field_valuable_id INTEGER NOT NULL,
  type VARCHAR(255) NOT NULL,
  boolean_answer BOOLEAN,
  date_answer DATE,
  time_answer TIME,
  string_answer TEXT,
  number_answer BIGINT,
  date_time_answer TIMESTAMPTZ,
  custom_field_id BIGINT NOT NULL REFERENCES custom_fields(id) ON DELETE CASCADE,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS projects (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  description TEXT,
  scope TEXT,
  deliverables TEXT,
  timeline TEXT,
  terms TEXT,
  status VARCHAR(255) NOT NULL DEFAULT 'DRAFT',
  telemetry_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  capture_proofs_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  repository_identifier VARCHAR(255),
  hourly_rate NUMERIC(15,2),
  unique_hash VARCHAR(255) UNIQUE,
  customer_id BIGINT REFERENCES customers(id) ON DELETE SET NULL,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  creator_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS recurring_invoices (
  id BIGSERIAL PRIMARY KEY,
  starts_at TIMESTAMPTZ NOT NULL,
  send_automatically BOOLEAN NOT NULL DEFAULT FALSE,
  customer_id BIGINT REFERENCES customers(id) ON DELETE SET NULL,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
  next_invoice_at TIMESTAMPTZ,
  creator_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  frequency VARCHAR(255) NOT NULL,
  limit_by VARCHAR(20) NOT NULL DEFAULT 'NONE',
  limit_count INTEGER,
  limit_date DATE,
  currency_id INTEGER REFERENCES currencies(id) ON DELETE SET NULL,
  exchange_rate NUMERIC(19,6),
  tax_per_item VARCHAR(255) NOT NULL DEFAULT 'NO',
  discount_per_item VARCHAR(255) NOT NULL DEFAULT 'NO',
  notes TEXT,
  discount_type VARCHAR(255),
  discount NUMERIC(15,2),
  discount_val BIGINT,
  sub_total BIGINT NOT NULL DEFAULT 0,
  total BIGINT NOT NULL DEFAULT 0,
  tax BIGINT NOT NULL DEFAULT 0,
  template_name VARCHAR(255),
  due_amount BIGINT NOT NULL DEFAULT 0,
  sales_tax_type VARCHAR(255),
  sales_tax_address_type VARCHAR(255),
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS invoices (
  id SERIAL PRIMARY KEY,
  sequence_number INTEGER,
  customer_sequence_number INTEGER,
  invoice_date DATE NOT NULL,
  due_date DATE,
  invoice_number VARCHAR(255) NOT NULL,
  reference_number VARCHAR(255),
  status VARCHAR(255) NOT NULL,
  paid_status VARCHAR(255) NOT NULL,
  tax_per_item VARCHAR(255) NOT NULL DEFAULT 'NO',
  discount_per_item VARCHAR(255) NOT NULL DEFAULT 'NO',
  notes TEXT,
  discount_type VARCHAR(255),
  discount NUMERIC(15,2),
  discount_val BIGINT,
  sub_total BIGINT NOT NULL DEFAULT 0,
  total BIGINT NOT NULL DEFAULT 0,
  tax BIGINT NOT NULL DEFAULT 0,
  due_amount BIGINT NOT NULL DEFAULT 0,
  sent BOOLEAN NOT NULL DEFAULT FALSE,
  viewed BOOLEAN NOT NULL DEFAULT FALSE,
  unique_hash VARCHAR(255) UNIQUE,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  creator_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  template_name VARCHAR(255),
  customer_id BIGINT REFERENCES customers(id) ON DELETE SET NULL,
  recurring_invoice_id BIGINT REFERENCES recurring_invoices(id) ON DELETE SET NULL,
  exchange_rate NUMERIC(19,6),
  base_discount_val BIGINT,
  base_sub_total BIGINT,
  base_total BIGINT,
  base_tax BIGINT,
  base_due_amount BIGINT,
  currency_id INTEGER REFERENCES currencies(id) ON DELETE SET NULL,
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  colab_project_slug VARCHAR(160),
  colab_project_name VARCHAR(255),
  sales_tax_type VARCHAR(255),
  sales_tax_address_type VARCHAR(255),
  overdue BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS invoice_items (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  description TEXT,
  discount_type VARCHAR(255) NOT NULL DEFAULT 'fixed',
  price BIGINT NOT NULL DEFAULT 0,
  quantity NUMERIC(15,2) NOT NULL DEFAULT 1,
  unit_name VARCHAR(255),
  discount NUMERIC(15,2),
  discount_val BIGINT NOT NULL DEFAULT 0,
  tax BIGINT NOT NULL DEFAULT 0,
  total BIGINT NOT NULL DEFAULT 0,
  invoice_id INTEGER REFERENCES invoices(id) ON DELETE CASCADE,
  item_id INTEGER REFERENCES items(id) ON DELETE SET NULL,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  recurring_invoice_id BIGINT REFERENCES recurring_invoices(id) ON DELETE CASCADE,
  base_price BIGINT,
  exchange_rate NUMERIC(19,6),
  base_discount_val BIGINT,
  base_tax BIGINT,
  base_total BIGINT,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS estimates (
  id SERIAL PRIMARY KEY,
  sequence_number INTEGER,
  customer_sequence_number INTEGER,
  estimate_date DATE NOT NULL,
  expiry_date DATE,
  estimate_number VARCHAR(255) NOT NULL,
  status VARCHAR(255) NOT NULL,
  reference_number VARCHAR(255),
  tax_per_item VARCHAR(255) NOT NULL DEFAULT 'NO',
  discount_per_item VARCHAR(255) NOT NULL DEFAULT 'NO',
  notes TEXT,
  discount NUMERIC(15,2),
  discount_type VARCHAR(255),
  discount_val BIGINT,
  sub_total BIGINT NOT NULL DEFAULT 0,
  total BIGINT NOT NULL DEFAULT 0,
  tax BIGINT NOT NULL DEFAULT 0,
  unique_hash VARCHAR(255) UNIQUE,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  creator_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  template_name VARCHAR(255),
  customer_id BIGINT REFERENCES customers(id) ON DELETE SET NULL,
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  colab_project_slug VARCHAR(160),
  colab_project_name VARCHAR(255),
  has_options BOOLEAN NOT NULL DEFAULT FALSE,
  option1_title VARCHAR(255),
  option1_description TEXT,
  option2_title VARCHAR(255),
  option2_description TEXT,
  selected_option VARCHAR(255),
  selected_option_at TIMESTAMPTZ,
  exchange_rate NUMERIC(19,6),
  base_discount_val BIGINT,
  base_sub_total BIGINT,
  base_total BIGINT,
  base_tax BIGINT,
  currency_id INTEGER REFERENCES currencies(id) ON DELETE SET NULL,
  sales_tax_type VARCHAR(255),
  sales_tax_address_type VARCHAR(255),
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS estimate_items (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  description TEXT,
  discount_type VARCHAR(255) NOT NULL DEFAULT 'fixed',
  quantity NUMERIC(15,2) NOT NULL DEFAULT 1,
  unit_name VARCHAR(255),
  discount NUMERIC(15,2),
  discount_val BIGINT,
  price BIGINT NOT NULL DEFAULT 0,
  tax BIGINT NOT NULL DEFAULT 0,
  total BIGINT NOT NULL DEFAULT 0,
  item_id INTEGER REFERENCES items(id) ON DELETE SET NULL,
  estimate_id INTEGER NOT NULL REFERENCES estimates(id) ON DELETE CASCADE,
  option_type VARCHAR(255) DEFAULT 'both',
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  exchange_rate NUMERIC(19,6),
  base_discount_val BIGINT,
  base_price BIGINT,
  base_tax BIGINT,
  base_total BIGINT,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS transactions (
  id BIGSERIAL PRIMARY KEY,
  transaction_id VARCHAR(255),
  unique_hash VARCHAR(255) UNIQUE,
  type VARCHAR(255),
  status VARCHAR(255) NOT NULL,
  transaction_date TIMESTAMPTZ NOT NULL,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS payments (
  id BIGSERIAL PRIMARY KEY,
  sequence_number INTEGER,
  customer_sequence_number INTEGER,
  payment_number VARCHAR(255) NOT NULL,
  payment_date DATE NOT NULL,
  notes TEXT,
  amount BIGINT NOT NULL DEFAULT 0,
  unique_hash VARCHAR(255) UNIQUE,
  invoice_id INTEGER REFERENCES invoices(id) ON DELETE CASCADE,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  payment_method_id INTEGER REFERENCES payment_methods(id) ON DELETE SET NULL,
  creator_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  customer_id BIGINT REFERENCES customers(id) ON DELETE SET NULL,
  exchange_rate NUMERIC(19,6),
  base_amount BIGINT,
  currency_id INTEGER REFERENCES currencies(id) ON DELETE SET NULL,
  transaction_id BIGINT REFERENCES transactions(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS expenses (
  id SERIAL PRIMARY KEY,
  expense_date DATE NOT NULL,
  attachment_receipt VARCHAR(255),
  amount BIGINT NOT NULL DEFAULT 0,
  notes TEXT,
  expense_category_id INTEGER NOT NULL REFERENCES expense_categories(id) ON DELETE CASCADE,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  creator_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  customer_id BIGINT REFERENCES customers(id) ON DELETE SET NULL,
  exchange_rate NUMERIC(19,6),
  base_amount BIGINT,
  currency_id INTEGER REFERENCES currencies(id) ON DELETE SET NULL,
  payment_method_id INTEGER REFERENCES payment_methods(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS taxes (
  id SERIAL PRIMARY KEY,
  tax_type_id INTEGER NOT NULL REFERENCES tax_types(id) ON DELETE CASCADE,
  invoice_id INTEGER REFERENCES invoices(id) ON DELETE CASCADE,
  estimate_id INTEGER REFERENCES estimates(id) ON DELETE CASCADE,
  invoice_item_id INTEGER REFERENCES invoice_items(id) ON DELETE CASCADE,
  estimate_item_id INTEGER REFERENCES estimate_items(id) ON DELETE CASCADE,
  item_id INTEGER REFERENCES items(id) ON DELETE CASCADE,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  name VARCHAR(255) NOT NULL,
  amount BIGINT NOT NULL DEFAULT 0,
  percent NUMERIC(5,2) NOT NULL DEFAULT 0,
  compound_tax SMALLINT NOT NULL DEFAULT 0,
  exchange_rate NUMERIC(19,6),
  base_amount BIGINT,
  currency_id INTEGER REFERENCES currencies(id) ON DELETE SET NULL,
  recurring_invoice_id BIGINT REFERENCES recurring_invoices(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS media (
  id BIGSERIAL PRIMARY KEY,
  model_type VARCHAR(255) NOT NULL,
  model_id BIGINT NOT NULL,
  collection_name VARCHAR(255) NOT NULL,
  name VARCHAR(255) NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(255),
  disk VARCHAR(255) NOT NULL DEFAULT 'public',
  size BIGINT NOT NULL DEFAULT 0,
  manipulations TEXT NOT NULL DEFAULT '[]',
  custom_properties TEXT NOT NULL DEFAULT '[]',
  responsive_images TEXT NOT NULL DEFAULT '[]',
  order_column INTEGER,
  uuid CHAR(36),
  conversions_disk VARCHAR(255),
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS file_disks (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  type VARCHAR(255) NOT NULL DEFAULT 'REMOTE',
  driver VARCHAR(255) NOT NULL,
  set_as_default BOOLEAN NOT NULL DEFAULT FALSE,
  credentials JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS exchange_rate_providers (
  id BIGSERIAL PRIMARY KEY,
  driver VARCHAR(255) NOT NULL,
  key VARCHAR(255) NOT NULL,
  currencies JSONB,
  driver_config JSONB,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS exchange_rate_logs (
  id BIGSERIAL PRIMARY KEY,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  base_currency_id INTEGER REFERENCES currencies(id) ON DELETE SET NULL,
  currency_id INTEGER REFERENCES currencies(id) ON DELETE SET NULL,
  exchange_rate NUMERIC(19,6),
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS email_logs (
  id BIGSERIAL PRIMARY KEY,
  "from" VARCHAR(255) NOT NULL,
  "to" TEXT NOT NULL,
  subject VARCHAR(255) NOT NULL,
  body TEXT NOT NULL,
  mailable_type VARCHAR(255) NOT NULL,
  mailable_id VARCHAR(255) NOT NULL,
  token VARCHAR(255) UNIQUE,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS password_resets (
  email VARCHAR(255) NOT NULL,
  token VARCHAR(255) NOT NULL,
  created_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS notifications (
  id CHAR(36) PRIMARY KEY,
  type VARCHAR(255) NOT NULL,
  notifiable_type VARCHAR(255) NOT NULL,
  notifiable_id BIGINT NOT NULL,
  data TEXT NOT NULL,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

-- Telemetry Module Tables
CREATE TABLE IF NOT EXISTS telemetry_nodes (
  id BIGSERIAL PRIMARY KEY,
  public_id CHAR(36) NOT NULL UNIQUE,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash VARCHAR(64),
  name VARCHAR(255) NOT NULL,
  platform VARCHAR(40) NOT NULL DEFAULT 'other',
  agent_version VARCHAR(40),
  last_ip VARCHAR(45),
  last_seen_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  settings_json JSONB,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS project_telemetry_logs (
  id BIGSERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  telemetry_node_id BIGINT NOT NULL REFERENCES telemetry_nodes(id) ON DELETE CASCADE,
  event_uuid VARCHAR(64) NOT NULL,
  event_type VARCHAR(40) NOT NULL DEFAULT 'activity',
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  duration_seconds INTEGER NOT NULL,
  repository_identifier VARCHAR(255),
  branch_name VARCHAR(255),
  commit_hash VARCHAR(64),
  commit_message VARCHAR(500),
  workspace_label VARCHAR(255),
  metadata_json JSONB,
  received_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  UNIQUE (telemetry_node_id, event_uuid)
);

CREATE TABLE IF NOT EXISTS project_work_sessions (
  id BIGSERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  telemetry_node_id BIGINT NOT NULL REFERENCES telemetry_nodes(id) ON DELETE CASCADE,
  telemetry_log_id BIGINT NOT NULL REFERENCES project_telemetry_logs(id) ON DELETE CASCADE,
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  duration_seconds INTEGER NOT NULL,
  title VARCHAR(255) NOT NULL,
  summary TEXT,
  next_step TEXT,
  blockers TEXT,
  commit_hash VARCHAR(64),
  review_status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  client_visible BOOLEAN NOT NULL DEFAULT FALSE,
  billable BOOLEAN NOT NULL DEFAULT TRUE,
  approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  billed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS project_proof_artifacts (
  id BIGSERIAL PRIMARY KEY,
  public_id CHAR(36) NOT NULL UNIQUE,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  telemetry_node_id BIGINT NOT NULL REFERENCES telemetry_nodes(id) ON DELETE CASCADE,
  telemetry_log_id BIGINT REFERENCES project_telemetry_logs(id) ON DELETE SET NULL,
  work_session_id BIGINT REFERENCES project_work_sessions(id) ON DELETE SET NULL,
  kind VARCHAR(40) NOT NULL DEFAULT 'screenshot',
  disk VARCHAR(40) NOT NULL DEFAULT 'local',
  storage_path VARCHAR(255) NOT NULL,
  original_name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(100) NOT NULL,
  size_bytes BIGINT NOT NULL,
  file_hash VARCHAR(64) NOT NULL,
  encrypted BOOLEAN NOT NULL DEFAULT TRUE,
  review_status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  client_visible BOOLEAN NOT NULL DEFAULT FALSE,
  captured_at TIMESTAMPTZ,
  metadata_json JSONB,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
);

-- Cash-Track External Integration Tables (API Keys + Outbound Webhooks)
CREATE TABLE IF NOT EXISTS api_keys (
  id BIGSERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name VARCHAR(255) NOT NULL,
  key_prefix VARCHAR(16) NOT NULL,
  key_hash VARCHAR(64) NOT NULL UNIQUE,
  scopes JSONB NOT NULL DEFAULT '["*"]'::jsonb,
  last_used_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS webhooks (
  id BIGSERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name VARCHAR(255) NOT NULL,
  url VARCHAR(1024) NOT NULL,
  secret VARCHAR(255) NOT NULL,
  events JSONB NOT NULL DEFAULT '[]'::jsonb,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id BIGSERIAL PRIMARY KEY,
  webhook_id BIGINT NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
  event VARCHAR(100) NOT NULL,
  payload JSONB NOT NULL,
  response_status INTEGER,
  response_body TEXT,
  delivered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  error TEXT
);

CREATE TABLE IF NOT EXISTS company_colab_settings (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL UNIQUE REFERENCES companies(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  base_url VARCHAR(500) NOT NULL DEFAULT '',
  encrypted_api_key TEXT,
  key_prefix VARCHAR(40),
  key_name VARCHAR(120),
  scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
  project_slug VARCHAR(120),
  last_tested_at TIMESTAMPTZ,
  last_status VARCHAR(40),
  last_error TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS document_attachments (
  id BIGSERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  document_type VARCHAR(20) NOT NULL,
  document_id INTEGER NOT NULL,
  source VARCHAR(20) NOT NULL DEFAULT 'upload',
  title VARCHAR(255) NOT NULL,
  file_name VARCHAR(255),
  mime_type VARCHAR(255),
  size_bytes BIGINT NOT NULL DEFAULT 0,
  storage_path VARCHAR(500),
  colab_project_slug VARCHAR(160),
  colab_file_id INTEGER,
  colab_source_type VARCHAR(20),
  external_url TEXT,
  unique_hash VARCHAR(64) NOT NULL UNIQUE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Useful Indexes
CREATE INDEX IF NOT EXISTS idx_invoices_company_date ON invoices(company_id, invoice_date);
CREATE INDEX IF NOT EXISTS idx_invoices_customer ON invoices(customer_id);
CREATE INDEX IF NOT EXISTS idx_estimates_company_date ON estimates(company_id, estimate_date);
CREATE INDEX IF NOT EXISTS idx_payments_company_date ON payments(company_id, payment_date);
CREATE INDEX IF NOT EXISTS idx_expenses_company_date ON expenses(company_id, expense_date);
CREATE INDEX IF NOT EXISTS idx_email_logs_mailable ON email_logs(mailable_type, mailable_id);
CREATE INDEX IF NOT EXISTS idx_cfv_valuable ON custom_field_values(custom_field_valuable_type, custom_field_valuable_id);
CREATE INDEX IF NOT EXISTS idx_media_model ON media(model_type, model_id);
CREATE INDEX IF NOT EXISTS idx_telemetry_sessions_proj ON project_work_sessions(project_id, start_time);

-- Null memberships require owner review. Never infer admin rights from ownership
-- of a company, the user's name, or a legacy generic "user" role.
ALTER TABLE user_company ADD COLUMN IF NOT EXISTS role TEXT
  CHECK (role IN ('company admin','billing','project','pending'));
UPDATE user_company uc SET role = CASE
  WHEN u.role IN ('company admin','billing','project') THEN u.role ELSE 'pending' END
FROM users u WHERE u.id=uc.user_id AND uc.role IS NULL;
CREATE TABLE IF NOT EXISTS audit_events (
  id BIGSERIAL PRIMARY KEY, company_id INTEGER NOT NULL,
  actor_id INTEGER NOT NULL, action TEXT NOT NULL, details JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS company_credentials (
  company_id INTEGER REFERENCES companies ON DELETE CASCADE,
  name TEXT NOT NULL, ciphertext TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(company_id,name)
);
ALTER TABLE webhooks ALTER COLUMN secret TYPE TEXT;
ALTER TABLE exchange_rate_providers ALTER COLUMN key TYPE TEXT;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS banking JSONB NOT NULL DEFAULT '{}';
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS banking_snapshot JSONB;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS applied_amount BIGINT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS conversion_rate NUMERIC(26,12);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS settlement_currency TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS settlement_amount BIGINT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS fees BIGINT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS provider_reference TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS reversed_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS payments_provider_reference ON payments(provider_reference);
UPDATE payments p SET applied_amount=p.amount, conversion_rate=1
  FROM invoices i WHERE i.id=p.invoice_id AND i.company_id=p.company_id
  AND i.currency_id=p.currency_id AND p.applied_amount IS NULL;
CREATE TABLE IF NOT EXISTS paystack_checkouts (
  reference TEXT PRIMARY KEY, company_id INTEGER NOT NULL REFERENCES companies,
  invoice_id INTEGER NOT NULL REFERENCES invoices, currency TEXT NOT NULL,
  amount BIGINT NOT NULL CHECK(amount>0), status TEXT NOT NULL DEFAULT 'pending',
  review_reason TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS payment_reviews (
  company_id INTEGER NOT NULL REFERENCES companies, reference TEXT NOT NULL,
  reason TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY(company_id,reference,reason)
);

-- Keep invoice edits and deletion from rewriting or cascading into payment history.
CREATE OR REPLACE FUNCTION invoice_has_payment_history(i invoices) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT i.paid_status <> 'UNPAID' OR i.status = 'COMPLETED'
    OR EXISTS (SELECT 1 FROM payments p WHERE p.invoice_id = i.id)
    OR EXISTS (SELECT 1 FROM transactions t WHERE t.invoice_id = i.id)
    OR EXISTS (SELECT 1 FROM paystack_checkouts c WHERE c.invoice_id = i.id)
$$;

-- Freeze the bank instructions for every issuing path, including scheduled jobs.
-- SQL NULL identifies pre-migration issued invoices. {} means no bank was set.
CREATE OR REPLACE FUNCTION freeze_issued_invoice() RETURNS trigger AS $$
BEGIN
  IF TG_OP='UPDATE' AND OLD.status <> 'DRAFT' THEN
    IF NEW.status='DRAFT' OR (NEW.company_id, NEW.customer_id, NEW.currency_id, NEW.exchange_rate)
       IS DISTINCT FROM (OLD.company_id, OLD.customer_id, OLD.currency_id, OLD.exchange_rate)
       OR (NEW.total IS DISTINCT FROM OLD.total AND invoice_has_payment_history(OLD))
       OR (OLD.banking_snapshot IS NOT NULL AND NEW.banking_snapshot IS DISTINCT FROM OLD.banking_snapshot)
    THEN RAISE EXCEPTION 'Issued invoice cannot be changed'; END IF;
  ELSIF NEW.status <> 'DRAFT' AND current_setting('cashtrack.legacy_import',true) IS DISTINCT FROM 'on' THEN
    SELECT banking INTO NEW.banking_snapshot FROM companies WHERE id=NEW.company_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE OR REPLACE TRIGGER freeze_issued_invoice BEFORE INSERT OR UPDATE ON invoices
  FOR EACH ROW EXECUTE FUNCTION freeze_issued_invoice();

-- Automated database backup configuration & run history
CREATE TABLE IF NOT EXISTS backup_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  storage_type TEXT NOT NULL DEFAULT 'local' CHECK (storage_type IN ('local', 'r2')),
  schedule_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  frequency TEXT NOT NULL DEFAULT 'manual' CHECK (frequency IN ('manual', 'hourly', 'every_6_hours', 'every_12_hours', 'daily', 'weekly', 'monthly', 'custom')),
  cron_expression TEXT NOT NULL DEFAULT '0 2 * * *',
  timezone TEXT NOT NULL DEFAULT 'Africa/Johannesburg',
  retention_count INTEGER NOT NULL DEFAULT 14 CHECK (retention_count >= 0 AND retention_count <= 365),
  keep_local_copy BOOLEAN NOT NULL DEFAULT FALSE,
  r2_account_id TEXT,
  r2_jurisdiction TEXT NOT NULL DEFAULT 'default' CHECK (r2_jurisdiction IN ('default', 'eu', 'fedramp')),
  r2_bucket TEXT,
  r2_prefix TEXT NOT NULL DEFAULT 'cashtrack-backups',
  r2_credentials_encrypted TEXT,
  last_run_at TIMESTAMPTZ,
  last_status TEXT CHECK (last_status IS NULL OR last_status IN ('running', 'success', 'failed')),
  last_error TEXT,
  last_filename TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS backup_runs (
  id BIGSERIAL PRIMARY KEY,
  filename TEXT NOT NULL,
  storage_type TEXT NOT NULL CHECK (storage_type IN ('local', 'r2')),
  trigger_type TEXT NOT NULL DEFAULT 'manual' CHECK (trigger_type IN ('manual', 'scheduled')),
  status TEXT NOT NULL CHECK (status IN ('running', 'success', 'failed')),
  size_bytes BIGINT NOT NULL DEFAULT 0,
  r2_bucket TEXT,
  r2_key TEXT,
  local_kept BOOLEAN NOT NULL DEFAULT FALSE,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_backup_runs_started_at ON backup_runs(started_at DESC);
