import { diffLines } from 'diff';

function toRows(before, after) {
  const parts = diffLines(String(before ?? ''), String(after ?? ''));
  const rows = [];
  let oldLine = 1;
  let newLine = 1;
  let added = 0;
  let removed = 0;

  for (const part of parts) {
    const lines = part.value.split('\n');
    if (lines[lines.length - 1] === '') lines.pop();

    for (const text of lines) {
      if (part.added) {
        rows.push({ type: 'added', oldLine: null, newLine, text });
        newLine += 1;
        added += 1;
      } else if (part.removed) {
        rows.push({ type: 'removed', oldLine, newLine: null, text });
        oldLine += 1;
        removed += 1;
      } else {
        rows.push({ type: 'context', oldLine, newLine, text });
        oldLine += 1;
        newLine += 1;
      }
    }
  }

  return { rows, added, removed };
}

function collapse(rows, context) {
  const output = [];
  let index = 0;

  while (index < rows.length) {
    const row = rows[index];
    if (row.type !== 'context') {
      output.push(row);
      index += 1;
      continue;
    }

    let end = index;
    while (end < rows.length && rows[end].type === 'context') end += 1;
    const run = rows.slice(index, end);

    if (run.length > context * 2 + 1 && index > 0 && end < rows.length) {
      output.push(...run.slice(0, context));
      output.push({ type: 'gap', count: run.length - context * 2 });
      output.push(...run.slice(run.length - context));
    } else {
      output.push(...run);
    }
    index = end;
  }

  return output;
}

export function buildDiff(before, after, context = 3) {
  if (typeof before !== 'string' || typeof after !== 'string') {
    return { rows: [], added: 0, removed: 0 };
  }
  const { rows, added, removed } = toRows(before, after);
  return { rows: collapse(rows, context), added, removed };
}
