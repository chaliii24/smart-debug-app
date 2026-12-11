/**
 * HTML analysis built on parse5. Parse errors are surfaced with exact locations, and a
 * handful of accessibility/security checks are layered on top.
 */
import { parse } from 'parse5';

function walk(node, visit) {
  const stack = [node];
  while (stack.length > 0) {
    const current = stack.pop();
    visit(current);
    if (Array.isArray(current.childNodes)) {
      for (let index = current.childNodes.length - 1; index >= 0; index -= 1) {
        stack.push(current.childNodes[index]);
      }
    }
  }
}

function attr(node, name) {
  return node.attrs?.find((entry) => entry.name.toLowerCase() === name) ?? null;
}

function locationOf(node) {
  const location = node.sourceCodeLocation;
  return {
    line: location?.startLine ?? 1,
    column: location?.startCol ?? 1,
    endLine: location?.endLine ?? null,
    endColumn: location?.endCol ?? null,
    startOffset: location?.startOffset ?? null,
    endOffset: location?.endOffset ?? null,
  };
}

function findTagEnd(content, startOffset) {
  const index = content.indexOf('>', startOffset);
  return index === -1 ? -1 : index;
}

export function analyzeHtml({ content, file }) {
  const diagnostics = [];
  const parseErrors = [];

  let document;
  try {
    document = parse(content, {
      sourceCodeLocationInfo: true,
      onParseError: (error) => {
        parseErrors.push(error);
      },
    });
  } catch (error) {
    return [
      {
        ruleId: 'html-parse-error',
        errorType: 'HTML syntax',
        severity: 'error',
        description: error instanceof Error ? error.message : String(error),
        explanation: 'The HTML parser rejected this document, so the page may render incorrectly.',
        line: 1,
        column: 1,
        confidence: 0.95,
        fix: null,
      },
    ];
  }

  for (const error of parseErrors) {
    const code = error.code ?? 'parse-error';
    diagnostics.push({
      ruleId: `html-${code}`,
      errorType: 'HTML syntax',
      severity: code === 'missing-doctype' ? 'warning' : 'error',
      description: humanizeParseError(code),
      explanation:
        'HTML parsers recover from many mistakes, but the resulting tree can differ from what you intended. Fix the markup to keep behaviour predictable.',
      line: error.startLine ?? 1,
      column: error.startCol ?? 1,
      endLine: error.endLine ?? null,
      endColumn: error.endCol ?? null,
      confidence: 0.95,
      fix:
        code === 'missing-doctype'
          ? { range: [0, 0], text: '<!doctype html>\n' }
          : null,
    });
  }

  const seenIds = new Map();

  walk(document, (node) => {
    if (!node.tagName) return;
    const tag = node.tagName.toLowerCase();
    const location = locationOf(node);

    if (tag === 'img') {
      if (!attr(node, 'alt')) {
        diagnostics.push({
          ruleId: 'html-img-alt',
          errorType: 'Accessibility',
          severity: 'warning',
          description: 'Image is missing an alt attribute.',
          explanation:
            'Alt text is read by screen readers and shown when the image fails to load. Use alt="" for decorative images.',
          ...location,
          confidence: 0.9,
          fix: null,
        });
      }
    }

    if (tag === 'a') {
      const target = attr(node, 'target');
      const rel = attr(node, 'rel');
      if (target?.value?.toLowerCase() === '_blank') {
        const relValue = rel?.value ?? '';
        if (!/noopener|noreferrer/i.test(relValue)) {
          const tagEnd = findTagEnd(content, location.startOffset ?? 0);
          const insertAt = tagEnd === -1 ? null : tagEnd;
          const nextRel = relValue ? `${relValue} noopener noreferrer` : 'noopener noreferrer';
          diagnostics.push({
            ruleId: 'target-blank-noopener',
            errorType: 'Security',
            severity: 'warning',
            description: 'target="_blank" without rel="noopener noreferrer".',
            explanation:
              'The new page can control window.opener and navigate the original tab. Add rel="noopener noreferrer".',
            ...location,
            confidence: 0.9,
            fix:
              insertAt === null
                ? null
                : rel
                  ? null
                  : { range: [insertAt, insertAt], text: ` rel="${nextRel}"` },
          });
        }
      }

      const href = attr(node, 'href');
      if (href?.value?.trim().toLowerCase().startsWith('javascript:')) {
        diagnostics.push({
          ruleId: 'javascript-url',
          errorType: 'Security',
          severity: 'error',
          description: 'javascript: URL in href.',
          explanation:
            'javascript: URLs execute code on click and are blocked by many content security policies. Use a normal URL and an event handler.',
          ...location,
          confidence: 0.98,
          fix: null,
        });
      }
    }

    if (tag === 'script') {
      const src = attr(node, 'src');
      if (src?.value && /^https?:\/\//i.test(src.value)) {
        diagnostics.push({
          ruleId: 'remote-script',
          errorType: 'Security',
          severity: 'warning',
          description: 'Remote script is loaded over the network.',
          explanation:
            'SmartDebug is an offline tool; remote scripts also widen the supply-chain attack surface. Prefer a local copy with integrity checks.',
          ...location,
          confidence: 0.7,
          fix: null,
        });
      }
    }

    const id = attr(node, 'id');
    if (id?.value) {
      if (seenIds.has(id.value)) {
        diagnostics.push({
          ruleId: 'duplicate-id',
          errorType: 'HTML syntax',
          severity: 'warning',
          description: `Duplicate id "${id.value}".`,
          explanation:
            'IDs must be unique. Duplicates break label associations, anchor links and querySelector calls.',
          ...location,
          confidence: 0.95,
          fix: null,
        });
      } else {
        seenIds.set(id.value, location);
      }
    }

    for (const attribute of node.attrs ?? []) {
      if (/^on(click|change|submit|load|error|input|keydown|keyup)$/i.test(attribute.name)) {
        diagnostics.push({
          ruleId: 'inline-event-handler',
          errorType: 'Maintainability',
          severity: 'info',
          description: `Inline ${attribute.name} handler.`,
          explanation:
            'Inline handlers cannot be tested in isolation and require unsafe-inline in a Content Security Policy. Attach listeners from JavaScript instead.',
          ...location,
          confidence: 0.6,
          fix: null,
        });
      }
    }
  });

  return diagnostics;
}

function humanizeParseError(code) {
  const map = {
    'missing-doctype': 'Document is missing a <!doctype html> declaration.',
    'duplicate-attribute': 'An attribute is repeated on the same element.',
    'end-tag-with-attributes': 'An end tag contains attributes.',
    'end-tag-with-trailing-solidus': 'An end tag has a stray "/".',
    'unexpected-solidus-in-tag': 'Unexpected "/" inside a start tag.',
    'eof-in-element-that-can-contain-only-text': 'File ends inside a text-only element.',
    'abrupt-closing-of-empty-comment': 'Comment is closed abruptly.',
    'unexpected-character-in-attribute-name': 'Unexpected character in an attribute name.',
    'unexpected-null-character': 'Null character in the document.',
  };
  return map[code] ?? `HTML parse error: ${code.replace(/-/g, ' ')}.`;
}
