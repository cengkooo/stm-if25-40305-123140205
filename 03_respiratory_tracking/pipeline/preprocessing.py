"""Preprocessing sinyal respirasi dari seri waktu posisi vertikal bahu."""

from dataclasses import dataclass
import numpy as np
from scipy import signal


@dataclass
class PreprocessResult:
    """Menyimpan sinyal di setiap tahap preprocessing untuk perbandingan."""

    t_uniform: np.ndarray
    raw_uniform: np.ndarray
    detrended: np.ndarray
    filtered: np.ndarray
    fs: float


class SignalPreprocessor:
    """Pipeline preprocessing sinyal gerak bahu:
    1. Resampling ke grid waktu seragam (mengatasi FPS webcam yang tidak konstan).
    2. Linear detrending (membuang drift posisi badan / akumulasi optical flow).
    3. Moving average smoothing (meredam jitter frame-to-frame).
    4. Band-pass filter 0,1 - 0,7 Hz (mengisolasi frekuensi napas 6 - 42 napas/menit).
    """

    def __init__(
        self,
        target_fs: float = 15.0,
        lowcut_hz: float = 0.1,
        highcut_hz: float = 0.7,
        smooth_sec: float = 0.3,
        filter_order: int = 3,
    ) -> None:
        self.target_fs = target_fs
        self.lowcut_hz = lowcut_hz
        self.highcut_hz = highcut_hz
        self.smooth_sec = smooth_sec
        self.filter_order = filter_order
        self._sos = signal.butter(
            self.filter_order,
            [self.lowcut_hz, self.highcut_hz],
            btype="bandpass",
            fs=self.target_fs,
            output="sos",
        )

    def process(
        self, timestamps: np.ndarray, values: np.ndarray
    ) -> PreprocessResult | None:
        """Memproses buffer (timestamps, values) menjadi sinyal bersih."""
        if len(timestamps) < 10:
            return None

        t = np.asarray(timestamps, dtype=np.float64)
        y = np.asarray(values, dtype=np.float64)

        # Pastikan timestamp terurut naik dan unik
        order = np.argsort(t)
        t = t[order]
        y = y[order]
        unique_mask = np.concatenate(([True], np.diff(t) > 1e-4))
        t = t[unique_mask]
        y = y[unique_mask]

        duration = t[-1] - t[0]
        if duration < 2.0 or len(t) < 10:
            return None

        # 1. Resampling ke frekuensi sampling seragam
        n_samples = max(int(duration * self.target_fs), 10)
        t_uniform = np.linspace(t[0], t[-1], n_samples)
        raw_uniform = np.interp(t_uniform, t, y)

        # 2. Detrending linear untuk membuang pergeseran postur lambat
        detrended = signal.detrend(raw_uniform, type="linear")

        # 3. Moving average untuk meredam jitter kecil
        win_len = max(1, int(round(self.smooth_sec * self.target_fs)))
        if win_len > 1 and len(detrended) > win_len:
            kernel = np.ones(win_len, dtype=np.float64) / win_len
            smoothed = np.convolve(detrended, kernel, mode="same")
        else:
            smoothed = detrended.copy()

        # 4. Band-pass filter 0,1 - 0,7 Hz (butuh panjang minimal untuk sosfiltfilt)
        padlen = 3 * (2 * len(self._sos) + 1)
        if len(smoothed) > padlen:
            filtered = signal.sosfiltfilt(self._sos, smoothed)
        else:
            filtered = smoothed

        return PreprocessResult(
            t_uniform=t_uniform - t_uniform[0],
            raw_uniform=raw_uniform,
            detrended=detrended,
            filtered=filtered,
            fs=self.target_fs,
        )
