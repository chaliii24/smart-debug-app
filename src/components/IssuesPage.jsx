import { useMemo } from 'react';
import { Icon } from './Icons.jsx';
import { SeverityBadge, SourceTag, StatusBadge, Tag } from './Badge.jsx';
import { IssueDetail } from './IssueDetail.jsx';
import { confidenceLabel, plural } from '../lib/format.js';

const SEVERITIES = [
  { value: 'all', label: 'All severities' },
  { value: 'error', label: 'Errors' },
  { value: 'warning', label: 'Warnings' },
  { value: 'info', label: 'Suggestions' },
];

const SOURCES = [
  { value: 'all', label: 'All sources' },
  { value: 'static', label: 'Static analysis' },
  { value: 'runtime', label: 'Runtime' },
  { value: 'ai', label: 'AI review' },
];

const SORTS = [
  { value: 'severity', label: 'Severity' },
  { value: 'file', label: 'File name' },
  { value: 'line', label: 'Line number' },
  { value: 'confidence', label: 'Confidence' },
];

function sortValue(a, b, sort) {
  if (sort === 'file') return a.relativeFile.localeCompare(b.relativeFile) || a.line - b.line;
  if (sort === 'line') return a.line - b.line || a.relativeFile.localeCompare(b.relativeFile);
  if (sort === 'confidence') return b.confidence - a.confidence;
  const rank = { error: 0, warning: 1, info: 2 };
  return rank[a.severity] - rank[b.severity] || a.relativeFile.localeCompare(b.relativeFile) || a.line - b.line;
}

export function IssuesPage({
  project,
  analysis,
  filters,
  onFiltersChange,
  selected,
  selectedId,
  onSelect,
  onApply,
  onReject,
  onRevert,
  onVerify,
  actionBusy,
  verification,
}) {
  const diagnostics = analysis?.diagnostics ?? [];

  const languages = useMemo(
    () => [...new Set(diagnostics.map((diagnostic) => diagnostic.language))].sort(),
    [diagnostics]
  );

  const filtered = useMemo(() => {
    const query = filters.query.trim().toLowerCase();
    return diagnostics
      .filter((diagnostic) => {
        if (filters.severity !== 'all' && diagnostic.severity !== filters.severity) return false;
        if (filters.source !== 'all' && diagnostic.source !== filters.source) return false;
        if (
          filters.origin &&
          filters.origin !== 'all' &&
          (diagnostic.origin ?? 'baseline') !== filters.origin
        ) {
          return false;
        }
        if (filters.language !== 'all' && diagnostic.language !== filters.language) return false;
        if (filters.file && diagnostic.relativeFile !== filters.file) return false;
        if (filters.fixable && !diagnostic.fixAvailable) return false;
        if (filters.status !== 'all' && diagnostic.status !== filters.status) return false;
        if (!query) return true;
        return (
          diagnostic.description.toLowerCase().includes(query) ||
          diagnostic.relativeFile.toLowerCase().includes(query) ||
          (diagnostic.ruleId ?? '').toLowerCase().includes(query) ||
          diagnostic.errorType.toLowerCase().includes(query)
        );
      })
      .sort((a, b) => sortValue(a, b, filters.sort));
  }, [diagnostics, filters]);

  const visible = filtered.slice(0, 250);
  const activeFilters =
    (filters.severity !== 'all' ? 1 : 0) +
    (filters.source !== 'all' ? 1 : 0) +
    (filters.origin && filters.origin !== 'all' ? 1 : 0) +
    (filters.language !== 'all' ? 1 : 0) +
    (filters.file ? 1 : 0) +
    (filters.fixable ? 1 : 0) +
    (filters.status !== 'all' ? 1 : 0);

  return (
    <div className="page issues-page">
      <div className="filter-bar">
        <div className="search-field">
          <Icon name="search" size={15} />
          <input
            className="search-input"
            value={filters.query}
            onChange={(event) => onFiltersChange({ ...filters, query: event.target.value })}
            placeholder="Search findings, rules or files…"
            spellCheck={false}
          />
          {filters.query ? (
            <button type="button" className="icon-button tiny" onClick={() => onFiltersChange({ ...filters, query: '' })} aria-label="Clear search">
              <Icon name="x" size={12} />
            </button>
          ) : null}
        </div>

        <select className="select" value={filters.severity} onChange={(event) => onFiltersChange({ ...filters, severity: event.target.value })}>
          {SEVERITIES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>

        <select className="select" value={filters.source} onChange={(event) => onFiltersChange({ ...filters, source: event.target.value })}>
          {SOURCES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>

        <select className="select" value={filters.origin ?? 'all'} onChange={(event) => onFiltersChange({ ...filters, origin: event.target.value })}>
          <option value="all">All origins</option>
          <option value="introduced">Introduced</option>
          <option value="baseline">Pre-existing</option>
        </select>

        <select className="select" value={filters.language} onChange={(event) => onFiltersChange({ ...filters, language: event.target.value })}>
          <option value="all">All languages</option>
          {languages.map((language) => <option key={language} value={language}>{language}</option>)}
        </select>

        <select className="select" value={filters.sort} onChange={(event) => onFiltersChange({ ...filters, sort: event.target.value })}>
          {SORTS.map((option) => <option key={option.value} value={option.value}>Sort: {option.label}</option>)}
        </select>

        <button
          type="button"
          className={`chip-toggle ${filters.fixable ? 'on' : ''}`}
          onClick={() => onFiltersChange({ ...filters, fixable: !filters.fixable })}
          title="Only show findings with an automatic fix"
        >
          <Icon name="wand" size={13} />
          Fixable
        </button>
      </div>

      {filters.file ? (
        <div className="active-filter-row">
          <span className="muted small">File:</span>
          <Tag tone="teal">
            <span className="mono">{filters.file}</span>
            <button type="button" className="tag-close" onClick={() => onFiltersChange({ ...filters, file: null })} aria-label="Clear file filter">
              <Icon name="x" size={10} />
            </button>
          </Tag>
          <button
            type="button"
            className="link-button"
            onClick={() => onFiltersChange({ ...filters, query: '', severity: 'all', source: 'all', origin: 'all', language: 'all', file: null, fixable: false, status: 'all' })}
          >
            Clear all filters
          </button>
        </div>
      ) : null}

      <div className="issues-layout">
        <section className="issue-list-panel">
          <div className="issue-list-header">
            <span>{plural(filtered.length, 'finding')}</span>
            <div className="issue-list-controls">
              <select className="select small-select" value={filters.status} onChange={(event) => onFiltersChange({ ...filters, status: event.target.value })}>
                <option value="all">Any status</option>
                <option value="proposed">Proposed</option>
                <option value="applied">Applied</option>
                <option value="rejected">Rejected</option>
                <option value="reverted">Reverted</option>
              </select>
              {activeFilters > 0 ? <span className="filter-count">{activeFilters} filter{activeFilters === 1 ? '' : 's'}</span> : null}
            </div>
          </div>

          {analysis == null ? (
            <div className="list-empty">
              <Icon name="search" size={22} />
              <p>Run a scan to populate findings.</p>
            </div>
          ) : visible.length === 0 ? (
            <div className="list-empty">
              <Icon name="check" size={22} />
              <p>{diagnostics.length === 0 ? 'No findings. This workspace looks clean.' : 'No findings match these filters.'}</p>
            </div>
          ) : (
            <div className="issue-list">
              {visible.map((diagnostic) => (
                <button
                  key={diagnostic.id}
                  type="button"
                  className={`issue-row issue-${diagnostic.severity} ${selectedId === diagnostic.id ? 'selected' : ''}`}
                  onClick={() => onSelect(diagnostic.id)}
                >
                  <span className={`issue-stripe stripe-${diagnostic.severity}`} />
                  <span className="issue-main">
                    <span className="issue-top">
                      <SeverityBadge severity={diagnostic.severity} compact />
                      <span className="issue-desc">{diagnostic.description}</span>
                    </span>
                    <span className="issue-meta">
                      <span className="mono issue-file">{diagnostic.relativeFile}:{diagnostic.line}</span>
                      <SourceTag source={diagnostic.source} />
                      {diagnostic.origin === 'introduced' ? <Tag tone="violet">Introduced</Tag> : null}
                      {diagnostic.origin === 'baseline' ? <Tag tone="neutral">Original</Tag> : null}
                      {diagnostic.ruleId ? <span className="rule-id mono">{diagnostic.ruleId}</span> : null}
                      {diagnostic.status !== 'proposed' ? <StatusBadge status={diagnostic.status} /> : null}
                    </span>
                  </span>
                  <span className="issue-side">
                    {diagnostic.fixAvailable ? (
                      <span className="fix-flag" title="Automatic fix available">
                        <Icon name="wand" size={12} />
                        Fix
                      </span>
                    ) : null}
                    <span className={`confidence confidence-${confidenceLabel(diagnostic.confidence).toLowerCase()}`}>
                      {confidenceLabel(diagnostic.confidence)}
                    </span>
                  </span>
                </button>
              ))}
              {filtered.length > visible.length ? (
                <p className="list-note">Showing the first {visible.length} of {filtered.length}. Narrow the filters to see the rest.</p>
              ) : null}
            </div>
          )}
        </section>

        <section className="issue-detail-panel">
          {selected ? (
            <IssueDetail
              project={project}
              diagnostic={selected}
              onApply={onApply}
              onReject={onReject}
              onRevert={onRevert}
              onVerify={onVerify}
              busy={actionBusy}
              verification={verification}
            />
          ) : (
            <div className="detail-placeholder">
              <div className="detail-placeholder-icon">
                <Icon name="diff" size={26} />
              </div>
              <h3>Select a finding</h3>
              <p>Review the explanation, compare the before/after code, then apply the fix or reject it.</p>
              <div className="placeholder-points">
                <span><Icon name="shield" size={13} /> A backup is created before every write</span>
                <span><Icon name="eye" size={13} /> Nothing changes without your approval</span>
                <span><Icon name="check" size={13} /> Verification is manual and explicit</span>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
