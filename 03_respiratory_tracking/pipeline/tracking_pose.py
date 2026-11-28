"""Metode B (Pose): Pelacakan landmark bahu (titik 11 & 12) dengan MediaPipe Pose."""

from pathlib import Path
import urllib.request
import cv2
import mediapipe as mp
import numpy as np


_MODEL_URL = (
    "https://storage.googleapis.com/mediapipe-models/"
    "pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task"
)
_MODEL_PATH = Path(__file__).resolve().parent.parent / "models" / "pose_landmarker_lite.task"


class PoseShoulderTracker:
    """Melacak koordinat vertikal (y) bahu kiri (landmark 11) dan bahu kanan (landmark 12)
    menggunakan MediaPipe Pose Landmarker, lalu menormalisasikannya terhadap lebar bahu.
    """

    def __init__(self, min_confidence: float = 0.5) -> None:
        self.min_confidence = min_confidence
        self._backend = "none"
        self._pose = None
        self._landmarker = None
        self._init_mediapipe()

    def _init_mediapipe(self) -> None:
        if hasattr(mp, "solutions") and hasattr(mp.solutions, "pose"):
            self._pose = mp.solutions.pose.Pose(
                static_image_mode=False,
                model_complexity=0,
                enable_segmentation=False,
                min_detection_confidence=self.min_confidence,
                min_tracking_confidence=self.min_confidence,
            )
            self._backend = "solutions"
            return

        # Fallback untuk MediaPipe >= 0.10.30 yang hanya menyediakan Tasks API
        from mediapipe.tasks import python as mp_python
        from mediapipe.tasks.python import vision as mp_vision

        if not _MODEL_PATH.exists():
            _MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
            urllib.request.urlretrieve(_MODEL_URL, _MODEL_PATH)

        options = mp_vision.PoseLandmarkerOptions(
            base_options=mp_python.BaseOptions(model_asset_path=str(_MODEL_PATH)),
            running_mode=mp_vision.RunningMode.IMAGE,
            num_poses=1,
            min_pose_detection_confidence=self.min_confidence,
            min_pose_presence_confidence=self.min_confidence,
            min_tracking_confidence=self.min_confidence,
        )
        self._landmarker = mp_vision.PoseLandmarker.create_from_options(options)
        self._backend = "tasks"

    def reset(self) -> None:
        """Menutup dan menginisialisasi ulang pose tracker jika diperlukan."""
        if self._backend == "solutions" and self._pose is not None:
            self._pose.close()
            self._init_mediapipe()

    def update(self, frame_rgb: np.ndarray) -> tuple[float | None, np.ndarray, dict]:
        """Memproses 1 frame RGB dan mengembalikan (nilai_sinyal, frame_anotasi, info)."""
        annotated = frame_rgb.copy()
        h, w = frame_rgb.shape[:2]
        landmarks = None

        if self._backend == "solutions" and self._pose is not None:
            res = self._pose.process(frame_rgb)
            if res.pose_landmarks:
                landmarks = res.pose_landmarks.landmark
        elif self._backend == "tasks" and self._landmarker is not None:
            mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=frame_rgb)
            res = self._landmarker.detect(mp_image)
            if res.pose_landmarks:
                landmarks = res.pose_landmarks[0]

        if landmarks is None or len(landmarks) <= 12:
            return None, annotated, {"method": "Pose (MediaPipe)", "detected": False}

        left_sh = landmarks[11]
        right_sh = landmarks[12]
        vis_l = getattr(left_sh, "visibility", 1.0)
        vis_r = getattr(right_sh, "visibility", 1.0)

        if vis_l < 0.35 or vis_r < 0.35:
            return None, annotated, {"method": "Pose (MediaPipe)", "detected": False}

        lx, ly = float(left_sh.x), float(left_sh.y)
        rx, ry = float(right_sh.x), float(right_sh.y)

        # Titik tengah vertikal bahu dinormalisasi terhadap lebar bahu
        mid_y = 0.5 * (ly + ry)
        shoulder_width = max(abs(lx - rx), 0.08)
        # Negatif agar bahu naik (y mengecil) menghasilkan kurva naik
        signal_y = -(mid_y - 0.5) / shoulder_width

        p_left = (int(lx * w), int(ly * h))
        p_right = (int(rx * w), int(ry * h))
        p_mid = (int(0.5 * (lx + rx) * w), int(mid_y * h))

        cv2.line(annotated, p_left, p_right, (230, 90, 255), 2)
        cv2.circle(annotated, p_left, 7, (255, 100, 220), -1)
        cv2.circle(annotated, p_right, 7, (255, 100, 220), -1)
        cv2.circle(annotated, p_mid, 5, (0, 255, 220), -1)

        info = {
            "method": "Pose (MediaPipe 11 & 12)",
            "detected": True,
            "shoulder_width": round(shoulder_width, 3),
        }
        return signal_y, annotated, info
