/**
 * Optional local AI analysis through Ollama.
 *
 * The endpoint is hard-coded to the loopback interface. SmartDebug never contacts a
 * remote service, never uploads source code and works fully without this module: the
 * rule engine and ESLint are the primary analyzers.
 */
import { createDiagnostic } from './analyzer/diagnostic.js';
import { hashContent, readSourceFile } from './project-files.js';

const OLLAMA_BASE = 'http://127.0.0.1:11434';
const DEFAULT_TIMEOUT = 180_000;

async function request(pathname, { method = 'GET', body, timeout = 4000 } = {}) {
  const response = await fetch(`${OLLAMA_BASE}${pathname}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeout),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Ollama responded ${response.status}${text ? `: ${text.slice(0, 200)}` : ''}`);
  }

  return response.json();
}

function friendlyError(error) {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof Error && error.name === 'TimeoutError') {
    return 'Ollama did not respond in time.';
  }
  if (/fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|socket hang up|connect/i.test(message)) {
    return 'Ollama is not running. Start it with "ollama serve" to enable local AI review.';
  }
  return message;
}

export async function getOllamaStatus() {
  try {
    const tags = await request('/api/tags', { timeout: 2000 });
    const models = Array.isArray(tags.models)
      ? tags.models.map((model) => ({
          name: model.name,
          size: model.size ?? 0,
          modifiedAt: model.modified_at ?? null,
          family: model.details?.family ?? null,
          parameters: model.details?.parameter_size ?? null,
        }))
      : [];

    let version = null;
    try {
      const info = await request('/api/version', { timeout: 2000 });
      version = info.version ?? null;
    } catch {
      version = null;
    }

    return { available: true, models, version, endpoint: OLLAMA_BASE };
  } catch (error) {
    return {
      available: false,
      models: [],
      version: null,
      endpoint: OLLAMA_BASE,
      error: friendlyError(error),
    };
  }
}

function buildPrompt({ relativeFile, language, content, diagnostics }) {
  const known = diagnostics
    .slice(0, 25)
    .map(
      (diagnostic) =>
        `- line ${diagnostic.line}: [${diagnostic.severity}] ${diagnostic.description}${
          diagnostic.ruleId ? ` (${diagnostic.ruleId})` : ''
        }`
    )
    .join('\n');

  return `You are a careful senior engineer reviewing one file for bugs.

File: ${relativeFile}
Language: ${language}

Static analyzers already reported:
${known || '- nothing'}

Rules:
1. Only report real defects: runtime errors, broken logic, unsafe code, accessibility or React mistakes.
2. Do not report formatting, naming or personal style preferences.
3. correctedCode must contain the COMPLETE corrected file, not a diff or a fragment.
4. Preserve all unrelated code and comments exactly.
5. If you are not confident, omit the issue.
6. Return strict JSON only, with this shape:
{"issues":[{"line":12,"severity":"error|warning|info","description":"short summary","explanation":"why this is wrong and why the fix works","correctedCode":"full file contents","confidence":0.0,"verification":"how to verify the fix"}]}

FILE CONTENT:
\`\`\`
${content}
\`\`\``;
}

function parseJsonResponse(text) {
  const raw = String(text ?? '').trim();
  if (!raw) throw new Error('The model returned an empty response.');

  try {
    return JSON.parse(raw);
  } catch {
    const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
    if (fenced) return JSON.parse(fenced[1].trim());
    const first = raw.indexOf('{');
    const last = raw.lastIndexOf('}');
    if (first !== -1 && last > first) return JSON.parse(raw.slice(first, last + 1));
    throw new Error('The model did not return valid JSON.');
  }
}

function normaliseIssues(parsed) {
  const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.issues) ? parsed.issues : [];
  return list
    .filter((issue) => issue && typeof issue === 'object')
    .map((issue) => ({
      line: Number(issue.line) || 1,
      severity: ['error', 'warning', 'info'].includes(issue.severity) ? issue.severity : 'warning',
      description: String(issue.description ?? 'AI suggestion').slice(0, 300),
      explanation: String(issue.explanation ?? '').slice(0, 4000),
      correctedCode: typeof issue.correctedCode === 'string' ? issue.correctedCode : null,
      confidence: Math.max(0, Math.min(1, Number(issue.confidence) || 0.6)),
      verification: typeof issue.verification === 'string' ? issue.verification.slice(0, 1000) : '',
    }))
    .slice(0, 6);
}

/**
 * Ask the local model for one-line descriptions of a few important files. This is used to
 * deepen the project knowledge map after import. It runs only when the user asks for it.
 * @param {{project: object, files: {path: string, content: string}[], model?: string}} input
 */
export async function describeFilesWithAi({ project, files = [], model }) {
  const startedAt = Date.now();
  const status = await getOllamaStatus();
  if (!status.available) {
    return { ok: false, error: status.error ?? 'Ollama is not running.', endpoint: OLLAMA_BASE };
  }
  const chosenModel = model || status.models[0]?.name;
  if (!chosenModel) {
    return {
      ok: false,
      error: 'No local Ollama model is installed. Run `ollama pull qwen2.5-coder` first.',
      endpoint: OLLAMA_BASE,
    };
  }

  const selected = files.slice(0, 6);
  if (selected.length === 0) return { ok: false, error: 'No files are available to describe.' };

  const prompt = `You document a code base for its owner. For each file below, write ONE short sentence that says what the file does and why it matters. Do not report problems. Do not invent features.

Return strict JSON only: {"files":[{"path":"exact/path.js","description":"one sentence"}]}

${selected
  .map(
    (file, index) =>
      `--- FILE ${index + 1}: ${file.path} ---\n\`\`\`\n${String(file.content ?? '').slice(0, 4000)}\n\`\`\``
  )
  .join('\n\n')}`;

  try {
    const response = await request('/api/chat', {
      method: 'POST',
      timeout: DEFAULT_TIMEOUT,
      body: {
        model: chosenModel,
        stream: false,
        format: 'json',
        options: { temperature: 0.1, num_ctx: 8192 },
        messages: [
          {
            role: 'system',
            content: 'You write short, factual documentation. You only output strict JSON.',
          },
          { role: 'user', content: prompt },
        ],
      },
    });

    const parsed = parseJsonResponse(response.message?.content ?? '');
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.files) ? parsed.files : [];
    const descriptions = {};
    for (const entry of list) {
      if (!entry || typeof entry.path !== 'string' || typeof entry.description !== 'string') continue;
      if (!selected.some((file) => file.path === entry.path)) continue;
      descriptions[entry.path] = entry.description.slice(0, 400);
    }

    return {
      ok: true,
      model: chosenModel,
      descriptions,
      durationMs: Date.now() - startedAt,
      endpoint: OLLAMA_BASE,
      projectId: project?.id ?? null,
    };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error && error.name === 'TimeoutError'
          ? 'The model took too long to respond.'
          : error instanceof Error
            ? error.message
            : String(error),
      endpoint: OLLAMA_BASE,
    };
  }
}

/**
 * Ask the local model for a review of one file.
 * @param {{project: object, file: string, content?: string, diagnostics?: object[], model: string}} input
 */
export async function analyzeFileWithAi({ project, file, content, diagnostics = [], model }) {
  const startedAt = Date.now();

  let source = content;
  if (typeof source !== 'string') {
    try {
      source = await readSourceFile(file);
    } catch (error) {
      return {
        ok: false,
        diagnostics: [],
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  const status = await getOllamaStatus();
  if (!status.available) {
    return {
      ok: false,
      diagnostics: [],
      error: status.error ?? 'Ollama is not running.',
      endpoint: OLLAMA_BASE,
    };
  }

  const chosenModel = model || status.models[0]?.name;
  if (!chosenModel) {
    return {
      ok: false,
      diagnostics: [],
      error: 'No local Ollama model is installed. Run `ollama pull qwen2.5-coder` first.',
      endpoint: OLLAMA_BASE,
    };
  }

  const relativeFile = file.replace(/\\/g, '/').split('/').slice(-4).join('/');

  try {
    const response = await request('/api/chat', {
      method: 'POST',
      timeout: DEFAULT_TIMEOUT,
      body: {
        model: chosenModel,
        stream: false,
        format: 'json',
        options: {
          temperature: 0.1,
          num_ctx: 8192,
        },
        messages: [
          {
            role: 'system',
            content:
              'You are a precise code reviewer. You only output strict JSON and you never invent problems. You preserve unrelated code exactly.',
          },
          {
            role: 'user',
            content: buildPrompt({
              relativeFile,
              language: file.split('.').pop(),
              content: source,
              diagnostics,
            }),
          },
        ],
      },
    });

    const parsed = parseJsonResponse(response.message?.content ?? '');
    const issues = normaliseIssues(parsed);
    const originalHash = hashContent(source);

    const results = issues.map((issue) => {
      const correctedContent =
        issue.correctedCode && issue.correctedCode !== source ? issue.correctedCode : null;
      const diagnostic = createDiagnostic({
        project,
        file,
        source: 'ai',
        errorType: 'AI review',
        severity: issue.severity,
        ruleId: 'ai-review',
        description: issue.description,
        line: issue.line,
        column: 1,
        originalContent: source,
        correctedContent,
        explanation: issue.explanation,
        confidence: issue.confidence,
        verification:
          issue.verification ||
          'Apply the change, then run your tests or build and confirm the behaviour is fixed.',
        aiMeta: {
          model: chosenModel,
          endpoint: OLLAMA_BASE,
          durationMs: Date.now() - startedAt,
        },
      });
      diagnostic.originalHash = originalHash;
      if (!diagnostic.fixAvailable) diagnostic.originalContent = null;
      return diagnostic;
    });

    return {
      ok: true,
      diagnostics: results,
      model: chosenModel,
      durationMs: Date.now() - startedAt,
      endpoint: OLLAMA_BASE,
    };
  } catch (error) {
    return {
      ok: false,
      diagnostics: [],
      model: chosenModel,
      error:
        error instanceof Error && error.name === 'TimeoutError'
          ? 'The model took too long to respond. Try a smaller model or a shorter file.'
          : error instanceof Error
            ? error.message
            : String(error),
      endpoint: OLLAMA_BASE,
    };
  }
}
