import mammoth from 'mammoth';

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

const INLINE_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

const TEXT_EXTENSIONS = new Set([
  '.txt',
  '.md',
  '.markdown',
  '.csv',
  '.tsv',
  '.json',
  '.html',
  '.htm',
  '.xml',
  '.yaml',
  '.yml',
  '.rtf',
]);

import { integration } from './integrations.mjs';

export async function isAiConfigured(company) {
  return Boolean((await integration(company)).gemini);
}

export function getConfiguredModel() {
  return (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim().replace(/^models\//, '');
}

/**
 * Extracts either inline multimodal data (for PDFs/images) or clean UTF-8 text (for DOCX/TXT/MD/CSV/HTML/JSON)
 */
export async function prepareDocumentPart({ buffer, filename = '', mimeType = '' }) {
  if (!buffer || buffer.length === 0) return null;
  const lowerName = filename.toLowerCase();
  const ext = lowerName.includes('.') ? lowerName.slice(lowerName.lastIndexOf('.')) : '';

  // 1. PDF (check magic bytes %PDF- or mime/ext)
  const isPdf =
    mimeType === 'application/pdf' ||
    ext === '.pdf' ||
    (buffer.length > 4 && buffer.subarray(0, 5).toString('ascii') === '%PDF-');
  if (isPdf) {
    return {
      kind: 'inline',
      filename,
      part: {
        inlineData: {
          mimeType: 'application/pdf',
          data: buffer.toString('base64'),
        },
      },
    };
  }

  // 2. DOCX (Word document -> extract clean text via mammoth)
  const isDocx =
    ext === '.docx' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (isDocx) {
    const result = await mammoth.extractRawText({ buffer });
    const text = (result.value || '').trim();
    if (!text) {
      throw new Error(`Could not extract readable text from "${filename}".`);
    }
    return {
      kind: 'text',
      filename,
      text: text.slice(0, 180000),
    };
  }

  // 3. Supported image types (whiteboard photos, spec screenshots)
  if (INLINE_MIME_TYPES.has(mimeType) || ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) {
    const resolvedMime =
      INLINE_MIME_TYPES.has(mimeType)
        ? mimeType
        : ext === '.png'
        ? 'image/png'
        : ext === '.webp'
        ? 'image/webp'
        : ext === '.gif'
        ? 'image/gif'
        : 'image/jpeg';
    return {
      kind: 'inline',
      filename,
      part: {
        inlineData: {
          mimeType: resolvedMime,
          data: buffer.toString('base64'),
        },
      },
    };
  }

  // 4. Plain text / Markdown / CSV / JSON / HTML
  if (TEXT_EXTENSIONS.has(ext) || mimeType.startsWith('text/') || mimeType === 'application/json') {
    const raw = buffer.toString('utf8').trim();
    if (!raw) {
      throw new Error(`Uploaded file "${filename}" is empty.`);
    }
    return {
      kind: 'text',
      filename,
      text: raw.slice(0, 180000),
    };
  }

  throw new Error(
    'Unsupported document format. Upload a PDF, DOCX, TXT, MD, CSV, JSON, HTML, or PNG/JPG image.'
  );
}

const GENERATION_SCHEMA = {
  type: 'OBJECT',
  properties: {
    projectName: {
      type: 'STRING',
      description: 'Concise, professional project title (2-6 words).',
    },
    businessName: {
      type: 'STRING',
      description: 'Client company or organization name if mentioned, otherwise empty string.',
    },
    intro: {
      type: 'STRING',
      description:
        'Clear 1-2 sentence executive overview summarizing what this project delivers for the client.',
    },
    accentColor: {
      type: 'STRING',
      description: '6-digit hex color such as #4F46E5 suited to the project domain.',
    },
    references: {
      type: 'ARRAY',
      description: 'External reference links explicitly mentioned in the input, if any.',
      items: {
        type: 'OBJECT',
        properties: {
          label: { type: 'STRING' },
          url: { type: 'STRING' },
        },
        required: ['label', 'url'],
      },
    },
    sections: {
      type: 'ARRAY',
      description:
        'Ordered list of project sections grouped into high-level milestone workstreams.',
      items: {
        type: 'OBJECT',
        properties: {
          group: {
            type: 'STRING',
            description:
              'High-level milestone / workstream phase name (1-3 words, e.g. "Discovery", "Core Platform", "Integrations", "Launch"). Group related sections under shared milestone names.',
          },
          name: {
            type: 'STRING',
            description: 'Clear section heading (2-6 words, e.g. "Authentication & Roles").',
          },
          intro: {
            type: 'STRING',
            description:
              'Optional brief 1-sentence context for this section, or empty string if self-explanatory.',
          },
          tasks: {
            type: 'ARRAY',
            description: 'Actionable deliverable checklist items belonging to this section.',
            items: {
              type: 'OBJECT',
              properties: {
                title: {
                  type: 'STRING',
                  description: 'Crisp deliverable checklist item title (3-10 words).',
                },
                detail: {
                  type: 'STRING',
                  description:
                    'Clear 1-3 sentence implementation specification explaining what will be built or verified.',
                },
                status: {
                  type: 'STRING',
                  enum: ['open', 'active', 'done'],
                  description:
                    'Use "done" only if explicitly marked complete, "active" if explicitly in progress, otherwise "open".',
                },
              },
              required: ['title', 'detail', 'status'],
            },
          },
        },
        required: ['group', 'name', 'intro', 'tasks'],
      },
    },
  },
  required: ['projectName', 'businessName', 'intro', 'accentColor', 'references', 'sections'],
};

const modelCooldownUntil = new Map();

async function callGeminiWithFallback(company,contents, systemInstruction) {
  const apiKey=(await integration(company)).gemini;
  if (!apiKey) throw new Error('Configure Gemini in Settings');

  const primary = getConfiguredModel();
  const allModels = [
    primary,
    ...['gemini-3.6-flash', 'gemini-2.5-flash', 'gemini-3.7-flash'].filter(m => m !== primary),
  ];

  const now = Date.now();
  const readyModels = allModels.filter(m => (modelCooldownUntil.get(m) || 0) < now);
  const candidates = readyModels.length > 0 ? readyModels : allModels;

  let lastErr = null;

  for (const model of candidates) {
    const url = `${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent`;
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        redirect:'error', headers: { 'Content-Type': 'application/json','x-goog-api-key':apiKey },
        signal: AbortSignal.timeout(model === primary ? 14000 : 25000),
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: systemInstruction }],
          },
          contents,
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json',
            responseSchema: GENERATION_SCHEMA,
          },
        }),
      });
    } catch (netErr) {
      modelCooldownUntil.set(model, Date.now() + 3 * 60 * 1000);
      lastErr = new Error(
        netErr?.name === 'TimeoutError'
          ? `Model ${model} timed out.`
          : netErr?.message || 'Network error calling Gemini API.'
      );
      continue;
    }

    if (res.ok) {
      modelCooldownUntil.delete(model);
      const data = await res.json();
      const rawText = data?.candidates?.[0]?.content?.parts
        ?.map(p => p.text || '')
        .join('')
        .trim();
      if (!rawText) {
        lastErr = new Error('Gemini returned an empty response.');
        continue;
      }
      return {
        modelUsed: model,
        plan: JSON.parse(rawText),
      };
    }

    const status = res.status;
    const errMsg=`Gemini API error (${status})`;
    lastErr = new Error(errMsg);

    if (status === 503 || status === 429 || status >= 500 || status === 404) {
      modelCooldownUntil.set(model, Date.now() + 3 * 60 * 1000);
      continue;
    }
    throw lastErr;
  }

  throw lastErr || new Error('Gemini service is temporarily unavailable.');
}

export async function generateProjectStructure({
  company,
  mode = 'create', // 'create' | 'edit'
  promptText = '',
  documentInfo = null,
  existingProject = null, // { name, businessName, intro, sections: [{ name, group, tasks: [title] }] }
}) {
  const systemInstruction = [
    'You are an expert technical project lead at Hookitup Solutions creating client-facing delivery roadmaps in Hookitup Colab.',
    'Turn the supplied plain-text notes, specifications, or uploaded document into clean, well-structured Milestone Workstreams (groups), Section Headings (sections), and actionable Checklist Items (tasks).',
    'Writing style rules:',
    '- Write clear, client-friendly, specific deliverable titles and concise 1-3 sentence specifications.',
    '- Organize sections under 2 to 5 logical Milestone Workstream groups (e.g. "Foundation", "Core Features", "Security & Hosting", "Launch"). Multiple sections can share a group name.',
    '- Every section must contain at least 1 checklist item.',
    '- Never invent fake external URLs; only include references if real http/https URLs appear in the input.',
    mode === 'edit' && existingProject
      ? `IMPORTANT: You are ADDING milestones, section headings, and checklist items to an EXISTING project named "${existingProject.name}". Reuse existing milestone group names or section headings when new items naturally belong in an existing section, and create new section headings for new topics. Do NOT duplicate tasks that already exist in the project.`
      : 'You are structuring a brand-new client project environment.',
  ].join('\n');

  const userParts = [];

  if (mode === 'edit' && existingProject) {
    const summaryLines = (existingProject.sections || []).map(
      s => `- [${s.group}] ${s.name}: ${(s.tasks || []).map(t => t.title || t).join('; ')}`
    );
    userParts.push({
      text: [
        `EXISTING PROJECT CONTEXT:`,
        `Project Name: ${existingProject.name}`,
        existingProject.businessName ? `Business: ${existingProject.businessName}` : '',
        existingProject.intro ? `Overview: ${existingProject.intro}` : '',
        `Existing Sections & Tasks (avoid duplicating these):`,
        summaryLines.length ? summaryLines.join('\n') : '(None yet)',
      ]
        .filter(Boolean)
        .join('\n'),
    });
  }

  if (documentInfo) {
    if (documentInfo.kind === 'inline') {
      userParts.push({
        text: `Uploaded source document: "${documentInfo.filename}". Extract all relevant milestones, headings, deliverables, and specifications from this document.`,
      });
      userParts.push(documentInfo.part);
    } else if (documentInfo.kind === 'text') {
      userParts.push({
        text: `UPLOADED DOCUMENT ("${documentInfo.filename}"):\n\n${documentInfo.text}`,
      });
    }
  }

  if (promptText && promptText.trim()) {
    userParts.push({
      text: `DEVELOPER INPUT / INSTRUCTIONS:\n\n${promptText.trim()}`,
    });
  }

  const { modelUsed, plan } = await callGeminiWithFallback(company,
    [{ role: 'user', parts: userParts }],
    systemInstruction
  );

  // Sanitize & normalize output
  const cleanSections = (Array.isArray(plan.sections) ? plan.sections : [])
    .map(sec => ({
      group: String(sec.group || 'Delivery').trim().slice(0, 80) || 'Delivery',
      name: String(sec.name || '').trim().slice(0, 120),
      intro: String(sec.intro || '').trim().slice(0, 600),
      tasks: (Array.isArray(sec.tasks) ? sec.tasks : [])
        .map(t => ({
          title: String(t.title || '').trim().slice(0, 200),
          detail: String(t.detail || '').trim().slice(0, 2000),
          status: ['open', 'active', 'done'].includes(t.status) ? t.status : 'open',
        }))
        .filter(t => t.title),
    }))
    .filter(sec => sec.name && sec.tasks.length > 0);

  if (cleanSections.length === 0) {
    throw new Error('AI could not identify any milestone sections or checklist items from the input.');
  }

  const cleanRefs = (Array.isArray(plan.references) ? plan.references : [])
    .filter(r => r && typeof r.label === 'string' && typeof r.url === 'string')
    .filter(r => /^https?:\/\//i.test(r.url.trim()))
    .map(r => [r.label.trim().slice(0, 120), r.url.trim()])
    .filter(([l, u]) => l && u);

  return {
    modelUsed,
    projectName: String(plan.projectName || existingProject?.name || 'New Client Project')
      .trim()
      .slice(0, 120),
    businessName: String(plan.businessName || existingProject?.businessName || '')
      .trim()
      .slice(0, 140),
    intro: String(plan.intro || '').trim().slice(0, 1000),
    accentColor: /^#[0-9a-fA-F]{6}$/.test(String(plan.accentColor || '').trim())
      ? String(plan.accentColor).trim()
      : '#4F46E5',
    references: cleanRefs,
    sections: cleanSections,
  };
}
