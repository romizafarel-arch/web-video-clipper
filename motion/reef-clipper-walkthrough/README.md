# K02 Reef Clipper — product walkthrough

Motion graphic panduan pemakaian Reef Clipper. 20 detik, 1920×1080, 60 fps, MP4 (H.264 + AAC).
Output: `output/K02-Reef-Clipper.mp4`.

## Rundown

| Detik | Scene | Isi |
|---|---|---|
| 0–4 | Add your video. | Garis potong membuka panel **Pengaturan Klip**, kamera push-in ke kolom URL, klik **Tempel**, toast "URL video berhasil ditempel." Pill URL melebar jadi timeline (match cut). |
| 4–9 | Find the best moments. | Timeline pecah jadi waveform, lalu jadi hamparan segmen berperspektif. Gelombang analisis menyapu sementara **JobProgressCard** berjalan melewati empat tahap asli. Tiga segmen terpilih dipotong garis ungu dan menjadi kartu Klip 1–3. |
| 9–15 | Make it yours. | **Editor Klip #1**: slider Start/End digeser, durasi berubah. Mode Framing AI diganti dari *Single Speaker* ke *Podcast (Face Tracking Multi-speaker)*: frame 16:9 terbuka dan jendela 9:16 meluncur ke pembicara. Tab **Editor Subtitle VTT**: satu baris diedit dan preview ikut berubah. Preset **Karaoke Glow** dipilih, lalu **Simpan & Render Ulang**. |
| 15–18 | Export your clips. | Tombol menjadi "Merender...", toast "Klip #1 berhasil dirender ulang!", tiga klip vertikal, klik **Unduh MP4 (9:16)**, file `short_01.mp4`. |
| 18–20 | Penutup | Klip-klip menyatu menjadi goresan ungu logo, huruf R tergambar, wordmark dan tagline "Long videos. Short-form stories." |

## Akurasi produk

Sumber kebenaran: `frontend/src/components/*` di repo ini (aplikasi tidak diubah).

- Label, opsi, dan teks toast diambil dari kode: `GeneratorForm`, `JobProgressCard` (empat tahap dan label status), `ClipEditorModal` (tab, field timeline, opsi Mode Framing AI, preset subtitle, teks "Merender ulang klip..."), `HistoryModal` ("Unduh MP4 (9:16)"), dan backend (`short_01.mp4`).
- UI di film adalah **rekonstruksi HTML** dari kode dan screenshot asli, bukan screen recording. Angka (durasi 01:12:48, waktu klip 184.0–226.0, Job ID) adalah nilai demo.
- Waktu proses dipadatkan secara editorial. Hamparan segmen, garis potong, dan klip yang menjadi logo adalah metafora visual.
- Hook Doctor / 1-Click Re-Hook dan IdeaFlow tidak ditampilkan.
- URL YouTube di Scene 1 adalah placeholder (`watch?v=podcast-ep12`). Footage-nya tidak berasal dari YouTube.
- Teks subtitle ("ini bagian penting/terbaiknya") adalah contoh. Footage stok tidak memiliki audio ucapan.

## Aset dan lisensi

- Footage: Mixkit #2948 "People recording a podcast in a studio", Mixkit Stock Video Free License (komersial, tanpa wajib atribusi). `footage/mixkit-2948-1080.mp4`, diekstrak ke `footage/frames/`.
- Font: Sora dan Work Sans (OFL, lisensi disertakan), Bangers dan Montserrat Black (font subtitle yang sudah ada di `frontend/public/fonts`).
- Logo: `frontend/public/favicon.svg`, geometri dipakai utuh.
- GSAP 3.12.5 dari `motion/reef-clipper-film/assets`.
- Audio: `make_audio.py` mensintesis musik 120 BPM dan SFX dari oscillator dan noise ber-seed. Tidak ada sampel pihak ketiga. Mix -16 LUFS, true peak sekitar -1.3 dBFS. Dicek lewat analisis sinyal, bukan didengar langsung.

## Render ulang

Butuh Node.js, Python 3 + NumPy + SciPy, FFmpeg, Chrome, dan Playwright.

```sh
python make_audio.py              # audio/mix.wav
node render.mjs qc 2.6,8.45,12.2  # frame diam untuk QC -> output/qc/
node render.mjs preview           # 960x540 30fps
node render.mjs final             # 1920x1080 60fps -> output/K02-Reef-Clipper.mp4
```

`index.html?t=12.2` membuka satu frame, `index.html?play` memutar realtime (tanpa audio).
Seek bersifat deterministik: `window.FILM.seek(t)` menggambar ulang seluruh state dari waktu `t`.
