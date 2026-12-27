import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Info,
  Loader2,
  Search,
  Trash2,
  WrapText,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  apiRequest,
  authorNameDisplay,
  FILE_CATEGORIES,
  formatBytes,
  formatDateTime,
  formatHost,
} from '../lib/api.js';

function renderInlineMarkdown(text) {
  const tokens = [];
  let rest = String(text || '');
  let key = 0;

  while (rest.length > 0) {
    // Inline code
    const codeMatch = rest.match(/^`([^`]+)`/);
    if (codeMatch) {
      tokens.push(<code key={key++}>{codeMatch[1]}</code>);
      rest = rest.slice(codeMatch[0].length);
      continue;
    }
    // Markdown link [label](https://...)
    const linkMatch = rest.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/);
    if (linkMatch) {
      tokens.push(
        <a key={key++} href={linkMatch[2]} target="_blank" rel="noopener noreferrer">
          {linkMatch[1]}
        </a>
      );
      rest = rest.slice(linkMatch[0].length);
      continue;
    }
    // Bold **text**
    const boldMatch = rest.match(/^\*\*([^*]+)\*\*/);
    if (boldMatch) {
      tokens.push(<strong key={key++}>{boldMatch[1]}</strong>);
      rest = rest.slice(boldMatch[0].length);
      continue;
    }
    // Italic *text* or _text_
    const italMatch = rest.match(/^(?:\*([^*]+)\*|_([^_]+)_)/);
    if (italMatch) {
      tokens.push(<em key={key++}>{italMatch[1] || italMatch[2]}</em>);
      rest = rest.slice(italMatch[0].length);
      continue;
    }
    // Plain character chunk up to next special token
    const nextIdx = rest.slice(1).search(/[`[*_]/);
    if (nextIdx === -1) {
      tokens.push(rest);
      break;
    }
    tokens.push(rest.slice(0, nextIdx + 1));
    rest = rest.slice(nextIdx + 1);
  }
  return tokens;
}

function SafeMarkdownView({ text }) {
  const blocks = useMemo(() => {
    const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      // Fenced code block
      if (line.trim().startsWith('```')) {
        const lang = line.trim().slice(3).trim();
        const codeLines = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          codeLines.push(lines[i]);
          i++;
        }
        i++;
        out.push({ type: 'code', lang, content: codeLines.join('\n') });
        continue;
      }

      // Blank line
      if (!line.trim()) {
        i++;
        continue;
      }

      // Horizontal rule
      if (/^(\*\s*\*\s*\*|-{3,}|_{3,})\s*$/.test(line.trim())) {
        out.push({ type: 'hr' });
        i++;
        continue;
      }

      // Headings
      const hMatch = line.match(/^(#{1,6})\s+(.*)$/);
      if (hMatch) {
        out.push({ type: 'heading', level: hMatch[1].length, text: hMatch[2] });
        i++;
        continue;
      }

      // Blockquote
      if (line.trimStart().startsWith('>')) {
        const qLines = [];
        while (i < lines.length && lines[i].trimStart().startsWith('>')) {
          qLines.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        out.push({ type: 'blockquote', text: qLines.join('\n') });
        continue;
      }

      // Unordered list
      if (/^\s*[-*+]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*+]\s+/, ''));
          i++;
        }
        out.push({ type: 'ul', items });
        continue;
      }

      // Ordered list
      if (/^\s*\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
          i++;
        }
        out.push({ type: 'ol', items });
        continue;
      }

      // Paragraph
      const pLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !lines[i].trim().startsWith('```') &&
        !/^(#{1,6})\s+/.test(lines[i]) &&
        !/^\s*[-*+]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i]) &&
        !lines[i].trimStart().startsWith('>') &&
        !/^(\*\s*\*\s*\*|-{3,}|_{3,})\s*$/.test(lines[i].trim())
      ) {
        pLines.push(lines[i]);
        i++;
      }
      out.push({ type: 'p', text: pLines.join(' ') });
    }
    return out;
  }, [text]);

  return (
    <div className="md-body">
      {blocks.map((b, idx) => {
        if (b.type === 'hr') return <hr key={idx} />;
        if (b.type === 'code') {
          return (
            <pre key={idx} className="md-pre">
              <code>{b.content}</code>
            </pre>
          );
        }
        if (b.type === 'heading') {
          const Tag = `h${b.level}`;
          return <Tag key={idx}>{renderInlineMarkdown(b.text)}</Tag>;
        }
        if (b.type === 'blockquote') {
          return <blockquote key={idx}>{renderInlineMarkdown(b.text)}</blockquote>;
        }
        if (b.type === 'ul') {
          return (
            <ul key={idx}>
              {b.items.map((it, j) => (
                <li key={j}>{renderInlineMarkdown(it)}</li>
              ))}
            </ul>
          );
        }
        if (b.type === 'ol') {
          return (
            <ol key={idx}>
              {b.items.map((it, j) => (
                <li key={j}>{renderInlineMarkdown(it)}</li>
              ))}
            </ol>
          );
        }
        return <p key={idx}>{renderInlineMarkdown(b.text)}</p>;
      })}
    </div>
  );
}

function buildDocxSrcDoc(sanitizedHtml, title, zoomPct = 100) {
  const safeTitle = String(title || 'Document').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const scale = Math.max(70, Math.min(150, zoomPct));
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${safeTitle}</title>
<style>
  html, body {
    margin: 0;
    padding: 0;
    background: #eef2f7;
    color: #0f172a;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    line-height: 1.65;
    font-size: ${Math.round((15 * scale) / 100)}px;
  }
  .paper {
    max-width: ${Math.round((820 * scale) / 100)}px;
    margin: 28px auto;
    background: #ffffff;
    border: 1px solid #dbe3ee;
    border-radius: 10px;
    padding: 44px 52px;
    box-shadow: 0 10px 30px -12px rgba(15, 23, 42, 0.12);
    overflow-wrap: anywhere;
  }
  @media (max-width: 680px) {
    .paper { margin: 12px; padding: 24px 20px; }
  }
  h1, h2, h3, h4, h5, h6 {
    color: #0b1120;
    line-height: 1.3;
    margin: 1.35em 0 0.55em;
  }
  h1:first-child, h2:first-child, p:first-child { margin-top: 0; }
  p { margin: 0 0 0.9em; }
  ul, ol { margin: 0.4em 0 1em; padding-left: 1.5em; }
  li { margin: 0.25em 0; }
  blockquote {
    margin: 1em 0;
    padding: 0.6em 1em;
    border-left: 3px solid #4f46e5;
    background: #f8fafc;
    color: #334155;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    margin: 1.2em 0;
    font-size: 0.92em;
  }
  th, td {
    border: 1px solid #cbd5e1;
    padding: 8px 10px;
    text-align: left;
    vertical-align: top;
  }
  th { background: #f1f5f9; font-weight: 600; }
  img { max-width: 100%; height: auto; border-radius: 6px; margin: 0.8em 0; }
  pre, code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    background: #f1f5f9;
    border-radius: 4px;
  }
  code { padding: 1px 5px; font-size: 0.9em; }
  pre { padding: 12px 14px; overflow-x: auto; }
  a { color: #4f46e5; }
  hr { border: 0; border-top: 1px solid #e2e8f0; margin: 1.5em 0; }
</style>
</head>
<body>
  <article class="paper">${sanitizedHtml || '<p><em>This document has no readable text content.</em></p>'}</article>
</body>
</html>`;
}

export default function DocumentViewerModal({
  slug,
  files,
  activeFileId,
  role,
  onSelectFile,
  onClose,
  onFileUpdated,
  onFileDeleted,
  notify,
}) {
  const activeIdx = useMemo(
    () => files.findIndex(f => f.id === activeFileId),
    [files, activeFileId]
  );
  const file = activeIdx >= 0 ? files[activeIdx] : null;

  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Viewer controls
  const [zoomPct, setZoomPct] = useState(100);
  const [imgZoomed, setImgZoomed] = useState(false);
  const [mdRaw, setMdRaw] = useState(false);
  const [wordWrap, setWordWrap] = useState(true);
  const [tableSearch, setTableSearch] = useState('');

  // Details & Edit drawer
  const [showInfo, setShowInfo] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editCategory, setEditCategory] = useState('General');
  const [editDescription, setEditDescription] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  useEffect(() => {
    if (!file) return;
    setEditTitle(file.title || '');
    setEditCategory(file.category || 'General');
    setEditDescription(file.description || '');
    setImgZoomed(false);
    setTableSearch('');
    setMdRaw(false);
    setZoomPct(100);

    let cancelled = false;
    setLoading(true);
    setError('');
    setPreview(null);

    apiRequest(`/api/projects/${slug}/files/${file.id}/preview`)
      .then(data => {
        if (!cancelled) {
          setPreview(data.preview || null);
        }
      })
      .catch(err => {
        if (!cancelled) {
          setError(err.message || 'Unable to load preview');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [slug, file?.id]);

  useEffect(() => {
    if (!file) return;
    function onKey(e) {
      const tag = document.activeElement?.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowLeft' && !inInput && files.length > 1) {
        const prev = files[(activeIdx - 1 + files.length) % files.length];
        if (prev) onSelectFile(prev.id);
      } else if (e.key === 'ArrowRight' && !inInput && files.length > 1) {
        const next = files[(activeIdx + 1) % files.length];
        if (next) onSelectFile(next.id);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [file, activeIdx, files, onClose, onSelectFile]);

  const filteredTableRows = useMemo(() => {
    if (preview?.kind !== 'table') return [];
    const q = tableSearch.trim().toLowerCase();
    if (!q) return preview.rows || [];
    return (preview.rows || []).filter(row =>
      row.some(cell => String(cell || '').toLowerCase().includes(q))
    );
  }, [preview, tableSearch]);

  const docxSrcDoc = useMemo(() => {
    if (preview?.kind !== 'html' || !file) return '';
    return buildDocxSrcDoc(preview.html, file.title, zoomPct);
  }, [preview, file?.title, zoomPct]);

  if (!file) return null;

  const canEdit = role === 'owner' || role === file.role;

  async function handleSaveEdit(e) {
    e.preventDefault();
    if (!editTitle.trim()) return notify('Title is required', true);
    setSavingEdit(true);
    try {
      const res = await apiRequest(`/api/projects/${slug}/files/${file.id}`, {
        method: 'PATCH',
        body: {
          title: editTitle.trim(),
          category: editCategory,
          description: editDescription.trim(),
        },
      });
      onFileUpdated?.(res.file);
      notify('File details updated');
    } catch (err) {
      notify(err.message, true);
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleDelete() {
    try {
      await apiRequest(`/api/projects/${slug}/files/${file.id}`, { method: 'DELETE' });
      notify('File deleted');
      onFileDeleted?.(file.id);
      onClose();
    } catch (err) {
      notify(err.message, true);
    }
  }

  return (
    <div className="doc-viewer-overlay" role="dialog" aria-modal="true" aria-label={file.title}>
      <header className="doc-viewer-bar">
        <div className="doc-viewer-title-group">
          <span className="file-badge is-sm">
            {file.sourceType === 'external'
              ? file.providerLabel || 'Link'
              : (file.fileExt || '').replace('.', '').toUpperCase() || 'FILE'}
          </span>
          <div className="doc-viewer-titles">
            <strong>{file.title}</strong>
            <span>
              <span className={`role-badge is-${file.role}`}>
                {authorNameDisplay(file.role, file.author)}
              </span>
              <span>·</span>
              <span>{file.category}</span>
              {file.sourceType === 'upload' ? (
                <>
                  <span>·</span>
                  <span>{file.originalName}</span>
                  <span>·</span>
                  <span>{formatBytes(file.sizeBytes)}</span>
                </>
              ) : (
                <>
                  <span>·</span>
                  <span>{formatHost(file.externalUrl)}</span>
                </>
              )}
            </span>
          </div>
        </div>

        <div className="doc-viewer-actions">
          {files.length > 1 && (
            <div className="doc-nav-pill">
              <button
                type="button"
                className="doc-bar-btn"
                onClick={() => onSelectFile(files[(activeIdx - 1 + files.length) % files.length].id)}
                title="Previous document"
              >
                <ChevronLeft size={16} />
              </button>
              <span className="doc-nav-counter">
                {activeIdx + 1} / {files.length}
              </span>
              <button
                type="button"
                className="doc-bar-btn"
                onClick={() => onSelectFile(files[(activeIdx + 1) % files.length].id)}
                title="Next document"
              >
                <ChevronRight size={16} />
              </button>
            </div>
          )}

          {preview?.kind === 'html' && (
            <div className="doc-nav-pill">
              <button
                type="button"
                className="doc-bar-btn"
                onClick={() => setZoomPct(z => Math.max(70, z - 10))}
                title="Zoom out"
              >
                <ZoomOut size={15} />
              </button>
              <span className="doc-nav-counter">{zoomPct}%</span>
              <button
                type="button"
                className="doc-bar-btn"
                onClick={() => setZoomPct(z => Math.min(150, z + 10))}
                title="Zoom in"
              >
                <ZoomIn size={15} />
              </button>
            </div>
          )}

          {preview?.kind === 'markdown' && (
            <button
              type="button"
              className={`doc-bar-btn-text ${mdRaw ? 'is-active' : ''}`}
              onClick={() => setMdRaw(v => !v)}
              title="Toggle rendered / raw Markdown"
            >
              <Code2 size={14} />
              <span>{mdRaw ? 'Rendered' : 'Raw'}</span>
            </button>
          )}

          {(preview?.kind === 'code' || preview?.kind === 'text' || (preview?.kind === 'markdown' && mdRaw)) && (
            <button
              type="button"
              className={`doc-bar-btn-text ${wordWrap ? 'is-active' : ''}`}
              onClick={() => setWordWrap(v => !v)}
              title="Toggle word wrap"
            >
              <WrapText size={14} />
              <span>Wrap</span>
            </button>
          )}

          {(preview?.kind === 'code' || preview?.kind === 'text' || preview?.kind === 'markdown') && (
            <button
              type="button"
              className="doc-bar-btn-text"
              onClick={() => {
                navigator.clipboard?.writeText(preview.text || '');
                notify('Document text copied');
              }}
              title="Copy text"
            >
              <Copy size={14} />
              <span>Copy</span>
            </button>
          )}

          {file.sourceType === 'upload' ? (
            <a
              className="doc-bar-btn-text"
              href={file.downloadUrl}
              download={file.originalName}
              title="Download file"
            >
              <Download size={14} />
              <span>Download</span>
            </a>
          ) : (
            <a
              className="doc-bar-btn-text"
              href={file.externalUrl}
              target="_blank"
              rel="noopener noreferrer"
              title="Open in new tab"
            >
              <ExternalLink size={14} />
              <span>Open</span>
            </a>
          )}

          <button
            type="button"
            className={`doc-bar-btn-text ${showInfo ? 'is-active' : ''}`}
            onClick={() => setShowInfo(v => !v)}
            title="Details & edit"
          >
            <Info size={14} />
            <span>Details</span>
          </button>

          {canEdit && (
            <button
              type="button"
              className="doc-bar-btn doc-bar-danger"
              onClick={handleDelete}
              title="Delete file"
            >
              <Trash2 size={15} />
            </button>
          )}

          <button
            type="button"
            className="doc-bar-btn"
            onClick={onClose}
            title="Close reader (Esc)"
          >
            <X size={17} />
          </button>
        </div>
      </header>

      <div className="doc-viewer-body">
        <div className="doc-viewer-stage">
          {loading ? (
            <div className="doc-viewer-status">
              <Loader2 size={28} className="spin-icon" />
              <strong>Opening document reader…</strong>
              <span>Preparing {file.title}</span>
            </div>
          ) : error ? (
            <div className="doc-viewer-status">
              <FileText size={32} />
              <strong>Could not open preview</strong>
              <span>{error}</span>
              {file.sourceType === 'upload' ? (
                <a className="btn btn-primary btn-sm" href={file.downloadUrl} download={file.originalName}>
                  <Download size={14} /> Download instead
                </a>
              ) : (
                <a className="btn btn-primary btn-sm" href={file.externalUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink size={14} /> Open original link
                </a>
              )}
            </div>
          ) : preview?.kind === 'pdf' ? (
            <iframe
              className="doc-iframe"
              src={`${preview.contentUrl}#toolbar=1&navpanes=0`}
              title={file.title}
            />
          ) : preview?.kind === 'html' ? (
            <iframe
              className="doc-iframe doc-paper-frame"
              sandbox="allow-popups"
              srcDoc={docxSrcDoc}
              title={file.title}
            />
          ) : preview?.kind === 'embed' ? (
            <div className="doc-embed-wrap">
              <div className="doc-embed-banner">
                <span>
                  Embedded <strong>{preview.providerLabel}</strong> view. If the document asks for access or refuses embedding, open it directly in a new tab.
                </span>
                <a
                  className="btn btn-ghost btn-sm"
                  href={preview.originalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ExternalLink size={13} />
                  <span>Open original</span>
                </a>
              </div>
              <iframe
                className="doc-iframe"
                src={preview.embedUrl}
                allow="fullscreen"
                title={file.title}
              />
            </div>
          ) : preview?.kind === 'table' ? (
            <div className="doc-paper-scroll">
              <div className="csv-toolbar">
                <label className="search-field search-field-sm">
                  <Search size={14} />
                  <input
                    type="search"
                    value={tableSearch}
                    onChange={e => setTableSearch(e.target.value)}
                    placeholder="Filter table rows…"
                  />
                </label>
                <span className="csv-count">
                  Showing {filteredTableRows.length} of {preview.totalRows} rows
                  {preview.truncated ? ' (preview capped at 500 rows)' : ''}
                </span>
              </div>
              <div className="csv-table-wrap">
                <table className="csv-table">
                  <thead>
                    <tr>
                      <th className="csv-row-num">#</th>
                      {(preview.headers || []).map((h, idx) => (
                        <th key={idx}>{h || `Column ${idx + 1}`}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredTableRows.length === 0 ? (
                      <tr>
                        <td colSpan={(preview.headers?.length || 0) + 1} className="csv-empty">
                          No matching rows
                        </td>
                      </tr>
                    ) : (
                      filteredTableRows.map((row, rIdx) => (
                        <tr key={rIdx}>
                          <td className="csv-row-num">{rIdx + 1}</td>
                          {(preview.headers || []).map((_, cIdx) => (
                            <td key={cIdx}>{row[cIdx] ?? ''}</td>
                          ))}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : preview?.kind === 'markdown' ? (
            <div className="doc-paper-scroll">
              <div className="doc-paper-sheet">
                {mdRaw ? (
                  <pre className={`doc-code-block ${wordWrap ? 'is-wrapped' : ''}`}>
                    {preview.text}
                  </pre>
                ) : (
                  <SafeMarkdownView text={preview.text} />
                )}
                {preview.truncated && (
                  <p className="doc-truncated-note">
                    Preview truncated at 400 KB. Download the file to read the full document.
                  </p>
                )}
              </div>
            </div>
          ) : preview?.kind === 'code' || preview?.kind === 'text' ? (
            <div className="doc-paper-scroll">
              <div className="doc-code-shell">
                <div className="doc-code-meta">
                  <span>{String(preview.language || 'txt').toUpperCase()}</span>
                  {preview.truncated && <span>Truncated at 400 KB</span>}
                </div>
                <div className="doc-code-lines">
                  {String(preview.text || '').split('\n').map((line, idx) => (
                    <div className="doc-code-line" key={idx}>
                      <span className="doc-line-num">{idx + 1}</span>
                      <span className={`doc-line-text ${wordWrap ? 'is-wrapped' : ''}`}>
                        {line || ' '}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : preview?.kind === 'image' ? (
            <div className="doc-image-stage" onClick={() => setImgZoomed(z => !z)}>
              <img
                src={preview.contentUrl}
                alt={file.title}
                className={imgZoomed ? 'is-zoomed' : ''}
              />
            </div>
          ) : (
            <div className="doc-viewer-status">
              <FileText size={36} />
              <strong>{file.originalName || file.title}</strong>
              <span>{preview?.message || 'Preview not available for this file type.'}</span>
              <a className="btn btn-primary btn-sm" href={file.downloadUrl} download={file.originalName}>
                <Download size={14} /> Download file ({formatBytes(file.sizeBytes)})
              </a>
            </div>
          )}
        </div>

        {showInfo && (
          <aside className="doc-info-drawer">
            <div className="doc-info-head">
              <h3>File details</h3>
              <button type="button" className="btn-icon-sm" onClick={() => setShowInfo(false)}>
                <X size={15} />
              </button>
            </div>
            <div className="doc-info-meta">
              <div>
                <span className="doc-info-label">Uploaded by</span>
                <div>
                  <span className={`role-badge is-${file.role}`}>
                    {authorNameDisplay(file.role, file.author)}
                  </span>
                </div>
              </div>
              <div>
                <span className="doc-info-label">Source</span>
                <div>{file.sourceType === 'external' ? file.providerLabel : 'Uploaded file'}</div>
              </div>
              {file.sourceType === 'upload' ? (
                <>
                  <div>
                    <span className="doc-info-label">Original filename</span>
                    <div className="doc-info-mono">{file.originalName}</div>
                  </div>
                  <div>
                    <span className="doc-info-label">Size</span>
                    <div>{formatBytes(file.sizeBytes)}</div>
                  </div>
                </>
              ) : (
                <div>
                  <span className="doc-info-label">Document URL</span>
                  <div className="doc-info-mono">
                    <a href={file.externalUrl} target="_blank" rel="noopener noreferrer">
                      {file.externalUrl}
                    </a>
                  </div>
                </div>
              )}
              <div>
                <span className="doc-info-label">Added</span>
                <div>{formatDateTime(file.createdAt)}</div>
              </div>
              {file.description && !canEdit && (
                <div>
                  <span className="doc-info-label">Description</span>
                  <div>{file.description}</div>
                </div>
              )}
            </div>

            {canEdit && (
              <form className="doc-edit-form" onSubmit={handleSaveEdit}>
                <label className="field">
                  <span>Title</span>
                  <input
                    type="text"
                    required
                    value={editTitle}
                    onChange={e => setEditTitle(e.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Category (choose or type custom)</span>
                  <input
                    type="text"
                    list="colab-doc-edit-categories"
                    value={editCategory}
                    onChange={e => setEditCategory(e.target.value)}
                    placeholder="e.g. Specs, Legal, Brand Assets…"
                  />
                  <datalist id="colab-doc-edit-categories">
                    {FILE_CATEGORIES.map(c => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </label>
                <label className="field">
                  <span>Description</span>
                  <textarea
                    rows={3}
                    value={editDescription}
                    onChange={e => setEditDescription(e.target.value)}
                    placeholder="Add notes or context…"
                  />
                </label>
                <button type="submit" className="btn btn-primary btn-sm" disabled={savingEdit}>
                  {savingEdit ? 'Saving…' : 'Save changes'}
                </button>
              </form>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
