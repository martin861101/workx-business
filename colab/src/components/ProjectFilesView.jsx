import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  LayoutGrid,
  Link2,
  List,
  Pencil,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  apiRequest,
  authorNameDisplay,
  detectExternalDocProvider,
  FILE_CATEGORIES,
  formatBytes,
  formatDateTime,
  formatHost,
  MAX_PROJECT_FILE_BYTES,
  snapshotUploadFile,
  uploadProjectFile,
} from '../lib/api.js';
import DocumentViewerModal from './DocumentViewerModal.jsx';

function getFileBadge(file) {
  if (file.sourceType === 'external') {
    const p = file.provider;
    if (p === 'google_docs') return { label: 'G-Doc', tone: 'gdoc' };
    if (p === 'google_sheets') return { label: 'G-Sheet', tone: 'gsheet' };
    if (p === 'google_slides') return { label: 'G-Slide', tone: 'gslide' };
    if (p === 'google_forms') return { label: 'G-Form', tone: 'gdoc' };
    if (p === 'google_drive') return { label: 'Drive', tone: 'drive' };
    if (p === 'figma') return { label: 'Figma', tone: 'design' };
    if (p === 'loom') return { label: 'Loom', tone: 'design' };
    if (p === 'external_pdf') return { label: 'PDF', tone: 'pdf' };
    return { label: 'Link', tone: 'link' };
  }

  const ext = (file.fileExt || '').toLowerCase();
  if (ext === '.pdf') return { label: 'PDF', tone: 'pdf' };
  if (ext === '.docx' || ext === '.doc' || ext === '.odt') return { label: 'DOCX', tone: 'doc' };
  if (ext === '.csv' || ext === '.tsv' || ext === '.xlsx' || ext === '.xls') {
    return { label: ext.slice(1).toUpperCase(), tone: 'sheet' };
  }
  if (ext === '.md' || ext === '.markdown' || ext === '.txt') {
    return { label: ext === '.markdown' ? 'MD' : ext.slice(1).toUpperCase(), tone: 'text' };
  }
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'].includes(ext)) {
    return { label: 'IMG', tone: 'img' };
  }
  if (['.json', '.xml', '.yaml', '.yml', '.html', '.htm', '.js', '.ts', '.css', '.sql'].includes(ext)) {
    return { label: ext.slice(1).toUpperCase(), tone: 'code' };
  }
  return { label: (ext.slice(1) || 'FILE').toUpperCase().slice(0, 5), tone: 'default' };
}

export default function ProjectFilesView({
  slug,
  projectName,
  files = [],
  folders = [],
  role,
  canUpload,
  onRefresh,
  notify,
  selectedFileId,
  onSelectFileId,
}) {
  const [composerMode, setComposerMode] = useState(null); // null | 'upload' | 'external' | 'folder'
  const [uploadCategory, setUploadCategory] = useState('Specs');
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadDescription, setUploadDescription] = useState('');
  const [uploadFolderId, setUploadFolderId] = useState('');
  const [uploadShared, setUploadShared] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState('');
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef(null);

  const [extUrl, setExtUrl] = useState('');
  const [extTitle, setExtTitle] = useState('');
  const [extCategory, setExtCategory] = useState('Specs');
  const [extDescription, setExtDescription] = useState('');
  const [extFolderId, setExtFolderId] = useState('');
  const [extShared, setExtShared] = useState(false);
  const [addingExt, setAddingExt] = useState(false);

  const [folderName, setFolderName] = useState('');
  const [folderParentId, setFolderParentId] = useState('');
  const [folderCategory, setFolderCategory] = useState('General');
  const [folderDescription, setFolderDescription] = useState('');
  const [folderShared, setFolderShared] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);

  const [expandedFolders, setExpandedFolders] = useState(() => new Set());
  const [roleFilter, setRoleFilter] = useState('all'); // all | owner | client
  const [catFilter, setCatFilter] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [layoutMode, setLayoutMode] = useState('grid'); // grid | list
  const [localOpenId, setLocalOpenId] = useState(null);
  const [renamingFolderId, setRenamingFolderId] = useState(null);
  const [renameFolderName, setRenameFolderName] = useState('');
  const [renameFolderCategory, setRenameFolderCategory] = useState('');
  const [renamingFileId, setRenamingFileId] = useState(null);
  const [renameFileTitle, setRenameFileTitle] = useState('');
  const [savingRename, setSavingRename] = useState(false);

  const activeFileId = selectedFileId !== undefined ? selectedFileId : localOpenId;
  const setActiveFileId = id => {
    if (onSelectFileId) onSelectFileId(id);
    else setLocalOpenId(id);
  };

  useEffect(() => {
    if (selectedFileId && !files.some(f => f.id === selectedFileId)) {
      setActiveFileId(null);
    }
  }, [files, selectedFileId]);

  const detectedProvider = useMemo(() => detectExternalDocProvider(extUrl), [extUrl]);

  const allCategories = useMemo(() => {
    const set = new Set(FILE_CATEGORIES);
    for (const f of files) if (f.category) set.add(f.category);
    for (const fo of folders) if (fo.category) set.add(fo.category);
    return [...set];
  }, [files, folders]);

  const ownerCount = useMemo(() => files.filter(f => f.role === 'owner').length, [files]);
  const clientCount = useMemo(() => files.filter(f => f.role === 'client').length, [files]);

  const filteredFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return files.filter(f => {
      if (roleFilter !== 'all' && f.role !== roleFilter) return false;
      if (catFilter !== 'All' && f.category !== catFilter) return false;
      if (q) {
        const hay = `${f.title} ${f.originalName} ${f.description} ${f.category} ${f.author} ${f.providerLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [files, roleFilter, catFilter, searchQuery]);

  const folderChildrenMap = useMemo(() => {
    const map = new Map();
    for (const fo of folders) {
      const p = fo.parentId ?? 0;
      if (!map.has(p)) map.set(p, []);
      map.get(p).push(fo);
    }
    return map;
  }, [folders]);

  const filesByFolderMap = useMemo(() => {
    const map = new Map();
    for (const f of filteredFiles) {
      const fid = f.folderId ?? 0;
      if (!map.has(fid)) map.set(fid, []);
      map.get(fid).push(f);
    }
    return map;
  }, [filteredFiles]);

  const countItemsInFolder = useMemo(() => {
    const cache = new Map();
    const calc = id => {
      if (cache.has(id)) return cache.get(id);
      let count = (filesByFolderMap.get(id) || []).length;
      for (const child of folderChildrenMap.get(id) || []) {
        count += calc(child.id);
      }
      cache.set(id, count);
      return count;
    };
    for (const fo of folders) calc(fo.id);
    return cache;
  }, [folders, filesByFolderMap, folderChildrenMap]);

  const hasActiveFilter = Boolean(searchQuery.trim() || catFilter !== 'All' || roleFilter !== 'all');
  const rootFolders = folderChildrenMap.get(0) || [];
  const rootFiles = filesByFolderMap.get(0) || [];

  const toggleFolder = id => {
    setExpandedFolders(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  async function handleCreateFolder(e) {
    e.preventDefault();
    if (!folderName.trim()) return;
    setCreatingFolder(true);
    try {
      const res = await apiRequest(`/api/projects/${slug}/folders`, {
        method: 'POST',
        body: {
          name: folderName.trim(),
          parentId: folderParentId ? Number(folderParentId) : null,
          category: folderCategory.trim() || 'General',
          description: folderDescription.trim(),
          shared: role === 'owner' ? folderShared : true,
        },
      });
      setFolderName('');
      setFolderDescription('');
      setComposerMode(null);
      if (res?.folder?.id) {
        setExpandedFolders(prev => new Set([...prev, res.folder.id]));
      }
      await onRefresh?.();
      notify('Folder created');
    } catch (err) {
      notify(err.message, true);
    } finally {
      setCreatingFolder(false);
    }
  }

  async function handleFileUpload(fileList, resetInput) {
    const rawList = [...(fileList || [])];
    if (rawList.length === 0) {
      resetInput?.();
      return;
    }
    setUploading(true);
    try {
      const list = [];
      for (let i = 0; i < rawList.length; i++) {
        setUploadProgress(`Preparing ${i + 1} of ${rawList.length}: ${rawList[i].name}`);
        list.push(await snapshotUploadFile(rawList[i], MAX_PROJECT_FILE_BYTES));
      }
      resetInput?.();

      const targetFolder = uploadFolderId ? Number(uploadFolderId) : null;
      for (let i = 0; i < list.length; i++) {
        const file = list[i];
        setUploadProgress(`Uploading ${i + 1} of ${list.length}: ${file.name}`);
        await uploadProjectFile(slug, file, {
          title: list.length === 1 ? uploadTitle.trim() : '',
          category: uploadCategory.trim() || 'General',
          description: uploadDescription.trim(),
          folderId: targetFolder,
          shared: role === 'owner' ? uploadShared : true,
        });
      }
      if (targetFolder) {
        setExpandedFolders(prev => new Set([...prev, targetFolder]));
      }
      setUploadTitle('');
      setUploadDescription('');
      setComposerMode(null);
      await onRefresh?.();
      notify(`Uploaded ${list.length} file${list.length === 1 ? '' : 's'} to project`);
    } catch (err) {
      notify(err.message, true);
    } finally {
      resetInput?.();
      setUploading(false);
      setUploadProgress('');
    }
  }

  async function handleAddExternal(e) {
    e.preventDefault();
    if (!extUrl.trim()) return;
    setAddingExt(true);
    try {
      const targetFolder = extFolderId ? Number(extFolderId) : null;
      await apiRequest(`/api/projects/${slug}/files/external`, {
        method: 'POST',
        body: {
          url: extUrl.trim(),
          title: extTitle.trim(),
          category: extCategory.trim() || 'General',
          description: extDescription.trim(),
          folderId: targetFolder,
          shared: role === 'owner' ? extShared : true,
        },
      });
      if (targetFolder) {
        setExpandedFolders(prev => new Set([...prev, targetFolder]));
      }
      setExtUrl('');
      setExtTitle('');
      setExtDescription('');
      setComposerMode(null);
      await onRefresh?.();
      notify('Link added');
    } catch (err) {
      notify(err.message, true);
    } finally {
      setAddingExt(false);
    }
  }

  async function handleDeleteFile(file) {
    try {
      await apiRequest(`/api/projects/${slug}/files/${file.id}`, { method: 'DELETE' });
      await onRefresh?.();
      notify(`Deleted “${file.title}”`);
    } catch (err) {
      notify(err.message, true);
    }
  }

  function startRenameFolder(fo) {
    setRenamingFileId(null);
    setRenamingFolderId(fo.id);
    setRenameFolderName(fo.name || '');
    setRenameFolderCategory(fo.category || 'General');
  }

  async function submitRenameFolder(fo, e) {
    e?.preventDefault();
    const clean = renameFolderName.trim();
    if (!clean) return;
    setSavingRename(true);
    try {
      await apiRequest(`/api/projects/${slug}/folders/${fo.id}`, {
        method: 'PATCH',
        body: { name: clean, category: renameFolderCategory.trim() || fo.category || 'General' },
      });
      setRenamingFolderId(null);
      await onRefresh?.();
      notify(`Folder renamed to “${clean}”`);
    } catch (err) {
      notify(err.message, true);
    } finally {
      setSavingRename(false);
    }
  }

  async function handleDeleteFolder(fo) {
    if (!window.confirm(`Delete folder “${fo.name}”? Files inside will move up one level.`)) return;
    try {
      await apiRequest(`/api/projects/${slug}/folders/${fo.id}`, { method: 'DELETE' });
      await onRefresh?.();
      notify(`Deleted folder “${fo.name}”`);
    } catch (err) {
      notify(err.message, true);
    }
  }

  function startRenameFile(f) {
    setRenamingFolderId(null);
    setRenamingFileId(f.id);
    setRenameFileTitle(f.title || '');
  }

  async function submitRenameFile(f, e) {
    e?.preventDefault();
    const clean = renameFileTitle.trim();
    if (!clean) return;
    setSavingRename(true);
    try {
      await apiRequest(`/api/projects/${slug}/files/${f.id}`, {
        method: 'PATCH',
        body: { title: clean },
      });
      setRenamingFileId(null);
      await onRefresh?.();
      notify(`File renamed to “${clean}”`);
    } catch (err) {
      notify(err.message, true);
    } finally {
      setSavingRename(false);
    }
  }

  function renderFileCard(f) {
    const badge = getFileBadge(f);
    const canDel = role === 'owner';
    const canEdit = role === 'owner' || f.role === role;
    return (
      <article className="file-card" key={f.id}>
        <div className="file-card-top">
          <span className={`file-badge tone-${badge.tone}`}>{badge.label}</span>
          <span className="category-tag">{f.category}</span>
        </div>

        {renamingFileId === f.id ? (
          <form
            onSubmit={e => submitRenameFile(f, e)}
            style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '6px 0' }}
          >
            <input
              type="text"
              autoFocus
              value={renameFileTitle}
              onChange={e => setRenameFileTitle(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Escape') setRenamingFileId(null);
              }}
              maxLength={160}
              style={{ flex: 1, minWidth: 0, padding: '6px 9px', borderRadius: 8, border: '1px solid var(--brand)', fontSize: 13, fontWeight: 600 }}
            />
            <button type="submit" className="btn btn-primary btn-sm" disabled={savingRename || !renameFileTitle.trim()} title="Save name">
              <Check size={13} />
            </button>
            <button type="button" className="btn-icon-sm" onClick={() => setRenamingFileId(null)} title="Cancel">
              <X size={13} />
            </button>
          </form>
        ) : (
          <button
            type="button"
            className="file-card-title-btn"
            onClick={() => setActiveFileId(f.id)}
          >
            <h3>{f.title}</h3>
            <div className="file-card-sub">
              {f.sourceType === 'upload' ? (
                <>
                  <span>{f.originalName}</span>
                  <span>·</span>
                  <span>{formatBytes(f.sizeBytes)}</span>
                </>
              ) : (
                <>
                  <span>{f.providerLabel || 'Cloud Doc'}</span>
                  <span>·</span>
                  <span>{formatHost(f.externalUrl)}</span>
                </>
              )}
            </div>
          </button>
        )}

        {f.description && <p className="file-card-desc">{f.description}</p>}

        <div className="file-card-foot">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
            <span className={`role-badge is-${f.role}`}>
              {authorNameDisplay(f.role, f.author)}
            </span>
            <time className="file-card-time">{formatDateTime(f.createdAt)}</time>
          </div>
          <div className="link-card-actions">
            <button
              type="button"
              className="btn-icon-sm"
              onClick={() => setActiveFileId(f.id)}
              title="Open in document browser"
            >
              <Eye size={14} />
            </button>
            <button
              type="button"
              className="btn-icon-sm"
              onClick={() => {
                const url =
                  f.sourceType === 'upload'
                    ? `${window.location.origin}${f.contentUrl}`
                    : f.externalUrl;
                navigator.clipboard?.writeText(url);
                notify('File URL copied');
              }}
              title="Copy URL"
            >
              <Copy size={14} />
            </button>
            {f.sourceType === 'upload' ? (
              <a
                className="btn-icon-sm"
                href={f.downloadUrl}
                download={f.originalName}
                title="Download"
              >
                <Download size={14} />
              </a>
            ) : (
              <a
                className="btn-icon-sm"
                href={f.externalUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="Open external link"
              >
                <ExternalLink size={14} />
              </a>
            )}
            {canEdit && (
              <button
                type="button"
                className="btn-icon-sm"
                onClick={() => startRenameFile(f)}
                title="Rename file"
              >
                <Pencil size={14} />
              </button>
            )}
            {canDel && (
              <button
                type="button"
                className="btn-icon-sm btn-danger-ghost"
                onClick={() => handleDeleteFile(f)}
                title="Delete file"
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
        </div>
      </article>
    );
  }

  function renderFileListRow(f) {
    const badge = getFileBadge(f);
    const canDel = role === 'owner';
    const canEdit = role === 'owner' || f.role === role;
    return (
      <tr key={f.id}>
        <td>
          <span className={`file-badge is-sm tone-${badge.tone}`}>{badge.label}</span>
        </td>
        <td>
          {renamingFileId === f.id ? (
            <form
              onSubmit={e => submitRenameFile(f, e)}
              style={{ display: 'flex', alignItems: 'center', gap: 6, maxWidth: 320 }}
            >
              <input
                type="text"
                autoFocus
                value={renameFileTitle}
                onChange={e => setRenameFileTitle(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Escape') setRenamingFileId(null);
                }}
                maxLength={160}
                style={{ flex: 1, minWidth: 0, padding: '5px 8px', borderRadius: 7, border: '1px solid var(--brand)', fontSize: 13 }}
              />
              <button type="submit" className="btn btn-primary btn-sm" disabled={savingRename || !renameFileTitle.trim()} title="Save">
                <Check size={13} />
              </button>
              <button type="button" className="btn-icon-sm" onClick={() => setRenamingFileId(null)} title="Cancel">
                <X size={13} />
              </button>
            </form>
          ) : (
            <>
              <button
                type="button"
                className="file-list-title-btn"
                onClick={() => setActiveFileId(f.id)}
              >
                {f.title}
              </button>
              {f.description && (
                <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{f.description}</div>
              )}
            </>
          )}
        </td>
        <td>
          <span className="category-tag">{f.category}</span>
        </td>
        <td>
          <span className={`role-badge is-${f.role}`}>
            {authorNameDisplay(f.role, f.author)}
          </span>
        </td>
        <td style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
          {f.sourceType === 'upload'
            ? `${formatBytes(f.sizeBytes)} · ${f.originalName}`
            : `${f.providerLabel || 'Link'} · ${formatHost(f.externalUrl)}`}
        </td>
        <td style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
          {formatDateTime(f.createdAt)}
        </td>
        <td>
          <div className="link-card-actions" style={{ justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="btn-icon-sm"
              onClick={() => setActiveFileId(f.id)}
              title="Open in reader"
            >
              <Eye size={14} />
            </button>
            {f.sourceType === 'upload' ? (
              <a
                className="btn-icon-sm"
                href={f.downloadUrl}
                download={f.originalName}
                title="Download"
              >
                <Download size={14} />
              </a>
            ) : (
              <a
                className="btn-icon-sm"
                href={f.externalUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="Open original"
              >
                <ExternalLink size={14} />
              </a>
            )}
            {canEdit && (
              <button
                type="button"
                className="btn-icon-sm"
                onClick={() => startRenameFile(f)}
                title="Rename file"
              >
                <Pencil size={14} />
              </button>
            )}
            {canDel && (
              <button
                type="button"
                className="btn-icon-sm btn-danger-ghost"
                onClick={() => handleDeleteFile(f)}
                title="Delete"
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
        </td>
      </tr>
    );
  }

  function renderFolderNode(fo, depth = 0) {
    const childFolders = folderChildrenMap.get(fo.id) || [];
    const childFiles = filesByFolderMap.get(fo.id) || [];
    const totalCount = countItemsInFolder.get(fo.id) || 0;
    const catMatch = catFilter === 'All' || fo.category === catFilter;
    const qMatch =
      !searchQuery.trim() ||
      `${fo.name} ${fo.category} ${fo.description}`.toLowerCase().includes(searchQuery.trim().toLowerCase());
    if (hasActiveFilter && totalCount === 0 && !(catMatch && qMatch)) return null;

    const isOpen = expandedFolders.has(fo.id) || (hasActiveFilter && totalCount > 0);
    return (
      <div key={fo.id} className="folder-node" style={{ marginLeft: depth ? Math.min(depth * 18, 54) : 0 }}>
        <div className="folder-row">
          {renamingFolderId === fo.id ? (
            <form
              onSubmit={e => submitRenameFolder(fo, e)}
              style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, flexWrap: 'wrap' }}
            >
              <FolderOpen size={17} color="var(--brand)" />
              <input
                type="text"
                autoFocus
                value={renameFolderName}
                onChange={e => setRenameFolderName(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Escape') setRenamingFolderId(null);
                }}
                maxLength={120}
                placeholder="Folder name…"
                style={{ padding: '5px 9px', borderRadius: 8, border: '1px solid var(--brand)', fontSize: 13.5, fontWeight: 600, minWidth: 160, flex: '1 1 160px', maxWidth: 260 }}
              />
              <input
                type="text"
                list="colab-client-categories"
                value={renameFolderCategory}
                onChange={e => setRenameFolderCategory(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Escape') setRenamingFolderId(null);
                }}
                maxLength={50}
                placeholder="Category…"
                style={{ padding: '5px 9px', borderRadius: 8, border: '1px solid var(--line)', fontSize: 12.5, width: 140 }}
              />
              <button type="submit" className="btn btn-primary btn-sm" disabled={savingRename || !renameFolderName.trim()}>
                <Check size={13} />
                <span>Save</span>
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRenamingFolderId(null)}>
                <X size={13} />
                <span>Cancel</span>
              </button>
            </form>
          ) : (
            <button
              type="button"
              className="folder-toggle-btn"
              onClick={() => toggleFolder(fo.id)}
              aria-expanded={isOpen}
            >
              {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
              {isOpen ? (
                <FolderOpen size={17} color="var(--brand)" />
              ) : (
                <Folder size={17} color="var(--brand)" />
              )}
              <span className="folder-name">{fo.name}</span>
              <span className="category-tag">{fo.category}</span>
              <span className="folder-count">{totalCount} file{totalCount === 1 ? '' : 's'}</span>
            </button>
          )}
          <div className="folder-row-actions">
            {(role === 'owner' || fo.role === role) && renamingFolderId !== fo.id && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => startRenameFolder(fo)}
                title="Rename folder"
              >
                <Pencil size={13} />
                <span>Rename</span>
              </button>
            )}
            {canUpload && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setUploadFolderId(String(fo.id));
                  setUploadCategory(fo.category || 'General');
                  setComposerMode('upload');
                }}
              >
                <Upload size={13} />
                <span>Upload</span>
              </button>
            )}
            {role === 'owner' && (
              <button
                type="button"
                className="btn-icon-sm btn-danger-ghost"
                onClick={() => handleDeleteFolder(fo)}
                title="Delete folder"
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
        </div>
        {fo.description && isOpen && <div className="folder-desc">{fo.description}</div>}
        {isOpen && (
          <div className="folder-children">
            {childFolders.map(cf => renderFolderNode(cf, depth + 1))}
            {childFiles.length > 0 ? (
              layoutMode === 'grid' ? (
                <div className="files-grid">{childFiles.map(renderFileCard)}</div>
              ) : (
                <div className="editor-card" style={{ padding: 0, overflow: 'hidden' }}>
                  <div style={{ overflowX: 'auto' }}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Type</th>
                          <th>Document</th>
                          <th>Category</th>
                          <th>Uploaded by</th>
                          <th>Size / Source</th>
                          <th>Added</th>
                          <th style={{ textAlign: 'right' }}>Actions</th>
                        </tr>
                      </thead>
                      <tbody>{childFiles.map(renderFileListRow)}</tbody>
                    </table>
                  </div>
                </div>
              )
            ) : (
              childFolders.length === 0 && (
                <div className="folder-empty">No files in this folder yet.</div>
              )
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <section>
      <datalist id="colab-client-categories">
        {allCategories.map(c => (
          <option key={c} value={c} />
        ))}
      </datalist>

      <div className="view-header">
        <div>
          <h1>Project Files</h1>
          <p className="view-sub">
            {role === 'collaborator'
              ? 'Your submissions are visible to you and the project owner.'
              : `Browse shared files, folders and links for ${projectName}.`}
          </p>
        </div>
        {canUpload && (
          <div className="files-header-actions">
            <button
              type="button"
              className={`btn btn-sm ${composerMode === 'folder' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setComposerMode(m => (m === 'folder' ? null : 'folder'))}
            >
              <FolderPlus size={14} />
              <span>New folder</span>
            </button>
            <button
              type="button"
              className={`btn btn-sm ${composerMode === 'upload' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setComposerMode(m => (m === 'upload' ? null : 'upload'))}
            >
              <Upload size={14} />
              <span>Upload files</span>
            </button>
            <button
              type="button"
              className={`btn btn-sm ${composerMode === 'external' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setComposerMode(m => (m === 'external' ? null : 'external'))}
            >
              <Link2 size={14} />
              <span>Add link</span>
            </button>
          </div>
        )}
      </div>

      {composerMode === 'folder' && (
        <form className="files-composer" onSubmit={handleCreateFolder}>
          <div className="files-composer-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div className="upload-zone-icon">
                <FolderPlus size={18} />
              </div>
              <div>
                <strong>Create folder in {projectName}</strong>
                <div className="files-composer-hint">Group files with a custom category or nest inside an existing folder.</div>
              </div>
            </div>
            <button type="button" className="btn-icon-sm" onClick={() => setComposerMode(null)} aria-label="Close">
              <X size={16} />
            </button>
          </div>
          <div className="files-composer-grid">
            <label className="field">
              <span>Folder name *</span>
              <input
                type="text"
                required
                value={folderName}
                onChange={e => setFolderName(e.target.value)}
                placeholder="e.g. Brand Assets"
              />
            </label>
            <label className="field">
              <span>Category (or custom name)</span>
              <input
                type="text"
                list="colab-client-categories"
                value={folderCategory}
                onChange={e => setFolderCategory(e.target.value)}
                placeholder="Type or choose category…"
              />
            </label>
            <label className="field">
              <span>Parent folder</span>
              <select value={folderParentId} onChange={e => setFolderParentId(e.target.value)}>
                <option value="">Project Root</option>
                {folders.map(fo => (
                  <option key={fo.id} value={String(fo.id)}>{fo.name}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="files-drop-bar" style={{ justifyContent: role === 'owner' ? 'space-between' : 'flex-end', flexWrap: 'wrap', gap: 12 }}>
            {role === 'owner' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: 13 }}>
                <span style={{ fontWeight: 600 }}>Visibility:</span>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name="colab-folder-share"
                    checked={!folderShared}
                    onChange={() => setFolderShared(false)}
                  />
                  <span>Private (Team only)</span>
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name="colab-folder-share"
                    checked={folderShared}
                    onChange={() => setFolderShared(true)}
                  />
                  <span>Share with client</span>
                </label>
              </div>
            )}
            <button type="submit" className="btn btn-primary btn-sm" disabled={creatingFolder}>
              <FolderPlus size={14} />
              <span>{creatingFolder ? 'Creating…' : 'Create folder'}</span>
            </button>
          </div>
        </form>
      )}

      {composerMode === 'upload' && (
        <div
          className={`files-composer ${dragging ? 'is-dragging' : ''}`}
          onDragOver={e => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={e => {
            e.preventDefault();
            setDragging(false);
            if (e.dataTransfer?.files?.length) handleFileUpload(e.dataTransfer.files);
          }}
        >
          <div className="files-composer-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div className="upload-zone-icon">
                <Upload size={18} />
              </div>
              <div>
                <strong>Upload files to {projectName}</strong>
                <div className="files-composer-hint">
                  PDF, DOCX, CSV, TSV, Markdown, TXT, JSON, images, XLSX, PPTX, ZIP (up to 25 MB each).
                </div>
              </div>
            </div>
            <button
              type="button"
              className="btn-icon-sm"
              onClick={() => setComposerMode(null)}
              aria-label="Close uploader"
            >
              <X size={16} />
            </button>
          </div>

          <div className="files-composer-grid">
            <label className="field">
              <span>Folder</span>
              <select value={uploadFolderId} onChange={e => setUploadFolderId(e.target.value)}>
                <option value="">Project Root</option>
                {folders.map(fo => (
                  <option key={fo.id} value={String(fo.id)}>{fo.name}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Category (or custom name)</span>
              <input
                type="text"
                list="colab-client-categories"
                value={uploadCategory}
                onChange={e => setUploadCategory(e.target.value)}
                placeholder="Type or select category…"
              />
            </label>
            <label className="field">
              <span>Display title (optional)</span>
              <input
                type="text"
                value={uploadTitle}
                onChange={e => setUploadTitle(e.target.value)}
                placeholder="Leave blank to use filename"
              />
            </label>
          </div>

          {role === 'owner' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: 13, marginBottom: 10 }}>
              <span style={{ fontWeight: 600 }}>Visibility:</span>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="colab-upload-share"
                  checked={!uploadShared}
                  onChange={() => setUploadShared(false)}
                />
                <span>Private (Team only)</span>
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="colab-upload-share"
                  checked={uploadShared}
                  onChange={() => setUploadShared(true)}
                />
                <span>Share with client</span>
              </label>
            </div>
          )}

          <div className="files-drop-bar">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".pdf,.docx,.doc,.xlsx,.xls,.pptx,.ppt,.csv,.tsv,.md,.markdown,.txt,.json,.xml,.yaml,.yml,.html,.htm,.css,.js,.ts,.sql,.log,.rtf,.png,.jpg,.jpeg,.webp,.gif,.svg,.zip,.odt,.ods,.odp"
              hidden
              onChange={e => {
                const input = e.currentTarget;
                if (input.files?.length) {
                  void handleFileUpload(input.files, () => {
                    input.value = '';
                  });
                } else {
                  input.value = '';
                }
              }}
            />
            <span className="files-drop-text">
              {uploading ? uploadProgress || 'Uploading…' : 'Drag and drop files anywhere in this panel, or browse from disk.'}
            </span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={14} />
              <span>{uploading ? 'Uploading…' : 'Choose files'}</span>
            </button>
          </div>
        </div>
      )}

      {composerMode === 'external' && (
        <form className="files-composer" onSubmit={handleAddExternal}>
          <div className="files-composer-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div className="upload-zone-icon">
                <Link2 size={18} />
              </div>
              <div>
                <strong>Add a website or document link</strong>
                <div className="files-composer-hint">
                  Opens inside the integrated document browser. Ensure sharing permissions allow viewing.
                </div>
              </div>
            </div>
            <button
              type="button"
              className="btn-icon-sm"
              onClick={() => setComposerMode(null)}
              aria-label="Close"
            >
              <X size={16} />
            </button>
          </div>

          <div className="files-composer-grid">
            <label className="field" style={{ gridColumn: '1 / -1' }}>
              <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span>Link URL</span>
                {detectedProvider && (
                  <span className="provider-live-pill">
                    Detected: {detectedProvider.label}
                  </span>
                )}
              </span>
              <input
                type="url"
                required
                value={extUrl}
                onChange={e => setExtUrl(e.target.value)}
                placeholder="https://docs.google.com/document/d/… or https://drive.google.com/file/d/…"
              />
            </label>
            <label className="field">
              <span>Document title</span>
              <input
                type="text"
                value={extTitle}
                onChange={e => setExtTitle(e.target.value)}
                placeholder="e.g. Architecture Specification"
              />
            </label>
            <label className="field">
              <span>Category (or custom name)</span>
              <input
                type="text"
                list="colab-client-categories"
                value={extCategory}
                onChange={e => setExtCategory(e.target.value)}
                placeholder="Type or select category…"
              />
            </label>
            <label className="field">
              <span>Folder</span>
              <select value={extFolderId} onChange={e => setExtFolderId(e.target.value)}>
                <option value="">Project Root</option>
                {folders.map(fo => (
                  <option key={fo.id} value={String(fo.id)}>{fo.name}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="files-drop-bar" style={{ justifyContent: role === 'owner' ? 'space-between' : 'flex-end', flexWrap: 'wrap', gap: 12 }}>
            {role === 'owner' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: 13 }}>
                <span style={{ fontWeight: 600 }}>Visibility:</span>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name="colab-ext-share"
                    checked={!extShared}
                    onChange={() => setExtShared(false)}
                  />
                  <span>Private (Team only)</span>
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                  <input
                    type="radio"
                    name="colab-ext-share"
                    checked={extShared}
                    onChange={() => setExtShared(true)}
                  />
                  <span>Share with client</span>
                </label>
              </div>
            )}
            <button type="submit" className="btn btn-primary btn-sm" disabled={addingExt}>
              <Link2 size={14} />
              <span>{addingExt ? 'Linking…' : 'Add link'}</span>
            </button>
          </div>
        </form>
      )}

      <div className="files-toolbar">
        <div className="files-filter-row">
          <div className="filter-pills filter-pills-scroll">
            {role !== 'collaborator' && [
              ['all', `All (${files.length})`],
              ['owner', `Team (${ownerCount})`],
              ['client', `Client (${clientCount})`],
            ].map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={`chip-btn ${roleFilter === k ? 'is-active' : ''}`}
                onClick={() => setRoleFilter(k)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="filter-pills filter-pills-scroll">
            {['All', ...allCategories].map(cat => (
              <button
                key={cat}
                type="button"
                className={`chip-btn ${catFilter === cat ? 'is-active' : ''}`}
                onClick={() => setCatFilter(cat)}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        <div className="files-search-row">
          <label className="search-field search-field-sm" style={{ flex: 1, minWidth: 0 }}>
            <Search size={14} />
            <input
              type="search"
              enterKeyHint="search"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search files & folders…"
            />
          </label>
          {folders.length > 0 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                if (expandedFolders.size >= folders.length) setExpandedFolders(new Set());
                else setExpandedFolders(new Set(folders.map(fo => fo.id)));
              }}
            >
              {expandedFolders.size >= folders.length ? 'Collapse folders' : 'Expand folders'}
            </button>
          )}
          <div className="subtabs" style={{ padding: 3 }}>
            <button
              type="button"
              className={`btn-icon-sm ${layoutMode === 'grid' ? 'is-active-view' : ''}`}
              onClick={() => setLayoutMode('grid')}
              title="Grid view"
            >
              <LayoutGrid size={15} />
            </button>
            <button
              type="button"
              className={`btn-icon-sm ${layoutMode === 'list' ? 'is-active-view' : ''}`}
              onClick={() => setLayoutMode('list')}
              title="List view"
            >
              <List size={15} />
            </button>
          </div>
        </div>
      </div>

      {rootFolders.length > 0 && (
        <div className="folder-tree">
          {rootFolders.map(fo => renderFolderNode(fo, 0))}
        </div>
      )}

      {rootFiles.length === 0 && rootFolders.length === 0 ? (
        <div className="section-card empty-state">
          <FileText size={28} style={{ margin: '0 auto 10px', opacity: 0.45 }} />
          <strong>{files.length === 0 && folders.length === 0 ? 'No project files yet' : 'No matching files'}</strong>
          <p>
            {files.length === 0 && folders.length === 0
              ? (canUpload ? 'Upload a file, create a folder or add a link.' : 'Files will appear here when available.')
              : 'Try clearing your search or switching uploader and category filters.'}
          </p>
        </div>
      ) : rootFiles.length > 0 ? (
        layoutMode === 'grid' ? (
          <div className="files-grid">{rootFiles.map(renderFileCard)}</div>
        ) : (
          <div className="editor-card" style={{ padding: 0, overflow: 'hidden' }}>
            <div style={{ overflowX: 'auto' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Document</th>
                    <th>Category</th>
                    <th>Uploaded by</th>
                    <th>Size / Source</th>
                    <th>Added</th>
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>{rootFiles.map(renderFileListRow)}</tbody>
              </table>
            </div>
          </div>
        )
      ) : null}

      {activeFileId != null && (
        <DocumentViewerModal
          slug={slug}
          files={filteredFiles.some(f => f.id === activeFileId) ? filteredFiles : files}
          activeFileId={activeFileId}
          role={role}
          onSelectFile={id => setActiveFileId(id)}
          onClose={() => setActiveFileId(null)}
          onFileUpdated={() => onRefresh?.()}
          onFileDeleted={() => onRefresh?.()}
          notify={notify}
        />
      )}
    </section>
  );
}
