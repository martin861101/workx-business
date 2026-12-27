import ThemeSwitcher from '../components/ThemeSwitcher.jsx';
import WorkspaceNav from '../components/WorkspaceNav.jsx';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FolderKanban,
  Hash,
  Image as ImageIcon,
  LayoutGrid,
  LayoutList,
  Link2,
  ListChecks,
  LogOut,
  MessageSquare,
  Search,
  Settings2,
  Trash2,
  Upload,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  apiRequest,
  authorNameDisplay,
  formatBytes,
  formatDateTime,
  formatDayLabel,
  formatHost,
  formatTime,
  initialsFor,
  isSupportedImageFile,
  LINK_CATEGORIES,
  MAX_SCREENSHOT_BYTES,
  roleLabel,
  snapshotUploadFile,
  STATUS_LABELS,
  uploadProjectScreenshot,
} from '../lib/api.js';
import ProjectFilesView from '../components/ProjectFilesView.jsx';

function LinkifiedText({ text, mentions = [] }) {
  const mentionNames = (Array.isArray(mentions) ? mentions : [])
    .flatMap(m => [m?.name, m?.handle].filter(Boolean))
    .map(s => String(s).trim())
    .filter(s => s.length > 1)
    .sort((a, b) => b.length - a.length);

  const raw = String(text || '');
  const parts = raw.split(/(https?:\/\/[^\s]+)/g);
  return (
    <>
      {parts.map((part, i) => {
        if (/^https?:\/\//.test(part)) {
          return (
            <a key={i} href={part} target="_blank" rel="noopener noreferrer">
              {part}
            </a>
          );
        }
        if (mentionNames.length === 0) {
          return <React.Fragment key={i}>{part}</React.Fragment>;
        }
        const escaped = mentionNames.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        const re = new RegExp(`(@(?:${escaped.join('|')}))`, 'gi');
        const sub = part.split(re);
        return (
          <React.Fragment key={i}>
            {sub.map((seg, j) =>
              seg.startsWith('@') && re.test(seg) ? (
                <span key={j} className="mention-pill">
                  {seg}
                </span>
              ) : (
                <React.Fragment key={j}>{seg}</React.Fragment>
              )
            )}
          </React.Fragment>
        );
      })}
    </>
  );
}

export default function ProjectWorkspace({
  slug,
  user,
  projects = [],
  onSelectProject,
  onViewAllProjects,
  navigate,
  onLogout,
  notify,
  onProfile,
  onCollaboratorEnabled,
}) {
  const [state, setState] = useState(null);
  const [loading, setLoading] = useState(true);
  const [syncedAt, setSyncedAt] = useState('');
  const [view, setView] = useState('plan'); // plan | files | collab | activity
  const [collabTab, setCollabTab] = useState('chat'); // chat | links | gallery
  const [selectedFileId, setSelectedFileId] = useState(null);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const switcherRef = useRef(null);

  // Plan filters
  const [selectedGroup, setSelectedGroup] = useState('All workstreams');
  const [addingMilestone, setAddingMilestone] = useState(false);
  const [selectedStatus, setSelectedStatus] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [openedSections, setOpenedSections] = useState(new Set());
  const initializedOpenRef = useRef(false);

  // Task drawer
  const [drawerTaskId, setDrawerTaskId] = useState(null);
  const [drawerCommentsOnly, setDrawerCommentsOnly] = useState(false);
  const [subtaskDraft, setSubtaskDraft] = useState('');
  const [commentDraft, setCommentDraft] = useState('');
  const [postingComment, setPostingComment] = useState(false);

  // Chat composer
  const [chatText, setChatText] = useState('');
  const [pendingMentions, setPendingMentions] = useState([]);
  const [pendingRefs, setPendingRefs] = useState([]);
  const [mentionQuery, setMentionQuery] = useState(null);
  const [refQuery, setRefQuery] = useState(null);
  const [showRefPicker, setShowRefPicker] = useState(false);
  const [showChatLink, setShowChatLink] = useState(false);
  const [chatLinkUrl, setChatLinkUrl] = useState('');
  const [chatLinkTitle, setChatLinkTitle] = useState('');
  const [chatSaveLink, setChatSaveLink] = useState(true);
  const [pendingFiles, setPendingFiles] = useState([]);
  const [sendingChat, setSendingChat] = useState(false);
  const [chatDragging, setChatDragging] = useState(false);
  const chatFileRef = useRef(null);
  const chatFeedRef = useRef(null);
  const chatInputRef = useRef(null);

  // Shared links
  const [linkUrl, setLinkUrl] = useState('');
  const [linkTitle, setLinkTitle] = useState('');
  const [linkCategory, setLinkCategory] = useState('Preview');
  const [linkNote, setLinkNote] = useState('');
  const [linkShareChat, setLinkShareChat] = useState(false);
  const [linkCatFilter, setLinkCatFilter] = useState('All');
  const [linkSearch, setLinkSearch] = useState('');
  const [addingLink, setAddingLink] = useState(false);

  // Gallery & Lightbox
  const [galleryCaption, setGalleryCaption] = useState('');
  const [uploadingGallery, setUploadingGallery] = useState(false);
  const [galleryDragging, setGalleryDragging] = useState(false);
  const galleryFileRef = useRef(null);
  const [lightboxIdx, setLightboxIdx] = useState(-1);
  const [lightboxZoomed, setLightboxZoomed] = useState(false);
  const [lbCaptionDraft, setLbCaptionDraft] = useState('');

  // Activity filter
  const [activityFilter, setActivityFilter] = useState('all');

  const isDeveloper = user.accountType === 'developer';

  const loadState = useCallback(
    async (silent = false) => {
      try {
        const data = await apiRequest(`/api/projects/${slug}/state`);
        if (data.user?.collaborator && onCollaboratorEnabled) {
          onCollaboratorEnabled(slug);
          return;
        }
        setState(data);
        setSyncedAt(formatTime(new Date().toISOString()));
        if (!initializedOpenRef.current && data.sections?.length) {
          initializedOpenRef.current = true;
          setOpenedSections(new Set(data.sections.slice(0, 2).map(s => s.id)));
        }
      } catch (err) {
        if (err.status === 401) {
          navigate('/');
          return;
        }
        if (!silent) notify(err.message, true);
      } finally {
        setLoading(false);
      }
    },
    [slug, navigate, notify, onCollaboratorEnabled]
  );

  useEffect(() => {
    initializedOpenRef.current = false;
    setState(null);
    setDrawerTaskId(null);
    setSelectedFileId(null);
    setLightboxIdx(-1);
    setLightboxZoomed(false);
    setView('plan');
    setSelectedGroup('All workstreams');
    setSelectedStatus('all');
    setSearchQuery('');
    setSwitcherOpen(false);
    setLoading(true);
    loadState(false);
  }, [slug, loadState]);

  useEffect(() => {
    if (!switcherOpen) return;
    function onDocClick(e) {
      if (switcherRef.current && !switcherRef.current.contains(e.target)) {
        setSwitcherOpen(false);
      }
    }
    function onKey(e) {
      if (e.key === 'Escape') setSwitcherOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [switcherOpen]);

  useEffect(() => {
    const id = setInterval(() => {
      if (document.hidden) return;
      loadState(true);
    }, 15000);
    return () => clearInterval(id);
  }, [loadState]);

  // Lightbox keyboard & caption sync
  const screenshots = state?.collab?.screenshots || [];
  const activeShot = lightboxIdx >= 0 ? screenshots[lightboxIdx] || null : null;

  useEffect(() => {
    if (activeShot) setLbCaptionDraft(activeShot.caption || '');
  }, [activeShot?.id]);

  useEffect(() => {
    function onKey(e) {
      if (lightboxIdx >= 0) {
        if (e.key === 'Escape') {
          setLightboxIdx(-1);
          setLightboxZoomed(false);
        } else if (e.key === 'ArrowLeft' && document.activeElement?.tagName !== 'INPUT') {
          setLightboxIdx(i => (i - 1 + screenshots.length) % screenshots.length);
          setLightboxZoomed(false);
        } else if (e.key === 'ArrowRight' && document.activeElement?.tagName !== 'INPUT') {
          setLightboxIdx(i => (i + 1) % screenshots.length);
          setLightboxZoomed(false);
        }
        return;
      }
      if (e.key === 'Escape' && drawerTaskId != null) {
        setDrawerTaskId(null);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxIdx, screenshots.length, drawerTaskId]);

  // Paste screenshot handler when on Collab tab
  useEffect(() => {
    function onPaste(e) {
      if (view !== 'collab' || !state?.project?.clientUpload) return;
      const files = [...(e.clipboardData?.items || [])]
        .filter(item => item.kind === 'file' && item.type.startsWith('image/'))
        .map(item => item.getAsFile())
        .filter(Boolean);
      if (files.length === 0) return;
      e.preventDefault();
      if (collabTab === 'chat') {
        addPendingChatFiles(files);
        notify('Screenshot attached from clipboard');
      } else if (collabTab === 'gallery') {
        handleGalleryUpload(files);
      }
    }
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [view, collabTab, slug, state?.project?.clientUpload]);

  const allTasks = useMemo(
    () => (state?.sections || []).flatMap(s => s.tasks || []),
    [state?.sections]
  );

  const taskMap = useMemo(() => new Map(allTasks.map(t => [t.id, t])), [allTasks]);

  const commentCounts = useMemo(() => {
    const map = new Map();
    for (const ev of state?.activity || []) {
      if (ev.taskId && ev.kind === 'comment') {
        map.set(ev.taskId, (map.get(ev.taskId) || 0) + 1);
      }
    }
    return map;
  }, [state?.activity]);

  const subtaskStats = useMemo(() => {
    const map = new Map();
    for (const st of state?.subtasks || []) {
      const cur = map.get(st.taskId) || { total: 0, done: 0 };
      cur.total += 1;
      if (st.done) cur.done += 1;
      map.set(st.taskId, cur);
    }
    return map;
  }, [state?.subtasks]);

  // ============================================================
  // MUTATIONS
  // ============================================================
  async function updateTaskStatus(taskId, nextStatus) {
    // Optimistic update
    setState(prev => {
      if (!prev) return prev;
      return {
        ...prev,
        sections: prev.sections.map(s => ({
          ...s,
          tasks: s.tasks.map(t => (t.id === taskId ? { ...t, status: nextStatus } : t)),
        })),
      };
    });
    try {
      await apiRequest(`/api/projects/${slug}/status`, {
        method: 'POST',
        body: { taskId, status: nextStatus },
      });
      await loadState(true);
      notify(`Marked as ${STATUS_LABELS[nextStatus].toLowerCase()}`);
    } catch (err) {
      notify(err.message, true);
      await loadState(true);
    }
  }

  async function handlePostComment(e) {
    e.preventDefault();
    if (!drawerTaskId || !commentDraft.trim()) return;
    setPostingComment(true);
    try {
      await apiRequest(`/api/projects/${slug}/comments`, {
        method: 'POST',
        body: { taskId: drawerTaskId, body: commentDraft.trim() },
      });
      setCommentDraft('');
      await loadState(true);
      notify('Comment posted');
    } catch (err) {
      notify(err.message, true);
    } finally {
      setPostingComment(false);
    }
  }

  async function handleDeleteComment(commentId) {
    try {
      await apiRequest(`/api/projects/${slug}/comments/${commentId}`, { method: 'DELETE' });
      await loadState(true);
      notify('Comment deleted');
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function addMilestone(event, sectionId) {
    event.preventDefault();
    const form = event.currentTarget;
    const title = form.elements.title.value.trim();
    if (!title) return;
    if (addingMilestone) return;
    setAddingMilestone(true);
    try {
      await apiRequest(`/api/projects/${slug}/milestones`, {
        method: 'POST', body: { sectionId, title },
      });
      form.reset();
      setSelectedStatus('all');
      setSearchQuery('');
      await loadState(true);
      notify('Milestone added');
    } catch (err) {
      notify(err.message, true);
    } finally {
      setAddingMilestone(false);
    }
  }

  async function handleAddSubtask(e) {
    e.preventDefault();
    if (!drawerTaskId || !subtaskDraft.trim()) return;
    try {
      await apiRequest(`/api/projects/${slug}/subtasks`, {
        method: 'POST',
        body: { taskId: drawerTaskId, title: subtaskDraft.trim() },
      });
      setSubtaskDraft('');
      await loadState(true);
      notify('Checklist item added');
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleToggleSubtask(subId, done) {
    try {
      await apiRequest(`/api/projects/${slug}/subtasks/${subId}`, {
        method: 'PATCH',
        body: { done },
      });
      await loadState(true);
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleDeleteSubtask(subId) {
    try {
      await apiRequest(`/api/projects/${slug}/subtasks/${subId}`, { method: 'DELETE' });
      await loadState(true);
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function addPendingChatFiles(fileList, resetInput) {
    const valid = [...fileList].filter(isSupportedImageFile);
    if (!valid.length) {
      resetInput?.();
      return notify('Choose PNG, JPEG, WebP, or GIF screenshots', true);
    }
    try {
      const snapped = [];
      for (const file of valid.slice(0, 8)) {
        snapped.push(await snapshotUploadFile(file, MAX_SCREENSHOT_BYTES));
      }
      setPendingFiles(prev => [
        ...prev,
        ...snapped.slice(0, Math.max(0, 8 - prev.length)).map(file => ({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          file,
          previewUrl: URL.createObjectURL(file),
        })),
      ]);
    } catch (err) {
      notify(err.message, true);
    } finally {
      resetInput?.();
    }
  }

  const participants = state?.participants || [];
  const filteredMentionParticipants = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    return participants.filter(
      p => !q || p.name.toLowerCase().includes(q) || p.handle.toLowerCase().includes(q)
    );
  }, [participants, mentionQuery]);

  const taggableRefs = useMemo(() => {
    const fileItems = (state?.files || []).map(f => ({
      kind: 'file',
      id: f.id,
      title: f.title,
      sub: f.category || 'File',
    }));
    const shotItems = (state?.collab?.screenshots || []).map(s => ({
      kind: 'screenshot',
      id: s.id,
      title: s.caption || s.originalName || `Screenshot #${s.id}`,
      sub: 'Image',
      thumb: s.url,
    }));
    return [...fileItems, ...shotItems];
  }, [state?.files, state?.collab?.screenshots]);

  const filteredRefItems = useMemo(() => {
    const q = (refQuery ?? '').toLowerCase();
    return taggableRefs.filter(
      r => !q || r.title.toLowerCase().includes(q) || r.sub.toLowerCase().includes(q)
    );
  }, [taggableRefs, refQuery]);

  function handleChatInputChange(val) {
    setChatText(val);
    const mMatch = val.match(/(?:^|\s)@([^\s@#]{0,30})$/);
    if (mMatch) {
      setMentionQuery(mMatch[1]);
      setRefQuery(null);
      setShowRefPicker(false);
      return;
    }
    setMentionQuery(null);
    const rMatch = val.match(/(?:^|\s)#([^\s@#]{0,30})$/);
    if (rMatch) {
      setRefQuery(rMatch[1]);
      setShowRefPicker(true);
    } else if (refQuery !== null) {
      setRefQuery(null);
      setShowRefPicker(false);
    }
  }

  function insertMention(p) {
    setChatText(prev => prev.replace(/(^|\s)@[^\s@#]{0,30}$/, `$1@${p.name} `));
    setPendingMentions(prev => (prev.some(x => x.key === p.key) ? prev : [...prev, p]));
    setMentionQuery(null);
    chatInputRef.current?.focus();
  }

  function addChatRef(item) {
    if (refQuery !== null) {
      setChatText(prev => prev.replace(/(^|\s)#[^\s@#]{0,30}$/, '$1'));
    }
    setPendingRefs(prev =>
      prev.some(r => r.kind === item.kind && r.id === item.id) ? prev : [...prev, item]
    );
    setRefQuery(null);
    setShowRefPicker(false);
    chatInputRef.current?.focus();
  }

  async function handleSendChat(e) {
    e.preventDefault();
    const body = chatText.trim();
    const linkU = showChatLink ? chatLinkUrl.trim() : '';
    const linkT = showChatLink ? chatLinkTitle.trim() : '';
    if (!body && !linkU && pendingFiles.length === 0 && pendingRefs.length === 0) return;

    setSendingChat(true);
    try {
      const screenshotIds = [];
      for (const item of pendingFiles) {
        const up = await uploadProjectScreenshot(slug, item.file, {
          caption: body.slice(0, 180),
          silent: true,
        });
        screenshotIds.push(up.screenshot.id);
      }
      const res = await apiRequest(`/api/projects/${slug}/collab/messages`, {
        method: 'POST',
        body: {
          body,
          linkUrl: linkU,
          linkTitle: linkT,
          saveToLinks: chatSaveLink,
          screenshotIds,
          mentions: pendingMentions.map(p => ({ key: p.key, name: p.name, handle: p.handle })),
          references: pendingRefs.map(r => ({ kind: r.kind, id: r.id, title: r.title })),
        },
      });
      pendingFiles.forEach(p => URL.revokeObjectURL(p.previewUrl));
      setPendingFiles([]);
      setPendingMentions([]);
      setPendingRefs([]);
      setMentionQuery(null);
      setRefQuery(null);
      setShowRefPicker(false);
      setChatText('');
      setChatLinkUrl('');
      setChatLinkTitle('');
      setShowChatLink(false);
      await loadState(true);
      if (res?.mentionNotification?.emailSent) {
        notify('Mention notification email sent');
      }
      requestAnimationFrame(() => {
        if (chatFeedRef.current) {
          chatFeedRef.current.scrollTop = chatFeedRef.current.scrollHeight;
        }
      });
    } catch (err) {
      notify(err.message, true);
    } finally {
      setSendingChat(false);
    }
  }

  async function handleDeleteMessage(msgId) {
    try {
      await apiRequest(`/api/projects/${slug}/collab/messages/${msgId}`, { method: 'DELETE' });
      await loadState(true);
      notify('Message removed');
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleAddLink(e) {
    e.preventDefault();
    if (!linkUrl.trim()) return;
    setAddingLink(true);
    try {
      await apiRequest(`/api/projects/${slug}/collab/links`, {
        method: 'POST',
        body: {
          url: linkUrl.trim(),
          title: linkTitle.trim(),
          category: linkCategory,
          note: linkNote.trim(),
          shareInChat: linkShareChat,
        },
      });
      setLinkUrl('');
      setLinkTitle('');
      setLinkNote('');
      setLinkShareChat(false);
      await loadState(true);
      notify('Link added to workspace');
    } catch (err) {
      notify(err.message, true);
    } finally {
      setAddingLink(false);
    }
  }

  async function handleDeleteLink(linkId) {
    try {
      await apiRequest(`/api/projects/${slug}/collab/links/${linkId}`, { method: 'DELETE' });
      await loadState(true);
      notify('Link removed');
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleGalleryUpload(fileList, resetInput) {
    const valid = [...fileList].filter(isSupportedImageFile);
    if (!valid.length) {
      resetInput?.();
      return notify('Only PNG, JPEG, WebP, or GIF images are supported', true);
    }
    setUploadingGallery(true);
    try {
      const snapped = [];
      for (const file of valid) {
        snapped.push(await snapshotUploadFile(file, MAX_SCREENSHOT_BYTES));
      }
      resetInput?.();

      for (const file of snapped) {
        await uploadProjectScreenshot(slug, file, { caption: galleryCaption.trim(), silent: false });
      }
      setGalleryCaption('');
      await loadState(true);
      notify(`Uploaded ${snapped.length} screenshot${snapped.length === 1 ? '' : 's'} to gallery`);
    } catch (err) {
      notify(err.message, true);
    } finally {
      resetInput?.();
      setUploadingGallery(false);
    }
  }

  async function handleDeleteScreenshot(shotId) {
    try {
      await apiRequest(`/api/projects/${slug}/collab/screenshots/${shotId}`, { method: 'DELETE' });
      await loadState(true);
      notify('Screenshot deleted');
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleSaveLbCaption() {
    if (!activeShot || lbCaptionDraft.trim() === (activeShot.caption || '')) return;
    try {
      await apiRequest(`/api/projects/${slug}/collab/screenshots/${activeShot.id}`, {
        method: 'PATCH',
        body: { caption: lbCaptionDraft.trim() },
      });
      await loadState(true);
      notify('Caption updated');
    } catch (err) {
      notify(err.message, true);
    }
  }

  if (loading || !state) {
    return (
      <div className="portal-page">
        <p className="portal-sub">Loading project workspace…</p>
      </div>
    );
  }

  const project = state.project;
  const doneCount = allTasks.filter(t => t.status === 'done').length;
  const activeCount = allTasks.filter(t => t.status === 'active').length;
  const openCount = allTasks.length - doneCount - activeCount;
  const pct = allTasks.length ? Math.round((doneCount / allTasks.length) * 100) : 0;
  const activePct = allTasks.length ? Math.round((activeCount / allTasks.length) * 100) : 0;
  const collabTotal =
    state.collab.messages.length + state.collab.links.length + state.collab.screenshots.length;

  const groups = ['All workstreams', ...new Set(state.sections.map(s => s.group))];
  const q = searchQuery.trim().toLowerCase();
  const visibleSections = state.sections
    .filter(s => selectedGroup === 'All workstreams' || s.group === selectedGroup)
    .map(s => ({
      ...s,
      filteredTasks: s.tasks.filter(t => {
        if (selectedStatus !== 'all' && t.status !== selectedStatus) return false;
        if (q) {
          const hay = `${t.title} ${t.detail} ${s.name} ${s.group}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      }),
    }))
    .filter(s => s.filteredTasks.length > 0 || (s.canAddMilestone && !q && selectedStatus === 'all'));

  const allExpanded =
    visibleSections.length > 0 && visibleSections.every(s => openedSections.has(s.id));

  const filteredLinks = state.collab.links.filter(l => {
    if (linkCatFilter !== 'All' && l.category !== linkCatFilter) return false;
    if (linkSearch.trim()) {
      const hay = `${l.title} ${l.url} ${l.note} ${l.category}`.toLowerCase();
      if (!hay.includes(linkSearch.trim().toLowerCase())) return false;
    }
    return true;
  });

  const filteredActivity = state.activity.filter(
    ev => activityFilter === 'all' || ev.kind === activityFilter
  );

  // Active drawer data
  const drawerSection = drawerTaskId
    ? state.sections.find(s => s.tasks.some(t => t.id === drawerTaskId))
    : null;
  const drawerTask = drawerSection
    ? drawerSection.tasks.find(t => t.id === drawerTaskId)
    : null;
  const drawerSubtasks = drawerTask
    ? state.subtasks.filter(st => st.taskId === drawerTask.id)
    : [];
  const drawerEvents = drawerTask
    ? state.activity.filter(
        ev => ev.taskId === drawerTask.id && (!drawerCommentsOnly || ev.kind === 'comment')
      )
    : [];

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            {project.logoPath ? (
              <img src={project.logoPath} alt={project.name} className="brand-logo" />
            ) : (
              <span
                className="brand-monogram"
                style={{ background: project.accentColor || 'var(--accent, #5b21b6)' }}
              >
                {project.name.slice(0, 2).toUpperCase()}
              </span>
            )}
            <span className="brand-sep" aria-hidden="true" />
            {projects.length > 1 && onSelectProject ? (
              <div className="project-switcher-wrap" ref={switcherRef}>
                <button
                  type="button"
                  className="project-switcher-btn"
                  onClick={() => setSwitcherOpen(o => !o)}
                  aria-expanded={switcherOpen}
                  aria-haspopup="listbox"
                >
                  <span className="brand-title">{project.name}</span>
                  <ChevronDown size={14} />
                </button>
                {switcherOpen && (
                  <div className="project-switcher-menu" role="listbox" aria-label="Switch project">
                    <div className="project-switcher-label">Your Projects ({projects.length})</div>
                    <div className="project-switcher-list">
                      {projects.map(p => {
                        const isCurrent = p.slug === project.slug;
                        const pTotal = p.stats?.totalTasks || 0;
                        const pDone = p.stats?.doneTasks || 0;
                        const pPct = pTotal ? Math.round((pDone / pTotal) * 100) : 0;
                        return (
                          <button
                            key={p.slug}
                            type="button"
                            role="option"
                            aria-selected={isCurrent}
                            className={`project-switcher-item ${isCurrent ? 'is-active' : ''}`}
                            onClick={() => {
                              setSwitcherOpen(false);
                              if (!isCurrent) onSelectProject(p.slug);
                            }}
                          >
                            <span
                              className="project-switcher-dot"
                              style={{ background: p.accentColor || 'var(--accent, #5b21b6)' }}
                            />
                            <span className="project-switcher-info">
                              <span className="project-switcher-name">{p.name}</span>
                              <span className="project-switcher-sub">
                                {p.businessName || p.slug} · {pPct}%
                              </span>
                            </span>
                            {isCurrent && <Check size={14} className="project-switcher-check" />}
                          </button>
                        );
                      })}
                    </div>
                    {onViewAllProjects && (
                      <button
                        type="button"
                        className="project-switcher-footer"
                        onClick={() => {
                          setSwitcherOpen(false);
                          onViewAllProjects();
                        }}
                      >
                        <LayoutGrid size={13} />
                        <span>View all projects</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <span className="brand-title">{project.name}</span>
            )}
          </div>



          <div className="topbar-meta">
            <ThemeSwitcher />
            <button type="button" onClick={onProfile} className="identity-btn" title="My profile">
              {user.avatar ? <img className="scope-avatar" src={user.avatar} alt="" /> : <span className="role-dot is-client" />}
              <span className="identity-name">{user.displayName}</span>
            </button>
            <button type="button" className="logout-btn" onClick={onLogout} title="Sign out" aria-label="Sign out">
              <LogOut size={15} />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </header>

      <div className="workx-body">
        <WorkspaceNav onViewAllProjects={onViewAllProjects} onProfile={onProfile}>
          <div className="primary-nav" aria-label="Workspace sections">
            <button
              type="button"
              className={`nav-tab ${view === 'plan' ? 'is-active' : ''}`}
              onClick={() => setView('plan')}
            >
              <LayoutList size={15} />
              <span>Plan</span>
              <span className="nav-count">
                {doneCount}/{allTasks.length}
              </span>
            </button>
            <button
              type="button"
              className={`nav-tab ${view === 'files' ? 'is-active' : ''}`}
              onClick={() => setView('files')}
            >
              <FileText size={15} />
              <span>Files</span>
              <span className="nav-count">{(state.files || []).length}</span>
            </button>
            <button
              type="button"
              className={`nav-tab ${view === 'collab' ? 'is-active' : ''}`}
              onClick={() => setView('collab')}
            >
              <MessageSquare size={15} />
              <span>Collab</span>
              <span className="nav-count">{collabTotal}</span>
            </button>
            <button
              type="button"
              className={`nav-tab ${view === 'activity' ? 'is-active' : ''}`}
              onClick={() => setView('activity')}
            >
              <Activity size={15} />
              <span>Activity</span>
              <span className="nav-count">{state.activity.length}</span>
            </button>
          </div>
        </WorkspaceNav>
      <main className="workspace">
        {/* ==================== PLAN VIEW ==================== */}
        {view === 'plan' && (
          <section>
            <div className="overview-panel">
              <div>
                <div className="overview-title-row">
                  <h1>{project.name}</h1>
                  <span className="sync-pill">
                    <span className="sync-dot" aria-hidden="true" />
                    <span>{syncedAt ? `Synced ${syncedAt}` : 'Live workspace'}</span>
                  </span>
                </div>
                {project.intro && <p className="overview-intro">{project.intro}</p>}
              </div>

              <div className="overview-progress">
                <div className="progress-head">
                  <span className="progress-label">Implementation progress</span>
                  <span className="progress-pct">{pct}%</span>
                </div>
                <div className="segmented-bar">
                  <span className="seg-done" style={{ width: `${pct}%` }} />
                  <span
                    className="seg-active"
                    style={{ width: `${Math.min(activePct, 100 - pct)}%` }}
                  />
                </div>
                <div className="progress-stats">
                  <span className="stat-item">
                    <span className="stat-dot is-done" />
                    <strong>{doneCount}</strong> completed
                  </span>
                  <span className="stat-item">
                    <span className="stat-dot is-active" />
                    <strong>{activeCount}</strong> in progress
                  </span>
                  <span className="stat-item">
                    <span className="stat-dot is-open" />
                    <strong>{openCount}</strong> not started
                  </span>
                </div>
              </div>
            </div>

            <div className="plan-layout">
              <aside className="rail">
                <div>
                  <h2 className="rail-heading">Workstreams</h2>
                  <div className="rail-list">
                    {groups.map(g => {
                      const gTasks =
                        g === 'All workstreams'
                          ? allTasks
                          : state.sections.filter(s => s.group === g).flatMap(s => s.tasks);
                      const gDone = gTasks.filter(t => t.status === 'done').length;
                      return (
                        <button
                          key={g}
                          type="button"
                          className={`rail-btn ${selectedGroup === g ? 'is-active' : ''}`}
                          onClick={() => setSelectedGroup(g)}
                        >
                          <span>{g}</span>
                          <span className="rail-btn-meta">
                            {gDone}/{gTasks.length}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="rail-divider" />

                <div>
                  <h2 className="rail-heading">Status</h2>
                  <div className="rail-chips">
                    {[
                      ['all', 'All'],
                      ['open', 'Not started'],
                      ['active', 'In progress'],
                      ['done', 'Completed'],
                    ].map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        className={`chip-btn ${selectedStatus === val ? 'is-active' : ''}`}
                        onClick={() => setSelectedStatus(val)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {project.references?.length > 0 && (
                  <>
                    <div className="rail-divider" />
                    <div>
                      <h2 className="rail-heading">References</h2>
                      <div className="ref-list">
                        {project.references.map(([label, url], idx) => (
                          <a
                            key={idx}
                            className="ref-link"
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <span>{label}</span>
                            <ExternalLink size={13} />
                          </a>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </aside>

              <div>
                <div className="toolbar">
                  <label className="search-field">
                    <Search size={15} />
                    <input
                      type="search"
                      enterKeyHint="search"
                      value={searchQuery}
                      onChange={e => setSearchQuery(e.target.value)}
                      placeholder="Search checklist items or specifications…"
                    />
                  </label>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      if (allExpanded) setOpenedSections(new Set());
                      else setOpenedSections(new Set(visibleSections.map(s => s.id)));
                    }}
                  >
                    {allExpanded ? 'Collapse all' : 'Expand all'}
                  </button>
                </div>

                {visibleSections.length === 0 ? (
                  <div className="section-card empty-state">
                    <strong>No matching checklist items</strong>
                    <p>Try clearing your search or switching workstream and status filters.</p>
                  </div>
                ) : (
                  <div className="sections-stack">
                    {visibleSections.map(sec => {
                      const secDone = sec.tasks.filter(t => t.status === 'done').length;
                      const secPct = sec.tasks.length
                        ? Math.round((secDone / sec.tasks.length) * 100)
                        : 0;
                      const isOpen = Boolean(
                        q || selectedStatus !== 'all' || openedSections.has(sec.id)
                      );
                      return (
                        <div className="section-card" key={sec.id}>
                          <button
                            type="button"
                            className="section-summary"
                            onClick={() =>
                              setOpenedSections(prev => {
                                const next = new Set(prev);
                                if (next.has(sec.id)) next.delete(sec.id);
                                else next.add(sec.id);
                                return next;
                              })
                            }
                          >
                            <div className="section-head-left">
                              {isOpen ? (
                                <ChevronDown size={17} color="var(--ink-muted)" />
                              ) : (
                                <ChevronRight size={17} color="var(--ink-muted)" />
                              )}
                              <h3 className="section-title">{sec.name}</h3>
                              <span className="section-group-pill">{sec.group}</span>
                            </div>
                            <div className="section-head-right">
                              <span className="section-ratio">
                                {secDone}/{sec.tasks.length}
                              </span>
                              <span className="mini-track">
                                <span className="mini-fill" style={{ width: `${secPct}%` }} />
                              </span>
                            </div>
                          </button>

                          {isOpen && (
                            <div className="section-body">
                              {sec.intro && <p className="section-intro">{sec.intro}</p>}
                              {sec.filteredTasks.map(t => {
                                const cCount = commentCounts.get(t.id) || 0;
                                const sub = subtaskStats.get(t.id);
                                return (
                                  <div
                                    className={`task-row ${t.status === 'done' ? 'is-done' : ''}`}
                                    key={t.id}
                                  >
                                    {isDeveloper ? (
                                      <label className="check-box">
                                        <input
                                          type="checkbox"
                                          checked={t.status === 'done'}
                                          onChange={e =>
                                            updateTaskStatus(t.id, e.target.checked ? 'done' : 'open')
                                          }
                                          aria-label={`Mark ${t.title} completed`}
                                        />
                                        <span className="check-visual">
                                          <Check size={13} strokeWidth={2.5} />
                                        </span>
                                      </label>
                                    ) : (
                                      <span
                                        className={`readonly-check is-${t.status}`}
                                        aria-hidden="true"
                                        title={STATUS_LABELS[t.status]}
                                      >
                                        {t.status === 'done' ? (
                                          <Check size={12} strokeWidth={2.6} />
                                        ) : t.status === 'active' ? (
                                          <span className="readonly-active-dot" />
                                        ) : null}
                                      </span>
                                    )}

                                    <button
                                      type="button"
                                      className="task-trigger"
                                      onClick={() => setDrawerTaskId(t.id)}
                                    >
                                      <span className="task-title">{t.title}</span>
                                    </button>

                                    <div className="task-meta-group">
                                      {sub && (
                                        <button
                                          type="button"
                                          className="meta-pill has-items"
                                          onClick={() => setDrawerTaskId(t.id)}
                                        >
                                          <ListChecks size={13} />
                                          <span>
                                            {sub.done}/{sub.total}
                                          </span>
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        className={`meta-pill ${cCount > 0 ? 'has-items' : ''}`}
                                        onClick={() => setDrawerTaskId(t.id)}
                                      >
                                        <MessageSquare size={13} />
                                        <span>{cCount > 0 ? cCount : 'Comment'}</span>
                                      </button>
                                      {isDeveloper ? (
                                        <span className={`status-select-wrap is-${t.status}`}>
                                          <select
                                            className="status-select"
                                            value={t.status}
                                            aria-label={`Status for ${t.title}`}
                                            onChange={e => updateTaskStatus(t.id, e.target.value)}
                                          >
                                            <option value="open">Not started</option>
                                            <option value="active">In progress</option>
                                            <option value="done">Completed</option>
                                          </select>
                                        </span>
                                      ) : (
                                        <span className={`status-pill is-${t.status}`}>
                                          {STATUS_LABELS[t.status]}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                              {sec.canAddMilestone && (
                                <form className="scope-actions" onSubmit={event => addMilestone(event, sec.id)}>
                                  <input name="title" aria-label={`New milestone in ${sec.name}`} className="scope-input"
                                    placeholder="New milestone" required maxLength={200} />
                                  <button className="btn btn-primary btn-sm" type="submit" disabled={addingMilestone}>Add milestone</button>
                                </form>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {/* ==================== FILES VIEW ==================== */}
        {view === 'files' && (
          <ProjectFilesView
            slug={slug}
            projectName={project.name}
            files={state.files || []}
            folders={state.folders || []}
            role={state.role}
            canUpload={state.role==='owner'||state.project.clientUpload}
            onRefresh={() => loadState(true)}
            notify={notify}
            selectedFileId={selectedFileId}
            onSelectFileId={setSelectedFileId}
          />
        )}

        {/* ==================== COLLAB VIEW ==================== */}
        {view === 'collab' && (
          <section>
            <div className="view-header">
              <div>
                <h1>Collaboration</h1>
                <p className="view-sub">
                  Shared team chat, project links, and screenshot gallery for {project.name}.
                </p>
              </div>
              <div className="subtabs">
                <button
                  type="button"
                  className={`subtab ${collabTab === 'chat' ? 'is-active' : ''}`}
                  onClick={() => setCollabTab('chat')}
                >
                  <MessageSquare size={14} />
                  <span>Team Chat</span>
                  <span className="subtab-count">{state.collab.messages.length}</span>
                </button>
                <button
                  type="button"
                  className={`subtab ${collabTab === 'links' ? 'is-active' : ''}`}
                  onClick={() => setCollabTab('links')}
                >
                  <Link2 size={14} />
                  <span>Shared Links</span>
                  <span className="subtab-count">{state.collab.links.length}</span>
                </button>
                <button
                  type="button"
                  className={`subtab ${collabTab === 'gallery' ? 'is-active' : ''}`}
                  onClick={() => setCollabTab('gallery')}
                >
                  <ImageIcon size={14} />
                  <span>Gallery</span>
                  <span className="subtab-count">{screenshots.length}</span>
                </button>
              </div>
            </div>

            {collabTab === 'chat' && (
              <div className="chat-layout">
                <div
                  className={`chat-shell ${chatDragging ? 'is-dragging' : ''}`}
                  onDragOver={e => {
                    e.preventDefault();
                    setChatDragging(true);
                  }}
                  onDragLeave={() => setChatDragging(false)}
                  onDrop={e => {
                    e.preventDefault();
                    setChatDragging(false);
                    if (e.dataTransfer?.files?.length) addPendingChatFiles(e.dataTransfer.files);
                  }}
                >
                  <div className="chat-feed" ref={chatFeedRef}>
                    {state.collab.messages.length === 0 ? (
                      <div className="empty-state" style={{ margin: 'auto' }}>
                        <strong>Start the conversation</strong>
                        <p>
                          Send messages, drop links, or paste screenshots (Ctrl+V). Screenshots attached here automatically appear in the gallery.
                        </p>
                      </div>
                    ) : (
                      state.collab.messages.map((m, i) => {
                        const day = formatDayLabel(m.createdAt);
                        const prevDay =
                          i > 0 ? formatDayLabel(state.collab.messages[i - 1].createdAt) : '';
                        const canDelete = state.role === 'owner';
                        return (
                          <React.Fragment key={m.id}>
                            {day !== prevDay && (
                              <div className="chat-day-sep">
                                <span>{day}</span>
                              </div>
                            )}
                            <article className="chat-msg">
                              <div className={`avatar is-${m.role}`}>
                                {initialsFor(m.role, m.author)}
                              </div>
                              <div className="chat-msg-body">
                                <div className="chat-msg-head">
                                  <span className="msg-author">
                                    {authorNameDisplay(m.role, m.author)}
                                  </span>
                                  <span className={`role-badge is-${m.role}`}>
                                    {m.role==='owner' ? state.project.ownerName : roleLabel(m.role)}
                                  </span>
                                  <time className="msg-time">{formatTime(m.createdAt)}</time>
                                  {canDelete && (
                                    <button
                                      type="button"
                                      className="btn-icon-sm btn-danger-ghost msg-delete"
                                      onClick={() => handleDeleteMessage(m.id)}
                                      title="Delete message"
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  )}
                                </div>
                                {m.body && (
                                  <p className="msg-text">
                                    <LinkifiedText text={m.body} mentions={m.mentions} />
                                  </p>
                                )}
                                {m.references?.length > 0 && (
                                  <div className="chat-ref-list">
                                    {m.references.map((ref, ri) => (
                                      <button
                                        key={`${ref.kind}-${ref.id}-${ri}`}
                                        type="button"
                                        className="chat-ref-chip"
                                        onClick={() => {
                                          if (ref.kind === 'file') {
                                            setSelectedFileId(ref.id);
                                            setView('files');
                                          } else {
                                            const idx = screenshots.findIndex(x => x.id === ref.id);
                                            if (idx >= 0) setLightboxIdx(idx);
                                          }
                                        }}
                                      >
                                        {ref.kind === 'screenshot' ? <ImageIcon size={13} /> : <FileText size={13} />}
                                        <span>{ref.title || ref.originalName || 'Reference'}</span>
                                      </button>
                                    ))}
                                  </div>
                                )}
                                {m.linkUrl && (
                                  <a
                                    className="msg-link-card"
                                    href={m.linkUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                  >
                                    <Link2 size={15} />
                                    <span>
                                      <span className="msg-link-title">
                                        {m.linkTitle || formatHost(m.linkUrl)}
                                      </span>
                                      <span className="msg-link-host">{formatHost(m.linkUrl)}</span>
                                    </span>
                                    <ExternalLink size={13} />
                                  </a>
                                )}
                                {m.screenshots?.length > 0 && (
                                  <div className="msg-shots">
                                    {m.screenshots.map(s => (
                                      <button
                                        key={s.id}
                                        type="button"
                                        className="msg-shot-thumb"
                                        onClick={() => {
                                          const idx = screenshots.findIndex(x => x.id === s.id);
                                          if (idx >= 0) setLightboxIdx(idx);
                                        }}
                                      >
                                        <img src={s.url} alt={s.caption || s.originalName} />
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </article>
                          </React.Fragment>
                        );
                      })
                    )}
                  </div>

                  {(state.role==='owner'||state.project.clientComment) && <form className="chat-composer" onSubmit={handleSendChat}>
                    {pendingFiles.length > 0 && (
                      <div className="composer-attachments">
                        {pendingFiles.map(item => (
                          <div className="attach-chip" key={item.id}>
                            <img src={item.previewUrl} alt={item.file.name} />
                            <button
                              type="button"
                              onClick={() => {
                                URL.revokeObjectURL(item.previewUrl);
                                setPendingFiles(prev => prev.filter(p => p.id !== item.id));
                              }}
                              aria-label="Remove attachment"
                            >
                              <X size={12} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {showChatLink && (
                      <div className="composer-link-row">
                        <div className="composer-link-fields">
                          <input
                            type="url"
                            placeholder="https://preview.example.com"
                            value={chatLinkUrl}
                            onChange={e => setChatLinkUrl(e.target.value)}
                          />
                          <input
                            type="text"
                            placeholder="Link label (optional)"
                            value={chatLinkTitle}
                            onChange={e => setChatLinkTitle(e.target.value)}
                          />
                        </div>
                        <div className="composer-link-opts">
                          <label className="inline-check">
                            <input
                              type="checkbox"
                              checked={chatSaveLink}
                              onChange={e => setChatSaveLink(e.target.checked)}
                            />
                            <span>Also save to Shared Links</span>
                          </label>
                          <button
                            type="button"
                            className="btn-icon-sm"
                            onClick={() => setShowChatLink(false)}
                          >
                            <X size={14} />
                          </button>
                        </div>
                      </div>
                    )}

                    {pendingRefs.length > 0 && (
                      <div className="chat-ref-list" style={{ marginBottom: 8 }}>
                        {pendingRefs.map(r => (
                          <span key={`${r.kind}-${r.id}`} className="chat-ref-chip is-draft">
                            {r.kind === 'screenshot' ? <ImageIcon size={13} /> : <FileText size={13} />}
                            <span>{r.title}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setPendingRefs(prev =>
                                  prev.filter(x => !(x.kind === r.kind && x.id === r.id))
                                )
                              }
                              aria-label="Remove reference"
                            >
                              <X size={11} />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="composer-input-wrap" style={{ position: 'relative' }}>
                      {mentionQuery !== null && filteredMentionParticipants.length > 0 && (
                        <div className="chat-autocomplete" role="listbox" aria-label="Mention project member">
                          <div className="chat-autocomplete-head">Tag someone (sends email notification)</div>
                          {filteredMentionParticipants.slice(0, 8).map(p => (
                            <button
                              key={p.key}
                              type="button"
                              className="chat-autocomplete-item"
                              onMouseDown={e => {
                                e.preventDefault();
                                insertMention(p);
                              }}
                            >
                              <span className="chat-ac-name">{p.name}</span>
                              <span className="chat-ac-meta">
                                @{p.handle} · {p.roleLabel}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}

                      {showRefPicker && (
                        <div className="chat-autocomplete" role="listbox" aria-label="Reference file or image">
                          <div className="chat-autocomplete-head">
                            <span>Reference uploaded file or image</span>
                            <button
                              type="button"
                              className="btn-icon-sm"
                              onClick={() => {
                                setShowRefPicker(false);
                                setRefQuery(null);
                              }}
                            >
                              <X size={12} />
                            </button>
                          </div>
                          {filteredRefItems.length === 0 ? (
                            <div className="chat-ac-empty">No uploaded files or images found.</div>
                          ) : (
                            filteredRefItems.slice(0, 10).map(item => (
                              <button
                                key={`${item.kind}-${item.id}`}
                                type="button"
                                className="chat-autocomplete-item"
                                onMouseDown={e => {
                                  e.preventDefault();
                                  addChatRef(item);
                                }}
                              >
                                {item.kind === 'screenshot' ? <ImageIcon size={14} /> : <FileText size={14} />}
                                <span className="chat-ac-name">{item.title}</span>
                                <span className="chat-ac-meta">{item.sub}</span>
                              </button>
                            ))
                          )}
                        </div>
                      )}

                      <textarea
                        ref={chatInputRef}
                        rows={2}
                        value={chatText}
                        onChange={e => handleChatInputChange(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Escape') {
                            setMentionQuery(null);
                            setRefQuery(null);
                            setShowRefPicker(false);
                            return;
                          }
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            if (mentionQuery !== null && filteredMentionParticipants.length > 0) {
                              insertMention(filteredMentionParticipants[0]);
                              return;
                            }
                            if (refQuery !== null && filteredRefItems.length > 0) {
                              addChatRef(filteredRefItems[0]);
                              return;
                            }
                            handleSendChat(e);
                          }
                        }}
                        placeholder="Write a message, type @ to tag someone or # to reference a file/image…"
                      />
                    </div>

                    <div className="composer-bar">
                      <div className="composer-tools">
                        {state.project.clientUpload && (
                          <>
                            <input
                              ref={chatFileRef}
                              type="file"
                              accept="image/png,image/jpeg,image/webp,image/gif"
                              multiple
                              hidden
                              onChange={e => {
                                const input = e.currentTarget;
                                if (input.files?.length) {
                                  void addPendingChatFiles(input.files, () => {
                                    input.value = '';
                                  });
                                } else {
                                  input.value = '';
                                }
                              }}
                            />
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => chatFileRef.current?.click()}
                            >
                              <ImageIcon size={14} />
                              <span>Screenshot</span>
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => {
                            setMentionQuery(null);
                            setShowRefPicker(v => !v);
                          }}
                          title="Tag an uploaded file or image"
                        >
                          <Hash size={14} />
                          <span>Tag file/image</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => setShowChatLink(v => !v)}
                        >
                          <Link2 size={14} />
                          <span>Attach link</span>
                        </button>
                      </div>
                      <div className="composer-submit">
                        <span className="composer-hint">Enter to send · Shift+Enter new line</span>
                        <button
                          type="submit"
                          className="btn btn-primary btn-sm"
                          disabled={sendingChat}
                        >
                          <span>{sendingChat ? 'Sending…' : 'Send'}</span>
                          <ArrowRight size={14} />
                        </button>
                      </div>
                    </div>
                  </form>}
                </div>

                <aside className="collab-rail">
                  <div className="rail-card">
                    <div className="rail-card-head">
                      <h2>Recent screenshots</h2>
                      <button
                        type="button"
                        className="text-link"
                        onClick={() => setCollabTab('gallery')}
                      >
                        View gallery
                      </button>
                    </div>
                    {screenshots.length === 0 ? (
                      <p className="empty-mini">Screenshots uploaded here will appear in gallery.</p>
                    ) : (
                      <div className="mini-gallery">
                        {screenshots.slice(0, 6).map((s, idx) => (
                          <button
                            key={s.id}
                            type="button"
                            className="mini-shot"
                            onClick={() => setLightboxIdx(idx)}
                          >
                            <img src={s.url} alt={s.caption || s.originalName} />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="rail-card">
                    <div className="rail-card-head">
                      <h2>Shared links</h2>
                      <button
                        type="button"
                        className="text-link"
                        onClick={() => setCollabTab('links')}
                      >
                        View all
                      </button>
                    </div>
                    {state.collab.links.length === 0 ? (
                      <p className="empty-mini">Add staging URLs, mockups, or reference docs.</p>
                    ) : (
                      <div className="mini-links">
                        {state.collab.links.slice(0, 4).map(l => (
                          <a
                            key={l.id}
                            className="mini-link-row"
                            href={l.url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <span style={{ minWidth: 0, flex: 1 }}>
                              <span className="mini-link-title">{l.title}</span>
                              <span className="mini-link-host">
                                {formatHost(l.url)} · {l.category}
                              </span>
                            </span>
                            <ExternalLink size={13} />
                          </a>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="rail-card">
                    <div className="rail-card-head">
                      <h2>Recent files</h2>
                      <button
                        type="button"
                        className="text-link"
                        onClick={() => setView('files')}
                      >
                        All files
                      </button>
                    </div>
                    {(state.files || []).length === 0 ? (
                      <p className="empty-mini">Upload PDFs, DOCX, or link Google Docs in Files.</p>
                    ) : (
                      <div className="mini-links">
                        {(state.files || []).slice(0, 4).map(f => (
                          <button
                            key={f.id}
                            type="button"
                            className="mini-link-row"
                            style={{ width: '100%', textAlign: 'left' }}
                            onClick={() => {
                              setSelectedFileId(f.id);
                              setView('files');
                            }}
                          >
                            <span style={{ minWidth: 0, flex: 1 }}>
                              <span className="mini-link-title">{f.title}</span>
                              <span className="mini-link-host">
                                {f.sourceType === 'external'
                                  ? f.providerLabel || 'Cloud Doc'
                                  : formatBytes(f.sizeBytes)}{' '}
                                · {f.category}
                              </span>
                            </span>
                            <FileText size={13} />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </aside>
              </div>
            )}

            {collabTab === 'links' && (
              <div>
                {(state.role==='owner'||state.project.clientComment) && <form className="add-link-card" onSubmit={handleAddLink}>
                  <div className="add-link-grid">
                    <label className="field">
                      <span>URL</span>
                      <input
                        type="url"
                        required
                        value={linkUrl}
                        onChange={e => setLinkUrl(e.target.value)}
                        placeholder="https://staging.example.com"
                      />
                    </label>
                    <label className="field">
                      <span>Title</span>
                      <input
                        type="text"
                        required
                        value={linkTitle}
                        onChange={e => setLinkTitle(e.target.value)}
                        placeholder="Staging preview build"
                      />
                    </label>
                    <label className="field">
                      <span>Category</span>
                      <select value={linkCategory} onChange={e => setLinkCategory(e.target.value)}>
                        {LINK_CATEGORIES.map(c => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="add-link-footer">
                    <input
                      type="text"
                      className="note-input"
                      value={linkNote}
                      onChange={e => setLinkNote(e.target.value)}
                      placeholder="Optional note or context for this link…"
                    />
                    <label className="inline-check">
                      <input
                        type="checkbox"
                        checked={linkShareChat}
                        onChange={e => setLinkShareChat(e.target.checked)}
                      />
                      <span>Post to Team Chat</span>
                    </label>
                    <button type="submit" className="btn btn-primary btn-sm" disabled={addingLink}>
                      {addingLink ? 'Adding…' : 'Add link'}
                    </button>
                  </div>
                </form>}

                <div className="links-toolbar">
                  <div className="filter-pills">
                    {['All', ...LINK_CATEGORIES].map(cat => (
                      <button
                        key={cat}
                        type="button"
                        className={`chip-btn ${linkCatFilter === cat ? 'is-active' : ''}`}
                        onClick={() => setLinkCatFilter(cat)}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                  <label className="search-field search-field-sm">
                    <Search size={14} />
                    <input
                      type="search"
                      value={linkSearch}
                      onChange={e => setLinkSearch(e.target.value)}
                      placeholder="Filter links…"
                    />
                  </label>
                </div>

                {filteredLinks.length === 0 ? (
                  <div className="section-card empty-state">
                    <strong>No shared links yet</strong>
                    <p>Add staging previews, design links, or reference documentation above.</p>
                  </div>
                ) : (
                  <div className="links-grid">
                    {filteredLinks.map(l => {
                      const canDel = state.role === 'owner';
                      return (
                        <article className="link-card" key={l.id}>
                          <div className="link-card-top">
                            <span className="category-tag">{l.category}</span>
                            <div className="link-card-actions">
                              <button
                                type="button"
                                className="btn-icon-sm"
                                onClick={() => {
                                  navigator.clipboard?.writeText(l.url);
                                  notify('Link copied');
                                }}
                                title="Copy URL"
                              >
                                <Copy size={14} />
                              </button>
                              <a
                                className="btn-icon-sm"
                                href={l.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="Open link"
                              >
                                <ExternalLink size={14} />
                              </a>
                              {canDel && (
                                <button
                                  type="button"
                                  className="btn-icon-sm btn-danger-ghost"
                                  onClick={() => handleDeleteLink(l.id)}
                                  title="Delete link"
                                >
                                  <Trash2 size={14} />
                                </button>
                              )}
                            </div>
                          </div>
                          <div>
                            <h3 className="link-card-title">
                              <a href={l.url} target="_blank" rel="noopener noreferrer">
                                {l.title}
                              </a>
                            </h3>
                            <div className="link-card-url">{formatHost(l.url)}</div>
                          </div>
                          {l.note && <p className="link-card-note">{l.note}</p>}
                          <div className="link-card-foot">
                            <span className={`role-badge is-${l.role}`}>
                              {authorNameDisplay(l.role, l.author)}
                            </span>
                            <time>{formatDateTime(l.createdAt)}</time>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {collabTab === 'gallery' && (
              <div>
                <div
                  style={state.role==='client'&&!state.project.clientUpload?{display:'none'}:undefined}
                  className={`upload-zone ${galleryDragging ? 'is-dragging' : ''}`}
                  onDragOver={e => {
                    e.preventDefault();
                    setGalleryDragging(true);
                  }}
                  onDragLeave={() => setGalleryDragging(false)}
                  onDrop={e => {
                    e.preventDefault();
                    setGalleryDragging(false);
                    if (e.dataTransfer?.files?.length) handleGalleryUpload(e.dataTransfer.files);
                  }}
                >
                  <input
                    ref={galleryFileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    multiple
                    hidden
                    onChange={e => {
                      const input = e.currentTarget;
                      if (input.files?.length) {
                        void handleGalleryUpload(input.files, () => {
                          input.value = '';
                        });
                      } else {
                        input.value = '';
                      }
                    }}
                  />
                  <div className="upload-zone-icon">
                    <Upload size={20} />
                  </div>
                  <div className="upload-zone-copy">
                    <strong>Upload screenshots to the gallery</strong>
                    <span>
                      Drag and drop PNG, JPG, WebP or GIF images here, paste from clipboard, or browse files. Saved locally in project storage.
                    </span>
                  </div>
                  <div className="upload-zone-controls">
                    <input
                      type="text"
                      value={galleryCaption}
                      onChange={e => setGalleryCaption(e.target.value)}
                      placeholder="Optional caption for upload…"
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={uploadingGallery}
                      onClick={() => galleryFileRef.current?.click()}
                    >
                      {uploadingGallery ? 'Uploading…' : 'Choose images'}
                    </button>
                  </div>
                </div>

                {screenshots.length === 0 ? (
                  <div className="section-card empty-state">
                    <strong>Your screenshot gallery is empty</strong>
                    <p>Upload screenshots above or attach them in Team Chat.</p>
                  </div>
                ) : (
                  <div className="gallery-grid">
                    {screenshots.map((s, idx) => {
                      const canDel = state.role === 'owner';
                      return (
                        <article className="gallery-card" key={s.id}>
                          <button
                            type="button"
                            className="gallery-thumb-btn"
                            onClick={() => setLightboxIdx(idx)}
                          >
                            <img src={s.url} alt={s.caption || s.originalName} loading="lazy" />
                          </button>
                          <div className="gallery-card-body">
                            <div className="gallery-caption">{s.caption || s.originalName}</div>
                            <div className="gallery-meta">
                              <span>{formatBytes(s.sizeBytes)}</span>
                              <time>{formatDateTime(s.createdAt)}</time>
                            </div>
                            <div className="gallery-card-foot">
                              <span className={`role-badge is-${s.role}`}>
                                {authorNameDisplay(s.role, s.author)}
                              </span>
                              <div className="link-card-actions">
                                <button
                                  type="button"
                                  className="btn-icon-sm"
                                  onClick={() => {
                                    navigator.clipboard?.writeText(
                                      `${window.location.origin}${s.url}`
                                    );
                                    notify('Image URL copied');
                                  }}
                                  title="Copy image URL"
                                >
                                  <Copy size={14} />
                                </button>
                                <a
                                  className="btn-icon-sm"
                                  href={s.url}
                                  download={s.originalName}
                                  title="Download"
                                >
                                  <Download size={14} />
                                </a>
                                {canDel && (
                                  <button
                                    type="button"
                                    className="btn-icon-sm btn-danger-ghost"
                                    onClick={() => handleDeleteScreenshot(s.id)}
                                    title="Delete screenshot"
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* ==================== ACTIVITY VIEW ==================== */}
        {view === 'activity' && (
          <section>
            <div className="view-header">
              <div>
                <h1>Activity feed</h1>
                <p className="view-sub">
                  Timeline of checklist updates, comments, shared links, and screenshot uploads.
                </p>
              </div>
              <div className="filter-pills">
                {[
                  ['all', 'All activity'],
                  ['status', 'Status'],
                  ['comment', 'Comments'],
                  ['subtask', 'Checklist'],
                  ['file', 'Files'],
                  ['collab', 'Collaboration'],
                ].map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    className={`chip-btn ${activityFilter === k ? 'is-active' : ''}`}
                    onClick={() => setActivityFilter(k)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="activity-list">
              {filteredActivity.length === 0 ? (
                <div className="empty-state">
                  <strong>No activity yet</strong>
                  <p>Updates, comments, and collaboration uploads will appear here.</p>
                </div>
              ) : (
                filteredActivity.map(ev => {
                  const task = ev.taskId ? taskMap.get(ev.taskId) : null;
                  const canDelComment =
                    ev.kind === 'comment' &&
                    ev.taskId &&
                    (state.role === 'owner');
                  return (
                    <article className="activity-row" key={ev.id}>
                      <div className={`activity-icon kind-${ev.kind}`}>
                        {ev.kind === 'status' && <CheckCircle2 size={15} />}
                        {ev.kind === 'comment' && <MessageSquare size={15} />}
                        {ev.kind === 'subtask' && <ListChecks size={15} />}
                        {ev.kind === 'file' && <FileText size={15} />}
                        {ev.kind === 'collab' && <ImageIcon size={15} />}
                      </div>
                      <div className="activity-content">
                        <div className="activity-head">
                          <span className="msg-author">
                            {authorNameDisplay(ev.role, ev.author)}
                          </span>
                          <span className={`role-badge is-${ev.role}`}>{ev.role==='owner' ? state.project.ownerName : roleLabel(ev.role)}</span>
                          {task ? (
                            <button
                              type="button"
                              className="activity-task-link"
                              onClick={() => setDrawerTaskId(task.id)}
                            >
                              {task.title}
                            </button>
                          ) : ev.kind === 'file' ? (
                            <button
                              type="button"
                              className="activity-task-link"
                              onClick={() => setView('files')}
                            >
                              Files
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="activity-task-link"
                              onClick={() => {
                                setView('collab');
                                setCollabTab('chat');
                              }}
                            >
                              Collaboration
                            </button>
                          )}
                          <time className="msg-time">{formatDateTime(ev.date)}</time>
                          {canDelComment && (
                            <button
                              type="button"
                              className="btn-icon-sm btn-danger-ghost comment-delete-btn"
                              onClick={() => handleDeleteComment(ev.id)}
                              title="Delete comment"
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                        <p className="activity-body">{ev.body}</p>
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          </section>
        )}
      </main>
      </div>

      <footer className="footer">
        <span>{project.businessName || project.name}</span>
        <span className="footer-brand">
          <span>Powered by</span>
          <img src="/brand/colab-logo.png" alt="Hookitup Colab" />
        </span>
      </footer>

      {/* ==================== TASK DETAIL SLIDE-OVER DRAWER ==================== */}
      {drawerTask && (
        <>
          <div className="drawer-backdrop" onClick={() => setDrawerTaskId(null)} />
          <aside className="drawer" role="dialog" aria-modal="true">
            <div className="drawer-header">
              <div className="drawer-crumbs">
                <span>{drawerSection.group}</span>
                <span>/</span>
                <span>{drawerSection.name}</span>
              </div>
              <button
                type="button"
                className="btn-icon"
                onClick={() => setDrawerTaskId(null)}
                aria-label="Close details"
              >
                <X size={18} />
              </button>
            </div>

            <div className="drawer-body">
              <h2 className="drawer-title">{drawerTask.title}</h2>
              {drawerTask.detail && <p className="drawer-desc">{drawerTask.detail}</p>}

              <div className="drawer-section">
                <div className="drawer-section-head">
                  <h3>Item status</h3>
                  <span className={`status-pill is-${drawerTask.status}`}>
                    {STATUS_LABELS[drawerTask.status]}
                  </span>
                </div>
                {isDeveloper && (
                  <div className="status-segment">
                    {['open', 'active', 'done'].map(st => (
                      <button
                        key={st}
                        type="button"
                        className={`status-opt ${drawerTask.status === st ? 'is-selected' : ''}`}
                        onClick={() => updateTaskStatus(drawerTask.id, st)}
                      >
                        <span className={`stat-dot is-${st}`} />
                        <span>{STATUS_LABELS[st]}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {(isDeveloper || state.role === 'client' || drawerSubtasks.length > 0) && (
                <div className="drawer-section">
                  <div className="drawer-section-head">
                    <h3>Action checklist</h3>
                    <span className="section-ratio">
                      {drawerSubtasks.filter(s => s.done).length}/{drawerSubtasks.length}
                    </span>
                  </div>
                  <div className="subtask-list">
                    {drawerSubtasks.length === 0 ? (
                      <p className="empty-mini">Add follow-up checklist items to track subtasks.</p>
                    ) : (
                      drawerSubtasks.map(st => (
                        <div className={`subtask-row ${st.done ? 'is-done' : ''}`} key={st.id}>
                          {isDeveloper ? (
                            <label className="check-box">
                              <input
                                type="checkbox"
                                checked={st.done}
                                onChange={e => handleToggleSubtask(st.id, e.target.checked)}
                              />
                              <span className="check-visual">
                                <Check size={13} strokeWidth={2.5} />
                              </span>
                            </label>
                          ) : (
                            <span
                              className={`readonly-check is-${st.done ? 'done' : 'open'}`}
                              aria-hidden="true"
                            >
                              {st.done && <Check size={12} strokeWidth={2.6} />}
                            </span>
                          )}
                          <span className="subtask-label">{st.title}</span>
                          {isDeveloper && (
                            <button
                              type="button"
                              className="btn-icon-sm btn-danger-ghost"
                              onClick={() => handleDeleteSubtask(st.id)}
                              title="Remove item"
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                  {(isDeveloper || state.role === 'client') && (
                    <form className="subtask-form" onSubmit={handleAddSubtask}>
                      <input
                        type="text"
                        required
                        value={subtaskDraft}
                        onChange={e => setSubtaskDraft(e.target.value)}
                        placeholder="Add a checklist item…"
                      />
                      <button type="submit" className="btn btn-ghost btn-sm">
                        Add
                      </button>
                    </form>
                  )}
                </div>
              )}

              <div className="drawer-section">
                <div className="drawer-section-head">
                  <h3>Comments &amp; updates</h3>
                  <button
                    type="button"
                    className={`chip-btn ${drawerCommentsOnly ? 'is-active' : ''}`}
                    onClick={() => setDrawerCommentsOnly(v => !v)}
                  >
                    {drawerCommentsOnly ? 'Comments only' : 'All updates'}
                  </button>
                </div>

                {(state.role==='owner'||state.project.clientComment) && <form className="comment-form" onSubmit={handlePostComment}>
                  <textarea
                    required
                    value={commentDraft}
                    onChange={e => setCommentDraft(e.target.value)}
                    onKeyDown={e => {
                      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                        e.preventDefault();
                        handlePostComment(e);
                      }
                    }}
                    placeholder="Add a comment, feedback, or sign-off note…"
                  />
                  <div className="comment-form-foot">
                    <span className="composer-hint">Ctrl/Cmd + Enter to post</span>
                    <button
                      type="submit"
                      className="btn btn-primary btn-sm"
                      disabled={postingComment}
                    >
                      {postingComment ? 'Posting…' : 'Post comment'}
                    </button>
                  </div>
                </form>}

                <div className="comment-thread">
                  {drawerEvents.length === 0 ? (
                    <p className="empty-mini">No comments yet. Start the discussion above.</p>
                  ) : (
                    drawerEvents.map(ev => {
                      const isComment = ev.kind === 'comment';
                      const canDel = isComment && (state.role === 'owner');
                      return (
                        <article
                          className={`comment-item ${isComment ? '' : 'is-system'}`}
                          key={ev.id}
                        >
                          <div className="comment-item-head">
                            <span className="msg-author">
                              {authorNameDisplay(ev.role, ev.author)}
                            </span>
                            <span className={`role-badge is-${ev.role}`}>{ev.role==='owner' ? state.project.ownerName : roleLabel(ev.role)}</span>
                            <time className="msg-time">{formatDateTime(ev.date)}</time>
                            {canDel && (
                              <button
                                type="button"
                                className="btn-icon-sm btn-danger-ghost comment-delete-btn"
                                onClick={() => handleDeleteComment(ev.id)}
                                title="Delete comment"
                              >
                                <Trash2 size={14} />
                              </button>
                            )}
                          </div>
                          <p>
                            <LinkifiedText text={ev.body} />
                          </p>
                        </article>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </aside>
        </>
      )}

      {/* ==================== FULLSCREEN LIGHTBOX ==================== */}
      {activeShot && (
        <div className="lightbox" role="dialog" aria-modal="true">
          <div className="lightbox-bar">
            <div className="lightbox-meta">
              <span className={`role-badge is-${activeShot.role}`}>
                {authorNameDisplay(activeShot.role, activeShot.author)}
              </span>
              <span>{activeShot.originalName}</span>
              <span>·</span>
              <span>{formatBytes(activeShot.sizeBytes)}</span>
              <span>·</span>
              <span>{formatDateTime(activeShot.createdAt)}</span>
            </div>
            <div className="lightbox-actions">
              <button
                type="button"
                className="lb-btn"
                onClick={() => setLightboxZoomed(z => !z)}
                title="Toggle zoom"
              >
                <ZoomIn size={16} />
              </button>
              <a
                className="lb-btn"
                href={activeShot.url}
                download={activeShot.originalName}
                title="Download"
              >
                <Download size={16} />
              </a>
              {(state.role === 'owner') && (
                <button
                  type="button"
                  className="lb-btn lb-btn-danger"
                  onClick={() => {
                    handleDeleteScreenshot(activeShot.id);
                    setLightboxIdx(-1);
                  }}
                  title="Delete screenshot"
                >
                  <Trash2 size={16} />
                </button>
              )}
              <button
                type="button"
                className="lb-btn"
                onClick={() => {
                  setLightboxIdx(-1);
                  setLightboxZoomed(false);
                }}
                title="Close"
              >
                <X size={17} />
              </button>
            </div>
          </div>

          <div
            className="lightbox-stage"
            onClick={e => {
              if (e.target === e.currentTarget) {
                setLightboxIdx(-1);
                setLightboxZoomed(false);
              }
            }}
          >
            {screenshots.length > 1 && (
              <button
                type="button"
                className="lb-nav lb-prev"
                onClick={() => {
                  setLightboxIdx(i => (i - 1 + screenshots.length) % screenshots.length);
                  setLightboxZoomed(false);
                }}
              >
                <ChevronLeft size={22} />
              </button>
            )}
            <div className={`lightbox-img-wrap ${lightboxZoomed ? 'is-zoomed' : ''}`}>
              <img
                src={activeShot.url}
                alt={activeShot.caption || activeShot.originalName}
                onClick={() => setLightboxZoomed(z => !z)}
              />
            </div>
            {screenshots.length > 1 && (
              <button
                type="button"
                className="lb-nav lb-next"
                onClick={() => {
                  setLightboxIdx(i => (i + 1) % screenshots.length);
                  setLightboxZoomed(false);
                }}
              >
                <ChevronRight size={22} />
              </button>
            )}
          </div>

          <div className="lightbox-footer">
            <div className="lightbox-caption-wrap">
              <span className="lightbox-caption-text">
                {activeShot.caption || activeShot.originalName}
              </span>
            </div>
            <span className="lightbox-counter">
              {lightboxIdx + 1} of {screenshots.length}
            </span>
          </div>
        </div>
      )}
    </>
  );
}
