import type { FC } from 'react';
import imgBuatKlip from './tour/01-buat-klip.png';
import imgGayaSubtitle from './tour/02-gaya-subtitle.png';
import imgMonitor from './tour/03-monitor-studio.png';
import imgTrim from './tour/04-editor-trim.png';
import imgSubtitle from './tour/05-editor-subtitle.png';
import imgFraming from './tour/06-editor-framing.png';
import imgEkspor from './tour/07-editor-ekspor.png';
import videoTour from './tour/reef-clipper-walkthrough.mp4';
import posterTour from './tour/reef-clipper-walkthrough-poster.jpg';

interface Shot {
  src: string;
  width: number;
  height: number;
  label: string;
  title: string;
  body: string;
  alt: string;
  wide?: boolean;
}

// Semua gambar diambil dari Studio asli pada layar 1920 px dengan skala 2x.
const SHOTS: Shot[] = [
  {
    src: imgBuatKlip,
    width: 2508,
    height: 1520,
    label: '01 · Buat klip',
    title: 'Tempel link, atur hasilnya',
    body: 'Pilih rasio 9:16, 1:1, atau 16:9, jumlah klip, dan mode framing kamera sebelum AI mulai bekerja.',
    alt: 'Halaman Buat klip di Reef Studio: kolom URL YouTube, rasio aspek, jumlah klip, dan lima mode framing kamera',
  },
  {
    src: imgGayaSubtitle,
    width: 2508,
    height: 1418,
    label: '02 · Gaya subtitle',
    title: 'Preset subtitle dan font',
    body: '31 gaya subtitle siap pakai dengan pratinjau langsung, lengkap dengan pilihan font.',
    alt: 'Panel Gaya dan Preset Subtitle terbuka di halaman Buat klip',
  },
  {
    src: imgMonitor,
    width: 3840,
    height: 2160,
    label: '03 · Monitor Studio',
    title: 'Klip hasil AI, lengkap dengan skor viral',
    body: 'Tiap klip diberi skor. Putar di monitor vertikal, lalu geser handle di timeline untuk memotong dengan tepat.',
    alt: 'Monitor Studio memutar klip vertikal 9:16 dengan daftar tiga klip di kiri dan timeline trim di bawah',
    wide: true,
  },
  {
    src: imgTrim,
    width: 3840,
    height: 2160,
    label: '04 · Trim',
    title: 'Potong sampai desimal detik',
    body: 'Ubah titik mulai dan selesai, ambil dari posisi playhead, lalu render ulang.',
    alt: 'Editor klip tab Trim: judul klip, waktu mulai dan selesai, dan timeline',
  },
  {
    src: imgSubtitle,
    width: 3840,
    height: 2160,
    label: '05 · Subtitle',
    title: 'Bakar subtitle ke video',
    body: 'Pilih dari puluhan gaya subtitle dan koleksi font. Font sendiri juga bisa diunggah.',
    alt: 'Editor klip tab Subtitle: opsi bakar subtitle, preset visual, dan koleksi font',
  },
  {
    src: imgFraming,
    width: 3840,
    height: 2160,
    label: '06 · Framing',
    title: 'Kamera mengikuti pembicara',
    body: 'Podcast Multi, Dual Wajah, Single Face, Center Crop, atau Gaming 2-Layer, dengan tiga pilihan rasio.',
    alt: 'Editor klip tab Framing: pilihan rasio render dan lima mode framing',
  },
  {
    src: imgEkspor,
    width: 3840,
    height: 2160,
    label: '07 · Ekspor',
    title: 'Unduh MP4 atau semua klip',
    body: 'Unduh satu klip sebagai MP4, atau semua klip dalam satu sesi sebagai ZIP.',
    alt: 'Editor klip tab Ekspor: tombol unduh MP4 dan unduh semua klip sesi ZIP',
  },
];

export const TourSection: FC = () => (
  <section className="lp-wrap lp-section" id="studio" style={{ paddingTop: 40 }}>
    <p className="lp-label">Tur Reef Studio</p>
    <h2 className="lp-display lp-h2">
      Lihat Studio <span className="lp-accent lp-violet">bekerja</span>.
    </h2>
    <p className="lp-tour-intro">
      Studio berjalan di perangkatmu sendiri (mode lokal). Berikut tampilan aslinya, diambil langsung dari aplikasi dengan
      resolusi 4K. Klik gambar untuk membukanya dalam ukuran penuh.
    </p>

    <div className="lp-surface lp-tour-video">
      <video src={videoTour} poster={posterTour} controls preload="metadata" playsInline width={1920} height={1080}>
        Peramban kamu tidak mendukung pemutar video.
      </video>
    </div>

    <div className="lp-tour-grid">
      {SHOTS.map((shot) => (
        <figure key={shot.label} className={`lp-tour-shot ${shot.wide ? 'is-wide' : ''}`}>
          <a className="lp-surface" href={shot.src} target="_blank" rel="noopener noreferrer">
            <img src={shot.src} width={shot.width} height={shot.height} alt={shot.alt} loading="lazy" decoding="async" />
          </a>
          <figcaption>
            <span className="lp-label" style={{ fontSize: 11 }}>{shot.label}</span>
            <strong>{shot.title}</strong>
            <span>{shot.body}</span>
          </figcaption>
        </figure>
      ))}
    </div>
  </section>
);
