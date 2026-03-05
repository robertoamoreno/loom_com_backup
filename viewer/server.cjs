const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs-extra');
const app = express();
const PORT = 4000;

const BACKUP_DIR = path.resolve(__dirname, '..', 'Loom_Backup');

// Sanitization logic matching backup.js
const sanitize = (name) => name.replace(/[/\\?%*:|"<>]/g, '-');

app.use(cors());
app.use(express.json());

// Set headers for static files to allow cross-origin media loading in Chrome (fixes ORB)
app.use('/assets', (req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Cross-Origin-Resource-Policy', 'cross-origin');
  next();
}, express.static(BACKUP_DIR, {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.mp4')) res.set('Content-Type', 'video/mp4');
    if (filePath.endsWith('.webp')) res.set('Content-Type', 'image/webp');
    if (filePath.endsWith('.jpg')) res.set('Content-Type', 'image/jpeg');
  }
}));

app.get('/api/library', async (req, res) => {
  try {
    const videos = [];
    if (!await fs.pathExists(BACKUP_DIR)) return res.json({ videos: [] });

    const folders = await fs.readdir(BACKUP_DIR);

    for (const folderName of folders) {
      const folderPath = path.join(BACKUP_DIR, folderName);
      if (!(await fs.stat(folderPath)).isDirectory()) continue;

      const files = await fs.readdir(folderPath);
      for (const file of files) {
        if (file.endsWith('_metadata.json')) {
          try {
            const metadata = await fs.readJson(path.join(folderPath, file));
            const baseName = sanitize(metadata.name);
            
            videos.push({
              ...metadata,
              folderName,
              paths: {
                video: `/assets/${encodeURIComponent(folderName)}/${encodeURIComponent(baseName)}.mp4`,
                thumbnail: `/assets/${encodeURIComponent(folderName)}/${encodeURIComponent(baseName)}_thumb.jpg`,
                animated: `/assets/${encodeURIComponent(folderName)}/${encodeURIComponent(baseName)}_animated.webp`,
                transcript: `/assets/${encodeURIComponent(folderName)}/${encodeURIComponent(baseName)}_transcript.json`,
                captions: `/assets/${encodeURIComponent(folderName)}/${encodeURIComponent(baseName)}_captions.vtt`,
              }
            });
          } catch (e) {
            console.error(`Error reading ${file}:`, e);
          }
        }
      }
    }
    res.json({ videos });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
