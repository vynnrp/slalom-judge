// Notices when a long recording moves on to somebody else: the video cuts to another clip, or the pose model finds a
// different person. Also notices when nothing is happening, so the app can hurry through that part of the video.
// Pure JS: works on any RGBA pixel array.

export const SCENE = {
  cut: 23,         // colour difference (0 to 255) between two pictures in a row. Turning the camera gives up to 13
                   // at 30 pictures a second and 21 at 10; joining two of Chawis's clips gives 26 to 53.
  jump: 1,         // leg lengths the hips may move between two pictures, plus
  jumpPerSecond: 3, // this for every second in between. A skater who is followed by the camera hardly moves in it.
  jumpMs: 300,     // the hips must stay away this long; the pose model can be wrong for a few frames
  goneMs: 1000,    // nobody in the picture this long: whoever comes next is a new skater
  stillPicture: 8, stillHips: 0.3, stillMs: 1000, // less change than this, for this long: nothing is happening
};

const COLS = 12, ROWS = 20;

// A tiny copy of the picture: the average colour in each cell of a grid, from a few pixels.
function shrink(px, width, height) {
  const g = new Float32Array(COLS * ROWS * 3), cw = width / COLS, ch = height / ROWS;
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) {
      const i = (Math.floor((r + (a + 0.5) / 4) * ch) * width + Math.floor((c + (b + 0.5) / 4) * cw)) * 4;
      for (let k = 0; k < 3; k++) g[(r * COLS + c) * 3 + k] += px[i + k] / 16;
    }
  }
  return g;
}

// Average colour difference after sliding one picture over the other, so that a turning camera changes little.
function difference(a, b) {
  let best = Infinity;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -4; dx <= 4; dx++) {
    let sum = 0, n = 0;
    for (let r = Math.max(0, -dy); r < Math.min(ROWS, ROWS - dy); r++) for (let c = Math.max(0, -dx); c < Math.min(COLS, COLS - dx); c++) {
      const i = (r * COLS + c) * 3, j = ((r + dy) * COLS + c + dx) * 3;
      sum += Math.abs(a[i] - b[j]) + Math.abs(a[i + 1] - b[j + 1]) + Math.abs(a[i + 2] - b[j + 2]); n += 3;
    }
    best = Math.min(best, sum / n);
  }
  return best;
}

const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) / Math.max(a.leg, b.leg);

export class SceneWatch {
  constructor() {
    this.picture = null; // the last picture, shrunk
    this.hips = null;    // { t, x, y, leg }: where the skater was last seen
    this.away = null;    // { t, hips }: the hips jumped at t; hips = where they were before
    this.still = null;   // { t, picture, hips }: nothing has changed since t
    this.quiet = false;  // nothing is happening
  }

  // hips: { x, y, leg } in pixels, or null when nobody is seen.
  // Returns { cut, t } when somebody else is in the picture since time t, otherwise null.
  update(t, pixels, width, height, hips) {
    const picture = shrink(pixels, width, height);
    const cut = this.picture != null && difference(this.picture, picture) > SCENE.cut;
    this.picture = picture;
    const now = hips && { ...hips, t };
    if (cut) { this.hips = now; this.away = null; this.still = null; this.quiet = false; return { cut, t }; }
    const change = now ? this.#someoneElse(now) : null;
    if (now) this.hips = now;
    this.#watchStill(t, picture, now);
    return change;
  }

  #someoneElse(now) {
    const last = this.hips;
    if (!last) return null;
    const gap = now.t - last.t;
    if (gap >= SCENE.goneMs) { this.away = null; return { cut: false, t: now.t }; }
    if (this.away) {
      if (apart(now, this.away.hips) < SCENE.jump) this.away = null; // back again: it was a mistake of the pose model
      else if (now.t - this.away.t >= SCENE.jumpMs) { const { t } = this.away; this.away = null; return { cut: false, t }; }
    } else if (apart(now, last) > SCENE.jump + (SCENE.jumpPerSecond * gap) / 1000) this.away = { t: now.t, hips: last };
    return null;
  }

  #watchStill(t, picture, now) {
    const s = this.still;
    const moved = !s || (now && s.hips ? apart(now, s.hips) > SCENE.stillHips : now != null) || (now && difference(s.picture, picture) > SCENE.stillPicture);
    if (moved) this.still = { t, picture, hips: now };
    this.quiet = t - this.still.t >= SCENE.stillMs;
  }
}
