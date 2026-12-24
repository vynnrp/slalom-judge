# Slide Judge

Names an inline freestyle slide and shows how many metres it went. The slide's name, its rank in the rulebook (A hardest to E) and the metres are shown on top of the video.
Rules follow the World Skate Inline Freestyle Rulebook 2026, chapter 9 and Appendix C.

## Open the app

* **Web:** https://vynnrp.github.io/slalom-judge/ (after the first visit it also works offline)
* **Windows:** double-click `Start Slide Judge (Windows).bat`
* **Mac:** double-click `Start Slide Judge (Mac).command` (first time: right-click, Open). Needs Python 3.

Press **เปิดวิดีโอ** for a clip or **กล้อง** for the live camera. A clip is the more exact of the two: it plays as slowly as the
device needs so that no frame is missed, and it uses a heavier, more exact body model. The live camera uses a lighter one and skips frames when the device is slow.

**Many skaters in one video.** Clips joined together and long recordings both work. Only one name and one distance show at a time, for the skater
who is on. They go away when the video cuts to another clip, the camera finds somebody else, the cones were out of the picture for a second, or 5 seconds after the slide.
Nothing measured for one skater is used for the next. The app does not recognise faces: a slide gets a number, not a skater's name. Parts where nothing
happens are played faster.

**Replay.** When a clip has been measured, it can be played again at 1×, ½× or ¼×. Drag the time bar to any moment, tap the video to play or stop, and use the two
buttons beside ▶ to go one picture back or forward. **‹ ›** go to the slide before and after. The bar shows where each slide is, ▶ beside a name plays only that slide,
and the metres count up with the picture. The live camera is recorded while it runs: **หยุดและดูซ้ำ** stops it, measures the recording and opens the replay.
The recording stays in the browser and is gone when another video is opened. If there has been no slide for a minute, it starts again.

**Correcting a name, and teaching new slides.** Tap the name to choose from all 86 slides in the rulebook. The app keeps the position of the legs in
that slide as an example, and gives the same name to later slides that look like it: with a question mark after one example, without after two.
The examples stay on the device and are not shared. **ลืมตัวอย่าง** at the top of the menu removes those of one name. How alike slides must be is in `src/learn.js`.

**Without cones** the app shows "Cones can't be detected. Unable to calculate meters."

**Filming:** the cones must be in the picture beside the skater, 1 m apart, on the camera's side of the lane, and green, yellow or
purple. Stand or sit in one place and turn the camera to follow the skater. Keep the whole body in the picture.

## What counts

The distance starts when all of these hold, and ends when the free leg comes down, the skater stops, hops or falls:

1. the free leg is off the floor, and the back leans less than 60 degrees (more is a fall)
2. the skate on the floor is turned sideways
3. the skater is moving

That is for slides on one leg. A slide on two legs starts when at least one skate is turned sideways and the skater is moving, and needs 2 m.

The name comes from the legs on the floor, the edge, the wheel angle, crossed legs and whether the other skate rolls:

* **Edge.** The leg on the side the skater travels towards slides on its inside edge. The other leg slides on its outside edge.
* **Wheel angle.** Within 30 degrees of level is all four wheels; more is the toe wheel (heel lifted) or the heel wheel (toe lifted).
  For one-leg toe and heel slides only the metres done with the wheels lifted count.

| | Names the app can give |
|---|---|
| Checked on real clips | Fast Slide |
| One leg, tested on altered clips | Toe Fast, Heel Fast, Back Slide, Heel/Toe Back Slide |
| Two legs, tested on made-up poses only | Powerslide, 5W and 2W Powerslide, Soul, Heel/Toe Soul, Fast Wheel, Toe and Heel Fast Wheel, Acid, 5W and 2W Acid, Cross Acid, 2W Cross Acid, Cross Acid Toe, Parallel, 2W Parallel |

Everything except Fast Slide is shown with a question mark until the judge picks the name. The other rulebook slides (all Forward and Backward ones, Magic, Cowboy,
Torque, Barrow, Mistrial, Unity / Savannah and the crossed Parallels) are measured but shown as "ท่า ?", for the judge to name. Clips of them are needed to do more.

The limits for each rule are in `src/slides.js`, with a comment on each. That is the file to edit when a rule changes.

## How the metres are measured

The cones are 1 m apart (rulebook 9.1.3.2). Reading the nearest cone straight off the picture is wrong once the camera turns, because
the skater is behind the cones. So the app works out from the cones where the camera stands and points in each frame,
and from that where the skate is on the floor. The screen rounds to the nearest half metre.

The body model was compared with 40 skate positions marked by eye in 20 pictures of these clips: middle error 0.04 leg lengths (0.06 with the
lighter model), and more than 0.2 leg lengths off in 1 picture (4 with the lighter model).

Results on Chawis's clips:

| Clip | Metres |
|---|---|
| IMG_8135 | 1.9 |
| IMG_8136 (ends in a fall) | 2.4 |
| IMG_8137 | 5.9 |
| IMG_8138 | 2.2 |

These have not been compared with a tape measure. Repeated runs differ by up to about 0.3 m.

## Known limits

* 4W Torque looks like Back Slide to the app. Other unnamed slides can also be mistaken for one of the names above, until the judge has named one or two of them.
* A hand on the floor or a fall makes a slide void (rulebook 9.6). The app ends the distance there but does not mark it void.
* One-leg slides under 2 m (rulebook 9.5.2.1) are still shown. Under 1 m they are not.
* The start and end lines of the slide area are not known to the app, so distance outside the area is counted too.
* Below about 20 frames per second the start and end are less exact.
  Below about 11 the app shows no metres and asks for a video instead.

## Files

```
src/slides.js   the rulebook's list, and the rules for each slide (edit this one)
src/judge.js    start, end and distance of a slide
src/cones.js    finds and numbers the cones
src/ground.js   works out the camera and turns picture points into metres
src/learn.js    recognises slides from examples the judge has named
src/scene.js    notices when the video moves on to another skater
src/app.js      screen, camera, video and replay
test/           npm test; the four clips as body points and cone boxes, without pictures
vendor/, models/  MediaPipe Tasks Vision 0.10.14 and its pose model (Apache 2.0)
```
