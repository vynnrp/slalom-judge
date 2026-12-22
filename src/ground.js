// Turns a point on the floor of the picture into metres along the cone line.
//
// The cones are 1 m apart on a straight line (rulebook 9.1.3.2), so they show where the camera is and where it
// points. The skater slides behind the line, so reading the nearest cone straight off the picture is wrong as soon
// as the camera turns. Instead the camera is solved for: one position and zoom for the whole clip, plus its
// direction in every frame. A floor point is then projected back onto the floor.
//
// World axes: X along the cones (metres, cone k at X = k), Z away from the camera, floor at 0.

const ZOOM = 0.78;      // focal length / long side of the frame for a phone's normal video lens
const ZOOM_SD = 0.12;   // how far (share) the zoom may move from that
const HEIGHT = 1.2, HEIGHT_SD = 0.12; // camera height above the floor in metres (someone sitting or standing), and its spread as a share
const ROLL_SD = 0.06;   // radians; phones are held nearly level

const SD_X = 1.2, SD_Y = 3; // cone position noise in pixels; motion blur eats the base of a cone, so its height is less sure

const G = 4; // shared unknowns: camera x, log distance, log height, log focal length
const F = 3; // per frame: pan, tilt, roll

function project(g, f, X, Z) {
  const fl = Math.exp(g[3]);
  const x = X - g[0], y = Math.exp(g[2]), z = Z + Math.exp(g[1]);
  const cp = Math.cos(f[0]), sp = Math.sin(f[0]), ct = Math.cos(f[1]), st = Math.sin(f[1]), cr = Math.cos(f[2]), sr = Math.sin(f[2]);
  const x1 = x * cp - z * sp, z1 = x * sp + z * cp;
  const y2 = y * ct - z1 * st, z2 = Math.max(0.05, y * st + z1 * ct);
  return [fl * (x1 * cr - y2 * sr) / z2, fl * (x1 * sr + y2 * cr) / z2];
}

function unproject(g, f, u, v) {
  const fl = Math.exp(g[3]);
  const cp = Math.cos(f[0]), sp = Math.sin(f[0]), ct = Math.cos(f[1]), st = Math.sin(f[1]), cr = Math.cos(f[2]), sr = Math.sin(f[2]);
  const x1 = (u * cr + v * sr) / fl, y2 = (-u * sr + v * cr) / fl;
  const y = y2 * ct + st, z1 = -y2 * st + ct;
  if (y < 0.02) return null; // at or above the horizon
  const s = Math.exp(g[2]) / y;
  return { X: g[0] + s * (x1 * cp + z1 * sp), Z: s * (-x1 * sp + z1 * cp) - Math.exp(g[1]) };
}

// Solve A x = b for a small dense symmetric system (Gaussian elimination with pivoting).
function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    [M[i], M[p]] = [M[p], M[i]];
    if (Math.abs(M[i][i]) < 1e-14) return null;
    for (let r = i + 1; r < n; r++) {
      const k = M[r][i] / M[i][i];
      for (let c = i; c <= n; c++) M[r][c] -= k * M[i][c];
    }
  }
  const x = new Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = M[i][n];
    for (let c = i + 1; c < n; c++) s -= M[i][c] * x[c];
    x[i] = s / M[i][i];
  }
  return x;
}

const zeros = (r, c) => Array.from({ length: r }, () => new Array(c).fill(0));

export class GroundModel {
  constructor(width, height) { this.width = width; this.height = height; this.reset(); }

  reset() { this.frames = []; this.g = null; }

  // cones: [{ k, x, y }] in pixels of a width x height image. Returns the frame's index.
  add(cones) {
    this.frames.push({
      obs: cones.filter((c) => !c.cut).map((c) => ({ k: c.k, u: c.x - this.width / 2, v: c.y - this.height / 2 })),
      p: null,
    });
    return this.frames.length - 1;
  }

  get ready() { return this.g != null; }

  #start(cx) {
    const long = Math.max(this.width, this.height), fl = ZOOM * long;
    const used = this.frames.filter((f) => f.obs.length);
    const gaps = used.flatMap((f) => f.obs.slice(1).map((o, i) => (o.u - f.obs[i].u) / (o.k - f.obs[i].k))).sort((a, b) => a - b);
    if (!gaps.length) return null;
    const d = fl / gaps[gaps.length >> 1];
    const g = [cx, Math.log(d), Math.log(HEIGHT), Math.log(fl)];
    const ps = used.map((f) => this.#aim(g, f));
    return { g, ps, used };
  }

  #aim(g, f) {
    const o = f.obs.reduce((a, b) => (Math.abs(b.u) < Math.abs(a.u) ? b : a)), fl = Math.exp(g[3]);
    const pan = Math.atan((o.k - g[0]) / Math.exp(g[1])) - Math.atan(o.u / fl);
    return [pan, Math.atan(Math.exp(g[2]) / Math.hypot(o.k - g[0], Math.exp(g[1]))) - Math.atan(o.v / fl), 0];
  }

  // Residuals of one frame, in pixels (robust: a wrongly found cone counts less).
  #res(g, p, f, w) {
    const r = [];
    f.obs.forEach((o, i) => { const q = project(g, p, o.k, 0); r.push(((q[0] - o.u) / SD_X) * w[i], ((q[1] - o.v) / SD_Y) * w[i]); });
    r.push(p[2] / ROLL_SD);
    return r;
  }

  #prior(g) {
    const long = Math.max(this.width, this.height);
    return [(g[3] - Math.log(ZOOM * long)) / ZOOM_SD, (g[2] - Math.log(HEIGHT)) / HEIGHT_SD];
  }

  #fit(init, iterations) {
    let { g, ps } = init; const { used } = init;
    const weights = (gg, pp) => used.map((f, i) => f.obs.map((o) => {
      const q = project(gg, pp[i], o.k, 0), e = Math.hypot((q[0] - o.u) / SD_X, (q[1] - o.v) / SD_Y);
      return e < 2 ? 1 : Math.sqrt(2 / e);
    }));
    const cost = (gg, pp, w) => used.reduce((s, f, i) => s + this.#res(gg, pp[i], f, w[i]).reduce((a, r) => a + r * r, 0), 0) + this.#prior(gg).reduce((a, r) => a + r * r, 0);
    let lambda = 1e-2, w = weights(g, ps), c = cost(g, ps, w);
    for (let it = 0; it < iterations; it++) {
      // Each frame only touches its own direction and the shared camera, so frames are eliminated one by one.
      const S = zeros(G, G), sb = new Array(G).fill(0), parts = [];
      const eps = 1e-5;
      const pr = this.#prior(g);
      S[3][3] += 1 / ZOOM_SD ** 2; sb[3] -= pr[0] / ZOOM_SD; S[2][2] += 1 / HEIGHT_SD ** 2; sb[2] -= pr[1] / HEIGHT_SD;
      for (let j = 0; j < G; j++) S[j][j] *= 1 + lambda;
      let ok = true;
      used.forEach((f, i) => {
        const r0 = this.#res(g, ps[i], f, w[i]), n = r0.length;
        const Jg = [], Jp = [];
        for (let j = 0; j < G; j++) { const q = [...g]; q[j] += eps; Jg.push(this.#res(q, ps[i], f, w[i]).map((v, k) => (v - r0[k]) / eps)); }
        for (let j = 0; j < F; j++) { const q = [...ps[i]]; q[j] += eps; Jp.push(this.#res(g, q, f, w[i]).map((v, k) => (v - r0[k]) / eps)); }
        const dot = (a, b) => { let s = 0; for (let k = 0; k < n; k++) s += a[k] * b[k]; return s; };
        const V = Jp.map((a, x) => Jp.map((b, y) => dot(a, b) * (x === y ? 1 + lambda : 1) + (x === y ? 1e-9 : 0)));
        const W = Jg.map((a) => Jp.map((b) => dot(a, b)));
        const bp = Jp.map((a) => -dot(a, r0));
        const Vb = solve(V, bp), VW = W.map((row) => solve(V, row));
        if (!Vb || VW.some((x) => !x)) { ok = false; return; }
        for (let a = 0; a < G; a++) {
          for (let b = 0; b < G; b++) S[a][b] += dot(Jg[a], Jg[b]) * (a === b ? 1 + lambda : 1) - W[a].reduce((s, v, k) => s + v * VW[b][k], 0);
          sb[a] += -dot(Jg[a], r0) - W[a].reduce((s, v, k) => s + v * Vb[k], 0);
        }
        parts.push({ Vb, VW });
      });
      const dg = ok && solve(S, sb);
      if (!dg) { lambda *= 10; continue; }
      const g2 = g.map((v, i) => v + dg[i]);
      const p2 = ps.map((p, i) => p.map((v, k) => v + parts[i].Vb[k] - parts[i].VW.reduce((s, col, a) => s + col[k] * dg[a], 0)));
      const c2 = cost(g2, p2, w);
      if (c2 < c) {
        const done = c - c2 < 1e-4 * c;
        g = g2; ps = p2; lambda = Math.max(1e-7, lambda / 5);
        w = weights(g, ps); c = cost(g, ps, w);
        if (done) break;
      } else { lambda *= 5; if (lambda > 1e8) break; }
    }
    return { g, ps, used, cost: c };
  }

  // Solve for the camera using every frame added so far. Returns true when metres are available.
  // fresh: also start over from scratch, in case the first few frames led to a wrong camera.
  solve(fresh = false) {
    const used = this.frames.filter((f) => f.obs.length);
    if (used.filter((f) => f.obs.length >= 2).length < 3) return this.ready;
    let best = null;
    if (this.g) {
      best = this.#fit({ g: this.g, ps: used.map((f) => f.p ?? this.#aim(this.g, f)), used }, fresh ? 40 : 8);
    }
    if (!this.g || fresh) {
      const ks = used.flatMap((f) => f.obs.map((o) => o.k)), lo = Math.min(...ks), hi = Math.max(...ks);
      for (const cx of [lo, (lo + hi) / 2, hi]) {
        const init = this.#start(cx); if (!init) continue;
        const r = this.#fit(init, 40);
        if (!best || r.cost < best.cost) best = r;
      }
    }
    if (!best) return false;
    this.g = best.g;
    best.used.forEach((f, i) => { f.p = best.ps[i]; });
    this.error = Math.sqrt(best.cost / Math.max(1, best.used.reduce((s, f) => s + f.obs.length, 0)));
    return true;
  }

  // Where along the cones (metres) image column x falls, for something standing z metres behind the cone line.
  // The skater slides parallel to the cones, so a steady z gives a steadier answer than the foot's own height.
  along(i, x, z) {
    const f = this.frames[i];
    if (!this.g || !f?.obs.length) return null;
    f.p ??= this.#aim(this.g, f);
    const u = x - this.width / 2, off = (X) => project(this.g, f.p, X, z)[0] - u;
    let X = f.obs[0].k;
    for (let n = 0; n < 8; n++) {
      const e = off(X), slope = (off(X + 0.01) - e) / 0.01;
      if (Math.abs(slope) < 1e-6) return null;
      X -= Math.max(-3, Math.min(3, e / slope));
      if (Math.abs(e) < 0.01) break;
    }
    return Math.abs(off(X)) < 1 ? X : null;
  }

  // Floor position, in metres, of pixel (x, y) in frame i. X = along the cones, Z = behind the line. Null if unknown.
  locate(i, x, y) {
    const f = this.frames[i];
    if (!this.g || !f?.obs.length) return null;
    f.p ??= this.#aim(this.g, f);
    return unproject(this.g, f.p, x - this.width / 2, y - this.height / 2);
  }
}
