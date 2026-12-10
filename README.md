# FAR Frames

FAR (Form Analysis Review) Frames is a video review tool for disc golfers: slow motion, frame stepping,
drawing, zoom, and a second video window for comparing two throws side by side.
Everything runs in the browser. Videos are never uploaded; they stay on the user's computer.

## Files

| File | What it holds |
| --- | --- |
| `index.html` | Page structure only (header, help window, toolbox, video stage, bottom bar, Video 2 window). |
| `styles.css` | All styling. House rule: no pixel units and no decimal numbers (use rem, em, %, vw, dvh). |
| `app.js` | Main video: loading, playback and frame stepping, drawing, zoom and pan, zoom window, save picture, toolbox, help. |
| `fps.js` | Frame rate detection for either video (plays the video briefly and measures the gap between frames). |
| `compare.js` | The Video 2 window (painted on a canvas like the zoom window) and Link (two videos play, pause, step and seek together). |
| `sw.js` | Service worker: caches the files so the app works offline. |
| `manifest.json`, `logo.png`, `icon-192.png`, `icon-512.png` | Install-as-app details and images. |

Scripts are plain classic scripts that share global names, so the load order matters:
`app.js`, then `fps.js`, then `compare.js`. No file is over 1000 lines; if one grows past that, split it.

## How the pieces fit

* **Two videos, one set of controls.** `app.js` keeps `players` (Video 1 and Video 2, each with its own fps, speed and step size)
  and `active` (which one the bottom bar drives). The Control Video switch in the bottom bar changes `active`.
* **Drawings** are stored as points from 0 to 1 relative to the video, so they stay in place when the view is resized or zoomed.
* **Zoom window and Video 2 window** share one look and the same sizing rules; both use a view of
  `{centre x, centre y, scale}` and always fill the window (no black bars).
* **Link** keeps an offset in seconds between the videos and mirrors seek, play, pause and speed changes. It turns itself
  off when a video is loaded or removed, or the Video 2 window is closed.

## Publishing (GitHub Pages)

Upload every file in this folder to the repository root (publish from `main`, `/ (root)`).
Whenever any file changes, raise the version number in `sw.js` (`farframes-vN`), otherwise browsers keep serving the old cached copy.
To refresh a stuck browser: Ctrl+Shift+R.

## Not built yet

Stage 2 (members upload videos and share links, planned on Cloudflare R2) is on hold until the group decides to go ahead.
