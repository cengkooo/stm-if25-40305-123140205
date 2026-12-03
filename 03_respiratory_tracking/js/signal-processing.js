// Signal processing module for respiratory rate estimation from shoulder motion // Defines module purpose
// Pipeline: timestamped y(t) -> uniform 10 Hz resampling -> linear detrending -> zero-phase 0.1-0.7 Hz band-pass -> FFT & peak BPM // Summarizes pipeline stages

export class SignalProcessor { // Exports main signal processing class for browser and Node tests
  constructor(options = {}) { // Initializes configurable pipeline parameters
    this.targetFs = options.targetFs || 10; // Sets uniform resampling frequency in Hz (10 Hz >> 1.4 Hz Nyquist limit)
    this.windowSeconds = options.windowSeconds || 30; // Sets sliding analysis window duration in seconds
    this.minWindowSeconds = options.minWindowSeconds || 15; // Sets minimum warmup duration before reporting BPM
    this.lowCutoffHz = options.lowCutoffHz || 0.1; // Sets lower band-pass cutoff frequency (6 BPM)
    this.highCutoffHz = options.highCutoffHz || 0.7; // Sets upper band-pass cutoff frequency (42 BPM)
    this.samples = []; // Initializes array holding { t, rawY } timestamped samples
    this.lastBpm = null; // Stores previous smoothed BPM estimate for temporal stability
  } // Ends constructor

  reset() { // Clears buffered samples and resets BPM history
    this.samples = []; // Empties sample buffer on method switch or restart
    this.lastBpm = null; // Resets previous BPM state
  } // Ends reset

  addSample(timestampMs, rawY) { // Appends a new timestamped shoulder signal value
    if (!Number.isFinite(timestampMs) || !Number.isFinite(rawY)) { // Guards against NaN or non-finite inputs
      return; // Skips invalid sample without corrupting buffer
    } // Ends validity guard
    if (this.samples.length > 0 && timestampMs <= this.samples[this.samples.length - 1].t) { // Ensures strictly increasing timestamps
      timestampMs = this.samples[this.samples.length - 1].t + 1; // Nudges duplicate timestamp by 1 ms
    } // Ends monotonic timestamp guard
    this.samples.push({ t: timestampMs, rawY }); // Pushes new sample onto buffer
    const cutoffTime = timestampMs - (this.windowSeconds + 2) * 1000; // Computes retention cutoff slightly wider than window
    while (this.samples.length > 0 && this.samples[0].t < cutoffTime) { // Prunes old samples outside retention window
      this.samples.shift(); // Removes oldest sample from head of buffer
    } // Ends pruning loop
  } // Ends addSample

  getDurationSeconds() { // Computes elapsed duration currently held in buffer
    if (this.samples.length < 2) { // Checks if fewer than two samples exist
      return 0; // Returns zero duration when span cannot be computed
    } // Ends sample count check
    return (this.samples[this.samples.length - 1].t - this.samples[0].t) / 1000; // Converts millisecond span to seconds
  } // Ends getDurationSeconds

  process() { // Runs full preprocessing and BPM estimation over current sliding window
    const durationSec = this.getDurationSeconds(); // Measures available signal duration in seconds
    if (this.samples.length < 20 || durationSec < 2) { // Checks for minimal data needed to draw a chart
      return { // Returns early warmup state when buffer is too short
        ready: false, // Marks BPM estimation as not ready yet
        durationSec, // Exposes collected duration for UI progress text
        minWindowSeconds: this.minWindowSeconds, // Exposes warmup target seconds
        timestampsSec: [], // Returns empty time axis
        rawSeries: [], // Returns empty raw signal array
        filteredSeries: [], // Returns empty filtered signal array
        bpm: null, // Returns null primary BPM during early warmup
        bpmFft: null, // Returns null FFT BPM during early warmup
        bpmPeaks: null, // Returns null Peak Detection BPM during early warmup
        peakIndices: [], // Returns empty detected peak indices
        quality: { status: 'warmup', message: `Mengumpulkan data (${durationSec.toFixed(0)}/${this.minWindowSeconds} dtk)...` }, // Reports warmup status message
        fftSpectrum: [] // Returns empty spectrum array
      }; // Ends early return object
    } // Ends minimal length check

    const latestT = this.samples[this.samples.length - 1].t; // Reads most recent sample timestamp
    const windowStart = Math.max(this.samples[0].t, latestT - this.windowSeconds * 1000); // Clamps analysis start to sliding window
    const windowed = this.samples.filter((s) => s.t >= windowStart); // Extracts samples inside active sliding window
    const resampled = resampleLinear(windowed, this.targetFs); // Resamples irregular FPS stream onto uniform 10 Hz grid
    const rawValues = resampled.values; // Extracts uniform raw y(t) array
    const centeredRaw = subtractMean(rawValues); // Removes DC offset from raw series for display comparison
    const detrended = detrendLinear(rawValues); // Removes linear body posture drift before filtering
    const bandpassed = zeroPhaseBandpass(detrended, this.targetFs, this.lowCutoffHz, this.highCutoffHz); // Applies zero-phase 0.1-0.7 Hz band-pass filter
    const filtered = smoothMovingAverage3(bandpassed); // Applies gentle 3-tap smoothing to suppress residual micro-jitter
    const quality = assessSignalQuality(detrended, filtered, durationSec, this.minWindowSeconds); // Evaluates motion artifacts and readiness
    const timestampsSec = resampled.timesMs.map((t) => (t - resampled.timesMs[0]) / 1000); // Converts grid times to relative seconds starting at 0

    if (durationSec < this.minWindowSeconds) { // Checks if warmup period has not finished yet
      return { // Returns chartable signals while withholding BPM estimate
        ready: false, // Marks BPM as still warming up
        durationSec, // Passes current elapsed seconds
        minWindowSeconds: this.minWindowSeconds, // Passes target warmup seconds
        timestampsSec, // Passes uniform relative time axis for live plotting
        rawSeries: centeredRaw, // Passes zero-centered raw signal for optional comparison
        filteredSeries: filtered, // Passes preprocessed signal for live plotting
        bpm: null, // Withholds BPM until enough respiratory cycles accumulate
        bpmFft: null, // Withholds FFT BPM during warmup
        bpmPeaks: null, // Withholds Peak BPM during warmup
        peakIndices: [], // Returns no peaks during warmup
        quality: { status: 'warmup', message: `Mengumpulkan data (${Math.floor(durationSec)}/${this.minWindowSeconds} dtk)...` }, // Reports warmup progress
        fftSpectrum: [] // Returns empty spectrum during warmup
      }; // Ends warmup return object
    } // Ends warmup check

    const fftResult = estimateBpmFft(filtered, this.targetFs, this.lowCutoffHz, this.highCutoffHz); // Estimates dominant respiratory frequency via FFT
    const peakResult = estimateBpmPeaks(filtered, this.targetFs); // Estimates respiratory rate via adaptive time-domain peak detection
    const primaryRawBpm = selectPrimaryBpm(fftResult, peakResult); // Selects most reliable BPM between FFT and Peak Detection
    const smoothedBpm = smoothBpmEstimate(this.lastBpm, primaryRawBpm, quality.status); // Smooths BPM transitions across consecutive updates
    if (smoothedBpm !== null) { // Updates persisted BPM when a valid estimate is produced
      this.lastBpm = smoothedBpm; // Saves latest stabilized BPM
    } // Ends persisted BPM update

    return { // Returns complete processed signal metrics for UI and export
      ready: true, // Marks BPM estimation as active
      durationSec, // Exposes active window duration
      minWindowSeconds: this.minWindowSeconds, // Exposes warmup threshold
      timestampsSec, // Exposes uniform time axis in seconds
      rawSeries: centeredRaw, // Exposes zero-centered raw signal before preprocessing
      filteredSeries: filtered, // Exposes cleaned signal after preprocessing
      bpm: smoothedBpm, // Exposes stabilized primary BPM
      bpmFft: fftResult.bpm, // Exposes FFT spectrum peak BPM for comparison
      bpmPeaks: peakResult.bpm, // Exposes time-domain peak detection BPM for comparison
      peakIndices: peakResult.peakIndices, // Exposes indices of detected inhalation peaks
      quality, // Exposes signal quality classification and message
      fftSpectrum: fftResult.spectrum // Exposes frequency bins and magnitudes for diagnostics
    }; // Ends full return object
  } // Ends process
} // Ends SignalProcessor class

export function resampleLinear(samples, targetFs) { // Interpolates irregular timestamped samples onto uniform time grid
  if (samples.length < 2) { // Guards against insufficient samples for interpolation
    return { timesMs: [], values: [] }; // Returns empty uniform arrays
  } // Ends sample guard
  const stepMs = 1000 / targetFs; // Computes uniform sampling interval in milliseconds
  const startMs = samples[0].t; // Sets grid start to first sample timestamp
  const endMs = samples[samples.length - 1].t; // Sets grid end to last sample timestamp
  const timesMs = []; // Initializes uniform timestamp array
  const values = []; // Initializes interpolated value array
  let srcIdx = 0; // Tracks current bracket index in source sample array

  for (let t = startMs; t <= endMs + 1e-6; t += stepMs) { // Steps across uniform grid from start to end
    while (srcIdx < samples.length - 2 && samples[srcIdx + 1].t < t) { // Advances source bracket until it straddles target time t
      srcIdx += 1; // Increments source index
    } // Ends bracket advance loop
    const s0 = samples[srcIdx]; // Reads left bracketing sample
    const s1 = samples[Math.min(srcIdx + 1, samples.length - 1)]; // Reads right bracketing sample
    const span = s1.t - s0.t; // Computes millisecond gap between bracketing samples
    const alpha = span > 0 ? Math.max(0, Math.min(1, (t - s0.t) / span)) : 0; // Computes clamped linear interpolation factor
    const interpY = s0.rawY + alpha * (s1.rawY - s0.rawY); // Linearly interpolates y value at timestamp t
    timesMs.push(t); // Appends uniform timestamp
    values.push(interpY); // Appends interpolated signal value
  } // Ends uniform grid loop

  return { timesMs, values }; // Returns uniformly sampled series
} // Ends resampleLinear

export function subtractMean(values) { // Removes constant DC offset from a numeric array
  if (values.length === 0) { // Handles empty input array safely
    return []; // Returns empty array
  } // Ends empty guard
  let sum = 0; // Accumulates sum of values
  for (let i = 0; i < values.length; i += 1) { // Loops through all elements
    sum += values[i]; // Adds current element to sum
  } // Ends summation loop
  const mean = sum / values.length; // Computes arithmetic mean
  return values.map((v) => v - mean); // Subtracts mean from every element
} // Ends subtractMean

export function detrendLinear(values) { // Removes linear drift (offset + slope) using ordinary least squares
  const n = values.length; // Reads signal length
  if (n < 2) { // Guards against too few points for regression
    return values.slice(); // Returns shallow copy when regression is undefined
  } // Ends length guard
  const meanX = (n - 1) / 2; // Computes mean of zero-based sample indices
  let meanY = 0; // Initializes mean of signal values
  for (let i = 0; i < n; i += 1) { // Sums all y values
    meanY += values[i]; // Accumulates y
  } // Ends y summation
  meanY /= n; // Computes arithmetic mean of y

  let num = 0; // Accumulates covariance numerator sum((x - meanX)(y - meanY))
  let den = 0; // Accumulates variance denominator sum((x - meanX)^2)
  for (let i = 0; i < n; i += 1) { // Loops over all samples to compute OLS slope
    const dx = i - meanX; // Computes centered index
    const dy = values[i] - meanY; // Computes centered y value
    num += dx * dy; // Accumulates cross-product
    den += dx * dx; // Accumulates squared index deviation
  } // Ends OLS summation loop

  const slope = den > 0 ? num / den : 0; // Computes best-fit linear slope
  const intercept = meanY - slope * meanX; // Computes best-fit y-intercept
  const out = new Array(n); // Allocates output array
  for (let i = 0; i < n; i += 1) { // Subtracts fitted linear trend at each index
    out[i] = values[i] - (slope * i + intercept); // Stores detrended value
  } // Ends subtraction loop
  return out; // Returns detrended signal
} // Ends detrendLinear

export function createButterworthBiquad(type, fc, fs) { // Computes 2nd-order Butterworth biquad coefficients via bilinear transform
  const k = Math.tan((Math.PI * fc) / fs); // Pre-warps analog cutoff frequency to digital domain
  const k2 = k * k; // Squares warped frequency parameter
  const norm = 1 / (1 + Math.SQRT2 * k + k2); // Computes common denominator normalization factor
  const a1 = 2 * (k2 - 1) * norm; // Computes feedback coefficient a1
  const a2 = (1 - Math.SQRT2 * k + k2) * norm; // Computes feedback coefficient a2

  if (type === 'lowpass') { // Configures numerator coefficients for low-pass response
    const b0 = k2 * norm; // Computes low-pass feedforward b0
    return { b0, b1: 2 * b0, b2: b0, a1, a2 }; // Returns low-pass biquad coefficients
  } // Ends lowpass branch

  const b0 = norm; // Computes high-pass feedforward b0
  return { b0, b1: -2 * norm, b2: norm, a1, a2 }; // Returns high-pass biquad coefficients
} // Ends createButterworthBiquad

function applyBiquadForward(signal, coeffs) { // Filters a 1D array forward using Direct Form II Transposed biquad
  const out = new Array(signal.length); // Allocates filtered output array
  let z1 = 0; // Initializes first delay state
  let z2 = 0; // Initializes second delay state
  const { b0, b1, b2, a1, a2 } = coeffs; // Destructures filter coefficients

  for (let i = 0; i < signal.length; i += 1) { // Processes each sample sequentially
    const x = signal[i]; // Reads current input sample
    const y = b0 * x + z1; // Computes current output sample
    z1 = b1 * x - a1 * y + z2; // Updates first delay state
    z2 = b2 * x - a2 * y; // Updates second delay state
    out[i] = y; // Stores filtered output sample
  } // Ends sequential filtering loop
  return out; // Returns forward-filtered signal
} // Ends applyBiquadForward

function applyZeroPhaseBiquad(signal, coeffs) { // Applies forward-backward filtering with reflected padding for zero phase shift
  const n = signal.length; // Reads input array length
  if (n < 6) { // Guards against arrays too short for reflection padding
    return signal.slice(); // Returns copy when too short to pad
  } // Ends short-array guard
  const padLen = Math.min(30, n - 1); // Selects reflection padding length up to 30 samples
  const padded = []; // Initializes reflected-padded buffer

  for (let i = padLen; i >= 1; i -= 1) { // Reflects left boundary around first sample
    padded.push(2 * signal[0] - signal[i]); // Appends odd-reflected left sample to suppress edge transient
  } // Ends left reflection loop
  for (let i = 0; i < n; i += 1) { // Copies original signal body
    padded.push(signal[i]); // Appends original sample
  } // Ends body copy loop
  for (let i = 1; i <= padLen; i += 1) { // Reflects right boundary around last sample
    padded.push(2 * signal[n - 1] - signal[n - 1 - i]); // Appends odd-reflected right sample
  } // Ends right reflection loop

  const forward = applyBiquadForward(padded, coeffs); // Runs forward biquad pass
  const reversed = forward.slice().reverse(); // Reverses forward output for backward pass
  const backward = applyBiquadForward(reversed, coeffs).reverse(); // Runs backward biquad pass and restores time order
  return backward.slice(padLen, padLen + n); // Trims reflection padding to match original length
} // Ends applyZeroPhaseBiquad

export function zeroPhaseBandpass(signal, fs, lowHz, highHz) { // Cascades zero-phase high-pass and low-pass Butterworth filters
  const hpCoeffs = createButterworthBiquad('highpass', lowHz, fs); // Builds high-pass filter at low cutoff (e.g. 0.1 Hz)
  const lpCoeffs = createButterworthBiquad('lowpass', highHz, fs); // Builds low-pass filter at high cutoff (e.g. 0.7 Hz)
  const highPassed = applyZeroPhaseBiquad(signal, hpCoeffs); // Removes baseline drift below lowHz
  return applyZeroPhaseBiquad(highPassed, lpCoeffs); // Removes high-frequency noise above highHz
} // Ends zeroPhaseBandpass

export function smoothMovingAverage3(signal) { // Applies weighted 3-tap [0.25, 0.5, 0.25] smoothing kernel
  const n = signal.length; // Reads signal length
  if (n < 3) { // Guards against very short arrays
    return signal.slice(); // Returns copy unchanged
  } // Ends short-array guard
  const out = new Array(n); // Allocates smoothed output array
  out[0] = signal[0]; // Preserves start boundary sample
  out[n - 1] = signal[n - 1]; // Preserves end boundary sample
  for (let i = 1; i < n - 1; i += 1) { // Smooths interior samples with binomial kernel
    out[i] = 0.25 * signal[i - 1] + 0.5 * signal[i] + 0.25 * signal[i + 1]; // Computes weighted local average
  } // Ends smoothing loop
  return out; // Returns smoothed signal
} // Ends smoothMovingAverage3

function computeStd(values) { // Computes population standard deviation of a numeric array
  if (values.length === 0) { // Handles empty array
    return 0; // Returns zero standard deviation
  } // Ends empty check
  let mean = 0; // Accumulates sum for mean
  for (let i = 0; i < values.length; i += 1) { // Loops through values
    mean += values[i]; // Sums values
  } // Ends mean loop
  mean /= values.length; // Divides by element count
  let sq = 0; // Accumulates squared deviations
  for (let i = 0; i < values.length; i += 1) { // Loops through values
    const d = values[i] - mean; // Computes deviation from mean
    sq += d * d; // Accumulates squared deviation
  } // Ends variance loop
  return Math.sqrt(sq / values.length); // Returns square root of variance
} // Ends computeStd

export function radix2FftReal(input, fftSize) { // Computes Radix-2 Cooley-Tukey FFT magnitude spectrum for zero-padded real signal
  const real = new Float64Array(fftSize); // Allocates real part array initialized to zero
  const imag = new Float64Array(fftSize); // Allocates imaginary part array initialized to zero
  const copyLen = Math.min(input.length, fftSize); // Limits copy to FFT buffer length
  for (let i = 0; i < copyLen; i += 1) { // Copies windowed samples into real buffer
    real[i] = input[i]; // Assigns input sample
  } // Ends copy loop

  let j = 0; // Initializes bit-reversal permutation index
  for (let i = 0; i < fftSize; i += 1) { // Performs in-place bit-reversal reordering
    if (i < j) { // Swaps pair only once
      const tr = real[i]; // Stores temporary real value
      const ti = imag[i]; // Stores temporary imaginary value
      real[i] = real[j]; // Moves swapped real element
      imag[i] = imag[j]; // Moves swapped imaginary element
      real[j] = tr; // Completes real swap
      imag[j] = ti; // Completes imaginary swap
    } // Ends swap condition
    let m = fftSize >> 1; // Starts bit-reversal carry mask at half size
    while (m >= 1 && j >= m) { // Propagates carry down bit positions
      j -= m; // Clears current bit
      m >>= 1; // Shifts mask right
    } // Ends carry loop
    j += m; // Sets target bit
  } // Ends bit-reversal loop

  for (let size = 2; size <= fftSize; size <<= 1) { // Iterates across Cooley-Tukey butterfly stages
    const half = size >> 1; // Computes half-butterfly span
    const angleStep = (-2 * Math.PI) / size; // Computes twiddle angle increment
    for (let start = 0; start < fftSize; start += size) { // Iterates over each sub-DFT block
      for (let k = 0; k < half; k += 1) { // Computes butterfly pairs inside block
        const angle = k * angleStep; // Computes twiddle angle for bin k
        const wr = Math.cos(angle); // Computes twiddle real cosine
        const wi = Math.sin(angle); // Computes twiddle imaginary sine
        const evenIdx = start + k; // Computes index of even butterfly leg
        const oddIdx = evenIdx + half; // Computes index of odd butterfly leg
        const tr = wr * real[oddIdx] - wi * imag[oddIdx]; // Computes complex product real part
        const ti = wr * imag[oddIdx] + wi * real[oddIdx]; // Computes complex product imaginary part
        real[oddIdx] = real[evenIdx] - tr; // Updates odd leg real part
        imag[oddIdx] = imag[evenIdx] - ti; // Updates odd leg imaginary part
        real[evenIdx] += tr; // Updates even leg real part
        imag[evenIdx] += ti; // Updates even leg imaginary part
      } // Ends butterfly pair loop
    } // Ends block loop
  } // Ends stage loop

  const mags = new Float64Array(fftSize >> 1); // Allocates single-sided magnitude array
  for (let i = 0; i < mags.length; i += 1) { // Computes magnitude for positive frequency bins
    mags[i] = Math.hypot(real[i], imag[i]); // Computes Euclidean norm sqrt(re^2 + im^2)
  } // Ends magnitude loop
  return mags; // Returns single-sided FFT magnitudes
} // Ends radix2FftReal

export function estimateBpmFft(signal, fs, lowHz = 0.1, highHz = 0.7) { // Estimates breathing rate from dominant spectral peak
  const n = signal.length; // Reads signal sample count
  if (n < 30) { // Guards against insufficient samples for spectral resolution
    return { bpm: null, confidence: 0, spectrum: [] }; // Returns empty estimate
  } // Ends length guard
  const windowed = new Array(n); // Allocates Hann-windowed signal buffer
  for (let i = 0; i < n; i += 1) { // Applies Hann window to reduce spectral leakage
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1))); // Computes Hann coefficient at index i
    windowed[i] = signal[i] * w; // Multiplies signal by Hann weight
  } // Ends windowing loop

  const fftSize = 2048; // Uses 2048-point zero-padded FFT for ~0.29 BPM bin resolution
  const mags = radix2FftReal(windowed, fftSize); // Computes positive-frequency magnitudes
  const df = fs / fftSize; // Computes frequency spacing per FFT bin in Hz
  const minBin = Math.max(1, Math.ceil(lowHz / df)); // Finds lowest bin inside breathing band
  const maxBin = Math.min(mags.length - 2, Math.floor(highHz / df)); // Finds highest bin inside breathing band

  let bestBin = minBin; // Initializes dominant bin index
  let bestMag = -1; // Initializes maximum magnitude tracker
  let sumMag = 0; // Accumulates band magnitude for spectral SNR confidence
  let countBins = 0; // Counts inspected bins in band
  const spectrum = []; // Stores spectrum points for optional diagnostics

  for (let b = minBin; b <= maxBin; b += 1) { // Scans breathing frequency band
    const mag = mags[b]; // Reads magnitude at bin b
    sumMag += mag; // Accumulates band energy
    countBins += 1; // Increments bin counter
    spectrum.push({ freqHz: b * df, bpm: b * df * 60, mag }); // Records bin frequency and magnitude
    if (mag > bestMag) { // Updates peak bin if current bin is stronger
      bestMag = mag; // Stores new peak magnitude
      bestBin = b; // Stores new peak bin index
    } // Ends peak check
  } // Ends frequency scan

  if (bestMag <= 0) { // Checks for flat zero signal
    return { bpm: null, confidence: 0, spectrum }; // Returns null BPM for zero-energy signal
  } // Ends flat signal guard

  const left = mags[bestBin - 1]; // Reads left neighbor magnitude for parabolic interpolation
  const center = mags[bestBin]; // Reads center peak magnitude
  const right = mags[bestBin + 1]; // Reads right neighbor magnitude
  const denom = left - 2 * center + right; // Computes quadratic curvature denominator
  const delta = denom < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (left - right)) / denom)) : 0; // Computes sub-bin offset
  const peakFreqHz = (bestBin + delta) * df; // Computes interpolated dominant frequency in Hz
  const avgMag = countBins > 0 ? sumMag / countBins : 1; // Computes mean band magnitude
  const confidence = avgMag > 0 ? bestMag / avgMag : 0; // Computes peak-to-average spectral ratio
  return { bpm: peakFreqHz * 60, confidence, spectrum }; // Converts Hz to breaths per minute
} // Ends estimateBpmFft

export function estimateBpmPeaks(signal, fs) { // Estimates breathing rate from inter-peak intervals in time domain
  const n = signal.length; // Reads sample count
  if (n < 30) { // Guards against insufficient samples
    return { bpm: null, peakIndices: [] }; // Returns empty peak result
  } // Ends length guard
  const std = computeStd(signal); // Computes signal standard deviation for adaptive amplitude threshold
  if (std < 1e-6) { // Checks if signal is essentially flat
    return { bpm: null, peakIndices: [] }; // Returns no peaks on flat signal
  } // Ends flat guard

  const minHeight = 0.1 * std; // Sets minimum peak height relative to signal amplitude
  const minDistance = Math.round(1.35 * fs); // Sets minimum ~1.35s gap (~44 BPM max) between peaks
  const candidates = []; // Collects raw local maxima meeting amplitude threshold

  for (let i = 1; i < n - 1; i += 1) { // Scans interior samples for local maxima
    if (signal[i] > signal[i - 1] && signal[i] >= signal[i + 1] && signal[i] >= minHeight) { // Tests local peak condition
      candidates.push(i); // Records candidate peak index
    } // Ends local peak test
  } // Ends candidate scan

  const sortedByHeight = candidates.slice().sort((a, b) => signal[b] - signal[a]); // Sorts candidates tallest-first for greedy suppression
  const selected = []; // Stores non-overlapping peaks honoring minDistance
  for (let i = 0; i < sortedByHeight.length; i += 1) { // Iterates candidates from highest to lowest
    const idx = sortedByHeight[i]; // Reads candidate index
    const tooClose = selected.some((kept) => Math.abs(kept - idx) < minDistance); // Checks proximity to already-kept taller peaks
    if (!tooClose) { // Keeps peak if separated by minimum breath duration
      selected.push(idx); // Adds peak index to selected list
    } // Ends proximity check
  } // Ends greedy suppression loop

  selected.sort((a, b) => a - b); // Restores chronological order of selected peaks
  if (selected.length < 2) { // Requires at least two peaks to measure an interval
    return { bpm: null, peakIndices: selected }; // Returns null BPM when fewer than two peaks found
  } // Ends minimum peak count check

  const intervalsSec = []; // Stores inter-breath intervals in seconds
  for (let i = 1; i < selected.length; i += 1) { // Computes interval between consecutive peaks
    const dtSec = (selected[i] - selected[i - 1]) / fs; // Converts sample gap to seconds
    if (dtSec >= 1.35 && dtSec <= 10.5) { // Filters intervals to physiologically valid 5.7-44.4 BPM range
      intervalsSec.push(dtSec); // Appends valid breath period
    } // Ends physiological interval filter
  } // Ends interval loop

  if (intervalsSec.length === 0) { // Checks if any valid intervals remained
    return { bpm: null, peakIndices: selected }; // Returns null BPM if all intervals were outliers
  } // Ends interval existence check

  const sortedIntervals = intervalsSec.slice().sort((a, b) => a - b); // Sorts periods to compute median
  const mid = Math.floor(sortedIntervals.length / 2); // Finds middle index
  const medianPeriodSec = sortedIntervals.length % 2 === 1 // Checks odd vs even interval count
    ? sortedIntervals[mid] // Uses center element when count is odd
    : 0.5 * (sortedIntervals[mid - 1] + sortedIntervals[mid]); // Averages two center elements when count is even

  return { bpm: 60 / medianPeriodSec, peakIndices: selected }; // Converts median breath period to BPM
} // Ends estimateBpmPeaks

function selectPrimaryBpm(fftResult, peakResult) { // Combines FFT and Peak Detection estimates into primary BPM
  if (fftResult.bpm !== null && peakResult.bpm !== null) { // Checks if both estimators produced values
    const diff = Math.abs(fftResult.bpm - peakResult.bpm); // Measures agreement between spectral and time-domain methods
    if (diff <= 4) { // Blends both estimates when they agree within 4 BPM
      return 0.65 * fftResult.bpm + 0.35 * peakResult.bpm; // Weights FFT slightly higher for sub-bin stability
    } // Ends agreement branch
    return fftResult.confidence >= 1.85 ? fftResult.bpm : peakResult.bpm; // Prefers FFT when spectral peak stands >=1.85x above band average, else Peak Detection
  } // Ends dual-available branch
  return fftResult.bpm !== null ? fftResult.bpm : peakResult.bpm; // Falls back to whichever estimator succeeded
} // Ends selectPrimaryBpm

function smoothBpmEstimate(prevBpm, nextBpm, qualityStatus) { // Applies exponential smoothing to prevent jittery BPM jumps
  if (nextBpm === null || !Number.isFinite(nextBpm)) { // Checks if new BPM is missing
    return prevBpm; // Holds previous valid estimate temporarily
  } // Ends null guard
  if (prevBpm === null) { // Handles first BPM output right after warmup
    return nextBpm; // Returns initial estimate directly
  } // Ends first-estimate check
  const alpha = qualityStatus === 'noisy' ? 0.2 : 0.35; // Uses heavier damping when motion artifacts are present
  return prevBpm + alpha * (nextBpm - prevBpm); // Computes exponential moving average update
} // Ends smoothBpmEstimate

function assessSignalQuality(detrendedRaw, filtered, durationSec, minWindowSeconds) { // Classifies signal quality and extreme motion artifacts
  if (durationSec < minWindowSeconds) { // Checks warmup phase first
    return { status: 'warmup', message: `Mengumpulkan data (${Math.floor(durationSec)}/${minWindowSeconds} dtk)...` }; // Reports warmup message
  } // Ends warmup branch
  const rawStd = computeStd(detrendedRaw); // Measures raw detrended motion amplitude (normalized by shoulder width)
  const filtStd = computeStd(filtered); // Measures respiratory-band signal amplitude
  let maxStep = 0; // Tracks largest frame-to-frame jump in 0.1s
  for (let i = 1; i < detrendedRaw.length; i += 1) { // Scans consecutive sample differences
    const step = Math.abs(detrendedRaw[i] - detrendedRaw[i - 1]); // Computes single-step displacement
    if (step > maxStep) { // Updates maximum jump tracker
      maxStep = step; // Stores new maximum jump
    } // Ends max jump check
  } // Ends jump scan

  if (maxStep > 0.08 || rawStd > 0.14) { // Detects sudden head/body sway exceeding normal shoulder breathing motion
    return { status: 'noisy', message: 'Gerakan badan terlalu besar, duduk tenang agar akurat' }; // Warns user about motion artifact
  } // Ends extreme motion check
  if (filtStd < 0.0005) { // Detects near-zero breathing motion (camera blocked or person absent)
    return { status: 'weak', message: 'Sinyal lemah, pastikan kedua bahu terlihat jelas' }; // Prompts user to check framing
  } // Ends weak signal check
  return { status: 'good', message: 'Sinyal baik, pelacakan stabil' }; // Confirms clean respiratory signal
} // Ends assessSignalQuality
