// Main browser application controller wiring live webcam, trackers, DSP pipeline, real-time chart, and exports // Summarizes file scope

import { CameraManager } from './camera.js'; // Imports WebRTC live webcam controller
import { PoseShoulderTracker } from './tracker-pose.js'; // Imports Method B MediaPipe Pose tracker module
import { ClassicShoulderTracker } from './tracker-classic.js'; // Imports Method A OpenCV optical flow tracker module
import { SignalProcessor } from './signal-processing.js'; // Imports resampling, detrending, band-pass, and BPM module
import { SignalChart } from './chart.js'; // Imports Canvas2D waveform chart and PNG/CSV exporter

const videoEl = document.getElementById('webcam-video'); // References live HTML5 video element
const overlayCanvas = document.getElementById('overlay-canvas'); // References overlay canvas layered atop video
const overlayCtx = overlayCanvas.getContext('2d'); // Acquires 2D rendering context for shoulder overlays
const chartCanvas = document.getElementById('signal-chart'); // References respiratory waveform chart canvas
const btnCamera = document.getElementById('btn-camera'); // References camera start/stop button
const btnMethodPose = document.getElementById('btn-method-pose'); // References Method B (Pose) switch button
const btnMethodClassic = document.getElementById('btn-method-classic'); // References Method A (Classic) switch button
const btnResetRoi = document.getElementById('btn-reset-roi'); // References ROI feature reset button
const btnResetRoiPos = document.getElementById('btn-reset-roi-pos'); // References ROI box position reset button
const claheToggleWrap = document.getElementById('clahe-toggle-wrap'); // References CLAHE checkbox wrapper pill
const chkClahe = document.getElementById('chk-clahe'); // References CLAHE toggle checkbox input
const errorBanner = document.getElementById('error-banner'); // References camera or model error alert banner
const cameraPlaceholder = document.getElementById('camera-placeholder'); // References idle camera overlay prompt
const statusBadge = document.getElementById('status-badge'); // References top-right camera and model status badge
const fpsReadout = document.getElementById('fps-readout'); // References live FPS counter chip
const methodReadout = document.getElementById('method-readout'); // References active method readout chip
const bpmValueEl = document.getElementById('bpm-value'); // References primary BPM numeric readout
const bpmCategoryEl = document.getElementById('bpm-category'); // References breathing rate category badge
const bpmFftEl = document.getElementById('bpm-fft'); // References FFT BPM comparison readout
const bpmPeaksEl = document.getElementById('bpm-peaks'); // References Peak Detection BPM comparison readout
const signalStatusEl = document.getElementById('signal-status'); // References signal readiness and quality message
const chartModeSelect = document.getElementById('chart-mode'); // References raw vs filtered display selector
const btnExportPng = document.getElementById('btn-export-png'); // References chart PNG download button
const btnExportCsv = document.getElementById('btn-export-csv'); // References signal CSV export button

const camera = new CameraManager(videoEl); // Instantiates webcam manager bound to video element
const poseTracker = new PoseShoulderTracker(); // Instantiates Method B PoseLandmarker tracker
const classicTracker = new ClassicShoulderTracker(); // Instantiates Method A OpenCV optical flow tracker
const signalProcessor = new SignalProcessor(); // Instantiates respiratory DSP pipeline
const chart = new SignalChart(chartCanvas); // Instantiates real-time waveform chart

let activeMethod = 'pose'; // Tracks currently selected tracking method ('pose' or 'classic')
let rafId = null; // Stores active requestAnimationFrame handle for clean cancellation
let lastFrameTime = 0; // Stores previous frame timestamp for FPS calculation
let smoothedFps = 0; // Stores exponentially smoothed live FPS estimate
let lastChartUpdateMs = 0; // Throttles live waveform redraws (~150 ms)
let lastBpmUpdateMs = 0; // Throttles BPM text updates (~1000 ms)
let lastDetectedMs = 0; // Tracks timestamp of most recent valid shoulder detection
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

function setSignalStatus(text, tone = 'neutral') { // Updates signal quality readout text and color class
  signalStatusEl.textContent = text; // Sets quality message text
  signalStatusEl.classList.remove('status-good', 'status-warn', 'status-danger'); // Clears prior tone classes
  if (tone === 'good') { // Applies healthy green tone
    signalStatusEl.classList.add('status-good'); // Adds green class
  } else if (tone === 'warn') { // Applies amber caution tone
    signalStatusEl.classList.add('status-warn'); // Adds amber class
  } else if (tone === 'danger') { // Applies red motion-warning tone
    signalStatusEl.classList.add('status-danger'); // Adds red class
  } // Ends tone branch
} // Ends setSignalStatus

function updateBpmCategory(bpm) { // Classifies estimated BPM against adult resting reference (12-20 BPM)
  bpmCategoryEl.classList.remove('normal', 'elevated'); // Resets category color classes
  if (bpm === null || !Number.isFinite(bpm)) { // Handles warmup or missing estimate
    bpmCategoryEl.textContent = 'Menunggu data'; // Displays neutral pending label
    return; // Exits early
  } // Ends missing BPM check
  if (bpm < 12) { // Classifies slow breathing rate below 12 BPM
    bpmCategoryEl.textContent = 'Napas pelan (< 12)'; // Labels slow breathing
    bpmCategoryEl.classList.add('elevated'); // Highlights outside resting norm
  } else if (bpm <= 20) { // Classifies typical adult resting range 12 to 20 BPM
    bpmCategoryEl.textContent = 'Normal dewasa (12 sampai 20)'; // Labels resting normal breathing
    bpmCategoryEl.classList.add('normal'); // Highlights healthy resting range
  } else { // Classifies rapid breathing above 20 BPM
    bpmCategoryEl.textContent = 'Napas cepat (> 20)'; // Labels fast breathing
    bpmCategoryEl.classList.add('elevated'); // Highlights elevated breathing rate
  } // Ends category thresholds
} // Ends updateBpmCategory

function setExportsEnabled(enabled) { // Enables or disables PNG and CSV export buttons based on data availability
  btnExportPng.disabled = !enabled; // Toggles PNG download button state
  btnExportCsv.disabled = !enabled; // Toggles CSV export button state
} // Ends setExportsEnabled

function resetTelemetryDisplay(statusText) { // Clears BPM readouts and sets collection status
  bpmValueEl.textContent = '--'; // Clears headline BPM digit display
  bpmFftEl.textContent = '--'; // Clears FFT BPM readout
  bpmPeaksEl.textContent = '--'; // Clears Peak Detection BPM readout
  updateBpmCategory(null); // Resets breathing rate category pill
  setSignalStatus(statusText, 'neutral'); // Resets signal status text and tone
  setExportsEnabled(false); // Disables export buttons while buffer is empty
} // Ends resetTelemetryDisplay

function getActiveMethodLabel() { // Returns human-readable label for currently selected tracking method
  return activeMethod === 'pose' ? 'Metode B (Pose)' : 'Metode A (Klasik)'; // Maps internal key to UI label
} // Ends getActiveMethodLabel

function updateMethodButtons() { // Synchronizes UI toggle states and Method A control visibility
  const isPose = activeMethod === 'pose'; // Checks if Method B (Pose) is selected
  btnMethodPose.classList.toggle('active', isPose); // Highlights Pose button when active
  btnMethodClassic.classList.toggle('active', !isPose); // Highlights Classic button when active
  btnResetRoi.classList.toggle('hidden', isPose); // Shows feature reset button only for Method A
  btnResetRoiPos.classList.toggle('hidden', isPose); // Shows ROI position reset button only for Method A
  claheToggleWrap.classList.toggle('hidden', isPose); // Shows CLAHE checkbox only for Method A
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

function applyBpmSnapshot(result, shoulderMissing) { // Updates BPM digits, category badge, and quality indicator
  if (shoulderMissing) { // Overrides quality text if shoulders stayed undetected for over 1.5s
    setSignalStatus('Bahu tidak terdeteksi, posisikan kedua bahu di frame', 'warn'); // Prompts user to adjust posture
  } else if (result.quality.status === 'good') { // Colors status green when signal is clean
    setSignalStatus(result.quality.message, 'good'); // Shows healthy status
  } else if (result.quality.status === 'noisy') { // Colors status red on excessive body motion
    setSignalStatus(result.quality.message, 'danger'); // Shows motion artifact warning
  } else { // Colors status amber during warmup or weak signal
    setSignalStatus(result.quality.message, 'warn'); // Shows warmup or framing warning
  } // Ends quality status mapping

  if (!result.ready) { // Holds placeholder dashes while window accumulates initial 15 seconds
    bpmValueEl.textContent = '--'; // Keeps primary BPM hidden during warmup
    bpmFftEl.textContent = '--'; // Keeps FFT BPM hidden during warmup
    bpmPeaksEl.textContent = '--'; // Keeps Peak BPM hidden during warmup
    updateBpmCategory(null); // Keeps category badge neutral during warmup
    return; // Exits early during warmup
  } // Ends warmup check

  bpmValueEl.textContent = result.bpm !== null ? result.bpm.toFixed(1) : '--'; // Displays stabilized primary BPM
  bpmFftEl.textContent = result.bpmFft !== null ? `${result.bpmFft.toFixed(1)} BPM` : '--'; // Displays FFT spectrum BPM
  bpmPeaksEl.textContent = result.bpmPeaks !== null ? `${result.bpmPeaks.toFixed(1)} BPM` : '--'; // Displays Peak Detection BPM
  updateBpmCategory(result.bpm); // Updates resting respiratory category badge
} // Ends applyBpmSnapshot

async function ensureActiveTrackerReady() { // Initializes currently selected tracker and surfaces clear loading status
  isInitializingTracker = true; // Pauses frame detection during asynchronous load
  const tracker = activeMethod === 'pose' ? poseTracker : classicTracker; // Selects active tracker instance
  try { // Wraps CDN/WASM initialization with loading indicator
    await tracker.init((msg) => { // Passes status callback for loading feedback
      setStatusBadge(msg, false); // Shows loading message in status badge
      setSignalStatus(msg, 'warn'); // Mirrors loading state in telemetry card
    }); // Ends init call
    if (camera.isActive()) { // Restores live tracking status once model is ready
      setStatusBadge(`Live: ${getActiveMethodLabel()}`, true); // Marks active live mode
      resetTelemetryDisplay('Mengumpulkan data (0/15 dtk)...'); // Prompts initial collection window
      lastDetectedMs = performance.now(); // Initializes shoulder-lost timer on fresh start
    } // Ends active camera check
  } finally { // Always clears loading guard even on error
    isInitializingTracker = false; // Resumes loop eligibility
  } // Ends finally block
} // Ends ensureActiveTrackerReady

function renderLoop(timestampMs) { // Runs per-frame tracking, real-time chart redraw (~150 ms), and periodic BPM (~1 s)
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
      lastDetectedMs = timestampMs; // Refreshes last valid shoulder detection time
    } // Ends valid sample branch

    const shoulderMissing = timestampMs - lastDetectedMs > 1500; // Flags missing shoulders if absent > 1.5 seconds
    const needChartDraw = timestampMs - lastChartUpdateMs >= 150; // Refreshes live waveform ~6-7 times per second
    const needBpmDraw = timestampMs - lastBpmUpdateMs >= 1000; // Refreshes BPM readout once per second

    if (needChartDraw || needBpmDraw) { // Runs DSP pipeline when chart or BPM refresh is due
      const snapshot = signalProcessor.process(); // Runs resampling, detrending, band-pass, and BPM estimation
      if (needChartDraw) { // Redraws real-time waveform canvas when samples exist
        lastChartUpdateMs = timestampMs; // Records chart render timestamp
        if (snapshot.timestampsSec.length >= 2) { // Renders live waveform once 2+ uniform points exist
          chart.render(snapshot, { methodLabel: getActiveMethodLabel() }); // Plots waveform with axes and legend
          setExportsEnabled(true); // Enables PNG and CSV download buttons
        } else { // Shows collection status on chart before 2s of data arrive
          chart.renderPlaceholder(frameResult.reason || 'Mengumpulkan titik awal sinyal...'); // Shows placeholder prompt
        } // Ends sample sufficiency check
      } // Ends chart update check
      if (needBpmDraw) { // Updates numeric BPM and quality status every 1 second
        lastBpmUpdateMs = timestampMs; // Records BPM update timestamp
        applyBpmSnapshot(snapshot, shoulderMissing); // Updates BPM digits, category, and quality tone
      } // Ends BPM update check
    } // Ends periodic DSP check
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
    resetTelemetryDisplay('Menunggu kamera'); // Resets BPM panel text and disables exports
    chart.renderPlaceholder('Aktifkan kamera untuk menampilkan grafik sinyal napas'); // Resets waveform chart
    lastFrameTime = 0; // Resets frame timestamp tracker
    smoothedFps = 0; // Resets smoothed FPS tracker
    lastChartUpdateMs = 0; // Resets chart throttle timer
    lastBpmUpdateMs = 0; // Resets BPM throttle timer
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
    chart.renderPlaceholder('Memuat pelacak bahu dan mengumpulkan sinyal...'); // Clears stale chart view
    lastFrameTime = 0; // Resets FPS baseline before loop starts
    lastChartUpdateMs = 0; // Resets chart throttle timer
    lastBpmUpdateMs = 0; // Resets BPM throttle timer
    lastDetectedMs = performance.now(); // Initializes shoulder detection timer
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
  lastChartUpdateMs = 0; // Allows immediate chart redraw
  lastBpmUpdateMs = 0; // Allows immediate warmup readout update
  lastDetectedMs = performance.now(); // Resets shoulder-lost timer
  resetTelemetryDisplay(camera.isActive() ? 'Mengumpulkan data (0/15 dtk)...' : 'Menunggu kamera'); // Shows fresh warmup status
  chart.renderPlaceholder(camera.isActive() ? 'Mengumpulkan data metode baru...' : 'Aktifkan kamera untuk menampilkan grafik sinyal napas'); // Clears old method waveform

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

function endRoiDrag(event) { // Completes ROI drag and resets buffer cleanly on new body region
  if (!draggingRoiKey) { // Ignores pointer up if no ROI was being dragged
    return; // Exits early
  } // Ends active drag check
  draggingRoiKey = null; // Clears active drag key
  lastPointerNorm = null; // Clears drag position tracker
  if (overlayCanvas.hasPointerCapture(event.pointerId)) { // Releases pointer capture if held
    overlayCanvas.releasePointerCapture(event.pointerId); // Frees pointer events
  } // Ends capture release check
  overlayCanvas.style.cursor = activeMethod === 'classic' ? 'grab' : 'default'; // Restores grab cursor
  signalProcessor.reset(); // Resets buffer cleanly after moving ROI
  lastBpmUpdateMs = 0; // Forces immediate warmup feedback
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
  lastBpmUpdateMs = 0; // Forces immediate warmup feedback
  resetTelemetryDisplay('Titik fitur direset, mengumpulkan data (0/15 dtk)...'); // Updates status feedback
}); // Ends feature reset listener
btnResetRoiPos.addEventListener('click', () => { // Restores default shoulder ROI boxes in Method A
  classicTracker.resetRoisToDefault(); // Resets left/right ROI positions and corners
  signalProcessor.reset(); // Resets buffer cleanly after ROI reset
  lastBpmUpdateMs = 0; // Forces immediate warmup feedback
  resetTelemetryDisplay('Posisi ROI direset, mengumpulkan data (0/15 dtk)...'); // Updates status feedback
}); // Ends ROI position reset listener
chkClahe.addEventListener('change', (e) => { // Toggles CLAHE contrast enhancement for Method A dim-lighting tests
  classicTracker.setUseClahe(e.target.checked); // Updates CLAHE setting and re-seeds corners
}); // Ends CLAHE toggle listener
chartModeSelect.addEventListener('change', (e) => chart.setMode(e.target.value)); // Binds chart display mode dropdown
btnExportPng.addEventListener('click', () => chart.downloadPng(`respirasi-${activeMethod}`)); // Downloads PNG proof screenshot of chart
btnExportCsv.addEventListener('click', () => chart.exportCsv(`respirasi-${activeMethod}`)); // Exports raw and filtered signal buffers as CSV

updateMethodButtons(); // Initializes UI toggle states on page load
chart.renderPlaceholder('Aktifkan kamera untuk menampilkan grafik sinyal napas'); // Renders initial dark chart grid placeholder
