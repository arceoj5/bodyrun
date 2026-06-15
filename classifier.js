// Rolling-average smoother, baseline calibration, and threshold logic that
// converts shoulder-center movement into discrete GameEvents.

import {
  LANDMARKS,
  VISIBILITY_THRESHOLD,
  SMOOTHING_WINDOW,
  CALIBRATION_DURATION_MS,
  THRESHOLDS,
  COOLDOWNS,
} from "./constants.js";

export const GameEvent = {
  LANE_LEFT: "LANE_LEFT",
  LANE_RIGHT: "LANE_RIGHT",
  CENTER: "CENTER",
  JUMP: "JUMP",
  ROLL: "ROLL",
};

function average(points) {
  const sum = points.reduce(
    (acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }),
    { x: 0, y: 0 }
  );
  return { x: sum.x / points.length, y: sum.y / points.length };
}

export class Classifier {
  constructor() {
    this.smoothBuffer = [];
    this.baseline = null;
    this.calibrating = false;
    this.calibrationStart = 0;
    this.calibrationSamples = [];
    this.currentLane = GameEvent.CENTER;
    this.lastLaneEventTime = -Infinity;
    this.lastVerticalEventTime = -Infinity;
  }

  // Begin the 3-second baseline capture. The player should be standing
  // upright in the center of the frame.
  startCalibration(now) {
    this.calibrating = true;
    this.calibrationStart = now;
    this.calibrationSamples = [];
    this.baseline = null;
  }

  // Returns { events, shoulderCenter, calibrating, calibrationProgress, dx, dy }
  // events is an array of GameEvent values emitted this frame (usually 0 or 1).
  processFrame(landmarks, now) {
    const leftShoulder = landmarks[LANDMARKS.LEFT_SHOULDER];
    const rightShoulder = landmarks[LANDMARKS.RIGHT_SHOULDER];

    const visible =
      (leftShoulder.visibility ?? 1) >= VISIBILITY_THRESHOLD &&
      (rightShoulder.visibility ?? 1) >= VISIBILITY_THRESHOLD;

    if (!visible) {
      return { events: [], shoulderCenter: null, calibrating: this.calibrating };
    }

    const shoulderCenter = {
      x: (leftShoulder.x + rightShoulder.x) / 2,
      y: (leftShoulder.y + rightShoulder.y) / 2,
    };

    this.smoothBuffer.push(shoulderCenter);
    if (this.smoothBuffer.length > SMOOTHING_WINDOW) {
      this.smoothBuffer.shift();
    }
    const smoothed = average(this.smoothBuffer);

    if (this.calibrating) {
      this.calibrationSamples.push(smoothed);
      const elapsed = now - this.calibrationStart;

      if (elapsed >= CALIBRATION_DURATION_MS) {
        this.baseline = average(this.calibrationSamples);
        this.calibrating = false;
        // fall through to classify this frame against the new baseline
      } else {
        return {
          events: [],
          shoulderCenter: smoothed,
          calibrating: true,
          calibrationProgress: elapsed / CALIBRATION_DURATION_MS,
        };
      }
    }

    const dx = smoothed.x - this.baseline.x;
    const dy = smoothed.y - this.baseline.y;
    const events = [];

    // Lane detection with hysteresis: only switch lanes once the
    // shoulder center crosses the LANE_X threshold, and re-center once
    // it returns within CENTER_X of baseline.
    let lane = this.currentLane;
    if (dx < -THRESHOLDS.LANE_X) {
      lane = GameEvent.LANE_LEFT;
    } else if (dx > THRESHOLDS.LANE_X) {
      lane = GameEvent.LANE_RIGHT;
    } else if (Math.abs(dx) <= THRESHOLDS.CENTER_X) {
      lane = GameEvent.CENTER;
    }

    if (lane !== this.currentLane && now - this.lastLaneEventTime >= COOLDOWNS.LANE_MS) {
      this.currentLane = lane;
      this.lastLaneEventTime = now;
      events.push(lane);
    }

    // Jump / roll detection. Y increases downward, so "rising" (jump) is
    // a negative delta and "falling" (duck) is a positive delta.
    if (now - this.lastVerticalEventTime >= COOLDOWNS.VERTICAL_MS) {
      if (dy < -THRESHOLDS.JUMP_Y) {
        events.push(GameEvent.JUMP);
        this.lastVerticalEventTime = now;
      } else if (dy > THRESHOLDS.ROLL_Y) {
        events.push(GameEvent.ROLL);
        this.lastVerticalEventTime = now;
      }
    }

    return { events, shoulderCenter: smoothed, calibrating: false, dx, dy };
  }
}
