// All tunable values live here so they're easy to find and adjust during playtesting.

export const CAMERA = {
  width: 640,
  height: 480,
};

// MediaPipe Pose Landmarker model + runtime config (Section 5.1 of PRD)
export const POSE_MODEL = {
  modelAssetPath:
    "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
  delegate: "GPU", // falls back to CPU automatically if unavailable
  runningMode: "VIDEO",
  numPoses: 1,
};

// Landmark indices used by the classifier (Section 4.3 of PRD)
export const LANDMARKS = {
  NOSE: 0,
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
};

export const VISIBILITY_THRESHOLD = 0.5;

// Smoothing + calibration (Section 5.2-5.3 of PRD)
export const SMOOTHING_WINDOW = 4; // frames
export const CALIBRATION_DURATION_MS = 3000;

// Gesture thresholds, relative to the calibrated baseline (Section 5.4 of PRD).
// Tune these during playtesting.
export const THRESHOLDS = {
  LANE_X: 0.12, // shoulderCenterX delta to trigger a lane change
  CENTER_X: 0.06, // shoulderCenterX delta to be considered "centered"
  JUMP_Y: 0.058, // shoulderCenterY delta (rising) to trigger a jump
  ROLL_Y: 0.24, // shoulderCenterY delta (falling) to trigger a roll/duck
};

export const COOLDOWNS = {
  LANE_MS: 300,
  VERTICAL_MS: 800,
};

// --- Game world (Section 6 of PRD) ---

export const LANES = {
  COUNT: 3,
  WIDTH: 2.5, // distance between adjacent lane centers, world units
  CHANGE_DURATION_MS: 200, // lerp duration for lane transitions
};

// x position of each lane center, e.g. [-2.5, 0, 2.5]
export const LANE_POSITIONS = Array.from(
  { length: LANES.COUNT },
  (_, i) => (i - (LANES.COUNT - 1) / 2) * LANES.WIDTH
);

export const WORLD = {
  INITIAL_SPEED: 12, // units/sec
  SPEED_INCREASE: 0.5, // units/sec
  SPEED_INCREASE_INTERVAL_MS: 10000,
  TRACK_WIDTH: 9, // world units, covers all lanes plus margin
  TILE_LENGTH: 10,
  TILE_COUNT: 12, // total tiles in the recycling pool
};

export const PLAYER = {
  WIDTH: 0.5,
  HEIGHT: 1.8,
  DEPTH: 0.5,
  JUMP_IMPULSE: 11, // units/sec
  GRAVITY: 24, // units/sec^2
  DUCK_DURATION_MS: 600,
  FAST_FALL_VELOCITY: -16, // units/sec, set when rolling while airborne to drop faster
};

export const OBSTACLES = {
  SPAWN_Z: -40, // world units ahead of the player
  DESPAWN_Z: 5, // world units behind the player
  MIN_GAP_SECONDS: 3, // minimum time between obstacles at current speed
  DEPTH: 1, // along z
};

export const SCORE = {
  POINTS_PER_UNIT: 1, // 1 point per meter of distance survived
  STORAGE_KEY: "bodyrun_best_score",
  NAME_STORAGE_KEY: "bodyrun_best_score_name",
  PLAYER_NAME_STORAGE_KEY: "bodyrun_player_name",
};

// Difficulty ramps linearly from 0 (game start) to 1 at RAMP_SECONDS of
// survival, and is used to scale obstacle gap, type mix, and combo chance.
export const DIFFICULTY = {
  RAMP_SECONDS: 120,
  MIN_GAP_SECONDS_HARD: 1.8, // obstacle gap (seconds) at max difficulty
  COMBO_CHANCE_MAX: 0.25, // chance a forced jump/duck spawns with a quick follow-up of the other type
  COMBO_GAP_SECONDS: 1.1, // time gap between the two obstacles in a combo, regardless of speed
};

// All sound is synthesized with the Web Audio API (no external assets), so
// it's free and loads instantly.
export const AUDIO = {
  MUTED_STORAGE_KEY: "bodyrun_audio_muted",
  MUSIC_VOLUME: 0.12,
  SFX_VOLUME: 0.3,
  MUSIC_TEMPO_BPM: 96,
};
