import { useEffect, useRef, useState } from 'react';
import type { FC, ReactNode } from 'react';
import { ChatWidget } from './ChatWidget';
import { LazyVideo } from './LazyVideo';
import { MenuSection } from './MenuSection';
import { PromoSection } from './PromoSection';
import { TourSection } from './TourSection';
import './landing.css';

// Where the CTAs lead. In the standalone landing build this is set via VITE_APP_URL (see .env.landing).
const APP_HREF: string = (import.meta.env.VITE_APP_URL as string | undefined) ?? '/';
const FONT_HREF =
  'https://fonts.googleapis.com/css2?family=Archivo+Black&family=Instrument+Serif:ital@0;1&family=Inter+Tight:wght@500;600;700&family=JetBrains+Mono:wght@400;700&display=swap';

// BASE_URL is '/' in the app and './' in the standalone landing build, so videos resolve in both.
const BASE: string = import.meta.env.BASE_URL;
const VIDEO = {
  podcast: `${BASE}videos/preview-9-16-podcast.mp4`,
  dual: `${BASE}videos/preview-9-16-dual.mp4`,
  gaming: `${BASE}videos/preview-9-16-gaming.mp4`,
  single: `${BASE}videos/preview-9-16-single.mp4`,
  center: `${BASE}videos/preview-9-16-center.mp4`,
  wide: `${BASE}videos/preview-16-9.mp4`,
} as const;

interface Step {
  title: string;
  tags: string[];
}

interface Feature {
  label: string;
  title: string;
  body: string;
}

interface SubtitlePreset {
  name: string;
  video: string;
  radius: string;
  variant: string;
  text: ReactNode;
}

interface EngineModeCard {
  name: string;
  tag: string;
  headline: string;
  features: string[];
  cta: string;
  featured?: boolean;
}

interface Faq {
  q: string;
  a: string;
}

const STEPS: Step[] = [
  { title: 'Tempel link', tags: ['YouTube', 'Upload MP4'] },
  { title: 'AI cari momen', tags: ['Whisper', 'Highlight score', 'Face tracking'] },
  { title: 'Edit & export', tags: ['Subtitle', 'Trim', '9:16 MP4'] },
];

const CLIPS: Array<{ title: string; tag: string }> = [
  { title: 'Cerita band pertama', tag: 'CONTOH 01' },
  { title: 'Momen ketawa bareng', tag: 'CONTOH 02' },
  { title: 'Hot take soal musik', tag: 'CONTOH 03' },
  { title: 'Plot twist di akhir', tag: 'CONTOH 04' },
];

const FEATURES: Feature[] = [
  { label: '04 · Silence cutter', title: 'Jeda kosong otomatis hilang', body: 'Tempo klip jadi rapat tanpa motong manual.' },
  { label: '05 · Trimmer', title: 'Potong presisi per milidetik', body: 'Geser in/out, lihat hasilnya langsung.' },
];

const PRESETS: SubtitlePreset[] = [
  { name: 'Karaoke glow', video: VIDEO.podcast, radius: 'lp-radius-a', variant: 'lp-sub-karaoke', text: <>Ini <b>gila</b> sih</> },
  { name: 'Kuning bold', video: VIDEO.gaming, radius: 'lp-radius-b', variant: 'lp-sub-yellow', text: <>Wait <b>what?</b></> },
  { name: 'Minimal', video: VIDEO.single, radius: 'lp-radius-c', variant: 'lp-sub-minimal', text: <span>Jadi gini <b>ceritanya</b>…</span> },
  { name: 'Pop highlight', video: VIDEO.dual, radius: 'lp-radius-a', variant: 'lp-sub-pop', text: <>No <b>way!</b></> },
];

const MODES: EngineModeCard[] = [
  {
    name: 'Mode Lokal',
    tag: 'SELF-HOSTED',
    headline: 'Gratis',
    features: [
      'Render native FFmpeg & OpenCV di perangkatmu',
      'Transkripsi Whisper lokal atau Gemini Audio',
      '5 mode framing kamera (Podcast, Dual, Single, Center, Gaming)',
      'Export 1080p MP4 hardsub tanpa watermark',
    ],
    cta: 'Buka Reef Studio',
  },
  {
    name: 'Mode Cloud API (BYOK)',
    tag: 'API KEY SENDIRI',
    headline: 'Sesuai kuota API',
    features: [
      'Pakai API key Google Gemini atau OpenAI milikmu sendiri',
      'Pilih model LLM highlight & transcriber langsung dari UI',
      'Semua preset subtitle & font CapCut termasuk upload font',
      'Bisa re-render, trim, dan edit VTT kapan saja',
    ],
    cta: 'Atur API di Studio',
    featured: true,
  },
];

const FAQS: Faq[] = [
  { q: 'Video apa saja yang bisa diproses?', a: 'Link YouTube publik atau file MP4/MOV dari perangkatmu. Podcast, vlog, stream, sampai webinar.' },
  { q: 'Subtitle-nya bisa bahasa Indonesia?', a: 'Bisa. Transkripsi otomatis mendukung Bahasa Indonesia dan Inggris, dan teksnya tetap bisa kamu edit.' },
  { q: 'Berapa lama prosesnya?', a: 'Tergantung durasi video dan spesifikasi perangkat atau provider API yang dipilih. Progresnya bisa dipantau per tahap.' },
  { q: 'Apakah ada watermark?', a: 'Tidak. Hasil export MP4 dari Reef Clipper bebas watermark.' },
];

/** Headline whose lines slide up once it scrolls into view. */
const RevealHeading: FC<{ lines: ReactNode[]; className: string; as?: 'h1' | 'h2' }> = ({ lines, className, as = 'h2' }) => {
  const ref = useRef<HTMLHeadingElement>(null);
  const [shown, setShown] = useState<boolean>(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setShown(true);
          io.disconnect();
        }
      },
      { threshold: 0.2 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const Tag = as;
  return (
    <Tag ref={ref} className={`lp-display ${className} ${shown ? 'lp-in' : ''}`}>
      {lines.map((line, i) => (
        <span className="lp-line" key={i}>
          <span>{line}</span>
        </span>
      ))}
    </Tag>
  );
};

const Accent: FC<{ children: ReactNode; gradient?: boolean }> = ({ children, gradient = false }) => (
  <span className={`lp-accent ${gradient ? 'lp-grad-text' : 'lp-violet'}`}>{children}</span>
);

const WindowChrome: FC<{ title: string }> = ({ title }) => (
  <div className="lp-chrome">
    <i style={{ background: '#FF5F57' }} />
    <i style={{ background: '#FEBC2E' }} />
    <i style={{ background: '#28C840' }} />
    <span>{title}</span>
  </div>
);

export const LandingPage: FC = () => {
  useEffect(() => {
    document.title = 'Reef Clipper | Satu video, sepuluh short siap viral';
    if (!document.querySelector(`link[href="${FONT_HREF}"]`)) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = FONT_HREF;
      document.head.appendChild(link);
    }
  }, []);

  return (
    <div className="lp-root">
      <nav className="lp-nav" aria-label="Navigasi utama">
        <a className="lp-logo" href="#top">
          <span className="lp-dot" aria-hidden="true" />
          Reef Clipper
        </a>
        <div className="lp-nav-links lp-label" style={{ color: '#fff' }}>
          <a href="#top">Beranda</a>
          <a href="#harga">Paket</a>
          <a href="#promo">Promo</a>
          <a href="#studio">Tur</a>
          <a href="#faq">FAQ</a>
        </div>
        <a className="lp-btn lp-btn-primary" href={APP_HREF} style={{ height: 44 }}>
          Buka Studio
        </a>
      </nav>

      <main>
        {/* Hero */}
        <header className="lp-wrap lp-hero" id="top">
          <div className="lp-glow" style={{ width: 520, height: 520, right: '2%', top: '22%' }} />
          <div style={{ position: 'relative', zIndex: 1 }}>
            <p className="lp-label" style={{ margin: '0 0 28px' }}>AI clipper · 9:16 · auto subtitle</p>
            <RevealHeading
              as="h1"
              className="lp-h1"
              lines={['Satu video.', <><Accent gradient>Sepuluh</Accent> short</>, 'siap viral.']}
            />
            <p style={{ maxWidth: '52ch', color: 'var(--lp-fg2)', fontSize: 19, margin: '32px 0 40px' }}>
              Tempel link YouTube atau upload video panjang. AI mencari momen paling nendang, nge-crop wajah ke 9:16, dan
              menempel subtitle gaya TikTok. Kamu tinggal posting.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
              <a className="lp-btn lp-btn-primary" href={APP_HREF}>Mulai clipping</a>
              <a className="lp-btn" href="#cara-kerja">&#9654;&nbsp; Lihat alur</a>
            </div>
            <div className="lp-mono" style={{ display: 'flex', flexWrap: 'wrap', gap: 28, marginTop: 48, fontSize: 12, color: 'var(--lp-fg2)', letterSpacing: '0.1em' }}>
              <span>YOUTUBE</span><span>TIKTOK</span><span>REELS</span><span>SHORTS</span>
            </div>
          </div>

          <div className="lp-hero-media">
            <div className="lp-surface" style={{ overflow: 'hidden' }}>
              <WindowChrome title="CONTOH_01 · 00:06" />
              <div style={{ padding: 14 }}>
                <LazyVideo src={VIDEO.podcast} autoPlay className="lp-frame">
                  <div className="lp-sub">Ini baru <b>namanya</b> musik</div>
                </LazyVideo>
              </div>
            </div>
            <div className="lp-float lp-glass lp-float-live">
              <b className="lp-mono" style={{ fontSize: 10, color: 'var(--lp-cyan)', letterSpacing: '0.15em' }}>DEMO</b>
              Auto-track speaker · 9:16
            </div>
            <div className="lp-float lp-glass lp-float-score">
              <span className="lp-score" style={{ border: 0, padding: 0 }}>HARDSUB</span>
              <span className="lp-mono" style={{ color: 'var(--lp-fg2)' }}>· 1080P MP4</span>
            </div>
          </div>

          <svg className="lp-spin" viewBox="0 0 120 120" aria-hidden="true">
            <defs>
              <path id="lp-circle" d="M60,60 m-46,0 a46,46 0 1,1 92,0 a46,46 0 1,1 -92,0" />
            </defs>
            <text fontFamily="JetBrains Mono, monospace" fontSize="9" fontWeight="700" letterSpacing="3" fill="#94A3B8">
              <textPath href="#lp-circle">SCROLL DOWN • SCROLL DOWN • SCROLL DOWN •</textPath>
            </text>
            <text x="60" y="66" textAnchor="middle" fill="#F8FAFC" fontSize="18">↓</text>
          </svg>
        </header>

        {/* Marquee */}
        <div className="lp-marquee" aria-hidden="true">
          <div className="lp-track"><span>Paste · Clip · Caption · Post ·</span><span>Paste · Clip · Caption · Post ·</span></div>
          <div className="lp-track lp-track-rev"><span>FYP · Hook · Viral · Repeat ·</span><span>FYP · Hook · Viral · Repeat ·</span></div>
        </div>

        {/* Before → after */}
        <section className="lp-wrap lp-section">
          <p className="lp-label">Before → after</p>
          <RevealHeading className="lp-h2" lines={['Dua jam ngobrol.', <>Delapan <Accent>klip</Accent> jadi.</>]} />
          <div className="lp-ba">
            <div className="lp-surface" style={{ overflow: 'hidden' }}>
              <WindowChrome title="PODCAST_EP12.MP4" />
              <LazyVideo src={VIDEO.wide} autoPlay className="" />
              <div style={{ padding: 14 }}>
                <div className="lp-timeline">
                  <i style={{ left: '8%', width: '6%' }} />
                  <i style={{ left: '23%', width: '4%' }} />
                  <i style={{ left: '41%', width: '7%' }} />
                  <i style={{ left: '62%', width: '5%' }} />
                  <i style={{ left: '84%', width: '6%' }} />
                </div>
                <p className="lp-label" style={{ margin: '12px 0 0', fontSize: 11 }}>Contoh input · 16:9 lanskap</p>
              </div>
            </div>
            <div className="lp-ba-arrow lp-display" style={{ fontSize: 64, color: 'var(--lp-fg2)' }} aria-hidden="true">→</div>
            <div>
              <div className="lp-fan">
                <LazyVideo src={VIDEO.gaming} className="lp-frame" />
                <LazyVideo src={VIDEO.podcast} className="lp-frame">
                  <div className="lp-sub lp-sub-sm">Uh-<b>oh!</b></div>
                </LazyVideo>
                <LazyVideo src={VIDEO.single} className="lp-frame" />
              </div>
              <p className="lp-label" style={{ textAlign: 'center', margin: '20px 0 0', fontSize: 11 }}>Contoh output · 1–5 klip · 9:16 vertikal</p>
            </div>
          </div>
        </section>

        {/* How it works */}
        <section className="lp-wrap lp-section" id="cara-kerja" style={{ paddingTop: 40 }}>
          <p className="lp-label">Cara kerja</p>
          <RevealHeading className="lp-h2" lines={['Tiga langkah.', <>Nol <Accent>ribet</Accent>.</>]} />
          <ol className="lp-steps" style={{ listStyle: 'none', padding: 0 }}>
            {STEPS.map((step, i) => (
              <li className="lp-step" key={step.title}>
                <span className="lp-mono lp-violet" style={{ fontSize: 18 }}>[{String(i + 1).padStart(2, '0')}]</span>
                <span className="lp-display">{step.title}</span>
                <div className="lp-tags">
                  {step.tags.map((tag) => <span className="lp-tag" key={tag}>{tag}</span>)}
                </div>
                <span className="lp-step-arrow lp-display" style={{ fontSize: 44 }} aria-hidden="true">↗</span>
              </li>
            ))}
          </ol>
        </section>

        {/* Features bento */}
        <section className="lp-wrap lp-section" id="fitur" style={{ paddingTop: 40 }}>
          <p className="lp-label">Fitur</p>
          <RevealHeading className="lp-h2" lines={['Studio lengkap', <>di satu <Accent>tab</Accent>.</>]} />
          <div className="lp-bento">
            <article className="lp-tile lp-surface lp-tile-tall">
              <span className="lp-label">01 · Highlight AI</span>
              <h3>AI tahu bagian mana yang bikin orang berhenti scroll</h3>
              <p>Setiap klip diberi urutan prioritas dan hook dari transkrip videomu.</p>
              <ul className="lp-cliplist" style={{ listStyle: 'none', padding: 0, margin: '24px 0 0' }}>
                {CLIPS.map((clip, i) => (
                  <li key={clip.title} className={i === 0 ? 'is-selected' : ''}>
                    <span className="lp-mono" style={{ color: 'var(--lp-fg2)' }}>[{String(i + 1).padStart(2, '0')}]</span>
                    <span>{clip.title}</span>
                    <span className="lp-score">{clip.tag}</span>
                  </li>
                ))}
              </ul>
            </article>
            <article className="lp-tile lp-surface">
              <span className="lp-label">02 · Auto framing</span>
              <h3>Wajah selalu di tengah</h3>
              <p>Face tracking menjaga subjek tetap di frame 9:16.</p>
              <LazyVideo src={VIDEO.wide} className="" >
                <div style={{ position: 'absolute', left: '40%', top: '12%', width: '22%', height: '62%', border: '2px solid var(--lp-cyan)', borderRadius: 6 }}>
                  <span className="lp-mono" style={{ position: 'absolute', top: -20, left: 0, fontSize: 10, color: 'var(--lp-cyan)' }}>FACE LOCK</span>
                </div>
              </LazyVideo>
            </article>
            <article className="lp-tile lp-surface">
              <span className="lp-label">03 · Subtitle</span>
              <h3>Subtitle gaya TikTok</h3>
              <p>Font tebal, outline hitam, kata aktif menyala.</p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 'auto' }}>
                <span className="lp-chip is-on">Karaoke glow</span>
                <span className="lp-chip">Kuning bold</span>
                <span className="lp-chip">Minimal</span>
                <span className="lp-chip">Bawah</span>
              </div>
            </article>
            {FEATURES.map((f, i) => (
              <article className="lp-tile lp-surface" key={f.label}>
                <span className="lp-label">{f.label}</span>
                <h3>{f.title}</h3>
                <p>{f.body}</p>
                {i === 0 ? (
                  <p className="lp-mono" style={{ marginTop: 'auto', fontSize: 12 }}>Potong jeda hening otomatis</p>
                ) : (
                  <div style={{ marginTop: 'auto' }}>
                    <div className="lp-timeline"><i style={{ left: '22%', width: '46%', borderLeftColor: 'var(--lp-cyan)' }} /></div>
                    <div className="lp-mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--lp-fg2)', marginTop: 8 }}>
                      <span>IN 00:08.4</span><span>OUT 00:28.0</span>
                    </div>
                  </div>
                )}
              </article>
            ))}
          </div>
        </section>

        {/* Subtitle showcase */}
        <section className="lp-wrap lp-section" style={{ paddingTop: 40 }}>
          <p className="lp-label">Gaya subtitle · hover untuk play</p>
          <RevealHeading className="lp-h2" lines={['Pilih gaya,', <>bukan <Accent>template</Accent>.</>]} />
          <div className="lp-showcase">
            {PRESETS.map((preset, i) => (
              <figure key={preset.name} style={{ margin: 0 }}>
                <LazyVideo src={preset.video} className={`lp-frame ${preset.radius}`}>
                  <div className={`lp-sub ${preset.variant}`}>{preset.text}</div>
                </LazyVideo>
                <figcaption className="lp-label" style={{ marginTop: 10, fontSize: 11 }}>
                  {String(i + 1).padStart(2, '0')} · {preset.name}
                </figcaption>
              </figure>
            ))}
          </div>
        </section>

        {/* Specs (verifiable capabilities only) */}
        <div className="lp-wrap">
          <div className="lp-stats">
            <div><p className="lp-display lp-grad-text">5</p><p className="lp-label" style={{ margin: '12px 0 0' }}>Mode framing kamera</p></div>
            <div><p className="lp-display">9:16</p><p className="lp-label" style={{ margin: '12px 0 0' }}>Auto framing vertikal</p></div>
            <div><p className="lp-display">1080p</p><p className="lp-label" style={{ margin: '12px 0 0' }}>Export MP4 hardsub</p></div>
            <div><p className="lp-display">ID · EN</p><p className="lp-label" style={{ margin: '12px 0 0' }}>Transkripsi otomatis</p></div>
          </div>
        </div>

        <MenuSection />

        <PromoSection />

        <TourSection />

        {/* Engine modes (honest 2-mode comparison, no fabricated SaaS tiers) */}
        <section className="lp-section lp-pricing" id="mode">
          <div className="lp-glow" style={{ width: 700, height: 500, left: '50%', top: '40%', marginLeft: -350 }} />
          <div className="lp-wrap" style={{ position: 'relative', textAlign: 'center' }}>
            <p className="lp-label">Mode Engine</p>
            <h2 className="lp-display lp-h2">Jalan lokal atau <Accent>BYOK</Accent>.</h2>
            <div className="lp-prices">
              {MODES.map((plan) => (
                <div key={plan.name} className={`lp-price lp-surface ${plan.featured ? 'lp-price-pro' : ''}`}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                    <span className="lp-label" style={plan.featured ? { color: 'var(--lp-fg)' } : undefined}>{plan.name}</span>
                    <span className="lp-score">{plan.tag}</span>
                  </div>
                  <p className="lp-display" style={{ fontSize: 36, margin: 0 }}>
                    {plan.headline}
                  </p>
                  <ul style={{ flex: 1 }}>{plan.features.map((f) => <li key={f}>{f}</li>)}</ul>
                  <a className={`lp-btn ${plan.featured ? 'lp-btn-primary' : ''}`} href={APP_HREF}>{plan.cta}</a>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section className="lp-wrap lp-section lp-faq" id="faq" style={{ maxWidth: '60rem' }}>
          <p className="lp-label">FAQ</p>
          <h2 className="lp-display lp-h2" style={{ margin: '20px 0 40px' }}>Ada <Accent>pertanyaan</Accent>?</h2>
          {FAQS.map((faq, i) => (
            <details key={faq.q} open={i === 0}>
              <summary>{faq.q}<b aria-hidden="true">+</b></summary>
              <p>{faq.a}</p>
            </details>
          ))}
        </section>

        {/* Final CTA */}
        <section className="lp-section" style={{ textAlign: 'center', overflow: 'hidden', padding: '160px 0' }}>
          <div className="lp-glow" style={{ width: 600, height: 400, left: '50%', top: '30%', marginLeft: -300 }} />
          <p className="lp-label" style={{ position: 'relative' }}>Giliran kamu</p>
          <RevealHeading className="lp-h-final" lines={[<>Siap <Accent gradient>FYP</Accent>?</>]} />
          <a className="lp-btn lp-btn-primary" href={APP_HREF} style={{ position: 'relative', height: 64, padding: '0 40px', fontSize: 15, marginTop: 48 }}>
            Buka Reef Studio
          </a>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-wrap lp-footer-grid">
          <div>
            <a className="lp-logo" href="#top" style={{ mixBlendMode: 'normal' }}>
              <span className="lp-dot" aria-hidden="true" />
              Reef Clipper
            </a>
            <p style={{ color: 'var(--lp-fg2)', maxWidth: '36ch', fontSize: 15 }}>Studio AI untuk mengubah video panjang jadi short vertikal lengkap dengan subtitle.</p>
          </div>
          <div>
            <p className="lp-label">Navigasi</p>
            <a href="#fitur">Fitur</a>
            <a href="#cara-kerja">Cara kerja</a>
            <a href="#harga">Paket &amp; harga</a>
            <a href="#promo">Promo</a>
            <a href="#studio">Tur Studio</a>
            <a href="#mode">Mode Engine</a>
            <a href="#faq">FAQ</a>
            <a href={APP_HREF}>Buka Studio</a>
          </div>
        </div>
        <div className="lp-wrap lp-mono" style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16, marginTop: 48, paddingTop: 24, borderTop: '1px solid var(--lp-border)', fontSize: 12, color: 'var(--lp-fg2)' }}>
          <span>© 2026 REEF CLIPPER</span>
          <span>Website dibuat dengan bantuan AI</span>
          <span>STUDIO VIDEO CLIPPER</span>
        </div>
      </footer>
      <ChatWidget />
    </div>
  );
};

export default LandingPage;
