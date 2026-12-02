// Method A classic shoulder tracker using OpenCV.js Lucas-Kanade optical flow without pose models // Describes module role

const OPENCV_CDN_URL = 'https://cdn.jsdelivr.net/npm/@techstark/opencv-js@4.10.0-release.1/dist/opencv.js'; // Sets verified OpenCV.js CDN script URL
const PROC_WIDTH = 320; // Sets processing frame width in pixels for fast client-side optical flow
const MAX_CORNERS = 40; // Limits maximum tracked Shi-Tomasi corners across both shoulder ROIs
const MIN_VALID_POINTS = 8; // Triggers automatic feature re-detection when valid tracked points drop below threshold
const MAX_FRAME_JUMP_PX = 12; // Rejects outlier per-frame pixel jumps exceeding plausible breathing motion

export class ClassicShoulderTracker { // Exports Method A classic optical flow shoulder tracker
  constructor() { // Initializes OpenCV state, offscreen canvas, ROI boxes, and signal accumulator
    this.cv = null; // Holds initialized OpenCV WASM module reference
    this.ready = false; // Indicates whether OpenCV runtime is ready
    this.loadingPromise = null; // Deduplicates concurrent script load requests
    this.useClahe = true; // Enables adaptive histogram contrast boost for dim lighting robustness
    this.procCanvas = document.createElement('canvas'); // Allocates offscreen canvas for downscaled grayscale extraction
    this.procCtx = this.procCanvas.getContext('2d', { willReadFrequently: true }); // Requests readback-optimized 2D context
    this.prevGray = null; // Stores previous preprocessed grayscale cv.Mat
    this.prevPts = null; // Stores previous tracked feature coordinates (CV_32FC2 cv.Mat)
    this.needRedetect = true; // Flags feature re-detection on first frame or after ROI edit
    this.cumulativeY = 0; // Accumulates scale-normalized vertical shoulder displacement
    this.lastFeatures = []; // Stores normalized [0..1] point coordinates for overlay visualization
    this.rois = createDefaultRois(); // Initializes default left and right shoulder ROI rectangles
  } // Ends constructor

  async init(onStatus) { // Loads OpenCV.js asynchronously from CDN and awaits WASM initialization
    if (this.ready && this.cv) { // Returns immediately if OpenCV is already initialized
      return true; // Signals readiness
    } // Ends already-ready check
    if (this.loadingPromise) { // Reuses existing loading promise if already in progress
      return this.loadingPromise; // Awaits ongoing load
    } // Ends deduplication guard

    this.loadingPromise = loadOpenCvRuntime(onStatus).then((wrapper) => { // Loads and unwraps OpenCV runtime safely
      this.cv = wrapper.instance; // Extracts cv namespace from plain non-thenable wrapper
      this.ready = true; // Marks tracker ready for frame processing
      return true; // Resolves init promise
    }); // Ends runtime promise chain

    try { // Awaits runtime setup and resets promise on failure so user can retry
      return await this.loadingPromise; // Returns readiness boolean
    } catch (error) { // Clears failed promise on network or WASM error
      this.loadingPromise = null; // Allows future retry
      throw error; // Propagates error upward
    } // Ends try/catch block
  } // Ends init

  setUseClahe(enabled) { // Toggles CLAHE contrast enhancement during pre-tracking
    this.useClahe = Boolean(enabled); // Updates CLAHE flag
    this.resetFeatures(); // Re-seeds features on updated contrast representation
  } // Ends setUseClahe

  resetFeatures() { // Forces re-detection of Shi-Tomasi corners inside current ROIs
    this.needRedetect = true; // Schedules corner detection on next frame
    this.lastFeatures = []; // Clears stale overlay feature dots immediately
  } // Ends resetFeatures

  resetRoisToDefault() { // Restores default left and right shoulder ROI positions
    this.rois = createDefaultRois(); // Resets ROI geometry
    this.resetFeatures(); // Re-detects features inside restored ROIs
  } // Ends resetRoisToDefault

  disposeMats() { // Frees persistent OpenCV WASM Mat objects to prevent memory leaks
    if (this.prevGray) { // Checks for allocated previous grayscale frame
      this.prevGray.delete(); // Releases WASM heap memory
      this.prevGray = null; // Clears reference
    } // Ends prevGray cleanup
    if (this.prevPts) { // Checks for allocated feature point Mat
      this.prevPts.delete(); // Releases WASM heap memory
      this.prevPts = null; // Clears reference
    } // Ends prevPts cleanup
  } // Ends disposeMats

  hitTestRoi(normX, normY) { // Returns which shoulder ROI ('left' or 'right') contains pointer coordinates
    const keys = ['left', 'right']; // Lists ROI keys to test
    for (let i = 0; i < keys.length; i += 1) { // Checks both shoulder ROI rectangles
      const key = keys[i]; // Reads current ROI key
      const r = this.rois[key]; // Reads ROI normalized rectangle
      if (normX >= r.x && normX <= r.x + r.w && normY >= r.y && normY <= r.y + r.h) { // Tests point-in-rectangle hit
        return key; // Returns matched ROI identifier
      } // Ends bounds check
    } // Ends ROI loop
    return null; // Returns null when click fell outside both ROIs
  } // Ends hitTestRoi

  moveRoiBy(key, dxNorm, dyNorm) { // Translates specified shoulder ROI while clamping inside frame bounds
    const roi = this.rois[key]; // Selects target ROI rectangle
    if (!roi) { // Guards against invalid ROI key
      return; // Exits safely
    } // Ends key guard
    roi.x = Math.max(0, Math.min(1 - roi.w, roi.x + dxNorm)); // Clamps horizontal ROI position within [0, 1 - w]
    roi.y = Math.max(0, Math.min(1 - roi.h, roi.y + dyNorm)); // Clamps vertical ROI position within [0, 1 - h]
    this.needRedetect = true; // Re-detects corners once ROI moves over new texture
  } // Ends moveRoiBy

  detect(video, timestampMs) { // Runs pre-tracking, Lucas-Kanade flow, median dy extraction, and scale normalization
    void timestampMs; // Preserves uniform detect signature alongside Pose tracker
    if (!this.ready || !this.cv || video.readyState < 2 || video.videoWidth <= 0) { // Guards against unready OpenCV or empty video frame
      return { detected: false, normalizedY: null, overlayData: { rois: this.rois, features: [] } }; // Returns unready status
    } // Ends readiness guard

    const cv = this.cv; // Aliases initialized OpenCV namespace
    const procHeight = Math.max(180, Math.round((video.videoHeight / video.videoWidth) * PROC_WIDTH)); // Computes aspect-matched processing height
    if (this.procCanvas.width !== PROC_WIDTH || this.procCanvas.height !== procHeight) { // Resizes offscreen canvas only when dimensions change
      this.procCanvas.width = PROC_WIDTH; // Sets downscaled width
      this.procCanvas.height = procHeight; // Sets downscaled height
      this.disposeMats(); // Drops old Mats whose size no longer matches
      this.needRedetect = true; // Schedules fresh feature detection
    } // Ends resize check

    this.procCtx.drawImage(video, 0, 0, PROC_WIDTH, procHeight); // Draws downscaled webcam frame onto offscreen canvas
    const imageData = this.procCtx.getImageData(0, 0, PROC_WIDTH, procHeight); // Extracts RGBA pixel buffer
    const rgbaMat = cv.matFromImageData(imageData); // Wraps pixel buffer into temporary RGBA cv.Mat
    const currGray = preprocessFrame(cv, rgbaMat, this.useClahe); // Runs grayscale, Gaussian blur, and optional CLAHE
    rgbaMat.delete(); // Immediately frees temporary RGBA cv.Mat

    if (!this.prevGray || this.needRedetect || !this.prevPts || this.prevPts.rows < MIN_VALID_POINTS) { // Checks if feature points must be seeded
      const seeded = detectFeaturesInRois(cv, currGray, this.rois, PROC_WIDTH, procHeight); // Detects Shi-Tomasi corners inside both ROIs
      this.disposeMats(); // Releases previous frame/point Mats before replacing
      this.prevGray = currGray; // Stores current frame as baseline for next Lucas-Kanade step
      this.prevPts = seeded.ptsMat; // Stores newly detected corner Mat
      this.lastFeatures = seeded.normPoints; // Stores normalized coordinates for overlay dots
      this.needRedetect = false; // Clears pending re-detect flag
      const hasEnough = seeded.normPoints.length >= MIN_VALID_POINTS; // Checks whether enough shoulder texture points were found
      return { // Returns continuity sample during re-seed frame without artificial jump
        detected: hasEnough, // Signals tracking status based on found corner count
        normalizedY: hasEnough ? this.cumulativeY : null, // Holds cumulative signal continuous across re-detection
        overlayData: { rois: this.rois, features: this.lastFeatures, pointCount: this.lastFeatures.length, reseeded: true } // Sends overlay payload
      }; // Ends re-seed return
    } // Ends re-detection branch

    const nextPts = new cv.Mat(); // Allocates output tracked corner coordinates
    const status = new cv.Mat(); // Allocates per-point tracking status flags
    const err = new cv.Mat(); // Allocates per-point optical flow error residuals
    const criteria = new cv.TermCriteria(cv.TERM_CRITERIA_EPS | cv.TERM_CRITERIA_COUNT, 20, 0.03); // Sets Lucas-Kanade termination criteria

    try { // Guarantees cleanup of temporary optical flow Mats even if an exception occurs
      cv.calcOpticalFlowPyrLK(this.prevGray, currGray, this.prevPts, nextPts, status, err, new cv.Size(15, 15), 2, criteria); // Tracks corners with pyramid Lucas-Kanade
      const kept = filterValidDisplacements(this.prevPts, nextPts, status, this.rois, PROC_WIDTH, procHeight); // Filters valid points inside ROIs

      if (kept.validCoords.length < MIN_VALID_POINTS) { // Triggers immediate re-seed if too many points drifted off shoulders
        this.needRedetect = true; // Schedules re-detection on next frame
        this.disposeMats(); // Frees stale prevGray and prevPts
        this.prevGray = currGray; // Keeps current grayscale frame
        this.lastFeatures = []; // Clears stale overlay points
        return { // Reports temporary low-point state
          detected: false, // Marks sample invalid until corners re-lock
          normalizedY: null, // Avoids injecting noisy jump into signal buffer
          overlayData: { rois: this.rois, features: [], pointCount: kept.validCoords.length, lowPoints: true } // Passes diagnostic overlay state
        }; // Ends low-point return
      } // Ends insufficient valid points branch

      const medianDyPx = computeMedian(kept.deltaYs); // Takes median vertical displacement to reject outlier points
      const shoulderSpanNorm = getShoulderRoiSpan(this.rois); // Computes horizontal distance between left and right ROI centers
      const normDeltaY = (-medianDyPx / procHeight) / shoulderSpanNorm; // Inverts sign (upward = positive) and normalizes by shoulder span
      this.cumulativeY += normDeltaY; // Integrates frame displacement into continuous respiratory waveform y(t)

      const nextMat = buildPointMat(cv, kept.validCoords); // Packs surviving corners into compact CV_32FC2 Mat
      this.disposeMats(); // Frees previous frame and point Mats
      this.prevGray = currGray; // Advances baseline grayscale frame
      this.prevPts = nextMat; // Advances surviving tracked corners
      this.lastFeatures = kept.normPoints; // Saves normalized point list for UI overlay

      return { // Returns valid optical flow respiratory sample
        detected: true, // Marks frame valid
        normalizedY: this.cumulativeY, // Supplies normalized cumulative shoulder displacement
        overlayData: { rois: this.rois, features: this.lastFeatures, pointCount: this.lastFeatures.length, medianDyPx } // Supplies overlay metrics
      }; // Ends valid return
    } finally { // Always releases temporary optical flow output Mats
      nextPts.delete(); // Frees nextPts WASM Mat
      status.delete(); // Frees status WASM Mat
      err.delete(); // Frees err WASM Mat
    } // Ends cleanup block
  } // Ends detect

  drawOverlay(ctx, width, height, overlayData) { // Draws interactive shoulder ROIs, tracked Lucas-Kanade dots, and point count
    const rois = overlayData && overlayData.rois ? overlayData.rois : this.rois; // Resolves ROI geometry
    const features = overlayData && overlayData.features ? overlayData.features : this.lastFeatures; // Resolves tracked feature points

    ctx.save(); // Saves Canvas2D context state
    drawRoiRect(ctx, rois.left, width, height, 'ROI Kiri (Seret)'); // Renders left shoulder interactive ROI box
    drawRoiRect(ctx, rois.right, width, height, 'ROI Kanan (Seret)'); // Renders right shoulder interactive ROI box

    ctx.fillStyle = '#22c55e'; // Sets bright green fill for tracked optical flow corners
    for (let i = 0; i < features.length; i += 1) { // Draws each tracked Shi-Tomasi point inside ROIs
      const pt = features[i]; // Reads normalized point coordinate
      ctx.beginPath(); // Starts point circle path
      ctx.arc(pt.x * width, pt.y * height, 3.2, 0, Math.PI * 2); // Draws small feature dot
      ctx.fill(); // Fills tracked feature dot
    } // Ends feature drawing loop

    const count = overlayData && typeof overlayData.pointCount === 'number' ? overlayData.pointCount : features.length; // Reads active point count
    const badgeColor = count >= MIN_VALID_POINTS ? '#22c55e' : '#f59e0b'; // Colors banner green when locked or amber when sparse
    const statusText = count >= MIN_VALID_POINTS // Chooses informative status banner string
      ? `Optical Flow Aktif | Titik Valid: ${count} | Seret ROI bila perlu` // Shows active feature count and drag hint
      : 'Titik fitur minim, geser ROI ke bahu bertekstur atau Reset'; // Guides user when clothing lacks texture
    drawClassicBanner(ctx, width, statusText, badgeColor); // Renders top overlay status strip
    ctx.restore(); // Restores Canvas2D context state
  } // Ends drawOverlay
} // Ends ClassicShoulderTracker class

function createDefaultRois() { // Returns initial normalized [0..1] dual shoulder ROI layout
  return { // Defines symmetric left and right shoulder capture boxes
    left: { x: 0.22, y: 0.54, w: 0.18, h: 0.20 }, // Places left ROI over left shoulder region
    right: { x: 0.60, y: 0.54, w: 0.18, h: 0.20 } // Places right ROI over right shoulder region
  }; // Ends ROI defaults
} // Ends createDefaultRois

export function isOpenCvReady(cvObj = window.cv) { // Synchronously checks if OpenCV WASM runtime and optical flow APIs are ready
  return Boolean(cvObj && typeof cvObj.Mat === 'function' && typeof cvObj.calcOpticalFlowPyrLK === 'function'); // Verifies Mat and PyrLK presence without invoking .then()
} // Ends isOpenCvReady

function loadOpenCvRuntime(onStatus) { // Injects OpenCV.js script tag and resolves safely without Emscripten thenable loops
  return new Promise((resolve, reject) => { // Wraps script loading and WASM init callbacks in a Promise
    let settled = false; // Guards against duplicate resolve/reject calls across timers and callbacks
    let pollTimer = null; // Holds fallback polling interval ID before initialization
    let timeoutTimer = null; // Holds download timeout guard ID before initialization

    const cleanupTimers = () => { // Clears both polling and timeout timers safely
      if (pollTimer !== null) { // Checks if polling interval was started
        clearInterval(pollTimer); // Stops periodic readiness polling
        pollTimer = null; // Clears interval handle
      } // Ends pollTimer guard
      if (timeoutTimer !== null) { // Checks if timeout guard was started
        clearTimeout(timeoutTimer); // Cancels timeout rejection timer
        timeoutTimer = null; // Clears timeout handle
      } // Ends timeoutTimer guard
    }; // Ends cleanupTimers

    const finishResolve = () => { // Settles Promise once using a plain wrapper to bypass Emscripten Module.then
      if (settled || !isOpenCvReady(window.cv)) { // Exits if already settled or WASM runtime is not ready yet
        return false; // Signals initialization is still pending
      } // Ends readiness guard
      settled = true; // Marks loader Promise as settled
      cleanupTimers(); // Stops polling and timeout timers immediately
      try { // Safely removes Emscripten's self-returning .then property if configurable
        delete window.cv.then; // Prevents infinite microtask loop if any code awaits window.cv later
      } catch (_) { // Ignores non-configurable property errors safely
        // Keeps going because plain wrapper below already prevents Promise unwrapping // Explains silent catch
      } // Ends delete guard
      resolve({ instance: window.cv }); // Wraps cv in plain object so Promise never unwraps cv.then
      return true; // Confirms successful resolution
    }; // Ends finishResolve

    const finishReject = (err) => { // Settles Promise with an error exactly once
      if (settled) { // Ignores late errors after Promise already settled
        return; // Exits early
      } // Ends settled guard
      settled = true; // Marks loader Promise as settled
      cleanupTimers(); // Stops polling and timeout timers
      reject(err); // Rejects loader Promise with diagnostic error
    }; // Ends finishReject

    if (finishResolve()) { // Resolves immediately if OpenCV was already loaded previously
      return; // Exits loader early
    } // Ends preloaded check

    if (typeof onStatus === 'function') { // Reports download progress to UI banner and badge
      onStatus('Memuat OpenCV.js (~10 MB), mohon tunggu...'); // Informs user of initial OpenCV download size
    } // Ends status callback check

    let script = document.querySelector('script[data-opencv="true"]'); // Reuses existing script tag if already appended
    if (!script) { // Injects new OpenCV script tag on first initialization
      script = document.createElement('script'); // Creates HTML script element
      script.src = OPENCV_CDN_URL; // Points to verified OpenCV.js CDN URL
      script.async = true; // Loads script asynchronously without blocking UI thread
      script.dataset.opencv = 'true'; // Marks script tag for deduplication
      document.head.appendChild(script); // Appends script tag to document head
    } // Ends script creation check

    pollTimer = setInterval(() => { // Polls synchronously so Emscripten Module.then is never invoked
      finishResolve(); // Checks readiness and resolves once Mat + calcOpticalFlowPyrLK exist
    }, 150); // Polls every 150 ms

    timeoutTimer = setTimeout(() => { // Guards against stalled network download
      finishReject(new Error('Gagal memuat OpenCV.js (timeout). Periksa koneksi internet lalu coba lagi.')); // Rejects with clear timeout message
    }, 40000); // Sets 40-second timeout for slower connections

    script.addEventListener('load', () => { // Attaches runtime listener once OpenCV script finishes downloading
      if (finishResolve()) { // Resolves immediately if synchronous build already finished
        return; // Exits load handler
      } // Ends immediate check
      if (window.cv instanceof Promise) { // Handles genuine Promise-returning OpenCV builds safely
        window.cv.then((resolved) => { // Awaits native Promise wrapper once
          if (resolved) { // Updates global cv reference if Promise returned resolved Module
            window.cv = resolved; // Stores resolved cv namespace
          } // Ends resolved check
          finishResolve(); // Settles outer loader Promise cleanly
        }, () => { // Handles native Promise rejection
          finishReject(new Error('Gagal menginisialisasi runtime OpenCV.js.')); // Rejects with initialization error
        }); // Ends native Promise handler
        return; // Skips Emscripten callback setup for native Promise builds
      } // Ends native Promise check
      if (window.cv) { // Hooks Emscripten onRuntimeInitialized callback on Module object
        const prevCallback = window.cv.onRuntimeInitialized; // Preserves any existing callback
        window.cv.onRuntimeInitialized = () => { // Fires when WASM compilation finishes
          if (typeof prevCallback === 'function') { // Invokes prior callback if present
            prevCallback(); // Calls previous handler
          } // Ends prior callback check
          finishResolve(); // Resolves outer loader Promise safely
        }; // Ends onRuntimeInitialized handler
      } // Ends window.cv guard
    }); // Ends script load listener

    script.addEventListener('error', () => { // Handles CDN script network failure
      finishReject(new Error('Gagal mengunduh OpenCV.js dari CDN.')); // Rejects with network error message
    }); // Ends error listener
  }); // Ends Promise wrapper
} // Ends loadOpenCvRuntime

function preprocessFrame(cv, rgbaMat, useClahe) { // Converts RGBA frame to blurred grayscale with optional CLAHE enhancement
  const gray = new cv.Mat(); // Allocates single-channel grayscale Mat
  const blurred = new cv.Mat(); // Allocates Gaussian-blurred Mat
  cv.cvtColor(rgbaMat, gray, cv.COLOR_RGBA2GRAY); // Converts 4-channel RGBA to 1-channel grayscale
  cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 1.0); // Suppresses per-pixel camera sensor noise
  gray.delete(); // Frees intermediate grayscale Mat

  if (useClahe && typeof cv.CLAHE === 'function') { // Checks if CLAHE class is compiled in current OpenCV.js build
    const claheOut = new cv.Mat(); // Allocates contrast-enhanced output Mat
    const clahe = new cv.CLAHE(2.0, new cv.Size(8, 8)); // Creates local adaptive histogram equalizer
    clahe.apply(blurred, claheOut); // Enhances local shoulder contrast in dim lighting
    clahe.delete(); // Frees CLAHE instance
    blurred.delete(); // Frees intermediate blurred Mat
    return claheOut; // Returns CLAHE-enhanced grayscale frame
  } // Ends CLAHE branch

  return blurred; // Returns Gaussian-blurred grayscale frame when CLAHE is disabled or unavailable
} // Ends preprocessFrame

function detectFeaturesInRois(cv, grayMat, rois, width, height) { // Finds strong Shi-Tomasi corners constrained inside dual shoulder ROIs
  const mask = cv.Mat.zeros(height, width, cv.CV_8UC1); // Allocates zeroed binary ROI mask
  const ptsMat = new cv.Mat(); // Allocates output corner Mat
  const normPoints = []; // Stores normalized coordinates for overlay rendering

  try { // Guarantees mask Mat cleanup after corner detection
    paintRoiOnMask(cv, mask, rois.left, width, height); // Marks left shoulder ROI as active (255) on mask
    paintRoiOnMask(cv, mask, rois.right, width, height); // Marks right shoulder ROI as active (255) on mask
    cv.goodFeaturesToTrack(grayMat, ptsMat, MAX_CORNERS, 0.01, 6, mask, 7); // Detects strongest corner features inside masked ROIs
    const data = ptsMat.data32F; // Accesses float32 [x, y] coordinate buffer
    for (let i = 0; i < ptsMat.rows; i += 1) { // Converts pixel coordinates to normalized [0..1] overlay points
      normPoints.push({ x: data[i * 2] / width, y: data[i * 2 + 1] / height }); // Appends normalized corner point
    } // Ends conversion loop
    return { ptsMat, normPoints }; // Returns newly seeded Mat and overlay coordinates
  } finally { // Releases temporary binary mask Mat
    mask.delete(); // Frees mask WASM memory
  } // Ends mask cleanup
} // Ends detectFeaturesInRois

function paintRoiOnMask(cv, mask, roi, width, height) { // Fills white rectangle onto binary mask for a normalized ROI
  const x1 = Math.max(0, Math.round(roi.x * width)); // Computes clamped left pixel boundary
  const y1 = Math.max(0, Math.round(roi.y * height)); // Computes clamped top pixel boundary
  const x2 = Math.min(width - 1, Math.round((roi.x + roi.w) * width)); // Computes clamped right pixel boundary
  const y2 = Math.min(height - 1, Math.round((roi.y + roi.h) * height)); // Computes clamped bottom pixel boundary
  if (x2 > x1 && y2 > y1) { // Guards against degenerate zero-area ROI
    cv.rectangle(mask, new cv.Point(x1, y1), new cv.Point(x2, y2), new cv.Scalar(255), -1); // Fills ROI area with 255 in mask
  } // Ends non-empty rectangle check
} // Ends paintRoiOnMask

function filterValidDisplacements(prevPts, nextPts, status, rois, width, height) { // Filters optical flow points by status, ROI bounds, and jump sanity
  const prevData = prevPts.data32F; // Reads previous corner coordinates
  const nextData = nextPts.data32F; // Reads tracked corner coordinates
  const stData = status.data; // Reads per-point optical flow success flags
  const validCoords = []; // Collects surviving pixel coordinate pairs
  const normPoints = []; // Collects surviving normalized coordinates for overlay
  const deltaYs = []; // Collects per-point vertical pixel displacements

  for (let i = 0; i < prevPts.rows; i += 1) { // Inspects every tracked feature point
    if (stData[i] !== 1) { // Discards points where Lucas-Kanade tracking failed
      continue; // Skips lost feature point
    } // Ends status check
    const px = prevData[i * 2]; // Reads previous x coordinate
    const py = prevData[i * 2 + 1]; // Reads previous y coordinate
    const nx = nextData[i * 2]; // Reads tracked x coordinate
    const ny = nextData[i * 2 + 1]; // Reads tracked y coordinate
    const dx = nx - px; // Computes horizontal frame displacement
    const dy = ny - py; // Computes vertical frame displacement
    if (Math.hypot(dx, dy) > MAX_FRAME_JUMP_PX) { // Rejects implausible single-frame outlier jumps
      continue; // Skips outlier displacement
    } // Ends jump limit check
    const normX = nx / width; // Normalizes tracked x to [0..1]
    const normY = ny / height; // Normalizes tracked y to [0..1]
    if (!isInsideAnyRoi(normX, normY, rois)) { // Discards points that drifted outside both shoulder ROIs
      continue; // Skips out-of-ROI point
    } // Ends ROI containment check
    validCoords.push(nx, ny); // Keeps valid tracked pixel coordinates
    normPoints.push({ x: normX, y: normY }); // Keeps valid normalized coordinates for overlay
    deltaYs.push(dy); // Records vertical displacement for median computation
  } // Ends feature filter loop

  return { validCoords, normPoints, deltaYs }; // Returns filtered coordinates and vertical displacements
} // Ends filterValidDisplacements

function isInsideAnyRoi(nx, ny, rois) { // Tests whether normalized coordinates fall inside left or right shoulder ROI
  const inLeft = nx >= rois.left.x && nx <= rois.left.x + rois.left.w && ny >= rois.left.y && ny <= rois.left.y + rois.left.h; // Checks left ROI containment
  const inRight = nx >= rois.right.x && nx <= rois.right.x + rois.right.w && ny >= rois.right.y && ny <= rois.right.y + rois.right.h; // Checks right ROI containment
  return inLeft || inRight; // Returns true if inside either shoulder box
} // Ends isInsideAnyRoi

function buildPointMat(cv, flatCoords) { // Allocates CV_32FC2 Mat from flat [x0, y0, ...] pixel array
  const count = flatCoords.length / 2; // Computes number of 2D points
  const mat = new cv.Mat(count, 1, cv.CV_32FC2); // Allocates N x 1 two-channel float32 Mat
  mat.data32F.set(flatCoords); // Copies flat coordinate array into Mat buffer
  return mat; // Returns packed point Mat
} // Ends buildPointMat

function computeMedian(values) { // Computes median of numeric array for outlier-resistant displacement
  if (values.length === 0) { // Handles empty array safely
    return 0; // Returns zero displacement
  } // Ends empty check
  const sorted = values.slice().sort((a, b) => a - b); // Sorts copy of displacements ascending
  const mid = Math.floor(sorted.length / 2); // Finds middle index
  return sorted.length % 2 === 1 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]); // Returns exact middle or average of center pair
} // Ends computeMedian

function getShoulderRoiSpan(rois) { // Computes normalized horizontal center-to-center distance between shoulder ROIs
  const leftCx = rois.left.x + rois.left.w * 0.5; // Computes left ROI center x
  const rightCx = rois.right.x + rois.right.w * 0.5; // Computes right ROI center x
  return Math.max(0.15, Math.abs(rightCx - leftCx)); // Clamps minimum span to prevent division blowup if ROIs overlap
} // Ends getShoulderRoiSpan

function drawRoiRect(ctx, roi, width, height, label) { // Renders a single interactive shoulder ROI rectangle and label
  const x = roi.x * width; // Converts normalized left edge to canvas pixels
  const y = roi.y * height; // Converts normalized top edge to canvas pixels
  const w = roi.w * width; // Converts normalized width to canvas pixels
  const h = roi.h * height; // Converts normalized height to canvas pixels
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.95)'; // Sets warm amber ROI border color
  ctx.lineWidth = 2; // Sets clear ROI border thickness
  ctx.strokeRect(x, y, w, h); // Draws ROI bounding box
  ctx.fillStyle = 'rgba(251, 191, 36, 0.12)'; // Adds subtle translucent amber tint inside ROI
  ctx.fillRect(x, y, w, h); // Fills subtle ROI interior highlight
  ctx.fillStyle = 'rgba(15, 23, 42, 0.8)'; // Sets dark badge background behind ROI title
  ctx.fillRect(x, y - 20, Math.max(w, 102), 18); // Draws label backdrop above ROI
  ctx.fillStyle = '#fde68a'; // Sets light amber text color
  ctx.font = '11px system-ui, sans-serif'; // Sets compact ROI title font
  ctx.textAlign = 'left'; // Aligns ROI label left
  ctx.fillText(label, x + 5, y - 7); // Draws ROI label text
} // Ends drawRoiRect

function drawClassicBanner(ctx, width, text, accentColor) { // Draws top diagnostic banner on overlay canvas for Method A
  ctx.fillStyle = 'rgba(15, 23, 42, 0.8)'; // Sets translucent dark backdrop
  ctx.fillRect(12, 12, Math.min(width - 24, 410), 28); // Draws banner rectangle
  ctx.strokeStyle = accentColor; // Outlines banner with status accent color
  ctx.lineWidth = 1.5; // Sets border thickness
  ctx.strokeRect(12, 12, Math.min(width - 24, 410), 28); // Strokes banner border
  ctx.fillStyle = '#f8fafc'; // Sets white banner text
  ctx.font = '12px system-ui, sans-serif'; // Sets readable banner font
  ctx.textAlign = 'left'; // Aligns banner text left
  ctx.fillText(text, 22, 30); // Draws banner status message
} // Ends drawClassicBanner
