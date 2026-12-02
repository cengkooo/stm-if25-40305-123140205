// Main browser application controller wiring live webcam, Pose & Classic trackers, ROI drag, and signal buffer // Summarizes file scope

import { CameraManager } from './camera.js'; // Imports WebRTC live webcam controller
import { PoseShoulderTracker } from './tracker-pose.js'; // Imports Method B MediaPipe Pose tracker module
import { ClassicShoulderTracker } from './tracker-classic.js'; // Imports Method A OpenCV optical flow tracker module
import { SignalProcessor } from './signal-processing.js'; // Imports resampling, detrending, band-pass, and BPM module
import { SignalChart } from './chart.js'; // Imports Canvas2D waveform chart module

const videoEl = document.getElementById('webcam-video'); // References live HTML5 video element
const overlayCanvas = document.getElementById('overlay-canvas'); // References overlay canvas layered atop video
const overlayCtx = overlayCanvas.getContext('2d'); // Acquires 2D rendering context for shoulder overlays
const chartCanvas = document.getElementById('signal-chart'); // References respiratory waveform chart canvas
const btnCamera = document.getElementById('btn-camera'); // References camera start/stop button
const btnMethodPose = document.getElementById('btn-method-pose'); // References Method B (Pose) switch button
const btnMethodClassic = document.getElementById('btn-method-classic'); // References Method A (Classic) switch button
const btnResetRoi = document.getElementById('btn-reset-roi'); // References ROI feature reset button
const errorBanner = document.getElementById('error-banner'); // References camera or model error alert banner
const cameraPlaceholder = document.getElementById('camera-placeholder'); // References idle camera overlay prompt
const statusBadge = document.getElementById('status-badge'); // References top-right camera and model status badge
const fpsReadout = document.getElementById('fps-readout'); // References live FPS counter chip
const methodReadout = document.getElementById('method-readout'); // References active method readout chip
const bpmValueEl = document.getElementById('bpm-value'); // References primary BPM numeric readout
const bpmFftEl = document.getElementById('bpm-fft'); // References FFT BPM comparison readout
const bpmPeaksEl = document.getElementById('bpm-peaks'); // References Peak Detection BPM comparison readout
const signalStatusEl = document.getElementById('signal-status'); // References signal readiness and quality message
const chartModeSelect = document.getElementById('chart-mode'); // References raw vs filtered display selector

const camera = new CameraManager(videoEl); // Instantiates webcam manager bound to video element
const poseTracker = new PoseShoulderTracker(); // Instantiates Method B PoseLandmarker tracker
const classicTracker = new ClassicShoulderTracker(); // Instantiates Method A OpenCV optical flow tracker
const signalProcessor = new SignalProcessor(); // Instantiates respiratory DSP pipeline
const chart = new SignalChart(chartCanvas); // Instantiates real-time waveform chart

let activeMethod = 'pose'; // Tracks currently selected tracking method ('pose' or 'classic')
let rafId = null; // Stores active requestAnimationFrame handle for clean cancellation
let lastFrameTime = 0; // Stores previous frame timestamp for FPS calculation
let smoothedFps = 0; // Stores exponentially smoothed live FPS estimate
let lastProcessUpdateMs = 0; // Throttles periodic DSP processing updates
let isInitializingTracker = false; // Prevents frame detection while model or WASM is loading
let draggingRoiKey = null; // Tracks active ROI box ('left' or 'right') during pointer drag
let lastPointerNorm = null; // Stores last pointer position in [0..1] canvas coordinates

function showError(message) { // Displays visible error banner with troubleshooting text
  errorBanner.textContent = message; // Sets alert text content safely
  errorBanner.classList.remove('hidden'); // Reveals alert banner in layout
} // Ends showError

function clearError() { // Hides error banner when stream or model initialization succeeds
  errorBanner.textContent = ''; // Clears previous error message
  errorBanner.classList.add('hidden'); // Hides alert banner from layout
} // Ends clearError

function setStatusBadge(text, isLive = false) { // Updates top-right camera/model status pill cleanly
  statusBadge.textContent = text; // Updates badge label text
  statusBadge.classList.toggle('live', isLive); // Toggles green active badge style
} // Ends setStatusBadge

function resetTelemetryDisplay(statusText) { // Clears BPM readouts and sets informative collection status
  bpmValueEl.textContent = '--'; // Clears headline BPM digit display
  bpmFftEl.textContent = '--'; // Clears FFT BPM readout
  bpmPeaksEl.textContent = '--'; // Clears Peak Detection BPM readout
  signalStatusEl.textContent = statusText; // Sets status text (e.g. warmup progress)
} // Ends resetTelemetryDisplay

function updateMethodButtons() { // Synchronizes UI toggle states and ROI button visibility
  const isPose = activeMethod === 'pose'; // Checks if Method B (Pose) is selected
  btnMethodPose.classList.toggle('active', isPose); // Highlights Pose button when active
  btnMethodClassic.classList.toggle('active', !isPose); // Highlights Classic button when active
  btnResetRoi.classList.toggle('hidden', isPose); // Shows feature reset button only for Method A Classic
  overlayCanvas.style.cursor = isPose ? 'default' : 'grab'; // Indicates draggable ROIs in Classic mode
  methodReadout.textContent = isPose ? 'Metode: B (Pose)' : 'Metode: A (Klasik)'; // Updates active method chip label
} // Ends updateMethodButtons

function syncOverlayDimensions(width, height) { // Matches overlay canvas pixel buffer to live webcam resolution
  overlayCanvas.width = width; // Sets internal canvas pixel width
  overlayCanvas.height = height; // Sets internal canvas pixel height
} // Ends syncOverlayDimensions

function getNormalizedPointerCoords(event) { // Converts mouse/touch pointer event to [0..1] overlay coordinates
  const rect = overlayCanvas.getBoundingClientRect(); // Measures rendered overlay canvas bounding box
  const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)); // Normalizes horizontal pointer coordinate
  const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)); // Normalizes vertical pointer coordinate
  return { x, y }; // Returns clamped normalized coordinates
} // Ends getNormalizedPointerCoords

function applyTelemetrySnapshot(result) { // Updates numeric BPM and quality status elements from SignalProcessor output
  signalStatusEl.textContent = result.quality.message; // Shows warmup progress or quality classification
  if (!result.ready) { // Holds placeholder dashes while window accumulates initial 15 seconds
    bpmValueEl.textContent = '--'; // Keeps primary BPM hidden during warmup
    bpmFftEl.textContent = '--'; // Keeps FFT BPM hidden during warmup
    bpmPeaksEl.textContent = '--'; // Keeps Peak BPM hidden during warmup
    return; // Exits early during warmup
  } // Ends warmup check
  bpmValueEl.textContent = result.bpm !== null ? result.bpm.toFixed(1) : '--'; // Displays stabilized primary BPM
  bpmFftEl.textContent = result.bpmFft !== null ? `${result.bpmFft.toFixed(1)} BPM` : '--'; // Displays FFT spectrum BPM
  bpmPeaksEl.textContent = result.bpmPeaks !== null ? `${result.bpmPeaks.toFixed(1)} BPM` : '--'; // Displays Peak Detection BPM
} // Ends applyTelemetrySnapshot

async function ensureActiveTrackerReady() { // Initializes currently selected tracker and surfaces clear loading status
  isInitializingTracker = true; // Pauses frame detection during asynchronous load
  const tracker = activeMethod === 'pose' ? poseTracker : classicTracker; // Selects active tracker instance
  try { // Wraps CDN/WASM initialization with loading indicator
    await tracker.init((msg) => { // Passes status callback for loading feedback
      setStatusBadge(msg, false); // Shows loading message in status badge
      signalStatusEl.textContent = msg; // Mirrors loading state in telemetry card
    }); // Ends init call
    if (camera.isActive()) { // Restores live tracking status once model is ready
      setStatusBadge(activeMethod === 'pose' ? 'Live: Metode B (Pose)' : 'Live: Metode A (Klasik)', true); // Marks live mode
      resetTelemetryDisplay('Mengumpulkan data (0/15 dtk)...'); // Prompts initial collection window
    } // Ends active camera check
  } finally { // Always clears loading guard even on error
    isInitializingTracker = false; // Resumes loop eligibility
  } // Ends finally block
} // Ends ensureActiveTrackerReady

function renderLoop(timestampMs) { // Runs per-frame tracking, overlay drawing, and periodic BPM updates
  if (!camera.isActive()) { // Stops loop gracefully if camera was turned off
    return; // Exits animation loop
  } // Ends active stream check

  if (lastFrameTime > 0) { // Computes instantaneous FPS after first frame
    const dtMs = timestampMs - lastFrameTime; // Measures elapsed milliseconds between frames
    if (dtMs > 0) { // Guards against zero-delta duplicate frames
      const instFps = 1000 / dtMs; // Converts frame delta to frames per second
      smoothedFps = smoothedFps > 0 ? smoothedFps * 0.85 + instFps * 0.15 : instFps; // Smooths FPS readout
      fpsReadout.textContent = `FPS: ${smoothedFps.toFixed(1)}`; // Updates live FPS chip
    } // Ends positive delta guard
  } // Ends FPS update check
  lastFrameTime = timestampMs; // Records current high-resolution frame timestamp

  overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height); // Clears previous overlay drawings
  const tracker = activeMethod === 'pose' ? poseTracker : classicTracker; // Selects active tracking engine

  if (!isInitializingTracker && tracker.ready) { // Runs tracking only once selected engine is initialized
    const frameResult = tracker.detect(videoEl, timestampMs); // Extracts normalized vertical shoulder signal
    tracker.drawOverlay(overlayCtx, overlayCanvas.width, overlayCanvas.height, frameResult.overlayData); // Renders landmarks or ROIs

    if (frameResult.detected && frameResult.normalizedY !== null) { // Appends valid signal sample with precise timestamp
      signalProcessor.addSample(timestampMs, frameResult.normalizedY); // Stores sample in sliding 30s buffer
    } else if (frameResult.reason && signalProcessor.getDurationSeconds() < 2) { // Surfaces framing hint before buffer fills
      signalStatusEl.textContent = frameResult.reason; // Displays framing guidance in telemetry panel
    } // Ends valid sample branch

    if (timestampMs - lastProcessUpdateMs >= 500) { // Updates warmup countdown and BPM every 0.5-1s
      lastProcessUpdateMs = timestampMs; // Records update timestamp
      const snapshot = signalProcessor.process(); // Runs resampling, detrending, band-pass, and BPM estimation
      applyTelemetrySnapshot(snapshot); // Updates BPM and status UI
    } // Ends periodic update check
  } // Ends initialized tracker check

  rafId = requestAnimationFrame(renderLoop); // Schedules next animation frame
} // Ends renderLoop

async function handleCameraToggle() { // Starts or stops live webcam stream on user button click
  clearError(); // Clears any stale error banner before action
  if (camera.isActive()) { // Stops camera and cleans buffers when stream is running
    if (rafId !== null) { // Cancels active animation loop if scheduled
      cancelAnimationFrame(rafId); // Stops per-frame loop
      rafId = null; // Clears handle
    } // Ends animation frame cancellation
    camera.stop(); // Releases webcam hardware tracks
    signalProcessor.reset(); // Clears collected signal buffer
    classicTracker.disposeMats(); // Releases OpenCV WASM Mats on camera stop
    overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height); // Clears overlay canvas
    cameraPlaceholder.classList.remove('hidden'); // Restores idle camera prompt
    btnCamera.textContent = 'Aktifkan Kamera'; // Resets button label to start action
    btnCamera.classList.remove('is-stop'); // Restores primary cyan button style
    setStatusBadge('Kamera nonaktif', false); // Updates header badge text
    fpsReadout.textContent = 'FPS: --'; // Resets FPS counter display
    resetTelemetryDisplay('Menunggu kamera'); // Resets BPM panel text
    lastFrameTime = 0; // Resets frame timestamp tracker
    smoothedFps = 0; // Resets smoothed FPS tracker
    lastProcessUpdateMs = 0; // Resets DSP update timer
    return; // Exits stop handler
  } // Ends stop camera branch

  btnCamera.disabled = true; // Prevents double-clicks while awaiting permission and model load
  btnCamera.textContent = 'Membuka Kamera...'; // Shows pending permission status
  try { // Acquires webcam stream and initializes active tracker
    const dims = await camera.start(); // Prompts user permission and starts webcam playback
    syncOverlayDimensions(dims.width, dims.height); // Aligns overlay canvas resolution to webcam stream
    cameraPlaceholder.classList.add('hidden'); // Hides idle prompt once live video plays
    btnCamera.textContent = 'Matikan Kamera'; // Switches button label to stop action
    btnCamera.classList.add('is-stop'); // Applies red stop button styling
    poseTracker.resetState(); // Resets MediaPipe monotonic timestamp guard
    signalProcessor.reset(); // Starts clean signal buffer for new session
    lastFrameTime = 0; // Resets FPS baseline before loop starts
    lastProcessUpdateMs = 0; // Resets DSP update timer
    rafId = requestAnimationFrame(renderLoop); // Starts render loop immediately so video stays responsive
    await ensureActiveTrackerReady(); // Loads PoseLandmarker or OpenCV.js asynchronously
  } catch (error) { // Displays clear user guidance when camera or model loading fails
    showError(error.message); // Shows formatted error message in top banner
    if (!camera.isActive()) { // Restores idle UI if camera never started
      btnCamera.textContent = 'Aktifkan Kamera'; // Restores start button label
      btnCamera.classList.remove('is-stop'); // Restores start button style
      setStatusBadge('Gagal memulai', false); // Updates badge to error state
    } // Ends inactive camera guard
  } finally { // Re-enables camera toggle button
    btnCamera.disabled = false; // Unlocks camera toggle button
  } // Ends try/catch/finally block
} // Ends handleCameraToggle

async function handleMethodSwitch(nextMethod) { // Switches between Method A and Method B with clean buffer reset
  if (nextMethod === activeMethod) { // Ignores clicks on already-selected method
    return; // Exits early
  } // Ends no-op guard
  clearError(); // Clears prior transient errors
  activeMethod = nextMethod; // Updates active method state
  updateMethodButtons(); // Updates toggle button styling and cursor
  signalProcessor.reset(); // Clears signal buffer cleanly on method switch
  lastProcessUpdateMs = 0; // Allows immediate warmup readout update
  resetTelemetryDisplay(camera.isActive() ? 'Mengumpulkan data (0/15 dtk)...' : 'Menunggu kamera'); // Shows fresh warmup status

  if (activeMethod === 'classic') { // Resets optical flow corners when entering Method A
    classicTracker.resetFeatures(); // Schedules fresh feature detection
  } else { // Resets MediaPipe timestamp guard when entering Method B
    poseTracker.resetState(); // Ensures clean timestamp sequence
  } // Ends method-specific reset branch

  if (camera.isActive()) { // Initializes newly selected tracker when webcam is live
    try { // Handles CDN load errors without crashing live video preview
      await ensureActiveTrackerReady(); // Loads OpenCV.js or MediaPipe Pose if not loaded yet
    } catch (error) { // Reports CDN loading failure clearly to user
      showError(error.message); // Displays network error banner
      setStatusBadge('Gagal memuat metode', false); // Updates status badge
    } // Ends error catch
  } // Ends live init check
} // Ends handleMethodSwitch

overlayCanvas.addEventListener('pointerdown', (event) => { // Begins dragging a shoulder ROI in Method A Classic mode
  if (activeMethod !== 'classic' || !camera.isActive()) { // Allows ROI drag only when Classic mode is live
    return; // Ignores pointer down otherwise
  } // Ends drag guard
  const pt = getNormalizedPointerCoords(event); // Maps click position to [0..1] canvas coordinates
  const hitKey = classicTracker.hitTestRoi(pt.x, pt.y); // Checks if pointer landed inside left or right ROI
  if (hitKey) { // Captures pointer and starts dragging matched ROI
    draggingRoiKey = hitKey; // Records active ROI key
    lastPointerNorm = pt; // Records drag start point
    overlayCanvas.setPointerCapture(event.pointerId); // Keeps pointer events locked during drag
    overlayCanvas.style.cursor = 'grabbing'; // Switches cursor to closed-hand drag state
  } // Ends ROI hit check
}); // Ends pointerdown listener

overlayCanvas.addEventListener('pointermove', (event) => { // Translates dragged shoulder ROI smoothly in real time
  if (!draggingRoiKey || !lastPointerNorm) { // Ignores move events when not dragging an ROI
    return; // Exits early
  } // Ends active drag check
  const pt = getNormalizedPointerCoords(event); // Reads updated normalized pointer coordinates
  classicTracker.moveRoiBy(draggingRoiKey, pt.x - lastPointerNorm.x, pt.y - lastPointerNorm.y); // Shifts ROI and flags feature re-seed
  lastPointerNorm = pt; // Updates reference pointer point
}); // Ends pointermove listener

function endRoiDrag(event) { // Completes ROI drag and re-triggers optical flow corner detection
  if (!draggingRoiKey) { // Ignores pointer up if no ROI was being dragged
    return; // Exits early
  } // Ends active drag check
  draggingRoiKey = null; // Clears active drag key
  lastPointerNorm = null; // Clears drag position tracker
  if (overlayCanvas.hasPointerCapture(event.pointerId)) { // Releases pointer capture if held
    overlayCanvas.releasePointerCapture(event.pointerId); // Frees pointer events
  } // Ends capture release check
  overlayCanvas.style.cursor = activeMethod === 'classic' ? 'grab' : 'default'; // Restores grab cursor
  signalProcessor.reset(); // Resets buffer cleanly after moving ROI to new body position
  resetTelemetryDisplay('ROI dipindah, mengumpulkan data (0/15 dtk)...'); // Notifies user of clean buffer restart
} // Ends endRoiDrag

overlayCanvas.addEventListener('pointerup', endRoiDrag); // Finalizes ROI drag on pointer release
overlayCanvas.addEventListener('pointercancel', endRoiDrag); // Finalizes ROI drag if pointer interaction is canceled

btnCamera.addEventListener('click', handleCameraToggle); // Binds camera start/stop click handler
btnMethodPose.addEventListener('click', () => handleMethodSwitch('pose')); // Binds Method B button click
btnMethodClassic.addEventListener('click', () => handleMethodSwitch('classic')); // Binds Method A button click
btnResetRoi.addEventListener('click', () => { // Re-seeds Shi-Tomasi features in Method A ROIs on button click
  classicTracker.resetFeatures(); // Schedules fresh corner detection
  signalProcessor.reset(); // Resets buffer cleanly after manual feature reset
  resetTelemetryDisplay('Titik fitur direset, mengumpulkan data (0/15 dtk)...'); // Updates status feedback
}); // Ends reset button listener
chartModeSelect.addEventListener('change', (e) => chart.setMode(e.target.value)); // Binds chart display mode dropdown

updateMethodButtons(); // Initializes UI toggle states on page load
chart.renderPlaceholder('Grafik sinyal real-time akan aktif pada Fase 4'); // Renders initial dark chart grid placeholder
