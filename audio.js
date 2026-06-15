// All sound effects and background music are synthesized on the fly with
// the Web Audio API — no external audio files to download or license.

import { AUDIO } from "./constants.js";

let audioCtx = null;
let musicGain = null;
let sfxGain = null;
let muted = localStorage.getItem(AUDIO.MUTED_STORAGE_KEY) === "true";

let musicTimer = null;
let nextNoteTime = 0;
let currentStep = 0;

// Lo-fi minor pentatonic loop: a sparse bass line plus a soft pad chord
// that changes every bar. STEPS_PER_BAR 8th notes, 2 bars per loop.
const STEPS_PER_BAR = 8;
const BASS_SEMITONES = [0, null, 7, null, 5, null, 3, null, 0, null, 7, null, 10, null, 7, null];
const PAD_CHORDS = [
  [0, 3, 7], // i
  [5, 8, 12], // iv
];
const ROOT_FREQ = 110; // A2

function semitoneToFreq(root, semitone) {
  return root * Math.pow(2, semitone / 12);
}

function ensureContext() {
  if (audioCtx) return;
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();

  musicGain = audioCtx.createGain();
  musicGain.gain.value = muted ? 0 : AUDIO.MUSIC_VOLUME;
  musicGain.connect(audioCtx.destination);

  sfxGain = audioCtx.createGain();
  sfxGain.gain.value = muted ? 0 : AUDIO.SFX_VOLUME;
  sfxGain.connect(audioCtx.destination);
}

// Must be called from a user-gesture handler (e.g. a click) so the browser
// allows audio playback, and starts the background music loop.
export function initAudio() {
  ensureContext();
  if (audioCtx.state === "suspended") audioCtx.resume();
  if (!musicTimer) startMusic();
}

export function isMuted() {
  return muted;
}

export function setMuted(value) {
  muted = value;
  localStorage.setItem(AUDIO.MUTED_STORAGE_KEY, String(muted));
  if (!musicGain || !sfxGain) return;
  musicGain.gain.value = muted ? 0 : AUDIO.MUSIC_VOLUME;
  sfxGain.gain.value = muted ? 0 : AUDIO.SFX_VOLUME;
}

export function toggleMuted() {
  setMuted(!muted);
  return muted;
}

// --- Sound effects ---

function playTone({ freq, endFreq, duration, type = "sine", gain = 0.3, attack = 0.005 }) {
  ensureContext();
  const now = audioCtx.currentTime;

  const osc = audioCtx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration);

  const env = audioCtx.createGain();
  env.gain.setValueAtTime(0, now);
  env.gain.linearRampToValueAtTime(gain, now + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  osc.connect(env);
  env.connect(sfxGain);
  osc.start(now);
  osc.stop(now + duration + 0.05);
}

function playNoiseBurst({ duration, gain = 0.3, filterFreq = 1000, filterType = "lowpass", endFilterFreq }) {
  ensureContext();
  const now = audioCtx.currentTime;

  const bufferSize = Math.floor(audioCtx.sampleRate * duration);
  const buffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;

  const noise = audioCtx.createBufferSource();
  noise.buffer = buffer;

  const filter = audioCtx.createBiquadFilter();
  filter.type = filterType;
  filter.frequency.setValueAtTime(filterFreq, now);
  if (endFilterFreq) filter.frequency.exponentialRampToValueAtTime(endFilterFreq, now + duration);

  const env = audioCtx.createGain();
  env.gain.setValueAtTime(gain, now);
  env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  noise.connect(filter);
  filter.connect(env);
  env.connect(sfxGain);
  noise.start(now);
}

export function playJumpSound() {
  playTone({ freq: 320, endFreq: 660, duration: 0.18, type: "triangle", gain: 0.28 });
}

export function playRollSound() {
  playNoiseBurst({ duration: 0.22, gain: 0.22, filterFreq: 1200, filterType: "lowpass", endFilterFreq: 200 });
}

export function playLaneChangeSound() {
  playTone({ freq: 500, duration: 0.07, type: "square", gain: 0.12 });
}

export function playCrashSound() {
  playNoiseBurst({ duration: 0.4, gain: 0.3, filterFreq: 1500, filterType: "lowpass", endFilterFreq: 80 });
  playTone({ freq: 160, endFreq: 40, duration: 0.45, type: "sawtooth", gain: 0.25, attack: 0.01 });
}

// --- Background music ---

function scheduleBassNote(semitone, time) {
  const osc = audioCtx.createOscillator();
  osc.type = "triangle";
  osc.frequency.setValueAtTime(semitoneToFreq(ROOT_FREQ, semitone), time);

  const env = audioCtx.createGain();
  env.gain.setValueAtTime(0, time);
  env.gain.linearRampToValueAtTime(0.5, time + 0.01);
  env.gain.exponentialRampToValueAtTime(0.0001, time + 0.35);

  osc.connect(env);
  env.connect(musicGain);
  osc.start(time);
  osc.stop(time + 0.4);
}

function schedulePadChord(chord, time, duration) {
  for (const semitone of chord) {
    const osc = audioCtx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(semitoneToFreq(ROOT_FREQ * 2, semitone), time);

    const env = audioCtx.createGain();
    env.gain.setValueAtTime(0, time);
    env.gain.linearRampToValueAtTime(0.15, time + 0.3);
    env.gain.linearRampToValueAtTime(0, time + duration);

    osc.connect(env);
    env.connect(musicGain);
    osc.start(time);
    osc.stop(time + duration + 0.05);
  }
}

function scheduler() {
  const secondsPerStep = (60 / AUDIO.MUSIC_TEMPO_BPM) / 2; // 8th notes
  const lookahead = 0.1; // seconds

  while (nextNoteTime < audioCtx.currentTime + lookahead) {
    const bar = Math.floor(currentStep / STEPS_PER_BAR) % PAD_CHORDS.length;
    if (currentStep % STEPS_PER_BAR === 0) {
      schedulePadChord(PAD_CHORDS[bar], nextNoteTime, secondsPerStep * STEPS_PER_BAR);
    }

    const semitone = BASS_SEMITONES[currentStep % BASS_SEMITONES.length];
    if (semitone !== null) {
      scheduleBassNote(semitone, nextNoteTime);
    }

    nextNoteTime += secondsPerStep;
    currentStep = (currentStep + 1) % (STEPS_PER_BAR * PAD_CHORDS.length);
  }

  musicTimer = setTimeout(scheduler, 25);
}

export function startMusic() {
  ensureContext();
  if (musicTimer) return;
  currentStep = 0;
  nextNoteTime = audioCtx.currentTime + 0.05;
  scheduler();
}

export function stopMusic() {
  if (musicTimer) {
    clearTimeout(musicTimer);
    musicTimer = null;
  }
}
