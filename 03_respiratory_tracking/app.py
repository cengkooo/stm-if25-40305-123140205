"""Aplikasi Webcam Live: Respiratory Tracking dari Gerak Bahu (Gradio)."""

from dataclasses import dataclass, field
import time
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import gradio as gr
import numpy as np

from pipeline import (
    ClassicShoulderTracker,
    PoseShoulderTracker,
    SignalPreprocessor,
    RateEstimator,
)


METHOD_CLASSIC = "Metode A: Klasik (Optical Flow)"
METHOD_POSE = "Metode B: Pose (MediaPipe)"
BUFFER_WINDOW_SEC = 35.0
PLOT_INTERVAL_SEC = 0.6


@dataclass
class SessionState:
    """Menyimpan buffer dan tracker per sesi pengguna agar tidak tercampur."""

    active_method: str = METHOD_CLASSIC
    classic_tracker: ClassicShoulderTracker = field(default_factory=ClassicShoulderTracker)
    pose_tracker: PoseShoulderTracker | None = None
    preprocessor: SignalPreprocessor = field(default_factory=SignalPreprocessor)
    estimator: RateEstimator = field(
        default_factory=lambda: RateEstimator(min_window_sec=12.0, window_sec=30.0)
    )
    timestamps: list[float] = field(default_factory=list)
    values: list[float] = field(default_factory=list)
    last_plot_time: float = 0.0
    last_fig: plt.Figure | None = None
    last_bpm_md: str = "### Laju Napas: `--`\nMenunggu stream webcam..."
    last_status_md: str = "**Status:** Siap. Aktifkan webcam untuk memulai."

    def clear_buffer(self) -> None:
        self.timestamps.clear()
        self.values.clear()
        self.classic_tracker.reset()
        self.last_plot_time = 0.0


def _build_signal_plot(
    t_uniform: np.ndarray, detrended: np.ndarray, filtered: np.ndarray
) -> plt.Figure:
    fig, ax = plt.subplots(figsize=(6.4, 3.0), dpi=100)
    fig.patch.set_facecolor("#0f172a")
    ax.set_facecolor("#0f172a")

    # Tampilkan maksimal 30 detik terakhir
    mask = t_uniform >= max(0.0, t_uniform[-1] - 30.0)
    t_view = t_uniform[mask]
    d_view = detrended[mask]
    f_view = filtered[mask]

    ax.plot(t_view, d_view, color="#64748b", alpha=0.55, linewidth=1.0, label="Detrended (sebelum filter)")
    ax.plot(t_view, f_view, color="#22d3ee", linewidth=2.0, label="Filtered (0,1-0,7 Hz)")
    ax.axhline(0.0, color="#334155", linewidth=0.8, linestyle="--")

    ax.set_title("Sinyal Napas Real-Time (30 Detik Terakhir)", color="#e2e8f0", fontsize=10)
    ax.set_xlabel("Waktu (detik)", color="#94a3b8", fontsize=8)
    ax.set_ylabel("Amplitudo Relatif", color="#94a3b8", fontsize=8)
    ax.tick_params(colors="#94a3b8", labelsize=8)
    for spine in ax.spines.values():
        spine.set_color("#334155")
    ax.legend(loc="upper left", fontsize=7.5, facecolor="#1e293b", edgecolor="#334155", labelcolor="#e2e8f0")
    fig.tight_layout()
    return fig


def process_frame(
    frame: np.ndarray | None, method: str, state: SessionState | None
):
    if state is None:
        state = SessionState()

    if frame is None:
        return None, state.last_fig, state.last_bpm_md, state.last_status_md, state

    now = time.monotonic()

    # Reset buffer jika metode diganti
    if method != state.active_method:
        state.active_method = method
        state.clear_buffer()

    if method == METHOD_CLASSIC:
        sig_val, annotated, info = state.classic_tracker.update(frame)
    else:
        if state.pose_tracker is None:
            state.pose_tracker = PoseShoulderTracker()
        sig_val, annotated, info = state.pose_tracker.update(frame)

    if sig_val is not None:
        state.timestamps.append(now)
        state.values.append(float(sig_val))

    # Pangkas buffer agar hanya menyimpan 35 detik terakhir
    cutoff = now - BUFFER_WINDOW_SEC
    while state.timestamps and state.timestamps[0] < cutoff:
        state.timestamps.pop(0)
        state.values.pop(0)

    # Update grafik dan estimasi laju secara berkala agar streaming tetap ringan
    if now - state.last_plot_time >= PLOT_INTERVAL_SEC:
        state.last_plot_time = now
        prep = state.preprocessor.process(
            np.array(state.timestamps), np.array(state.values)
        )
        if prep is not None:
            if state.last_fig is not None:
                plt.close(state.last_fig)
            state.last_fig = _build_signal_plot(
                prep.t_uniform, prep.detrended, prep.filtered
            )
            est = state.estimator.estimate(prep.t_uniform, prep.filtered, prep.fs)
            if est.ready and est.bpm is not None:
                peak_txt = f"{est.peak_bpm:.1f}" if est.peak_bpm is not None else "-"
                state.last_bpm_md = (
                    f"### Laju Napas: **{est.bpm:.1f} napas/menit**\n"
                    f"Estimasi puncak waktu: `{peak_txt}` napas/menit · "
                    f"Jumlah puncak: `{est.peak_count}`"
                )
            else:
                state.last_bpm_md = f"### Laju Napas: `--`\n{est.status_text}"
            state.last_status_md = (
                f"**Status:** {est.status_text} · "
                f"**Metode:** {info.get('method', method)} · "
                f"**Sampel:** {len(state.timestamps)}"
            )
        else:
            state.last_bpm_md = "### Laju Napas: `--`\nMengumpulkan data awal..."
            state.last_status_md = (
                f"**Status:** Menunggu minimal 10 sampel · "
                f"**Metode:** {info.get('method', method)}"
            )

    return annotated, state.last_fig, state.last_bpm_md, state.last_status_md, state


def reset_session(method: str, state: SessionState | None):
    if state is None:
        state = SessionState(active_method=method)
    state.active_method = method
    state.clear_buffer()
    if state.last_fig is not None:
        plt.close(state.last_fig)
        state.last_fig = None
    state.last_bpm_md = "### Laju Napas: `--`\nBuffer direset. Mengumpulkan data..."
    state.last_status_md = "**Status:** ROI & buffer direset."
    return state.last_fig, state.last_bpm_md, state.last_status_md, state


with gr.Blocks(title="Respiratory Tracking dari Gerak Bahu") as demo:
    gr.Markdown(
        """
        # Respiratory Tracking dari Gerak Bahu
        Aplikasi webcam live untuk mengukur laju napas (napas/menit) dari gerak naik-turun bahu.

        **Petunjuk singkat:**
        - Duduk tegak menghadap kamera dengan jarak sekitar 50-80 cm.
        - Pastikan **kedua bahu terlihat jelas** di dalam frame dan pencahayaan cukup terang.
        - Tunggu sekitar **12-15 detik** pertama agar jendela sinyal terisi sebelum angka laju napas muncul.
        - *Privasi:* Frame diproses langsung di memori untuk analisis real-time dan tidak disimpan.
        """
    )

    session_state = gr.State(value=None)

    with gr.Row():
        method_radio = gr.Radio(
            choices=[METHOD_CLASSIC, METHOD_POSE],
            value=METHOD_CLASSIC,
            label="Pilih Metode Tracking",
        )
        reset_btn = gr.Button("Reset Buffer & ROI", variant="secondary")

    with gr.Row():
        webcam_in = gr.Image(
            sources=["webcam"],
            streaming=True,
            type="numpy",
            label="Kamera Live",
        )
        annotated_out = gr.Image(
            type="numpy",
            label="Hasil Pelacakan Bahu",
        )

    with gr.Row():
        bpm_display = gr.Markdown("### Laju Napas: `--`\nAktifkan webcam untuk memulai.")
        status_display = gr.Markdown("**Status:** Siap.")

    signal_plot = gr.Plot(label="Grafik Sinyal Napas (Sebelum vs Sesudah Filter)")

    webcam_in.stream(
        fn=process_frame,
        inputs=[webcam_in, method_radio, session_state],
        outputs=[annotated_out, signal_plot, bpm_display, status_display, session_state],
        stream_every=0.08,
    )

    reset_btn.click(
        fn=reset_session,
        inputs=[method_radio, session_state],
        outputs=[signal_plot, bpm_display, status_display, session_state],
    )


if __name__ == "__main__":
    demo.launch()
