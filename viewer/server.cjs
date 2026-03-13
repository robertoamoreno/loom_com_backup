const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs-extra');
const dotenv = require('dotenv');

const app = express();
const PORT = 4000;

const BACKUP_DIR = path.resolve(__dirname, '..', 'Loom_Backup');
const ENV_PATH = path.resolve(__dirname, '..', '.env');
const CONFIG_PATH = path.join(BACKUP_DIR, '.backup-config.json');

// Sanitization logic matching backup.js
const sanitize = (name) => name.replace(/[/\\?%*:|"<>]/g, '-');

const ALLOWED_ORIGINS = (process.env.CORS_ORIGIN || 'http://localhost:5173,http://localhost:5174').split(',');
app.use(cors({ origin: ALLOWED_ORIGINS }));
app.use(express.json());

// Set headers for static files to allow cross-origin media loading in Chrome (fixes ORB)
app.use('/assets', (req, res, next) => {
  const origin = req.headers.origin;
  if (ALLOWED_ORIGINS.includes(origin)) {
    res.header('Access-Control-Allow-Origin', origin);
  }
  res.header('Cross-Origin-Resource-Policy', 'cross-origin');
  next();
}, express.static(BACKUP_DIR, {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.mp4')) res.set('Content-Type', 'video/mp4');
    if (filePath.endsWith('.webp')) res.set('Content-Type', 'image/webp');
    if (filePath.endsWith('.jpg')) res.set('Content-Type', 'image/jpeg');
  }
}));

// ── Library endpoint ──

app.get('/api/library', async (req, res) => {
  try {
    const videos = [];
    if (!await fs.pathExists(BACKUP_DIR)) return res.json({ videos: [] });

    const folders = await fs.readdir(BACKUP_DIR);
    const resolvedBackup = path.resolve(BACKUP_DIR);

    for (const folderName of folders) {
      const folderPath = path.join(BACKUP_DIR, folderName);
      if (!path.resolve(folderPath).startsWith(resolvedBackup + path.sep)) continue;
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

// ── Backup engine singleton ──

let backupEngine = null;
let sseClients = [];

function getConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) return fs.readJsonSync(CONFIG_PATH);
  } catch { /* ignore */ }
  return { downloadMp4: true, downloadTranscripts: true, downloadThumbnails: true, downloadCaptions: true, concurrency: 2, lastRun: null };
}

function saveConfig(config) {
  fs.ensureDirSync(path.dirname(CONFIG_PATH));
  fs.writeJsonSync(CONFIG_PATH, config, { spaces: 2 });
}

function getCookieFromEnv() {
  try {
    if (fs.existsSync(ENV_PATH)) {
      const parsed = dotenv.parse(fs.readFileSync(ENV_PATH));
      return parsed.LOOM_COOKIE || '';
    }
  } catch { /* ignore */ }
  return '';
}

function setCookieInEnv(cookie) {
  let content = '';
  if (fs.existsSync(ENV_PATH)) {
    content = fs.readFileSync(ENV_PATH, 'utf-8');
    // Replace existing LOOM_COOKIE line or append
    if (content.includes('LOOM_COOKIE=')) {
      content = content.replace(/LOOM_COOKIE=.*/, `LOOM_COOKIE=${cookie}`);
    } else {
      content = content.trimEnd() + `\nLOOM_COOKIE=${cookie}\n`;
    }
  } else {
    content = `LOOM_COOKIE=${cookie}\n`;
  }
  fs.writeFileSync(ENV_PATH, content);
}

function broadcastSSE(data) {
  const msg = `data: ${JSON.stringify(data)}\n\n`;
  sseClients = sseClients.filter(client => {
    try { client.write(msg); return true; } catch { return false; }
  });
}

// ── Backup API routes ──

app.get('/api/backup/config', (req, res) => {
  const config = getConfig();
  const cookieSet = !!getCookieFromEnv();
  res.json({ ...config, cookieSet });
});

app.put('/api/backup/config', (req, res) => {
  const config = getConfig();
  const { cookie, downloadMp4, downloadTranscripts, downloadThumbnails, downloadCaptions, concurrency } = req.body;

  if (cookie !== undefined) setCookieInEnv(cookie);
  if (downloadMp4 !== undefined) config.downloadMp4 = !!downloadMp4;
  if (downloadTranscripts !== undefined) config.downloadTranscripts = !!downloadTranscripts;
  if (downloadThumbnails !== undefined) config.downloadThumbnails = !!downloadThumbnails;
  if (downloadCaptions !== undefined) config.downloadCaptions = !!downloadCaptions;
  if (concurrency !== undefined) config.concurrency = Math.min(Math.max(Number(concurrency) || 2, 1), 3);

  saveConfig(config);
  res.json({ ok: true, cookieSet: !!getCookieFromEnv() });
});

app.get('/api/backup/status', (req, res) => {
  res.json({
    running: backupEngine?.running || false,
    stats: backupEngine?.stats || { total: 0, downloaded: 0, skipped: 0, errors: 0 },
  });
});

app.post('/api/backup/start', (req, res) => {
  if (backupEngine?.running) return res.status(409).json({ error: 'Backup already running' });

  const cookie = getCookieFromEnv();
  if (!cookie) return res.status(400).json({ error: 'No Loom cookie configured. Set it in the config panel.' });

  const config = getConfig();
  const { BackupEngine } = require(path.resolve(__dirname, '..', 'src', 'backup-engine'));

  backupEngine = new BackupEngine({
    cookie,
    backupDir: BACKUP_DIR,
    downloadMp4: config.downloadMp4,
    downloadTranscripts: config.downloadTranscripts,
    downloadThumbnails: config.downloadThumbnails,
    downloadCaptions: config.downloadCaptions,
    concurrency: config.concurrency,
  });

  backupEngine.on('progress', (event) => {
    console.log('[backup]', event.type, event.name || event.message || '');
    broadcastSSE(event);
    if (event.type === 'complete') {
      config.lastRun = new Date().toISOString();
      saveConfig(config);
    }
  });

  backupEngine.runFullBackup().catch(err => {
    console.error('[backup] Fatal error:', err);
    broadcastSSE({ type: 'error', message: err.message });
  });

  res.json({ ok: true, message: 'Backup started' });
});

app.post('/api/backup/stop', (req, res) => {
  if (!backupEngine?.running) return res.status(409).json({ error: 'No backup running' });
  backupEngine.stop();
  res.json({ ok: true, message: 'Backup stop requested' });
});

// SSE endpoint for live progress
app.get('/api/backup/progress', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': req.headers.origin || ALLOWED_ORIGINS[0],
  });
  res.write('\n');
  sseClients.push(res);

  // Send current status immediately
  res.write(`data: ${JSON.stringify({
    type: 'status',
    running: backupEngine?.running || false,
    stats: backupEngine?.stats || { total: 0, downloaded: 0, skipped: 0, errors: 0 },
  })}\n\n`);

  req.on('close', () => {
    sseClients = sseClients.filter(c => c !== res);
  });
});

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
