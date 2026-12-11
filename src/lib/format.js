const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

export function formatTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

export function timeAgo(value) {
  if (!value) return 'never';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'never';
  const seconds = Math.max(0, Math.round((Date.now() - date.getTime()) / 1000));
  if (seconds < 10) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return formatDate(value);
}

export function duration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

export function basename(file) {
  if (!file) return '';
  const parts = String(file).split(/[\\/]/);
  return parts[parts.length - 1];
}

export function directory(file) {
  if (!file) return '';
  const parts = String(file).split(/[\\/]/);
  parts.pop();
  return parts.join('/');
}

export function severityLabel(severity) {
  if (severity === 'error') return 'Error';
  if (severity === 'warning') return 'Warning';
  return 'Suggestion';
}

export function statusLabel(status) {
  const map = {
    proposed: 'Proposed',
    applied: 'Applied',
    rejected: 'Rejected',
    reverted: 'Reverted',
  };
  return map[status] ?? status;
}

export function confidenceLabel(confidence) {
  if (confidence >= 0.85) return 'High';
  if (confidence >= 0.6) return 'Medium';
  return 'Low';
}

export function healthScore(summary) {
  if (!summary) return 100;
  const errors = summary.error ?? 0;
  const warnings = summary.warning ?? 0;
  const info = summary.info ?? 0;
  return Math.max(0, Math.min(100, Math.round(100 - errors * 9 - warnings * 3 - info * 0.5)));
}

export function healthTone(score) {
  if (score >= 85) return 'good';
  if (score >= 60) return 'fair';
  return 'poor';
}

export function plural(count, singular, pluralWord = `${singular}s`) {
  return `${count} ${count === 1 ? singular : pluralWord}`;
}

export function relativePath(project, file) {
  if (!project?.path || !file) return file ?? '';
  const root = project.path.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
  const value = String(file).replace(/\\/g, '/');
  if (value.toLowerCase().startsWith(`${root}/`)) return value.slice(root.length + 1);
  return value;
}
