export const STATUS_LABELS = {
  open: 'Not started',
  active: 'In progress',
  done: 'Completed',
};

export const LINK_CATEGORIES = [
  'Preview',
  'Design',
  'Docs',
  'Staging',
  'Reference',
  'General',
];

export const FILE_CATEGORIES = [
  'Specs',
  'Contracts',
  'Design',
  'Reports',
  'Deliverables',
  'Reference',
  'General',
];

export async function apiRequest(path, { method = 'GET', body, rawBody, headers = {} } = {}) {
  const opts = {
    method,
    credentials: 'same-origin',
    headers: {
      ...(method !== 'GET' ? { 'X-Project-Action': '1' } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
  };
  if (body !== undefined) opts.body = JSON.stringify(body);
  else if (rawBody !== undefined) opts.body = rawBody;

  const res = await fetch(`${window.location.origin}${path}`, opts);
  let data = {};
  try {
    data = await res.json();
  } catch {}
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const MAX_PROJECT_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_SCREENSHOT_BYTES = 12 * 1024 * 1024;

export async function snapshotUploadFile(file, maxBytes) {
  const name = file?.name || 'file';
  if (!file || file.size === 0) {
    throw new Error(`"${name}" is empty.`);
  }
  if (file.size > maxBytes) {
    const limitMb = Math.round(maxBytes / (1024 * 1024));
    throw new Error(`"${name}" exceeds the ${limitMb} MB limit.`);
  }
  try {
    const buf = await file.arrayBuffer();
    return new File([buf], name, {
      type: file.type || 'application/octet-stream',
      lastModified: file.lastModified,
    });
  } catch {
    throw new Error(`Could not read "${name}" from your device. Save it locally and try again.`);
  }
}

export function isSupportedImageFile(file) {
  if (/^image\/(png|jpeg|webp|gif)$/i.test(file?.type || '')) return true;
  return /\.(png|jpe?g|webp|gif)$/i.test(file?.name || '');
}

export async function uploadProjectScreenshot(slug, file, { caption = '', author = '', silent = false } = {}) {
  return apiRequest(`/api/projects/${slug}/collab/upload`, {
    method: 'POST',
    rawBody: file,
    headers: {
      'Content-Type': file.type || 'application/octet-stream',
      'X-Filename': encodeURIComponent(file.name || 'screenshot.png'),
      'X-Caption': encodeURIComponent(caption),
      'X-Author': encodeURIComponent(author),
      ...(silent ? { 'X-Silent': '1' } : {}),
    },
  });
}

export async function uploadProjectLogo(slug, file) {
  return apiRequest(`/api/admin/projects/${slug}/logo`, {
    method: 'POST',
    rawBody: file,
    headers: {
      'Content-Type': file.type || 'application/octet-stream',
    },
  });
}

export async function uploadProjectFile(
  slug,
  file,
  { title = '', category = 'General', description = '', author = '', folderId = null, shared } = {}
) {
  return apiRequest(`/api/projects/${slug}/files/upload`, {
    method: 'POST',
    rawBody: file,
    headers: {
      'Content-Type': file.type || 'application/octet-stream',
      'X-Filename': encodeURIComponent(file.name || 'file'),
      'X-Title': encodeURIComponent(title),
      'X-Category': encodeURIComponent(category),
      'X-Description': encodeURIComponent(description),
      'X-Author': encodeURIComponent(author),
      ...(folderId != null ? { 'X-Folder-Id': String(folderId) } : {}),
      ...(typeof shared === 'boolean' ? { 'X-Shared': shared ? '1' : '0' } : {}),
    },
  });
}

export function detectExternalDocProvider(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname;

  if (host === 'docs.google.com') {
    if (/^\/document\//.test(pathname)) return { label: 'Google Docs', badge: 'G-Doc', embeddable: true };
    if (/^\/spreadsheets\//.test(pathname)) return { label: 'Google Sheets', badge: 'G-Sheet', embeddable: true };
    if (/^\/presentation\//.test(pathname)) return { label: 'Google Slides', badge: 'G-Slide', embeddable: true };
    if (/^\/forms\//.test(pathname)) return { label: 'Google Forms', badge: 'G-Form', embeddable: true };
  }
  if (host === 'drive.google.com') return { label: 'Google Drive', badge: 'Drive', embeddable: true };
  if (host === 'www.figma.com' || host === 'figma.com') return { label: 'Figma', badge: 'Figma', embeddable: true };
  if (host === 'www.loom.com' || host === 'loom.com') return { label: 'Loom', badge: 'Loom', embeddable: true };
  if (host === 'onedrive.live.com' || host === '1drv.ms' || host.endsWith('.sharepoint.com')) {
    return { label: 'OneDrive / Office', badge: 'Office', embeddable: true };
  }
  if (host === 'www.notion.so' || host === 'notion.so' || host.endsWith('.notion.site')) {
    return { label: 'Notion', badge: 'Notion', embeddable: true };
  }
  if (host === 'airtable.com' || host.endsWith('.airtable.com')) {
    return { label: 'Airtable', badge: 'Airtable', embeddable: true };
  }
  if (pathname.toLowerCase().endsWith('.pdf')) {
    return { label: 'PDF Link', badge: 'PDF', embeddable: true };
  }
  return { label: 'Web Document', badge: 'Link', embeddable: true };
}

export function formatHost(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatDateTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return `Today · ${formatTime(iso)}`;
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  if (d.toDateString() === yest.toDateString()) return `Yesterday · ${formatTime(iso)}`;
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} · ${formatTime(iso)}`;
}

export function formatDayLabel(iso) {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return 'Today';
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  if (d.toDateString() === yest.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

export function roleLabel(role) {
  return role === 'owner' ? 'Project owner' : 'Client';
}

export function authorNameDisplay(role, author) {
  if (author && author.trim()) return author.trim();
  return roleLabel(role);
}

export function initialsFor(role, author) {
  const name = authorNameDisplay(role, author);
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}
