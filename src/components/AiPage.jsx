import { useEffect, useMemo, useState } from 'react';
import { Icon } from './Icons.jsx';
import { SeverityBadge, SourceTag } from './Badge.jsx';
import { IssueDetail } from './IssueDetail.jsx';
import { duration } from '../lib/format.js';
import { api } from '../lib/api.js';

export function AiPage({
  project,
  analysis,
  ollama,
  ollamaLoading,
  onRefreshOllama,
  model,
  onModelChange,
  onSaveModel,
  onAnalyze,
  aiBusy,
  aiResult,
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
  const [files, setFiles] = useState([]);
  const [filesLoading, setFilesLoading] = useState(false);
  const [selectedFile, setSelectedFile] = useState('');
  const [customPath, setCustomPath] = useState('');

  useEffect(() => {
    if (!project) {
      setFiles([]);
      return undefined;
    }
    let cancelled = false;
    setFilesLoading(true);
    api.analysis
      .files({ projectId: project.id })
      .then((response) => {
        if (cancelled) return;
        setFiles(response?.ok ? response.data.files : []);
        setFilesLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setFiles([]);
        setFilesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [project?.id, analysis?.scannedAt]);

  useEffect(() => {
    if (files.length === 0) {
      setSelectedFile('');
      return;
    }
    if (!files.some((entry) => entry.file === selectedFile)) {
      setSelectedFile(files[0].file);
    }
  }, [files, selectedFile]);

  const aiDiagnostics = useMemo(
    () => (analysis?.diagnostics ?? []).filter((diagnostic) => diagnostic.source === 'ai'),
    [analysis]
  );

  const target = customPath.trim() || selectedFile;
  const canRun = Boolean(project && target && ollama?.available && !aiBusy);

  return (
    <div className="page ai-page">
      <section className="ai-status-panel">
        <div className="ai-status-main">
          <div className={`ai-orb ${ollama?.available ? 'online' : 'offline'}`}>
            <Icon name="sparkles" size={22} />
          </div>
          <div>
            <h2>
              Local AI review
              <span className={`status-dot ${ollama?.available ? 'online' : 'offline'}`} />
            </h2>
            <p className="muted small">
              {ollama?.available
                ? `Ollama is running at ${ollama.endpoint}. Source code is sent only to this local endpoint.`
                : 'Ollama is not running. SmartDebug works without it; static analysis and rule-based fixes stay available.'}
            </p>
          </div>
        </div>

        <div className="ai-status-side">
          <button type="button" className="button ghost small" onClick={onRefreshOllama} disabled={ollamaLoading}>
            {ollamaLoading ? <span className="spinner" /> : <Icon name="refresh" size={13} />}
            Refresh
          </button>
          <span className={`pill ${ollama?.available ? 'pill-online' : 'pill-offline'}`}>
            {ollama?.available ? 'Connected' : 'Offline'}
          </span>
        </div>
      </section>

      {!ollama?.available ? (
        <section className="panel setup-ai">
          <h3>Set up a local model</h3>
          <p className="muted small">Install Ollama once, then pull a coding model. SmartDebug only talks to 127.0.0.1:11434.</p>
          <div className="command-grid">
            <code>ollama pull qwen2.5-coder</code>
            <code>ollama serve</code>
          </div>
          <p className="muted small">Recommended: a 7B Qwen Coder model for a balance of speed and quality. Larger models produce better fixes but need more RAM.</p>
        </section>
      ) : null}

      <div className="two-column ai-controls">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Choose a file</h2>
              <p className="muted small">Every supported file in the project is listed. You can also paste an absolute path.</p>
            </div>
          </div>

          <label className="field">
            <span className="field-label">Analysed file</span>
            <select
              className="select"
              value={selectedFile}
              onChange={(event) => {
                setSelectedFile(event.target.value);
                setCustomPath('');
              }}
              disabled={files.length === 0 || filesLoading}
            >
              {filesLoading ? <option value="">Loading files…</option> : null}
              {!filesLoading && files.length === 0 ? <option value="">No supported files found</option> : null}
              {files.map((entry) => (
                <option key={entry.file} value={entry.file}>{entry.relativeFile}</option>
              ))}
            </select>
          </label>

          <label className="field">
            <span className="field-label">Or an absolute path <span className="optional">optional</span></span>
            <input
              className="input mono"
              value={customPath}
              onChange={(event) => setCustomPath(event.target.value)}
              placeholder="C:\dev\my-app\src\utils.ts"
              spellCheck={false}
            />
          </label>

          <div className="field">
            <span className="field-label">Model</span>
            <div className="input-row">
              {ollama?.models?.length ? (
                <select className="select" value={model} onChange={(event) => onModelChange(event.target.value)}>
                  {ollama.models.map((entry) => (
                    <option key={entry.name} value={entry.name}>{entry.name}</option>
                  ))}
                </select>
              ) : (
                <input
                  className="input mono"
                  value={model}
                  onChange={(event) => onModelChange(event.target.value)}
                  placeholder="qwen2.5-coder:7b"
                  spellCheck={false}
                />
              )}
              <button type="button" className="button secondary" onClick={onSaveModel} disabled={!model}>
                Save
              </button>
            </div>
            <span className="field-hint">Saved as the default model for this machine.</span>
          </div>

          <button type="button" className="button primary wide" onClick={() => onAnalyze(target)} disabled={!canRun}>
            {aiBusy ? <span className="spinner" /> : <Icon name="sparkles" size={15} />}
            {aiBusy ? 'Reviewing locally…' : 'Run AI review'}
          </button>

          {aiResult ? (
            <div className={`ai-result ${aiResult.ok ? 'ok' : 'error'}`}>
              <Icon name={aiResult.ok ? 'check' : 'alertCircle'} size={14} />
              <div>
                <strong>{aiResult.ok ? `${aiResult.count} suggestion${aiResult.count === 1 ? '' : 's'} returned` : 'AI review unavailable'}</strong>
                <p>{aiResult.message}</p>
              </div>
            </div>
          ) : null}
        </section>

        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Privacy & limits</h2>
              <p className="muted small">What the local model can and cannot see.</p>
            </div>
          </div>
          <ul className="check-list">
            <li><Icon name="shield" size={14} /> Requests go to <span className="mono">127.0.0.1:11434</span> only</li>
            <li><Icon name="cpu" size={14} /> One file per request; no project-wide upload</li>
            <li><Icon name="eye" size={14} /> The model receives static findings as context</li>
            <li><Icon name="check" size={14} /> Every suggestion still needs your approval</li>
            <li><Icon name="alertTriangle" size={14} /> Small models can be wrong — review the diff</li>
          </ul>
          <div className="ai-meta">
            <div><span>Model</span><strong className="mono">{model || ollama?.models?.[0]?.name || 'not selected'}</strong></div>
            <div><span>Ollama</span><strong>{ollama?.version ? `v${ollama.version}` : ollama?.available ? 'running' : 'offline'}</strong></div>
            <div><span>Endpoint</span><strong className="mono">127.0.0.1:11434</strong></div>
          </div>
        </section>
      </div>

      <div className="issues-layout ai-layout">
        <section className="issue-list-panel">
          <div className="issue-list-header">
            <span>AI suggestions · {aiDiagnostics.length}</span>
          </div>
          {aiDiagnostics.length === 0 ? (
            <div className="list-empty">
              <Icon name="sparkles" size={22} />
              <p>No AI suggestions yet. Choose a file and run a review.</p>
            </div>
          ) : (
            <div className="issue-list">
              {aiDiagnostics.map((diagnostic) => (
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
                      <SourceTag source="ai" />
                      {diagnostic.aiModel ? <span className="rule-id mono">{diagnostic.aiModel}</span> : null}
                    </span>
                  </span>
                  <span className="issue-side">
                    {diagnostic.fixAvailable ? <span className="fix-flag"><Icon name="wand" size={12} /> Fix</span> : null}
                  </span>
                </button>
              ))}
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
                <Icon name="sparkles" size={26} />
              </div>
              <h3>AI review</h3>
              <p>Local models are useful for logic errors that static rules cannot see. Every answer is a proposal until you approve it.</p>
              <div className="placeholder-points">
                <span><Icon name="shield" size={13} /> No cloud, no telemetry</span>
                <span><Icon name="eye" size={13} /> Compare the full diff before applying</span>
                <span><Icon name="undo" size={13} /> Revert any applied change from its backup</span>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
