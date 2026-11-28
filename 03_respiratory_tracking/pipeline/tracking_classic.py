"""Metode A (Klasik): Pelacakan gerak bahu menggunakan Optical Flow Lucas-Kanade."""

import cv2
import numpy as np


class ClassicShoulderTracker:
    """Melacak gerak naik-turun bahu tanpa model pose/deep learning:
    1. Preprocessing frame: resize ringan, grayscale, dan CLAHE untuk ketahanan cahaya.
    2. Deteksi ROI bahu otomatis dari kotak wajah (Haar Cascade) dengan fallback proporsional.
    3. Deteksi fitur sudut (Shi-Tomasi) di kedua ROI bahu.
    4. Pelacakan antar-frame dengan Optical Flow Lucas-Kanade (calcOpticalFlowPyrLK).
    5. Ekstraksi sinyal vertikal y(t) memakai median perpindahan vertikal yang dinormalisasi.
    """

    def __init__(self, target_width: int = 480, min_points: int = 6) -> None:
        self.target_width = target_width
        self.min_points = min_points
        self._face_cascade = cv2.CascadeClassifier(
            cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
        )
        self._clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
        self.reset()

    def reset(self) -> None:
        """Mengatur ulang state tracker dan memaksa deteksi ROI baru."""
        self._prev_gray: np.ndarray | None = None
        self._pts: np.ndarray | None = None
        self._rois: list[tuple[int, int, int, int]] = []
        self._ref_width: float = 100.0
        self._cum_y: float = 0.0
        self._roi_source: str = "Belum terinisialisasi"

    def _preprocess_gray(self, frame_rgb: np.ndarray) -> tuple[np.ndarray, float]:
        h, w = frame_rgb.shape[:2]
        scale = self.target_width / float(w) if w > self.target_width else 1.0
        if scale < 1.0:
            resized = cv2.resize(
                frame_rgb,
                (self.target_width, int(round(h * scale))),
                interpolation=cv2.INTER_AREA,
            )
        else:
            resized = frame_rgb
        gray = cv2.cvtColor(resized, cv2.COLOR_RGB2GRAY)
        gray = self._clahe.apply(gray)
        return gray, scale

    def _detect_shoulder_rois(
        self, gray: np.ndarray
    ) -> tuple[list[tuple[int, int, int, int]], float, str]:
        h, w = gray.shape
        faces = self._face_cascade.detectMultiScale(
            gray, scaleFactor=1.15, minNeighbors=5, minSize=(40, 40)
        )
        if len(faces) > 0:
            # Pilih wajah terbesar
            fx, fy, fw, fh = max(faces, key=lambda b: b[2] * b[3])
            y1 = int(np.clip(fy + 1.05 * fh, 0, h - 24))
            y2 = int(np.clip(fy + 1.80 * fh, y1 + 20, h))
            left_roi = (
                int(np.clip(fx - 0.85 * fw, 0, w - 24)),
                y1,
                int(np.clip(fx - 0.05 * fw, 20, w)),
                y2,
            )
            right_roi = (
                int(np.clip(fx + 1.05 * fw, 0, w - 24)),
                y1,
                int(np.clip(fx + 1.85 * fw, 20, w)),
                y2,
            )
            rois = [
                r for r in (left_roi, right_roi) if (r[2] - r[0] >= 16 and r[3] - r[1] >= 16)
            ]
            if rois:
                return rois, max(float(fw) * 1.8, 40.0), "Otomatis (Haar Wajah)"

        # Fallback proporsional jika wajah tidak terdeteksi
        y1, y2 = int(0.58 * h), int(0.82 * h)
        rois = [
            (int(0.16 * w), y1, int(0.36 * w), y2),
            (int(0.64 * w), y1, int(0.84 * w), y2),
        ]
        return rois, max(0.45 * w, 40.0), "Fallback Proporsional"

    def _init_features(self, gray: np.ndarray) -> None:
        self._rois, self._ref_width, self._roi_source = self._detect_shoulder_rois(gray)
        pts_list: list[np.ndarray] = []
        for x1, y1, x2, y2 in self._rois:
            mask = np.zeros_like(gray)
            mask[y1:y2, x1:x2] = 255
            corners = cv2.goodFeaturesToTrack(
                gray,
                maxCorners=15,
                qualityLevel=0.05,
                minDistance=6,
                blockSize=7,
                mask=mask,
            )
            if corners is not None and len(corners) > 0:
                pts_list.append(corners)

        if pts_list:
            self._pts = np.vstack(pts_list).astype(np.float32)
        else:
            # Jika area polos tanpa sudut tajam, buat grid titik di dalam ROI
            grid_pts = []
            for x1, y1, x2, y2 in self._rois:
                xs = np.linspace(x1 + 6, max(x1 + 7, x2 - 6), 3)
                ys = np.linspace(y1 + 6, max(y1 + 7, y2 - 6), 3)
                for gx in xs:
                    for gy in ys:
                        grid_pts.append([[gx, gy]])
            self._pts = np.array(grid_pts, dtype=np.float32)

    def update(self, frame_rgb: np.ndarray) -> tuple[float | None, np.ndarray, dict]:
        """Memproses 1 frame RGB dan mengembalikan (nilai_sinyal, frame_anotasi, info)."""
        annotated = frame_rgb.copy()
        gray, scale = self._preprocess_gray(frame_rgb)

        if self._prev_gray is None or self._pts is None or len(self._pts) < self.min_points:
            self._init_features(gray)
            self._prev_gray = gray
        else:
            next_pts, status, _ = cv2.calcOpticalFlowPyrLK(
                self._prev_gray,
                gray,
                self._pts,
                None,
                winSize=(15, 15),
                maxLevel=2,
                criteria=(cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 15, 0.03),
            )
            if next_pts is not None and status is not None:
                valid = status.flatten() == 1
                good_old = self._pts[valid].reshape(-1, 2)
                good_new = next_pts[valid].reshape(-1, 2)
                if len(good_new) >= self.min_points:
                    dy = good_new[:, 1] - good_old[:, 1]
                    # Negatif agar bahu naik (y mengecil) menghasilkan kurva naik
                    median_dy = float(np.median(dy))
                    self._cum_y += -median_dy / self._ref_width
                    self._pts = good_new.reshape(-1, 1, 2)
                    self._prev_gray = gray
                else:
                    self._init_features(gray)
                    self._prev_gray = gray
            else:
                self._init_features(gray)
                self._prev_gray = gray

        inv_scale = 1.0 / scale
        for x1, y1, x2, y2 in self._rois:
            cv2.rectangle(
                annotated,
                (int(x1 * inv_scale), int(y1 * inv_scale)),
                (int(x2 * inv_scale), int(y2 * inv_scale)),
                (0, 220, 255),
                2,
            )
        if self._pts is not None:
            for pt in self._pts.reshape(-1, 2):
                cv2.circle(
                    annotated,
                    (int(pt[0] * inv_scale), int(pt[1] * inv_scale)),
                    4,
                    (50, 255, 120),
                    -1,
                )

        n_pts = 0 if self._pts is None else len(self._pts)
        info = {
            "method": "Klasik (Optical Flow LK)",
            "active_points": n_pts,
            "roi_source": self._roi_source,
        }
        return self._cum_y, annotated, info
