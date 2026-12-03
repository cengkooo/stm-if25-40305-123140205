# Rancangan Arsitektur Pipeline (Fase 1)

Dokumen ini merangkum arsitektur lengkap sistem pelacakan laju napas (*respiratory tracking*) dari gerak vertikal bahu untuk **Tugas 3 IF25-40305**, termasuk alasan pemilihan tiap komponen dan analisis dampak apabila salah satu tahap dihapus (sebagai bahan persiapan crosscheck papan tulis di kelas).

---

## 1. Gambaran Umum & Tech Stack (1.1)

Aplikasi berjalan **100% di sisi klien (browser)** tanpa mengunggah atau menyimpan video ke server. Pilihan ini menjaga privasi pengguna dan menghilangkan latensi jaringan saat memproses stream webcam.

| Komponen | Pilihan Teknologi | Alasan Teknis |
|---|---|---|
| UI & Modul Aplikasi | Vanilla JS (ES Modules), HTML5, CSS3 | Ringan, tanpa tahap *build*, dan langsung siap di-deploy ke GitHub Pages di subfolder `03_respiratory_tracking/`. |
| Sumber Video | WebRTC `navigator.mediaDevices.getUserMedia` | Membaca webcam secara *live* di browser setelah izin kamera diberikan. |
| Metode A (Klasik) | OpenCV.js (`@techstark/opencv-js@4.10.0-release.1`) dengan `goodFeaturesToTrack` + `calcOpticalFlowPyrLK` | Tidak memakai model pose/deep learning. OpenCV.js standar tidak menyediakan tracker CSRT, sedangkan Lucas-Kanade Pyramid stabil melacak titik fitur kecil di area bahu dengan beban komputasi ringan. |
| Metode B (Pose) | MediaPipe `@mediapipe/tasks-vision@0.10.18` (`PoseLandmarker` model `pose_landmarker_lite.task`) | Memberikan koordinat anatomis bahu kiri (`11`) dan bahu kanan (`12`) secara konsisten dengan varian *lite* yang ringan di browser. |
| Visualisasi Grafik | HTML5 Canvas 2D | Ringan, bebas animasi berat, serta mudah mengekspor gambar grafik (PNG) untuk bukti laporan. |

```mermaid
flowchart LR
    A["Webcam Live + Timestamp performance.now()"] --> B{"Pilih Metode"}
    B -->|"Metode A: Klasik"| C["Resize + Grayscale + Blur/CLAHE -> ROI Bahu -> Lucas-Kanade PyrLK"]
    B -->|"Metode B: Pose"| D["MediaPipe PoseLandmarker (Landmark 11 & 12)"]
    C --> E["Ekstraksi Sinyal y(t) + Normalisasi Lebar Bahu"]
    D --> E
    E --> F["1. Resampling Linear Seragam (10 Hz)"]
    F --> G["2. Detrending Linear (OLS)"]
    G --> H["3. Band-Pass Zero-Phase (0.1 sampai 0.7 Hz)"]
    H --> I["4. Smoothing 3-Tap Binomial"]
    I --> J{"Estimasi BPM (Window 15 sampai 30 dtk)"}
    J --> K["FFT Spectrum Peak + Parabolic Interpolation"]
    J --> L["Adaptive Peak Detection (Median IBI)"]
    K --> M["Seleksi & Exponential Smoothing BPM"]
    L --> M
```

---

## 2. Konversi Posisi Bahu ke Sinyal $y(t)$ (1.2)

### Pencatatan Stempel Waktu Presisi
Setiap frame dicatat dengan `performance.now()` (resolusi sub-milidetik), bukan mengasumsikan FPS tetap (misalnya 30 FPS). Pada laptop lambat yang turun ke 10 sampai 15 FPS atau mengalami fluktuasi beban CPU, stempel waktu ini menjaga perhitungan frekuensi tetap akurat karena batas Nyquist untuk napas maksimal (`0,7 Hz`) hanyalah `1,4 Hz`.

### Ekstraksi Nilai Vertikal Bahu
- **Metode B (Pose):** Mengambil koordinat ternormalisasi landmark bahu kiri $(x_{11}, y_{11})$ dan bahu kanan $(x_{12}, y_{12})$ setelah memeriksa skor `visibility`. Posisi vertikal gabungan dihitung dengan rata-rata keduanya:
  $$\bar{y}_{\text{pose}}(t) = \frac{y_{11}(t) + y_{12}(t)}{2}$$
- **Metode A (Klasik):** Menggunakan dua kotak ROI di area bahu kiri dan kanan (posisi awal proporsional di frame, dapat digeser manual dengan klik-seret di canvas). Di dalam ROI dicari titik sudut kuat (`cv.goodFeaturesToTrack`) lalu dilacak antar-frame dengan `cv.calcOpticalFlowPyrLK`. Perpindahan vertikal $\Delta y$ dihitung memakai **median** dari seluruh titik fitur yang valid agar tahan terhadap *outlier* (misalnya satu titik yang meleset ke latar belakang), lalu diakumulasikan terhadap waktu. Jika jumlah titik valid turun di bawah ambang batas, titik fitur dideteksi ulang secara otomatis.

### Pembalikan Tanda dan Normalisasi Skala
1. **Pembalikan tanda:** Di koordinat gambar, sumbu $y$ membesar ke arah bawah. Saat pengguna menarik napas, bahu bergerak naik ($y$ mengecil). Tanda sinyal dibalik menjadi $-y$ agar puncak gelombang di grafik berkorespondensi langsung dengan momen **tarik napas (inhalasi)**.
2. **Normalisasi terhadap lebar bahu:** Perubahan posisi vertikal dibagi dengan lebar bahu ($W_{\text{bahu}} = |x_{11} - x_{12}|$ pada Metode B, atau jarak pusat kedua ROI pada Metode A):
   $$y_{\text{norm}}(t) = -\frac{\bar{y}(t)}{W_{\text{bahu}}(t)}$$
   Tujuannya agar amplitudo sinyal tidak membesar drastis saat pengguna duduk lebih dekat ke kamera atau mengecil saat duduk lebih jauh.

---

## 3. Urutan Preprocessing Sinyal & Estimasi Laju Napas (1.3)

### A. Pre-tracking (Khusus Metode A Klasik)
1. **Resize frame pemrosesan (lebar 320 sampai 480 px):** Memperkecil jumlah piksel yang diproses Lucas-Kanade agar FPS tetap lancar di laptop spesifikasi rendah.
2. **Konversi grayscale:** Optical flow bekerja pada gradien intensitas satu kanal sehingga konversi ke grayscale menghilangkan beban 3 kanal RGB.
3. **Gaussian blur ringan:** Meredam *sensor noise* per piksel sebelum mencari sudut dan gradien agar titik fitur tidak bergetar akibat derau kamera.
4. **CLAHE Adaptif (`useClahe = true` bawaan, opsi toggle di UI):** Menggunakan `cv.CLAHE(2.0, 8x8)` pada frame grayscale untuk meningkatkan kontras lokal di area bahu saat pencahayaan ruangan agak redup. Pada uji webcam redup, pengaktifan CLAHE menaikkan jumlah titik fitur valid dari `9` menjadi `19` titik dan menstabilkan kurva napas.

### B. Post-tracking (Jendela Geser 15 sampai 30 Detik)
Implementasi tahap ini berada pada modul [signal-processing.js](file:///D:/Kuliah/Semester%207/Multimedia/Tugas/stm-if25-40305-123140205/03_respiratory_tracking/js/signal-processing.js) dan dieksekusi dengan urutan tetap berikut:

1. **Resampling Linear Seragam ke `10 Hz` (`resampleLinear`):**
   - Menginterpolasi pasangan `(timestampMs, rawY)` ke grid waktu seragam tiap `100 ms` (`10 Hz`).
   - **Alasan:** Filter digital IIR dan FFT mengasumsikan jarak antar-sampel konstan. Tanpa resampling, fluktuasi FPS webcam akan menggeser frekuensi napas hasil estimasi.
2. **Linear Detrending dengan Regresi OLS (`detrendLinear`):**
   - Mengurangi tren linear terbaik ($a \cdot i + b$) dari seluruh jendela 30 detik.
   - **Alasan:** Menghilangkan *offset* DC dan pergeseran pelan posisi duduk (*body drift*) sebelum masuk ke filter sehingga transien tepi filter jauh lebih kecil.
3. **Zero-Phase Band-Pass Filter `0,1 sampai 0,7 Hz` (`zeroPhaseBandpass`):**
   - Kaskade Butterworth Biquad orde-2 *high-pass* (`0,1 Hz` = 6 BPM) dan *low-pass* (`0,7 Hz` = 42 BPM), dijalankan maju-mundur (*forward-backward* dengan *reflection padding*).
   - **Alasan:** Membuang sisa *drift* sangat lambat di bawah `0,1 Hz` sekaligus membuang *jitter* kamera/landmark di atas `0,7 Hz`. Metode *zero-phase* memastikan puncak napas di sinyal terfilter tetap sejajar waktunya dengan puncak napas mentah.
4. **Smoothing Ringan 3-Tap (`smoothMovingAverage3`):**
   - Menggunakan bobot binomial `[0.25, 0.5, 0.25]` untuk menghaluskan sisa riak mikro sebelum deteksi puncak di domain waktu.

### C. Estimasi Laju Napas (BPM)
Aplikasi menghitung dua metode secara bersamaan untuk perbandingan:
1. **FFT Spectrum Peak (`estimateBpmFft`):**
   - Sinyal terfilter diberi jendela **Hann** untuk menekan *spectral leakage*, di-*zero-pad* menjadi `2048` titik (resolusi bin `10 / 2048 = 0,00488 Hz` atau sekitar `0,29 BPM`), lalu dicari puncak magnitudo dalam rentang `0,1 sampai 0,7 Hz` dan diperhalus dengan **interpolasi parabolik** antar-bin tetangga.
2. **Adaptive Peak Detection (`estimateBpmPeaks`):**
   - Mencari puncak lokal dengan tinggi minimum `0,25 * std(filtered)` dan jarak minimum antar-puncak `1,35 detik` (batas atas ~44 BPM). Laju napas dihitung dari **median selang waktu antar-puncak (IBI)** agar tahan jika ada satu siklus napas yang terlewat.
3. **Stabilisasi Output:**
   - Kedua estimator digabungkan oleh `selectPrimaryBpm`: berbobot `65%` FFT dan `35%` Peak jika selisihnya $\le 4$ BPM; jika berbeda lebih dari `4 BPM`, FFT diprioritaskan selama rasio kepercayaan spektralnya `fftResult.confidence >= 1,85` (diturunkan dari ambang awal `2,2` setelah uji *replay* CSV agar napas pelan ber-*jitter* tidak salah jatuh ke puncak ganda), selain itu memakai Peak Detection. Keluaran kemudian diperhalus dengan *exponential moving average* (`alpha = 0,35` saat normal, `0,20` saat `noisy`) agar angka BPM di layar tidak melompat kasar.

---

## 4. Ringkasan Parameter Kunci

| Parameter | Nilai | Keterangan |
|---|---|---|
| `targetFs` | `10 Hz` | Frekuensi resampling seragam (jauh di atas batas Nyquist `1,4 Hz`). |
| `windowSeconds` | `30 detik` | Panjang jendela geser maksimum untuk stabilitas spektrum napas pelan. |
| `minWindowSeconds` | `15 detik` | Waktu pemanasan minimal sebelum angka BPM ditampilkan. |
| `lowCutoffHz` | `0,1 Hz` (6 BPM) | Batas bawah band-pass untuk menahan drift lambat. |
| `highCutoffHz` | `0,7 Hz` (42 BPM) | Batas atas band-pass untuk menahan jitter frekuensi tinggi. |
| `fftSize` | `2048` | Ukuran zero-padded FFT (~0,29 BPM per bin sebelum interpolasi parabolik). |
| `minDistance` (Peak) | `1,35 detik` | Jarak minimum antar-puncak napas (~`44 BPM` maksimal). |
| `minHeight` (Peak) | `0,25 * std` | Ambang tinggi puncak adaptif terhadap simpangan baku sinyal terfilter. |
| `fftConfidence` (`selectPrimaryBpm`) | `>= 1,85` | Ambang rasio puncak spektrum FFT (dituning dari `2,2` menjadi `1,85`). |
| `CLAHE` (Metode A) | `clipLimit = 2,0`, grid `8x8` | Aktif bawaan (`useClahe = true`) untuk kontras lokal di cahaya redup. |

---

## 5. Matriks Analisis Dampak (Bahan Crosscheck Papan Tulis)

| Langkah yang Dihapus | Dampak Langsung pada Sinyal & Angka BPM |
|---|---|
| **Normalisasi lebar bahu** | Saat pengguna maju atau mundur 20 sampai 30 cm dari kamera, amplitudo sinyal melonjak atau menyusut drastis sehingga ambang kualitas sinyal dan perbandingan antar-pengguna menjadi tidak konsisten. |
| **Timestamp presisi + Resampling 10 Hz** | Ketika FPS turun dari 30 FPS ke 12 FPS, filter digital berubah frekuensi potongnya dan FFT membaca sumbu waktu yang salah sehingga estimasi BPM meleset jauh (bisa 2x lebih cepat atau lebih lambat). |
| **Detrending linear** | Jika badan pengguna bergeser pelan ke atas/bawah, energi tren linear bocor ke frekuensi rendah spektrum FFT (`0,1 Hz`) sehingga puncak spektrum tertarik ke ~6 BPM dan gelombang di grafik tampak miring. |
| **Band-pass filter (0,1 sampai 0,7 Hz)** | Tanpa *low-pass* `0,7 Hz`, *jitter* webcam dan getar titik fitur memunculkan banyak puncak palsu di Peak Detection sehingga BPM melonjak ke 30 sampai 40+ BPM. Tanpa *high-pass* `0,1 Hz`, pergeseran postur lambat mendominasi grafik. |
| **Median perpindahan (Metode A Klasik)** | Jika memakai *mean* biasa, satu titik fitur yang menempel di latar belakang atau rambut akan menarik rata-rata sinyal dan merusak bentuk gelombang napas. |
| **Zero-padding + Parabolic interpolation (FFT)** | Pada jendela 20 detik tanpa *zero-padding*, resolusi frekuensi hanya `1/20 = 0,05 Hz` (`3 BPM` per bin), sehingga angka BPM akan meloncat per kelipatan 3 BPM. |

---

## 6. Hasil Tuning & Catatan Implementasi (Bahan Tambahan Crosscheck)

1. **Tuning `fftResult.confidence` (`2,2 -> 1,85`) pada [js/signal-processing.js](js/signal-processing.js#L441):**
   - Diubah setelah uji *replay* 6 rekaman CSV menunjukkan bahwa pada napas pelan Metode B (`Metode-B-10BPM.csv`), spektrum FFT sudah mengarah ke `7,96 BPM` (`confidence = 1,96`), sedangkan Peak Detection terjebak *jitter* di `16,90 BPM`. Penurunan ambang ke `1,85` menurunkan galat `Metode-B-10BPM.csv` dari `69,0%` menjadi `20,4%` tanpa menimbulkan regresi pada 5 rekaman CSV lain maupun uji sinyal sintetis (`<= 0,09 BPM`).
   - Eksperimen lain yang sempat diuji dan ditolak: menaikkan `minHeight` (`0,25 -> 0,40 * std`) karena membuang puncak dangkal pada `Metode-A-10BPM`, menurunkan `highCutoffHz` (`0,7 -> 0,58 Hz`) karena melemahkan rasio kepercayaan FFT di semua kondisi, serta menaikkan `minDistance` (`1,35 -> 1,50 dtk`) karena tidak berdampak.
2. **Penanganan *Infinite Promise Thenable Loop* pada OpenCV.js ([js/tracker-classic.js](js/tracker-classic.js)):**
   - Build Emscripten `@techstark/opencv-js@4.10.0-release.1` menaruh `Module["then"]` yang mengembalikan dirinya sendiri pada `window.cv`, sehingga `await window.cv` mengunci *main thread* hingga memori melonjak ke `2.150,6 MB`. Diatasi dengan pengecekan sinkron `isOpenCvReady()`, menghapus `window.cv.then`, membungkusnya dalam `{ instance: window.cv }`, serta memakai `settled` guard.
3. **Ringkasan Perbandingan Lapangan:**
   - **Metode B (Pose)** lebih andal lintas pengguna, jarak duduk, dan gerak kepala ringan (`100%` visibilitas tanpa geser ROI manual; galat `2,25%` sampai `2,92%` pada cepat `24 BPM` dan `8,67%` pada normal `15 BPM`).
   - **Metode A (Klasik)** lebih ringan (`51` sampai `59 FPS` vs `29` sampai `37 FPS`) dan sangat presisi saat duduk tenang pada napas normal (`1,33%` galat) serta pelan (`10,0%` galat PNG), dengan catatan membutuhkan CLAHE di cahaya redup dan penyesuaian posisi ROI jika jarak duduk terlalu jauh.
