# BodyRun

A body-controlled 3D endless runner that runs entirely in the browser. Lean left/right to change lanes, jump to jump, and duck to roll under obstacles — no controller, just your webcam.

![BodyRun gameplay demo](assets/demo.gif)

Built with [Three.js](https://threejs.org/) for rendering, [MediaPipe Tasks Vision](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker) for pose detection, and the Web Audio API for fully synthesized music and sound effects (no external audio assets).

## Playing

BodyRun needs to be served over HTTP (camera access and ES module imports don't work from `file://`). From the project root:

```bash
python3 -m http.server 8000
# or: npx serve .
```

Then open `http://localhost:8000` in a browser that supports webcam access (Chrome/Edge recommended).

1. Enter your name (optional, used for the high score) and click **Start Calibration**.
2. Stand center-frame, upright, with your shoulders visible, for the 3-second calibration.
3. Play:
   - **Lean left / right** — change lanes
   - **Jump** — hop over low barriers
   - **Duck** — roll under beams
   - Arrow keys work as a fallback/alternative at any time.

If camera access is denied or unavailable, the game falls back to keyboard-only controls automatically.

## How it works

Each webcam frame is run through a MediaPipe pose model to get shoulder landmarks. The shoulder center's position is smoothed and compared against a calibrated baseline; horizontal and vertical deltas past configured thresholds are turned into discrete game events (`LANE_LEFT`, `LANE_RIGHT`, `CENTER`, `JUMP`, `ROLL`), which drive the same player actions as the keyboard controls.

## Project layout

| File | Responsibility |
|---|---|
| [`index.html`](index.html) | Page shell: canvas container, HUD, start menu, calibration overlay, webcam preview, game-over screen. |
| [`constants.js`](constants.js) | All tunable values in one place — camera/model config, gesture thresholds, world/player physics, obstacle spawn rules, difficulty ramp, audio settings. |
| [`controller.js`](controller.js) | Webcam capture + MediaPipe `PoseLandmarker` setup, per-frame pose detection loop, skeleton overlay drawing. |
| [`classifier.js`](classifier.js) | Converts smoothed shoulder-center position into calibrated, threshold-based `GameEvent`s. |
| [`audio.js`](audio.js) | Synthesizes all music and SFX live via the Web Audio API; handles mute state. |
| [`game.js`](game.js) | Three.js scene, track, player mesh/animation, obstacle spawning, collision detection, scoring, and the game state machine (`MENU → CALIBRATING → PLAYING → GAME_OVER`). |

## Tuning

Gameplay feel (gesture sensitivity, obstacle frequency, speed ramp, etc.) is controlled entirely through the values in [`constants.js`](constants.js) — adjust and reload to playtest.
