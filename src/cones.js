// Finds the distance-marking cones in a frame by colour, and keeps a stable number for each cone
// while the camera follows the skater. Pure JS: works on any RGBA pixel array.

export const CONE_COLOURS = {
  // Hue ranges in degrees. Yellow/green as in Chawis's slide clips, purple/magenta as in the slalom clips.
  // Red and pink are left out on purpose: the slide mat is that colour.
  hues: [[45, 160], [270, 325]],
  satMin: 0.4, valMin: 0.3,
  minArea: 8,         // pixels, at the analysis width
  maxWidth: 0.12,     // share of the frame width; anything wider is a wall or a banner
  analysisWidth: 360, // frames are scaled to this width before searching
};

function hsv(r, g, b) {
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  if (!d) return [0, 0, max / 255];
  let h;
  if (max === r) h = ((g - b) / d) % 6; else if (max === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
  h *= 60;
  return [h < 0 ? h + 360 : h, d / max, max / 255];
}

// Returns [{ x, y, w, h, area }] in pixels of the analysed image; (x, y) is the middle of the cone's base.
// `rows` limits the search to [top, bottom] pixel rows.
export function detectCones(data, width, height, rows = [0, height], opts = {}) {
  const o = { ...CONE_COLOURS, ...opts };
  const y0 = Math.max(0, Math.floor(rows[0])), y1 = Math.min(height, Math.ceil(rows[1]));
  if (y1 <= y0) return [];
  const mask = new Uint8Array(width * height);
  for (let i = y0 * width; i < y1 * width; i++) {
    const [h, s, v] = hsv(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    if (s >= o.satMin && v >= o.valMin && o.hues.some(([a, b]) => h >= a && h <= b)) mask[i] = 1;
  }
  const blobs = [], stack = [];
  for (let i = y0 * width; i < y1 * width; i++) {
    if (mask[i] !== 1) continue;
    let minX = width, maxX = 0, minY = height, maxY = 0, area = 0;
    mask[i] = 2; stack.push(i);
    while (stack.length) {
      const j = stack.pop(), x = j % width, y = (j / width) | 0;
      area++;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      for (const [k, ok] of [[j - 1, x > 0], [j + 1, x < width - 1], [j - width, y > 0], [j + width, y < height - 1]]) {
        if (ok && mask[k] === 1) { mask[k] = 2; stack.push(k); }
      }
    }
    blobs.push({ minX, maxX, minY, maxY, area });
  }
  // Motion blur can break a cone in two: join pieces that nearly touch.
  const near = width * 0.02;
  for (let a = 0; a < blobs.length; a++) {
    for (let b = blobs.length - 1; b > a; b--) {
      const p = blobs[a], q = blobs[b];
      if (q.minX - p.maxX > near || p.minX - q.maxX > near || q.minY - p.maxY > near || p.minY - q.maxY > near) continue;
      blobs[a] = { minX: Math.min(p.minX, q.minX), maxX: Math.max(p.maxX, q.maxX), minY: Math.min(p.minY, q.minY), maxY: Math.max(p.maxY, q.maxY), area: p.area + q.area };
      blobs.splice(b, 1); b = blobs.length;
    }
  }
  return blobs
    .map((b) => ({ x: (b.minX + b.maxX + 1) / 2, y: b.maxY + 1, w: b.maxX - b.minX + 1, h: b.maxY - b.minY + 1, area: b.area, cut: b.minX === 0 || b.maxX === width - 1 }))
    .filter((b) => b.area >= o.minArea && b.w <= o.maxWidth * width && b.h <= o.maxWidth * width);
}

// Numbers the cones along the line: a cone keeps its number while it is in view, and new ones continue the count.
export class ConeTracker {
  constructor() { this.reset(); }

  reset() { this.known = new Map(); this.velocity = 0; this.lastT = null; this.spacing = null; }

  // blobs: from detectCones. leg: the skater's leg length in the same pixels (used to guess the first spacing).
  // Returns [{ k, x, y }], left to right. k is the cone's number, 1 m apart.
  update(t, blobs, leg) {
    const dt = this.lastT == null ? 0 : t - this.lastT;
    this.lastT = t;
    const line = onOneLine(blobs, leg);
    const spacing = this.spacing ?? leg * 1.9;
    const pred = [...this.known].map(([k, c]) => ({ k, x: c.x + this.velocity * dt, y: c.y }));

    let ids = null;
    if (!line.length) {
      this.known = new Map(pred.map((p) => [p.k, { x: p.x, y: p.y }]));
      return [];
    }
    if (pred.length) {
      // The camera moves all cones by about the same amount: find the shift that explains most of them.
      let best = null;
      for (const p of pred) for (const c of line) {
        const shift = c.x - p.x;
        if (Math.abs(shift) > spacing * 0.5) continue;
        const pairs = [];
        for (const q of pred) {
          const m = line.reduce((a, b) => (Math.abs(b.x - q.x - shift) < Math.abs(a.x - q.x - shift) ? b : a));
          const err = Math.abs(m.x - q.x - shift);
          if (err < spacing * 0.2) pairs.push({ k: q.k, c: m, err });
        }
        const score = pairs.length - pairs.reduce((s, e) => s + e.err, 0) / spacing - Math.abs(shift) / spacing;
        if (!best || score > best.score) best = { score, pairs, shift };
      }
      if (best) {
        ids = new Map(best.pairs.map((e) => [e.c, e.k]));
        if (dt) this.velocity += best.shift / dt;
      }
    }
    if (!ids?.size) {
      const near = pred.length ? pred.reduce((a, b) => (Math.abs(b.x - line[0].x) < Math.abs(a.x - line[0].x) ? b : a)) : null;
      ids = new Map([[line[0], near ? near.k + Math.round((line[0].x - near.x) / spacing) : 0]]);
    }
    // Two blobs much closer than the spacing are one cone (or a stray speck): keep the recognised or larger one.
    for (let i = line.length - 1; i > 0; i--) {
      if (line[i].x - line[i - 1].x > spacing * 0.5) continue;
      const drop = ids.has(line[i]) !== ids.has(line[i - 1]) ? (ids.has(line[i]) ? i - 1 : i) : (line[i].area < line[i - 1].area ? i : i - 1);
      if (line.length > ids.size || !ids.has(line[drop])) { ids.delete(line[drop]); line.splice(drop, 1); }
    }
    if (!ids.size) ids.set(line[0], 0);
    // Continue the numbering outwards from the cones that were recognised.
    const first = line.findIndex((c) => ids.has(c));
    for (let i = first + 1; i < line.length; i++) if (!ids.has(line[i])) ids.set(line[i], ids.get(line[i - 1]) + Math.max(1, Math.round((line[i].x - line[i - 1].x) / spacing)));
    for (let i = first - 1; i >= 0; i--) ids.set(line[i], ids.get(line[i + 1]) - Math.max(1, Math.round((line[i + 1].x - line[i].x) / spacing)));

    const out = line.map((c) => ({ k: ids.get(c), x: c.x, y: c.y, cut: c.cut }));
    const gaps = out.slice(1).map((c, i) => (c.x - out[i].x) / (c.k - out[i].k)).filter((g) => g > 0);
    if (gaps.length) this.spacing = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    this.known = new Map(out.map((c) => [c.k, { x: c.x, y: c.y }]));
    return out;
  }
}

// Keeps the blobs that sit on one straight, fairly level line.
function onOneLine(blobs, leg) {
  if (blobs.length < 2) return [...blobs];
  let best = null;
  for (const a of blobs) for (const b of blobs) {
    if (b.x - a.x < leg * 0.5) continue;
    const slope = (b.y - a.y) / (b.x - a.x);
    if (Math.abs(slope) > 0.5) continue;
    const on = blobs.filter((c) => Math.abs(c.y - a.y - slope * (c.x - a.x)) < leg * 0.08);
    const score = on.length + on.reduce((s, c) => s + c.area, 0) * 1e-5;
    if (!best || score > best.score) best = { score, on };
  }
  return (best ? best.on : [blobs.reduce((a, b) => (b.area > a.area ? b : a))]).sort((a, b) => a.x - b.x);
}
