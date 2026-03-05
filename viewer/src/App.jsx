import React, { useState, useEffect } from 'react';

const API_BASE = 'http://localhost:4000';

function App() {
  const [videos, setVideos] = useState([]);
  const [search, setSearch] = useState('');
  const [selectedFolder, setSelectedFolder] = useState('All');
  const [activeVideo, setActiveVideo] = useState(null);
  const [transcript, setTranscript] = useState(null);

  useEffect(() => {
    fetch(`${API_BASE}/api/library`)
      .then(res => res.json())
      .then(data => {
        setVideos(data.videos || []);
      })
      .catch(err => console.error('Failed to load library', err));
  }, []);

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
        <h2>Loom Offline</h2>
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
