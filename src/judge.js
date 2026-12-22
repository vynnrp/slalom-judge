// Watches one skater frame by frame and measures each slide in metres.
// Pure JS (no DOM), so the same code runs in the browser and in the tests.
import { detectCones, ConeTracker } from './cones.js';
import { GroundModel } from './ground.js';
import { RULES, nameSlide, wheelsFit } from './slides.js';

const L = { shoulder: 11, hip: 23, knee: 25, ankle: 27, heel: 29, toe: 31 }, R = { shoulder: 12, hip: 24, knee: 26, ankle: 28, heel: 30, toe: 32 };
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
// The pose model's heel and toe points of a flat skate are not level: the toe reads this much lower (in leg lengths).
const FLAT_DROP = 0.09;
const SKATE = 0.28; // heel point to toe point, in leg lengths
const IDLE_FRAMES = 90; // frames of cone history kept while nobody is sliding

// Body measurements for one frame, from the 33 pose points in pixels.
// slope: how the cone line slants in the picture (dy/dx). When the camera is turned, the floor slants with it,
// and two skates on the floor are not at the same height in the picture.
export function measurePose(p, slope = 0) {
  const leg = (dist(p[L.hip], p[L.ankle]) + dist(p[R.hip], p[R.ankle])) / 2;
  const [S, F] = p[L.ankle].y - p[R.ankle].y > slope * (p[L.ankle].x - p[R.ankle].x) ? [L, R] : [R, L]; // the lower skate carries the skater
  const hipY = (p[L.hip].y + p[R.hip].y) / 2;
  return {
    leg,
    lift: (p[S.ankle].y - p[F.ankle].y - slope * (p[S.ankle].x - p[F.ankle].x)) / leg,
    across: Math.abs(p[S.toe].x - p[S.heel].x) / leg,
    wheels: (Math.asin(Math.max(-1, Math.min(1, ((p[S.toe].y - p[S.heel].y) / leg - FLAT_DROP) / SKATE))) * 180) / Math.PI,
    // > 0: the sliding leg is on the right-hand side of the body in the picture. If the pose model swaps left and
    // right, it swaps the whole body, so this stays correct.
    reach: (p[S.hip].x - p[F.hip].x + p[S.shoulder].x - p[F.shoulder].x) / leg,
    upright: (p[S.ankle].y - hipY) / leg, // near 0 when sitting or lying on the floor
    foot: { x: (p[S.heel].x + p[S.toe].x) / 2, y: Math.max(p[S.heel].y, p[S.toe].y) + 0.04 * leg }, // under the wheels
  };
}

export class SlideJudge {
  // width, height: size of the images given to update().
  constructor(width, height, rules = {}) {
    this.rules = { ...RULES, ...rules };
    this.width = width; this.height = height;
    this.reset();
  }

  reset() {
    this.cones = new ConeTracker();
    this.ground = new GroundModel(this.width, this.height);
    this.frames = [];     // one per ground frame: { t, m } (m = body measurements or null)
    this.pending = null;  // index where the start conditions began to hold
    this.active = null;   // { from, last, broke }: first and last frame of the slide, and the latest frame the skate was off its path
    this.results = [];    // finished slides: { name, metres, start, end }
    this.conesSeen = false;
    this.slope = 0;       // slant of the cone line in the last frame that showed two cones
  }

  // t: ms. landmarks: 33 normalised pose points, or null. pixels: RGBA of the same frame.
  // Returns { name, metres } while a slide is being measured, otherwise null.
  update(t, landmarks, pixels) {
    const m = this.#body(landmarks);
    const leg = this.#leg() ?? m?.leg;
    const foot = m?.foot ?? this.lastFoot;
    let seen = [];
    if (leg && foot) {
      this.lastFoot = foot;
      // Cones stand beside the lane, so only the strip of floor around the skates is searched.
      const blobs = detectCones(pixels, this.width, this.height, [foot.y - 0.5 * leg, foot.y + 1.3 * leg]);
      seen = this.cones.update(t, blobs, leg);
    }
    this.conesSeen = seen.length > 0;
    const whole = seen.filter((c) => !c.cut); // a cone at the edge of the picture has no reliable base
    if (whole.length > 1) this.slope = (whole.at(-1).y - whole[0].y) / (whole.at(-1).x - whole[0].x);
    const i = this.ground.add(seen);
    this.frames.push({ t, m });
    if (i % 5 === 0 || (!this.ground.ready && i < 30)) this.ground.solve();

    if (this.active) this.#follow(i); else this.#lookForStart(i);
    if (!this.active) { this.#forget(); return null; }
    const now = this.#measure(this.active.from, this.active.last);
    return now && now.metres >= 0.1 ? now : null;
  }

  // Call when the video ends. Closes a slide that is still going.
  finish() { if (this.active) this.#close(); }

  #leg() {
    const legs = this.frames.slice(-20).filter((f) => f.m).map((f) => f.m.leg);
    return legs.length >= 5 ? median(legs) : null;
  }

  #body(landmarks) {
    if (!landmarks) return null;
    const m = measurePose(landmarks.map((p) => ({ x: p.x * this.width, y: p.y * this.height })), this.slope);
    const usual = this.#leg();
    // A fall, or the pose model jumping to somebody in the background, gives a body of the wrong size.
    if (m.upright < 0.6 || (usual && (m.leg < usual * 0.6 || m.leg > usual * 1.6))) return null;
    return m;
  }

  #lookForStart(i) {
    const r = this.rules, { t, m } = this.frames[i];
    if (!m || m.lift < r.liftStart || m.across > r.acrossMax) { this.pending = null; return; }
    this.pending ??= i;
    if (t - this.frames[this.pending].t < r.startMs) return;
    if (this.ground.ready && this.#speed(i) < r.minSpeed) return;
    this.active = { from: this.pending, last: i };
    this.pending = null;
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
    const ok = m && m.lift >= r.liftKeep && !(this.ground.ready && this.#speed(i) < r.minSpeed);
    if (ok) a.last = i;
    else if (t - this.frames[a.last].t > r.endMs) this.#close();
  }

  #close() {
    const { from, last } = this.active;
    this.active = null; this.pending = null;
    this.ground.solve(true); // the whole clip is known now, so measure again with the final camera
    const s = this.#measure(from, last);
    if (s && s.metres >= this.rules.minMetres) this.results.push({ ...s, start: this.frames[from].t, end: this.frames[last].t });
  }

  #depth(from, to) {
    const z = [];
    for (let i = from; i <= to; i++) {
      const m = this.frames[i].m, p = m && this.ground.locate(i, m.foot.x, m.foot.y);
      if (p) z.push(p.Z);
    }
    return z.length ? median(z) : null;
  }

  // The sliding skate suddenly far from its own path: it left the floor.
  #leftPath(i) {
    const z = this.#depth(this.active.from, this.active.last), { m } = this.frames[i];
    const p = this.ground.locate(i, m.foot.x, m.foot.y);
    return z != null && p != null && Math.abs(p.Z - z) > this.rules.offLine;
  }

  // Position along the cones in metres; the middle of three frames, so one bad pose does not move it.
  #at(i, z, from, to) {
    const x = [];
    for (const j of [i - 1, i, i + 1]) {
      const m = j >= from && j <= to && this.frames[j]?.m;
      const v = m ? this.ground.along(j, m.foot.x, z) : null;
      if (v != null) x.push(v);
    }
    return x.length ? median(x) : null;
  }

  #speed(i) {
    let j = i;
    while (j > 0 && this.frames[i].t - this.frames[j].t < 200) j--;
    const z = this.#depth(j, i);
    if (z == null || j === i) return Infinity; // not measurable yet: don't block on it
    const a = this.#at(j, z, 0, i), b = this.#at(i, z, 0, i);
    return a == null || b == null ? Infinity : (Math.abs(b - a) * 1000) / (this.frames[i].t - this.frames[j].t);
  }

  // Too few pictures per second to follow the cones: a wrong number is worse than none.
  get tooSlow() {
    const f = this.frames.slice(-10);
    return f.length > 5 && (f.at(-1).t - f[0].t) / (f.length - 1) > this.rules.maxGapMs;
  }

  #measure(from, to) {
    if ((this.frames[to].t - this.frames[from].t) / Math.max(1, to - from) > this.rules.maxGapMs) return null;
    const z = this.#depth(from, to);
    if (z == null) return null;
    const metres = (i, j) => {
      const a = this.#at(i, z, 0, to), b = this.#at(j, z, from, to);
      return a == null || b == null ? null : b - a;
    };
    const travel = metres(from, to);
    if (travel == null) return null;
    const middle = (key) => median(this.frames.slice(from, to + 1).filter((f) => f.m).map((f) => f.m[key]));
    const edge = middle('reach') * travel > 0 ? 'inside' : 'outside';
    const slide = nameSlide(edge, middle('wheels'));
    if (!slide) return null;
    // Leave out the metres before the wheels were lifted and after they came down.
    const fits = (i) => {
      const w = [i - 1, i, i + 1].filter((j) => j >= from && j <= to && this.frames[j].m).map((j) => this.frames[j].m.wheels);
      return w.length > 0 && wheelsFit(slide, median(w));
    };
    let a = from, b = to;
    if (!wheelsFit(slide, 0)) {
      while (a < b && !fits(a)) a++;
      while (b > a && !fits(b)) b--;
    }
    const d = metres(a, b);
    return d == null ? null : { name: slide.name, metres: Math.abs(d), edge, wheels: middle('wheels') };
  }

  // A live camera can run for hours: drop old frames while nothing is being measured.
  #forget() {
    const extra = this.frames.length - IDLE_FRAMES * 2;
    if (extra < 0) return;
    this.frames.splice(0, IDLE_FRAMES); this.ground.frames.splice(0, IDLE_FRAMES);
    if (this.pending != null) this.pending = Math.max(0, this.pending - IDLE_FRAMES);
  }
}
