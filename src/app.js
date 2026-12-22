import { FilesetResolver, PoseLandmarker } from '../vendor/tasks-vision/vision_bundle.mjs';
import { CONE_COLOURS } from './cones.js';
import { SlideJudge } from './judge.js';

const $ = (id) => document.getElementById(id);
const video = $('video');
const frame = document.createElement('canvas'); // the picture being judged, for the pose model
const frameCtx = frame.getContext('2d');
const canvas = document.createElement('canvas'); // the same picture, smaller, for finding the cones
const ctx = canvas.getContext('2d', { willReadFrequently: true });

const NEW_RUN_MS = 5000; // live camera: a slide this long after the last one belongs to the next run

let pose = null, judge = null, run = 0;
let poseClock = 0; // the pose model needs a clock that only moves forward, across videos too

const say = (text) => { $('status').textContent = text; };

async function loadPose() {
  const vision = await FilesetResolver.forVisionTasks(new URL('../vendor/tasks-vision/wasm', import.meta.url).href);
  const options = (delegate) => ({
    baseOptions: { modelAssetPath: new URL('../models/pose_landmarker_full.task', import.meta.url).href, delegate },
    runningMode: 'VIDEO', numPoses: 1,
  });
  try { pose = await PoseLandmarker.createFromOptions(vision, options('GPU')); }
  catch { pose = await PoseLandmarker.createFromOptions(vision, options('CPU')); }
}

// ---------------- what the judge sees ----------------
function show(current) {
  let slides = judge?.results ?? [];
  if (video.srcObject && slides.length) {
    const latest = current ? performance.now() : slides.at(-1).end;
    slides = slides.filter((s, i) => (slides[i + 1]?.start ?? latest) - s.end < NEW_RUN_MS && latest - s.end < NEW_RUN_MS * 2);
  }
  $('results').replaceChildren(...[...slides, ...(current ? [current] : [])].map((s) => {
    const row = document.createElement('div'), name = document.createElement('span'), metres = document.createElement('span');
    row.className = 'slide'; metres.className = 'metres';
    name.textContent = s.name; metres.textContent = `~${Math.round(s.metres * 2) / 2} ม.`; // to the nearest half metre: the cones do not give more
    row.append(name, metres);
    return row;
  }));
}

// ---------------- one frame ----------------
function setUpJudge() {
  const short = Math.min(video.videoWidth, video.videoHeight);
  for (const [c, size] of [[frame, Math.min(720, short)], [canvas, CONE_COLOURS.analysisWidth]]) {
    c.width = Math.round((video.videoWidth * size) / short); c.height = Math.round((video.videoHeight * size) / short);
  }
  judge = new SlideJudge(canvas.width, canvas.height);
}

function detect() {
  // Copy the picture first: the video keeps playing during detection, and body and cones must come from one picture.
  frameCtx.drawImage(video, 0, 0, frame.width, frame.height);
  poseClock = Math.max(poseClock + 1, Math.round(performance.now()));
  return pose.detectForVideo(frame, poseClock).landmarks?.[0] ?? null;
}

function processFrame(t) {
  const landmarks = detect();
  ctx.drawImage(frame, 0, 0, canvas.width, canvas.height);
  const current = judge.update(t, landmarks, ctx.getImageData(0, 0, canvas.width, canvas.height).data);
  show(current);
  say(judge.tooSlow ? 'เครื่องประมวลผลไม่ทัน ถ่ายเป็นวิดีโอแล้วกดเปิดวิดีโอแทน' : !landmarks ? 'ไม่พบผู้เล่น' : !judge.conesSeen ? 'ไม่เห็นโคน วัดระยะไม่ได้' : '');
}

// Calls back once for every new picture the video shows.
function onNextFrame(fn) {
  if (video.requestVideoFrameCallback) video.requestVideoFrameCallback((now, info) => fn(info.mediaTime * 1000));
  else requestAnimationFrame(() => fn(video.currentTime * 1000));
}

// ---------------- sources ----------------
function stop() {
  run++;
  video.pause();
  video.srcObject?.getTracks().forEach((t) => t.stop());
  video.srcObject = null;
  if (video.src) { URL.revokeObjectURL(video.src); video.removeAttribute('src'); }
  judge = null; show(null); say('');
}

const loaded = () => new Promise((ok, no) => {
  if (video.readyState >= 2) { ok(); return; }
  video.onloadeddata = ok;
  video.onerror = () => no(new Error('เปิดวิดีโอนี้ไม่ได้'));
});

async function useCamera() {
  stop();
  const me = run;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720, frameRate: { ideal: 60 }, facingMode: 'environment' }, audio: false });
    if (me !== run) { stream.getTracks().forEach((t) => t.stop()); return; }
    video.srcObject = stream;
    video.playbackRate = 1;
    await video.play();
    await loaded();
  } catch { if (me === run) say('เปิดกล้องไม่ได้'); return; }
  setUpJudge();
  const step = () => {
    if (me !== run) return;
    // Turning the phone changes the picture's shape: start measuring again.
    if ((canvas.width > canvas.height) !== (video.videoWidth > video.videoHeight)) setUpJudge();
    processFrame(performance.now());
    onNextFrame(step);
  };
  step();
}

async function useFile(file) {
  stop();
  const me = run;
  video.src = URL.createObjectURL(file);
  say('กำลังวิเคราะห์…');
  try {
    video.load();
    await loaded();
    if (me !== run) return;
    setUpJudge();
    // A slide lasts about a second, so no frame may be missed: play the clip only as fast as this device can analyse it.
    detect(); // the first call also warms the model up
    const t0 = performance.now(); detect(); detect();
    let cost = (performance.now() - t0) / 2 + 15;
    const pace = () => { video.playbackRate = Math.max(0.1, Math.min(1, 33 / (cost * 1.5))); };
    pace();
    let last = -1;
    const step = (t) => {
      if (me !== run) return;
      if (t > last) {
        last = t;
        const began = performance.now();
        processFrame(t);
        cost = cost * 0.8 + (performance.now() - began) * 0.2;
        pace();
      }
      if (!video.ended) onNextFrame(step);
    };
    video.onended = () => {
      if (me !== run) return;
      judge.finish();
      show(null);
      say(judge.results.length ? '' : 'ไม่พบท่าสไลด์');
    };
    onNextFrame(step);
    await video.play();
  } catch (e) { if (me === run) say(e.message); }
}

$('camera').onclick = useCamera;
$('open').onclick = () => $('file').click();
$('file').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) useFile(f); };

loadPose()
  .then(() => { say(''); $('camera').disabled = $('open').disabled = false; })
  .catch(() => say('โหลดแอปไม่สำเร็จ ลองเปิดใหม่อีกครั้ง'));

try { localStorage.removeItem('slalom-judge-config-v1'); } catch { /* settings of the old slalom version */ }

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register(new URL('../sw.js', import.meta.url)).catch(() => { /* works online without it */ });
}

// For checks from the console and the automated browser test.
window.slideJudge = { get judge() { return judge; } };
