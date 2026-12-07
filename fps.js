/* ============================================================================
   Coach's Film - frame rate detection
   Browsers do not tell us a video's frame rate, so we measure it: play the
   video briefly and record the time of about 30 shown frames. The typical gap
   between frames gives the rate, which we match to the closest value in the
   fps list. Browsers without requestVideoFrameCallback cannot do this, so the
   user picks the rate by hand.

   Works for either video (0 = Video 1, 1 = Video 2). Loaded after app.js and
   uses its shared pieces: $, players, active, updateTime.
   ========================================================================== */

let collecting = false;      // currently recording frame times
let pendingDetect = false;   // waiting for the user to press Play (browser blocked autoplay)
let samples = [];            // recorded frame times, in seconds
let autoRun = false;         // true if the check started on its own (so we pause afterwards)
let detectIdx = 0;           // which video is being checked: 0 or 1

const detectVideo = () => players[detectIdx].video;

// Show the message bar. If value is given, show a button to apply that rate.
// Messages about Video 2 start with "Video 2:" so it is clear which video they mean.
function showFpsBar(msg, value) {
  $('fpsmsg').textContent = (detectIdx === 1 ? 'Video 2: ' : '') + msg;
  $('fpsuse').style.display = value ? '' : 'none';
  if (value) {
    $('fpsuse').textContent = 'Use ' + value + ' fps';
    $('fpsuse').dataset.fps = value;
  }
  $('fpsbar').style.display = 'flex';
}
// Hide the message bar (also used by the Dismiss button).
function hideFpsBar() { $('fpsbar').style.display = 'none'; }
$('fpsno').onclick = hideFpsBar;

// Apply the suggested rate to the video that was checked.
$('fpsuse').onclick = () => {
  players[detectIdx].fps = $('fpsuse').dataset.fps;
  if (detectIdx === active) $('fps').value = players[detectIdx].fps;
  updateTime();
  hideFpsBar();
};

// Stop any check in progress (used when a video is removed).
function cancelDetect() {
  collecting = false;
  pendingDetect = false;
}

// Start a measurement for a newly loaded video (idx 0 or 1).
function detectFps(idx) {
  detectIdx = idx;
  const vid = detectVideo();
  if (!('requestVideoFrameCallback' in HTMLVideoElement.prototype)) {
    showFpsBar('Cannot detect the frame rate in this browser. Pick it from the fps list.', 0);
    return;
  }
  showFpsBar('Checking the frame rate...', 0);
  vid.muted = true;
  const p = vid.play();
  if (p && p.catch) {
    // Autoplay was blocked: wait for the user to press Play.
    p.catch(() => {
      pendingDetect = true;
      showFpsBar('Press Play once and I will check the frame rate.', 0);
    });
  }
  startCollect(true);
}

// Record the time of each frame the browser shows (stops after 30 frames or 3 seconds).
function startCollect(auto) {
  const vid = detectVideo();
  collecting = true;
  autoRun = auto;
  samples = [];
  // Called by the browser for each frame actually shown; meta.mediaTime is that frame's time.
  const onFrame = (_now, meta) => {
    if (!collecting) return;
    samples.push(meta.mediaTime);
    if (samples.length >= 30) finishCollect();
    else vid.requestVideoFrameCallback(onFrame);
  };
  vid.requestVideoFrameCallback(onFrame);
  const src = vid.src;
  setTimeout(() => {
    if (collecting && vid.src === src && samples.length) finishCollect();
  }, 3000);
}

// If the check was waiting for Play, start it now.
players.forEach((p) => {
  p.video.addEventListener('play', () => {
    if (pendingDetect && p.video === detectVideo()) { pendingDetect = false; startCollect(false); }
  });
});

// Work out the frame rate from the recorded times and show the result.
function finishCollect() {
  const vid = detectVideo();
  collecting = false;
  if (autoRun) { vid.pause(); vid.currentTime = 0; }

  // Gaps between frames, ignoring duplicates (zero gaps).
  const gaps = [];
  for (let i = 1; i < samples.length; i++) {
    const g = samples[i] - samples[i - 1];
    if (g > 0.002) gaps.push(g);
  }
  if (gaps.length < 4) {
    showFpsBar('Could not tell the frame rate. Pick it from the fps list.', 0);
    return;
  }

  // Use a smaller-than-average gap (20th percentile) so stalled frames do not skew the result.
  gaps.sort((a, b) => a - b);
  const estimate = 1 / gaps[Math.floor(gaps.length * 0.2)];

  // Snap to the closest value in the fps list, if within 4 percent.
  let best = null;
  [...$('fps').options].forEach((o) => {
    const f = parseInt(o.value, 10);
    const close = Math.abs(f - estimate) / f < 0.04;
    if (close && (!best || Math.abs(f - estimate) < Math.abs(best - estimate))) best = f;
  });

  if (!best) {
    showFpsBar('Measured about ' + Math.round(estimate) + ' fps. Pick the closest one from the fps list.', 0);
  } else if (best >= 60) {
    // Slow-motion clips (120 or 240) often read as the screen's refresh rate, so warn.
    showFpsBar('Looks like ' + best + ' fps. Slow-motion clips (120 or 240) can read as ' + best +
      ' here, so check your phone camera setting.', best);
  } else {
    showFpsBar('Looks like ' + best + ' fps.', best);
  }
}
