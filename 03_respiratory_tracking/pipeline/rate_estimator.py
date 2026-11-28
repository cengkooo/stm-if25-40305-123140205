"""Estimasi laju napas (napas per menit) dari sinyal yang sudah dibersihkan."""

from dataclasses import dataclass
import numpy as np
from scipy import signal


@dataclass
class RateEstimate:
    """Hasil estimasi laju napas beserta status kesiapan data."""

    ready: bool
    bpm: float | None
    peak_bpm: float | None
    peak_count: int
    duration_sec: float
    status_text: str


class RateEstimator:
    """Menghitung laju napas pada jendela geser menggunakan puncak spektrum FFT
    dan verifikasi jumlah puncak gelombang (peak detection).
    """

    def __init__(
        self,
        min_window_sec: float = 12.0,
        window_sec: float = 30.0,
        lowcut_hz: float = 0.1,
        highcut_hz: float = 0.7,
    ) -> None:
        self.min_window_sec = min_window_sec
        self.window_sec = window_sec
        self.lowcut_hz = lowcut_hz
        self.highcut_hz = highcut_hz

    def estimate(
        self, t_uniform: np.ndarray, filtered: np.ndarray, fs: float
    ) -> RateEstimate:
        """Menghitung laju napas (napas/menit) dari sinyal terfilter."""
        if len(t_uniform) < 2:
            return RateEstimate(
                ready=False,
                bpm=None,
                peak_bpm=None,
                peak_count=0,
                duration_sec=0.0,
                status_text="Mengumpulkan data...",
            )

        duration = float(t_uniform[-1] - t_uniform[0])
        if duration < self.min_window_sec:
            return RateEstimate(
                ready=False,
                bpm=None,
                peak_bpm=None,
                peak_count=0,
                duration_sec=duration,
                status_text=f"Mengumpulkan data ({duration:.0f}/{self.min_window_sec:.0f} dtk)...",
            )

        # Ambil jendela geser N detik terakhir
        max_samples = int(self.window_sec * fs)
        sig = filtered[-max_samples:] if len(filtered) > max_samples else filtered
        win_duration = len(sig) / fs

        std_sig = float(np.std(sig))
        if std_sig < 1e-6:
            return RateEstimate(
                ready=False,
                bpm=None,
                peak_bpm=None,
                peak_count=0,
                duration_sec=duration,
                status_text="Sinyal terlalu datar, pastikan bahu terlihat.",
            )

        # 1. Estimasi utama: Puncak spektrum FFT (zero-padding untuk resolusi halus)
        windowed = sig * np.hanning(len(sig))
        n_fft = max(2048, 1 << int(np.ceil(np.log2(len(windowed) * 4))))
        freqs = np.fft.rfftfreq(n_fft, d=1.0 / fs)
        mags = np.abs(np.fft.rfft(windowed, n=n_fft))

        band_mask = (freqs >= self.lowcut_hz) & (freqs <= self.highcut_hz)
        band_freqs = freqs[band_mask]
        band_mags = mags[band_mask]

        if len(band_mags) == 0:
            return RateEstimate(
                ready=False,
                bpm=None,
                peak_bpm=None,
                peak_count=0,
                duration_sec=duration,
                status_text="Gagal menghitung spektrum.",
            )

        peak_idx = int(np.argmax(band_mags))
        fft_bpm = float(band_freqs[peak_idx] * 60.0)

        # 2. Estimasi pembanding: Peak detection di domain waktu
        min_dist = max(1, int(fs / self.highcut_hz))
        peaks, _ = signal.find_peaks(
            sig, distance=min_dist, prominence=0.25 * std_sig
        )
        peak_bpm: float | None = None
        if len(peaks) >= 2:
            intervals_sec = np.diff(peaks) / fs
            mean_period = float(np.median(intervals_sec))
            if mean_period > 0:
                peak_bpm = 60.0 / mean_period

        return RateEstimate(
            ready=True,
            bpm=fft_bpm,
            peak_bpm=peak_bpm,
            peak_count=len(peaks),
            duration_sec=win_duration,
            status_text="Aktif",
        )
