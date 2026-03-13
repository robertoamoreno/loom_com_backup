const fs = require('fs');
const path = require('path');
// Resolve node-fetch from the root project (v2, CommonJS) not viewer's node_modules (v3, ESM)
const fetch = require(require.resolve('node-fetch', { paths: [path.join(__dirname, '..')] }));
const { EventEmitter } = require('events');

const API_URL = 'https://www.loom.com/graphql';
const GRAPHQL_TIMEOUT_MS = 30000;
const DOWNLOAD_TIMEOUT_MS = 120000;
const TRANSCRIPT_TIMEOUT_MS = 8000;

class BackupEngine extends EventEmitter {
  constructor(options = {}) {
    super();
    this.cookie = options.cookie || '';
    this.backupDir = options.backupDir || path.join(process.cwd(), 'Loom_Backup');
    this.downloadMp4 = options.downloadMp4 !== false;
    this.downloadTranscripts = options.downloadTranscripts !== false;
    this.downloadThumbnails = options.downloadThumbnails !== false;
    this.downloadCaptions = options.downloadCaptions !== false;
    this.concurrency = Math.min(Math.max(options.concurrency || 2, 1), 3);
    this._running = false;
    this._abortController = null;
    this._stats = { total: 0, downloaded: 0, skipped: 0, errors: 0 };
  }

  get running() { return this._running; }
  get stats() { return { ...this._stats }; }

  async fetchGraphQL(operationName, variables, query) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), GRAPHQL_TIMEOUT_MS);
    try {
      const response = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Cookie': this.cookie },
        body: JSON.stringify({ operationName, variables, query }),
        signal: controller.signal
      });
      if (!response.ok) return null;
      return await response.json();
    } catch (e) {
      if (e.name === 'AbortError') return null;
      throw e;
    } finally {
      clearTimeout(timeout);
    }
  }

  async fetchLibrary() {
    let allVideos = [];
    let hasNextPage = true;
    let cursor = null;

    const query = `
query GetLoomsForLibrary($limit: Int!, $cursor: String, $folderId: String, $sourceValue: String, $source: LoomsSource!, $sortType: LoomsSortType!, $sortOrder: LoomsSortOrder!, $sortGrouping: LoomsSortGrouping, $filters: [[LoomsCollectionFilter!]!], $timeRange: TimeRange) {
  getLooms {
    __typename
    ... on GetLoomsPayload {
      videos(first: $limit, after: $cursor, folderId: $folderId, sourceValue: $sourceValue, source: $source, sortType: $sortType, sortOrder: $sortOrder, sortGrouping: $sortGrouping, filters: $filters, timeRange: $timeRange) {
        edges {
          node {
            id name visibility createdAt playable_duration
            folder { id name }
            ... on RegularUserVideo {
              signedDefaultThumbnails { default static }
              signedThumbnails { animatedPreview }
            }
          }
        }
        pageInfo { endCursor hasNextPage }
      }
    }
  }
}`;

    while (hasNextPage) {
      if (this._abortController?.signal.aborted) break;
      const variables = {
        source: "MINE", sortType: "RECENT", sortOrder: "DESC",
        filters: [[{ type: "CREATED_BY_ME" }], [{ type: "NOT_IN_FOLDER" }]],
        limit: 50, cursor, folderId: null, timeRange: null
      };
      const data = await this.fetchGraphQL('GetLoomsForLibrary', variables, query);
      const edges = data?.data?.getLooms?.videos?.edges || [];
      const pageInfo = data?.data?.getLooms?.videos?.pageInfo;
      allVideos = allVideos.concat(edges.map(e => e.node));
      this.emit('progress', { type: 'fetch_page', count: allVideos.length });
      if (pageInfo?.hasNextPage) { cursor = pageInfo.endCursor; } else { hasNextPage = false; }
    }
    return allVideos;
  }

  async getVideoTranscodedUrl(videoId) {
    const query = `
query GetVideoTranscodedUrl($videoId: ID!, $forceOriginal: Boolean) {
  getVideoTranscodedUrl(videoId: $videoId, forceOriginal: $forceOriginal) {
    ... on VideoSource { url }
  }
}`;
    return await this.fetchGraphQL('GetVideoTranscodedUrl', { videoId, forceOriginal: null }, query);
  }

  async getHlsUrl(videoId) {
    const query = `
query GetVideoSource($videoId: ID!, $password: String) {
  getVideo(id: $videoId, password: $password) {
    ... on RegularUserVideo {
      nullableRawCdnUrl(acceptableMimes: [M3U8], password: $password) {
        ... on CloudfrontSignedUrlPayload {
          url
          credentials { Policy Signature KeyPairId }
        }
      }
    }
  }
}`;
    const resp = await this.fetchGraphQL('GetVideoSource', { videoId, password: null }, query);
    const payload = resp?.data?.getVideo?.nullableRawCdnUrl;
    if (payload?.url) {
      return { url: payload.url, credentials: payload.credentials || null };
    }
    return null;
  }

  async fetchTranscriptUrls(videoId) {
    let chromium;
    try { chromium = require('playwright').chromium; } catch {
      this.emit('progress', { type: 'warning', message: 'Playwright not available, skipping transcripts' });
      return { transcription: null, captions: null };
    }

    const browser = await chromium.launch({ headless: true });
    try {
      const cookies = this.cookie.split('; ').map(pair => {
        const idx = pair.indexOf('=');
        return idx === -1 ? null : {
          name: pair.substring(0, idx), value: pair.substring(idx + 1),
          domain: '.loom.com', path: '/'
        };
      }).filter(c => c && c.name && !c.value.includes('\n'));

      const context = await browser.newContext();
      for (const c of cookies) {
        try { await context.addCookies([c]); } catch { /* skip bad cookies */ }
      }

      const page = await context.newPage();
      const urls = { transcription: null, captions: null };
      const donePromise = new Promise(resolve => {
        page.on('request', request => {
          const url = request.url();
          if (url.includes('mediametadata/transcription/') && url.includes('.json')) urls.transcription = url;
          if (url.includes('mediametadata/captions/') && url.includes('.vtt')) urls.captions = url;
          if (urls.transcription && urls.captions) resolve();
        });
        setTimeout(resolve, TRANSCRIPT_TIMEOUT_MS);
      });

      await page.goto(`https://www.loom.com/share/${videoId}`, { waitUntil: 'domcontentloaded' });
      await donePromise;
      return urls;
    } finally {
      await browser.close();
    }
  }

  async downloadFile(url, outputPath) {
    if (fs.existsSync(outputPath)) return 'skipped';
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      const fileStream = fs.createWriteStream(outputPath);
      await new Promise((resolve, reject) => {
        res.body.pipe(fileStream);
        res.body.on('error', reject);
        fileStream.on('finish', resolve);
      });
      return 'downloaded';
    } finally {
      clearTimeout(timeout);
    }
  }

  async downloadHls(hlsData, outputPath) {
    if (fs.existsSync(outputPath)) return 'skipped';
    const { spawn } = require('child_process');
    const { url, credentials } = typeof hlsData === 'string' ? { url: hlsData, credentials: null } : hlsData;
    return new Promise((resolve, reject) => {
      const args = [];
      // Pass CloudFront signed cookies so sub-playlists and segments authenticate
      if (credentials) {
        const cookieStr = `CloudFront-Policy=${credentials.Policy}; CloudFront-Signature=${credentials.Signature}; CloudFront-Key-Pair-Id=${credentials.KeyPairId}`;
        args.push('-headers', `Cookie: ${cookieStr}\r\n`);
      }
      args.push(
        '-i', url,
        '-c', 'copy',        // no re-encoding, just remux
        '-bsf:a', 'aac_adtstoasc',
        '-map', '0:a:0',     // first audio stream
        '-map', '0:v:1',     // highest quality video (bitrate3200)
        '-y',                 // overwrite
        outputPath
      );
      const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
      let stderr = '';
      proc.stderr.on('data', (d) => stderr += d.toString());
      proc.on('close', (code) => {
        if (code === 0) {
          resolve('downloaded');
        } else {
          try { fs.unlinkSync(outputPath); } catch { /* ignore */ }
          reject(new Error(`ffmpeg exited with code ${code}: ${stderr.split('\n').slice(-3).join(' ')}`));
        }
      });
      proc.on('error', (err) => {
        try { fs.unlinkSync(outputPath); } catch { /* ignore */ }
        reject(new Error(`ffmpeg failed: ${err.message}`));
      });
      // If backup is stopped, kill ffmpeg
      if (this._abortController) {
        this._abortController.signal.addEventListener('abort', () => proc.kill(), { once: true });
      }
    });
  }

  sanitizeDir(name) {
    let safe = name.replace(/[/\\?%*:|"<>]/g, '-').trim() || 'Untitled';
    safe = safe.replace(/\.\./g, '_');
    if (safe.startsWith('.') || safe.startsWith('~')) safe = '_' + safe;
    return safe;
  }

  _allFilesExist(folderPath, sanitizedName) {
    const checks = [];
    if (this.downloadMp4) checks.push(path.join(folderPath, `${sanitizedName}.mp4`));
    if (this.downloadThumbnails) checks.push(path.join(folderPath, `${sanitizedName}_thumb.jpg`));
    if (this.downloadTranscripts) checks.push(path.join(folderPath, `${sanitizedName}_transcript.json`));
    if (this.downloadCaptions) checks.push(path.join(folderPath, `${sanitizedName}_captions.vtt`));
    return checks.length > 0 && checks.every(f => fs.existsSync(f));
  }

  async _processVideo(video) {
    if (this._abortController?.signal.aborted) return;

    const folderPath = video.folder?.name
      ? path.join(this.backupDir, this.sanitizeDir(video.folder.name))
      : this.backupDir;
    if (!fs.existsSync(folderPath)) fs.mkdirSync(folderPath, { recursive: true });

    const sanitizedName = this.sanitizeDir(video.name);

    // Fast skip: if all requested files already exist, don't hit any APIs
    if (this._allFilesExist(folderPath, sanitizedName)) {
      this._stats.skipped++;
      this.emit('progress', { type: 'video_skipped', name: video.name });
      return;
    }

    const metaPath = path.join(folderPath, `${video.id}_metadata.json`);
    fs.writeFileSync(metaPath, JSON.stringify(video, null, 2));

    // MP4
    if (this.downloadMp4) {
      const mp4Path = path.join(folderPath, `${sanitizedName}.mp4`);
      try {
        // Try direct transcoded MP4 first
        const tData = await this.getVideoTranscodedUrl(video.id);
        const mp4Url = tData?.data?.getVideoTranscodedUrl?.url;
        if (mp4Url) {
          this.emit('progress', { type: 'download_start', asset: 'mp4', name: video.name });
          const result = await this.downloadFile(mp4Url, mp4Path);
          this.emit('progress', { type: result === 'skipped' ? 'download_skipped' : 'download_complete', asset: 'mp4', name: video.name });
        } else {
          // Fallback: download HLS stream via ffmpeg
          const hlsUrl = await this.getHlsUrl(video.id);
          if (hlsUrl) {
            this.emit('progress', { type: 'download_start', asset: 'mp4 (HLS)', name: video.name });
            const result = await this.downloadHls(hlsUrl, mp4Path);
            this.emit('progress', { type: result === 'skipped' ? 'download_skipped' : 'download_complete', asset: 'mp4 (HLS)', name: video.name });
          } else {
            this.emit('progress', { type: 'warning', asset: 'mp4', name: video.name, message: 'No download URL available from Loom' });
          }
        }
      } catch (e) {
        this.emit('progress', { type: 'error', asset: 'mp4', name: video.name, message: e.message });
      }
    }

    // Thumbnails
    if (this.downloadThumbnails) {
      try {
        const thumbUrl = video.signedDefaultThumbnails?.default || video.signedDefaultThumbnails?.static;
        if (thumbUrl) {
          const result = await this.downloadFile(thumbUrl, path.join(folderPath, `${sanitizedName}_thumb.jpg`));
          this.emit('progress', { type: result === 'skipped' ? 'download_skipped' : 'download_complete', asset: 'thumbnail', name: video.name });
        }
        if (video.signedThumbnails?.animatedPreview) {
          const result = await this.downloadFile(video.signedThumbnails.animatedPreview, path.join(folderPath, `${sanitizedName}_animated.webp`));
          this.emit('progress', { type: result === 'skipped' ? 'download_skipped' : 'download_complete', asset: 'animated', name: video.name });
        }
      } catch (e) {
        this.emit('progress', { type: 'error', asset: 'thumbnail', name: video.name, message: e.message });
      }
    }

    // Transcripts & Captions (sequential — one browser at a time)
    if (this.downloadTranscripts || this.downloadCaptions) {
      try {
        const tUrls = await this.fetchTranscriptUrls(video.id);
        if (this.downloadTranscripts && tUrls.transcription) {
          const result = await this.downloadFile(tUrls.transcription, path.join(folderPath, `${sanitizedName}_transcript.json`));
          this.emit('progress', { type: result === 'skipped' ? 'download_skipped' : 'download_complete', asset: 'transcript', name: video.name });
        }
        if (this.downloadCaptions && tUrls.captions) {
          const result = await this.downloadFile(tUrls.captions, path.join(folderPath, `${sanitizedName}_captions.vtt`));
          this.emit('progress', { type: result === 'skipped' ? 'download_skipped' : 'download_complete', asset: 'captions', name: video.name });
        }
      } catch (e) {
        this.emit('progress', { type: 'error', asset: 'transcript', name: video.name, message: e.message });
      }
    }
  }

  async runFullBackup() {
    if (this._running) throw new Error('Backup already running');
    this._running = true;
    this._abortController = new AbortController();
    this._stats = { total: 0, downloaded: 0, skipped: 0, errors: 0 };

    try {
      if (!fs.existsSync(this.backupDir)) fs.mkdirSync(this.backupDir, { recursive: true });

      this.emit('progress', { type: 'started' });
      const videos = await this.fetchLibrary();
      this._stats.total = videos.length;
      this.emit('progress', { type: 'library_fetched', total: videos.length });

      // Process videos with concurrency pool
      // Note: transcript fetching (Playwright) is inherently sequential per video,
      // but we can process multiple videos concurrently for MP4/thumbnail downloads
      let index = 0;
      const process = async () => {
        while (index < videos.length) {
          if (this._abortController.signal.aborted) break;
          const currentIndex = index++;
          const video = videos[currentIndex];
          this.emit('progress', { type: 'video_start', name: video.name, index: currentIndex, total: videos.length });
          const prevSkipped = this._stats.skipped;
          try {
            await this._processVideo(video);
            // Only count as downloaded if _processVideo didn't already count it as skipped
            if (this._stats.skipped === prevSkipped) this._stats.downloaded++;
          } catch (e) {
            this._stats.errors++;
            this.emit('progress', { type: 'error', name: video.name, message: e.message });
          }
          this.emit('progress', { type: 'video_done', name: video.name, index: currentIndex, total: videos.length, stats: this.stats });
        }
      };

      const workers = Array.from({ length: this.concurrency }, () => process());
      await Promise.all(workers);

      const finalStats = this.stats;
      this.emit('progress', { type: 'complete', ...finalStats });
      return finalStats;
    } finally {
      this._running = false;
      this._abortController = null;
    }
  }

  stop() {
    if (this._abortController) {
      this._abortController.abort();
      this.emit('progress', { type: 'stopped', stats: this.stats });
    }
  }
}

module.exports = { BackupEngine };
