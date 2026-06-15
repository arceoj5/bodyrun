// Three.js scene, player, obstacles, collision, score, and game states.

import * as THREE from "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js";
import { LANES, LANE_POSITIONS, WORLD, PLAYER, OBSTACLES, SCORE, DIFFICULTY } from "./constants.js";
import { GameEvent } from "./classifier.js";
import { initPoseController } from "./controller.js";
import {
  initAudio,
  isMuted,
  toggleMuted,
  playJumpSound,
  playRollSound,
  playLaneChangeSound,
  playCrashSound,
} from "./audio.js";

const GameState = {
  MENU: "MENU",
  CALIBRATING: "CALIBRATING",
  PLAYING: "PLAYING",
  GAME_OVER: "GAME_OVER",
};

// --- Obstacle type definitions ---
// requiredAction: "jump" (player must be airborne above `height`),
// "duck" (player must be ducking), or "move" (no avoidance, must change lane).
// Taller than the player's max jump height so walls and duck-only beams
// can't be visually mistaken for jumpable obstacles.
const WALL_HEIGHT = 3.2;
const WALL_COLOR = 0xff4040;

// "forceWalls": the other two lanes get full-height walls (requiredAction
// "move"), so the player can't dodge into them — they must be in this
// obstacle's lane and perform the required jump/duck.
//
// baseWeight applies at difficulty 0, hardWeight at difficulty 1 (ramps
// linearly in between) — harder runs lean toward two-lane walls ("trains")
// and forced jump/duck patterns, and away from simple dodgeable obstacles.
const OBSTACLE_TYPES = [
  { name: "LOW_BARRIER", kind: "barrier", height: 0.6, color: 0xffa500, baseWeight: 1, hardWeight: 0.5 },
  { name: "HIGH_BEAM", kind: "beam", beamBottom: 0.9, beamThickness: 2.3, color: 0x40c4ff, baseWeight: 1, hardWeight: 0.5 },
  // A thin bar that can be cleared by jumping over it OR ducking under it.
  // forceWalls so the player can't dodge into another lane and must clear it.
  { name: "EITHER_BAR", kind: "either", barBottom: 0.95, barThickness: 0.25, color: 0xffe600, baseWeight: 2, hardWeight: 4, forceWalls: true },
  { name: "WIDE_BLOCK", kind: "wall", laneSpan: 2, baseWeight: 2, hardWeight: 5 },
  { name: "FORCED_JUMP", kind: "barrier", height: 0.6, color: 0xffa500, baseWeight: 3, hardWeight: 4, forceWalls: true },
  { name: "FORCED_DUCK", kind: "beam", beamBottom: 0.9, beamThickness: 2.3, color: 0x40c4ff, baseWeight: 3, hardWeight: 4, forceWalls: true },
];

const COLLISION_Z = (PLAYER.DEPTH + OBSTACLES.DEPTH) / 2;

// --- Three.js setup ---

const container = document.getElementById("gamecanvas");
const scoreEl = document.getElementById("score");
const gameOverEl = document.getElementById("game-over");
const finalScoreEl = document.getElementById("final-score");
const bestScoreEl = document.getElementById("best-score");
const restartBtn = document.getElementById("restart-btn");
const calibrationOverlayEl = document.getElementById("calibration-overlay");
const calibrationBarFillEl = document.getElementById("calibration-bar-fill");
const cameraErrorEl = document.getElementById("camera-error");
const webcamEl = document.getElementById("webcam");
const poseOverlayEl = document.getElementById("pose-overlay");
const startMenuEl = document.getElementById("start-menu");
const startBtn = document.getElementById("start-btn");
const cameraPreviewEl = document.getElementById("camera-preview");
const playerNameInput = document.getElementById("player-name-input");
const clearScoresBtn = document.getElementById("clear-scores-btn");

playerNameInput.value = localStorage.getItem(SCORE.PLAYER_NAME_STORAGE_KEY) ?? "";
playerNameInput.addEventListener("input", () => {
  localStorage.setItem(SCORE.PLAYER_NAME_STORAGE_KEY, playerNameInput.value.trim());
});

clearScoresBtn.addEventListener("click", () => {
  localStorage.removeItem(SCORE.STORAGE_KEY);
  localStorage.removeItem(SCORE.NAME_STORAGE_KEY);
});

const muteBtn = document.getElementById("mute-btn");
muteBtn.textContent = isMuted() ? "Unmute" : "Mute";
muteBtn.addEventListener("click", () => {
  muteBtn.textContent = toggleMuted() ? "Unmute" : "Mute";
});

const SKY_COLOR = 0x8fd3ff;

const scene = new THREE.Scene();
scene.background = new THREE.Color(SKY_COLOR);
scene.fog = new THREE.Fog(SKY_COLOR, 25, 70);

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 1000);
camera.position.set(0, 4, 8);
camera.lookAt(0, 1, -10);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
container.appendChild(renderer.domElement);

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// --- Lighting ---

scene.add(new THREE.AmbientLight(0xffffff, 0.8));
const sun = new THREE.DirectionalLight(0xfff4d6, 1.0);
sun.position.set(5, 10, 5);
scene.add(sun);

// --- Track (recycling tiles) ---

const BUILDING_COLORS = [0xd98c5f, 0xb8c4d8, 0xe0c068, 0x9bb6cc, 0xc97b63, 0x8fa6c2];

// City buildings lining each side of the track, recycled with the tiles.
function addBuildings(tile) {
  for (const side of [-1, 1]) {
    const x = side * (WORLD.TRACK_WIDTH / 2 + 3 + Math.random() * 4);
    const height = 4 + Math.random() * 14;
    const width = 4 + Math.random() * 4;

    const building = new THREE.Mesh(
      new THREE.BoxGeometry(width, height, WORLD.TILE_LENGTH * 0.9),
      new THREE.MeshStandardMaterial({ color: BUILDING_COLORS[Math.floor(Math.random() * BUILDING_COLORS.length)] })
    );
    building.position.set(x, height / 2, 0);
    tile.add(building);

    // A row of windows as a simple emissive strip.
    const windows = new THREE.Mesh(
      new THREE.BoxGeometry(width * 0.85, height * 0.85, WORLD.TILE_LENGTH * 0.92),
      new THREE.MeshStandardMaterial({ color: 0xfff6c2, emissive: 0xfff6c2, emissiveIntensity: 0.15, transparent: true, opacity: 0.25 })
    );
    windows.position.copy(building.position);
    tile.add(windows);
  }
}

const tiles = [];
for (let i = 0; i < WORLD.TILE_COUNT; i++) {
  const tile = new THREE.Group();

  const surface = new THREE.Mesh(
    new THREE.BoxGeometry(WORLD.TRACK_WIDTH, 0.5, WORLD.TILE_LENGTH),
    new THREE.MeshStandardMaterial({ color: i % 2 === 0 ? 0xb9bec8 : 0xaeb4c0 })
  );
  surface.position.y = -0.25;
  tile.add(surface);

  // Lane dividers between the 3 lanes
  for (const dividerX of [-LANES.WIDTH / 2, LANES.WIDTH / 2]) {
    const divider = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.04, WORLD.TILE_LENGTH),
      new THREE.MeshStandardMaterial({ color: 0xffe46b })
    );
    divider.position.set(dividerX, 0.01, 0);
    tile.add(divider);
  }

  addBuildings(tile);

  tile.position.z = -i * WORLD.TILE_LENGTH;
  scene.add(tile);
  tiles.push(tile);
}

const TRACK_TOTAL_LENGTH = WORLD.TILE_COUNT * WORLD.TILE_LENGTH;
const TILE_RECYCLE_Z = WORLD.TILE_LENGTH; // recycle once a tile passes this far behind the camera

// --- Player ---
// A simple blocky runner character: legs, torso, arms, head + hair.
// The group's origin sits at the character's feet so duck-scaling and
// jump-offset can be applied the same way as the old single-box mesh.

const PLAYER_COLORS = {
  shirt: 0xff5252,
  pants: 0x3a4a8c,
  skin: 0xffc99c,
  hair: 0x4a2f1a,
};

const legHeight = PLAYER.HEIGHT * 0.42;
const torsoHeight = PLAYER.HEIGHT * 0.4;
const headSize = PLAYER.HEIGHT * 0.22;
const hairHeight = headSize * 0.35;
const legWidth = PLAYER.WIDTH * 0.4;
const armWidth = PLAYER.WIDTH * 0.28;
const armLength = torsoHeight * 0.9;

const playerMesh = new THREE.Group();

const leftLeg = new THREE.Mesh(
  new THREE.BoxGeometry(legWidth, legHeight, PLAYER.DEPTH * 0.9),
  new THREE.MeshStandardMaterial({ color: PLAYER_COLORS.pants })
);
leftLeg.position.set(-PLAYER.WIDTH * 0.22, legHeight / 2, 0);
playerMesh.add(leftLeg);

const rightLeg = new THREE.Mesh(leftLeg.geometry, leftLeg.material);
rightLeg.position.set(PLAYER.WIDTH * 0.22, legHeight / 2, 0);
playerMesh.add(rightLeg);

const torso = new THREE.Mesh(
  new THREE.BoxGeometry(PLAYER.WIDTH, torsoHeight, PLAYER.DEPTH),
  new THREE.MeshStandardMaterial({ color: PLAYER_COLORS.shirt })
);
torso.position.y = legHeight + torsoHeight / 2;
playerMesh.add(torso);

const leftArm = new THREE.Mesh(
  new THREE.BoxGeometry(armWidth, armLength, armWidth),
  new THREE.MeshStandardMaterial({ color: PLAYER_COLORS.shirt })
);
leftArm.position.set(-(PLAYER.WIDTH / 2 + armWidth / 2), legHeight + torsoHeight - armLength / 2, 0);
playerMesh.add(leftArm);

const rightArm = new THREE.Mesh(leftArm.geometry, leftArm.material);
rightArm.position.set(PLAYER.WIDTH / 2 + armWidth / 2, legHeight + torsoHeight - armLength / 2, 0);
playerMesh.add(rightArm);

const head = new THREE.Mesh(
  new THREE.BoxGeometry(headSize, headSize, headSize),
  new THREE.MeshStandardMaterial({ color: PLAYER_COLORS.skin })
);
head.position.y = legHeight + torsoHeight + headSize / 2;
playerMesh.add(head);

const hair = new THREE.Mesh(
  new THREE.BoxGeometry(headSize * 1.05, hairHeight, headSize * 1.05),
  new THREE.MeshStandardMaterial({ color: PLAYER_COLORS.hair })
);
hair.position.y = head.position.y + headSize / 2 + hairHeight / 2;
playerMesh.add(hair);

scene.add(playerMesh);

const player = {
  laneIndex: 1, // 0 = left, 1 = center, 2 = right
  previousLaneIndex: 1, // lane to revert to if a lane change is blocked by a side hit
  jumpOffset: 0, // height above ground
  jumpVelocity: 0,
  isJumping: false,
  isFastFalling: false,
  isDucking: false,
  duckTimeRemaining: 0,
};

const ROLL_RADIUS = PLAYER.HEIGHT * 0.3;
const ROLL_SCALE = 0.7;

function updatePlayerMesh() {
  const targetX = LANE_POSITIONS[player.laneIndex];
  playerMesh.position.x += (targetX - playerMesh.position.x) * Math.min(1, (1000 / LANES.CHANGE_DURATION_MS) * lastDelta);

  if (player.isDucking) {
    // Tuck into a ball and tumble forward (somersault) for the duration of the roll.
    const rollProgress = 1 - player.duckTimeRemaining / PLAYER.DUCK_DURATION_MS;
    playerMesh.scale.setScalar(ROLL_SCALE);
    playerMesh.position.y = player.jumpOffset + ROLL_RADIUS;
    playerMesh.rotation.x = -rollProgress * Math.PI * 2;

    leftLeg.rotation.x = -1.4;
    rightLeg.rotation.x = -1.4;
    leftArm.rotation.x = -1.2;
    rightArm.rotation.x = -1.2;
  } else {
    playerMesh.scale.setScalar(1);
    playerMesh.position.y = player.jumpOffset;
    playerMesh.rotation.x = 0;

    if (player.isJumping) {
      // Jump pose: knees tucked up, arms swept back.
      leftLeg.rotation.x = 1.4;
      rightLeg.rotation.x = 1.4;
      leftArm.rotation.x = -0.9;
      rightArm.rotation.x = -0.9;
    } else {
      // Running animation: swing arms/legs while grounded.
      const swing = Math.sin(elapsedTime * worldSpeed * 0.8) * 0.6;
      leftLeg.rotation.x = swing;
      rightLeg.rotation.x = -swing;
      leftArm.rotation.x = -swing;
      rightArm.rotation.x = swing;
    }
  }
}

// --- Obstacles ---

const obstacles = [];

function pickObstacleType(difficulty) {
  const weights = OBSTACLE_TYPES.map((t) => t.baseWeight + (t.hardWeight - t.baseWeight) * difficulty);
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);
  let r = Math.random() * totalWeight;
  for (let i = 0; i < OBSTACLE_TYPES.length; i++) {
    r -= weights[i];
    if (r <= 0) return OBSTACLE_TYPES[i];
  }
  return OBSTACLE_TYPES[OBSTACLE_TYPES.length - 1];
}

const POLE_MATERIAL = new THREE.MeshStandardMaterial({ color: 0x707880 });
const STRIPE_MATERIAL = new THREE.MeshStandardMaterial({ color: 0xffffff });
const FOOT_MATERIAL = new THREE.MeshStandardMaterial({ color: 0x555555 });

// Spawns a single-lane jump barrier, duck gate, or either-bar in `lane` at
// `spawnZ`. Each is a small group so it looks like a grounded physical
// barrier rather than a floating box.
function spawnLaneObstacle(lane, type, spawnZ) {
  const width = LANES.WIDTH - 0.3;
  const x = LANE_POSITIONS[lane];
  const group = new THREE.Group();

  let height;
  let requiredAction;

  if (type.kind === "beam" || type.kind === "either") {
    const barBottom = type.kind === "beam" ? type.beamBottom : type.barBottom;
    const barThickness = type.kind === "beam" ? type.beamThickness : type.barThickness;
    requiredAction = type.kind === "beam" ? "duck" : "either";
    height = barBottom + (type.kind === "either" ? barThickness : 0); // "either" jump must clear the top

    const bar = new THREE.Mesh(
      new THREE.BoxGeometry(width, barThickness, OBSTACLES.DEPTH),
      new THREE.MeshStandardMaterial({ color: type.color })
    );
    bar.position.y = barBottom + barThickness / 2;
    group.add(bar);

    // Support poles ground the bar, like a height-restriction gate.
    const poleWidth = 0.15;
    for (const poleX of [-(width / 2 - poleWidth), width / 2 - poleWidth]) {
      const pole = new THREE.Mesh(new THREE.BoxGeometry(poleWidth, barBottom, poleWidth), POLE_MATERIAL);
      pole.position.set(poleX, barBottom / 2, 0);
      group.add(pole);
    }
  } else {
    // Jump barrier — a striped roadwork barricade with feet.
    requiredAction = "jump";
    height = type.height;

    const board = new THREE.Mesh(
      new THREE.BoxGeometry(width, height, OBSTACLES.DEPTH),
      new THREE.MeshStandardMaterial({ color: type.color })
    );
    board.position.y = height / 2;
    group.add(board);

    for (const stripeX of [-width * 0.22, width * 0.22]) {
      const stripe = new THREE.Mesh(
        new THREE.BoxGeometry(width * 0.18, height * 1.3, OBSTACLES.DEPTH * 1.05),
        STRIPE_MATERIAL
      );
      stripe.position.set(stripeX, height / 2, 0);
      stripe.rotation.z = Math.PI / 4;
      group.add(stripe);
    }

    for (const footX of [-width / 2 + 0.2, width / 2 - 0.2]) {
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.1, OBSTACLES.DEPTH * 1.3), FOOT_MATERIAL);
      foot.position.set(footX, 0.05, 0);
      group.add(foot);
    }
  }

  group.position.set(x, 0, spawnZ);
  scene.add(group);
  obstacles.push({ mesh: group, lanes: [lane], requiredAction, height });
}

const WALL_STRIPE_MATERIAL = new THREE.MeshStandardMaterial({ color: 0xffe46b });
const WALL_WINDOW_MATERIAL = new THREE.MeshStandardMaterial({
  color: 0xbfe9ff,
  emissive: 0xbfe9ff,
  emissiveIntensity: 0.3,
});

// Spawns a full-height wall spanning `span` lanes starting at `startLane`,
// at `spawnZ`. Always a collision if the player is in one of these lanes ("move").
// Styled like a train car with a warning stripe and window strip.
function spawnWall(startLane, span, spawnZ) {
  const lanes = [];
  for (let i = 0; i < span; i++) lanes.push(startLane + i);

  const width = span * LANES.WIDTH - 0.3;
  const x = LANE_POSITIONS[startLane] + ((span - 1) * LANES.WIDTH) / 2;
  const group = new THREE.Group();

  const body = new THREE.Mesh(
    new THREE.BoxGeometry(width, WALL_HEIGHT, OBSTACLES.DEPTH),
    new THREE.MeshStandardMaterial({ color: WALL_COLOR })
  );
  body.position.y = WALL_HEIGHT / 2;
  group.add(body);

  const stripe = new THREE.Mesh(
    new THREE.BoxGeometry(width * 1.01, WALL_HEIGHT * 0.15, OBSTACLES.DEPTH * 1.02),
    WALL_STRIPE_MATERIAL
  );
  stripe.position.y = WALL_HEIGHT * 0.6;
  group.add(stripe);

  const windowStrip = new THREE.Mesh(
    new THREE.BoxGeometry(width * 0.95, WALL_HEIGHT * 0.2, OBSTACLES.DEPTH * 1.02),
    WALL_WINDOW_MATERIAL
  );
  windowStrip.position.y = WALL_HEIGHT * 0.85;
  group.add(windowStrip);

  group.position.set(x, 0, spawnZ);
  scene.add(group);
  obstacles.push({ mesh: group, lanes, requiredAction: "move", height: WALL_HEIGHT });
}

// A "forceWalls" type: a jump barrier or duck beam in one random lane, with
// full-height walls in the other two lanes so the player can't dodge into them.
function spawnForcedPattern(type, spawnZ) {
  const safeLane = Math.floor(Math.random() * LANES.COUNT);
  for (let lane = 0; lane < LANES.COUNT; lane++) {
    if (lane === safeLane) {
      spawnLaneObstacle(lane, type, spawnZ);
    } else {
      spawnWall(lane, 1, spawnZ);
    }
  }
}

function spawnObstacle(difficulty) {
  const type = pickObstacleType(difficulty);

  if (type.forceWalls) {
    spawnForcedPattern(type, OBSTACLES.SPAWN_Z);

    // At higher difficulty, occasionally follow up with the opposite forced
    // pattern close behind — a quick jump-then-duck (or duck-then-jump) combo.
    if (Math.random() < DIFFICULTY.COMBO_CHANCE_MAX * difficulty) {
      const otherType = OBSTACLE_TYPES.find((t) =>
        type.name === "FORCED_JUMP" ? t.name === "FORCED_DUCK" : t.name === "FORCED_JUMP"
      );
      spawnForcedPattern(otherType, OBSTACLES.SPAWN_Z - worldSpeed * DIFFICULTY.COMBO_GAP_SECONDS);
    }
    return;
  }

  if (type.kind === "wall") {
    const startLane = Math.random() < 0.5 ? 0 : 1; // 2-lane wall: lanes 0-1 or 1-2
    spawnWall(startLane, type.laneSpan, OBSTACLES.SPAWN_Z);
    return;
  }

  spawnLaneObstacle(Math.floor(Math.random() * LANES.COUNT), type, OBSTACLES.SPAWN_Z);
}

let distanceSinceLastObstacle = 0;
let nextObstacleGap = 0;

function resetObstacleGap(speed, difficulty) {
  const minGapSeconds = OBSTACLES.MIN_GAP_SECONDS + (DIFFICULTY.MIN_GAP_SECONDS_HARD - OBSTACLES.MIN_GAP_SECONDS) * difficulty;
  nextObstacleGap = speed * minGapSeconds + Math.random() * speed * 1.5;
}

// --- Input actions ---
// Shared by keyboard input and body-gesture events from the pose controller.

function changeLane(delta) {
  const target = Math.min(LANES.COUNT - 1, Math.max(0, player.laneIndex + delta));
  if (target === player.laneIndex) return;
  player.previousLaneIndex = player.laneIndex;
  player.laneIndex = target;
  playLaneChangeSound();
}

function setLane(targetLane) {
  if (targetLane === player.laneIndex) return;
  player.previousLaneIndex = player.laneIndex;
  player.laneIndex = targetLane;
  playLaneChangeSound();
}

function doJump() {
  if (player.isJumping) return;
  // Jumping cancels a roll in progress.
  player.isDucking = false;
  player.duckTimeRemaining = 0;
  player.isJumping = true;
  player.jumpVelocity = PLAYER.JUMP_IMPULSE;
  playJumpSound();
}

function doRoll() {
  if (player.isJumping) {
    // Roll mid-air to accelerate the fall and land faster.
    player.jumpVelocity = PLAYER.FAST_FALL_VELOCITY;
    player.isFastFalling = true;
  } else if (!player.isDucking) {
    player.isDucking = true;
    player.duckTimeRemaining = PLAYER.DUCK_DURATION_MS;
  } else {
    return;
  }
  playRollSound();
}

// --- Input: keyboard ---

window.addEventListener("keydown", (e) => {
  if (state === GameState.MENU) {
    if (e.code === "Enter" || e.code === "Space") startCalibration();
    return;
  }

  if (state !== GameState.PLAYING) {
    if (e.code === "Enter" || e.code === "Space") restartGame();
    return;
  }

  switch (e.code) {
    case "ArrowLeft":
      changeLane(-1);
      break;
    case "ArrowRight":
      changeLane(1);
      break;
    case "ArrowUp":
      doJump();
      break;
    case "ArrowDown":
      doRoll();
      break;
  }
});

restartBtn.addEventListener("click", restartGame);

// --- Input: body gestures (pose controller) ---

function startCalibration() {
  startMenuEl.classList.add("hidden");
  calibrationOverlayEl.classList.remove("hidden");
  cameraPreviewEl.classList.remove("hidden");
  state = GameState.CALIBRATING;
  initAudio();

  initPoseController({
    videoEl: webcamEl,
    canvasEl: poseOverlayEl,
    onCalibrationProgress: (progress) => {
      calibrationBarFillEl.style.width = `${Math.round(progress * 100)}%`;
    },
    onCalibrationDone: () => {
      calibrationOverlayEl.classList.add("hidden");
      if (state === GameState.CALIBRATING) {
        state = GameState.PLAYING;
      }
    },
    onEvent: (event) => {
      if (state !== GameState.PLAYING) return;

      switch (event) {
        // The classifier's LANE_LEFT/RIGHT are based on raw (unmirrored) video
        // coordinates, which is the opposite of the mirrored on-screen view the
        // player sees themselves in — so these are swapped from what the names
        // suggest to match the player's perceived left/right.
        case GameEvent.LANE_LEFT:
          changeLane(1);
          break;
        case GameEvent.LANE_RIGHT:
          changeLane(-1);
          break;
        case GameEvent.CENTER:
          setLane(1);
          break;
        case GameEvent.JUMP:
          doJump();
          break;
        case GameEvent.ROLL:
          doRoll();
          break;
      }
    },
    onError: (err) => {
      console.error(err);
      calibrationOverlayEl.classList.add("hidden");
      cameraErrorEl.textContent =
        err.name === "NotAllowedError"
          ? "Camera permission denied — using keyboard controls."
          : `Camera error: ${err.message} — using keyboard controls.`;
      cameraErrorEl.classList.add("visible");
      if (state === GameState.CALIBRATING) {
        state = GameState.PLAYING;
      }
    },
  });
}

startBtn.addEventListener("click", startCalibration);

// --- Game state ---

let state = GameState.MENU;
let worldSpeed = WORLD.INITIAL_SPEED;
let elapsedTime = 0; // seconds, used for speed ramp
let distanceTraveled = 0;
let lastDelta = 0;

function getBestScore() {
  return Number(localStorage.getItem(SCORE.STORAGE_KEY) ?? 0);
}

function getBestScoreName() {
  return localStorage.getItem(SCORE.NAME_STORAGE_KEY) ?? "";
}

function setBestScore(score, name) {
  localStorage.setItem(SCORE.STORAGE_KEY, String(score));
  localStorage.setItem(SCORE.NAME_STORAGE_KEY, name);
}

function endGame() {
  state = GameState.GAME_OVER;
  playCrashSound();

  const finalScore = Math.floor(distanceTraveled * SCORE.POINTS_PER_UNIT);
  const previousBest = getBestScore();

  let best = previousBest;
  let bestName = getBestScoreName();
  if (finalScore > previousBest) {
    best = finalScore;
    bestName = playerNameInput.value.trim() || "Anonymous";
    setBestScore(best, bestName);
  }

  finalScoreEl.textContent = `Score: ${finalScore}`;
  bestScoreEl.textContent = bestName ? `Best: ${best} — ${bestName}` : `Best: ${best}`;
  gameOverEl.classList.add("visible");
}

function restartGame() {
  state = GameState.PLAYING;
  worldSpeed = WORLD.INITIAL_SPEED;
  elapsedTime = 0;
  distanceTraveled = 0;
  distanceSinceLastObstacle = 0;
  resetObstacleGap(worldSpeed, 0);

  player.laneIndex = 1;
  player.previousLaneIndex = 1;
  player.jumpOffset = 0;
  player.jumpVelocity = 0;
  player.isJumping = false;
  player.isFastFalling = false;
  player.isDucking = false;
  player.duckTimeRemaining = 0;
  playerMesh.position.x = LANE_POSITIONS[1];
  playerMesh.position.z = 0;

  for (const obstacle of obstacles) scene.remove(obstacle.mesh);
  obstacles.length = 0;

  gameOverEl.classList.remove("visible");
}

resetObstacleGap(worldSpeed, 0);

// --- Update ---

function updatePlayer(delta) {
  // Vertical (jump) physics
  if (player.isJumping) {
    player.jumpVelocity -= PLAYER.GRAVITY * delta;
    player.jumpOffset += player.jumpVelocity * delta;

    if (player.jumpOffset <= 0) {
      player.jumpOffset = 0;
      player.jumpVelocity = 0;
      player.isJumping = false;

      if (player.isFastFalling) {
        // Land out of a fast-fall straight into a roll.
        player.isFastFalling = false;
        player.isDucking = true;
        player.duckTimeRemaining = PLAYER.DUCK_DURATION_MS;
      }
    }
  }

  // Duck timer
  if (player.isDucking) {
    player.duckTimeRemaining -= delta * 1000;
    if (player.duckTimeRemaining <= 0) {
      player.isDucking = false;
    }
  }

  updatePlayerMesh();
}

function updateTrack(delta) {
  for (const tile of tiles) {
    tile.position.z += worldSpeed * delta;
    if (tile.position.z > TILE_RECYCLE_Z) {
      tile.position.z -= TRACK_TOTAL_LENGTH;
    }
  }
}

function updateObstacles(delta, difficulty) {
  distanceSinceLastObstacle += worldSpeed * delta;
  if (distanceSinceLastObstacle >= nextObstacleGap) {
    spawnObstacle(difficulty);
    distanceSinceLastObstacle = 0;
    resetObstacleGap(worldSpeed, difficulty);
  }

  for (let i = obstacles.length - 1; i >= 0; i--) {
    const obstacle = obstacles[i];
    obstacle.mesh.position.z += worldSpeed * delta;

    if (obstacle.mesh.position.z > OBSTACLES.DESPAWN_Z) {
      scene.remove(obstacle.mesh);
      obstacles.splice(i, 1);
      continue;
    }

    if (checkCollision(obstacle)) {
      endGame();
      return;
    }
  }
}

// The lane whose center the player's body is currently nearest to — this is
// the lane the player physically occupies right now, which may differ from
// player.laneIndex (the target lane) while a lane change is mid-lerp.
function currentOccupiedLane() {
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < LANE_POSITIONS.length; i++) {
    const dist = Math.abs(LANE_POSITIONS[i] - playerMesh.position.x);
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }
  return best;
}

function checkCollision(obstacle) {
  if (Math.abs(obstacle.mesh.position.z) > COLLISION_Z) return false;

  const currentLane = currentOccupiedLane();

  if (obstacle.lanes.includes(currentLane)) {
    // Front collision: the obstacle is in the lane the player's body
    // currently occupies, regardless of any in-progress lane change.
    switch (obstacle.requiredAction) {
      case "jump":
        return !(player.jumpOffset > obstacle.height);
      case "duck":
        return !player.isDucking;
      case "either":
        return !(player.isDucking || player.jumpOffset > obstacle.height);
      case "move":
        return true;
      default:
        return false;
    }
  }

  if (player.laneIndex !== currentLane && obstacle.lanes.includes(player.laneIndex)) {
    // Side collision: clipped an obstacle in the lane being entered before
    // arriving — block the lane change instead of killing the player.
    player.laneIndex = currentLane;
    player.previousLaneIndex = currentLane;
  }

  return false;
}

function updateScore(delta) {
  distanceTraveled += worldSpeed * delta;
  const score = Math.floor(distanceTraveled * SCORE.POINTS_PER_UNIT);
  scoreEl.textContent = String(score);
}

function updateWorldSpeed() {
  const steps = Math.floor(elapsedTime / (WORLD.SPEED_INCREASE_INTERVAL_MS / 1000));
  worldSpeed = WORLD.INITIAL_SPEED + steps * WORLD.SPEED_INCREASE;
}

// --- Main loop ---

const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);

  const delta = Math.min(clock.getDelta(), 0.1);
  lastDelta = delta;

  if (state === GameState.PLAYING) {
    elapsedTime += delta;
    const difficulty = Math.min(1, elapsedTime / DIFFICULTY.RAMP_SECONDS);
    updateWorldSpeed();
    updatePlayer(delta);
    updateTrack(delta);
    updateObstacles(delta, difficulty);
    updateScore(delta);
  }

  renderer.render(scene, camera);
}

playerMesh.position.x = LANE_POSITIONS[player.laneIndex];
animate();
