import React, { useState, useEffect } from 'react';

const API_BASE = 'http://localhost:4000';

export default function BackupPanel({ onClose, onBackupComplete }) {
  const [config, setConfig] = useState(null);
  const [cookieInput, setCookieInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    fetch(`${API_BASE}/api/backup/config`)
      .then(r => r.json())
      .then(setConfig)
      .catch(e => setError(e.message));
  }, []);

  const updateConfig = async (updates) => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/api/backup/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setConfig(prev => ({ ...prev, ...updates, cookieSet: data.cookieSet }));
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const saveCookie = () => {
    if (!cookieInput.trim()) return;
    updateConfig({ cookie: cookieInput.trim() });
    setCookieInput('');
  };

  const startBackup = async () => {
    setStarting(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/api/backup/start`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      onClose();
    } catch (e) {
      setError(e.message);
    } finally {
      setStarting(false);
    }
  };

  if (!config) return <div className="backup-panel"><div className="bp-loading">Loading config...</div></div>;

  return (
    <div className="backup-panel">
      <div className="bp-header">
        <h3>Backup Settings</h3>
        <button className="bp-close" onClick={onClose}>&times;</button>
      </div>

      {error && <div className="bp-error">{error}</div>}

      <div className="bp-section">
        <label className="bp-label">Loom Session Cookie</label>
        <div className="bp-cookie-status">
          <span className={`bp-dot ${config.cookieSet ? 'green' : 'red'}`} />
          {config.cookieSet ? 'Cookie is set' : 'No cookie configured'}
        </div>
        <div className="bp-cookie-input">
          <input
            type="password"
            placeholder="Paste your Loom cookie here..."
            value={cookieInput}
            onChange={e => setCookieInput(e.target.value)}
          />
          <button onClick={saveCookie} disabled={saving || !cookieInput.trim()}>
            {saving ? '...' : 'Save'}
          </button>
        </div>
      </div>

      <div className="bp-section">
        <label className="bp-label">Download Options</label>
        <label className="bp-checkbox">
          <input type="checkbox" checked={config.downloadMp4} onChange={e => updateConfig({ downloadMp4: e.target.checked })} />
          MP4 Videos
        </label>
        <label className="bp-checkbox">
          <input type="checkbox" checked={config.downloadTranscripts} onChange={e => updateConfig({ downloadTranscripts: e.target.checked })} />
          Transcripts (JSON)
        </label>
        <label className="bp-checkbox">
          <input type="checkbox" checked={config.downloadThumbnails} onChange={e => updateConfig({ downloadThumbnails: e.target.checked })} />
          Thumbnails
        </label>
        <label className="bp-checkbox">
          <input type="checkbox" checked={config.downloadCaptions} onChange={e => updateConfig({ downloadCaptions: e.target.checked })} />
          Captions (VTT)
        </label>
      </div>

      <div className="bp-section">
        <label className="bp-label">Concurrency: {config.concurrency}</label>
        <input
          type="range"
          min="1"
          max="3"
          value={config.concurrency}
          onChange={e => updateConfig({ concurrency: Number(e.target.value) })}
          className="bp-slider"
        />
        <div className="bp-slider-labels"><span>1</span><span>2</span><span>3</span></div>
      </div>

      <button className="bp-start" onClick={startBackup} disabled={starting || !config.cookieSet}>
        {starting ? 'Starting...' : 'Start Backup'}
      </button>

      {config.lastRun && (
        <div className="bp-last-run">
          Last backup: {new Date(config.lastRun).toLocaleString()}
        </div>
      )}
    </div>
  );
}
