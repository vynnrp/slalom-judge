// The slides the app knows, and what each one requires before its distance counts.
// This is the file to edit when a rule changes or a slide is added.
//
// Measurements (all from the picture, so they do not depend on the skater's size):
//   lift   height of the free skate above the sliding skate, in leg lengths. 0 = both skates down.
//   across how long the sliding skate looks along the direction of travel, in leg lengths.
//          About 0.35 when it rolls forwards, smaller when it is turned sideways to slide.
//   pitch  how much higher the sliding skate's heel is than its toe, in leg lengths.
//          0.05 to 0.17 on four wheels in Chawis's clips; higher = on the toe wheel, negative = on the heel wheel.

export const RULES = {
  liftStart: .17,     // the free leg must be this high before the distance starts
  liftKeep: 0.12,     // and the distance ends once it drops below this
  acrossMax: 0.32,    // the sliding skate must be turned at least this far sideways to start
  startMs: 60,        // the start conditions must hold this long
  endMs: 220,         // the leg may dip below liftKeep this long (the pose model flickers)
  breakMs: 150,       // two frames this close together with the sliding skate off its path end the slide
  minSpeed: 0.5,      // m/s; slower than this is standing, not sliding
  offLine: 0.6,       // metres the skate may leave its path, towards or away from the camera, before it counts as a jump or a fall
  maxGapMs: 90,       // average time between pictures; with fewer than about 11 a second the cones cannot be followed
  minMetres: 1,       // shorter than this is not reported
};

// Checked from top to bottom; the first match names the slide. Level: rulebook 2026, Appendix C.
export const SLIDES = [
  { name: 'Toe Fast', level: 'A', pitch: [0.28, Infinity] },   // not yet checked against a real clip
  { name: 'Heel Fast', level: 'A', pitch: [-Infinity, -0.08] }, // not yet checked against a real clip
  { name: 'Fast Slide', level: 'B', pitch: [-0.08, 0.28] },     // tuned on Chawis's four clips
];

export const nameSlide = (pitch) => SLIDES.find((s) => pitch >= s.pitch[0] && pitch < s.pitch[1]) ?? null;
