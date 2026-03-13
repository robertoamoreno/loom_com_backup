import React, { useState, useEffect, useCallback } from 'react';
import BackupPanel from './BackupPanel';
import BackupProgress from './BackupProgress';

const API_BASE = 'http://localhost:4000';

function App() {
  const [videos, setVideos] = useState([]);
  const [search, setSearch] = useState('');
  const [selectedFolder, setSelectedFolder] = useState('All');
  const [activeVideo, setActiveVideo] = useState(null);
  const [transcript, setTranscript] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [showSettings, setShowSettings] = useState(false);

  const loadLibrary = useCallback(() => {
    setLoading(true);
    setError(null);
    fetch(`${API_BASE}/api/library`)
      .then(res => {
        if (!res.ok) throw new Error(`Server error: ${res.status}`);
        return res.json();
      })
      .then(data => setVideos(data.videos || []))
      .catch(err => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { loadLibrary(); }, [loadLibrary]);

  const folders = ['All', ...new Set(videos.map(v => v.folderName))];

  const filteredVideos = videos.filter(v => {
    const matchesSearch = v.name.toLowerCase().includes(search.toLowerCase());
    const matchesFolder = selectedFolder === 'All' || v.folderName === selectedFolder;
    return matchesSearch && matchesFolder;
  });

  const openVideo = async (video) => {
    setActiveVideo(video);
    try {
      const res = await fetch(`${API_BASE}${video.paths.transcript}`);
      if (res.ok) {
        const data = await res.json();
        setTranscript(data.phrases);
      } else {
        setTranscript(null);
      }
    } catch (e) {
      setTranscript(null);
    }
  };

  return (
    <div className="app-container">
      <aside className="sidebar">
        <div className="sidebar-header">
          <h2>Loom Offline</h2>
          <button className="settings-btn" onClick={() => setShowSettings(s => !s)} title="Backup Settings">
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M10 13a3 3 0 100-6 3 3 0 000 6z"/>
              <path d="M16.5 10a6.5 6.5 0 01-.4 2.2l1.6 1.3-1.4 2.4-2-.5a6.5 6.5 0 01-3.8 1.6l-.5 2h-2.8l-.5-2a6.5 6.5 0 01-3.8-1.6l-2 .5-1.4-2.4 1.6-1.3a6.5 6.5 0 010-4.4L.5 6.5l1.4-2.4 2 .5A6.5 6.5 0 017.7 3l.5-2h2.8l.5 2a6.5 6.5 0 013.8 1.6l2-.5 1.4 2.4-1.6 1.3c.3.7.4 1.4.4 2.2z"/>
            </svg>
          </button>
        </div>
        {showSettings && (
          <BackupPanel
            onClose={() => setShowSettings(false)}
            onBackupComplete={loadLibrary}
          />
        )}
        <BackupProgress onComplete={loadLibrary} />
        {folders.map(f => (
          <div
            key={f}
            className={`folder-item ${selectedFolder === f ? 'active' : ''}`}
            onClick={() => setSelectedFolder(f)}
          >
            {f}
          </div>
        ))}
      </aside>

      <main className="main-content">
        <header className="header">
          <h1>{selectedFolder} Videos</h1>
          <input
            type="text"
            placeholder="Search videos..."
            className="search-bar"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </header>

        {loading && <div className="loading-state">Loading library...</div>}
        {error && <div className="error-state">Failed to load: {error}</div>}
        <div className="video-grid">
          {filteredVideos.map(video => (
            <div key={video.id} className="video-card" onClick={() => openVideo(video)}>
              <div className="thumbnail-container">
                <img src={`${API_BASE}${video.paths.thumbnail}`} alt={video.name} />
                <img className="animated-preview" src={`${API_BASE}${video.paths.animated}`} alt={video.name} />
              </div>
              <div className="video-info">
                <div className="video-title" title={video.name}>{video.name}</div>
                <div className="video-meta">
                  {video.createdAt ? new Date(video.createdAt).toLocaleDateString() : 'Unknown Date'} • {video.visibility}
                </div>
              </div>
            </div>
          ))}
        </div>
      </main>

      {activeVideo && (
        <div className="player-overlay" onClick={() => setActiveVideo(null)}>
          <div className="player-container" onClick={e => e.stopPropagation()}>
            <div className="player-header">
              <h3>{activeVideo.name}</h3>
              <button onClick={() => setActiveVideo(null)} style={{background: 'none', border:'none', color:'#fff', cursor:'pointer', fontSize: '1.5rem'}}>×</button>
            </div>
            <div className="video-player-section">
              <video
                src={`${API_BASE}${activeVideo.paths.video}`}
                controls
                autoPlay
                style={{ objectFit: 'contain', backgroundColor: '#000' }}
              />
              <div className="transcript-section">
                <h4>Transcript</h4>
                {transcript ? transcript.map((p, i) => (
                  <div key={i} className="transcript-item">
                    <span className="ts">{Math.floor(p.ts)}s</span>
                    <span className="text">{p.value}</span>
                  </div>
                )) : <p>No transcript available.</p>}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
