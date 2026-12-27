const $ = id => document.getElementById(id);

const esc = x =>
  String(x ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));

const STATUS_LABELS = {
  open: 'Not started',
  active: 'In progress',
  done: 'Completed',
};

const NEXT_STATUS = {
  open: 'active',
  active: 'done',
  done: 'open',
};

const ICONS = {
  check: '<svg class="icon icon-xs" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.2 8.4 6.5 11.6 12.8 4.8"/></svg>',
  chevron: '<svg class="icon chevron-icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7.5 5 5 5-5 5"/></svg>',
  comment: '<svg class="icon icon-xs" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 8c0-2.7 2.4-4.8 5.5-4.8S13.5 5.3 13.5 8s-2.4 4.8-5.5 4.8c-.8 0-1.6-.1-2.3-.4L3 13.3l.7-2.2A4.4 4.4 0 0 1 2.5 8Z"/></svg>',
  checklist: '<svg class="icon icon-xs" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.8 4.5 4.2 5.9 6.6 3.5M8.5 4.8h4.8M2.8 10.5l1.4 1.4 2.4-2.4M8.5 10.8h4.8"/></svg>',
  external: '<svg class="icon icon-xs" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 3H13v3.5M13 3 7.5 8.5M11.5 9.5V12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5.5a1 1 0 0 1 1-1h2.5"/></svg>',
  download: '<svg class="icon icon-xs" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.8v7.2m0 0-2.8-2.8M8 10l2.8-2.8M3 12.8h10"/></svg>',
  copy: '<svg class="icon icon-xs" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.5"/><path d="M3.5 10.5H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1h6.5a1 1 0 0 1 1 1v.5"/></svg>',
  trash: '<svg class="icon icon-xs" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 4.8h9M6.2 4.8V3.5h3.6v1.3m-4.6 0 .6 8h4.4l.6-8"/></svg>',
  link: '<svg class="icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.5 11.5 11.5 8.5"/><path d="M7.2 13.8a3.2 3.2 0 0 1 0-4.5l1.6-1.6a3.2 3.2 0 0 1 4.5 0"/><path d="M12.8 6.2a3.2 3.2 0 0 1 0 4.5l-1.6 1.6a3.2 3.2 0 0 1-4.5 0"/></svg>',
  expand: '<svg class="icon icon-xs" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 2.5h3.5V6M6 13.5H2.5V10M13.5 2.5 9.2 6.8M2.5 13.5l4.3-4.3"/></svg>',
  status: '<svg class="icon icon-xs" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="M5.5 8.2 7.2 9.9 10.6 6.4"/></svg>',
  collab: '<svg class="icon icon-xs" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="9" rx="1.6"/><circle cx="6" cy="6.8" r="1"/><path d="m13.5 10-2.8-2.8-3.4 3.4-1.5-1.5L2.5 12.5"/></svg>',
  close: '<svg class="icon icon-xs" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4 4 12"/></svg>',
};

// Application state
let state = null;
let view = 'plan';
let collabTab = 'chat';
let selectedGroup = 'All workstreams';
let selectedStatus = 'all';
let searchQuery = '';
let linkCategoryFilter = 'All';
let linkSearchQuery = '';
let activityFilter = 'all';
let drawerTaskId = null;
let pendingOpenTaskId = null;
let drawerCommentsOnly = false;
let lightboxIndex = -1;
let lightboxZoomed = false;
let openedSections = new Set(['Report templates', 'Report acceptance']);
let pendingChatFiles = []; // { file, previewUrl, id }
let lastMessageCount = 0;

let authorName = (localStorage.getItem('cr_author_name') || '').trim();

const allTasks = () => (state ? state.plan.sections.flatMap(s => s.tasks) : []);
const taskStatus = t => state.status[t.id] || t.initial;
const roleDisplay = role => (role === 'owner' ? 'Owner' : 'Client');
const authorDisplay = (role, author) => (author && author.trim() ? author.trim() : roleDisplay(role));

function initials(role, author) {
  const name = authorDisplay(role, author);
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

function formatHost(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatDateTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return 'Today · ' + formatTime(iso);
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  if (d.toDateString() === yest.toDateString()) return 'Yesterday · ' + formatTime(iso);
  return (
    d.toLocaleDateString([], { month: 'short', day: 'numeric' }) +
    ' · ' +
    formatTime(iso)
  );
}

function formatDayLabel(iso) {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return 'Today';
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  if (d.toDateString() === yest.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

function linkifyEscaped(text) {
  const safe = esc(text);
  return safe.replace(
    /(https?:\/\/[^\s<]+)/g,
    '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>'
  );
}

function toast(message, isError = false) {
  const region = $('toastRegion');
  const el = document.createElement('div');
  el.className = 'toast' + (isError ? ' is-error' : '');
  el.textContent = message;
  region.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 200ms ease';
    setTimeout(() => el.remove(), 220);
  }, isError ? 4200 : 2600);
}

const apiUrl = p => `${location.origin}${p}`;

async function apiJson(url, method, payload) {
  const res = await fetch(apiUrl(url), {
    method,
    credentials: 'same-origin',
    headers: {
      ...(payload !== undefined ? { 'Content-Type': 'application/json' } : {}),
      'X-Project-Action': '1',
    },
    ...(payload !== undefined ? { body: JSON.stringify({ ...payload, author: authorName }) } : {}),
  });
  if (res.status === 401) {
    location.replace(location.origin + '/');
    throw new Error('Session expired. Please sign in again.');
  }
  let data = {};
  try {
    data = await res.json();
  } catch {}
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

async function uploadScreenshotFile(file, { caption = '', silent = false } = {}) {
  const res = await fetch(apiUrl('/api/collab/upload'), {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': file.type || 'application/octet-stream',
      'X-Project-Action': '1',
      'X-Filename': encodeURIComponent(file.name || 'screenshot.png'),
      'X-Caption': encodeURIComponent(caption),
      'X-Author': encodeURIComponent(authorName),
      ...(silent ? { 'X-Silent': '1' } : {}),
    },
    body: file,
  });
  if (res.status === 401) {
    location.replace(location.origin + '/');
    throw new Error('Session expired. Please sign in again.');
  }
  let data = {};
  try {
    data = await res.json();
  } catch {}
  if (!res.ok) throw new Error(data.error || 'Upload failed');
  return data.screenshot;
}

// ============================================================
// ROUTING & VIEW SWITCHING
// ============================================================
function syncHashFromState() {
  const target = view === 'collab' ? `#collab/${collabTab}` : `#${view}`;
  if (location.hash !== target) {
    history.replaceState(null, '', target);
  }
}

function readHashToState() {
  const h = (location.hash || '').replace(/^#/, '');
  if (h === 'activity') {
    view = 'activity';
  } else if (h.startsWith('collab')) {
    view = 'collab';
    const sub = h.split('/')[1];
    if (['chat', 'links', 'gallery'].includes(sub)) collabTab = sub;
  } else {
    view = 'plan';
    const maybeTask = h.startsWith('plan/') ? h.split('/')[1] : null;
    if (maybeTask) pendingOpenTaskId = maybeTask;
  }
}

function setView(nextView, nextCollabTab) {
  view = nextView;
  if (nextCollabTab) collabTab = nextCollabTab;
  syncHashFromState();
  renderAll();
  if (view === 'collab' && collabTab === 'chat') {
    scrollChatToBottom();
  }
}

// ============================================================
// RENDERING
// ============================================================
function renderTopbar() {
  const tasks = allTasks();
  const doneCount = tasks.filter(t => taskStatus(t) === 'done').length;
  $('navPlanCount').textContent = `${doneCount}/${tasks.length}`;

  const collabTotal =
    state.collab.messages.length + state.collab.links.length + state.collab.screenshots.length;
  $('navCollabCount').textContent = String(collabTotal);
  $('navActivityCount').textContent = String(state.activity.length);

  document.querySelectorAll('.nav-tab').forEach(btn => {
    btn.classList.toggle('is-active', btn.dataset.view === view);
  });

  const isClient = state.role === 'client';
  const effectiveName = authorName || state.user || '';
  $('roleDot').classList.toggle('is-client', isClient);
  $('accessLabel').textContent = effectiveName
    ? `${effectiveName} · ${roleDisplay(state.role)}`
    : roleDisplay(state.role);
}

function renderPlan() {
  const tasks = allTasks();
  const done = tasks.filter(t => taskStatus(t) === 'done').length;
  const active = tasks.filter(t => taskStatus(t) === 'active').length;
  const open = tasks.length - done - active;
  const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
  const activePct = tasks.length ? Math.round((active / tasks.length) * 100) : 0;

  $('projectIntro').textContent = state.plan.intro;
  $('overallPercent').textContent = `${pct}%`;
  $('overallBar').setAttribute('aria-valuenow', String(pct));
  $('segDone').style.width = `${pct}%`;
  $('segActive').style.width = `${Math.min(activePct, 100 - pct)}%`;

  $('progressStats').innerHTML = `
    <span class="stat-item"><span class="stat-dot is-done"></span><strong>${done}</strong> completed</span>
    <span class="stat-item"><span class="stat-dot is-active"></span><strong>${active}</strong> in progress</span>
    <span class="stat-item"><span class="stat-dot is-open"></span><strong>${open}</strong> not started</span>
  `;

  // Workstream rail
  const groups = ['All workstreams', ...new Set(state.plan.sections.map(s => s.group))];
  $('streamFilters').innerHTML = groups
    .map(g => {
      const groupTasks =
        g === 'All workstreams'
          ? tasks
          : state.plan.sections.filter(s => s.group === g).flatMap(s => s.tasks);
      const gDone = groupTasks.filter(t => taskStatus(t) === 'done').length;
      return `
        <button type="button" class="rail-btn ${selectedGroup === g ? 'is-active' : ''}" data-group="${esc(g)}">
          <span>${esc(g)}</span>
          <span class="rail-btn-meta">${gDone}/${groupTasks.length}</span>
        </button>
      `;
    })
    .join('');

  // Status filter chips
  const statusOptions = [
    ['all', 'All'],
    ['open', 'Not started'],
    ['active', 'In progress'],
    ['done', 'Completed'],
  ];
  $('statusFilters').innerHTML = statusOptions
    .map(
      ([val, label]) => `
      <button type="button" class="chip-btn ${selectedStatus === val ? 'is-active' : ''}" data-status-filter="${val}">
        ${label}
      </button>
    `
    )
    .join('');

  // Provider references
  $('providerRefs').innerHTML = state.plan.references
    .map(
      ([name, url]) => `
      <a class="ref-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">
        <span>${esc(name)}</span>
        ${ICONS.external}
      </a>
    `
    )
    .join('');

  // Precompute comments and subtasks per task
  const commentCounts = new Map();
  for (const ev of state.activity) {
    if (ev.task && ev.task !== 'collab' && (ev.kind === 'comment' || (!ev.kind && !ev.body.startsWith('Set status')))) {
      commentCounts.set(ev.task, (commentCounts.get(ev.task) || 0) + 1);
    }
  }
  const subtaskStats = new Map();
  for (const st of state.subtasks) {
    const cur = subtaskStats.get(st.task) || { total: 0, done: 0 };
    cur.total += 1;
    if (st.done) cur.done += 1;
    subtaskStats.set(st.task, cur);
  }

  const q = searchQuery.trim().toLowerCase();
  const visibleSections = state.plan.sections
    .filter(s => selectedGroup === 'All workstreams' || s.group === selectedGroup)
    .map(s => {
      const filteredTasks = s.tasks.filter(t => {
        if (selectedStatus !== 'all' && taskStatus(t) !== selectedStatus) return false;
        if (q) {
          const hay = `${t.title} ${t.detail} ${s.name} ${s.group}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      return { ...s, filteredTasks };
    })
    .filter(s => s.filteredTasks.length > 0);

  const allExpanded =
    visibleSections.length > 0 && visibleSections.every(s => openedSections.has(s.name));
  $('toggleAllBtn').textContent = allExpanded ? 'Collapse all' : 'Expand all';

  if (visibleSections.length === 0) {
    $('planSections').innerHTML = `
      <div class="section-card empty-state">
        <strong>No matching checklist items</strong>
        <p>Try clearing your search or switching workstream and status filters.</p>
      </div>
    `;
    return;
  }

  $('planSections').innerHTML = visibleSections
    .map(s => {
      const secDone = s.tasks.filter(t => taskStatus(t) === 'done').length;
      const secPct = s.tasks.length ? Math.round((secDone / s.tasks.length) * 100) : 0;
      const isOpen = Boolean(q || selectedStatus !== 'all' || openedSections.has(s.name));

      const rowsHtml = s.filteredTasks
        .map(t => {
          const st = taskStatus(t);
          const cCount = commentCounts.get(t.id) || 0;
          const sub = subtaskStats.get(t.id);
          return `
            <div class="task-row ${st === 'done' ? 'is-done' : ''}">
              <label class="check-box" title="${st === 'done' ? 'Mark as not started' : 'Mark as completed'}">
                <input type="checkbox" data-check="${esc(t.id)}" ${st === 'done' ? 'checked' : ''} aria-label="Mark ${esc(t.title)} completed">
                <span class="check-visual">${ICONS.check}</span>
              </label>

              <button type="button" class="task-trigger" data-open-task="${esc(t.id)}">
                <span class="task-title">${esc(t.title)}</span>
              </button>

              <div class="task-meta-group">
                ${
                  sub
                    ? `<button type="button" class="meta-pill has-items" data-open-task="${esc(t.id)}" title="${sub.done} of ${sub.total} checklist sub-items complete">
                        ${ICONS.checklist}
                        <span>${sub.done}/${sub.total}</span>
                      </button>`
                    : ''
                }
                <button type="button" class="meta-pill ${cCount > 0 ? 'has-items' : ''}" data-open-task="${esc(t.id)}" title="${cCount} comment${cCount === 1 ? '' : 's'} — click to comment">
                  ${ICONS.comment}
                  <span>${cCount > 0 ? cCount : 'Comment'}</span>
                </button>
                <span class="status-select-wrap is-${st}" title="Change status">
                  <select class="status-select" data-status-select="${esc(t.id)}" aria-label="Status for ${esc(t.title)}">
                    <option value="open" ${st === 'open' ? 'selected' : ''}>Not started</option>
                    <option value="active" ${st === 'active' ? 'selected' : ''}>In progress</option>
                    <option value="done" ${st === 'done' ? 'selected' : ''}>Completed</option>
                  </select>
                </span>
              </div>
            </div>
          `;
        })
        .join('');

      return `
        <details class="section-card" data-section-name="${esc(s.name)}" ${isOpen ? 'open' : ''}>
          <summary class="section-summary">
            <div class="section-head-left">
              ${ICONS.chevron}
              <h3 class="section-title">${esc(s.name)}</h3>
              <span class="section-group-pill">${esc(s.group)}</span>
            </div>
            <div class="section-head-right">
              <span class="section-ratio">${secDone}/${s.tasks.length}</span>
              <span class="mini-track" aria-hidden="true"><span class="mini-fill" style="width:${secPct}%"></span></span>
            </div>
          </summary>
          <div class="section-body">
            ${s.intro ? `<p class="section-intro">${esc(s.intro)}</p>` : ''}
            ${rowsHtml}
          </div>
        </details>
      `;
    })
    .join('');

  $('planSections').querySelectorAll('details.section-card').forEach(el => {
    el.addEventListener('toggle', () => {
      if (!el.isConnected) return;
      const name = el.dataset.sectionName;
      if (el.open) openedSections.add(name);
      else openedSections.delete(name);
    });
  });
}

// ============================================================
// COLLABORATION VIEW RENDERING
// ============================================================
function renderCollab() {
  $('chatCount').textContent = String(state.collab.messages.length);
  $('linksCount').textContent = String(state.collab.links.length);
  $('galleryCount').textContent = String(state.collab.screenshots.length);

  document.querySelectorAll('.subtab').forEach(btn => {
    const active = btn.dataset.collabTab === collabTab;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  $('collabPanelChat').hidden = collabTab !== 'chat';
  $('collabPanelLinks').hidden = collabTab !== 'links';
  $('collabPanelGallery').hidden = collabTab !== 'gallery';

  renderChatFeed();
  renderCollabRail();
  renderSharedLinks();
  renderGallery();
}

function renderChatFeed() {
  const feed = $('chatFeed');
  const msgs = state.collab.messages;
  const wasNearBottom =
    feed.scrollHeight - feed.scrollTop - feed.clientHeight < 90 || lastMessageCount === 0;

  if (msgs.length === 0) {
    feed.innerHTML = `
      <div class="empty-state" style="margin:auto">
        <strong>Start the conversation</strong>
        <p>Chat between owner and client, drop links, or paste screenshots directly here. Uploaded screenshots automatically appear in the gallery.</p>
      </div>
    `;
    lastMessageCount = 0;
    return;
  }

  let html = '';
  let lastDay = '';

  for (const m of msgs) {
    const day = formatDayLabel(m.created_at);
    if (day !== lastDay) {
      html += `<div class="chat-day-sep"><span>${esc(day)}</span></div>`;
      lastDay = day;
    }

    const canDelete = state.role === 'owner' || state.role === m.role;
    const linkCard = m.link_url
      ? `
        <a class="msg-link-card" href="${esc(m.link_url)}" target="_blank" rel="noopener noreferrer">
          ${ICONS.link}
          <span class="msg-link-info">
            <span class="msg-link-title">${esc(m.link_title || formatHost(m.link_url))}</span>
            <span class="msg-link-host">${esc(formatHost(m.link_url))}</span>
          </span>
          ${ICONS.external}
        </a>
      `
      : '';

    const shotsHtml =
      m.screenshots && m.screenshots.length > 0
        ? `
          <div class="msg-shots">
            ${m.screenshots
              .map(
                s => `
                <button type="button" class="msg-shot-thumb" data-lightbox-id="${s.id}" title="View screenshot in gallery">
                  <img src="${esc(s.url)}" alt="${esc(s.caption || s.original_name)}" loading="lazy">
                </button>
              `
              )
              .join('')}
          </div>
        `
        : '';

    html += `
      <article class="chat-msg">
        <div class="avatar is-${esc(m.role)}" aria-hidden="true">${esc(initials(m.role, m.author))}</div>
        <div class="chat-msg-body">
          <div class="chat-msg-head">
            <span class="msg-author">${esc(authorDisplay(m.role, m.author))}</span>
            <span class="role-badge is-${esc(m.role)}">${roleDisplay(m.role)}</span>
            <time class="msg-time">${esc(formatTime(m.created_at))}</time>
            ${
              canDelete
                ? `<button type="button" class="btn-icon-sm msg-delete" data-delete-msg="${m.id}" title="Delete message" aria-label="Delete message">${ICONS.trash}</button>`
                : ''
            }
          </div>
          ${m.body ? `<p class="msg-text">${linkifyEscaped(m.body)}</p>` : ''}
          ${linkCard}
          ${shotsHtml}
        </div>
      </article>
    `;
  }

  feed.innerHTML = html;

  if (wasNearBottom || msgs.length > lastMessageCount) {
    scrollChatToBottom();
  }
  lastMessageCount = msgs.length;
}

function scrollChatToBottom() {
  const feed = $('chatFeed');
  if (!feed) return;
  requestAnimationFrame(() => {
    feed.scrollTop = feed.scrollHeight;
  });
}

function renderCollabRail() {
  const shots = state.collab.screenshots.slice(0, 6);
  $('railGallery').innerHTML = shots.length
    ? shots
        .map(
          s => `
          <button type="button" class="mini-shot" data-lightbox-id="${s.id}" title="${esc(s.caption || s.original_name)}">
            <img src="${esc(s.url)}" alt="${esc(s.caption || s.original_name)}" loading="lazy">
          </button>
        `
        )
        .join('')
    : '<p class="empty-mini" style="grid-column:1/-1">Screenshots uploaded in chat or gallery will appear here.</p>';

  const links = state.collab.links.slice(0, 4);
  $('railLinks').innerHTML = links.length
    ? links
        .map(
          l => `
          <a class="mini-link-row" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">
            <span style="min-width:0;flex:1">
              <span class="mini-link-title">${esc(l.title)}</span>
              <span class="mini-link-host">${esc(formatHost(l.url))} · ${esc(l.category)}</span>
            </span>
            ${ICONS.external}
          </a>
        `
        )
        .join('')
    : '<p class="empty-mini">Add staging URLs, design files, or docs in Shared Links.</p>';
}

function renderPendingAttachments() {
  const wrap = $('composerAttachments');
  if (pendingChatFiles.length === 0) {
    wrap.hidden = true;
    wrap.innerHTML = '';
    return;
  }
  wrap.hidden = false;
  wrap.innerHTML = pendingChatFiles
    .map(
      item => `
      <div class="attach-chip">
        <img src="${esc(item.previewUrl)}" alt="${esc(item.file.name)}">
        <button type="button" data-remove-pending="${esc(item.id)}" aria-label="Remove attachment">${ICONS.close}</button>
      </div>
    `
    )
    .join('');
}

function renderSharedLinks() {
  const cats = ['All', 'Preview', 'Design', 'Docs', 'Staging', 'Reference', 'General'];
  $('linkCategoryPills').innerHTML = cats
    .map(
      c => `
      <button type="button" class="chip-btn ${linkCategoryFilter === c ? 'is-active' : ''}" data-link-cat="${esc(c)}">
        ${esc(c)}
      </button>
    `
    )
    .join('');

  const q = linkSearchQuery.trim().toLowerCase();
  const filtered = state.collab.links.filter(l => {
    if (linkCategoryFilter !== 'All' && l.category !== linkCategoryFilter) return false;
    if (q) {
      const hay = `${l.title} ${l.url} ${l.note} ${l.category}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    $('linksGrid').innerHTML = `
      <div class="section-card empty-state" style="grid-column:1/-1">
        <strong>${state.collab.links.length ? 'No matching links' : 'No shared links yet'}</strong>
        <p>${
          state.collab.links.length
            ? 'Adjust your category filter or search term.'
            : 'Add preview builds, Figma mockups, staging environments, or reference docs above.'
        }</p>
      </div>
    `;
    return;
  }

  $('linksGrid').innerHTML = filtered
    .map(l => {
      const canDelete = state.role === 'owner' || state.role === l.role;
      return `
        <article class="link-card">
          <div class="link-card-top">
            <span class="category-tag">${esc(l.category)}</span>
            <div class="link-card-actions">
              <button type="button" class="btn-icon-sm" data-copy-url="${esc(l.url)}" title="Copy URL" aria-label="Copy URL">${ICONS.copy}</button>
              <a class="btn-icon-sm" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer" title="Open link" aria-label="Open link">${ICONS.external}</a>
              ${
                canDelete
                  ? `<button type="button" class="btn-icon-sm btn-danger-ghost" data-delete-link="${l.id}" title="Delete link" aria-label="Delete link">${ICONS.trash}</button>`
                  : ''
              }
            </div>
          </div>
          <div>
            <h3 class="link-card-title"><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.title)}</a></h3>
            <div class="link-card-url">${esc(formatHost(l.url))}</div>
          </div>
          ${l.note ? `<p class="link-card-note">${esc(l.note)}</p>` : ''}
          <div class="link-card-foot">
            <span class="role-badge is-${esc(l.role)}">${esc(authorDisplay(l.role, l.author))}</span>
            <time>${esc(formatDateTime(l.created_at))}</time>
          </div>
        </article>
      `;
    })
    .join('');
}

function renderGallery() {
  const shots = state.collab.screenshots;
  if (shots.length === 0) {
    $('galleryGrid').innerHTML = `
      <div class="section-card empty-state" style="grid-column:1/-1">
        <strong>Your screenshot gallery is empty</strong>
        <p>Upload screenshots above or attach them in Team Chat. Every screenshot is stored locally in the project directory and organized here.</p>
      </div>
    `;
    return;
  }

  $('galleryGrid').innerHTML = shots
    .map(s => {
      const canDelete = state.role === 'owner' || state.role === s.role;
      return `
        <article class="gallery-card">
          <button type="button" class="gallery-thumb-btn" data-lightbox-id="${s.id}" aria-label="Open ${esc(s.caption || s.original_name)} in gallery viewer">
            <img src="${esc(s.url)}" alt="${esc(s.caption || s.original_name)}" loading="lazy">
            <span class="gallery-hover-pill">${ICONS.expand}<span>View</span></span>
          </button>
          <div class="gallery-card-body">
            <div class="gallery-caption">${esc(s.caption || s.original_name)}</div>
            <div class="gallery-meta">
              <span>${esc(formatBytes(s.size_bytes))}</span>
              <time>${esc(formatDateTime(s.created_at))}</time>
            </div>
            <div class="gallery-card-foot">
              <span class="role-badge is-${esc(s.role)}">${esc(authorDisplay(s.role, s.author))}</span>
              <div class="link-card-actions">
                <button type="button" class="btn-icon-sm" data-copy-url="${esc(location.origin + s.url)}" title="Copy image link" aria-label="Copy image link">${ICONS.copy}</button>
                <a class="btn-icon-sm" href="${esc(s.url)}" download="${esc(s.original_name)}" title="Download screenshot" aria-label="Download screenshot">${ICONS.download}</a>
                ${
                  canDelete
                    ? `<button type="button" class="btn-icon-sm btn-danger-ghost" data-delete-shot="${s.id}" title="Delete screenshot" aria-label="Delete screenshot">${ICONS.trash}</button>`
                    : ''
                }
              </div>
            </div>
          </div>
        </article>
      `;
    })
    .join('');
}

// ============================================================
// ACTIVITY VIEW
// ============================================================
function renderActivity() {
  const filters = [
    ['all', 'All activity'],
    ['status', 'Status'],
    ['comment', 'Comments'],
    ['subtask', 'Checklist'],
    ['collab', 'Collaboration'],
  ];

  $('activityFilters').innerHTML = filters
    .map(
      ([k, label]) => `
      <button type="button" class="chip-btn ${activityFilter === k ? 'is-active' : ''}" data-act-filter="${k}">
        ${label}
      </button>
    `
    )
    .join('');

  const taskMap = new Map(allTasks().map(t => [t.id, t]));
  const items = state.activity.filter(ev => {
    const kind = ev.kind || (ev.body.startsWith('Set status') ? 'status' : 'comment');
    return activityFilter === 'all' || kind === activityFilter;
  });

  if (items.length === 0) {
    $('activityFeed').innerHTML = `
      <div class="empty-state">
        <strong>No activity yet</strong>
        <p>Checklist changes, task comments, shared links, and uploaded screenshots will appear here in real time.</p>
      </div>
    `;
    return;
  }

  $('activityFeed').innerHTML = items
    .map(ev => {
      const kind = ev.kind || (ev.body.startsWith('Set status') ? 'status' : 'comment');
      const task = taskMap.get(ev.task);
      const iconMap = {
        status: ICONS.status,
        comment: ICONS.comment,
        subtask: ICONS.checklist,
        collab: ICONS.collab,
      };
      const canDeleteComment =
        kind === 'comment' &&
        ev.task &&
        ev.task !== 'collab' &&
        (state.role === 'owner' || state.role === ev.role);
      return `
        <article class="activity-row">
          <div class="activity-icon kind-${esc(kind)}" aria-hidden="true">${iconMap[kind] || ICONS.comment}</div>
          <div class="activity-content">
            <div class="activity-head">
              <span class="msg-author">${esc(authorDisplay(ev.role, ev.author))}</span>
              <span class="role-badge is-${esc(ev.role)}">${roleDisplay(ev.role)}</span>
              ${
                task
                  ? `<button type="button" class="activity-task-link" data-open-task="${esc(task.id)}">${esc(task.title)}</button>`
                  : ev.task === 'collab'
                  ? `<button type="button" class="activity-task-link" data-jump-collab="chat">Collaboration</button>`
                  : ''
              }
              <time class="msg-time">${esc(formatDateTime(ev.date))}</time>
              ${
                canDeleteComment
                  ? `<button type="button" class="btn-icon-sm btn-danger-ghost comment-delete-btn" data-delete-comment="${ev.id}" title="Delete comment" aria-label="Delete comment">${ICONS.trash}</button>`
                  : ''
              }
            </div>
            <p class="activity-body">${esc(ev.body)}</p>
          </div>
        </article>
      `;
    })
    .join('');
}

// ============================================================
// SLIDE-OVER TASK DETAIL DRAWER
// ============================================================
function openTaskDrawer(taskId) {
  drawerTaskId = taskId;
  renderTaskDrawer();
  $('drawerBackdrop').hidden = false;
  $('taskDrawer').setAttribute('aria-hidden', 'false');
  requestAnimationFrame(() => {
    $('drawerBackdrop').classList.add('is-open');
    $('taskDrawer').classList.add('is-open');
  });
}

function closeTaskDrawer() {
  if (!drawerTaskId) return;
  drawerTaskId = null;
  $('drawerBackdrop').classList.remove('is-open');
  $('taskDrawer').classList.remove('is-open');
  $('taskDrawer').setAttribute('aria-hidden', 'true');
  setTimeout(() => {
    if (!drawerTaskId) $('drawerBackdrop').hidden = true;
  }, 220);
}

function renderTaskDrawer() {
  if (!drawerTaskId || !state) return;
  const section = state.plan.sections.find(s => s.tasks.some(t => t.id === drawerTaskId));
  const task = section ? section.tasks.find(t => t.id === drawerTaskId) : null;
  if (!task) return closeTaskDrawer();

  // Preserve draft input text if re-rendering during poll
  const existingCommentDraft = $('drawerCommentInput')?.value || '';
  const existingSubtaskDraft = $('drawerSubtaskInput')?.value || '';

  const curStatus = taskStatus(task);
  const taskSubtasks = state.subtasks.filter(st => st.task === task.id);
  const doneSub = taskSubtasks.filter(st => st.done).length;
  const taskEvents = state.activity.filter(ev => ev.task === task.id);
  const visibleEvents = drawerCommentsOnly
    ? taskEvents.filter(ev => ev.kind === 'comment' || (!ev.kind && !ev.body.startsWith('Set status')))
    : taskEvents;

  $('drawerCrumbs').innerHTML = `
    <span>${esc(section.group)}</span>
    <span>/</span>
    <span>${esc(section.name)}</span>
  `;

  $('drawerBody').innerHTML = `
    <h2 class="drawer-title" id="drawerTitle">${esc(task.title)}</h2>
    <p class="drawer-desc">${esc(task.detail)}</p>

    <div class="drawer-section">
      <div class="drawer-section-head">
        <h3>Item status</h3>
        <span class="status-pill is-${curStatus}">${STATUS_LABELS[curStatus]}</span>
      </div>
      <div class="status-segment" role="radiogroup" aria-label="Task status">
        ${['open', 'active', 'done']
          .map(
            s => `
            <button type="button" class="status-opt ${curStatus === s ? 'is-selected' : ''}" data-set-status="${s}" role="radio" aria-checked="${curStatus === s}">
              <span class="stat-dot is-${s}"></span>
              <span>${STATUS_LABELS[s]}</span>
            </button>
          `
          )
          .join('')}
      </div>
    </div>

    <div class="drawer-section">
      <div class="drawer-section-head">
        <h3>Action checklist</h3>
        <span class="section-ratio">${doneSub}/${taskSubtasks.length}</span>
      </div>
      <div class="subtask-list">
        ${
          taskSubtasks.length
            ? taskSubtasks
                .map(st => {
                  const canDel = state.role === 'owner' || state.role === st.role;
                  return `
                    <div class="subtask-row ${st.done ? 'is-done' : ''}">
                      <label class="check-box">
                        <input type="checkbox" data-toggle-subtask="${st.id}" ${st.done ? 'checked' : ''} aria-label="Toggle ${esc(st.title)}">
                        <span class="check-visual">${ICONS.check}</span>
                      </label>
                      <span class="subtask-label">${esc(st.title)}</span>
                      ${
                        canDel
                          ? `<button type="button" class="btn-icon-sm btn-danger-ghost" data-delete-subtask="${st.id}" title="Remove checklist item" aria-label="Remove checklist item">${ICONS.trash}</button>`
                          : ''
                      }
                    </div>
                  `;
                })
                .join('')
            : '<p class="empty-mini">Add follow-up checklist items for owner or client to tick off.</p>'
        }
      </div>
      <form class="subtask-form" id="drawerSubtaskForm">
        <input type="text" id="drawerSubtaskInput" maxlength="240" required placeholder="Add a checklist item…" value="${esc(existingSubtaskDraft)}">
        <button type="submit" class="btn btn-ghost btn-sm">Add</button>
      </form>
    </div>

    <div class="drawer-section">
      <div class="drawer-section-head">
        <h3>Comments &amp; updates</h3>
        <button type="button" class="chip-btn ${drawerCommentsOnly ? 'is-active' : ''}" id="drawerFilterCommentsBtn">
          ${drawerCommentsOnly ? 'Comments only' : 'All updates'}
        </button>
      </div>

      <form class="comment-form" id="drawerCommentForm">
        <textarea id="drawerCommentInput" required maxlength="2000" placeholder="Add a comment, feedback, or sign-off note…">${esc(existingCommentDraft)}</textarea>
        <div class="comment-form-foot">
          <span class="composer-hint">Ctrl/Cmd + Enter to post</span>
          <button type="submit" class="btn btn-primary btn-sm" id="drawerCommentBtn">Post comment</button>
        </div>
      </form>

      <div class="comment-thread">
        ${
          visibleEvents.length
            ? visibleEvents
                .map(ev => {
                  const isComment =
                    ev.kind === 'comment' || (!ev.kind && !ev.body.startsWith('Set status'));
                  const canDelete = isComment && (state.role === 'owner' || state.role === ev.role);
                  return `
                    <article class="comment-item ${isComment ? '' : 'is-system'}">
                      <div class="comment-item-head">
                        <span class="msg-author">${esc(authorDisplay(ev.role, ev.author))}</span>
                        <span class="role-badge is-${esc(ev.role)}">${roleDisplay(ev.role)}</span>
                        <time class="msg-time">${esc(formatDateTime(ev.date))}</time>
                        ${
                          canDelete
                            ? `<button type="button" class="btn-icon-sm btn-danger-ghost comment-delete-btn" data-delete-comment="${ev.id}" title="Delete comment" aria-label="Delete comment">${ICONS.trash}</button>`
                            : ''
                        }
                      </div>
                      <p>${linkifyEscaped(ev.body)}</p>
                    </article>
                  `;
                })
                .join('')
            : '<p class="empty-mini">No comments yet. Start the discussion above.</p>'
        }
      </div>
    </div>
  `;

  // Wire drawer forms & controls
  $('drawerBody').querySelectorAll('[data-set-status]').forEach(btn => {
    btn.onclick = () => updateTaskStatus(task.id, btn.dataset.setStatus);
  });

  $('drawerBody').querySelectorAll('[data-toggle-subtask]').forEach(cb => {
    cb.onchange = async () => {
      try {
        await apiJson(`/api/subtasks/${cb.dataset.toggleSubtask}`, 'PATCH', { done: cb.checked });
        await refreshState();
      } catch (err) {
        toast(err.message, true);
        renderTaskDrawer();
      }
    };
  });

  $('drawerBody').querySelectorAll('[data-delete-subtask]').forEach(btn => {
    btn.onclick = async () => {
      try {
        await apiJson(`/api/subtasks/${btn.dataset.deleteSubtask}`, 'DELETE');
        await refreshState();
      } catch (err) {
        toast(err.message, true);
      }
    };
  });

  $('drawerSubtaskForm').onsubmit = async e => {
    e.preventDefault();
    const input = $('drawerSubtaskInput');
    const title = input.value.trim();
    if (!title) return;
    try {
      await apiJson('/api/subtasks', 'POST', { task: task.id, title });
      input.value = '';
      await refreshState();
      toast('Checklist item added');
    } catch (err) {
      toast(err.message, true);
    }
  };

  $('drawerFilterCommentsBtn').onclick = () => {
    drawerCommentsOnly = !drawerCommentsOnly;
    renderTaskDrawer();
  };

  $('drawerCommentInput').onkeydown = e => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      $('drawerCommentForm').requestSubmit();
    }
  };

  $('drawerCommentForm').onsubmit = async e => {
    e.preventDefault();
    const input = $('drawerCommentInput');
    const btn = $('drawerCommentBtn');
    const body = input.value.trim();
    if (!body) return;
    btn.disabled = true;
    try {
      await apiJson('/api/comment', 'POST', { task: task.id, body });
      input.value = '';
      await refreshState();
      toast('Comment posted');
    } catch (err) {
      toast(err.message, true);
    } finally {
      btn.disabled = false;
    }
  };
}

// ============================================================
// LIGHTBOX GALLERY VIEWER
// ============================================================
function openLightboxById(shotId) {
  const idx = state.collab.screenshots.findIndex(s => s.id === Number(shotId));
  if (idx < 0) return;
  lightboxIndex = idx;
  lightboxZoomed = false;
  $('lightbox').hidden = false;
  document.body.style.overflow = 'hidden';
  renderLightbox();
}

function closeLightbox() {
  lightboxIndex = -1;
  lightboxZoomed = false;
  $('lightbox').hidden = true;
  document.body.style.overflow = '';
}

function renderLightbox() {
  if (lightboxIndex < 0 || !state) return;
  const shots = state.collab.screenshots;
  if (shots.length === 0) return closeLightbox();
  if (lightboxIndex >= shots.length) lightboxIndex = shots.length - 1;

  const s = shots[lightboxIndex];
  const canDelete = state.role === 'owner' || state.role === s.role;

  $('lightboxMeta').innerHTML = `
    <span class="role-badge is-${esc(s.role)}">${esc(authorDisplay(s.role, s.author))}</span>
    <span>${esc(s.original_name)}</span>
    <span>·</span>
    <span>${esc(formatBytes(s.size_bytes))}</span>
    <span>·</span>
    <span>${esc(formatDateTime(s.created_at))}</span>
  `;

  $('lightboxImg').src = s.url;
  $('lightboxImg').alt = s.caption || s.original_name;
  $('lightboxImgWrap').classList.toggle('is-zoomed', lightboxZoomed);

  $('lbDownloadBtn').href = s.url;
  $('lbDownloadBtn').download = s.original_name;
  $('lbDeleteBtn').hidden = !canDelete;

  $('lbPrevBtn').hidden = shots.length <= 1;
  $('lbNextBtn').hidden = shots.length <= 1;

  $('lightboxCaptionWrap').innerHTML = `
    <input type="text" class="lb-caption-input" id="lbCaptionInput" maxlength="300" value="${esc(s.caption)}" placeholder="Add a caption for this screenshot…">
    <button type="button" class="btn btn-ghost btn-sm" id="lbSaveCaptionBtn">Save caption</button>
  `;
  $('lightboxCounter').textContent = `${lightboxIndex + 1} of ${shots.length}`;

  const saveCaption = async () => {
    const val = $('lbCaptionInput').value.trim();
    if (val === s.caption) return;
    try {
      await apiJson(`/api/collab/screenshots/${s.id}`, 'PATCH', { caption: val });
      await refreshState();
      toast('Caption updated');
    } catch (err) {
      toast(err.message, true);
    }
  };
  $('lbSaveCaptionBtn').onclick = saveCaption;
  $('lbCaptionInput').onkeydown = e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      saveCaption();
    }
  };
}

// ============================================================
// ACTIONS
// ============================================================
async function updateTaskStatus(taskId, nextStatus) {
  const prev = state.status[taskId];
  state.status[taskId] = nextStatus;
  renderAll();
  try {
    await apiJson('/api/status', 'POST', { task: taskId, status: nextStatus });
    await refreshState();
    toast(`Marked as ${STATUS_LABELS[nextStatus].toLowerCase()}`);
  } catch (err) {
    if (prev === undefined) delete state.status[taskId];
    else state.status[taskId] = prev;
    renderAll();
    toast(err.message, true);
  }
}

function addFilesToChatPending(fileList) {
  const valid = [...fileList].filter(f => /^image\/(png|jpeg|webp|gif)$/i.test(f.type));
  if (valid.length === 0) {
    toast('Please choose PNG, JPEG, WebP, or GIF screenshots', true);
    return;
  }
  for (const file of valid) {
    if (pendingChatFiles.length >= 8) {
      toast('Up to 8 screenshots per message', true);
      break;
    }
    if (file.size > 12 * 1024 * 1024) {
      toast(`${file.name} exceeds the 12 MB limit`, true);
      continue;
    }
    pendingChatFiles.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      file,
      previewUrl: URL.createObjectURL(file),
    });
  }
  renderPendingAttachments();
}

function clearPendingChatFiles() {
  for (const item of pendingChatFiles) {
    URL.revokeObjectURL(item.previewUrl);
  }
  pendingChatFiles = [];
  renderPendingAttachments();
}

async function uploadFilesToGallery(fileList) {
  const valid = [...fileList].filter(f => /^image\/(png|jpeg|webp|gif)$/i.test(f.type));
  if (valid.length === 0) {
    toast('Only PNG, JPEG, WebP, or GIF images are supported', true);
    return;
  }
  const captionInput = $('galleryCaptionInput');
  const caption = captionInput.value.trim();
  const btn = $('galleryBrowseBtn');
  btn.disabled = true;
  btn.textContent = `Uploading ${valid.length}…`;
  try {
    let uploaded = 0;
    for (const file of valid) {
      await uploadScreenshotFile(file, { caption, silent: false });
      uploaded += 1;
    }
    captionInput.value = '';
    await refreshState();
    toast(`Uploaded ${uploaded} screenshot${uploaded === 1 ? '' : 's'} to gallery`);
  } catch (err) {
    toast(err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Choose images';
  }
}

function renderAll() {
  if (!state) return;
  $('loadingSkeleton').hidden = true;
  $('viewPlan').hidden = view !== 'plan';
  $('viewCollab').hidden = view !== 'collab';
  $('viewActivity').hidden = view !== 'activity';

  renderTopbar();
  if (view === 'plan') renderPlan();
  if (view === 'collab') renderCollab();
  if (view === 'activity') renderActivity();
  if (drawerTaskId) renderTaskDrawer();
  if (lightboxIndex >= 0) renderLightbox();
}

async function refreshState() {
  const res = await fetch(apiUrl('/api/state'), { cache: 'no-store', credentials: 'same-origin' });
  if (res.status === 401) {
    location.replace(location.origin + '/');
    return;
  }
  if (!res.ok) throw new Error('Could not load project workspace. Refresh to sign in again.');
  state = await res.json();
  $('syncText').textContent = 'Synced ' + formatTime(new Date().toISOString());
  renderAll();
  if (pendingOpenTaskId) {
    const id = pendingOpenTaskId;
    pendingOpenTaskId = null;
    if (allTasks().some(t => t.id === id)) openTaskDrawer(id);
  }
}

// ============================================================
// EVENT WIRING
// ============================================================
function bindEvents() {
  // Primary nav tabs
  document.querySelectorAll('.nav-tab').forEach(btn => {
    btn.onclick = () => setView(btn.dataset.view);
  });

  // Collab sub-tabs
  document.querySelectorAll('.subtab').forEach(btn => {
    btn.onclick = () => setView('collab', btn.dataset.collabTab);
  });

  // Jump buttons (e.g. "View gallery" / "Manage" / Activity collab link)
  document.addEventListener('click', e => {
    const jump = e.target.closest('[data-jump-collab]');
    if (jump) {
      setView('collab', jump.dataset.jumpCollab);
      return;
    }
    const openTask = e.target.closest('[data-open-task]');
    if (openTask) {
      openTaskDrawer(openTask.dataset.openTask);
      return;
    }
    const lb = e.target.closest('[data-lightbox-id]');
    if (lb) {
      openLightboxById(lb.dataset.lightboxId);
      return;
    }
    const delComment = e.target.closest('[data-delete-comment]');
    if (delComment) {
      delComment.disabled = true;
      apiJson(`/api/comments/${delComment.dataset.deleteComment}`, 'DELETE')
        .then(() => refreshState())
        .then(() => toast('Comment deleted'))
        .catch(err => {
          delComment.disabled = false;
          toast(err.message, true);
        });
      return;
    }
    const copy = e.target.closest('[data-copy-url]');
    if (copy) {
      navigator.clipboard?.writeText(copy.dataset.copyUrl).then(
        () => toast('Link copied to clipboard'),
        () => toast('Unable to copy link', true)
      );
    }
  });

  // Plan filters & actions
  $('streamFilters').onclick = e => {
    const btn = e.target.closest('[data-group]');
    if (!btn) return;
    selectedGroup = btn.dataset.group;
    renderPlan();
  };

  $('statusFilters').onclick = e => {
    const btn = e.target.closest('[data-status-filter]');
    if (!btn) return;
    selectedStatus = btn.dataset.statusFilter;
    renderPlan();
  };

  $('planSearch').oninput = e => {
    searchQuery = e.target.value;
    renderPlan();
  };

  $('toggleAllBtn').onclick = () => {
    const visible = state.plan.sections.filter(
      s => selectedGroup === 'All workstreams' || s.group === selectedGroup
    );
    const allOpen = visible.every(s => openedSections.has(s.name));
    if (allOpen) visible.forEach(s => openedSections.delete(s.name));
    else visible.forEach(s => openedSections.add(s.name));
    renderPlan();
  };

  $('planSections').onchange = e => {
    if (e.target.dataset.check) {
      updateTaskStatus(e.target.dataset.check, e.target.checked ? 'done' : 'open');
    } else if (e.target.dataset.statusSelect) {
      updateTaskStatus(e.target.dataset.statusSelect, e.target.value);
    }
  };

  $('planSections').onclick = e => {
    const cycleBtn = e.target.closest('[data-cycle-status]');
    if (cycleBtn) {
      const id = cycleBtn.dataset.cycleStatus;
      const task = allTasks().find(t => t.id === id);
      if (task) updateTaskStatus(id, NEXT_STATUS[taskStatus(task)]);
    }
  };

  // Drawer closing
  $('closeDrawerBtn').onclick = closeTaskDrawer;
  $('drawerBackdrop').onclick = closeTaskDrawer;

  // Log out
  $('logoutBtn').onclick = async () => {
    const btn = $('logoutBtn');
    btn.disabled = true;
    try {
      await fetch(apiUrl('/api/logout'), {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'X-Project-Action': '1' },
      });
    } catch {}
    localStorage.removeItem('cr_author_name');
    location.replace(location.origin + '/');
  };

  // Identity modal
  $('identityBtn').onclick = () => {
    $('identityRoleText').textContent = state.user
      ? `${state.user} (${roleDisplay(state.role)})`
      : roleDisplay(state.role);
    $('identityNameInput').value = authorName;
    $('identityNameInput').placeholder = state.user
      ? `Default: ${state.user}`
      : 'e.g. Sarah, Alex, Dr. Patel';
    $('clearIdentityBtn').textContent = state.user
      ? `Reset to ${state.user}`
      : 'Use role only';
    $('identityDialog').showModal();
  };
  $('closeIdentityBtn').onclick = () => $('identityDialog').close();
  $('clearIdentityBtn').onclick = () => {
    authorName = '';
    localStorage.removeItem('cr_author_name');
    $('identityDialog').close();
    renderTopbar();
    toast(state.user ? `Using account name (${state.user})` : 'Using role label only');
  };
  $('identityForm').onsubmit = e => {
    e.preventDefault();
    authorName = $('identityNameInput').value.trim().slice(0, 60);
    if (authorName) localStorage.setItem('cr_author_name', authorName);
    else localStorage.removeItem('cr_author_name');
    $('identityDialog').close();
    renderTopbar();
    toast(
      authorName
        ? `Display name set to ${authorName}`
        : state.user
        ? `Using account name (${state.user})`
        : 'Using role label only'
    );
  };

  // Chat composer tools
  $('chatUploadBtn').onclick = () => $('chatFileInput').click();
  $('chatFileInput').onchange = e => {
    if (e.target.files?.length) addFilesToChatPending(e.target.files);
    e.target.value = '';
  };

  $('composerAttachments').onclick = e => {
    const rem = e.target.closest('[data-remove-pending]');
    if (!rem) return;
    const idx = pendingChatFiles.findIndex(f => f.id === rem.dataset.removePending);
    if (idx >= 0) {
      URL.revokeObjectURL(pendingChatFiles[idx].previewUrl);
      pendingChatFiles.splice(idx, 1);
      renderPendingAttachments();
    }
  };

  $('chatLinkToggleBtn').onclick = () => {
    const row = $('composerLinkRow');
    row.hidden = !row.hidden;
    if (!row.hidden) $('chatLinkUrl').focus();
  };
  $('closeChatLinkBtn').onclick = () => {
    $('chatLinkUrl').value = '';
    $('chatLinkTitle').value = '';
    $('composerLinkRow').hidden = true;
  };

  $('chatInput').onkeydown = e => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      $('chatForm').requestSubmit();
    }
  };

  // Paste screenshot into chat or gallery
  document.addEventListener('paste', e => {
    if (view !== 'collab') return;
    const files = [...(e.clipboardData?.items || [])]
      .filter(item => item.kind === 'file' && item.type.startsWith('image/'))
      .map(item => item.getAsFile())
      .filter(Boolean);
    if (files.length === 0) return;

    if (collabTab === 'chat') {
      e.preventDefault();
      addFilesToChatPending(files);
      toast('Screenshot attached from clipboard');
    } else if (collabTab === 'gallery') {
      e.preventDefault();
      uploadFilesToGallery(files);
    }
  });

  // Drag & drop onto chat shell
  const chatZone = $('chatDropZone');
  chatZone.ondragover = e => {
    e.preventDefault();
    chatZone.classList.add('is-dragging');
  };
  chatZone.ondragleave = () => chatZone.classList.remove('is-dragging');
  chatZone.ondrop = e => {
    e.preventDefault();
    chatZone.classList.remove('is-dragging');
    if (e.dataTransfer?.files?.length) addFilesToChatPending(e.dataTransfer.files);
  };

  // Send chat message
  $('chatForm').onsubmit = async e => {
    e.preventDefault();
    const input = $('chatInput');
    const body = input.value.trim();
    const linkUrl = $('composerLinkRow').hidden ? '' : $('chatLinkUrl').value.trim();
    const linkTitle = $('composerLinkRow').hidden ? '' : $('chatLinkTitle').value.trim();
    const saveToLinks = $('chatSaveLink').checked;

    if (!body && !linkUrl && pendingChatFiles.length === 0) return;

    const btn = $('chatSendBtn');
    btn.disabled = true;
    try {
      const screenshotIds = [];
      for (const item of pendingChatFiles) {
        const uploaded = await uploadScreenshotFile(item.file, {
          caption: body.slice(0, 180),
          silent: true,
        });
        screenshotIds.push(uploaded.id);
      }

      await apiJson('/api/collab/messages', 'POST', {
        body,
        linkUrl,
        linkTitle,
        saveToLinks,
        screenshotIds,
      });

      input.value = '';
      $('chatLinkUrl').value = '';
      $('chatLinkTitle').value = '';
      $('composerLinkRow').hidden = true;
      clearPendingChatFiles();
      await refreshState();
      scrollChatToBottom();
    } catch (err) {
      toast(err.message, true);
    } finally {
      btn.disabled = false;
    }
  };

  // Delete chat message
  $('chatFeed').onclick = async e => {
    const del = e.target.closest('[data-delete-msg]');
    if (!del) return;
    try {
      await apiJson(`/api/collab/messages/${del.dataset.deleteMsg}`, 'DELETE');
      await refreshState();
      toast('Message removed');
    } catch (err) {
      toast(err.message, true);
    }
  };

  // Shared links form & filters
  $('addLinkForm').onsubmit = async e => {
    e.preventDefault();
    const btn = $('addLinkBtn');
    btn.disabled = true;
    try {
      await apiJson('/api/collab/links', 'POST', {
        url: $('linkUrlInput').value.trim(),
        title: $('linkTitleInput').value.trim(),
        category: $('linkCategoryInput').value,
        note: $('linkNoteInput').value.trim(),
        shareInChat: $('linkShareChat').checked,
      });
      $('linkUrlInput').value = '';
      $('linkTitleInput').value = '';
      $('linkNoteInput').value = '';
      $('linkShareChat').checked = false;
      await refreshState();
      toast('Link added to workspace');
    } catch (err) {
      toast(err.message, true);
    } finally {
      btn.disabled = false;
    }
  };

  $('linkCategoryPills').onclick = e => {
    const btn = e.target.closest('[data-link-cat]');
    if (!btn) return;
    linkCategoryFilter = btn.dataset.linkCat;
    renderSharedLinks();
  };

  $('linkSearch').oninput = e => {
    linkSearchQuery = e.target.value;
    renderSharedLinks();
  };

  $('linksGrid').onclick = async e => {
    const del = e.target.closest('[data-delete-link]');
    if (!del) return;
    try {
      await apiJson(`/api/collab/links/${del.dataset.deleteLink}`, 'DELETE');
      await refreshState();
      toast('Link removed');
    } catch (err) {
      toast(err.message, true);
    }
  };

  // Gallery upload zone & delete
  $('galleryBrowseBtn').onclick = () => $('galleryFileInput').click();
  $('galleryFileInput').onchange = e => {
    if (e.target.files?.length) uploadFilesToGallery(e.target.files);
    e.target.value = '';
  };

  const gZone = $('galleryDropZone');
  gZone.ondragover = e => {
    e.preventDefault();
    gZone.classList.add('is-dragging');
  };
  gZone.ondragleave = () => gZone.classList.remove('is-dragging');
  gZone.ondrop = e => {
    e.preventDefault();
    gZone.classList.remove('is-dragging');
    if (e.dataTransfer?.files?.length) uploadFilesToGallery(e.dataTransfer.files);
  };

  $('galleryGrid').onclick = async e => {
    const del = e.target.closest('[data-delete-shot]');
    if (!del) return;
    try {
      await apiJson(`/api/collab/screenshots/${del.dataset.deleteShot}`, 'DELETE');
      await refreshState();
      toast('Screenshot deleted');
    } catch (err) {
      toast(err.message, true);
    }
  };

  // Lightbox controls
  $('lbCloseBtn').onclick = closeLightbox;
  $('lightboxStage').onclick = e => {
    if (e.target === $('lightboxStage')) closeLightbox();
  };
  $('lbZoomBtn').onclick = () => {
    lightboxZoomed = !lightboxZoomed;
    $('lightboxImgWrap').classList.toggle('is-zoomed', lightboxZoomed);
  };
  $('lightboxImg').onclick = () => {
    lightboxZoomed = !lightboxZoomed;
    $('lightboxImgWrap').classList.toggle('is-zoomed', lightboxZoomed);
  };
  $('lbPrevBtn').onclick = () => {
    const len = state.collab.screenshots.length;
    if (len < 2) return;
    lightboxIndex = (lightboxIndex - 1 + len) % len;
    lightboxZoomed = false;
    renderLightbox();
  };
  $('lbNextBtn').onclick = () => {
    const len = state.collab.screenshots.length;
    if (len < 2) return;
    lightboxIndex = (lightboxIndex + 1) % len;
    lightboxZoomed = false;
    renderLightbox();
  };
  $('lbDeleteBtn').onclick = async () => {
    const s = state.collab.screenshots[lightboxIndex];
    if (!s) return;
    try {
      await apiJson(`/api/collab/screenshots/${s.id}`, 'DELETE');
      await refreshState();
      toast('Screenshot deleted');
    } catch (err) {
      toast(err.message, true);
    }
  };

  // Activity filter pills
  $('activityFilters').onclick = e => {
    const btn = e.target.closest('[data-act-filter]');
    if (!btn) return;
    activityFilter = btn.dataset.actFilter;
    renderActivity();
  };

  // Global keyboard shortcuts
  document.addEventListener('keydown', e => {
    if (lightboxIndex >= 0) {
      if (e.key === 'Escape') closeLightbox();
      else if (e.key === 'ArrowLeft' && document.activeElement?.id !== 'lbCaptionInput') {
        $('lbPrevBtn').click();
      } else if (e.key === 'ArrowRight' && document.activeElement?.id !== 'lbCaptionInput') {
        $('lbNextBtn').click();
      }
      return;
    }
    if (e.key === 'Escape' && drawerTaskId) {
      closeTaskDrawer();
    }
  });

  window.addEventListener('hashchange', () => {
    readHashToState();
    renderAll();
  });
}

// ============================================================
// BOOTSTRAP
// ============================================================
readHashToState();
bindEvents();

refreshState().catch(err => {
  $('loadingSkeleton').hidden = true;
  toast(err.message, true);
});

setInterval(() => {
  if (document.hidden) return;
  if (lightboxIndex >= 0 && document.activeElement?.id === 'lbCaptionInput') return;
  refreshState().catch(() => {});
}, 15000);
