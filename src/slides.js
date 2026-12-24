// The slides the app knows, and what each one requires before its distance counts.
// This is the file to edit when a rule changes or a slide is added.
//
// Measurements (all from the picture, so they do not depend on the skater's size):
//   lift   height of the free skate above the sliding skate, in leg lengths. 0 = both skates down.
//   across how long the sliding skate looks along the direction of travel, in leg lengths.
//          About 0.35 when it rolls forwards, smaller when it is turned sideways to slide.
//   wheels angle of the sliding skate in degrees: 0 = all four wheels on the floor, + = heel wheels lifted (on the
//          toe wheel), - = toe wheels lifted (on the heel wheel). Reads -5 to 15 on four wheels in Chawis's clips.
//   edge   which edge slides. The leg on the side the skater travels towards slides on its inside edge; the other
//          leg, reaching across the body, slides on its outside edge.

export const RULES = {
  liftStart: .17,     // the free leg must be this high before the distance starts
  liftKeep: 0.12,     // and the distance ends once it drops below this
  acrossMax: 0.32,    // the sliding skate must be turned at least this far sideways to start
  startMs: 60,        // the start conditions must hold this long
  endMs: 220,         // the leg may dip below liftKeep this long (the pose model flickers)
  leanMax: 60,        // degrees the back may lean to the side; more is a fall. Chawis's slides reach 45
  minSpeed: 0.5,      // m/s; slower than this is standing, not sliding
  offLine: 0.6,       // metres the skate may leave its path, towards or away from the camera, before it counts as a jump or a fall
  maxGapMs: 90,       // average time between pictures; with fewer than about 11 a second the cones cannot be followed
  // Slides on two legs. Rolling, braking and changing feet also have both skates down, so these ask for more.
  twoTurned: 0.17,    // at least one skate must look shorter than this along the direction of travel
  twoStartMs: 100,    // for this long
  twoStartSpeed: 1.5, // m/s, at the start
  twoMinMetres: 2,    // rulebook 9.5.2.1
  minMetres: 1,       // shorter than this is not reported
  // Long recordings with many skaters. A slide belongs to the next run when somebody else is seen (src/scene.js), or after:
  holdMs: 5000,       // this long without a slide
  conesLostMs: 1000,  // or the cones were out of the picture this long
};

// Every slide in the rulebook 2026, Appendix C: family, then technical level, hardest first.
export const RULEBOOK = {
  Inside: {
    A: ['Heel Fast', 'Toe Fast'], B: ['Fast Slide'],
    C: ['Heel Heel Magic', 'Heel Toe Magic', 'Toe Toe Magic', 'Heel Fast Wheel', 'Toe Fast Wheel'],
    D: ['Magic', 'Fast Wheel'], E: ['2W Powerslide', 'Heel/Toe Soul', '5W Powerslide', 'Soul', 'Powerslide'],
  },
  Outside: {
    A: ['Heel Heel Cowboy', 'Toe Toe Cowboy', 'Heel Toe Cowboy', '1W Torque', 'Heel/Toe Back Slide', '4W Torque'],
    B: ['Cowboy', 'Back Slide'], C: [],
    D: ['2W Cross Acid', '2W Royal Barrow', '2W Wheel Barrow', '2W Acid', 'Cross Acid Toe'],
    E: ['Royal Barrow', 'Wheel Barrow', 'Acid Toe', 'Cross Acid', 'Mistrial', '5W Acid', 'Acid'],
  },
  Forward: {
    A: ['Heel Heel 8 Cross', 'Toe Toe 8 Cross', 'Heel Toe 8 Cross', 'Heel Heel Cross UFO', 'Toe Toe Cross UFO', 'Heel Toe Cross UFO', '8 Cross'],
    B: ['2W UFO Special', 'Cross UFO', '2W Eagle', 'Eagle'], C: ['2W Snowplow', '2W UFO', 'UFO Special', 'UFO'], D: [], E: ['Snowplow'],
  },
  Backward: {
    A: ['2W Butterfly', 'Butterfly', 'V Heel Toe', 'V Toe Toe', 'Cross V', 'V Flat', 'Heel Cross Ernsui'],
    B: ['Toe Cross Ernsui', 'Cross Ernsui'], C: ['Heel Ernsui', 'Toe Ernsui', 'Heel Soyale', 'Toe Soyale', 'Ernsui'],
    D: ['2W Back Snowplow', '2W P-Star', 'Soyale'], E: ['5W P-Star', '8W Soyale', 'Back Snowplow', 'P-Star'],
  },
  Sideways: {
    A: ['Heel Heel Supercross Parallel', 'Toe Toe Supercross Parallel', 'Heel Supercross Parallel', 'Supercross Parallel', '2W Torque', 'Heel Heel Cross Parallel', 'Toe Toe Cross Parallel'],
    B: ['Heel Toe Cross Parallel', '8W Torque'], C: ['2W Unity / Savannah', 'Cross Parallel', '2W Parallel'], D: ['Unity / Savannah', 'Parallel'], E: [],
  },
};

// Technical level (A hardest, E easiest) of a slide, or ''.
export const rankOf = (name) => Object.values(RULEBOOK).flatMap((f) => Object.entries(f)).find(([, names]) => names.includes(name))?.[0] ?? '';

// Names the app is sure of, because they were checked against real clips. All others are shown with a question mark
// until the judge picks the name.
export const CHECKED = ['Fast Slide'];

// ---- Slides on one leg ----
// `wheels` is the angle range in degrees. Where the wheels must be lifted, only the metres done with them lifted count.
const FLAT = [-30, 30], TOE = [30, Infinity], HEEL = [-Infinity, -30];
export const ONE_LEG = [
  { name: 'Fast Slide', edge: 'inside', wheels: FLAT }, // tuned on Chawis's four clips
  { name: 'Toe Fast', edge: 'inside', wheels: TOE },
  { name: 'Heel Fast', edge: 'inside', wheels: HEEL },
  { name: 'Back Slide', edge: 'outside', wheels: FLAT }, // 4W Torque looks the same to the app
  { name: 'Heel/Toe Back Slide', edge: 'outside', wheels: TOE },
  { name: 'Heel/Toe Back Slide', edge: 'outside', wheels: HEEL },
];

export const wheelsFit = (slide, angle) => angle >= slide.wheels[0] && angle < slide.wheels[1];
export const nameOneLeg = (edge, angle) => ONE_LEG.find((s) => s.edge === edge && wheelsFit(s, angle)) ?? null;

// ---- Slides on two legs ----
// edge: of the skate that slides most. crossed: the legs are crossed.
// roll: 'forward' or 'backward' when the other skate rolls, null when both slide.
// slideAngle, otherAngle: wheel angles of the two skates.
// Returns null when the slide cannot be told from the picture; the judge then picks it from the list.
export function nameTwoLegs({ edge, crossed, roll, slideAngle, otherAngle }) {
  const slideUp = Math.abs(slideAngle) > 30, otherUp = Math.abs(otherAngle) > 30, up = slideUp + otherUp;
  if (!roll) return crossed || up === 1 ? null : up ? '2W Parallel' : 'Parallel';
  if (edge === 'outside') {
    if (crossed) return up === 2 ? '2W Cross Acid' : up === 0 ? 'Cross Acid' : slideAngle > 30 ? 'Cross Acid Toe' : null;
    return ['Acid', '5W Acid', '2W Acid'][up];
  }
  if (crossed) return null;
  if (roll === 'backward') return ['Powerslide', '5W Powerslide', '2W Powerslide'][up];
  if (otherUp) return slideUp ? (slideAngle > 0 ? 'Toe Fast Wheel' : 'Heel Fast Wheel') : 'Fast Wheel';
  return slideUp ? 'Heel/Toe Soul' : 'Soul';
}
