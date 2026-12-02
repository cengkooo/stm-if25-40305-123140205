// Main browser application controller (Phase 2 foundation: live webcam, overlay canvas, method toggle UI) // Summarizes file scope

import { CameraManager } from './camera.js'; // Imports WebRTC live webcam controller
import { PoseShoulderTracker } from './tracker-pose.js'; // Imports Method B MediaPipe Pose tracker module
import { ClassicShoulderTracker } from './tracker-classic.js'; // Imports Method A OpenCV optical flow tracker module
import { SignalChart } from './chart.js'; // Imports Canvas2D waveform chart module

const videoEl = document.getElementById('webcam-video'); // References live HTML5 video element
const overlayCanvas = document.getElementById('overlay-canvas'); // References overlay canvas layered atop video
const overlayCtx = overlayCanvas.getContext('2d'); // Acquires 2D rendering context for shoulder overlays
const chartCanvas = document.getElementById('signal-chart'); // References respiratory waveform chart canvas
const btnCamera = document.getElementById('btn-camera'); // References camera start/stop button
const btnMethodPose = document.getElementById('btn-method-pose'); // References Method B (Pose) switch button
const btnMethodClassic = document.getElementById('btn-method-classic'); // References Method A (Classic) switch button
const btnResetRoi = document.getElementById('btn-reset-roi'); // References ROI feature reset button
const errorBanner = document.getElementById('error-banner'); // References camera error alert banner
const cameraPlaceholder = document.getElementById('camera-placeholder'); // References idle camera overlay prompt
const statusBadge = document.getElementById('status-badge'); // References top-right camera status badge
const fpsReadout = document.getElementById('fps-readout'); // References live FPS counter chip
const methodReadout = document.getElementById('method-readout'); // References active method readout chip
const signalStatusEl = document.getElementById('signal-status'); // References signal readiness text element
const chartModeSelect = document.getElementById('chart-mode'); // References raw vs filtered display selector

const camera = new CameraManager(videoEl); // Instantiates webcam manager bound to video element
const poseTracker = new PoseShoulderTracker(); // Instantiates Method B tracker
const classicTracker = new ClassicShoulderTracker(); // Instantiates Method A tracker
const chart = new SignalChart(chartCanvas); // Instantiates real-time waveform chart

let activeMethod = 'pose'; // Tracks currently selected tracking method ('pose' or 'classic')
let rafId = null; // Stores active requestAnimationFrame handle for clean cancellation
let lastFrameTime = 0; // Stores previous frame timestamp for FPS calculation
let smoothedFps = 0; // Stores exponentially smoothed live FPS estimate

function showError(message) { // Displays visible error banner with troubleshooting text
  errorBanner.textContent = message; // Sets alert text content safely
  errorBanner.classList.remove('hidden'); // Reveals alert banner in layout
} // Ends showError

function clearError() { // Hides camera error banner when stream succeeds or resets
  errorBanner.textContent = ''; // Clears previous error message
  errorBanner.classList.add('hidden'); // Hides alert banner from layout
} // Ends clearError

function updateMethodButtons() { // Synchronizes UI toggle states and ROI button visibility
  const isPose = activeMethod === 'pose'; // Checks if Method B (Pose) is selected
  btnMethodPose.classList.toggle('active', isPose); // Highlights Pose button when active
  btnMethodClassic.classList.toggle('active', !isPose); // Highlights Classic button when active
  btnResetRoi.classList.toggle('hidden', isPose); // Shows ROI reset button only for Method A Classic
  methodReadout.textContent = isPose ? 'Metode: B (Pose)' : 'Metode: A (Klasik)'; // Updates active method chip label
} // Ends updateMethodButtons

function syncOverlayDimensions(width, height) { // Matches overlay canvas pixel buffer to live webcam resolution
  overlayCanvas.width = width; // Sets internal canvas pixel width
  overlayCanvas.height = height; // Sets internal canvas pixel height
} // Ends syncOverlayDimensions

function renderLoop(timestampMs) { // Runs per-frame webcam overlay rendering loop synchronized to display refresh
  if (!camera.isActive()) { // Stops loop gracefully if camera was turned off
    return; // Exits animation loop
  } // Ends active stream check

  if (lastFrameTime > 0) { // Computes instantaneous FPS after first frame
    const dtMs = timestampMs - lastFrameTime; // Measures elapsed milliseconds between frames
    if (dtMs > 0) { // Guards against zero-delta duplicate frames
      const instFps = 1000 / dtMs; // Converts frame delta to frames per second
      smoothedFps = smoothedFps > 0 ? smoothedFps * 0.85 + instFps * 0.15 : instFps; // Smooths FPS readout for readability
      fpsReadout.textContent = `FPS: ${smoothedFps.toFixed(1)}`; // Updates live FPS telemetry chip
    } // Ends positive delta guard
  } // Ends FPS update check
  lastFrameTime = timestampMs; // Records current high-resolution frame timestamp

  overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height); // Clears previous overlay frame drawings
  const tracker = activeMethod === 'pose' ? poseTracker : classicTracker; // Selects active tracking engine
  const frameResult = tracker.detect(videoEl, timestampMs); // Runs frame detection (Phase 2 renders live alignment overlay)
  tracker.drawOverlay(overlayCtx, overlayCanvas.width, overlayCanvas.height, frameResult.overlayData); // Draws method-specific overlay on live video

  rafId = requestAnimationFrame(renderLoop); // Schedules next animation frame
} // Ends renderLoop

async function handleCameraToggle() { // Starts or stops live webcam stream on user button click
  clearError(); // Clears any stale error banner before action
  if (camera.isActive()) { // Stops camera if stream is currently running
    if (rafId !== null) { // Cancels active animation loop if scheduled
      cancelAnimationFrame(rafId); // Stops per-frame loop
      rafId = null; // Clears handle
    } // Ends animation frame cancellation
    camera.stop(); // Releases webcam hardware tracks
    overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height); // Clears overlay canvas drawings
    cameraPlaceholder.classList.remove('hidden'); // Restores idle camera prompt
    btnCamera.textContent = 'Aktifkan Kamera'; // Resets button label to start action
    btnCamera.classList.remove('is-stop'); // Restores primary cyan button style
    statusBadge.textContent = 'Kamera nonaktif'; // Updates header badge text
    statusBadge.classList.remove('live'); // Removes green live indicator
    fpsReadout.textContent = 'FPS: --'; // Resets FPS counter display
    signalStatusEl.textContent = 'Menunggu kamera'; // Resets signal readiness label
    lastFrameTime = 0; // Resets frame timestamp tracker
    smoothedFps = 0; // Resets smoothed FPS tracker
    return; // Exits stop handler
  } // Ends stop camera branch

  btnCamera.disabled = true; // Prevents double-clicks while awaiting browser camera permission
  btnCamera.textContent = 'Membuka Kamera...'; // Shows pending permission status
  try { // Attempts to acquire webcam stream and initialize active tracker
    const dims = await camera.start(); // Prompts user permission and starts webcam playback
    syncOverlayDimensions(dims.width, dims.height); // Aligns overlay canvas resolution to webcam stream
    await (activeMethod === 'pose' ? poseTracker.init() : classicTracker.init()); // Initializes selected tracker foundation
    cameraPlaceholder.classList.add('hidden'); // Hides idle prompt once live video plays
    btnCamera.textContent = 'Matikan Kamera'; // Switches button label to stop action
    btnCamera.classList.add('is-stop'); // Applies red stop button styling
    statusBadge.textContent = 'Kamera aktif (Fase 2 Live)'; // Marks live preview state
    statusBadge.classList.add('live'); // Highlights status badge in green
    signalStatusEl.textContent = 'Fondasi siap (lanjut Fase 3)'; // Updates signal panel readiness text
    lastFrameTime = 0; // Resets FPS baseline before loop starts
    rafId = requestAnimationFrame(renderLoop); // Starts live video overlay render loop
  } catch (error) { // Displays clear user guidance when camera access fails
    showError(error.message); // Shows formatted error message in top banner
    btnCamera.textContent = 'Aktifkan Kamera'; // Restores start button label
    statusBadge.textContent = 'Gagal akses kamera'; // Updates badge to error summary
  } finally { // Re-enables button regardless of success or failure
    btnCamera.disabled = false; // Unlocks camera toggle button
  } // Ends try/catch/finally block
} // Ends handleCameraToggle

async function handleMethodSwitch(nextMethod) { // Switches active tracking method between Pose and Classic
  if (nextMethod === activeMethod) { // Ignores clicks on already-selected method
    return; // Exits early
  } // Ends no-op guard
  activeMethod = nextMethod; // Updates selected method state
  updateMethodButtons(); // Updates UI toggle button styling and chips
  if (camera.isActive()) { // Initializes newly selected tracker when webcam is already live
    await (activeMethod === 'pose' ? poseTracker.init() : classicTracker.init()); // Prepares active tracker
  } // Ends live init check
} // Ends handleMethodSwitch

btnCamera.addEventListener('click', handleCameraToggle); // Binds camera start/stop click handler
btnMethodPose.addEventListener('click', () => handleMethodSwitch('pose')); // Binds Method B button click
btnMethodClassic.addEventListener('click', () => handleMethodSwitch('classic')); // Binds Method A button click
btnResetRoi.addEventListener('click', () => classicTracker.resetFeatures()); // Binds ROI feature reset button
chartModeSelect.addEventListener('change', (e) => chart.setMode(e.target.value)); // Binds chart display mode dropdown

updateMethodButtons(); // Initializes UI toggle states on page load
chart.renderPlaceholder('Grafik sinyal real-time akan aktif pada Fase 4'); // Renders initial dark chart grid placeholder
