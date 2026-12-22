// Run: npm test
// The clips are Chawis's four fast slides, stored as body points and cone boxes (no pictures).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SlideJudge } from '../src/judge.js';
import { GroundModel } from '../src/ground.js';
import { ConeTracker, detectCones } from '../src/cones.js';
import { nameSlide } from '../src/slides.js';

const clip = (n) => JSON.parse(fs.readFileSync(new URL(`./fixtures/fast-slide-${n}.json`, import.meta.url)));

const POINTS = [11, 12, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32]; // the pose points kept in the clips
const at = (n) => POINTS.indexOf(n);

function paint(width, height, boxes, colour = [90, 220, 40]) {
  const px = new Uint8ClampedArray(width * height * 4).fill(128);
  for (const [x, y, w, h] of boxes) for (let r = y; r < y + h; r++) for (let c = x; c < x + w; c++) px.set(colour, (r * width + c) * 4);
  return px;
}

function judge({ width, height, frames }, change = (f) => f) {
  const j = new SlideJudge(width, height), live = [];
  for (const f of frames.map(change)) {
    let body = null;
    if (f.body) { body = Array.from({ length: 33 }, () => ({ x: 0, y: 0 })); f.body.forEach(([x, y], i) => { body[POINTS[i]] = { x, y }; }); }
    live.push(j.update(f.t, body, paint(width, height, f.cones)));
  }
  j.finish();
  return { results: j.results, live };
}

// Frames read by eye from the video: the free leg leaves the floor, and it (or the skater) comes down.
const CLIPS = [
  { n: 8135, metres: [1.8, 2.5], up: 100, down: 600 },
  { n: 8136, metres: [2.0, 2.7], up: 300, down: 930 }, // ends in a fall
  { n: 8137, metres: [5.5, 6.5], up: 300, down: 1332 },
  { n: 8138, metres: [1.8, 2.4], up: 200, down: 667 },
];

for (const { n, metres, up, down } of CLIPS) {
  test(`IMG_${n} is one Fast Slide of ${metres.join(' to ')} m`, () => {
    const { results } = judge(clip(n));
    assert.deepEqual(results.map((r) => r.name), ['Fast Slide']);
    const [r] = results;
    assert.ok(r.metres >= metres[0] && r.metres <= metres[1], `${r.metres} m`);
    assert.ok(Math.abs(r.start - up) <= 70, `starts at ${r.start} ms`);
    assert.ok(Math.abs(r.end - down) <= 100, `ends at ${r.end} ms`);
  });
}

test('nothing counts while the free leg is down', () => {
  const { live, results } = judge(clip(8137), (f) => {
    // Put the free skate on the floor next to the sliding one.
    const b = f.body.map((p) => [...p]), [s, o] = b[at(27)][1] > b[at(28)][1] ? [0, 1] : [1, 0];
    for (const k of [at(27), at(29), at(31)]) b[k + o][1] = b[k + s][1];
    return { ...f, body: b };
  });
  assert.deepEqual(results, []);
  assert.ok(live.every((x) => x === null));
});

test('no metres without cones', () => {
  assert.deepEqual(judge(clip(8137), (f) => ({ ...f, cones: [] })).results, []);
});

test('no metres when the device is too slow to follow the cones', () => {
  const c = clip(8137);
  assert.deepEqual(judge({ ...c, frames: c.frames.filter((_, i) => i % 4 === 0) }).results, []);
});

test('the number on screen grows during the slide', () => {
  const m = judge(clip(8137)).live.filter(Boolean).map((x) => x.metres);
  assert.ok(m.length > 20 && m.at(-1) > 5 && m[2] < 1.5, m.map((x) => x.toFixed(1)).join(' '));
});

test('metres are right for a turning camera whose position is known', () => {
  // A phone 4 m from the cones and 1.2 m up, turning to follow a skater who slides 0.8 m behind the cone line.
  const W = 360, H = 640, f = 0.8 * H, cam = { x: 3, d: 4, h: 1.2 }, tilt = 0.1;
  const see = (pan, X, Z) => {
    const x = X - cam.x, z = Z + cam.d, x1 = x * Math.cos(pan) - z * Math.sin(pan), z1 = x * Math.sin(pan) + z * Math.cos(pan);
    const y2 = cam.h * Math.cos(tilt) - z1 * Math.sin(tilt), z2 = cam.h * Math.sin(tilt) + z1 * Math.cos(tilt);
    return { x: W / 2 + (f * x1) / z2, y: H / 2 + (f * y2) / z2 };
  };
  const g = new GroundModel(W, H), feet = [];
  for (let i = 0; i <= 30; i++) {
    const X = i * 0.2, pan = Math.atan((X - cam.x) / (cam.d + 0.8));
    g.add([0, 1, 2, 3, 4, 5, 6, 7].map((k) => ({ k, ...see(pan, k, 0) })).filter((c) => c.x > 0 && c.x < W));
    feet.push(see(pan, X, 0.8));
  }
  assert.ok(g.solve(true));
  const a = g.locate(0, feet[0].x, feet[0].y), b = g.locate(30, feet[30].x, feet[30].y);
  assert.ok(Math.abs(b.X - a.X - 6) < 0.15, `${b.X - a.X} m instead of 6`);
  assert.ok(Math.abs(g.along(30, feet[30].x, a.Z) - g.along(0, feet[0].x, a.Z) - 6) < 0.15);
});

test('cones: walls, the red mat and split blobs', () => {
  const px = paint(360, 640, [[100, 500, 8, 12], [110, 500, 8, 12], [250, 500, 14, 12], [0, 300, 300, 100]]);
  px.set(paint(360, 20, [[0, 0, 360, 20]], [220, 90, 100]), 560 * 360 * 4);
  assert.deepEqual(detectCones(px, 360, 640).map((c) => Math.round(c.x)).sort((a, b) => a - b), [109, 257]);
});

test('a cone keeps its number while the camera turns', () => {
  const t = new ConeTracker();
  let out;
  for (let i = 0; i < 20; i++) {
    const seen = [0, 1, 2, 3, 4, 5].map((k) => ({ k, x: 50 + k * 200 - i * 40, y: 500, area: 100 })).filter((c) => c.x > 0 && c.x < 360);
    out = t.update(i * 33, seen.map(({ k, ...c }) => c), 105);
    assert.deepEqual(out.map((c) => c.k), seen.map((c) => c.k), `frame ${i}`);
  }
});

// Lifts the heel (or, negative, the toe) of the lower skate by this many leg lengths.
const tilt = (by) => (f) => {
  const b = f.body.map((p) => [...p]), o = b[at(27)][1] > b[at(28)][1] ? 0 : 1;
  const leg = Math.hypot((b[at(23) + o][0] - b[at(27) + o][0]) * 360, (b[at(23) + o][1] - b[at(27) + o][1]) * 640) / 640;
  b[at(29) + o][1] -= by * leg;
  return { ...f, body: b };
};

test('lifted wheels change the name', () => {
  assert.equal(judge(clip(8137), tilt(0.25)).results[0].name, 'Toe Fast');
  assert.equal(judge(clip(8137), tilt(-0.3)).results[0].name, 'Heel Fast');
});

test('only the metres on lifted wheels count for a toe slide', () => {
  const whole = judge(clip(8137), tilt(0.25)).results[0], late = judge(clip(8137), (f) => (f.t < 600 ? f : tilt(0.25)(f))).results[0];
  assert.equal(late.name, 'Toe Fast');
  assert.ok(late.metres < whole.metres - 1, `${late.metres} m of ${whole.metres}`);
});

// Playing a slide backwards turns the inside edge into the outside edge; mirroring the picture does not.
test('inside and outside edge', () => {
  for (const n of [8135, 8137, 8138]) {
    const c = clip(n), end = c.frames.at(-1).t;
    assert.equal(judge(c).results[0].edge, 'inside');
    const back = judge({ ...c, frames: c.frames.map((f) => ({ ...f, t: end - f.t })).reverse() }).results[0];
    assert.equal(back?.name, 'Back Slide', `IMG_${n} backwards`);
    const swap = (k) => (POINTS[k] % 2 ? k + 1 : k - 1);
    const mirror = judge(c, (f) => ({ ...f, body: f.body.map((_, k) => [1 - f.body[swap(k)][0], f.body[swap(k)][1]]), cones: f.cones.map(([x, y, w, h]) => [360 - x - w, y, w, h]) })).results[0];
    assert.equal(mirror?.name, 'Fast Slide', `IMG_${n} mirrored`);
  }
});

test('edge and wheel angle pick the name', () => {
  assert.equal(nameSlide('inside', 5).name, 'Fast Slide');
  assert.equal(nameSlide('inside', 45).name, 'Toe Fast');
  assert.equal(nameSlide('outside', 0).name, 'Back Slide');
  assert.equal(nameSlide('outside', -45).name, 'Heel Back Slide');
});
