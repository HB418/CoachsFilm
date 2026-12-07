/* ============================================================================
   Coach's Film - Video 2 window (compare)
   A floating window that looks and works like the zoom window, but shows a
   SECOND video, so two throws can be viewed side by side. It is loaded after
   app.js and reuses its shared pieces: $, tool, setTool, players, active,
   setActive, setSpeed, fpsOf, newStroke, drawStrokeOn, fmt, updateTime, docW,
   docH, ZOOM_STEP, WHEEL_SPEED, WHEEL_LINE_PX, clamp01 and detectFps (fps.js).

   Like the zoom window, the picture is painted on a canvas, so the window can
   take any shape and show any part of the video. The bottom-bar controls (play,
   step, seek bar and so on) are NOT in this window: the Video 1 / Video 2
   switch in app.js points them at this video when it is selected.

   Sections:
     1. Setup and state
     2. Window: open, close, move, resize
     3. Loading and removing the second video
     4. View: what part of the video is shown, and painting it
     5. Mouse and touch: draw, Box to zoom, pan, pinch, wheel
     6. Save picture
     7. Link: make the two videos play, pause, step and seek together
     8. Hooks used by app.js
   Everything is wrapped in a function so its names cannot clash with app.js.
   ========================================================================== */

(function () {
  /* ---------- 1. Setup and state ---------- */

  const box = $('cbox');                 // the whole floating window
  const cv = $('cv');                    // the second <video> (hidden; used as the picture source)
  const cc = $('cc');                    // the canvas the picture is painted on
  const cctx = cc.getContext('2d');

  let strokes2 = [];                     // drawings on the second video
  let cur = null;                        // stroke being drawn right now
  let boxDrag = null;                    // rectangle being dragged with the Box tool
  let looping = false;                   // is the repaint loop running?

  // The view, same idea as the zoom window: centre (cx, cy) as 0 to 1 of the video,
  // and s = window pixels per video width (bigger = more zoomed in).
  let zs = { cx: 0.5, cy: 0.5, s: 1 };
  let rect = { x: 0, y: 0, w: 0, h: 0 };   // window position and size in screen pixels (w = 0: never opened)

  const BAR = 48;                        // height of the title bar, in pixels (3rem)
  const MIN_W = 260, MIN_H = 150;        // smallest window size, in pixels
  const MAX_FACTOR = 20;                 // most the picture can be zoomed beyond "just fills the window"

  const aspect = () => (cv.videoWidth || 16) / (cv.videoHeight || 9);   // video width / height


  /* ---------- 2. Window: open, close, move, resize ---------- */

  // Put the window where rect says, kept on screen and above the minimum size.
  // Written in vw/dvh units so it scales with the screen.
  function applyRect() {
    rect.w = Math.min(Math.max(rect.w, MIN_W), docW());
    rect.h = Math.min(Math.max(rect.h, MIN_H), docH());
    rect.x = Math.min(Math.max(rect.x, 0), docW() - rect.w);
    rect.y = Math.min(Math.max(rect.y, 0), docH() - rect.h);
    box.style.left = (rect.x / docW() * 100) + 'vw';
    box.style.top = (rect.y / docH() * 100) + 'dvh';
    box.style.width = (rect.w / docW() * 100) + 'vw';
    box.style.height = (rect.h / docH() * 100) + 'dvh';
  }

  const isOpen = () => box.style.display === 'flex';

  // Show the window (and the Video 1 / Video 2 switch) and start repainting it.
  function openWindow() {
    if (!rect.w) {                       // first time: an empty 16:9 window on the right side
      const w = Math.min(docW() * 0.45, 700);
      rect = { x: docW() - w - 16, y: 80, w, h: w * 9 / 16 + BAR };
    }
    box.style.display = 'flex';
    applyRect();
    $('vselbox').classList.add('show');  // the Video 1 / Video 2 switch is only needed now
    startLoop();
  }
  // Hide the window. It must never pause or move the main video, so Link is turned off first.
  function closeWindow() {
    setLinked(false);                    // closing must never pause or move the main video
    cv.pause();
    box.style.display = 'none';
    $('vselbox').classList.remove('show');
    setActive(0);                        // the controls go back to Video 1
  }
  $('compare').onclick = () => { if (isOpen()) closeWindow(); else openWindow(); };
  $('cclose').onclick = closeWindow;

  // Move the window by its title bar.
  (function () {
    let d = null;
    const bar = $('cbar');
    bar.addEventListener('pointerdown', (e) => {
      if (e.target.tagName === 'BUTTON') return;
      bar.setPointerCapture(e.pointerId);
      d = { x: e.clientX, y: e.clientY, bx: rect.x, by: rect.y };
    });
    bar.addEventListener('pointermove', (e) => {
      if (!d) return;
      rect.x = d.bx + e.clientX - d.x;
      rect.y = d.by + e.clientY - d.y;
      applyRect();
    });
    ['pointerup', 'pointercancel'].forEach((ev) => bar.addEventListener(ev, () => { d = null; }));
  })();

  // Resize the window by its bottom-right corner.
  (function () {
    let d = null;
    const grip = $('cgrip');
    grip.addEventListener('pointerdown', (e) => {
      grip.setPointerCapture(e.pointerId);
      d = { x: e.clientX, y: e.clientY, w: rect.w, h: rect.h };
    });
    grip.addEventListener('pointermove', (e) => {
      if (!d) return;
      rect.w = d.w + e.clientX - d.x;
      rect.h = d.h + e.clientY - d.y;
      applyRect();
    });
    ['pointerup', 'pointercancel'].forEach((ev) => grip.addEventListener(ev, () => { d = null; }));
  })();


  /* ---------- 3. Loading and removing the second video ---------- */

  // Show a chosen file in the window. Ignores anything that is not a video.
  function loadSecond(file) {
    if (!file || !file.type.startsWith('video/')) return;
    setLinked(false);
    if (cv.dataset.url) URL.revokeObjectURL(cv.dataset.url);   // free the previous video
    const url = URL.createObjectURL(file);                     // a local link; nothing is uploaded
    cv.dataset.url = url;
    cv.src = url;
    strokes2 = [];
    cur = null;
    boxDrag = null;
    players[1].fps = players[0].fps;                           // start with Video 1's frame rate
    if (active === 1) $('fps').value = players[1].fps;
    $('cempty').style.display = 'none';
  }
  $('file3').onchange = (e) => { loadSecond(e.target.files[0]); e.target.value = ''; };

  // Clear the second video and show the "Drop 2nd video here" message again.
  function removeSecond() {
    setLinked(false);
    cancelDetect();
    cv.pause();
    if (cv.dataset.url) URL.revokeObjectURL(cv.dataset.url);
    delete cv.dataset.url;
    cv.removeAttribute('src');
    cv.load();
    strokes2 = [];
    cur = null;
    boxDrag = null;
    $('cempty').style.display = 'flex';
    if (active === 1) { $('seek').value = 0; updateTime(); $('play').textContent = 'Play'; }
    updateLinkButton();
  }

  // Dropping a file on this window loads it here. stopPropagation keeps the page-wide
  // drop handler in app.js from also loading it into Video 1.
  box.addEventListener('dragover', (e) => {
    e.preventDefault();
    $('cempty').classList.add('over');
  });
  box.addEventListener('dragleave', () => $('cempty').classList.remove('over'));
  box.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    $('cempty').classList.remove('over');
    loadSecond(e.dataTransfer.files[0]);
  });

  // When the video's details are known: shape the window to the video, then check its frame rate.
  cv.addEventListener('loadedmetadata', () => {
    cv.playbackRate = parseFloat(players[1].speed);
    cv.currentTime = 0;
    showArea({ x: 0, y: 0, w: 1, h: 1 }, true);
    updateLinkButton();
    detectFps(1);
    if (active === 1) updateTime();
  });


  /* ---------- 4. View: what part of the video is shown, and painting it ---------- */

  // The part of the video the window shows now, as {x, y, w, h} in 0 to 1 units.
  // It can reach past 0 and 1 when the whole video is smaller than the window (black bars).
  function zVisible() {
    const W = cc.clientWidth || 1, H = cc.clientHeight || 1, a = aspect();
    const sw = W / zs.s, sh = H * a / zs.s;
    return { x: zs.cx - sw / 2, y: zs.cy - sh / 2, w: sw, h: sh };
  }

  // Keep the view sensible, exactly like the zoom window: never zoomed out so far that black
  // bars show, not zoomed in absurdly far, and not panned off the edge of the video.
  function clampView() {
    const W = cc.clientWidth || 1, H = cc.clientHeight || 1, a = aspect();
    const fill = Math.max(W, H * a);                    // scale at which the video just fills the window
    zs.s = Math.min(Math.max(zs.s, fill), fill * MAX_FACTOR);
    const sw = W / zs.s, sh = H * a / zs.s;             // visible part of the video, 0 to 1
    zs.cx = Math.min(Math.max(zs.cx, sw / 2), 1 - sw / 2);
    zs.cy = Math.min(Math.max(zs.cy, sh / 2), 1 - sh / 2);
  }

  // Zoom to scale s2, keeping the point under (mx, my) (window pixels) in place.
  function zoomBoxAt(mx, my, s2) {
    const W = cc.clientWidth || 1, H = cc.clientHeight || 1, a = aspect();
    const r = zVisible();
    const px = r.x + mx / W * r.w, py = r.y + my / H * r.h;   // video point under the cursor
    zs.s = s2;
    clampView();
    const sw = W / zs.s, sh = H * a / zs.s;
    zs.cx = px - (mx / W) * sw + sw / 2;
    zs.cy = py - (my / H) * sh + sh / 2;
    clampView();
  }
  $('czin').onclick = () => zoomBoxAt(cc.clientWidth / 2, cc.clientHeight / 2, zs.s * ZOOM_STEP);
  $('czout').onclick = () => zoomBoxAt(cc.clientWidth / 2, cc.clientHeight / 2, zs.s / ZOOM_STEP);

  // Reshape the window to fit area r (0 to 1 video units) and show exactly that area, filling
  // the window. This is the same sizing the zoom window uses, so two windows made from the
  // same kind of selection come out the same shape. full = true for the whole video.
  function showArea(r, full) {
    const a = aspect(), vw = docW(), vh = docH();
    let W = Math.min(vw * (full ? 0.45 : 0.9), 700);
    let H = W * r.h / (r.w * a);
    const maxH = vh * (full ? 0.6 : 0.5);
    if (H > maxH) { H = maxH; W = H * r.w * a / r.h; }
    // Below the smallest window size, scale up evenly so the shape of the selection is kept.
    const grow = Math.max(1, MIN_W / W, (MIN_H - BAR) / H);
    W *= grow;
    H *= grow;
    rect.w = W;
    rect.h = H + BAR;                                   // the title bar adds to the height
    applyRect();
    zs.cx = r.x + r.w / 2;
    zs.cy = r.y + r.h / 2;
    zs.s = cc.clientWidth / r.w;
    clampView();
  }

  // Paint video part r plus all strokes onto any canvas. Used by the window and by Save picture.
  function renderView(cx, W, H, r) {
    cx.fillStyle = '#000';
    cx.fillRect(0, 0, W, H);
    if (cv.videoWidth) {
      try {
        // Where the whole video lands on this canvas; anything outside simply is not drawn.
        cx.drawImage(cv, (0 - r.x) / r.w * W, (0 - r.y) / r.h * H, W / r.w, H / r.h);
      } catch (err) { /* the video is not ready yet */ }
    }
    strokes2.forEach((s) => drawStrokeOn(cx, s, W, H, r.x, r.y, r.w, r.h));
    if (cur) drawStrokeOn(cx, cur, W, H, r.x, r.y, r.w, r.h);
  }

  // Paint the window: the video, the drawings, and the dashed Box outline while it is dragged.
  function draw() {
    if (!cc.width || !cc.height) return;
    const r = zVisible();
    renderView(cctx, cc.width, cc.height, r);
    if (boxDrag) {
      const W = cc.width, H = cc.height;
      const x1 = (Math.min(boxDrag.a[0], boxDrag.b[0]) - r.x) / r.w * W;
      const y1 = (Math.min(boxDrag.a[1], boxDrag.b[1]) - r.y) / r.h * H;
      const bw = Math.abs(boxDrag.a[0] - boxDrag.b[0]) / r.w * W;
      const bh = Math.abs(boxDrag.a[1] - boxDrag.b[1]) / r.h * H;
      const unit = Math.max(2, W / 300);
      cctx.strokeStyle = '#ffffff';
      cctx.lineWidth = unit;
      cctx.setLineDash([unit * 4, unit * 3]);
      cctx.strokeRect(x1, y1, bw, bh);
      cctx.setLineDash([]);
    }
  }

  // Repaint about 60 times a second while open, so the window follows the playing video.
  function loop() {
    if (!isOpen()) { looping = false; return; }
    draw();
    requestAnimationFrame(loop);
  }
  // Start the repaint loop if it is not already running.
  function startLoop() {
    if (!looping) { looping = true; requestAnimationFrame(loop); }
  }

  // Keep the canvas sharp when the window is resized.
  new ResizeObserver(() => {
    const dpr = window.devicePixelRatio || 1;
    cc.width = Math.max(1, Math.round(cc.clientWidth * dpr));
    cc.height = Math.max(1, Math.round(cc.clientHeight * dpr));
    if (isOpen()) clampView();
  }).observe(cc);


  /* ---------- 5. Mouse and touch: draw, Box to zoom, pan, pinch, wheel ---------- */
  /* Pen and Line (from the toolbox) draw here. Box drags a rectangle and the window
     reshapes to show it. Move, or the right mouse button with any tool, drags to pan.
     Two fingers pinch to zoom, and the mouse wheel zooms around the cursor. */

  const pts = new Map();               // pointers down inside the window
  let pinch = null;                    // pinch in progress: starting finger distance and scale
  let drawing = false;                 // a stroke is being drawn
  const drawTool = () => tool === 'pen' || tool === 'line';

  // Position inside the canvas, in window pixels.
  const local = (x, y) => { const r = cc.getBoundingClientRect(); return [x - r.left, y - r.top]; };
  // Window position -> position on the video (0 to 1).
  const srcPos = (e) => {
    const m = local(e.clientX, e.clientY), r = zVisible();
    return [clamp01(r.x + m[0] / (cc.clientWidth || 1) * r.w),
            clamp01(r.y + m[1] / (cc.clientHeight || 1) * r.h)];
  };

  cc.addEventListener('pointerenter', () => { cc.style.cursor = tool === 'move' ? 'grab' : 'crosshair'; });
  cc.addEventListener('contextmenu', (e) => e.preventDefault());   // right button is used for panning, so no menu

  cc.addEventListener('pointerdown', (e) => {
    if (!cv.src) return;
    cc.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) {                              // second finger: cancel drawing, start pinch
      drawing = false;
      cur = null;
      boxDrag = null;
      const [a, b] = [...pts.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, s: zs.s };
      return;
    }
    if (pts.size !== 1) return;
    const right = e.button === 2;                      // right button pans, whatever the tool
    if (!right && drawTool()) {
      const p = srcPos(e);
      drawing = true;
      cur = newStroke(p);                              // uses the toolbox color, style, thickness, spacing
      if (tool === 'line') cur.pts.push(p);
    } else if (!right && tool === 'box') {
      const p = srcPos(e);
      boxDrag = { a: p, b: p };
    }
  });

  cc.addEventListener('pointermove', (e) => {
    const prev = pts.get(e.pointerId);
    if (!prev) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2 && pinch) {                     // pinch zoom around the midpoint
      const [a, b] = [...pts.values()];
      const m = local((a.x + b.x) / 2, (a.y + b.y) / 2);
      zoomBoxAt(m[0], m[1], pinch.s * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d);
    } else if (pts.size === 1) {
      if (drawing && cur) {                            // Pen: add a point. Line: move the end point.
        const p = srcPos(e);
        if (tool === 'line') cur.pts[1] = p; else cur.pts.push(p);
      } else if (boxDrag) {                            // Box: stretch the rectangle
        boxDrag.b = srcPos(e);
      } else {                                         // anything else: drag to pan
        zs.cx -= (e.clientX - prev.x) / zs.s;
        zs.cy -= (e.clientY - prev.y) * aspect() / zs.s;
        clampView();
      }
    }
  });

  // Finger or mouse released: finish the stroke, or reshape the window to the Box selection.
  function endPointer(e) {
    if (!pts.delete(e.pointerId)) return;
    if (pts.size < 2) pinch = null;
    if (pts.size > 0) return;
    if (cur) { strokes2.push(cur); cur = null; }
    drawing = false;
    if (boxDrag) {
      const r = {
        x: Math.min(boxDrag.a[0], boxDrag.b[0]), y: Math.min(boxDrag.a[1], boxDrag.b[1]),
        w: Math.abs(boxDrag.a[0] - boxDrag.b[0]), h: Math.abs(boxDrag.a[1] - boxDrag.b[1]),
      };
      boxDrag = null;
      if (r.w > 0.02 && r.h > 0.02) {                  // ignore accidental tiny boxes
        showArea(r, false);
        setTool('move');                               // so the next drag pans the picture
        cc.style.cursor = 'grab';
      }
    }
  }
  cc.addEventListener('pointerup', endPointer);
  cc.addEventListener('pointercancel', endPointer);

  cc.addEventListener('wheel', (e) => {
    if (!cv.src) return;
    e.preventDefault();
    const m = local(e.clientX, e.clientY);
    const k = e.deltaMode === 1 ? WHEEL_LINE_PX : 1;
    zoomBoxAt(m[0], m[1], zs.s * Math.exp(-e.deltaY * k * WHEEL_SPEED));
  }, { passive: false });


  /* ---------- 6. Save picture ---------- */
  // Save what the window shows right now (with drawings) as a PNG.
  $('csave').onclick = () => {
    if (!cv.src || !cv.videoWidth) return;
    const r = zVisible();
    const W = Math.max(Math.round(r.w * cv.videoWidth), cc.width);   // at least the video's own detail
    const H = Math.round(W * cc.height / cc.width);
    const out = document.createElement('canvas');                   // a hidden canvas just for the picture
    out.width = W;
    out.height = H;
    renderView(out.getContext('2d'), W, H, r);
    const t = cv.currentTime;
    const name = 'swing-video2-' + Math.floor(t / 60) + 'm' + String(Math.floor(t % 60)).padStart(2, '0') +
      's-frame-' + Math.floor(t * fpsOf(1) + 0.0001) + '.png';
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
  };


  /* ---------- 7. Link ---------- */
  /* When linked, whatever happens to one video (play, pause, seek or step, speed)
     is copied to the other. We listen to the videos' own events, so the bottom-bar
     controls and the keyboard shortcuts work without any change to app.js.
     The two videos are kept the same number of SECONDS apart (offset). A step of
     1 frame on a 30 fps video therefore moves a 60 fps partner by 2 frames, so
     both always show the same instant. While linked the Video 1 / Video 2 switch is
     locked, because the controls drive both. */

  let linked = false;                    // true while the two videos are locked together
  let offset = 0;                        // seconds: video 2 time minus video 1 time, when linked
  // Set when WE seek or play/pause a video, so that video's own event is not echoed back to the other one.
  let skipSeekMain = false, skipSeekSecond = false, skipPlayMain = false, skipPlaySecond = false;

  const linkBtn = $('link');

  // The Link button only works once both videos are loaded.
  function updateLinkButton() {
    linkBtn.disabled = !(v.src && cv.src && v.duration && cv.duration);
    if (linkBtn.disabled && linked) setLinked(false);
  }

  // Turn linking on or off. Turning it on remembers how far apart the videos are right now.
  function setLinked(on) {
    if (on === linked) return;
    if (on) {
      if (linkBtn.disabled) return;
      v.pause();
      cv.pause();
      offset = cv.currentTime - v.currentTime;
    }
    linked = on;
    linkBtn.textContent = on ? 'Link: On' : 'Link: Off';
    linkBtn.classList.toggle('on', on);
    $('vsel').disabled = on;             // the switch is locked while linked
  }
  linkBtn.onclick = () => setLinked(!linked);

  // Middle of the frame that time t falls in (same trick as stepping).
  const snap = (t, f) => (Math.floor(t * f + 0.0001) + 0.5) / f;
  const within = (t, video) => Math.max(0, Math.min(video.duration || 0, t));

  // Copy a seek (or step) from one video to the other.
  function mirrorSeek(from) {
    if (!linked) return;
    if (from === 'main') {
      if (skipSeekMain) { skipSeekMain = false; return; }
      const t = within(snap(v.currentTime + offset, fpsOf(1)), cv);
      if (Math.abs(cv.currentTime - t) > 0.0005) { skipSeekSecond = true; cv.currentTime = t; }
    } else {
      if (skipSeekSecond) { skipSeekSecond = false; return; }
      const t = within(snap(cv.currentTime - offset, fpsOf(0)), v);
      if (Math.abs(v.currentTime - t) > 0.0005) { skipSeekMain = true; v.currentTime = t; }
    }
  }
  v.addEventListener('seeked', () => mirrorSeek('main'));
  cv.addEventListener('seeked', () => mirrorSeek('second'));

  // Copy play and pause.
  function mirrorPlay(from, playing) {
    if (!linked) return;
    const target = from === 'main' ? cv : v;
    if (from === 'main') { if (skipPlayMain) { skipPlayMain = false; return; } }
    else if (skipPlaySecond) { skipPlaySecond = false; return; }
    if (playing && target.paused) {
      if (from === 'main') skipPlaySecond = true; else skipPlayMain = true;
      target.play().catch(() => { skipPlaySecond = false; skipPlayMain = false; });
    } else if (!playing && !target.paused) {
      if (from === 'main') skipPlaySecond = true; else skipPlayMain = true;
      target.pause();
    }
  }
  v.addEventListener('play', () => mirrorPlay('main', true));
  v.addEventListener('pause', () => mirrorPlay('main', false));
  cv.addEventListener('play', () => mirrorPlay('second', true));
  cv.addEventListener('pause', () => mirrorPlay('second', false));

  // Copy the speed (setSpeed also keeps the speed list in step).
  v.addEventListener('ratechange', () => {
    if (linked && cv.playbackRate !== v.playbackRate) setSpeed(1, v.playbackRate);
  });
  cv.addEventListener('ratechange', () => {
    if (linked && v.playbackRate !== cv.playbackRate) setSpeed(0, cv.playbackRate);
  });

  // While playing, the two decoders can slowly drift apart: pull video 2 back if it is off by over 0.15 seconds.
  v.addEventListener('timeupdate', () => {
    if (!linked || v.paused || cv.paused) return;
    const expected = within(v.currentTime + offset, cv);
    if (Math.abs(cv.currentTime - expected) > 0.15) { skipSeekSecond = true; cv.currentTime = expected; }
  });

  // A different video was loaded or removed: the old gap no longer means anything.
  [v, cv].forEach((video) => {
    video.addEventListener('loadedmetadata', updateLinkButton);
    video.addEventListener('emptied', () => { setLinked(false); updateLinkButton(); });
  });
  updateLinkButton();


  /* ---------- 8. Hooks used by app.js ---------- */
  // app.js calls these when the bottom bar or toolbox acts on Video 2.
  window.second = {
    load: loadSecond,
    remove: removeSecond,
    undo() { strokes2.pop(); },
    clear() { strokes2 = []; },
  };
})();
