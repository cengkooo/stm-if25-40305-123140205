# Log Eksperimen & Uji Ketahanan (`EXPERIMENTS.md`)

Dokumen ini mencatat hasil pengujian sintetis pipeline pemrosesan sinyal serta lembar catatan uji mandiri webcam fisik pada **Fase 5** (uji ketahanan, perbandingan Metode A vs Metode B, dan tuning parameter).

---

## 1. Uji Verifikasi Pipeline Sinyal Sintetis (Baseline)

Pengujian dijalankan menggunakan Node.js (`v22.23.4`) terhadap modul [js/signal-processing.js](js/signal-processing.js) memakai sinyal napas sinusoid sintetis berdurasi 28 detik dengan kondisi buatan:
- Laju frame bervariasi tidak seragam (`10` sampai `22 FPS`) untuk mensimulasikan laptop lambat.
- Ditambahkan *linear drift* (`0,002 * t`) untuk mensimulasikan badan bergeser pelan.
- Ditambahkan derau frekuensi tinggi (`3,5 Hz`) untuk mensimulasikan *jitter* sensor kamera.

| Skenario Uji | Target Laju Napas | Hasil Primary BPM | FFT Peak (BPM) | Peak IBI (BPM) | Galat Absolut | Status Kualitas |
|---|---:|---:|---:|---:|---:|---|
| Napas Pelan | `9,00 BPM` | `8,99 BPM` | `8,98 BPM` | `9,02 BPM` | `0,01 BPM` | `good` |
| Napas Normal | `15,00 BPM` | `15,00 BPM` | `15,00 BPM` | `15,00 BPM` | `0,00 BPM` | `good` |
| Napas Cepat | `27,00 BPM` | `27,10 BPM` | `27,00 BPM` | `27,27 BPM` | `0,10 BPM` | `good` |

Hasil baseline menunjukkan tahap **resampling 10 Hz + detrending OLS + band-pass zero-phase 0,1 sampai 0,7 Hz** menjaga galat estimasi di bawah `0,15 BPM` meskipun FPS berfluktuasi dan terdapat drift serta noise frekuensi tinggi.

---

## 2. Uji Ketahanan Webcam Live (Diisi Saat Fase 5.1)

Jalankan aplikasi melalui `http://localhost:8080` atau URL GitHub Pages, lalu catat perilaku sinyal pada kondisi berikut:

| Skenario Ketahanan | Metode A (Klasik) | Metode B (Pose) | Catatan Stabilitas Sinyal |
|---|---|---|---|
| Pencahayaan Terang (50 sampai 80 cm) | *(isi hasil)* | *(isi hasil)* | *(isi observasi)* |
| Pencahayaan Agak Redup | *(isi hasil)* | *(isi hasil)* | *(isi observasi, cek efek CLAHE)* |
| Gerak Kepala / Badan Ringan | *(isi hasil)* | *(isi hasil)* | *(isi observasi, cek efek detrending)* |
| Jarak Duduk Lebih Dekat / Jauh | *(isi hasil)* | *(isi hasil)* | *(isi observasi, cek normalisasi lebar bahu)* |

---

## 3. Uji Mandiri Terukur 1 Menit per Kondisi (Diisi Saat Fase 5.2)

Gunakan penghitung napas manual atau metronom selama **60 detik** penuh pada tiap sel, lalu hitung:
- $\text{Galat Absolut} = |\text{BPM}_{\text{app}} - \text{BPM}_{\text{manual}}|$
- $\text{Galat Persen} = \frac{|\text{BPM}_{\text{app}} - \text{BPM}_{\text{manual}}|}{\text{BPM}_{\text{manual}}} \times 100\%$

| Kecepatan Napas | Manual (BPM) | Metode A: Klasik (BPM) | Galat Metode A | Metode B: Pose (BPM) | Galat Metode B |
|---|---:|---:|---:|---:|---:|
| Pelan (~8 sampai 10 BPM) | *(isi)* | *(isi)* | *(isi)* | *(isi)* | *(isi)* |
| Normal (~12 sampai 18 BPM) | *(isi)* | *(isi)* | *(isi)* | *(isi)* | *(isi)* |
| Cepat (~24 sampai 30 BPM) | *(isi)* | *(isi)* | *(isi)* | *(isi)* | *(isi)* |

---

## 4. Log Tuning Parameter & Perbandingan Preprocessing

Catat perubahan parameter yang dicoba saat pengujian webcam live apabila angka BPM kurang stabil:

| Tanggal / Percobaan | Parameter yang Diubah | Nilai Lama -> Nilai Baru | Dampak pada Sinyal / BPM |
|---|---|---|---|
| Baseline awal | `bandpass`, `targetFs`, `windowSeconds` | `0,1-0,7 Hz`, `10 Hz`, `30 dtk` | Stabil pada uji sinyal sintetis (`< 0,15 BPM` error). |
| *(Percobaan berikutnya)* | *(isi)* | *(isi)* | *(isi)* |

---

## 5. Log Troubleshooting: Hang & Lonjakan Memori Saat Memuat OpenCV.js

*Status: Perbaikan sudah diterapkan pada [js/tracker-classic.js](js/tracker-classic.js) dan lolos simulasi Node.js (siap diuji ulang di browser).*

### Gejala Masalah
Saat menguji perpindahan ke **Metode A (Klasik - OpenCV.js)** di browser Brave, halaman membeku dengan peringatan *Page Unresponsive*, pemakaian CPU mencapai `36,8%`, dan konsumsi memori proses browser melonjak ke `2.150,6 MB`.

### Akar Penyebab
Pemeriksaan pada berkas CDN `@techstark/opencv-js@4.10.0-release.1/dist/opencv.js` (`10.378.211` byte) dan fungsi `loadOpenCvRuntime` di [js/tracker-classic.js](js/tracker-classic.js) menunjukkan penyebabnya adalah **infinite Promise thenable loop**:
1. Build Emscripten pada `@techstark/opencv-js` mendefinisikan metode `Module["then"]` langsung pada objek `window.cv` yang memanggil callback dan mengembalikan `Module` kembali (`return Module`).
2. Di `tryResolveCv()`, kode sebelumnya memanggil `const resolved = await window.cv` lalu `resolve(resolved)`.
3. Karena objek hasil resolve masih memiliki properti `.then` berupa fungsi yang mengembalikan dirinya sendiri, engine JavaScript menjalankan mekanisme *thenable unwrapping* berulang kali tanpa henti di dalam antrean *microtask*, sehingga main thread terkunci total dan alokasi closure menumpuk hingga memori habis.

### Rencana Solusi
1. **Hapus `await window.cv` dan hindari `resolve(window.cv)` langsung:** Ganti menjadi pengecekan sinkron `isOpenCvReady()` (`typeof window.cv.Mat === 'function' && typeof window.cv.calcOpticalFlowPyrLK === 'function'`).
2. **Netralkan *thenable trap*:** Hapus `window.cv.then` saat selesai (`try { delete window.cv.then; } catch (_) {}`) dan bungkus objek `cv` ke dalam objek polos `{ instance: window.cv }` saat memanggil `resolve(...)`.
3. **Satu kali penyelesaian (`settled` guard):** Pastikan callback `onRuntimeInitialized` maupun polling interval `150 ms` hanya menyelesaikan Promise satu kali serta langsung membersihkan `clearInterval` dan `clearTimeout`.
4. **Perjelas indikator ukuran unduhan:** Perbarui teks status menjadi `'Memuat OpenCV.js (~10 MB), mohon tunggu...'`.

---

## 6. Kesimpulan Eksperimen (Diisi Setelah Fase 5 Selesai)

- **Metode Tracking Terbaik:** *(tentukan antara Metode A vs Metode B beserta alasannya berdasarkan tabel uji)*
- **Komponen Preprocessing Paling Berpengaruh:** *(sertakan bukti grafik `img/` sebelum vs sesudah preprocessing)*
