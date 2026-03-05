const fs = require('fs');
const path = require('path');
const fetch = require('node-fetch');
const { chromium } = require('playwright');
require('dotenv').config();

const COOKIE = process.env.LOOM_COOKIE;
if (!COOKIE) {
  console.error("❌ Error: Please set LOOM_COOKIE in your .env file.");
  process.exit(1);
}

const API_URL = 'https://www.loom.com/graphql';

async function fetchGraphQL(operationName, variables, query) {
  const response = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cookie': COOKIE },
    body: JSON.stringify({ operationName, variables, query })
  });
  if (!response.ok) {
    console.error(`❌ HTTP Error: ${response.status} ${response.statusText}`);
    return null;
  }
  return await response.json();
}

async function getPublishedFolders(cursor = null) {
  const query = `
query GetPublishedFolders($first: Int!, $after: String, $source: FolderSource!, $sourceValue: String, $sortType: LoomsSortType!, $sortOrder: LoomsSortOrder!, $parentFolderId: String, $workspaceId: ID, $filters: [LoomsCollectionFilter!]) {
  getPublishedFolders {
    folders(first: $first, after: $after, source: $source, sourceValue: $sourceValue, sortType: $sortType, sortOrder: $sortOrder, parentFolderId: $parentFolderId, workspaceId: $workspaceId, filters: $filters) {
      edges { node { id name visibility folder { id } } }
      pageInfo { endCursor hasNextPage }
    }
  }
}`;
  const variables = {
    "first": 50, "after": cursor, "source": "ACTIVE", "sortOrder": "DESC", "sortType": "RECENT",
    "filters": [ { "type": "CREATED_BY_ME" } ]
  };
  return await fetchGraphQL('GetPublishedFolders', variables, query);
}

async function getLibraryLooms(cursor = null) {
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
              signedDefaultThumbnails {
                default
                static
              }
              signedThumbnails {
                animatedPreview
              }
            }
          } 
        }
        pageInfo { endCursor hasNextPage }
      }
    }
  }
}`;
  const variables = {
    "source": "MINE", "sortType": "RECENT", "sortOrder": "DESC",
    "filters": [ [{"type": "CREATED_BY_ME"}], [{"type": "NOT_IN_FOLDER"}] ],
    "limit": 50, "cursor": cursor, "folderId": null, "timeRange": null
  };
  return await fetchGraphQL('GetLoomsForLibrary', variables, query);
}

async function getVideoTranscodedUrl(videoId) {
  const query = `
query GetVideoTranscodedUrl($videoId: ID!, $forceOriginal: Boolean) {
  getVideoTranscodedUrl(videoId: $videoId, forceOriginal: $forceOriginal) {
    ... on VideoSource { url }
  }
}`;
  return await fetchGraphQL('GetVideoTranscodedUrl', { videoId, forceOriginal: null }, query);
}

async function fetchTranscriptUrls(videoId) {
  const browser = await chromium.launch({ headless: true });
  const cookies = COOKIE.split('; ').map(pair => {
    const idx = pair.indexOf('=');
    return idx === -1 ? null : {
      name: pair.substring(0, idx), value: pair.substring(idx + 1),
      domain: '.loom.com', path: '/'
    };
  }).filter(c => c && c.name && !c.value.includes('\n'));

  const context = await browser.newContext();
  for (const c of cookies) {
    try { await context.addCookies([c]); } catch(e) {}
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
    setTimeout(resolve, 8000);
  });

  await page.goto(`https://www.loom.com/share/${videoId}`, { waitUntil: 'domcontentloaded' });
  await donePromise;
  await browser.close();
  return urls;
}

async function downloadFile(url, outputPath) {
  if (fs.existsSync(outputPath)) {
    console.log(`⏭️ Skipping ${outputPath} (already exists)`);
    return;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
  const fileStream = fs.createWriteStream(outputPath);
  return new Promise((resolve, reject) => {
    res.body.pipe(fileStream);
    res.body.on("error", reject);
    fileStream.on("finish", resolve);
  });
}

async function getAllLibraryLooms() {
  let allVideos = [];
  let hasNextPage = true;
  let cursor = null;

  while (hasNextPage) {
    const vData = await getLibraryLooms(cursor);
    const edges = vData?.data?.getLooms?.videos?.edges || [];
    const pageInfo = vData?.data?.getLooms?.videos?.pageInfo;
    
    allVideos = allVideos.concat(edges.map(e => e.node));
    console.log(`... fetched ${allVideos.length} videos so far`);
    
    if (pageInfo && pageInfo.hasNextPage) {
      cursor = pageInfo.endCursor;
    } else {
      hasNextPage = false;
    }
  }
  return allVideos;
}

function sanitizeDir(name) {
  return name.replace(/[/\\?%*:|"<>]/g, '-').trim() || "Untitled";
}

async function main() {
  const baseDir = path.join(__dirname, 'Loom_Backup');
  if (!fs.existsSync(baseDir)) fs.mkdirSync(baseDir);

  console.log("⏳ Fetching your complete Loom Library metadata (this may take a moment)...");
  const videos = await getAllLibraryLooms();
  console.log(`Total Found: ${videos.length} videos`);

  for (const video of videos) {
      let folderPath = baseDir;
      if (video.folder && video.folder.name) {
          folderPath = path.join(baseDir, sanitizeDir(video.folder.name));
          if (!fs.existsSync(folderPath)) fs.mkdirSync(folderPath, { recursive: true });
      }

      console.log(`\nProcessing Video: ${video.name} (${video.id})`);
      const sanitizedVideoName = sanitizeDir(video.name);
      const metaPath = path.join(folderPath, `${video.id}_metadata.json`);
      fs.writeFileSync(metaPath, JSON.stringify(video, null, 2));

      // 1. Download MP4
      const tData = await getVideoTranscodedUrl(video.id);
      const mp4Url = tData?.data?.getVideoTranscodedUrl?.url;
      if (mp4Url) {
          const mp4Path = path.join(folderPath, `${sanitizedVideoName}.mp4`);
          console.log(`⬇️ Downloading MP4...`);
          await downloadFile(mp4Url, mp4Path).catch(console.error);
      } else {
          console.log(`⚠️ Could not find MP4 URL for ${video.name}`);
      }
      
      // 2. Thumbnails
      if (video.signedDefaultThumbnails) {
          const thumbUrl = video.signedDefaultThumbnails.default || video.signedDefaultThumbnails.static;
          if (thumbUrl) {
              console.log(`⬇️ Downloading Thumbnail...`);
              await downloadFile(thumbUrl, path.join(folderPath, `${sanitizedVideoName}_thumb.jpg`)).catch(console.error);
          }
      }
      if (video.signedThumbnails && video.signedThumbnails.animatedPreview) {
          console.log(`⬇️ Downloading Animated Preview...`);
          await downloadFile(video.signedThumbnails.animatedPreview, path.join(folderPath, `${sanitizedVideoName}_animated.webp`)).catch(console.error);
      }
      
      // 3. Transcripts and Captions
      console.log(`⬇️ Fetching Transcript URLs...`);
      const tUrls = await fetchTranscriptUrls(video.id);
      if (tUrls.transcription) {
          console.log(`⬇️ Downloading Transcript JSON...`);
          await downloadFile(tUrls.transcription, path.join(folderPath, `${sanitizedVideoName}_transcript.json`)).catch(console.error);
      }
      if (tUrls.captions) {
          console.log(`⬇️ Downloading Captions VTT...`);
          await downloadFile(tUrls.captions, path.join(folderPath, `${sanitizedVideoName}_captions.vtt`)).catch(console.error);
      }
  }
  console.log('✅ Done!');
}

main().catch(console.error);
