// Method B shoulder tracker using MediaPipe PoseLandmarker (landmarks 11 and 12) // Summarizes module purpose

const MEDIAPIPE_BUNDLE_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs'; // Sets verified jsDelivr ESM bundle URL
const MEDIAPIPE_WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm'; // Sets WASM runtime directory URL
const POSE_MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'; // Sets fast lite PoseLandmarker model URL
const LEFT_SHOULDER_IDX = 11; // Defines MediaPipe landmark index for left shoulder
const RIGHT_SHOULDER_IDX = 12; // Defines MediaPipe landmark index for right shoulder
const MIN_VISIBILITY = 0.45; // Sets minimum landmark visibility score threshold
const MIN_SHOULDER_WIDTH = 0.08; // Sets minimum normalized shoulder span to guard against extreme distance or sideways pose

export class PoseShoulderTracker { // Exports Method B shoulder tracking engine
  constructor() { // Initializes MediaPipe PoseLandmarker state and timestamp guard
    this.landmarker = null; // Holds loaded PoseLandmarker instance
    this.ready = false; // Indicates whether model is ready for inference
    this.loadingPromise = null; // Deduplicates concurrent initialization calls
    this.lastVideoTimestampMs = -1; // Enforces strictly increasing timestamps required by VIDEO mode
  } // Ends constructor

  async init(onStatus) { // Loads MediaPipe vision WASM runtime and PoseLandmarker lite model
    if (this.ready && this.landmarker) { // Returns immediately when model is already loaded
      return true; // Signals active readiness
    } // Ends already-ready check
    if (this.loadingPromise) { // Reuses ongoing download promise if already loading
      return this.loadingPromise; // Awaits existing initialization
    } // Ends deduplication guard

    this.loadingPromise = (async () => { // Wraps asynchronous CDN model loading
      if (typeof onStatus === 'function') { // Checks if UI status callback was supplied
        onStatus('Memuat model MediaPipe Pose...'); // Notifies UI of model download
      } // Ends status callback guard
      const vision = await import(MEDIAPIPE_BUNDLE_URL); // Dynamically imports MediaPipe Tasks Vision ESM bundle
      const filesetResolver = await vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL); // Initializes WASM vision fileset resolver
      this.landmarker = await vision.PoseLandmarker.createFromOptions(filesetResolver, { // Creates PoseLandmarker configured for live webcam frames
        baseOptions: { // Specifies model binary path and GPU/CPU delegate
          modelAssetPath: POSE_MODEL_URL, // Points to float16 lite pose model
          delegate: 'GPU' // Requests WebGL GPU acceleration with automatic CPU fallback
        }, // Ends baseOptions
        runningMode: 'VIDEO', // Enables temporal tracking across consecutive video frames
        numPoses: 1, // Tracks single primary subject in front of webcam
        minPoseDetectionConfidence: 0.5, // Sets minimum person detection confidence
        minPosePresenceConfidence: 0.5, // Sets minimum landmark presence confidence
        minTrackingConfidence: 0.5 // Sets minimum frame-to-frame pose tracking confidence
      }); // Ends createFromOptions call
      this.ready = true; // Marks tracker ready for detect calls
      return true; // Signals successful initialization
    })(); // Invokes async loader IIFE

    try { // Awaits loader promise and cleans up loading reference on failure
      return await this.loadingPromise; // Returns readiness boolean
    } catch (error) { // Cleans loading promise so retry remains possible after network error
      this.loadingPromise = null; // Clears failed promise reference
      throw error; // Propagates error to main controller
    } // Ends try/catch block
  } // Ends init

  resetState() { // Resets monotonic video timestamp tracker on camera restart
    this.lastVideoTimestampMs = -1; // Allows fresh timestamp sequence
  } // Ends resetState

  detect(video, timestampMs) { // Detects shoulder landmarks 11 & 12 and outputs normalized y(t)
    if (!this.ready || !this.landmarker || video.readyState < 2 || video.videoWidth <= 0) { // Guards against unready model or empty video frame
      return { detected: false, normalizedY: null, overlayData: null, reason: 'Model belum siap' }; // Returns non-detected status
    } // Ends readiness guard

    const safeTs = timestampMs > this.lastVideoTimestampMs ? timestampMs : this.lastVideoTimestampMs + 1; // Guarantees strictly increasing timestamp for MediaPipe VIDEO mode
    this.lastVideoTimestampMs = safeTs; // Records latest timestamp fed to MediaPipe

    const result = this.landmarker.detectForVideo(video, safeTs); // Runs PoseLandmarker inference on current video frame
    if (!result || !result.landmarks || result.landmarks.length === 0) { // Checks if any person pose was detected
      return { detected: false, normalizedY: null, overlayData: null, reason: 'Tubuh tidak terdeteksi' }; // Reports missing pose
    } // Ends empty pose check

    const pose = result.landmarks[0]; // Selects primary person landmark array
    const left = pose[LEFT_SHOULDER_IDX]; // Reads landmark 11 (left shoulder)
    const right = pose[RIGHT_SHOULDER_IDX]; // Reads landmark 12 (right shoulder)
    if (!left || !right) { // Guards against incomplete landmark array
      return { detected: false, normalizedY: null, overlayData: null, reason: 'Landmark bahu tidak ditemukan' }; // Reports missing shoulder landmarks
    } // Ends landmark existence guard

    const leftVis = typeof left.visibility === 'number' ? left.visibility : 1; // Reads left shoulder visibility with fallback
    const rightVis = typeof right.visibility === 'number' ? right.visibility : 1; // Reads right shoulder visibility with fallback
    if (leftVis < MIN_VISIBILITY || rightVis < MIN_VISIBILITY) { // Ensures both shoulders are clearly visible inside frame
      return { // Returns low-visibility detection status with partial overlay points
        detected: false, // Marks signal sample invalid for BPM estimation
        normalizedY: null, // Withholds noisy shoulder signal
        overlayData: { left, right, leftVis, rightVis, valid: false }, // Passes coordinates for warning overlay
        reason: 'Bahu kurang terlihat, posisikan kedua bahu di frame' // Provides framing hint
      }; // Ends low-visibility return
    } // Ends visibility check

    const shoulderWidth = Math.hypot(right.x - left.x, right.y - left.y); // Computes Euclidean shoulder width in normalized frame coordinates
    if (shoulderWidth < MIN_SHOULDER_WIDTH) { // Guards against tiny denominator when user is too far or turned sideways
      return { // Returns invalid geometry status
        detected: false, // Marks sample invalid
        normalizedY: null, // Prevents division by near-zero shoulder width
        overlayData: { left, right, leftVis, rightVis, valid: false }, // Passes shoulder points for warning drawing
        reason: 'Bahu terlalu sempit atau menghadap samping' // Guides user to face camera directly
      }; // Ends narrow-shoulder return
    } // Ends shoulder width guard

    const midX = 0.5 * (left.x + right.x); // Computes horizontal shoulder midpoint for overlay rendering
    const midY = 0.5 * (left.y + right.y); // Computes average vertical shoulder coordinate
    const normalizedY = -midY / shoulderWidth; // Inverts y so inhalation peaks upward and normalizes by shoulder width

    return { // Returns valid respiratory displacement sample and overlay coordinates
      detected: true, // Marks frame as valid signal source
      normalizedY, // Supplies scale-invariant vertical shoulder position
      overlayData: { left, right, midX, midY, leftVis, rightVis, shoulderWidth, valid: true }, // Supplies coordinates for Canvas2D drawing
      reason: null // Clears warning reason
    }; // Ends valid detection return
  } // Ends detect

  drawOverlay(ctx, width, height, overlayData) { // Draws shoulder landmarks 11, 12, connecting line, and midpoint on overlay canvas
    if (!overlayData || !overlayData.left || !overlayData.right) { // Draws guide prompt when no shoulders are detected yet
      drawGuideBanner(ctx, width, 'Arahkan kamera agar kedua bahu terlihat jelas', '#f59e0b'); // Renders amber framing prompt
      return; // Exits early
    } // Ends missing overlay guard

    const lx = overlayData.left.x * width; // Converts normalized left shoulder x to canvas pixels
    const ly = overlayData.left.y * height; // Converts normalized left shoulder y to canvas pixels
    const rx = overlayData.right.x * width; // Converts normalized right shoulder x to canvas pixels
    const ry = overlayData.right.y * height; // Converts normalized right shoulder y to canvas pixels
    const strokeColor = overlayData.valid ? '#38bdf8' : '#f59e0b'; // Uses cyan when valid or amber when visibility is low

    ctx.save(); // Saves current Canvas2D state
    ctx.strokeStyle = strokeColor; // Sets shoulder bridge line color
    ctx.lineWidth = 3; // Sets clear shoulder line thickness
    ctx.beginPath(); // Starts shoulder connecting line path
    ctx.moveTo(lx, ly); // Starts at left shoulder landmark 11
    ctx.lineTo(rx, ry); // Draws line to right shoulder landmark 12
    ctx.stroke(); // Renders shoulder bridge line

    drawLandmarkDot(ctx, lx, ly, strokeColor, '11 (Kiri)'); // Draws left shoulder landmark circle and label
    drawLandmarkDot(ctx, rx, ry, strokeColor, '12 (Kanan)'); // Draws right shoulder landmark circle and label

    if (overlayData.valid) { // Draws midpoint marker and visibility badge when tracking is active
      const mx = overlayData.midX * width; // Converts midpoint x to pixels
      const my = overlayData.midY * height; // Converts midpoint y to pixels
      ctx.fillStyle = '#22c55e'; // Sets green fill for tracked respiratory midpoint
      ctx.beginPath(); // Begins midpoint circle path
      ctx.arc(mx, my, 5, 0, Math.PI * 2); // Defines 5px midpoint dot
      ctx.fill(); // Fills midpoint marker
      const avgVis = Math.round(0.5 * (overlayData.leftVis + overlayData.rightVis) * 100); // Computes average shoulder visibility percentage
      drawGuideBanner(ctx, width, `Pose Terkunci | Visibilitas: ${avgVis}%`, '#22c55e'); // Draws green active lock banner
    } else { // Displays amber warning when shoulders are partially obscured
      drawGuideBanner(ctx, width, 'Visibilitas bahu rendah, mundur sedikit / tambah cahaya', '#f59e0b'); // Draws low-visibility warning banner
    } // Ends valid check
    ctx.restore(); // Restores Canvas2D state
  } // Ends drawOverlay
} // Ends PoseShoulderTracker class

function drawLandmarkDot(ctx, x, y, color, label) { // Renders a labeled shoulder landmark point on overlay canvas
  ctx.fillStyle = color; // Sets dot fill color
  ctx.beginPath(); // Starts dot circle path
  ctx.arc(x, y, 7, 0, Math.PI * 2); // Draws 7px landmark dot
  ctx.fill(); // Fills landmark dot
  ctx.strokeStyle = '#0f172a'; // Sets dark outline for contrast against bright clothing
  ctx.lineWidth = 2; // Sets outline width
  ctx.stroke(); // Strokes contrast outline
  ctx.fillStyle = 'rgba(15, 23, 42, 0.78)'; // Sets translucent label backdrop
  ctx.fillRect(x - 32, y - 28, 64, 18); // Draws label pill above shoulder dot
  ctx.fillStyle = '#f8fafc'; // Sets crisp white label text color
  ctx.font = '11px system-ui, sans-serif'; // Sets compact landmark label font
  ctx.textAlign = 'center'; // Centers label horizontally over dot
  ctx.fillText(label, x, y - 15); // Renders landmark ID text
} // Ends drawLandmarkDot

function drawGuideBanner(ctx, width, text, accentColor) { // Draws top status strip inside video overlay canvas
  ctx.fillStyle = 'rgba(15, 23, 42, 0.78)'; // Sets dark translucent banner backdrop
  ctx.fillRect(12, 12, Math.min(width - 24, 380), 28); // Draws rounded-area banner box
  ctx.strokeStyle = accentColor; // Outlines banner with status color
  ctx.lineWidth = 1.5; // Sets subtle border thickness
  ctx.strokeRect(12, 12, Math.min(width - 24, 380), 28); // Strokes banner outline
  ctx.fillStyle = '#f8fafc'; // Sets bright foreground text color
  ctx.font = '12px system-ui, sans-serif'; // Sets readable status font
  ctx.textAlign = 'left'; // Aligns banner text to left margin
  ctx.fillText(text, 22, 30); // Draws status message inside banner
} // Ends drawGuideBanner
