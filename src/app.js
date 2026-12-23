import { FilesetResolver, PoseLandmarker } from '../vendor/tasks-vision/vision_bundle.mjs';
import { CONE_COLOURS } from './cones.js';
import { SlideJudge } from './judge.js';
import { RULEBOOK, rankOf } from './slides.js';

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
const metresText = (m) => `~${Math.round(m * 2) / 2} ม.`; // to the nearest half metre: the cones do not give more
const make = (tag, className, text = '') => Object.assign(document.createElement(tag), { className, textContent: text });

function row(name, slide) {
  const r = make('div', 'slide');
  r.append(name, make('span', 'rank', rankOf(slide.name)), make('span', 'metres', metresText(slide.metres)));
  return r;
}

// While measuring: plain text, replaced on every frame.
function showLive(current) {
  let slides = judge?.results ?? [];
  if (video.srcObject && slides.length) {
    const latest = current ? performance.now() : slides.at(-1).end;
    slides = slides.filter((s, i) => (slides[i + 1]?.start ?? latest) - s.end < NEW_RUN_MS && latest - s.end < NEW_RUN_MS * 2);
  }
  $('results').replaceChildren(...[...slides, ...(current ? [current] : [])].map((s) => row(make('span', 'name', guess(s)), s)));
}

const guess = (s) => (s.name ? s.name + (s.sure ? '' : ' ?') : 'ท่า ?');

// The name as a menu of every slide in the rulebook. The app's own guess comes first.
function nameMenu(slide) {
  const menu = make('select', 'name');
  menu.setAttribute('aria-label', 'ชื่อท่า');
  menu.append(new Option(guess(slide), ''));
  for (const [family, levels] of Object.entries(RULEBOOK)) {
    const group = document.createElement('optgroup');
    group.label = family;
    for (const [level, names] of Object.entries(levels)) for (const n of names) group.append(new Option(`${n} (${level})`, n));
    menu.append(group);
  }
  menu.onchange = () => {
    if (!menu.value) return;
    slide.name = menu.value; slide.sure = true;
    menu.options[0].text = slide.name; // without the level: the badge next to it shows that
    menu.parentElement.querySelector('.rank').textContent = rankOf(slide.name);
    menu.selectedIndex = 0;
  };
  return menu;
}

// ---------------- replay ----------------
const SPEEDS = [1, 0.5, 0.25];
let replay = null; // { end, rows: [{ slide, metres }], stopAt, speed }

function startReplay(end) {
  const rows = judge.results.map((slide) => {
    const again = make('button', 'again', '\u25B6\uFE0E'), r = row(nameMenu(slide), slide);
    again.setAttribute('aria-label', 'เล่นท่านี้ซ้ำ');
    again.onclick = () => playSlide(slide);
    r.prepend(again);
    return { slide, el: r, metres: r.querySelector('.metres') };
  });
  $('results').replaceChildren(...rows.map((r) => r.el));
  replay = { end, rows, stopAt: null, speed: replay?.speed ?? 1 };
  $('seek').max = end / 1000; $('seek').value = end / 1000;
  $('marks').replaceChildren(...rows.map(({ slide }) => {
    const m = document.createElement('span');
    m.style.left = `${(slide.start / end) * 100}%`; m.style.width = `${((slide.end - slide.start) / end) * 100}%`;
    return m;
  }));
  $('replay').hidden = false;
  setSpeed(replay.speed);
}

function setSpeed(v) {
  replay.speed = v; video.playbackRate = v;
  $('speed').textContent = { 1: '1×', 0.5: '½×', 0.25: '¼×' }[v];
}

const play = () => video.play().catch(() => { /* paused again before it began */ });

function playSlide(slide) {
  replay.stopAt = Math.min(replay.end, slide.end + 400);
  video.currentTime = Math.max(0, slide.start - 300) / 1000;
  play();
}

// Slides still to come show their full metres; the one being played counts up.
function drawReplay() {
  if (!replay) return;
  const t = video.currentTime * 1000;
  if (document.activeElement !== $('seek') || !video.paused) $('seek').value = t / 1000;
  for (const { slide, metres } of replay.rows) {
    const now = t < slide.start || t > slide.end ? null : slide.path.findLast((p) => p.t <= t);
    metres.textContent = metresText(now ? now.metres : slide.metres);
  }
  $('play').classList.toggle('playing', !video.paused);
  $('play').setAttribute('aria-label', video.paused ? 'เล่น' : 'หยุด');
  if (video.paused) return;
  if (replay.stopAt != null && t >= replay.stopAt) { replay.stopAt = null; video.pause(); }
  requestAnimationFrame(drawReplay);
}
for (const e of ['play', 'pause', 'seeked', 'ended']) video.addEventListener(e, drawReplay);

$('play').onclick = () => {
  replay.stopAt = null;
  if (!video.paused) { video.pause(); return; }
  if (video.ended || video.currentTime * 1000 >= replay.end - 50) video.currentTime = 0;
  play();
};
$('seek').oninput = () => { replay.stopAt = null; video.pause(); video.currentTime = Number($('seek').value); };
$('speed').onclick = () => setSpeed(SPEEDS[(SPEEDS.indexOf(replay.speed) + 1) % SPEEDS.length]);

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
  showLive(current);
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
  judge = null; replay = null; $('replay').hidden = true; $('noCones').close(); showLive(null); say('');
  recorder = null; $('camera').textContent = 'กล้อง';
}

const loaded = () => new Promise((ok, no) => {
  if (video.readyState >= 2) { ok(); return; }
  video.onloadeddata = ok;
  video.onerror = () => no(new Error('เปิดวิดีโอนี้ไม่ได้'));
});

// ---- the live camera is recorded, so the run can be replayed ----
const KEEP_MS = 60000; // a recording this long without any slide is thrown away and started again
let recorder = null; // { media, parts, began }

function record(stream) {
  recorder = null;
  if (!window.MediaRecorder) return;
  try {
    const media = new MediaRecorder(stream), mine = { media, parts: [], began: performance.now() };
    media.ondataavailable = (e) => { if (e.data.size) mine.parts.push(e.data); };
    media.start(1000);
    recorder = mine;
  } catch { /* this browser cannot record: live measuring still works */ }
}

function keepRecordingShort(stream) {
  if (!recorder || judge.active || performance.now() - recorder.began < KEEP_MS) return;
  if (judge.results.some((s) => s.end > recorder.began)) return;
  recorder.media.stop();
  record(stream);
}

// Stop the camera and open what it recorded, like a video file. It is measured again, this time without skipping frames.
function reviewCamera() {
  const mine = recorder;
  if (!mine) { stop(); return; }
  mine.media.onstop = () => { if (mine === recorder) useFile(new Blob(mine.parts, { type: mine.media.mimeType })); };
  mine.media.stop();
}

async function useCamera() {
  if (video.srcObject) { reviewCamera(); return; }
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
  record(video.srcObject);
  $('camera').textContent = recorder ? 'หยุดและดูซ้ำ' : 'หยุด';
  const step = () => {
    if (me !== run) return;
    // Turning the phone changes the picture's shape: start measuring again.
    if ((canvas.width > canvas.height) !== (video.videoWidth > video.videoHeight)) setUpJudge();
    processFrame(performance.now());
    keepRecordingShort(video.srcObject);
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
      if (me !== run || replay) return;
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
      if (me !== run || replay) return;
      judge.finish();
      startReplay(Math.max(last, video.currentTime * 1000));
      say(judge.results.length || !judge.ground.ready ? '' : 'ไม่พบท่าสไลด์');
      if (!judge.ground.ready) $('noCones').showModal();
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
window.slideJudge = { get judge() { return judge; }, get replay() { return replay; } };
