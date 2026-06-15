// Webcam + MediaPipe pose tracking wired into discrete game events, driven
// by the game via callbacks.

import {
  PoseLandmarker,
  FilesetResolver,
  DrawingUtils,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";

import { CAMERA, POSE_MODEL } from "./constants.js";
import { Classifier } from "./classifier.js";

// opts: { videoEl, canvasEl, onEvent(event), onCalibrationProgress(0..1), onCalibrationDone(), onError(err) }
export async function initPoseController(opts) {
  const { videoEl, canvasEl, onEvent, onCalibrationProgress, onCalibrationDone, onError } = opts;

  const ctx = canvasEl.getContext("2d");
  const drawingUtils = new DrawingUtils(ctx);
  const classifier = new Classifier();

  let poseLandmarker;
  let lastVideoTime = -1;
  let calibrationDone = false;

  try {
    const vision = await FilesetResolver.forVisionTasks(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
    );

    poseLandmarker = await PoseLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: POSE_MODEL.modelAssetPath,
        delegate: POSE_MODEL.delegate,
      },
      runningMode: POSE_MODEL.runningMode,
      numPoses: POSE_MODEL.numPoses,
    });

    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: CAMERA.width, height: CAMERA.height },
      audio: false,
    });

    videoEl.srcObject = stream;

    await new Promise((resolve) => {
      videoEl.onloadedmetadata = () => {
        videoEl.play();
        canvasEl.width = videoEl.videoWidth;
        canvasEl.height = videoEl.videoHeight;
        resolve();
      };
    });
  } catch (err) {
    onError?.(err);
    return;
  }

  classifier.startCalibration(performance.now());

  function renderLoop() {
    if (videoEl.currentTime !== lastVideoTime) {
      lastVideoTime = videoEl.currentTime;
      const result = poseLandmarker.detectForVideo(videoEl, performance.now());
      processResult(result);
    }
    requestAnimationFrame(renderLoop);
  }

  function processResult(result) {
    ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);

    const landmarks = result.landmarks?.[0];
    if (!landmarks) return;

    drawingUtils.drawLandmarks(landmarks, { radius: 4 });
    drawingUtils.drawConnectors(landmarks, PoseLandmarker.POSE_CONNECTIONS);

    const classification = classifier.processFrame(landmarks, performance.now());

    if (classification.calibrating) {
      onCalibrationProgress?.(classification.calibrationProgress ?? 0);
      return;
    }

    if (!calibrationDone) {
      calibrationDone = true;
      onCalibrationDone?.();
    }

    for (const event of classification.events) {
      onEvent?.(event);
    }
  }

  requestAnimationFrame(renderLoop);
}
