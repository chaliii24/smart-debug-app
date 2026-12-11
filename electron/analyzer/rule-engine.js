/**
 * A dependency-free rule engine for JavaScript, TypeScript, React, HTML and CSS.
 *
 * It intentionally focuses on high-signal heuristics that ESLint does not cover by
 * default, and can also run as a complete fallback when ESLint fails to load. Every
 * rule reports an exact line/column, an explanation and — where it is safe — a
 * mechanical fix expressed as a text range.
 */

const JS_LIKE = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx']);

function extensionOf(filePath) {
  const match = /\.[^./\\]+$/.exec(String(filePath));
  return match ? match[0].toLowerCase() : '';
}

/**
 * Replace the contents of strings and comments with spaces while preserving length
 * and newlines. This lets us run naive patterns without matching inside literals.
 */
export function maskJs(source) {
  const chars = source.split('');
  const length = source.length;
  let index = 0;
  let state = 'code';

  const blank = (position) => {
    if (position < length && chars[position] !== '\n') chars[position] = ' ';
  };

  while (index < length) {
    const char = source[index];
    const next = source[index + 1];

    if (state === 'code') {
      if (char === '/' && next === '/') {
        blank(index);
        blank(index + 1);
        index += 2;
        state = 'line-comment';
      } else if (char === '/' && next === '*') {
        blank(index);
        blank(index + 1);
        index += 2;
        state = 'block-comment';
      } else if (char === "'") {
        blank(index);
        index += 1;
        state = 'single';
      } else if (char === '"') {
        blank(index);
        index += 1;
        state = 'double';
      } else if (char === '`') {
        blank(index);
        index += 1;
        state = 'template';
      } else {
        index += 1;
      }
      continue;
    }

    if (state === 'line-comment') {
      if (char === '\n') {
        state = 'code';
      } else {
        blank(index);
      }
      index += 1;
      continue;
    }

    if (state === 'block-comment') {
      if (char === '*' && next === '/') {
        blank(index);
        blank(index + 1);
        index += 2;
        state = 'code';
      } else {
        blank(index);
        index += 1;
      }
      continue;
    }

    const quote = state === 'single' ? "'" : state === 'double' ? '"' : '`';

    if (char === '\\') {
      blank(index);
      blank(index + 1);
      index += 2;
      continue;
    }

    if (char === quote) {
      blank(index);
      index += 1;
      state = 'code';
      continue;
    }

    blank(index);
    index += 1;
  }

  return chars.join('');
}

export function positionAt(content, offset) {
  const safe = Math.min(Math.max(0, offset), content.length);
  const before = content.slice(0, safe);
  const line = before.split('\n').length;
  const lastBreak = before.lastIndexOf('\n');
  const column = safe - lastBreak;
  return { line, column };
}

function collectPatternMatches({ content, pattern, source = content }) {
  const matches = [];
  const regex = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
  let match;
  while ((match = regex.exec(source)) !== null) {
    matches.push({ match, offset: match.index });
    if (match[0].length === 0) regex.lastIndex += 1;
  }
  return matches;
}

function tagAttribute(tag, name) {
  const regex = new RegExp(`\\b${name}\\s*=\\s*("[^"]*"|'[^']*'|\\{[^}]*\\})`, 'i');
  const match = regex.exec(tag);
  return match ? match[1] : null;
}

function jsxImageWithoutAlt({ content }) {
  const results = [];
  for (const { match, offset } of collectPatternMatches({ content, pattern: /<img\b[^>]*>/gi })) {
    const tag = match[0];
    if (/\balt\s*=/.test(tag)) continue;
    const position = positionAt(content, offset);
    results.push({
      ruleId: 'jsx-img-alt',
      errorType: 'Accessibility',
      severity: 'warning',
      description: 'Image is missing an alt attribute.',
      explanation:
        'Screen readers rely on alt text. Use alt="" for purely decorative images or describe the image content.',
      line: position.line,
      column: position.column,
      confidence: 0.85,
      fix: null,
    });
  }
  return results;
}

function anchorWithoutNoopener({ content }) {
  const results = [];
  for (const { match, offset } of collectPatternMatches({ content, pattern: /<a\b[^>]*>/gi })) {
    const tag = match[0];
    const target = tagAttribute(tag, 'target');
    if (!target || !/["']_blank["']/.test(target)) continue;
    const rel = tagAttribute(tag, 'rel');
    if (rel && /noopener|noreferrer/i.test(rel)) continue;

    const position = positionAt(content, offset);
    const closing = tag.endsWith('/>') ? '/>' : '>';
    const insertAt = offset + tag.length - closing.length;
    const value = rel ? rel.replace(/["']/g, '') : '';
    const nextRel = value ? `${value} noopener noreferrer` : 'noopener noreferrer';
    const replacement = rel
      ? tag.replace(/\brel\s*=\s*("[^"]*"|'[^']*')/i, `rel="${nextRel}"`)
      : `${tag.slice(0, tag.length - closing.length).trimEnd()} rel="${nextRel}"${closing}`;

    results.push({
      ruleId: 'target-blank-noopener',
      errorType: 'Security',
      severity: 'warning',
      description: 'target="_blank" without rel="noopener noreferrer".',
      explanation:
        'The opened page can access window.opener and redirect the original tab (reverse tabnabbing). Add rel="noopener noreferrer".',
      line: position.line,
      column: position.column,
      confidence: 0.9,
      fix: {
        range: [offset, offset + tag.length],
        text: replacement,
      },
      insertAt,
    });
  }
  return results;
}

function patternRule(config) {
  return (context) => {
    const source = config.mask === false ? context.content : context.masked;
    const results = [];
    for (const { match, offset } of collectPatternMatches({ content: context.content, pattern: config.pattern, source })) {
      const position = positionAt(context.content, offset);
      const matched = match[0];
      let fix = null;
      if (typeof config.fix === 'function') {
        fix = config.fix({ match, offset, matched, content: context.content });
      } else if (config.fix && typeof config.fix === 'object' && 'text' in config.fix) {
        fix = { range: [offset, offset + matched.length], text: config.fix.text };
      } else if (config.fix) {
        fix = {
          range: [offset, offset + matched.length],
          text: typeof config.fix === 'string' ? config.fix : matched,
        };
      }

      results.push({
        ruleId: config.id,
        errorType: config.errorType ?? 'Code quality',
        severity: config.severity ?? 'warning',
        description: typeof config.description === 'function' ? config.description(match) : config.description,
        explanation: config.explanation,
        line: position.line,
        column: position.column,
        confidence: config.confidence ?? 0.8,
        fix,
      });
    }
    return results;
  };
}

const JSX_RULES = [jsxImageWithoutAlt, patternRule({
  id: 'dangerous-html',
  errorType: 'Security',
  severity: 'warning',
  pattern: /\bdangerouslySetInnerHTML\b/g,
  mask: false,
  description: 'dangerouslySetInnerHTML can introduce cross-site scripting.',
  explanation:
    'Only use dangerouslySetInnerHTML with HTML that has been sanitised (for example with DOMPurify). Prefer rendering text or structured React nodes.',
  confidence: 0.7,
})];

const FALLBACK_JS_RULES = [
  anchorWithoutNoopener,
  patternRule({
    id: 'loose-equality',
    errorType: 'Bug risk',
    severity: 'warning',
    pattern: /(?<![=!<>])(?:==|!=)(?!=)/g,
    description: 'Loose equality comparison.',
    explanation:
      '== and != apply type coercion, so values such as 0, "", null and false can compare equal unexpectedly. Use === or !==.',
    confidence: 0.9,
    fix: ({ matched }) => ({ text: matched === '==' ? '===' : '!==' }),
  }),
  patternRule({
    id: 'var-declaration',
    errorType: 'Maintainability',
    severity: 'info',
    pattern: /\bvar\s+/g,
    description: 'var has function scope and can be redeclared.',
    explanation: 'Prefer let for reassigned variables and const otherwise; both are block scoped.',
    confidence: 0.85,
    fix: { text: 'let ' },
  }),
  patternRule({
    id: 'debugger-statement',
    errorType: 'Debug leftover',
    severity: 'error',
    pattern: /\bdebugger\s*;?/g,
    description: 'debugger statement left in source.',
    explanation: 'Execution pauses whenever developer tools are open. Remove the statement before shipping.',
    confidence: 0.98,
    fix: { text: '' },
  }),
  patternRule({
    id: 'console-log',
    errorType: 'Debug leftover',
    severity: 'info',
    pattern: /\bconsole\.(?:log|debug|info)\s*\(/g,
    description: 'Leftover console output.',
    explanation:
      'Console calls are fine while debugging but should be removed or routed through a structured logger before release.',
    confidence: 0.75,
  }),
  patternRule({
    id: 'async-foreach',
    errorType: 'Bug risk',
    severity: 'warning',
    pattern: /\.forEach\s*\(\s*async\b/g,
    description: 'Async callback passed to forEach is not awaited.',
    explanation:
      'forEach ignores the promises returned by an async callback. Use for...of with await, or await Promise.all(items.map(async ...)).',
    confidence: 0.95,
  }),
  patternRule({
    id: 'hardcoded-secret',
    errorType: 'Security',
    severity: 'warning',
    pattern: /(?:api[_-]?key|secret|token|password|passwd|pwd)\s*[:=]\s*["'][^"']{8,}["']/gi,
    mask: false,
    description: 'Possible hardcoded credential.',
    explanation:
      'Secrets committed to source control are difficult to rotate. Move the value to an environment variable or local secret store.',
    confidence: 0.6,
  }),
  patternRule({
    id: 'empty-catch',
    errorType: 'Bug risk',
    severity: 'warning',
    pattern: /\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/g,
    description: 'Empty catch block swallows the error.',
    explanation: 'Handle the failure, log it, or rethrow so the bug is visible instead of silently ignored.',
    confidence: 0.9,
  }),
];

/**
 * Run the built-in rules.
 * @param {{content: string, file: string, fallback?: boolean}} input
 */
export function runRuleEngine({ content, file, fallback = false }) {
  const extension = extensionOf(file);
  const masked = JS_LIKE.has(extension) ? maskJs(content) : content;
  const results = [];

  if (JS_LIKE.has(extension)) {
    const reactFile = extension === '.jsx' || extension === '.tsx';
    const rules = reactFile ? JSX_RULES : [];
    for (const rule of rules) {
      results.push(...rule({ content, masked }));
    }

    if (fallback) {
      for (const rule of FALLBACK_JS_RULES) {
        results.push(...rule({ content, masked }));
      }
    }
  }

  return results;
}

export const RULE_IDS = [
  ...JSX_RULES.filter((rule) => rule.ruleId).map((rule) => rule.ruleId),
  ...FALLBACK_JS_RULES.filter((rule) => rule.ruleId).map((rule) => rule.ruleId),
];
