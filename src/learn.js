// Learns slides from the judge. When the judge picks a name, the position of the legs in that slide is kept as an
// example, and a later slide that looks like it gets the same name. Pure JS.

export const LEARN = {
  near: 0.55,  // how different (leg lengths, over all points together) a slide may be from an example. Three of Chawis's
               // fast slides are 0.40 to 0.50 apart; the same slides with toe or heel lifted are 0.69 or more away.
  points: 1,   // extra weight of the direction each skate points in; that is what tells Powerslide from Soul
  wheels: 0.8, // weight of the wheel angle: 90 degrees counts as this many leg lengths
  keep: 12,    // examples kept per name
};

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };

// The usual position of both legs during a slide, as if the skater always travelled to the right.
// bodies: from measurePose. travel: metres, signed. Knee, ankle, heel and toe of the leading leg, then of the other,
// then both wheel angles and the way each skate points. Which leg is called left does not matter, because the pose
// model swaps them now and then.
export function describe(bodies, travel) {
  const dir = travel < 0 ? -1 : 1, rows = bodies.map((m) => {
    const legs = m.joints.map((j, i) => ({ j: j.map((v, k) => (k % 2 ? v : v * dir)), wheels: (i ? m.right : m.left).wheels }));
    if (legs[0].j[2] < legs[1].j[2]) legs.reverse(); // the ankle further along leads
    return [...legs[0].j, ...legs[1].j, (legs[0].wheels / 90) * LEARN.wheels, (legs[1].wheels / 90) * LEARN.wheels,
      ...legs.map(({ j }) => (j[6] - j[4]) * LEARN.points)];
  });
  return rows[0].map((_, k) => Math.round(median(rows.map((r) => r[k])) * 1000) / 1000);
}

export const difference = (a, b) => Math.hypot(...a.map((v, k) => v - b[k]));

// The name of the closest example, or null. sure: at least two examples of that name are close.
export function recognise(examples, { legs, edge, shape }) {
  const close = examples.filter((e) => e.legs === legs && e.edge === edge && e.shape.length === shape.length)
    .map((e) => ({ name: e.name, d: difference(e.shape, shape) })).filter((e) => e.d < LEARN.near).sort((a, b) => a.d - b.d);
  return close.length ? { name: close[0].name, sure: close.filter((e) => e.name === close[0].name).length > 1 } : null;
}

// Adds a named slide to the examples; id: the slide it came from, so that a second choice replaces the first.
export function learn(examples, slide, name) {
  const at = examples.findIndex((e) => e.id === slide.id);
  if (at >= 0) examples.splice(at, 1);
  examples.push({ id: slide.id, name, legs: slide.legs, edge: slide.edge, shape: slide.shape });
  const same = examples.filter((e) => e.name === name);
  if (same.length > LEARN.keep) examples.splice(examples.indexOf(same[0]), 1);
}
