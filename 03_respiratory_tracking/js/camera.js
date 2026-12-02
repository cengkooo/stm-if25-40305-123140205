// Webcam management module using client-side WebRTC MediaDevices API // Describes module purpose

export class CameraManager { // Exports camera lifecycle controller class
  constructor(videoElement) { // Stores target HTMLVideoElement reference
    this.video = videoElement; // Assigns DOM video element for live stream playback
    this.stream = null; // Tracks active MediaStream instance
  } // Ends constructor

  isActive() { // Reports whether webcam stream is currently running
    return Boolean(this.stream && this.video.srcObject && !this.video.paused); // Checks stream presence and active video playback
  } // Ends isActive

  async start() { // Requests camera permission and starts live webcam playback
    if (!window.isSecureContext) { // Verifies HTTPS or localhost secure origin requirement
      throw new Error('Akses kamera membutuhkan HTTPS atau localhost. Jalankan melalui server lokal atau GitHub Pages.'); // Throws localized secure-context guidance error
    } // Ends secure context check
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { // Checks browser WebRTC MediaDevices API support
      throw new Error('Browser ini tidak mendukung API webcam (getUserMedia). Gunakan Chrome, Edge, atau Firefox terbaru.'); // Throws unsupported-browser error
    } // Ends API availability check

    this.stop(); // Releases any previously active stream before opening a new one
    try { // Wraps getUserMedia call to map hardware/permission failures clearly
      const constraints = { // Configures front-facing webcam resolution preferences
        video: { // Requests video track only (no microphone needed)
          facingMode: 'user', // Selects front user-facing camera on laptops/phones
          width: { ideal: 640 }, // Targets 640px width for fast client-side processing
          height: { ideal: 480 } // Targets 480px height matching 4:3 webcam aspect ratio
        }, // Ends video constraint object
        audio: false // Disables audio capture explicitly for privacy
      }; // Ends constraints object
      this.stream = await navigator.mediaDevices.getUserMedia(constraints); // Prompts user for camera permission and acquires stream
      this.video.srcObject = this.stream; // Binds live MediaStream directly to video element
      await waitForVideoReady(this.video); // Waits until video metadata and frame dimensions are available
      await this.video.play(); // Starts rendering live webcam frames
      return { // Returns active video dimensions for overlay canvas sizing
        width: this.video.videoWidth || 640, // Reads native stream width with 640 fallback
        height: this.video.videoHeight || 480 // Reads native stream height with 480 fallback
      }; // Ends return metadata object
    } catch (error) { // Catches permission denial or missing hardware errors
      this.stop(); // Ensures partial tracks are cleaned up on failure
      throw new Error(formatCameraError(error)); // Re-throws user-friendly Indonesian error message
    } // Ends error catch block
  } // Ends start

  stop() { // Stops all active webcam media tracks and detaches video source
    if (this.stream) { // Checks if an active MediaStream exists
      const tracks = this.stream.getTracks(); // Retrieves all video/audio tracks in stream
      for (let i = 0; i < tracks.length; i += 1) { // Iterates over active media tracks
        tracks[i].stop(); // Releases hardware webcam lock immediately
      } // Ends track stop loop
      this.stream = null; // Clears stream reference
    } // Ends active stream check
    if (this.video) { // Checks if video element reference exists
      this.video.srcObject = null; // Detaches stream from DOM video element
    } // Ends video detach check
  } // Ends stop
} // Ends CameraManager class

function waitForVideoReady(video) { // Resolves once videoWidth and videoHeight are populated
  return new Promise((resolve) => { // Creates promise awaiting loadedmetadata event
    if (video.readyState >= 1 && video.videoWidth > 0) { // Resolves immediately if metadata is already loaded
      resolve(); // Completes promise
      return; // Exits early
    } // Ends immediate readiness check
    const onLoaded = () => { // Defines one-time metadata event handler
      video.removeEventListener('loadedmetadata', onLoaded); // Cleans up event listener after firing
      resolve(); // Resolves promise once dimensions are known
    }; // Ends handler
    video.addEventListener('loadedmetadata', onLoaded); // Attaches metadata listener to video element
  }); // Ends Promise wrapper
} // Ends waitForVideoReady

function formatCameraError(error) { // Maps DOMException names to clear Indonesian troubleshooting messages
  const name = error && error.name ? error.name : ''; // Extracts standard MediaDevices error name safely
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') { // Handles denied camera permission
    return 'Izin kamera ditolak. Aktifkan izin kamera pada ikon gembok di address bar browser lalu coba lagi.'; // Returns permission recovery instructions
  } // Ends permission error branch
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') { // Handles missing webcam hardware
    return 'Kamera tidak ditemukan. Pastikan webcam terpasang dan tidak dinonaktifkan di sistem.'; // Returns missing hardware message
  } // Ends missing device branch
  if (name === 'NotReadableError' || name === 'TrackStartError') { // Handles camera locked by another application
    return 'Kamera sedang dipakai aplikasi lain (misalnya Zoom/Meet). Tutup aplikasi lain lalu ulangi.'; // Returns busy hardware message
  } // Ends busy hardware branch
  if (name === 'OverconstrainedError') { // Handles unsupported resolution constraint
    return 'Resolusi kamera yang diminta tidak didukung oleh perangkat ini.'; // Returns constraint mismatch message
  } // Ends overconstrained branch
  return `Gagal membuka webcam: ${error && error.message ? error.message : 'kesalahan tidak diketahui'}.`; // Returns fallback diagnostic message
} // Ends formatCameraError
