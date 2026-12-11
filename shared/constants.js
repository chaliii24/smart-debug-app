/**
 * Shared constants and helpers used by the Electron main process and React UI.
 */

export const SUPPORTED_EXTENSIONS = [
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.html',
  '.htm',
  '.css',
];

export const LANGUAGE_BY_EXTENSION = {
  '.js': 'JavaScript',
  '.jsx': 'React (JSX)',
  '.mjs': 'JavaScript',
  '.cjs': 'JavaScript',
  '.ts': 'TypeScript',
  '.tsx': 'React (TSX)',
  '.html': 'HTML',
  '.htm': 'HTML',
  '.css': 'CSS',
};

export const LANGUAGE_GROUPS = [
  { id: 'javascript', label: 'JavaScript', extensions: ['.js', '.mjs', '.cjs'] },
  { id: 'react', label: 'React (JSX/TSX)', extensions: ['.jsx', '.tsx'] },
  { id: 'typescript', label: 'TypeScript', extensions: ['.ts'] },
  { id: 'html', label: 'HTML', extensions: ['.html', '.htm'] },
  { id: 'css', label: 'CSS', extensions: ['.css'] },
];

export const IGNORED_DIRECTORIES = new Set([
  'node_modules',
  '.git',
  '.svn',
  '.hg',
  'dist',
  'build',
  'release',
  'out',
  'coverage',
  '.next',
  '.nuxt',
  '.output',
  '.cache',
  '.vite',
  '.turbo',
  '.parcel-cache',
  'vendor',
  '__pycache__',
  '.venv',
  'venv',
]);

export const MAX_FILE_BYTES = 1024 * 1024;
export const MAX_PROJECT_FILES = 1500;

export const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 };

export function extensionOf(filePath) {
  const match = /\.[^.\\/]+$/.exec(String(filePath));
  return match ? match[0].toLowerCase() : '';
}

export function languageForFile(filePath) {
  return LANGUAGE_BY_EXTENSION[extensionOf(filePath)] ?? 'Unknown';
}

export function isSupportedFile(filePath) {
  return SUPPORTED_EXTENSIONS.includes(extensionOf(filePath));
}

export function severityRank(severity) {
  return SEVERITY_ORDER[severity] ?? 3;
}

export function normalizePath(value) {
  return String(value).replace(/\\/g, '/');
}

export function fileLabel(projectRoot, filePath) {
  const root = normalizePath(projectRoot).replace(/\/$/, '');
  const file = normalizePath(filePath);
  if (file.toLowerCase().startsWith(`${root.toLowerCase()}/`)) {
    return file.slice(root.length + 1);
  }
  return file;
}

export function confidenceLabel(confidence) {
  if (confidence >= 0.8) return 'High';
  if (confidence >= 0.55) return 'Medium';
  return 'Low';
}
