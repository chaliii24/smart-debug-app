import { Icon } from './Icons.jsx';
import { severityLabel, statusLabel } from '../lib/format.js';

const SEVERITY_ICON = {
  error: 'alertCircle',
  warning: 'alertTriangle',
  info: 'info',
};

export function SeverityBadge({ severity, count = null, compact = false }) {
  return (
    <span className={`badge badge-${severity} ${compact ? 'badge-compact' : ''}`}>
      <Icon name={SEVERITY_ICON[severity] ?? 'info'} size={compact ? 11 : 12} strokeWidth={2} />
      {count === null ? severityLabel(severity) : count}
    </span>
  );
}

export function StatusBadge({ status }) {
  if (!status) return null;
  return <span className={`status status-${status}`}>{statusLabel(status)}</span>;
}

export function Tag({ children, tone = 'neutral', title }) {
  return (
    <span className={`tag tag-${tone}`} title={title}>
      {children}
    </span>
  );
}

export function SourceTag({ source }) {
  const tone = source === 'runtime' ? 'violet' : source === 'ai' ? 'teal' : 'neutral';
  const label = source === 'runtime' ? 'Runtime' : source === 'ai' ? 'AI' : 'Static';
  return <Tag tone={tone}>{label}</Tag>;
}
