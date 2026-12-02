// Real-time Canvas2D respiratory waveform chart with Raw vs Filtered comparison and PNG/CSV export // Summarizes module purpose

export class SignalChart { // Exports lightweight real-time waveform plotter and exporter
  constructor(canvasElement) { // Stores target canvas reference and default display mode
    this.canvas = canvasElement; // Assigns DOM canvas element for waveform rendering
    this.ctx = canvasElement.getContext('2d'); // Acquires 2D drawing context
    this.mode = 'filtered'; // Sets active waveform view mode ('filtered', 'raw', or 'both')
    this.lastSnapshot = null; // Stores most recent processed signal snapshot for redraw and export
    this.lastMeta = { methodLabel: 'Metode B (Pose)' }; // Stores active method metadata for PNG/CSV annotations
  } // Ends constructor

  setMode(mode) { // Switches waveform display mode and triggers immediate redraw if data exists
    this.mode = mode; // Stores selected waveform view mode
    if (this.lastSnapshot && this.lastSnapshot.timestampsSec && this.lastSnapshot.timestampsSec.length >= 2) { // Redraws immediately when buffer has points
      this.render(this.lastSnapshot, this.lastMeta); // Re-renders chart with newly selected mode
    } // Ends redraw guard
  } // Ends setMode

  renderPlaceholder(message) { // Draws empty grid and centered status prompt when no samples exist
    this.lastSnapshot = null; // Clears cached snapshot so exports stay disabled cleanly
    const { width, height } = this.canvas; // Reads canvas pixel dimensions
    const ctx = this.ctx; // Aliases 2D context
    ctx.clearRect(0, 0, width, height); // Clears previous canvas contents
    ctx.fillStyle = '#0f172a'; // Fills dark slate chart backdrop
    ctx.fillRect(0, 0, width, height); // Paints background rectangle
    drawGridLines(ctx, 56, 28, width - 74, height - 66); // Renders empty reference grid lines
    ctx.fillStyle = '#94a3b8'; // Sets muted slate prompt text color
    ctx.font = '13px system-ui, sans-serif'; // Configures readable prompt font
    ctx.textAlign = 'center'; // Centers placeholder horizontally
    ctx.fillText(message, width / 2, height / 2); // Draws informational message at center
  } // Ends renderPlaceholder

  render(snapshot, meta = {}) { // Plots real-time respiratory signals with labeled axes, peaks, and legend
    this.lastSnapshot = snapshot; // Caches snapshot for mode switching and CSV export
    this.lastMeta = meta; // Caches method and BPM metadata for PNG header

    const times = snapshot.timestampsSec || []; // Extracts relative time axis in seconds
    const raw = snapshot.rawSeries || []; // Extracts zero-centered raw shoulder signal
    const filtered = snapshot.filteredSeries || []; // Extracts preprocessed band-pass signal
    if (times.length < 2) { // Falls back to placeholder when fewer than two points exist
      this.renderPlaceholder('Mengumpulkan titik awal sinyal...'); // Shows initial collection prompt
      return; // Exits render early
    } // Ends minimal length check

    const { width, height } = this.canvas; // Reads canvas dimensions
    const ctx = this.ctx; // Aliases 2D context
    const padLeft = 56; // Reserves left margin for Y-axis tick labels
    const padTop = 34; // Reserves top margin for legend and BPM metadata
    const padRight = 18; // Reserves right margin inside chart frame
    const padBottom = 36; // Reserves bottom margin for X-axis time labels
    const plotW = width - padLeft - padRight; // Computes drawable plot width
    const plotH = height - padTop - padBottom; // Computes drawable plot height

    ctx.clearRect(0, 0, width, height); // Clears previous chart frame
    ctx.fillStyle = '#0f172a'; // Sets dark slate chart background for clear PNG exports
    ctx.fillRect(0, 0, width, height); // Fills chart background

    drawGridLines(ctx, padLeft, padTop, plotW, plotH); // Draws horizontal and vertical reference grid lines

    const showRaw = this.mode === 'raw' || this.mode === 'both'; // Checks if raw curve should be drawn
    const showFiltered = this.mode === 'filtered' || this.mode === 'both'; // Checks if filtered curve should be drawn
    const yScale = computeSymmetricScale(raw, filtered, showRaw, showFiltered); // Computes symmetric Y-axis range around zero
    const maxTimeSec = Math.max(10, times[times.length - 1]); // Uses active window span (minimum 10s scale)

    const zeroY = padTop + plotH * 0.5; // Computes vertical pixel coordinate of zero baseline
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)'; // Sets medium slate dashed zero-line color
    ctx.lineWidth = 1; // Sets 1px zero-line stroke
    ctx.setLineDash([4, 4]); // Uses subtle dashed style for zero baseline
    ctx.beginPath(); // Starts zero baseline path
    ctx.moveTo(padLeft, zeroY); // Moves to left plot edge
    ctx.lineTo(padLeft + plotW, zeroY); // Draws horizontal zero reference
    ctx.stroke(); // Strokes zero line
    ctx.setLineDash([]); // Resets line dash pattern

    if (showRaw) { // Plots raw shoulder waveform before detrending/band-pass
      drawWaveformLine(ctx, times, raw, maxTimeSec, yScale, padLeft, padTop, plotW, plotH, '#f59e0b', this.mode === 'both' ? 1.5 : 2, this.mode === 'both' ? 0.68 : 1); // Draws amber raw curve
    } // Ends raw curve draw

    if (showFiltered) { // Plots preprocessed respiratory waveform
      drawWaveformLine(ctx, times, filtered, maxTimeSec, yScale, padLeft, padTop, plotW, plotH, '#38bdf8', 2.4, 1); // Draws crisp cyan filtered curve
      drawPeakMarkers(ctx, times, filtered, snapshot.peakIndices || [], maxTimeSec, yScale, padLeft, padTop, plotW, plotH); // Marks detected inhalation peaks
    } // Ends filtered curve draw

    drawAxesAndLabels(ctx, padLeft, padTop, plotW, plotH, maxTimeSec, yScale); // Draws numeric ticks and axis titles
    drawHeaderLegend(ctx, padLeft, width - padRight, showRaw, showFiltered, snapshot, meta); // Draws top legend and active BPM summary
  } // Ends render

  downloadPng(filenamePrefix = 'respirasi-grafik') { // Exports current waveform canvas as downloadable PNG image
    if (!this.lastSnapshot) { // Prevents downloading an empty placeholder chart
      return false; // Signals nothing exported
    } // Ends empty guard
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19); // Builds filesystem-safe timestamp suffix
    const link = document.createElement('a'); // Creates temporary anchor element for download
    link.download = `${filenamePrefix}-${this.mode}-${stamp}.png`; // Sets descriptive PNG filename
    link.href = this.canvas.toDataURL('image/png'); // Serializes canvas bitmap to PNG data URL
    link.click(); // Triggers browser file download
    return true; // Signals successful export
  } // Ends downloadPng

  exportCsv(filenamePrefix = 'respirasi-sinyal') { // Exports raw and filtered signal series as CSV for verification
    if (!this.lastSnapshot || !this.lastSnapshot.timestampsSec || this.lastSnapshot.timestampsSec.length === 0) { // Guards against empty signal buffer
      return false; // Signals nothing exported
    } // Ends empty guard
    const s = this.lastSnapshot; // Aliases snapshot arrays
    const methodName = this.lastMeta && this.lastMeta.methodLabel ? this.lastMeta.methodLabel : 'unknown'; // Reads active tracking method label
    const bpmVal = s.bpm !== null ? s.bpm.toFixed(2) : ''; // Formats primary BPM value
    const fftVal = s.bpmFft !== null ? s.bpmFft.toFixed(2) : ''; // Formats FFT BPM value
    const peakVal = s.bpmPeaks !== null ? s.bpmPeaks.toFixed(2) : ''; // Formats Peak Detection BPM value
    const rows = ['time_sec,raw_y_norm,filtered_y_norm,method,bpm_primary,bpm_fft,bpm_peaks']; // Initializes CSV header row

    for (let i = 0; i < s.timestampsSec.length; i += 1) { // Appends one CSV row per resampled 10 Hz point
      const t = s.timestampsSec[i].toFixed(2); // Formats relative timestamp in seconds
      const r = (s.rawSeries[i] ?? 0).toFixed(6); // Formats raw centered displacement
      const f = (s.filteredSeries[i] ?? 0).toFixed(6); // Formats preprocessed respiratory value
      rows.push(`${t},${r},${f},"${methodName}",${bpmVal},${fftVal},${peakVal}`); // Joins CSV columns cleanly
    } // Ends CSV row builder loop

    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' }); // Wraps CSV text in UTF-8 Blob
    const url = URL.createObjectURL(blob); // Allocates temporary object URL
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19); // Builds timestamp suffix
    const link = document.createElement('a'); // Creates temporary download link
    link.href = url; // Binds Blob URL
    link.download = `${filenamePrefix}-${stamp}.csv`; // Sets descriptive CSV filename
    link.click(); // Triggers browser download
    URL.revokeObjectURL(url); // Releases temporary Blob URL memory
    return true; // Signals successful export
  } // Ends exportCsv
} // Ends SignalChart class

function drawGridLines(ctx, x, y, w, h) { // Renders subtle background reference grid inside plot area
  ctx.save(); // Saves drawing state
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)'; // Sets subtle grid line color
  ctx.lineWidth = 1; // Sets 1px line thickness
  for (let i = 0; i <= 4; i += 1) { // Draws 5 horizontal grid lines
    const gy = y + (h / 4) * i; // Computes row coordinate
    ctx.beginPath(); // Starts horizontal path
    ctx.moveTo(x, gy); // Moves to left plot border
    ctx.lineTo(x + w, gy); // Draws to right plot border
    ctx.stroke(); // Strokes horizontal grid line
  } // Ends horizontal grid loop
  for (let j = 0; j <= 6; j += 1) { // Draws 7 vertical time grid lines
    const gx = x + (w / 6) * j; // Computes column coordinate
    ctx.beginPath(); // Starts vertical path
    ctx.moveTo(gx, y); // Moves to top plot border
    ctx.lineTo(gx, y + h); // Draws to bottom plot border
    ctx.stroke(); // Strokes vertical grid line
  } // Ends vertical grid loop
  ctx.restore(); // Restores drawing state
} // Ends drawGridLines

function computeSymmetricScale(raw, filtered, includeRaw, includeFiltered) { // Computes symmetric Y-axis bound around 0
  let maxAbs = 0.005; // Enforces minimal floor so flat signals remain cleanly centered
  if (includeRaw) { // Scans raw series peak amplitude if displayed
    for (let i = 0; i < raw.length; i += 1) { // Loops over raw samples
      maxAbs = Math.max(maxAbs, Math.abs(raw[i])); // Tracks maximum absolute amplitude
    } // Ends raw scan
  } // Ends raw inclusion check
  if (includeFiltered) { // Scans filtered series peak amplitude if displayed
    for (let i = 0; i < filtered.length; i += 1) { // Loops over filtered samples
      maxAbs = Math.max(maxAbs, Math.abs(filtered[i])); // Tracks maximum absolute amplitude
    } // Ends filtered scan
  } // Ends filtered inclusion check
  return maxAbs * 1.18; // Adds 18% headroom above tallest wave peak
} // Ends computeSymmetricScale

function drawWaveformLine(ctx, times, series, maxTimeSec, yScale, padLeft, padTop, plotW, plotH, color, lineWidth, alpha) { // Plots continuous polyline for one signal series
  ctx.save(); // Saves drawing state
  ctx.strokeStyle = color; // Sets curve stroke color
  ctx.lineWidth = lineWidth; // Sets curve line thickness
  ctx.globalAlpha = alpha; // Sets curve opacity
  ctx.beginPath(); // Starts waveform polyline path
  for (let i = 0; i < times.length; i += 1) { // Maps each sample (t, y) to canvas pixel coordinates
    const px = padLeft + (times[i] / maxTimeSec) * plotW; // Maps time in seconds to horizontal pixel
    const py = padTop + plotH * 0.5 - (series[i] / yScale) * (plotH * 0.5); // Maps normalized y to vertical pixel
    if (i === 0) { // Moves path cursor on first sample
      ctx.moveTo(px, py); // Starts path at first sample
    } else { // Connects subsequent samples with straight segments
      ctx.lineTo(px, py); // Extends waveform path
    } // Ends first-point check
  } // Ends waveform mapping loop
  ctx.stroke(); // Renders waveform polyline
  ctx.restore(); // Restores drawing state
} // Ends drawWaveformLine

function drawPeakMarkers(ctx, times, filtered, peakIndices, maxTimeSec, yScale, padLeft, padTop, plotW, plotH) { // Highlights detected breath peaks with green dots
  if (!peakIndices || peakIndices.length === 0) { // Skips when no inhalation peaks are detected yet
    return; // Exits early
  } // Ends empty peak guard
  ctx.save(); // Saves drawing state
  ctx.fillStyle = '#22c55e'; // Sets bright green peak marker fill
  for (let i = 0; i < peakIndices.length; i += 1) { // Iterates over detected peak indices
    const idx = peakIndices[i]; // Reads peak index in resampled array
    if (idx < 0 || idx >= times.length) { // Guards against out-of-range index
      continue; // Skips invalid index
    } // Ends bounds check
    const px = padLeft + (times[idx] / maxTimeSec) * plotW; // Maps peak time to X pixel
    const py = padTop + plotH * 0.5 - (filtered[idx] / yScale) * (plotH * 0.5); // Maps peak amplitude to Y pixel
    ctx.beginPath(); // Starts peak circle path
    ctx.arc(px, py, 4, 0, Math.PI * 2); // Draws 4px radius peak circle
    ctx.fill(); // Fills peak marker
  } // Ends peak drawing loop
  ctx.restore(); // Restores drawing state
} // Ends drawPeakMarkers

function drawAxesAndLabels(ctx, padLeft, padTop, plotW, plotH, maxTimeSec, yScale) { // Renders axis border, numeric ticks, and axis titles
  ctx.save(); // Saves drawing state
  ctx.strokeStyle = '#475569'; // Sets muted slate axis border color
  ctx.lineWidth = 1; // Sets 1px axis line width
  ctx.strokeRect(padLeft, padTop, plotW, plotH); // Draws plot bounding frame

  ctx.fillStyle = '#94a3b8'; // Sets tick label color
  ctx.font = '11px system-ui, sans-serif'; // Sets compact tick label font

  ctx.textAlign = 'right'; // Right-aligns Y-axis tick labels
  ctx.fillText(`+${yScale.toFixed(3)}`, padLeft - 6, padTop + 10); // Labels top Y bound
  ctx.fillText('0.000', padLeft - 6, padTop + plotH * 0.5 + 4); // Labels zero baseline
  ctx.fillText(`-${yScale.toFixed(3)}`, padLeft - 6, padTop + plotH); // Labels bottom Y bound

  ctx.textAlign = 'center'; // Centers X-axis tick labels under grid columns
  for (let j = 0; j <= 3; j += 1) { // Draws 4 evenly spaced time ticks across window
    const sec = (maxTimeSec / 3) * j; // Computes tick time in seconds
    const gx = padLeft + (plotW / 3) * j; // Computes horizontal tick pixel coordinate
    ctx.fillText(`${sec.toFixed(0)}s`, gx, padTop + plotH + 15); // Draws time tick label
  } // Ends X-tick loop

  ctx.fillStyle = '#cbd5e1'; // Uses slightly brighter slate for axis title
  ctx.fillText('Waktu jendela geser (detik)', padLeft + plotW * 0.5, padTop + plotH + 30); // Draws X-axis title

  ctx.translate(14, padTop + plotH * 0.5); // Moves origin to left margin midpoint for rotated Y-axis title
  ctx.rotate(-Math.PI / 2); // Rotates text vertically along Y-axis
  ctx.fillText('Gerak Bahu (norm)', 0, 0); // Draws Y-axis title
  ctx.restore(); // Restores unrotated Canvas2D transform
} // Ends drawAxesAndLabels

function drawHeaderLegend(ctx, leftX, rightX, showRaw, showFiltered, snapshot, meta) { // Renders signal legend and active BPM stamp above plot
  ctx.save(); // Saves drawing state
  ctx.font = '11px system-ui, sans-serif'; // Sets compact legend font
  ctx.textAlign = 'left'; // Aligns legend items from left edge
  let cursorX = leftX; // Tracks horizontal cursor across legend items

  if (showFiltered) { // Draws cyan swatch for preprocessed signal when visible
    ctx.fillStyle = '#38bdf8'; // Sets cyan swatch color
    ctx.fillRect(cursorX, 11, 14, 4); // Draws line legend swatch
    ctx.fillStyle = '#e2e8f0'; // Sets light text color
    ctx.fillText('Sesudah Preprocessing', cursorX + 18, 17); // Draws filtered label
    cursorX += 150; // Advances legend cursor
  } // Ends filtered legend check

  if (showRaw) { // Draws amber swatch for raw signal when visible
    ctx.fillStyle = '#f59e0b'; // Sets amber swatch color
    ctx.fillRect(cursorX, 11, 14, 4); // Draws raw legend swatch
    ctx.fillStyle = '#e2e8f0'; // Sets light text color
    ctx.fillText('Sebelum (Raw)', cursorX + 18, 17); // Draws raw label
    cursorX += 118; // Advances legend cursor
  } // Ends raw legend check

  if (showFiltered && snapshot.peakIndices && snapshot.peakIndices.length > 0) { // Draws green dot legend when peaks exist
    ctx.fillStyle = '#22c55e'; // Sets green peak dot color
    ctx.beginPath(); // Starts dot path
    ctx.arc(cursorX + 5, 13, 3.5, 0, Math.PI * 2); // Draws small legend dot
    ctx.fill(); // Fills dot
    ctx.fillStyle = '#e2e8f0'; // Sets light text color
    ctx.fillText('Puncak Napas', cursorX + 13, 17); // Draws peak label
  } // Ends peak legend check

  const methodText = meta && meta.methodLabel ? meta.methodLabel : ''; // Reads active method label
  const bpmText = snapshot.bpm !== null ? `BPM: ${snapshot.bpm.toFixed(1)}` : 'Warmup'; // Formats BPM summary for PNG proof
  ctx.textAlign = 'right'; // Right-aligns summary stamp
  ctx.fillStyle = '#94a3b8'; // Sets muted slate stamp color
  ctx.fillText(`${methodText} | ${bpmText}`, rightX, 17); // Renders method and BPM metadata in chart header
  ctx.restore(); // Restores drawing state
} // Ends drawHeaderLegend
