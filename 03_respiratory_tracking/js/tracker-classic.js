// Foundation module for Method A (Classic OpenCV.js Optical Flow, implemented fully in Phase 3) // Describes module role

export class ClassicShoulderTracker { // Exports Method A classic optical flow tracker placeholder
  constructor() { // Initializes default dual shoulder ROI proportions and readiness flags
    this.ready = false; // Tracks whether OpenCV.js runtime is loaded
    this.rois = { // Stores normalized [0..1] left and right shoulder ROI rectangles
      left: { x: 0.24, y: 0.54, w: 0.16, h: 0.18 }, // Sets default left shoulder ROI box
      right: { x: 0.60, y: 0.54, w: 0.16, h: 0.18 } // Sets default right shoulder ROI box
    }; // Ends rois object
  } // Ends constructor

  async init() { // Prepares OpenCV.js runtime (full implementation in Phase 3)
    this.ready = true; // Marks foundation stub as initialized for Phase 2 pipeline wiring
    return true; // Signals readiness to main controller
  } // Ends init

  resetFeatures() { // Resets tracked optical flow corner points inside ROIs
    return true; // Provides Phase 2 stub interface for UI reset button
  } // Ends resetFeatures

  detect(video, timestampMs) { // Tracks shoulder ROIs with Lucas-Kanade optical flow (stubbed until Phase 3)
    void video; // Preserves video parameter signature for Phase 3
    void timestampMs; // Preserves timestamp parameter signature for Phase 3
    return { // Returns structured tracking frame result
      detected: false, // Indicates full optical flow tracking is scheduled for Phase 3
      normalizedY: null, // Holds normalized vertical displacement once active
      overlayData: { rois: this.rois } // Passes current shoulder ROI boxes for overlay rendering
    }; // Ends return object
  } // Ends detect

  drawOverlay(ctx, width, height, overlayData) { // Draws dual shoulder ROI boxes on overlay canvas
    const rois = overlayData && overlayData.rois ? overlayData.rois : this.rois; // Resolves active ROI geometry
    ctx.save(); // Saves Canvas2D context state
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.9)'; // Sets amber ROI border color
    ctx.lineWidth = 2; // Sets ROI stroke width
    drawRoiBox(ctx, rois.left, width, height, 'ROI Bahu Kiri'); // Draws left shoulder ROI rectangle
    drawRoiBox(ctx, rois.right, width, height, 'ROI Bahu Kanan'); // Draws right shoulder ROI rectangle
    ctx.restore(); // Restores Canvas2D context state
  } // Ends drawOverlay
} // Ends ClassicShoulderTracker class

function drawRoiBox(ctx, roi, width, height, title) { // Renders a single normalized ROI rectangle and label
  const x = roi.x * width; // Converts normalized x to canvas pixels
  const y = roi.y * height; // Converts normalized y to canvas pixels
  const w = roi.w * width; // Converts normalized width to canvas pixels
  const h = roi.h * height; // Converts normalized height to canvas pixels
  ctx.strokeRect(x, y, w, h); // Draws ROI rectangle outline
  ctx.fillStyle = 'rgba(15, 23, 42, 0.72)'; // Sets dark badge background for ROI title
  ctx.fillRect(x, y - 22, 110, 20); // Draws label backdrop above ROI box
  ctx.fillStyle = '#fde68a'; // Sets warm amber label text color
  ctx.font = '11px system-ui, sans-serif'; // Configures ROI label font
  ctx.fillText(title, x + 6, y - 8); // Renders ROI label text
} // Ends drawRoiBox
