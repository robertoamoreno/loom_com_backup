import React, { useState, useEffect, useRef } from 'react';

const API_BASE = 'http://localhost:4000';

export default function BackupProgress({ onComplete }) {
  const [running, setRunning] = useState(false);
  const [stats, setStats] = useState({ total: 0, downloaded: 0, skipped: 0, errors: 0 });
  const [currentVideo, setCurrentVideo] = useState(null);
  const [log, setLog] = useState([]);
  const logRef = useRef(null);
  const eventSourceRef = useRef(null);

  useEffect(() => {
    const es = new EventSource(`${API_BASE}/api/backup/progress`);
    eventSourceRef.current = es;

    es.onmessage = (e) => {
      const data = JSON.parse(e.data);

      switch (data.type) {
        case 'status':
          setRunning(data.running);
          setStats(data.stats);
          break;
        case 'started':
          setRunning(true);
          setLog([]);
          break;
        case 'library_fetched':
          setStats(s => ({ ...s, total: data.total }));
          addLog(`Found ${data.total} videos`);
          break;
        case 'video_start':
          setCurrentVideo(data.name);
          setStats(s => ({ ...s, total: data.total }));
          break;
        case 'video_skipped':
          addLog(`Skipped (already backed up): ${data.name}`);
          setStats(s => ({ ...s, skipped: (s.skipped || 0) + 1 }));
          break;
        case 'video_done':
          if (data.stats) setStats(data.stats);
          break;
        case 'download_complete':
          addLog(`Downloaded ${data.asset}: ${data.name}`);
          break;
        case 'download_skipped':
          addLog(`Skipped ${data.asset}: ${data.name}`);
          break;
        case 'warning':
          addLog(`Warning (${data.asset}): ${data.name} - ${data.message}`);
          break;
        case 'error':
          addLog(`Error${data.asset ? ` (${data.asset})` : ''}: ${data.name || ''} - ${data.message}`);
          break;
        case 'complete':
          setRunning(false);
          setCurrentVideo(null);
          addLog(`Backup complete! ${data.downloaded} downloaded, ${data.skipped} skipped, ${data.errors} errors`);
          if (onComplete) onComplete();
          break;
        case 'stopped':
          setRunning(false);
          setCurrentVideo(null);
          addLog('Backup stopped by user');
          break;
      }
    };

    return () => es.close();
  }, [onComplete]);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [log]);

  function addLog(msg) {
    setLog(prev => [...prev.slice(-100), { time: new Date().toLocaleTimeString(), msg }]);
  }

  const stopBackup = async () => {
    try { await fetch(`${API_BASE}/api/backup/stop`, { method: 'POST' }); } catch { /* ignore */ }
  };

  const processed = stats.downloaded + stats.skipped + stats.errors;
  const pct = stats.total > 0 ? Math.round((processed / stats.total) * 100) : 0;

  if (!running && log.length === 0) return null;

  return (
    <div className="backup-progress">
      <div className="bp-prog-header">
        <span>{running ? 'Backing up...' : 'Backup Complete'}</span>
        {running && <button className="bp-stop" onClick={stopBackup}>Stop</button>}
      </div>

      <div className="bp-bar-container">
        <div className="bp-bar" style={{ width: `${pct}%` }} />
      </div>
      <div className="bp-bar-label">{processed} / {stats.total} videos ({pct}%)</div>

      {currentVideo && <div className="bp-current">Current: {currentVideo}</div>}

      <div className="bp-log" ref={logRef}>
        {log.map((entry, i) => (
          <div key={i} className="bp-log-entry">
            <span className="bp-log-time">{entry.time}</span>
            <span>{entry.msg}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
