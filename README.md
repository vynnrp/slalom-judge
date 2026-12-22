# Slide Judge

Names an inline freestyle slide and shows how many metres it went. That is all the screen shows: the slide's name and the metres.
Rules follow the World Skate Inline Freestyle Rulebook 2026, chapter 9 and Appendix C.

## Open the app

* **Web:** https://vynnrp.github.io/slalom-judge/ (after the first visit it also works offline)
* **Windows:** double-click `Start Slide Judge (Windows).bat`
* **Mac:** double-click `Start Slide Judge (Mac).command` (first time: right-click, Open). Needs Python 3.

Press **เปิดวิดีโอ** for a clip or **กล้อง** for the live camera. A clip is the more exact of the two: it plays as slowly as the
device needs so that no frame is missed. The live camera skips frames when the device is slow.

**Filming:** the cones must be in the picture beside the skater, 1 m apart, on the camera's side of the lane, and green, yellow or
purple. Stand or sit in one place and turn the camera to follow the skater. Keep the whole body in the picture.

## What counts

The distance starts when all of these hold, and ends when the free leg comes down, the skater stops, hops or falls:

1. the free leg is off the floor
2. the skate on the floor is turned sideways
3. the skater is moving

The name comes from two things:

* **Edge.** The leg on the side the skater travels towards slides on its inside edge. The other leg, reaching across the body, slides on its outside edge.
* **Wheel angle of the sliding skate.** Within 30 degrees of level is all four wheels; more is the toe wheel (heel lifted) or the heel wheel (toe lifted).
  For toe and heel slides only the metres done with the wheels lifted count.

| | Four wheels | Toe wheel | Heel wheel |
|---|---|---|---|
| **Inside** | Fast Slide (B) | Toe Fast (A) | Heel Fast (A) |
| **Outside** | Back Slide (B) | Toe Back Slide (A) | Heel Back Slide (A) |

Only Fast Slide has been checked against real clips. The others are tested with altered copies of those clips.

The limits for each rule are in `src/slides.js`, with a comment on each. That is the file to edit when a rule changes.

## How the metres are measured

The cones are 1 m apart (rulebook 9.1.3.2). Reading the nearest cone straight off the picture is wrong once the camera turns, because
the skater is behind the cones. So the app works out from the cones where the camera stands and points in each frame,
and from that where the skate is on the floor. The screen rounds to the nearest half metre.

Results on Chawis's clips:

| Clip | Metres |
|---|---|
| IMG_8135 | 2.1 |
| IMG_8136 (ends in a fall) | 2.3 |
| IMG_8137 | 6.0 |
| IMG_8138 | 2.1 |

These have not been compared with a tape measure. Repeated runs differ by up to about 0.3 m.

## Known limits

* Every slide on one leg gets one of the six names above; Torque is not told apart from Back Slide. Slides on two legs are not measured.
* A hand on the floor or a fall makes a slide void (rulebook 9.6). The app ends the distance there but does not mark it void.
* Slides under 2 m (rulebook 9.5.2.1) are still shown. Under 1 m they are not.
* The start and end lines of the slide area are not known to the app, so distance outside the area is counted too.
* Below about 20 frames per second the start and end are less exact, and a hop after a fall can be added to the distance.
  Below about 11 the app shows no metres and asks for a video instead.

## Files

```
src/slides.js   the slides and their rules (edit this one)
src/judge.js    start, end and distance of a slide
src/cones.js    finds and numbers the cones
src/ground.js   works out the camera and turns picture points into metres
src/app.js      screen, camera and video
test/           npm test; the four clips as body points and cone boxes, without pictures
vendor/, models/  MediaPipe Tasks Vision 0.10.14 and its pose model (Apache 2.0)
```
