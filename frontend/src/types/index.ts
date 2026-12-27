export interface Currency {
  id: number
  name: string
  code: string
  symbol: string
  precision: number
  thousand_separator: string
  decimal_separator: string
  swap_currency_symbol: boolean
  exchange_rate: number
}

export interface Company {
  id: number
  name: string
  logo?: string | null
  logo_url?: string | null
  unique_hash?: string
  slug: string
  owner_id?: number
  settings?: Record<string, string>
}

export interface User {
  id: number
  name: string
  email: string
  phone?: string
  role: string
  avatar?: string | null
  settings?: Record<string, string>
}

export interface Customer {
  id: number
  prefix?: string
  name: string
  email?: string
  phone?: string
  contact_name?: string
  company_name?: string
  website?: string
  enable_portal?: boolean
  currency_id?: number
  currency_symbol?: string
  currency_code?: string
  due_amount?: number
  additional_email_recipients?: string[]
  billing?: Address
  shipping?: Address
  fields?: any[]
  created_at?: string
}

export interface Address {
  id?: number
  name?: string
  address_street_1?: string
  address_street_2?: string
  city?: string
  state?: string
  country_id?: number | null
  zip?: string
  phone?: string
  fax?: string
  type?: string
}

export interface LineItem {
  id?: number
  item_id?: number | null
  name: string
  description?: string
  price: number
  quantity: number
  unit_name?: string
  discount_type?: string
  discount?: number
  discount_val?: number
  tax?: number
  total: number
  option_type?: 'both' | 'option_1' | 'option_2'
  taxes?: any[]
}

export interface Invoice {
  id: number
  invoice_number: string
  invoice_date: string
  due_date?: string
  reference_number?: string
  status: string
  paid_status: string
  sub_total: number
  discount_type?: string
  discount?: number
  discount_val?: number
  tax: number
  total: number
  due_amount: number
  notes?: string
  template_name?: string
  unique_hash: string
  customer_id: number
  project_id?: number | null
  colab_project_slug?: string | null
  colab_project_name?: string | null
  customer?: Customer
  project?: { id: number; name: string; unique_hash: string } | null
  colab_project?: { slug: string; name: string } | null
  currency?: Currency
  items?: LineItem[]
  payments?: any[]
  email_logs?: any[]
  attachments?: DocumentAttachment[]
  invoicePdfUrl?: string
}

export interface DocumentAttachment {
  id: number
  company_id: number
  document_type: 'invoice' | 'estimate'
  document_id: number
  source: 'upload' | 'colab'
  title: string
  file_name?: string | null
  mime_type?: string | null
  size_bytes: number
  colab_project_slug?: string | null
  colab_file_id?: number | null
  colab_source_type?: string | null
  external_url?: string | null
  unique_hash: string
  downloadUrl: string
  created_at?: string
}

export interface Estimate {
  id: number
  estimate_number: string
  estimate_date: string
  expiry_date?: string
  reference_number?: string
  status: string
  sub_total: number
  discount_type?: string
  discount?: number
  discount_val?: number
  tax: number
  total: number
  notes?: string
  template_name?: string
  unique_hash: string
  customer_id: number
  project_id?: number | null
  colab_project_slug?: string | null
  colab_project_name?: string | null
  has_options?: boolean
  option1_title?: string
  option1_description?: string
  option2_title?: string
  option2_description?: string
  selected_option?: 'option_1' | 'option_2' | null
  selected_option_at?: string | null
  option1Total?: number
  option2Total?: number
  customer?: Customer
  project?: { id: number; name: string; unique_hash: string } | null
  colab_project?: { slug: string; name: string } | null
  currency?: Currency
  items?: LineItem[]
  email_logs?: any[]
  attachments?: DocumentAttachment[]
  estimatePdfUrl?: string
}

export interface Project {
  id: number
  name: string
  description?: string
  scope?: string
  deliverables?: string
  timeline?: string
  terms?: string
  status: string
  telemetry_enabled: boolean
  capture_proofs_enabled: boolean
  repository_identifier?: string
  hourly_rate?: number | null
  unique_hash: string
  customer_id?: number | null
  customer?: { id: number; name: string } | null
  uploaded_pdf_name?: string | null
  projectPdfUrl?: string
}

export interface Payment {
  id: number
  payment_number: string
  payment_date: string
  amount: number
  notes?: string
  unique_hash: string
  invoice_id?: number | null
  invoice_number?: string
  customer_id: number
  payment_method_id?: number | null
  payment_mode?: string
  customer?: Customer
  currency?: Currency
  paymentPdfUrl?: string
}

export interface ColabStatus {
  connected: boolean
  enabled: boolean
  baseUrl: string
  webOrigin: string
  hasApiKey?: boolean
  keyPrefix?: string | null
  keyName?: string | null
  scopes: string[]
  projectSlug?: string | null
  lastTestedAt?: string | null
  lastStatus?: string | null
  lastError?: string | null
}

export interface ColabCurrencyBucket {
  amount: number
  currency: Currency
}

export interface ColabFolder {
  id: number
  parentId?: number | null
  name: string
  category: string
  shared: boolean
  role: string
  author: string
  createdAt: string
  updatedAt?: string
}

export interface ColabParticipant {
  key: string
  name: string
  handle: string
  roleLabel: string
  email?: string
}

export interface ColabChatReference {
  kind: 'file' | 'screenshot'
  id: number
  title: string
  category?: string
  originalName?: string
  sourceType?: string
  filename?: string
}

export interface ColabProjectSummary {
  ownerName?: string
  id: number
  slug: string
  name: string
  businessName?: string
  contactEmail?: string
  intro?: string
  logoPath?: string
  proxiedLogoUrl?: string
  portalUrl?: string
  accentColor?: string
  references?: [string, string][]
  status: 'active' | 'archived' | string
  workxCustomerId?: number | null
  createdAt?: string
  updatedAt?: string
  stats?: {
    totalTasks: number
    doneTasks: number
    activeTasks: number
    clientCount: number
    screenshotCount: number
    messageCount: number
    fileCount: number
  }
  linkedBilling?: {
    invoiceCount: number
    estimateCount: number
    paymentCount?: number
    totalInvoiced: number
    totalDue: number
    totalQuoted: number
    totalPaid?: number
    invoicedByCurrency?: ColabCurrencyBucket[]
    dueByCurrency?: ColabCurrencyBucket[]
    quotedByCurrency?: ColabCurrencyBucket[]
    paidByCurrency?: ColabCurrencyBucket[]
  }
}

export interface ColabAccess {
  clientVisible: boolean
  memberIds: number[]
  teamIds: string[]
}

export interface ColabTask {
  access?: ColabAccess | null
  id: number
  sectionId?: number
  title: string
  detail?: string
  status: 'open' | 'active' | 'done'
  sortOrder?: number
  createdAt?: string
  updatedAt?: string
}

export interface ColabSection {
  access?: ColabAccess
  id: number
  name: string
  group: string
  intro?: string
  sortOrder?: number
  tasks: ColabTask[]
}

export interface ColabSubtask {
  id: number
  taskId: number
  title: string
  done: boolean
  role?: string
  author?: string
  createdAt?: string
}

export interface ColabActivity {
  id: number
  taskId?: number | null
  role: 'owner' | 'client' | string
  author: string
  kind: string
  body: string
  date: string
}

export interface ColabMessage {
  id: number
  role: 'owner' | 'client' | string
  author: string
  body: string
  linkUrl?: string
  linkTitle?: string
  mentions?: ColabParticipant[]
  references?: ColabChatReference[]
  createdAt: string
}

export interface ColabLink {
  id: number
  title: string
  url: string
  category: string
  note?: string
  role: string
  author: string
  createdAt: string
}

export interface ColabScreenshot {
  id: number
  filename: string
  originalName: string
  mimeType: string
  sizeBytes: number
  caption?: string
  messageId?: number | null
  role: string
  author: string
  createdAt: string
  contentUrl: string
}

export interface ColabFile {
  shared?:boolean
  folderId?: number | null
  id: number
  sourceType: 'upload' | 'external'
  title: string
  description?: string
  category: string
  filename?: string
  originalName?: string
  mimeType?: string
  fileExt?: string
  sizeBytes?: number
  externalUrl?: string
  provider?: string
  providerLabel?: string
  embedUrl?: string
  previewKind?: string
  role: string
  author: string
  createdAt: string
  updatedAt?: string
  contentUrl: string
  downloadUrl: string
  previewUrl: string
}

export interface ColabFilePreview {
  kind: 'pdf' | 'html' | 'embed' | 'table' | 'markdown' | 'code' | 'text' | 'image' | 'download'
  contentUrl?: string
  html?: string
  warnings?: string[]
  provider?: string
  providerLabel?: string
  embedUrl?: string
  originalUrl?: string
  canEmbed?: boolean
  headers?: string[]
  rows?: string[][]
  totalRows?: number
  truncated?: boolean
  text?: string
  language?: string
  message?: string
}

export interface ColabClientUser {
  id: number
  username: string
  displayName: string
  email?: string
  active: boolean
  collaborator?: boolean
  workxCustomerId?: number | null
  createdAt: string
  linkedAt?: string
  projectCount?: number
  projects?: { id: number; slug: string; name: string; status?: string }[]
  workxCustomer?: { id: number; name: string; email?: string | null } | null
}

export interface ColabInvite {
  id: number
  recipientEmail: string
  createdBy: string
  viewedAt?: string | null
  expiresAt: string
  emailSent: boolean
  emailError?: string
  createdAt: string
}

export interface ColabWorkspaceState {
  project: ColabProjectSummary
  progress: {
    totalTasks: number
    doneTasks: number
    activeTasks: number
    openTasks: number
    percentComplete: number
  }
  sections: ColabSection[]
  subtasks: ColabSubtask[]
  activity: ColabActivity[]
  collab: {
    messages: ColabMessage[]
    links: ColabLink[]
    screenshots: ColabScreenshot[]
  }
  folders?: ColabFolder[]
  participants?: ColabParticipant[]
  files: ColabFile[]
  linkedBilling?: {
    invoices: any[]
    estimates: any[]
    payments?: any[]
    summary?: {
      quotedByCurrency: ColabCurrencyBucket[]
      invoicedByCurrency: ColabCurrencyBucket[]
      paidByCurrency: ColabCurrencyBucket[]
      dueByCurrency: ColabCurrencyBucket[]
    }
  }
}

export interface ZoomStatus {
  connected: boolean
  enabled: boolean
  configured: boolean
  hasClientId?: boolean
  hasClientSecret?: boolean
  hasWebhookSecret?: boolean
  hasTokens?: boolean
  zoomUserEmail?: string | null
  zoomUserName?: string | null
  zoomAccountId?: string | null
  lastSyncAt?: string | null
  lastSyncStatus?: string | null
  lastStatus?: string | null
  pendingApprovalsCount: number
  hubItemsCount?: number
}

export interface ZoomCapabilityStatus {
  available: boolean
  reason?: string | null
  checked_at?: string
}

export interface ZoomSettings {
  connected: boolean
  enabled: boolean
  configured: boolean
  credentials: {
    has_client_id: boolean
    client_id_updated_at: string | null
    has_client_secret: boolean
    client_secret_updated_at: string | null
    has_webhook_secret: boolean
    webhook_secret_updated_at: string | null
    has_tokens: boolean
    tokens_updated_at: string | null
  }
  account: {
    zoom_account_id: string | null
    zoom_user_id: string | null
    zoom_user_email: string | null
    zoom_user_name: string | null
    oauth_scopes: string[]
    token_expires_at: string | null
  }
  preferences: {
    auto_sync_enabled: boolean
    auto_analyze_enabled: boolean
  }
  status: {
    last_status: string
    last_error: string | null
    last_tested_at: string | null
    last_sync_at: string | null
    last_sync_status: string
    last_sync_error: string | null
    last_sync_summary: Record<string, any>
    last_reconciled_at: string | null
  }
  capabilities: Record<string, ZoomCapabilityStatus>
  counts: {
    history: number
    upcoming: number
    chats: number
    contacts: number
    active_jobs: number
    pending_approvals: number
    hub_items?: number
    hub_counts_by_kind?: Record<string, number>
  }
  environment: {
    api_base_url: string
    oauth_base_url: string
    oauth_callback_url: string
    webhook_url: string
    company_webhook_url: string
    sync_interval_minutes: number
    reconcile_interval_minutes: number
    lookback_days: number
  }
}

export interface ZoomParticipant {
  id?: string | null
  name: string
  email?: string | null
  join_time?: string | null
  leave_time?: string | null
  duration?: number
  role?: string | null
}

export interface ZoomRecordingFile {
  id?: string | null
  file_type?: string | null
  file_extension?: string | null
  recording_type?: string | null
  play_url?: string | null
  download_url?: string | null
  file_size?: number
  status?: string | null
  recording_start?: string | null
  recording_end?: string | null
}

export interface ZoomSuggestedCustomer {
  id: number
  name: string
  email?: string | null
  company_name?: string | null
  confidence: number
  reasons: string[]
}

export interface ZoomSuggestedProject {
  kind: 'colab' | 'local'
  id?: number | null
  slug?: string | null
  name: string
  business_name?: string | null
  customer_id?: number | null
  confidence: number
  reasons: string[]
}

export interface ZoomSuggestedLinks {
  customers?: ZoomSuggestedCustomer[]
  projects?: ZoomSuggestedProject[]
  computed_at?: string
}

export interface ZoomActionItem {
  id: number
  company_id: number
  meeting_id: number
  item_type: 'action_item' | 'decision' | 'requirement' | 'deliverable' | 'scope_change'
  source: 'zoom_next_steps' | 'ai' | 'manual'
  title: string
  detail?: string | null
  assignee_name?: string | null
  assignee_email?: string | null
  due_hint?: string | null
  priority: 'low' | 'medium' | 'high'
  approval_status: 'pending' | 'approved' | 'rejected' | 'converted'
  target_project_id?: number | null
  target_colab_project_slug?: string | null
  target_colab_section_id?: number | null
  created_colab_task_id?: number | null
  approved_at?: string | null
  created_at?: string
  meeting_topic?: string
  meeting_start_time?: string | null
  meeting_customer_id?: number | null
  meeting_project_id?: number | null
  meeting_colab_project_slug?: string | null
  meeting_colab_project_name?: string | null
  meeting_suggested_links?: ZoomSuggestedLinks
  customer_name?: string | null
}

export interface ZoomMeeting {
  id: number
  company_id: number
  zoom_meeting_key: string
  zoom_meeting_id: string
  zoom_meeting_uuid?: string | null
  topic: string
  agenda?: string | null
  meeting_type?: number | null
  status: 'scheduled' | 'live' | 'ended' | 'cancelled'
  is_past: boolean
  host_id?: string | null
  host_email?: string | null
  host_name?: string | null
  start_time?: string | null
  end_time?: string | null
  duration_minutes?: number | null
  timezone?: string | null
  join_url?: string | null
  start_url?: string | null
  participant_count: number
  participants_json?: ZoomParticipant[]
  has_recording: boolean
  recording_share_url?: string | null
  recording_files_json?: ZoomRecordingFile[]
  has_transcript: boolean
  transcript_text?: string | null
  transcript_source?: string | null
  has_ai_summary: boolean
  ai_summary_title?: string | null
  ai_summary_overview?: string | null
  ai_summary_details_json?: Array<{ label: string; summary: string }>
  ai_notes?: string | null
  zoom_next_steps_json?: string[]
  ai_analysis_status: 'idle' | 'pending' | 'completed' | 'skipped' | 'failed'
  ai_analysis_error?: string | null
  ai_analysis_model?: string | null
  ai_analyzed_at?: string | null
  ai_analysis_json?: any
  customer_id?: number | null
  project_id?: number | null
  colab_project_slug?: string | null
  colab_project_name?: string | null
  suggested_links_json?: ZoomSuggestedLinks
  generated_colab_project_slug?: string | null
  last_synced_at?: string | null
  customer?: { id: number; name: string; email?: string | null } | null
  project?: { id: number; name: string; status?: string } | null
  pending_action_items_count?: number
  total_action_items_count?: number
  search_snippet?: string | null
  action_items?: ZoomActionItem[]
  meeting_chat_channel?: ZoomChatChannel | null
  meeting_chat_messages?: ZoomChatMessage[]
}

export interface ZoomContact {
  id: number
  zoom_contact_id: string
  email?: string | null
  first_name?: string | null
  last_name?: string | null
  display_name: string
  contact_type: 'company' | 'external' | 'participant'
  department?: string | null
  job_title?: string | null
  company_name?: string | null
  phone_number?: string | null
  presence_status?: string | null
  customer_id?: number | null
  suggested_customer_id?: number | null
  suggestion_reason?: string | null
  customer?: { id: number; name: string; email?: string | null } | null
  suggested_customer?: { id: number; name: string; email?: string | null } | null
  last_synced_at?: string | null
}

export interface ZoomChatChannel {
  id: number
  zoom_channel_id: string
  channel_kind: 'channel' | 'dm' | 'meeting_chat'
  name: string
  meeting_id?: number | null
  meeting_topic?: string | null
  contact_email?: string | null
  member_count?: number
  last_message_at?: string | null
  last_message_preview?: string | null
  customer_id?: number | null
  customer_name?: string | null
  project_id?: number | null
  project_name?: string | null
  colab_project_slug?: string | null
  message_count?: number
}

export interface ZoomChatMessage {
  id: number
  channel_id: number
  zoom_message_id: string
  sender_name?: string | null
  sender_email?: string | null
  message_text: string
  sent_at: string
  files_json?: any[]
}

export interface ZoomSyncJob {
  id: number
  job_type: string
  status: 'queued' | 'running' | 'completed' | 'failed'
  attempts: number
  max_attempts: number
  triggered_by: string
  run_after?: string | null
  started_at?: string | null
  completed_at?: string | null
  last_error?: string | null
  result_json?: any
  created_at: string
}

export type ZoomHubItemKind =
  | 'canvas'
  | 'note'
  | 'file'
  | 'recording'
  | 'transcript'
  | 'whiteboard'
  | 'folder'

export interface ZoomHubItem {
  id: number
  company_id: number
  zoom_item_key: string
  zoom_external_id: string
  source_api: string
  item_kind: ZoomHubItemKind
  sub_type?: string | null
  title: string
  description?: string | null
  parent_external_id?: string | null
  folder_path?: string | null
  owner_id?: string | null
  owner_name?: string | null
  owner_email?: string | null
  mime_type?: string | null
  file_extension?: string | null
  file_size: number
  web_url?: string | null
  download_url?: string | null
  has_local_file?: boolean
  content_format?: string | null
  has_content?: boolean
  content_preview?: string | null
  content_text?: string | null
  content_synced_at?: string | null
  content_error?: string | null
  user_notes?: string | null
  ai_analysis_status: 'idle' | 'pending' | 'completed' | 'skipped' | 'failed'
  ai_analysis_error?: string | null
  ai_analysis_model?: string | null
  ai_analyzed_at?: string | null
  ai_analysis_json?: any
  meeting_id?: number | null
  chat_channel_id?: number | null
  customer_id?: number | null
  project_id?: number | null
  colab_project_slug?: string | null
  colab_project_name?: string | null
  suggested_links_json?: ZoomSuggestedLinks
  generated_colab_project_slug?: string | null
  synced_to_colab_file_id?: number | null
  tags_json?: string[]
  zoom_created_at?: string | null
  zoom_modified_at?: string | null
  last_synced_at?: string | null
  created_at?: string
  updated_at?: string
  customer?: { id: number; name: string; email?: string | null } | null
  project?: { id: number; name: string; status?: string } | null
  meeting?: { id: number; topic: string; start_time?: string | null } | null
  search_snippet?: string | null
}

export interface ZoomMultiSourceBrief {
  hub_item_ids: number[]
  meeting_ids: number[]
  sources: Array<{
    source_type: 'hub_item' | 'meeting'
    id: number
    kind: string
    title: string
    has_content: boolean
    has_binary_doc: boolean
    web_url: string | null
  }>
  warnings: string[]
  customer_id: number | null
  business_name: string
  contact_email: string
  linked_colab_project_slug: string | null
  linked_colab_project_name: string | null
  references: [string, string][]
  prompt_text: string
  attachment: {
    hub_item_id: number
    filename: string
    mimeType: string
    sizeBytes: number
    base64: string
  } | null
}
