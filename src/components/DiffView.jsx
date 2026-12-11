import { useMemo } from 'react';
import { buildDiff } from '../lib/diff.js';

const MAX_ROWS = 500;

export function DiffView({ before, after }) {
  const diff = useMemo(() => buildDiff(before, after), [before, after]);

  if (diff.rows.length === 0) {
    return <p className="muted small">No textual difference to display.</p>;
  }

  const rows = diff.rows.slice(0, MAX_ROWS);

  return (
    <div className="diff-wrap">
      <div className="diff-stats">
        <span className="diff-added">+{diff.added}</span>
        <span className="diff-removed">−{diff.removed}</span>
        <span className="muted small">line changes</span>
      </div>
      <div className="diff-table" role="table" aria-label="Before and after diff">
        {rows.map((row, index) => {
          if (row.type === 'gap') {
            return (
              <div key={`gap-${index}`} className="diff-row diff-gap">
                <span className="diff-gutter" />
                <span className="diff-gutter" />
                <span className="diff-code">⋯ {row.count} unchanged line{row.count === 1 ? '' : 's'}</span>
              </div>
            );
          }
          return (
            <div key={index} className={`diff-row diff-${row.type}`}>
              <span className="diff-gutter">{row.oldLine ?? ''}</span>
              <span className="diff-gutter">{row.newLine ?? ''}</span>
              <span className="diff-sign">{row.type === 'added' ? '+' : row.type === 'removed' ? '−' : ' '}</span>
              <span className="diff-code">{row.text || ' '}</span>
            </div>
          );
        })}
      </div>
      {diff.rows.length > MAX_ROWS ? (
        <p className="muted small">Diff truncated at {MAX_ROWS} rows. Copy the corrected code to inspect the full file.</p>
      ) : null}
    </div>
  );
}
