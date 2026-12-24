// Watches a video frame by frame and measures each slide in metres. A long video can show many skaters, one after
// another: each gets a run of their own, and nothing measured for one is used for the next.
// Pure JS (no DOM), so the same code runs in the browser and in the tests.
import { detectCones, ConeTracker } from './cones.js';
import { GroundModel } from './ground.js';
import { SceneWatch } from './scene.js';
import { describe, recognise } from './learn.js';
import { RULES, CHECKED, nameOneLeg, nameTwoLegs, wheelsFit } from './slides.js';

const L = { shoulder: 11, hip: 23, knee: 25, ankle: 27, heel: 29, toe: 31 }, R = { shoulder: 12, hip: 24, knee: 26, ankle: 28, heel: 30, toe: 32 };
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
// The pose model's heel and toe points of a flat skate are not level: the toe reads this much lower (in leg lengths).
const FLAT_DROP = 0.09;
const SKATE = 0.28; // heel point to toe point, in leg lengths
const wheelAngle = (p, S, leg) => (Math.asin(Math.max(-1, Math.min(1, ((p[S.toe].y - p[S.heel].y) / leg - FLAT_DROP) / SKATE))) * 180) / Math.PI;
const IDLE_FRAMES = 90; // frames of cone history kept while nobody is sliding

// Body measurements for one frame, from the 33 pose points in pixels.
// slope: how the cone line slants in the picture (dy/dx). When the camera is turned, the floor slants with it,
// and two skates on the floor are not at the same height in the picture.
export function measurePose(p, slope = 0) {
  const leg = (dist(p[L.hip], p[L.ankle]) + dist(p[R.hip], p[R.ankle])) / 2;
  const [S, F] = p[L.ankle].y - p[R.ankle].y > slope * (p[L.ankle].x - p[R.ankle].x) ? [L, R] : [R, L]; // the lower skate carries the skater
  const floor = (A) => ({ x: (p[A.heel].x + p[A.toe].x) / 2, y: Math.max(p[A.heel].y, p[A.toe].y) + 0.04 * leg }); // under the wheels
  const skate = (A) => ({ along: (p[A.toe].x - p[A.heel].x) / leg, wheels: wheelAngle(p, A, leg), ankle: p[A.ankle].x / leg, side: (p[A.hip].x + p[A.shoulder].x) / leg });
  const fs = floor(S), ff = floor(F);
  const hipY = (p[L.hip].y + p[R.hip].y) / 2;
  const shoulders = { x: (p[L.shoulder].x + p[R.shoulder].x) / 2, y: (p[L.shoulder].y + p[R.shoulder].y) / 2 };
  const joints = (A) => [A.knee, A.ankle, A.heel, A.toe].flatMap((k) => [(p[k].x - (p[L.hip].x + p[R.hip].x) / 2) / leg, (p[k].y - hipY) / leg]);
  return {
    leg,
    lean: (Math.atan2(Math.abs(shoulders.x - (p[L.hip].x + p[R.hip].x) / 2), hipY - shoulders.y) * 180) / Math.PI, // 0 = back upright
    joints: [joints(L), joints(R)], // for src/learn.js: x, y of knee, ankle, heel and toe, seen from the hips
    lift: (p[S.ankle].y - p[F.ankle].y - slope * (p[S.ankle].x - p[F.ankle].x)) / leg,
    across: Math.abs(p[S.toe].x - p[S.heel].x) / leg,
    wheels: wheelAngle(p, S, leg),
    // > 0: the sliding leg is on the right-hand side of the body in the picture. If the pose model swaps left and
    // right, it swaps the whole body, so this stays correct.
    reach: (p[S.hip].x - p[F.hip].x + p[S.shoulder].x - p[F.shoulder].x) / leg,
    upright: (p[S.ankle].y - hipY) / leg, // near 0 when sitting or lying on the floor
    foot: fs,
    mid: { x: (fs.x + ff.x) / 2, y: (fs.y + ff.y) / 2 }, // between the skates, for slides on two legs
    left: skate(L), right: skate(R), // along: which way the skate points in the picture, and how long it looks
  };
}

const turned = (m) => Math.min(Math.abs(m.left.along), Math.abs(m.right.along));
const spot = (m, legs) => (m ? (legs === 2 ? m.mid : m.foot) : null);

// What the body did during the slide, from the middle value of every measurement. travel: metres, signed.
function oneLeg(bodies, travel) {
  const edge = median(bodies.map((m) => m.reach)) * travel > 0 ? 'inside' : 'outside';
  const slide = nameOneLeg(edge, median(bodies.map((m) => m.wheels)));
  return { edge, slide, name: slide.name };
}

function twoLegs(bodies, travel, rules) {
  const mid = (side, key, f = (v) => v) => median(bodies.map((m) => f(m[side][key])));
  const [S, O] = mid('left', 'along', Math.abs) < mid('right', 'along', Math.abs) ? ['left', 'right'] : ['right', 'left'];
  const side = median(bodies.map((m) => m[S].side - m[O].side)); // where the sliding leg is on the body, in the picture
  const edge = side * travel > 0 ? 'inside' : 'outside';
  // Seen from the side of the lane, a skater who faces along it hides one leg behind the other: the forward and
  // backward families. Their feet cannot be told apart from there.
  if (Math.abs(side) < 0.3) return { edge: null, name: null };
  const other = mid(O, 'along');
  return { edge, name: nameTwoLegs({
    edge,
    crossed: median(bodies.map((m) => (m[S].ankle - m[O].ankle) * Math.sign(side))) < 0,
    roll: Math.abs(other) <= rules.twoTurned ? null : other * travel > 0 ? 'forward' : 'backward',
    slideAngle: mid(S, 'wheels'), otherAngle: mid(O, 'wheels'),
  }) };
}

export class SlideJudge {
  // width, height: size of the images given to update().
  // examples: slides the judge has named before (src/learn.js).
  constructor(width, height, rules = {}, examples = []) {
    this.examples = examples;
    this.rules = { ...RULES, ...rules };
    this.width = width; this.height = height;
    this.reset();
  }

  reset() {
    this.scene = new SceneWatch();
    this.results = [];    // finished slides: { name, sure, metres, start, end, path, run }; path = [{ t, metres }]
    this.run = { from: 0, until: Infinity }; // the run going on now, and when it began and ended
    this.measurable = false; // cones good enough for metres have been seen at some time
    this.#startOver();
  }

  // Forget the skater, the cones and the camera, but not the finished slides.
  #startOver() {
    this.cones = new ConeTracker();
    this.ground = new GroundModel(this.width, this.height);
    this.frames = [];     // one per ground frame: { t, m } (m = body measurements or null)
    this.pending = { 1: null, 2: null }; // per number of legs: index where the start conditions began to hold
    this.active = null;   // { legs, from, last, broke }: first and last frame of the slide, and the latest frame the skate was off its path
    this.lastFoot = null;
    this.#forgetSize();   // sizeFrom: the frame from which body sizes are compared; oddSize: since when it was wrong
    this.conesSeen = false;
    this.conesAt = null;  // when a cone was last seen
    this.slope = 0;       // slant of the cone line in the last frame that showed two cones
  }

  // The slides of the skater who is on now.
  get current() { return this.results.filter((s) => s.run === this.run); }

  // Everything from time t on belongs to the next skater.
  // newView: the camera shows another place, so the cones have to be found and numbered again.
  #nextRun(t, newView) {
    if (this.active && (newView || this.frames[this.active.from].t < t)) {
      while (this.active.last > this.active.from && this.frames[this.active.last].t >= t) this.active.last--;
      this.#close();
    }
    if (this.current.length) { this.run.until = t; this.run = { from: t, until: Infinity }; }
    if (newView) this.#startOver(); else this.#forgetSize();
  }

  #lookForNextRun(t, landmarks, pixels) {
    let hips = null;
    if (landmarks) {
      const p = landmarks.map((q) => ({ x: q.x * this.width, y: q.y * this.height }));
      hips = { x: (p[L.hip].x + p[R.hip].x) / 2, y: (p[L.hip].y + p[R.hip].y) / 2, leg: Math.max(dist(p[L.hip], p[L.ankle]), dist(p[R.hip], p[R.ankle]), 0.03 * this.height) };
    }
    const change = this.scene.update(t, pixels, this.width, this.height, hips);
    if (change) { this.#nextRun(change.t, change.cut); return; }
    const last = this.current.at(-1);
    // Not in the middle of a start. Somebody standing still can also look like a start, but for longer.
    const starting = [1, 2].some((k) => this.pending[k] != null && t - this.frames[this.pending[k]].t < 300);
    if (last && !this.active && !starting && t - last.end >= this.rules.holdMs) this.#nextRun(t, false);
  }

  // t: ms. landmarks: 33 normalised pose points, or null. pixels: RGBA of the same frame.
  // Returns { name, metres } while a slide is being measured, otherwise null.
  update(t, landmarks, pixels) {
    this.#lookForNextRun(t, landmarks, pixels);
    const m = this.#body(t, landmarks);
    const leg = this.#leg() ?? m?.leg;
    const foot = m?.foot ?? this.lastFoot;
    let seen = [];
    if (leg && foot) {
      this.lastFoot = foot;
      // Cones stand beside the lane, so only the strip of floor around the skates is searched.
      const blobs = detectCones(pixels, this.width, this.height, [foot.y - 0.5 * leg, foot.y + 1.3 * leg]);
      if (blobs.length) {
        // The camera left the lane and came back. The old cone numbers no longer fit, and it is the next skater's turn.
        if (this.conesAt != null && t - this.conesAt >= this.rules.conesLostMs) { this.#nextRun(t, true); this.scene.away = null; }
        this.conesAt = t;
      }
      seen = this.cones.update(t, blobs, leg);
    }
    this.conesSeen = seen.length > 0;
    const whole = seen.filter((c) => !c.cut); // a cone at the edge of the picture has no reliable base
    if (whole.length > 1) this.slope = (whole.at(-1).y - whole[0].y) / (whole.at(-1).x - whole[0].x);
    const i = this.ground.add(seen);
    this.frames.push({ t, m });
    if (i % 5 === 0 || (!this.ground.ready && i < 30)) this.ground.solve();
    this.measurable ||= this.ground.ready;

    if (this.active) this.#follow(i);
    if (!this.active || this.active.legs === 2) this.#lookForStart(i);
    if (!this.active) { this.#forget(); return null; }
    const now = this.#measure(this.active);
    // Two skates down may still be plain rolling, so nothing shows until it is long enough to be a slide.
    return now && now.metres >= (this.active.legs === 2 ? this.rules.twoMinMetres : 0.1) ? now : null;
  }

  // Call when the video ends. Closes a slide that is still going.
  finish() { if (this.active) this.#close(); }

  // The next skater may be taller, or further away.
  #forgetSize() { this.sizeFrom = this.frames.length; this.oddSize = null; }

  #leg() {
    const legs = this.frames.slice(Math.max(this.sizeFrom, this.frames.length - 20)).filter((f) => f.m).map((f) => f.m.leg);
    return legs.length >= 5 ? median(legs) : null;
  }

  #body(t, landmarks) {
    if (!landmarks) return null;
    const m = measurePose(landmarks.map((p) => ({ x: p.x * this.width, y: p.y * this.height })), this.slope);
    const usual = this.#leg();
    // A fall, or the pose model jumping to somebody in the background, gives a body of the wrong size.
    if (m.upright < 0.6 || m.lean > this.rules.leanMax) return null;
    if (usual && (m.leg < usual * 0.6 || m.leg > usual * 1.6)) {
      this.oddSize ??= t;
      if (t - this.oddSize < 200) return null;
      this.#forgetSize(); // it stays: this is another skater
    } else this.oddSize = null;
    return m;
  }

  #lookForStart(i) {
    const r = this.rules, { t, m } = this.frames[i];
    const holds = {
      1: m && m.lift >= r.liftStart && m.across <= r.acrossMax,
      2: m && !this.active && m.lift < r.liftKeep && turned(m) <= r.twoTurned,
    };
    for (const legs of [1, 2]) {
      if (!holds[legs]) { this.pending[legs] = null; continue; }
      const from = (this.pending[legs] ??= i);
      if (t - this.frames[from].t < (legs === 1 ? r.startMs : r.twoStartMs)) continue;
      if (this.ground.ready && this.#speed(i, legs) < (legs === 1 ? r.minSpeed : r.twoStartSpeed)) continue;
      if (this.active) { this.active.last = Math.min(this.active.last, from); this.#close(); } // two legs, then one: a combination
      this.active = { legs, from, last: i };
      this.pending = { 1: null, 2: null };
      return;
    }
  }

  #follow(i) {
    const r = this.rules, a = this.active, { t, m } = this.frames[i];
    // The skate on the floor is suddenly off its path: a hop or a fall. The pose model can be wrong for a single
    // frame, so it takes two in a row, and the slide then ended before the first one.
    // Left and right are not compared, because the pose model swaps them when the legs overlap.
    if (m && this.#leftPath(i)) {
      if (a.broke === i - 1) this.#close(); else a.broke = i;
      return;
    }
    const shape = m && (a.legs === 1 ? m.lift >= r.liftKeep : m.lift < r.liftStart && turned(m) <= r.twoTurned + 0.04);
    // Without cones in the picture the distance cannot go on.
    const ok = shape && !(this.ground.ready && (!this.conesSeen || this.#speed(i, a.legs) < r.minSpeed));
    if (ok) a.last = i;
    else if (t - this.frames[a.last].t > r.endMs) this.#close();
  }

  #close() {
    const a = this.active, r = this.rules;
    this.active = null; this.pending = { 1: null, 2: null };
    this.ground.solve(true); // the whole clip is known now, so measure again with the final camera
    const s = this.#measure(a, true);
    if (s && s.metres >= (a.legs === 2 ? r.twoMinMetres : r.minMetres)) this.results.push({ ...s, run: this.run });
  }

  // Distance from the cone line, for the skate on the floor or the point between two skates.
  #depth(from, to, legs) {
    const z = [];
    for (let i = from; i <= to; i++) {
      const s = spot(this.frames[i].m, legs), p = s && this.ground.locate(i, s.x, s.y);
      if (p) z.push(p.Z);
    }
    return z.length ? median(z) : null;
  }

  // The sliding skate suddenly far from its own path: it left the floor.
  #leftPath(i) {
    const { from, last, legs } = this.active, z = this.#depth(from, last, legs), s = spot(this.frames[i].m, legs);
    const p = this.ground.locate(i, s.x, s.y);
    return z != null && p != null && Math.abs(p.Z - z) > this.rules.offLine;
  }

  // Position along the cones in metres; the middle of three frames, so one bad pose does not move it.
  #at(i, z, from, to, legs) {
    const x = [];
    for (const j of [i - 1, i, i + 1]) {
      const s = j >= from && j <= to ? spot(this.frames[j]?.m, legs) : null;
      const v = s ? this.ground.along(j, s.x, z) : null;
      if (v != null) x.push(v);
    }
    return x.length ? median(x) : null;
  }

  #speed(i, legs) {
    let j = i;
    while (j > 0 && this.frames[i].t - this.frames[j].t < 200) j--;
    const z = this.#depth(j, i, legs);
    if (z == null || j === i) return Infinity; // not measurable yet: don't block on it
    const a = this.#at(j, z, 0, i, legs), b = this.#at(i, z, 0, i, legs);
    return a == null || b == null ? Infinity : (Math.abs(b - a) * 1000) / (this.frames[i].t - this.frames[j].t);
  }

  // Nothing is happening: no slide, and nobody in the picture or everybody standing still.
  get quiet() { return this.scene.quiet && !this.active; }

  // Too few pictures per second to follow the cones: a wrong number is worse than none.
  get tooSlow() {
    const f = this.frames.slice(-10);
    return f.length > 5 && (f.at(-1).t - f[0].t) / (f.length - 1) > this.rules.maxGapMs;
  }

  // Name and metres of a slide. full: also the metres at every frame, for the replay.
  #measure({ legs, from, last: to }, full = false) {
    if ((this.frames[to].t - this.frames[from].t) / Math.max(1, to - from) > this.rules.maxGapMs) return null;
    const z = this.#depth(from, to, legs);
    if (z == null) return null;
    const metres = (i, j) => {
      const a = this.#at(i, z, 0, to, legs), b = this.#at(j, z, from, to, legs);
      return a == null || b == null ? null : b - a;
    };
    const travel = metres(from, to);
    if (travel == null) return null;
    const bodies = this.frames.slice(from, to + 1).filter((f) => f.m).map((f) => f.m);
    const what = legs === 1 ? oneLeg(bodies, travel) : twoLegs(bodies, travel, this.rules);
    let sure = CHECKED.includes(what.name);
    const shape = describe(bodies, travel), known = recognise(this.examples, { legs, edge: what.edge, shape });
    if (known) {
      what.name = known.name; sure = known.sure;
      if (what.slide?.name !== known.name) what.slide = null; // the wheel rule of another slide
    }
    let a = from, b = to;
    if (what.slide && !wheelsFit(what.slide, 0)) {
      // Leave out the metres before the wheels were lifted and after they came down.
      const fits = (i) => {
        const w = [i - 1, i, i + 1].filter((j) => j >= from && j <= to && this.frames[j].m).map((j) => this.frames[j].m.wheels);
        return w.length > 0 && wheelsFit(what.slide, median(w));
      };
      while (a < b && !fits(a)) a++;
      while (b > a && !fits(b)) b--;
    }
    const d = metres(a, b);
    if (d == null) return null;
    const s = { name: what.name, sure, legs, edge: what.edge, shape, metres: Math.abs(d) };
    if (!full) return s;
    let far = 0; // the count only goes up
    const path = [];
    for (let i = a; i <= b; i++) {
      const x = i === b ? d : metres(a, i);
      if (x != null) far = Math.min(s.metres, Math.max(far, x * Math.sign(d)));
      path.push({ t: this.frames[i].t, metres: far });
    }
    return { ...s, start: this.frames[a].t, end: this.frames[b].t, path };
  }

  // A live camera can run for hours: drop old frames while nothing is being measured.
  #forget() {
    const extra = this.frames.length - IDLE_FRAMES * 2;
    if (extra < 0) return;
    this.frames.splice(0, IDLE_FRAMES); this.ground.frames.splice(0, IDLE_FRAMES);
    this.sizeFrom = Math.max(0, this.sizeFrom - IDLE_FRAMES);
    for (const k of [1, 2]) if (this.pending[k] != null) this.pending[k] = Math.max(0, this.pending[k] - IDLE_FRAMES);
  }
}
