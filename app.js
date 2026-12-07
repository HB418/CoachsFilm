/* ============================================================================
   Coach's Film - app logic
   A video review tool: slow motion, frame stepping, drawing and zoom.
   Everything runs in the browser; videos never leave the user's computer.

   Sections (in order):
     1. Setup and shared state
     2. Loading and removing a video
     3. Frame rate detection (lives in fps.js)
     4. Playback and frame stepping (drives the selected video: Video 1 or Video 2)
     5. Drawing (strokes, canvas, coordinates)
     6. Main view zoom and pan
     7. Pointer handling on the video (draw, pan, pinch, box)
     8. Number boxes (Thickness and Spacing) and tool buttons
     9. Zoom window (pop-out)
    10. Save picture
    11. Toolbox, help window and service worker

   Other files: fps.js (frame rate detection) and compare.js (the Video 2 window).
   They load after this file and reuse its helpers.

   Drawing coordinates: every stroke point is stored as two numbers from 0 to 1
   (x across, y down) relative to the VIDEO, not the screen. That way marks stay
   in the right place when the window is resized or the view is zoomed.
   ========================================================================== */

/* ---------- 1. Setup and shared state ---------- */

const $ = (id) => document.getElementById(id);   // short helper: find an element by id

const v = $('v');                      // the <video> element
const c = $('c');                      // drawing canvas laid over the video
const ctx = c.getContext('2d');
const frame = $('frame');              // box that matches the video's shape
const stage = $('stage');             // area the frame sits in (receives the mouse wheel)
const v2 = $('cv');                    // the second video (its window is built in compare.js)

// The two videos share ONE set of bottom-bar controls. "active" says which video the
// controls drive (chosen with the Video 1 / Video 2 switch). Each video keeps its own
// frame rate, speed and step size, and the bar shows the selected video's values.
const players = [
  { video: v,  fps: '30', speed: '1', stepn: '1' },
  { video: v2, fps: '30', speed: '1', stepn: '1' },
];
let active = 0;                                         // 0 = Video 1 (main), 1 = Video 2
const av = () => players[active].video;                 // the video the controls drive
const fpsOf = (i) => parseInt(players[i].fps, 10);      // frame rate chosen for video i

let strokes = [];                      // finished drawings, shared by the main view and zoom window
let current = null;                    // the stroke being drawn right now, if any
let tool = 'pen';                      // 'pen', 'line', 'move' or 'box'

let Z = 1, TX = 0, TY = 0;             // main view zoom (1 to 8) and pan, as fractions of the frame
let bufScale = 1;                      // how much bigger the canvas is than the frame while zoomed
let boxDrag = null;                    // rectangle being dragged with the Box tool

const MAX_ZOOM = 8;                    // highest zoom in the main view
const ZOOM_STEP = 1.25;                // change per Zoom +/- click
const WHEEL_SPEED = 0.002;             // how fast the mouse wheel zooms
const WHEEL_LINE_PX = 16;              // wheel "lines" to pixels, for browsers that report lines
const clamp01 = (n) => Math.max(0, Math.min(1, n));   // keep a number between 0 and 1


/* ---------- 2. Loading and removing a video ---------- */

// Show a chosen file in a video. toIdx is 0 (Video 1) or 1 (Video 2); if left out, it goes
// to the video the bottom-bar controls drive. Ignores anything that is not a video.
function loadFile(file, toIdx) {
  if (!file || !file.type.startsWith('video/')) return;
  if ((toIdx === undefined ? active : toIdx) === 1) { window.second.load(file); return; }
  if (v.dataset.url) URL.revokeObjectURL(v.dataset.url);   // free the previous video
  const url = URL.createObjectURL(file);                   // a local link; the file is not uploaded
  v.dataset.url = url;
  v.src = url;
  strokes = [];
  resetView();
  $('empty').style.display = 'none';
  hideFpsBar();
}
$('file').onchange = (e) => { loadFile(e.target.files[0], 0); e.target.value = ''; };   // start screen: always Video 1
$('file2').onchange = (e) => { loadFile(e.target.files[0]); e.target.value = ''; };      // "New video": the selected video

// "Remove video" clears whichever video the controls drive.
$('remove').onclick = () => { if (active === 1) window.second.remove(); else removeMain(); };

// Clear Video 1 and all its drawings and go back to the start screen.
function removeMain() {
  cancelDetect();
  v.pause();
  if (v.dataset.url) URL.revokeObjectURL(v.dataset.url);
  delete v.dataset.url;
  v.removeAttribute('src');
  v.load();
  strokes = [];
  current = null;
  resetView();
  hideFpsBar();
  $('empty').style.display = 'flex';
  $('time').textContent = '0:00.00 / 0:00.00   Frame 0';
  $('seek').value = 0;
}

// Drag and drop a video file anywhere on the page (the Video 2 window handles its own drops).
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault();
  loadFile(e.dataTransfer.files[0], 0);
});

// When the video's details are known: match the frame shape, then check the frame rate.
v.addEventListener('loadedmetadata', () => {
  frame.style.setProperty('--w', v.videoWidth);
  frame.style.setProperty('--h', v.videoHeight);
  v.playbackRate = parseFloat(players[0].speed);
  v.currentTime = 0;
  sizeCanvas();
  updateTime();
  detectFps(0);
});


/* ---------- 3. Frame rate detection ---------- */
/* Lives in fps.js (detectFps, showFpsBar, hideFpsBar, cancelDetect). */


/* ---------- 4. Playback and frame stepping ---------- */
/* Everything here acts on av(), the video the Video 1 / Video 2 switch points at.
   When the two videos are linked (see compare.js), whatever happens to this video
   is copied to the other one. */

const fps = () => fpsOf(active);                           // frame rate of the selected video
const stepN = () => parseInt(players[active].stepn, 10);   // frames moved per step (1, 2, 5 or 10)

$('play').onclick = togglePlay;
// Play or pause the selected video (Space key and the Play button).
function togglePlay() {
  const vid = av();
  if (!vid.src) return;
  if (vid.paused) vid.play(); else vid.pause();
}

// Keep the Play/Pause label and the time display right for the selected video.
players.forEach((p) => {
  const vid = p.video;
  vid.addEventListener('play', () => { if (vid === av()) $('play').textContent = 'Pause'; });
  vid.addEventListener('pause', () => { if (vid === av()) { $('play').textContent = 'Play'; updateTime(); } });
  vid.addEventListener('ended', () => { if (vid === av()) $('play').textContent = 'Play'; });
  vid.addEventListener('timeupdate', () => { if (vid === av()) updateTime(); });
  vid.addEventListener('seeked', () => { if (vid === av()) updateTime(); });
});

// Set video i's playback speed (and the speed list, if that video is the selected one).
function setSpeed(i, value) {
  players[i].speed = String(value);
  players[i].video.playbackRate = parseFloat(value);
  if (i === active) $('speed').value = String(value);
}
$('speed').onchange = () => setSpeed(active, $('speed').value);
$('fps').onchange = () => { players[active].fps = $('fps').value; updateTime(); };

// The back and forward buttons show how many frames one step moves.
function showStepLabels() {
  $('back').innerHTML = '&#9664;&#9664; ' + stepN();
  $('fwd').innerHTML = stepN() + ' &#9654;&#9654;';
}
$('stepn').onchange = () => { players[active].stepn = $('stepn').value; showStepLabels(); };

// Move forward (dir = 1) or back (dir = -1) by the chosen number of frames.
function step(dir) {
  const vid = av();
  if (!vid.src || !vid.duration) return;
  vid.pause();
  const f = fps();
  const frameNo = Math.floor(vid.currentTime * f + 0.0001);     // frame we are on now
  let t = (frameNo + dir * stepN() + 0.5) / f;                  // aim at the MIDDLE of the target frame
  t = Math.max(0, Math.min(vid.duration, t));
  vid.currentTime = t;
}
$('back').onclick = () => step(-1);
$('fwd').onclick = () => step(1);

// Holding a step button down repeats the step (after a short delay).
function holdRepeat(btn, dir) {
  let delay = null, repeat = null;
  const stop = () => { clearTimeout(delay); clearInterval(repeat); };
  btn.addEventListener('pointerdown', () => {
    delay = setTimeout(() => { repeat = setInterval(() => step(dir), 150); }, 400);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => btn.addEventListener(ev, stop));
}
holdRepeat($('back'), -1);
holdRepeat($('fwd'), 1);

// The seek bar runs from 0 to 1000 across the whole video.
$('seek').addEventListener('input', () => {
  const vid = av();
  if (!vid.duration) return;
  vid.currentTime = ($('seek').value / 1000) * vid.duration;
});

// Format seconds as m:ss.ss
function fmt(t) {
  const m = Math.floor(t / 60);
  const s = (t - m * 60).toFixed(2).padStart(5, '0');
  return m + ':' + s;
}

// Refresh the seek bar and the "time / total  Frame n" text for the selected video.
function updateTime() {
  const vid = av();
  const d = vid.duration || 0;
  $('seek').value = d ? Math.round((vid.currentTime / d) * 1000) : 0;
  const frameNo = Math.floor(vid.currentTime * fps() + 0.0001);
  $('time').textContent = fmt(vid.currentTime) + ' / ' + fmt(d) + '   Frame ' + frameNo;
}

// Point the bottom-bar controls at Video 1 (i = 0) or Video 2 (i = 1) and show that
// video's own frame rate, speed, step size, play state and time.
function setActive(i) {
  active = i;
  const p = players[i];
  $('fps').value = p.fps;
  $('speed').value = p.speed;
  $('stepn').value = p.stepn;
  showStepLabels();
  $('play').textContent = p.video.paused ? 'Play' : 'Pause';
  $('vsel').checked = i === 1;
  $('vsel1').classList.toggle('on', i === 0);
  $('vsel2').classList.toggle('on', i === 1);
  updateTime();
}
// The Video 1 / Video 2 switch: sliding it, or clicking the 1 or 2, chooses the video
// that the bottom-bar controls drive. compare.js locks it (disabled) while Link is on.
$('vsel').addEventListener('change', () => setActive($('vsel').checked ? 1 : 0));   // the switch picks the video
$('vsel1').onclick = () => { if (!$('vsel').disabled) setActive(0); };    // clicking the 1 or 2 works too
$('vsel2').onclick = () => { if (!$('vsel').disabled) setActive(1); };

// Keyboard shortcuts: , or left = back, . or right = forward, space = play/pause, Z = undo.
document.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'SELECT') return;   // let these use the arrow keys
  if (e.key === ',' || e.key === 'ArrowLeft') { step(-1); e.preventDefault(); }
  else if (e.key === '.' || e.key === 'ArrowRight') { step(1); e.preventDefault(); }
  else if (e.key === ' ') { togglePlay(); e.preventDefault(); }
  else if (e.key === 'z' || e.key === 'Z') { undo(); }
});


/* ---------- 5. Drawing (strokes, canvas, coordinates) ---------- */
/* A stroke is: { color, size, gap, style, pts }
     size  line thickness as a fraction of the video width
     gap   spacing multiplier for dashed and dotted lines
     style 'solid', 'dashed' or 'dotted'
     pts   list of [x, y] points (0 to 1); a Line has exactly two */

// Match the canvas pixel size to the frame (sharper on high-density and zoomed views).
function sizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  c.width = Math.max(1, Math.round(frame.clientWidth * dpr * bufScale));
  c.height = Math.max(1, Math.round(frame.clientHeight * dpr * bufScale));
  redraw();
}
new ResizeObserver(sizeCanvas).observe(frame);

// Draw one stroke on any canvas (main view, zoom window or saved picture).
// W and H are the canvas size. (ox, oy, sw, sh) is the part of the video the
// canvas shows, in 0 to 1 units; the main view shows all of it (0, 0, 1, 1).
function drawStrokeOn(cx, s, W, H, ox, oy, sw, sh) {
  cx.strokeStyle = s.color;
  cx.lineWidth = Math.max(2, s.size * W / sw);
  cx.lineCap = 'round';
  cx.lineJoin = 'round';
  const lw = cx.lineWidth;
  const gap = lw * (s.gap || 3);
  if (s.style === 'dashed') cx.setLineDash([lw * 3, gap]);
  else if (s.style === 'dotted') cx.setLineDash([0.01, gap]);   // tiny dash + round caps = dots
  else cx.setLineDash([]);

  // Convert video coordinates (0 to 1) to canvas pixels.
  const X = (p) => (p[0] - ox) / sw * W;
  const Y = (p) => (p[1] - oy) / sh * H;
  cx.beginPath();
  s.pts.forEach((p, i) => {
    if (i === 0) cx.moveTo(X(p), Y(p)); else cx.lineTo(X(p), Y(p));
  });
  if (s.pts.length === 1) cx.lineTo(X(s.pts[0]) + 0.1, Y(s.pts[0]));   // a single click makes a dot
  cx.stroke();
  cx.setLineDash([]);
}

// Repaint the main canvas: all strokes, the stroke in progress, and the dashed
// outlines for the Box tool and for the area shown in the zoom window.
function redraw() {
  const w = c.width, h = c.height;
  ctx.clearRect(0, 0, w, h);
  strokes.forEach((s) => drawStrokeOn(ctx, s, w, h, 0, 0, 1, 1));
  if (current) drawStrokeOn(ctx, current, w, h, 0, 0, 1, 1);

  const unit = Math.max(2, w / 300);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = unit;
  ctx.setLineDash([unit * 4, unit * 3]);
  if (boxDrag) {
    const r = rectOf(boxDrag.a, boxDrag.b);
    ctx.strokeRect(r.x * w, r.y * h, r.w * w, r.h * h);
  }
  if (zopen) {
    const r = zVisible();
    ctx.strokeRect(r.x * w, r.y * h, r.w * w, r.h * h);
  }
  ctx.setLineDash([]);
  drawZoom();
}

// Rectangle (x, y, w, h) from two corner points.
function rectOf(a, b) {
  return { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]),
           w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) };
}

// Mouse/finger position on the canvas as [x, y] from 0 to 1.
function pos(e) {
  const r = c.getBoundingClientRect();     // includes the zoom, so this stays correct when zoomed
  return [clamp01((e.clientX - r.left) / r.width), clamp01((e.clientY - r.top) / r.height)];
}

// Mouse/finger position relative to the (unzoomed) frame.
function toFrame(e) {
  const r = frame.getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
}


/* ---------- 6. Main view zoom and pan ---------- */
/* The video and canvas sit inside #inner, which is scaled by Z and shifted by
   (TX, TY) with a CSS transform. TX and TY are fractions of the frame size
   (zero or negative). */

// Apply the current zoom and pan, keeping the video from sliding off-screen.
function applyZoom() {
  TX = Math.min(0, Math.max(1 - Z, TX));
  TY = Math.min(0, Math.max(1 - Z, TY));
  $('inner').style.transform =
    'translate(' + (TX * 100) + '%, ' + (TY * 100) + '%) scale(' + Z + ')';
  // Use a bigger canvas when zoomed in so the drawings stay sharp.
  const bs = Math.max(1, Math.ceil(Z));
  if (bs !== bufScale) { bufScale = bs; sizeCanvas(); }
}

// Zoom to level z2, keeping the point (fx, fy) of the frame still under the cursor.
function zoomAt(fx, fy, z2) {
  z2 = Math.max(1, Math.min(MAX_ZOOM, z2));
  const ux = (fx - TX) / Z, uy = (fy - TY) / Z;     // the point's place on the unzoomed video
  TX = fx - ux * z2;
  TY = fy - uy * z2;
  Z = z2;
  applyZoom();
}

// Back to the full view; also drops any box selection and closes the zoom window.
function resetView() {
  Z = 1; TX = 0; TY = 0;
  boxDrag = null;
  current = null;
  closeZoomBox();
  applyZoom();
  redraw();
}

$('mzin').onclick = () => zoomAt(0.5, 0.5, Z * ZOOM_STEP);
$('mzout').onclick = () => zoomAt(0.5, 0.5, Z / ZOOM_STEP);
$('mzreset').onclick = () => { Z = 1; TX = 0; TY = 0; applyZoom(); };

// Mouse wheel zooms around the cursor.
stage.addEventListener('wheel', (e) => {
  if (!v.src) return;
  e.preventDefault();
  const k = e.deltaMode === 1 ? WHEEL_LINE_PX : 1;
  const f = toFrame(e);
  zoomAt(f.x, f.y, Z * Math.exp(-e.deltaY * k * WHEEL_SPEED));
}, { passive: false });


/* ---------- 7. Pointer handling on the video ---------- */
/* Pointer events cover mouse, pen and touch. One pointer draws, pans or drags
   a box depending on the tool. Two pointers (two fingers) pinch to zoom. */

const ptrs = new Map();    // pointers currently down: id -> {x, y}
let gesture = null;        // pinch in progress: starting distance, zoom, pan and midpoint
let panning = null;        // Move tool drag in progress

c.addEventListener('pointerdown', (e) => {
  if (!v.src) return;
  c.setPointerCapture(e.pointerId);
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });

  // Second finger down: cancel anything in progress and start a pinch.
  if (ptrs.size === 2) {
    current = null; boxDrag = null; panning = null;
    const [a, b] = [...ptrs.values()];
    const mid = toFrame({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 });
    gesture = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: Z, tx: TX, ty: TY, mid };
    redraw();
    return;
  }
  if (ptrs.size > 2) return;

  // One pointer: act according to the selected tool.
  const p = pos(e);
  // Move tool, or the right mouse button with any tool, drags the zoomed picture around.
  if (tool === 'move' || e.button === 2) panning = { x: e.clientX, y: e.clientY, tx: TX, ty: TY };
  else if (tool === 'box') boxDrag = { a: p, b: p };
  else {
    current = newStroke(p);
    if (tool === 'line') current.pts.push(p);   // a line has a start and an end point
  }
  redraw();
});

c.addEventListener('pointermove', (e) => {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });

  // Pinch: zoom by the change in finger distance, keeping the midpoint in place.
  if (gesture && ptrs.size === 2) {
    const [a, b] = [...ptrs.values()];
    const z2 = Math.max(1, Math.min(MAX_ZOOM, gesture.z * (Math.hypot(a.x - b.x, a.y - b.y) / gesture.d)));
    const m = toFrame({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 });
    const ux = (gesture.mid.x - gesture.tx) / gesture.z;
    const uy = (gesture.mid.y - gesture.ty) / gesture.z;
    TX = m.x - ux * z2;
    TY = m.y - uy * z2;
    Z = z2;
    applyZoom();
    return;
  }
  if (ptrs.size > 1) return;

  if (panning) {                       // Move tool: drag the picture
    const r = frame.getBoundingClientRect();
    TX = panning.tx + (e.clientX - panning.x) / r.width;
    TY = panning.ty + (e.clientY - panning.y) / r.height;
    applyZoom();
  } else if (boxDrag) {                // Box tool: stretch the rectangle
    boxDrag.b = pos(e);
    redraw();
  } else if (current) {                // Pen: add a point. Line: move the end point.
    const p = pos(e);
    if (tool === 'line') current.pts[1] = p; else current.pts.push(p);
    redraw();
  }
});

// Finger or mouse released: finish the stroke or open the zoom window for the box.
function endPointer(e) {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.delete(e.pointerId);
  if (ptrs.size < 2) gesture = null;
  if (ptrs.size > 0) return;
  panning = null;
  if (current) { strokes.push(current); current = null; }
  if (boxDrag) {
    const r = rectOf(boxDrag.a, boxDrag.b);
    boxDrag = null;
    if (r.w > 0.02 && r.h > 0.02) openZoomBox(r);    // ignore accidental tiny boxes
  }
  redraw();
}
c.addEventListener('contextmenu', (e) => e.preventDefault());   // right button is used for panning, so no menu
c.addEventListener('pointerup', endPointer);
c.addEventListener('pointercancel', endPointer);

// Start a stroke at point p using the current color, thickness, spacing and style.
function newStroke(p) {
  return {
    color: $('color').value,
    size: numField($('size')) / 1000,     // thickness 1 to 50 -> fraction of the video width
    gap: numField($('gap')),
    style: $('style').value,
    pts: [p],
  };
}


/* ---------- 8. Number boxes (Thickness, Spacing) and tool buttons ---------- */
/* Each box is a text field you can type in, plus a button that opens a list of
   common values. [min, max, default] for each: */

const LIMITS = { size: [1, 50, 6], gap: [1, 20, 3] };

// Read a number box as a whole number inside its limits. Bad input (letters,
// blank) falls back to the last good value. Also remembers the value.
function numField(el) {
  const [min, max, def] = LIMITS[el.id];
  let n = parseInt(el.value, 10);
  if (isNaN(n)) n = parseInt(el.dataset.prev, 10);
  if (isNaN(n)) n = def;
  n = Math.min(max, Math.max(min, n));
  el.dataset.prev = n;
  return n;
}

// Close any open Thickness / Spacing dropdown list.
const closeCombos = () =>
  document.querySelectorAll('.combo.open').forEach((x) => x.classList.remove('open'));

['size', 'gap'].forEach((id) => {
  const el = $(id);
  const box = el.parentElement;
  // The arrow button opens or closes the list of common values.
  box.querySelector('.cbtn').onclick = () => {
    const wasOpen = box.classList.contains('open');
    closeCombos();
    if (!wasOpen) box.classList.add('open');
  };
  // Clicking a value fills the field.
  box.querySelectorAll('.clist button').forEach((b) => {
    b.onclick = () => { el.value = b.dataset.v; numField(el); closeCombos(); };
  });
  el.addEventListener('focus', () => { el.select(); });             // typing replaces the old number
  el.addEventListener('blur', () => { el.value = numField(el); });  // tidy up what was typed
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { el.blur(); closeCombos(); }
    e.stopPropagation();                                            // keep typing from triggering shortcuts
  });
});
// Clicking anywhere else closes an open list.
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.combo')) closeCombos(); });

// Undo removes the last stroke; Clear removes them all (on the video the switch is set to).
function undo() {
  if (active === 1) { window.second.undo(); return; }      // the toolbox follows the Video 1 / Video 2 switch
  strokes.pop();
  redraw();
}
$('undo').onclick = undo;
$('clear').onclick = () => {
  if (active === 1) { window.second.clear(); return; }
  strokes = [];
  redraw();
};

// Choose the active tool and update the buttons and cursors.
function setTool(t) {
  tool = t;
  ['pen', 'line', 'move', 'box'].forEach((n) => $('t' + n).classList.toggle('on', n === t));
  c.style.cursor = t === 'move' ? 'grab' : 'crosshair';
  zc.style.cursor = (t === 'pen' || t === 'line') ? 'crosshair' : 'grab';
  $('tname').textContent = { pen: 'Pen', line: 'Line', move: 'Move', box: 'Box' }[t];   // shown in the phone menu bar
}
['pen', 'line', 'move', 'box'].forEach((n) => { $('t' + n).onclick = () => setTool(n); });


/* ---------- 9. Zoom window (pop-out) ---------- */
/* A floating window made with the Box tool. It shows a magnified part of the
   video live, with all drawings, and you can draw on it too.
   zb = window position and size in screen pixels.
   zs = what it shows: centre (cx, cy) as 0 to 1 of the video, and s = window
        pixels per video width (bigger s = more zoomed in). */

const zbox = $('zbox');
const zc = $('zc');                    // the window's canvas
const zctx = zc.getContext('2d');
let zopen = false;                     // is the window showing?
let zlooping = false;                  // is the repaint loop running?
let zb = { x: 0, y: 0, w: 0, h: 0 };
let zs = { cx: 0.5, cy: 0.5, s: 1 };

const aspect = () => (v.videoWidth || 16) / (v.videoHeight || 9);   // video width / height
const docW = () => document.documentElement.clientWidth;
const docH = () => document.documentElement.clientHeight;

// Put the window where zb says, kept inside the screen and above a minimum size.
// Positions are written in vw/dvh units so they scale with the screen.
function applyBox() {
  zb.w = Math.min(Math.max(zb.w, 260), docW());
  zb.h = Math.min(Math.max(zb.h, 150), docH());
  zb.x = Math.min(Math.max(zb.x, 0), docW() - zb.w);
  zb.y = Math.min(Math.max(zb.y, 0), docH() - zb.h);
  zbox.style.left = (zb.x / docW() * 100) + 'vw';
  zbox.style.top = (zb.y / docH() * 100) + 'dvh';
  zbox.style.width = (zb.w / docW() * 100) + 'vw';
  zbox.style.height = (zb.h / docH() * 100) + 'dvh';
}

// Keep the zoom window's view inside the video (not zoomed out past the whole
// picture, not more than 20 times that, and not panned off the edge).
function clampView() {
  const W = zc.clientWidth || 1, H = zc.clientHeight || 1, a = aspect();
  const minS = Math.max(W, H * a);
  zs.s = Math.min(Math.max(zs.s, minS), minS * 20);
  const sw = W / zs.s, sh = H * a / zs.s;      // visible part of the video, 0 to 1
  zs.cx = Math.min(Math.max(zs.cx, sw / 2), 1 - sw / 2);
  zs.cy = Math.min(Math.max(zs.cy, sh / 2), 1 - sh / 2);
}

// The part of the video the window shows now, as {x, y, w, h} in 0 to 1 units.
function zVisible() {
  const W = zc.clientWidth || 1, H = zc.clientHeight || 1, a = aspect();
  const sw = W / zs.s, sh = H * a / zs.s;
  return { x: zs.cx - sw / 2, y: zs.cy - sh / 2, w: sw, h: sh };
}

// Zoom the window to scale s2, keeping the point under (mx, my) in place.
function zoomBoxAt(mx, my, s2) {
  const W = zc.clientWidth || 1, H = zc.clientHeight || 1, a = aspect();
  const r = zVisible();
  const px = r.x + mx / W * r.w, py = r.y + my / H * r.h;   // video point under the cursor
  zs.s = s2;
  clampView();
  const sw = W / zs.s, sh = H * a / zs.s;
  zs.cx = px - (mx / W) * sw + sw / 2;
  zs.cy = py - (my / H) * sh + sh / 2;
  clampView();
  redraw();
}

// Paint the video part r plus all strokes onto any canvas. Used by the zoom
// window and by Save picture, so both look the same.
function renderView(cx, W, H, r) {
  cx.fillStyle = '#000';
  cx.fillRect(0, 0, W, H);
  try {
    cx.drawImage(v, r.x * v.videoWidth, r.y * v.videoHeight,
                 r.w * v.videoWidth, r.h * v.videoHeight, 0, 0, W, H);
  } catch (err) { /* the video is not ready yet */ }
  strokes.forEach((s) => drawStrokeOn(cx, s, W, H, r.x, r.y, r.w, r.h));
  if (current) drawStrokeOn(cx, current, W, H, r.x, r.y, r.w, r.h);
}
// Paint one frame of the zoom window (only while it is open and a video is loaded).
function drawZoom() {
  if (!zopen || !v.videoWidth || !zc.width || !zc.height) return;
  renderView(zctx, zc.width, zc.height, zVisible());
}

// Repaint the window about 60 times a second while open, so it follows the playing video.
function zloop() {
  if (!zopen) { zlooping = false; return; }
  drawZoom();
  requestAnimationFrame(zloop);
}

// Keep the window canvas sharp when the window is resized.
new ResizeObserver(() => {
  const dpr = window.devicePixelRatio || 1;
  zc.width = Math.max(1, Math.round(zc.clientWidth * dpr));
  zc.height = Math.max(1, Math.round(zc.clientHeight * dpr));
  if (zopen) { clampView(); redraw(); }
}).observe(zc);

// Open the window showing rectangle r (0 to 1 video units) chosen with the Box tool.
function openZoomBox(r) {
  const a = aspect(), vw = docW(), vh = docH();
  let W = Math.min(vw * 0.9, 700), H = W * r.h / (r.w * a);   // size the window to the box's shape
  if (H > vh * 0.5) { H = vh * 0.5; W = H * r.w * a / r.h; }
  zb = { w: W, h: H + 48, x: (vw - W) / 2, y: 16 };           // +48 leaves room for the title bar
  zopen = true;
  zbox.style.display = 'flex';
  applyBox();
  zs.cx = r.x + r.w / 2;
  zs.cy = r.y + r.h / 2;
  zs.s = zc.clientWidth / r.w;
  clampView();
  redraw();
  if (!zlooping) { zlooping = true; requestAnimationFrame(zloop); }
}
// Close the zoom window and repaint the main view.
function closeZoomBox() {
  zopen = false;
  zbox.style.display = 'none';
  redraw();
}
$('zclose').onclick = closeZoomBox;
$('zin').onclick = () => zoomBoxAt(zc.clientWidth / 2, zc.clientHeight / 2, zs.s * ZOOM_STEP);
$('zout').onclick = () => zoomBoxAt(zc.clientWidth / 2, zc.clientHeight / 2, zs.s / ZOOM_STEP);

// Move the window by dragging its title bar.
(function () {
  let d = null;
  const bar = $('zbar');
  bar.addEventListener('pointerdown', (e) => {
    if (e.target.tagName === 'BUTTON') return;
    bar.setPointerCapture(e.pointerId);
    d = { x: e.clientX, y: e.clientY, bx: zb.x, by: zb.y };
  });
  bar.addEventListener('pointermove', (e) => {
    if (!d) return;
    zb.x = d.bx + e.clientX - d.x;
    zb.y = d.by + e.clientY - d.y;
    applyBox();
  });
  ['pointerup', 'pointercancel'].forEach((ev) => bar.addEventListener(ev, () => { d = null; }));
})();

// Resize the window by dragging its bottom-right corner.
(function () {
  let d = null;
  const grip = $('zgrip');
  grip.addEventListener('pointerdown', (e) => {
    grip.setPointerCapture(e.pointerId);
    d = { x: e.clientX, y: e.clientY, w: zb.w, h: zb.h };
  });
  grip.addEventListener('pointermove', (e) => {
    if (!d) return;
    zb.w = d.w + e.clientX - d.x;
    zb.h = d.h + e.clientY - d.y;
    applyBox();
  });
  ['pointerup', 'pointercancel'].forEach((ev) => grip.addEventListener(ev, () => { d = null; }));
})();

// Inside the window: Pen/Line draw, Move/Box drag to pan, wheel or pinch to zoom.
(function () {
  const pts = new Map();       // pointers down inside the window
  let g = null;                // pinch in progress
  let drawing = false;         // a stroke is being drawn in the window
  zc.style.cursor = 'crosshair';

  // Position inside the window canvas, in window pixels.
  const local = (x, y) => { const r = zc.getBoundingClientRect(); return [x - r.left, y - r.top]; };
  // Window position -> position on the video (0 to 1).
  const srcPos = (e) => {
    const m = local(e.clientX, e.clientY), r = zVisible();
    return [clamp01(r.x + m[0] / (zc.clientWidth || 1) * r.w),
            clamp01(r.y + m[1] / (zc.clientHeight || 1) * r.h)];
  };

  zc.addEventListener('pointerdown', (e) => {
    zc.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) {                              // second finger: stop drawing, start pinch
      drawing = false;
      current = null;
      const [a, b] = [...pts.values()];
      g = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, s: zs.s };
      redraw();
      return;
    }
    if (pts.size === 1 && e.button !== 2 && (tool === 'pen' || tool === 'line')) {   // right button pans instead
      const p = srcPos(e);
      drawing = true;
      current = newStroke(p);
      if (tool === 'line') current.pts.push(p);
      redraw();
    }
  });

  zc.addEventListener('pointermove', (e) => {
    const prev = pts.get(e.pointerId);
    if (!prev) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2 && g) {                         // pinch zoom
      const [a, b] = [...pts.values()];
      const m = local((a.x + b.x) / 2, (a.y + b.y) / 2);
      zoomBoxAt(m[0], m[1], g.s * Math.hypot(a.x - b.x, a.y - b.y) / g.d);
    } else if (pts.size === 1) {
      if (drawing) {
        if (!current) return;
        const p = srcPos(e);
        if (tool === 'line') current.pts[1] = p; else current.pts.push(p);
        redraw();
      } else {                                         // not drawing: drag to pan
        const a = aspect();
        zs.cx -= (e.clientX - prev.x) / zs.s;
        zs.cy -= (e.clientY - prev.y) * a / zs.s;
        clampView();
        redraw();
      }
    }
  });

  // Finger or mouse released: end the drag or pinch.
  const up = (e) => {
    if (!pts.delete(e.pointerId)) return;
    if (pts.size < 2) g = null;
    if (pts.size === 0 && drawing) {
      if (current) { strokes.push(current); current = null; }
      drawing = false;
      redraw();
    }
  };
  zc.addEventListener('contextmenu', (e) => e.preventDefault());   // right button is used for panning, so no menu
  zc.addEventListener('pointerup', up);
  zc.addEventListener('pointercancel', up);

  zc.addEventListener('wheel', (e) => {
    e.preventDefault();
    const m = local(e.clientX, e.clientY);
    const k = e.deltaMode === 1 ? WHEEL_LINE_PX : 1;
    zoomBoxAt(m[0], m[1], zs.s * Math.exp(-e.deltaY * k * WHEEL_SPEED));
  }, { passive: false });
})();


/* ---------- 10. Save picture ---------- */
// Save the current frame, with drawings, as a PNG. If zoomed is true, save
// what the zoom window shows instead of the whole frame.
function savePicture(zoomed) {
  if (!v.src || !v.videoWidth) return;
  let W, H, r;
  if (zoomed) {
    r = zVisible();
    W = Math.max(Math.round(r.w * v.videoWidth), zc.width);   // at least the video's own detail
    H = Math.round(W * zc.height / zc.width);
  } else {
    r = { x: 0, y: 0, w: 1, h: 1 };
    W = v.videoWidth;
    H = v.videoHeight;
  }
  const out = document.createElement('canvas');               // a hidden canvas just for the picture
  out.width = W;
  out.height = H;
  renderView(out.getContext('2d'), W, H, r);

  // File name shows the time and frame, e.g. swing-0m01s-frame-30.png
  const t = v.currentTime;
  const name = 'swing-' + Math.floor(t / 60) + 'm' + String(Math.floor(t % 60)).padStart(2, '0') +
    's-frame-' + Math.floor(t * fpsOf(0) + 0.0001) + (zoomed ? '-zoom' : '') + '.png';

  out.toBlob((blob) => {
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }, 'image/png');
}
$('save').onclick = () => savePicture(false);
$('zsave').onclick = () => savePicture(true);


/* ---------- 11. Toolbox, help window and service worker ---------- */

const phone = window.matchMedia('(max-width: 60em)');   // true on narrow screens, where the toolbox is a menu

// Help window: the ? button opens it; Close, Esc or a click on the backdrop closes it.
const helpWrap = $('helpwrap');
$('helpbtn').onclick = () => helpWrap.classList.add('open');
$('helpclose').onclick = () => helpWrap.classList.remove('open');
helpWrap.addEventListener('pointerdown', (e) => { if (e.target === helpWrap) helpWrap.classList.remove('open'); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') helpWrap.classList.remove('open'); });

// On phones the "Tools" button shows or hides the tool list.
$('ttoggle').onclick = () => $('toolbox').classList.toggle('open');

// On wide screens the toolbox can be dragged by its title bar.
(function () {
  const box = $('toolbox'), bar = $('tbar');
  let d = null;
  bar.addEventListener('pointerdown', (e) => {
    if (phone.matches || e.target.tagName === 'BUTTON') return;   // no dragging on phones or from buttons
    bar.setPointerCapture(e.pointerId);
    const r = box.getBoundingClientRect();
    d = { x: e.clientX, y: e.clientY, bx: r.left, by: r.top, w: r.width };
  });
  bar.addEventListener('pointermove', (e) => {
    if (!d) return;
    const x = Math.min(Math.max(d.bx + e.clientX - d.x, 0), docW() - d.w);
    const y = Math.min(Math.max(d.by + e.clientY - d.y, 0), docH() - 48);   // keep the title bar reachable
    box.style.left = (x / docW() * 100) + 'vw';
    box.style.top = (y / docH() * 100) + 'dvh';
  });
  ['pointerup', 'pointercancel'].forEach((ev) => bar.addEventListener(ev, () => { d = null; }));
})();

// Offline support: the service worker (sw.js) caches the app files so it can
// open without a connection. Only works when served over http(s), not from a file.
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
