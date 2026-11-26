# Laporan Pengujian Fungsional — Reef Clipper (Aset K03)

**Konteks:** Kegiatan 4 Jobsheet RP-01, Jalur D — Asisten AI  
**Peran Penguji:** Senior Software QA Engineer  
**Tanggal Pengujian:** 19 November 2026 (`2026-11-19`)  
**Lingkungan Pengujian:**
- **Frontend:** React 19 + Vite + TypeScript + Tailwind CSS (`http://localhost:5173`)
- **Backend:** Python Flask REST API + Native FFmpeg + OpenCV (`http://127.0.0.1:5001`)
- **Engine & AI Pipeline:** Mode `Lokal` (`local`), LLM Highlight Selector `Google Gemini (gemini-3.5-flash-lite)`, Audio Transcriber `Google Gemini Audio (gemini-3.5-transcribe)`
- **Session ID / Job ID:** `20261119_121651_362274c4` (Job ID: `362274c4`)

---

## Informasi Video Sumber

Satu video sumber sampel yang sama digunakan secara konsisten pada ketiga skenario pengujian (**U01**, **U02**, dan **U03**):

- **Input URL Video Sumber:** `https://www.youtube.com/watch?v=WXd20B2Oj5U`
- **File Video Sampel Proyek (Local Cache):** `backend/output/20261008_112037_97632fdd/source_WXd20B2Oj5U_1080p.mp4`
- **Format & Codec Sumber:** MP4 (`H.264` Video + `AAC` Audio)
- **Resolusi Sumber:** `1080x720` (`16:9`)
- **Durasi Sumber:** `258,81 detik` (`04:18,81`)
- **Ukuran File Sumber:** `13.386.217 byte` (`~12,77 MB`)

---

## Tabel Hasil Pengujian Fungsional

| Kode uji | Fitur | Langkah pengujian | Hasil yang diharapkan | Hasil aktual | Status | Kendala |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **U01** | Generate Clips | 1. Buka `http://localhost:5173`, pilih kartu **"Aku sudah punya video"** (`Potong video`).<br>2. Masukkan URL video sumber `https://www.youtube.com/watch?v=WXd20B2Oj5U` pada input `#youtube-url`.<br>3. Atur konfigurasi: Rasio Aspek `9:16`, Jumlah Klip `1`, Mode Framing `Single Face` (`single`), Mode Engine `Lokal`, Resolusi `1080p FHD`, Penyedia LLM `Google Gemini (gemini-3.5-flash-lite)`, serta nonaktifkan checkbox **"Hapus file master setelah selesai"** (`#auto-delete-form`) agar file sumber tetap tersedia untuk proses re-render di U02.<br>4. Klik **"Buat Klip Video"** dan tunggu pipeline (`POST /api/generate` -> Job `362274c4`) selesai.<br>5. Periksa hasil klip dan uji pemutaran video pada Studio Monitor & kartu antrean klip. | - Proses generate berhasil.<br>- Minimal satu klip dihasilkan.<br>- Klip dapat diputar. | - Job `362274c4` selesai dengan `status: "completed"` (`progress: 100`) pada folder sesi `20261119_121651_362274c4`.<br>- Dihasilkan 1 klip: `short_01.mp4` beserta `short_01.vtt` dengan judul *"The 1,000 Penny Blossoms Twist"* (Skor `95/100`), rentang waktu `155,1s – 197,2s` (`02:35 - 03:17`), durasi `42,21 detik`, resolusi `1080x1920` (`9:16`, `H.264` 24fps + `AAC`), ukuran `9.563.637 byte`.<br>- Video dan audio berhasil diputar lancar di Studio Video Player (`currentTime` berjalan normal dari `00:02` hingga `00:20` dari total `00:42` tanpa error decoder). | **Lulus** | 1. Penyedia LLM default di `.env` (`OpenAI / Kompatibel` ke `http://localhost:20128/v1`) gagal saat diuji tombol *Ping* (`Connection error`), sehingga dialihkan melalui dropdown UI ke `Google Gemini (gemini-3.5-flash-lite)` yang merespons online.<br>2. Opsi *"Hapus file master setelah selesai"* aktif (`true`) secara default; opsi ini harus dinonaktifkan pada U01 agar file video sumber tidak dihapus sebelum skenario U02 dijalankan. |
| **U02** | Edit Clip | 1. Pilih **Klip #1** hasil U01 (*"The 1,000 Penny Blossoms Twist"*) pada halaman Studio.<br>2. Klik tombol **"Edit"** untuk membuka modal **Editor Klip #1**.<br>3. Pada tab **Timeline & Framing**: ubah durasi dengan menjaga *Start Time* di `155.1` dan mengubah *End Time* dari `197.2` menjadi `170.3` (durasi baru: `15.2s`); pastikan rasio `9:16`; ubah *Mode Framing AI* dari `Single Speaker` (`single`) ke `Center Crop (Tanpa Deteksi)` (`center`); aktifkan **"Bakar Subtitle ke Video (Hardsub FFmpeg)"** dan pilih preset visual `Hormozi Classic` (`hormozi`).<br>4. Pada tab **Editor Subtitle VTT**: ubah teks baris subtitle `#1` (`0.00s – 2.90s`) dari `"UH-OH. WHAT? WE GOT"` menjadi `"UH-OH! [QA U02] WE GOT"`.<br>5. Klik **"Simpan & Render Ulang"** (`POST /api/edit-clip`) dan periksa hasil pembaruan klip. | - Editor dapat digunakan.<br>- Perubahan berhasil disimpan.<br>- Hasil klip sesuai konfigurasi pengeditan. | - Modal **Editor Klip #1** terbuka dan seluruh kontrol trimmer, dropdown framing, preset subtitle, serta editor VTT berfungsi baik.<br>- Request `POST /api/edit-clip` berhasil (`200 OK`, `success: true`, `rev_id: 1795066111113_5b1351`), modal tertutup otomatis dengan notifikasi sukses.<br>- Klip #1 berhasil diperbarui menjadi durasi `15,29 detik` (`155,1s – 170,3s`, ditampilkan `02:35 - 02:50 (15 dtk)`), framing `Center Crop` (`9:16`), jumlah segmen VTT menyesuaikan menjadi 8 segmen, dan teks subtitle `"UH-OH! [QA U02] WE"` terbakar pada frame video dengan gaya `Hormozi Classic`. | **Lulus** | Ketika modal **Editor Klip #1** dibuka kembali setelah simpan, video hasil render, durasi (`15.2s`), dan isi VTT telah tersimpan dengan benar, namun state dropdown *Mode Framing AI* dan *Preset Visual* di UI modal kembali menampilkan nilai awal sesi (`Single Speaker` & `Karaoke Glow`) karena handler `handleClipUpdated` pada `App.tsx` belum menyalin field `framing_mode` dan `subtitle_style` ke state lokal `jobResult.shorts`. |
| **U03** | Export Clip | 1. Gunakan **Klip #1** hasil pengeditan U02 (`rev_id: 1795066111113_5b1351`) pada bagian **Antrean Klip Hasil (1 Klip)** di Studio.<br>2. Klik tombol **"Unduh"** (`a[download="short_01.mp4"]`) untuk mengunduh video dalam format MP4.<br>3. Periksa file MP4 hasil unduhan menggunakan pemutar video dan `ffprobe` (keberadaan file, pemutaran video/audio, resolusi/rasio, durasi, serta keterbacaan hardsub yang tertanam permanen). | - File MP4 berhasil diunduh.<br>- Video dan audio dapat diputar.<br>- Rasio, durasi, dan subtitle sesuai konfigurasi.<br>- Subtitle tertanam permanen apabila opsi burn subtitle diaktifkan. | - File MP4 berhasil diunduh melalui browser (`short_01.mp4`, disimpan sebagai bukti di `u03-exported-short_01.mp4`, ukuran `3.332.693 byte` / `~3,18 MB`).<br>- Pemeriksaan `ffprobe` dan pemutaran memverifikasi stream video `H.264` (`1080x1920`, rasio vertikal `9:16`, `24 fps`) dan stream audio `AAC` (`44100 Hz`, stereo `2 channels`, bitrate total `1.743 kbps`) dapat diputar dengan baik.<br>- Durasi file hasil ekspor adalah `15,29 detik` (sesuai konfigurasi U02 `155,1s – 170,3s`).<br>- Teks subtitle hasil edit `"UH-OH! [QA U02] WE"` dengan gaya `Hormozi Classic` tertanam permanen (*hardsub*) di dalam piksel frame video MP4. | **Lulus** | Tidak ada kendala pada proses pengunduhan maupun integritas file MP4 hasil ekspor. |

---

## Bukti Pengujian

### 1. Bukti Screenshot Skenario U01 — Generate Clips
- **File Screenshot:** `u01-generate-clips.png`
- **Deskripsi:** Menampilkan halaman Studio setelah proses *Generate Clips* (`Job 362274c4`) selesai menghasilkan `short_01.mp4` (*"The 1,000 Penny Blossoms Twist"*, durasi `00:42`, rasio `9:16`) dan video berhasil diputar pada posisi `00:20 / 00:42`.

![Bukti Pengujian U01 - Generate Clips](u01-generate-clips.png)

---

### 2. Bukti Screenshot Skenario U02 — Edit Clip
- **File Screenshot:** `u02-edit-clip.png`
- **Deskripsi:** Menampilkan modal **Editor Klip #1 (`9:16`)** dengan hasil perubahan durasi menjadi `15,2 detik` (`00:01.0 / 00:15.2`, `Sumber: 156.1s`), framing `Center Crop`, serta subtitle yang telah diedit (`"UH-OH! [QA U02] WE"`) dan dirender ulang dengan gaya *Hormozi Classic*.

![Bukti Pengujian U02 - Edit Clip](u02-edit-clip.png)

---

### 3. Bukti Screenshot & File Video MP4 Skenario U03 — Export Clip
- **File Screenshot:** `u03-export-clip.png`
- **File Video Hasil Ekspor MP4:** `u03-exported-short_01.mp4` (salinan identik dari file unduhan browser `short_01.mp4` / `backend/output/20261119_121651_362274c4/short_01.mp4`)
- **Deskripsi Screenshot:** Menampilkan kartu **Klip #1** pada **Antrean Klip Hasil (1 Klip)** dengan rentang durasi hasil edit `02:35 - 02:50 (15 dtk)`, frame video pada `0:01 / 0:15` yang memperlihatkan subtitle *hardsub* `"UH-OH! [QA U02] WE"` tertanam permanen di dalam frame video, serta tombol **"Unduh"** / **"Unduh MP4"**.

![Bukti Pengujian U03 - Export Clip](u03-export-clip.png)

#### Verifikasi Teknis File MP4 Hasil Ekspor (`ffprobe`)
```text
filename=c:\Users\ASUS\web-video-clipper\u03-exported-short_01.mp4
size=3332693 (3.18 MiB)
duration=15.291666s
bit_rate=1743534 bps

[Stream #0: Video]
codec_name=h264
codec_type=video
width=1080
height=1920 (Rasio 9:16 Vertikal)
r_frame_rate=24/1

[Stream #1: Audio]
codec_name=aac
codec_type=audio
sample_rate=44100 Hz
channels=2 (Stereo)
```
