// Run: npm test
// The clips are Chawis's four fast slides, stored as body points and cone boxes (no pictures).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SlideJudge } from '../src/judge.js';
import { GroundModel } from '../src/ground.js';
import { ConeTracker, detectCones } from '../src/cones.js';
import { recognise, learn, LEARN } from '../src/learn.js';
import { RULEBOOK, ONE_LEG, nameOneLeg, nameTwoLegs, rankOf } from '../src/slides.js';

const clip = (n) => JSON.parse(fs.readFileSync(new URL(`./fixtures/fast-slide-${n}.json`, import.meta.url)));

const POINTS = [11, 12, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32]; // the pose points kept in the clips
const at = (n) => POINTS.indexOf(n);

function paint(width, height, boxes, colour = [90, 220, 40], back = 128) {
  const px = new Uint8ClampedArray(width * height * 4).fill(back);
  for (const [x, y, w, h] of boxes) for (let r = y; r < y + h; r++) for (let c = x; c < x + w; c++) px.set(colour, (r * width + c) * 4);
  return px;
}

function judge({ width, height, frames }, change = (f) => f, examples = []) {
  const j = new SlideJudge(width, height, {}, examples), live = [], shown = [], quiet = [];
  for (const f of frames.map(change)) {
    let body = null;
    if (f.body) { body = Array.from({ length: 33 }, () => ({ x: 0, y: 0 })); f.body.forEach(([x, y], i) => { body[POINTS[i]] = { x, y }; }); }
    live.push(j.update(f.t, body, paint(width, height, f.cones, undefined, f.back)));
    shown.push(j.current.length); quiet.push(j.quiet);
  }
  j.finish();
  return { results: j.results, live, shown, quiet };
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

test('with the free leg down it is a slide on two legs, never a Fast Slide', () => {
  const { live, results } = judge(clip(8137), (f) => {
    // Put the free skate on the floor next to the sliding one.
    const b = f.body.map((p) => [...p]), [s, o] = b[at(27)][1] > b[at(28)][1] ? [0, 1] : [1, 0];
    for (const k of [at(27), at(29), at(31)]) b[k + o][1] = b[k + s][1];
    return { ...f, body: b };
  });
  assert.ok([...results, ...live].every((x) => !x || (x.legs === 2 && x.name !== 'Fast Slide')));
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
  assert.equal(nameOneLeg('inside', 5).name, 'Fast Slide');
  assert.equal(nameOneLeg('inside', 45).name, 'Toe Fast');
  assert.equal(nameOneLeg('outside', 0).name, 'Back Slide');
  assert.equal(nameOneLeg('outside', -45).name, 'Heel/Toe Back Slide');
});

test('every name the app can give is in the rulebook list, with its rank', () => {
  const all = Object.values(RULEBOOK).flatMap((f) => Object.values(f).flat());
  assert.equal(all.length, 86);
  assert.equal(new Set(all).size, 86);
  const given = new Set(ONE_LEG.map((s) => s.name));
  for (const edge of ['inside', 'outside']) for (const crossed of [true, false]) for (const roll of ['forward', 'backward', null]) {
    for (const slideAngle of [-45, 0, 45]) for (const otherAngle of [-45, 0, 45]) given.add(nameTwoLegs({ edge, crossed, roll, slideAngle, otherAngle }));
  }
  given.delete(null);
  for (const n of given) assert.ok(all.includes(n), n);
  assert.equal(rankOf('Fast Slide'), 'B');
  assert.equal(rankOf('Heel Fast'), 'A');
  assert.equal(rankOf('Powerslide'), 'E');
});

test('the replay count starts at 0, only goes up and ends at the result', () => {
  const [r] = judge(clip(8137)).results;
  assert.ok(r.path[0].metres < 0.3);
  assert.ok(r.path.every((p, i) => !i || p.metres >= r.path[i - 1].metres));
  assert.equal(r.path.at(-1).metres, r.metres);
  assert.equal(r.path[0].t, r.start); assert.equal(r.path.at(-1).t, r.end);
});

// A made-up skater moving to the right past the cones at 4 m/s, both skates on the floor, seen from the side.
// Lengths in leg lengths. x: skate position from the middle, along: how the skate points in the picture, heel: heel lifted.
function madeUp({ left, right, facing = 1, seconds = 1, speed = 4 }) {
  const W = 360, H = 640, LEG = 105, frames = [], side = -0.18 * facing;
  for (let i = 0; i <= seconds * 30; i++) {
    const X = 1 + (i / 30) * speed, cones = [], pts = {};
    // The camera follows exactly; cones pass by at 130 px a metre, 1 m in front of the skates.
    for (let k = -2; k < 12; k++) { const x = Math.round(180 + (k - X) * 160); if (x > 8 && x < 352) cones.push([x - 7, 500, 14, 12]); }
    const put = (k, x, y) => { pts[k] = [(180 + x * LEG) / W, y / H]; };
    for (const [o, s, skate] of [[0, side, left], [1, -side, right]]) {
      put(11 + o, s * 1.4, 300); put(23 + o, s, 360); put(25 + o, (s + skate.x) / 2, 410); put(27 + o, skate.x, 458);
      put(29 + o, skate.x - skate.along / 2, 466 - (skate.heel ?? 0) * LEG); put(31 + o, skate.x + skate.along / 2, 466 + 0.09 * LEG);
    }
    frames.push({ t: i * 33.3, body: POINTS.map((k) => pts[k]), cones });
  }
  return { width: W, height: H, frames };
}

// facing 1: the back is to the camera, so the skater's right leg is on the right, the side they travel towards.
const TWO = [
  ['Powerslide', { left: { x: -0.3, along: -0.3 }, right: { x: 0.5, along: 0.08 } }],
  ['5W Powerslide', { left: { x: -0.3, along: -0.3 }, right: { x: 0.5, along: 0.08, heel: 0.24 } }],
  ['Soul', { left: { x: -0.3, along: 0.3 }, right: { x: 0.5, along: 0.08 } }],
  ['Fast Wheel', { left: { x: -0.3, along: 0.3, heel: 0.24 }, right: { x: 0.5, along: 0.08 } }],
  ['Acid', { left: { x: -0.3, along: 0.08 }, right: { x: 0.3, along: 0.3 } }],
  ['Cross Acid', { left: { x: 0.5, along: 0.08 }, right: { x: -0.2, along: 0.3 } }],
  ['Parallel', { left: { x: -0.25, along: 0.1 }, right: { x: 0.3, along: 0.05 } }],
  ['2W Parallel', { left: { x: -0.25, along: 0.1, heel: 0.24 }, right: { x: 0.3, along: 0.05, heel: 0.24 } }],
];
for (const [name, pose] of TWO) {
  test(`${name}, made-up pose`, () => {
    const { results } = judge(madeUp(pose));
    assert.deepEqual(results.map((r) => r.name), [name]);
    assert.equal(results[0].sure, false);
    assert.ok(Math.abs(results[0].metres - 4) < 0.8, `${results[0].metres} m instead of 4`);
  });
}

test('rolling on two skates is not a slide', () => {
  for (const along of [0.3, -0.3]) assert.deepEqual(judge(madeUp({ left: { x: -0.2, along }, right: { x: 0.2, along } })).results, []);
});

test('two legs need 2 m', () => {
  assert.deepEqual(judge(madeUp({ ...TWO[0][1], seconds: 0.4 })).results, []);
});

// ---- long recordings with several skaters ----
// Clips one after another. between: ms from the last frame of one to the first of the next, and frames to put there.
function join(clips, between, filler = () => []) {
  const frames = [], starts = [];
  for (const [n, c] of clips.entries()) {
    const t0 = n ? frames.at(-1).t + between : 0;
    if (n) frames.push(...filler(frames.at(-1), t0, c.frames[0]));
    starts.push(t0);
    frames.push(...c.frames.map((f) => ({ ...f, t: f.t - c.frames[0].t + t0 })));
  }
  return { ...clips[0], frames, starts };
}
const fill = (make) => (last, t1, next) => {
  const out = [];
  for (let t = last.t + 33; t < t1; t += 33) out.push({ ...make(last, next, t1 - t), t });
  return out;
};
const alone = Object.fromEntries(CLIPS.map(({ n }) => [n, judge(clip(n)).results[0].metres]));

// Every slide keeps the metres it has in its own clip, and nothing of the last skater shows once the next one is there.
function checkRuns(joined, order, freshAt = joined.starts) {
  const { results, shown } = judge(joined);
  assert.deepEqual(results.map((r) => r.name), order.map(() => 'Fast Slide'));
  order.forEach((n, i) => assert.ok(Math.abs(results[i].metres - alone[n]) < 0.3, `IMG_${n}: ${results[i].metres} m, alone ${alone[n]} m`));
  assert.equal(new Set(results.map((r) => r.run)).size, order.length, 'one run each');
  freshAt.forEach((t, i) => { const k = joined.frames.findIndex((f) => f.t >= t); assert.equal(shown[k], 0, `run ${i + 1} starts with old results`); });
  results.slice(1).forEach((r, i) => assert.ok(results[i].run.until <= r.start && results[i].run.until >= results[i].end));
}

const ORDER = [8137, 8135, 8136, 8138, 8135];

test('clips joined without a pause: the picture changes, so the last result goes at once', () => {
  const clips = ORDER.map((n, i) => ({ ...clip(n), frames: clip(n).frames.map((f) => ({ ...f, back: i % 2 ? 60 : 128 })) }));
  checkRuns(join(clips, 33), ORDER);
});

test('one recording: nobody in the picture between two skaters', () => {
  checkRuns(join(ORDER.map(clip), 1500, fill(() => ({ body: null, cones: [] }))), ORDER);
});

test('one recording: the camera turns away from the cones to fetch the next skater', () => {
  checkRuns(join(ORDER.map(clip), 1500, fill((last, next, left) => ({ body: (left > 500 ? last : next).body, cones: [] }))), ORDER);
});

test('one recording: the pose model moves over to somebody else who stands in the picture', () => {
  const { shown, results } = judge(join([clip(8138), clip(8135)], 1500, fill((last) => ({ body: last.body.map(([x, y]) => [x + (last.body[at(23)][0] > 0.5 ? -0.6 : 0.6), y]), cones: last.cones }))));
  assert.equal(results.length, 2);
  assert.notEqual(results[0].run, results[1].run);
  assert.equal(shown[clip(8138).frames.length + 15], 0);
});

test('one recording: the next skater looks just like the last one, so the result goes after 5 seconds', () => {
  const j = join([clip(8138), clip(8138)], 7000, fill((last) => last));
  const { shown } = judge(j), at = (t) => shown[j.frames.findIndex((f) => f.t >= t)];
  assert.equal(at(4000), 1);
  assert.equal(at(6500), 0);
});

test('a fall does not start a new run', () => {
  const { results, shown } = judge(clip(8136));
  assert.equal(results.length, 1);
  assert.equal(shown.at(-1), 1);
});

test('two slides by one skater, a second apart, stay together', () => {
  const { left, right } = TWO[0][1], a = madeUp({ left, right }), last = a.frames.at(-1);
  const roll = madeUp({ left: { x: -0.2, along: 0.3 }, right: { x: 0.2, along: 0.3 }, seconds: 3 }).frames;
  const frames = roll.map((f, i) => (i < 30 || i > 60 ? { ...f, body: last.body } : f));
  const { results } = judge({ ...a, frames });
  assert.equal(results.length, 2);
  assert.equal(results[0].run, results[1].run);
});

test('only the parts where nothing happens are hurried through', () => {
  const j = join([clip(8138), clip(8135)], 4000, fill((last) => last)), { quiet } = judge(j);
  j.frames.forEach((f, i) => {
    if (f.t > 3000 && f.t < j.starts[1]) assert.ok(quiet[i], `${f.t} ms`);
    if (f.t < 1000 || f.t > j.starts[1] + 200) assert.ok(!quiet[i], `${f.t} ms`);
  });
});

test('a long recording does not pile up: old frames are dropped', () => {
  const j = new SlideJudge(360, 640), px = paint(360, 640, []);
  for (let i = 0; i < 1000; i++) j.update(i * 33, null, px);
  assert.ok(j.frames.length < 200 && j.ground.frames.length === j.frames.length);
});

// ---- slides taught by the judge ----
const teach = (...pairs) => pairs.reduce((all, [slide, name], i) => { learn(all, { ...slide, id: String(i) }, name); return all; }, []);

test('a slide the judge has named is recognised in another clip, and is sure after two examples', () => {
  const [a, b] = [8137, 8138].map((n) => judge(clip(n)).results[0]);
  const one = judge(clip(8135), undefined, teach([a, 'Magic'])).results[0];
  assert.deepEqual([one.name, one.sure], ['Magic', false]);
  const two = judge(clip(8135), undefined, teach([a, 'Magic'], [b, 'Magic'])).results[0];
  assert.deepEqual([two.name, two.sure], ['Magic', true]);
  assert.ok(Math.abs(two.metres - alone[8135]) < 0.01);
});

test('an example does not change slides that look different', () => {
  const toe = judge(clip(8137), tilt(0.25)).results[0];
  assert.equal(toe.name, 'Toe Fast');
  for (const n of [8135, 8136, 8137, 8138]) assert.equal(judge(clip(n), undefined, teach([toe, '1W Torque'])).results[0].name, 'Fast Slide');
  const soul = judge(madeUp(TWO[2][1])).results[0];
  assert.equal(judge(madeUp(TWO[2][1]), undefined, teach([soul, 'Magic'])).results[0].name, 'Magic');
  for (const [name, pose] of TWO.filter(([n]) => !['Soul', 'Parallel'].includes(n))) assert.equal(judge(madeUp(pose), undefined, teach([soul, 'Magic'])).results[0].name, name);
});

test('examples: a second choice replaces the first, and the oldest go', () => {
  const slide = { id: 'a', legs: 1, edge: 'inside', shape: [0, 0] }, all = [];
  learn(all, slide, 'Magic'); learn(all, slide, 'Cowboy');
  assert.deepEqual(all.map((e) => e.name), ['Cowboy']);
  for (let i = 0; i < 20; i++) learn(all, { ...slide, id: `b${i}` }, 'Cowboy');
  assert.equal(all.length, LEARN.keep);
  assert.equal(recognise(all, { ...slide, edge: 'outside' }), null);
});

test('a fall ends the slide, also at half the pictures', () => {
  const c = clip(8136);
  for (const k of [0, 1]) {
    const { results } = judge({ ...c, frames: c.frames.filter((_, i) => i % 2 === k) });
    assert.equal(results.length, 1);
    assert.ok(Math.abs(results[0].metres - alone[8136]) < 0.3, `${results[0].metres} m`);
  }
});
