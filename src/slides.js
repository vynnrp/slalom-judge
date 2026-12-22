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
  minSpeed: 0.5,      // m/s; slower than this is standing, not sliding
  offLine: 0.6,       // metres the skate may leave its path, towards or away from the camera, before it counts as a jump or a fall
  maxGapMs: 90,       // average time between pictures; with fewer than about 11 a second the cones cannot be followed
  minMetres: 1,       // shorter than this is not reported
};

// Level: rulebook 2026, Appendix C (families Inside and Outside). `wheels` is the angle range in degrees.
// Where the wheels must be lifted, only the metres done with them lifted count.
const FLAT = [-30, 30], TOE = [30, Infinity], HEEL = [-Infinity, -30];
export const SLIDES = [
  { name: 'Fast Slide', level: 'B', edge: 'inside', wheels: FLAT }, // tuned on Chawis's four clips
  // Not yet checked against real clips:
  { name: 'Toe Fast', level: 'A', edge: 'inside', wheels: TOE },
  { name: 'Heel Fast', level: 'A', edge: 'inside', wheels: HEEL },
  { name: 'Back Slide', level: 'B', edge: 'outside', wheels: FLAT },
  { name: 'Toe Back Slide', level: 'A', edge: 'outside', wheels: TOE },
  { name: 'Heel Back Slide', level: 'A', edge: 'outside', wheels: HEEL },
];

export const wheelsFit = (slide, angle) => angle >= slide.wheels[0] && angle < slide.wheels[1];
export const nameSlide = (edge, angle) => SLIDES.find((s) => s.edge === edge && wheelsFit(s, angle)) ?? null;
