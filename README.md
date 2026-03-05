# Loom Offline Backup & Viewer 🎬

A powerful tool to download, archive, and browse your entire Loom video library
locally.

This project aims to help users create a complete offline backup of their Loom
videos—including high-quality MP4s, transcripts, closed captions, thumbnails,
and organized folder structures—and provide a beautiful, Loom-like web interface
to browse and search through them without an internet connection.

## 🚀 Key Features

- **Full Library Sync**: Fetches metadata for thousands of videos using Loom's
  internal GraphQL API with cursor pagination.
- **Folder Preservation**: Automatically recreates your Loom folder hierarchy
  locally (e.g., `HR Videos`, `My Videos`, etc.).
- **Complete Media Backup**:
  - Downloads the highest quality Transcoded MP4 files.
  - Captures Static and Animated (WebP) thumbnails.
  - Downloads Raw JSON Transcripts and VTT Captions.
- **Professional Local Viewer**:
  - Built with React + Vite.
  - Professional video player with transcript display.
  - Global search and folder navigation.
  - Fast, offline-first experience.

## 📋 Prerequisites

- **Node.js** (v18 or higher recommended).
- **Playwright** (for secure transcript extraction).
- **Loom Cookie**: You will need a valid session cookie from Loom.com to
  authenticate requests.

## 🛠️ Installation & Setup

1. **Clone the repository**:
   ```bash
   git clone [your-repo-url]
   cd loom-offline
   ```

2. **Install dependencies**:
   ```bash
   npm install
   cd viewer
   npm install
   ```

3. **Configure Authentication**:
   - Create a `.env` file in the root directory.
   - Extract your `LOOM_COOKIE` from your browser's Developer Tools (Network tab
     -> Look for a request to `loom.com` -> Copy the `cookie` header value).
   - Add it to `.env`:
     ```env
     LOOM_COOKIE="your-full-cookie-string-here"
     ```

## 🎥 Usage

### 1. Run the Backup

To download your entire library, simply run:

```bash
node backup.js
```

The script is smart: it skips already downloaded files and picks up exactly
where it left off if interrupted.

### 2. Launch the Viewer

To browse your videos locally:

- **Start the backend server**:
  ```bash
  cd viewer
  node server.cjs
  ```
- **Start the frontend UI**:
  ```bash
  cd viewer
  npm run dev
  ```
- Open your browser to **[http://localhost:5174/](http://localhost:5174/)**.

---

## 🛡️ Privacy & Security

This project is intended for **personal use only**.

- It does **not** share your data with third parties.
- All videos and transcripts are stored **locally** on your machine in the
  `Loom_Backup/` directory.
- **NEVER** commit your `.env` file or `Loom_Backup/` folder to a public
  repository.

## 📜 License

MIT License. See `LICENSE` for details.
