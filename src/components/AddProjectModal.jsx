import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icons.jsx';
import { api } from '../lib/api.js';

function folderName(path) {
  if (!path) return '';
  const parts = String(path).replace(/[\\/]+$/, '').split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

export function AddProjectModal({ open, busy, onClose, onAdded }) {
  const [path, setPath] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const inputRef = useRef(null);
  const [browsing, setBrowsing] = useState(false);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setPath('');
    setName('');
    setError('');
    setTimeout(() => inputRef.current?.focus(), 30);
  }, [open]);

  if (!open) return null;

  const browse = async () => {
    setBrowsing(true);
    setError('');
    try {
      const response = await api.projects.browse();
      if (response?.ok && response.data?.path) {
        setPath(response.data.path);
        setName(folderName(response.data.path));
      } else if (!response?.ok) {
        setError(response?.error?.message ?? 'Could not open the folder picker.');
      }
    } catch (err) {
      setError(err?.message ?? 'Could not open the folder picker.');
    } finally {
      setBrowsing(false);
    }
  };

  const importZip = async () => {
    setImporting(true);
    setError('');
    try {
      const response = await api.projects.importZip();
      if (!response?.ok) {
        setError(response?.error?.message ?? 'Could not import this ZIP file.');
        return;
      }
      if (response.data?.cancelled) return;
      onAdded?.(response.data);
    } catch (err) {
      setError(err?.message ?? 'Could not import this ZIP file.');
    } finally {
      setImporting(false);
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    if (!path.trim()) {
      setError('Choose a project folder first.');
      return;
    }
    setError('');
    const response = await api.projects.add({ path: path.trim(), name: name.trim() });
    if (!response?.ok) {
      setError(response?.error?.message ?? 'Could not add this project.');
      return;
    }
    onAdded?.(response.data);
  };

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose?.()}>
      <form className="modal add-project-modal" onSubmit={submit}>
        <div className="modal-header">
          <div>
            <h2>Monitor a project</h2>
            <p className="modal-subtitle">SmartDebug reads source files locally. Nothing is uploaded.</p>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
            <Icon name="x" size={16} />
          </button>
        </div>

        <label className="field">
          <span className="field-label">Project folder</span>
          <div className="input-row">
            <input
              ref={inputRef}
              className="input"
              value={path}
              onChange={(event) => {
                setPath(event.target.value);
                if (!name.trim()) setName(folderName(event.target.value));
              }}
              placeholder="C:\Users\you\Projects\my-app"
              spellCheck={false}
            />
            <button type="button" className="button secondary" onClick={browse} disabled={browsing || importing}>
              {browsing ? <span className="spinner" /> : <Icon name="folder" size={15} />}
              Browse
            </button>
          </div>
          <span className="field-hint">
            Any folder works — VS Code, Cursor or a plain editor. node_modules and build output are ignored.
          </span>
        </label>

        <div className="zip-import-row">
          <div>
            <strong>Or import a ZIP archive</strong>
            <p className="muted small">
              The archive is unpacked locally, then the original code is analysed before any
              monitoring starts. node_modules, .git and build output are skipped.
            </p>
          </div>
          <button type="button" className="button secondary" onClick={importZip} disabled={importing || busy}>
            {importing ? <span className="spinner" /> : <Icon name="file" size={15} />}
            {importing ? 'Importing…' : 'Import ZIP'}
          </button>
        </div>

        <label className="field">
          <span className="field-label">Display name <span className="optional">optional</span></span>
          <input
            className="input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={folderName(path) || 'My project'}
            spellCheck={false}
          />
        </label>

        {error ? (
          <div className="inline-error">
            <Icon name="alertCircle" size={14} />
            {error}
          </div>
        ) : null}

        <div className="detected-note">
          <Icon name="zap" size={14} />
          Run and verification commands are detected from package.json automatically and can be edited later.
        </div>

        <div className="modal-actions">
          <button type="button" className="button ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="button primary" disabled={busy || importing}>
            {busy ? <span className="spinner" /> : <Icon name="plus" size={15} />}
            Add project
          </button>
        </div>
      </form>
    </div>
  );
}
