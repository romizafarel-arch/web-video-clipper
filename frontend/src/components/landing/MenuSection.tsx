import { useState } from 'react';
import type { FC } from 'react';
import { isPromo, useMenu } from './useMenu';
import type { MenuItem } from './useMenu';

const SEMUA = 'Semua';

const rupiah = (n: number): string => `Rp${n.toLocaleString('id-ID')}`;

export const MenuCard: FC<{ item: MenuItem }> = ({ item }) => {
  const habis = item.tersedia === 'tidak';
  return (
    <article className={`lp-surface lp-menu-card ${habis ? 'is-out' : ''}`}>
      {item.gambar?.startsWith('https://') ? (
        <img className="lp-menu-img" src={item.gambar} alt={item.nama} loading="lazy" />
      ) : (
        <div className="lp-menu-img lp-menu-ph lp-mono" aria-hidden="true">{item.kode}</div>
      )}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <span className="lp-label" style={{ fontSize: 11 }}>{item.kategori}</span>
        {habis && <span className="lp-score">SEDANG HABIS</span>}
      </div>
      <h3 className="lp-menu-name">{item.nama}</h3>
      <p className="lp-menu-desc">{item.deskripsi}</p>
      <p className="lp-display lp-menu-price">{rupiah(item.harga)}</p>
    </article>
  );
};

export const MenuSection: FC = () => {
  const { items: semuaItem, status } = useMenu();
  const [kategori, setKategori] = useState<string>(SEMUA);

  // Item kategori "Promo" tampil di bagian Promo, bukan di sini.
  const items = semuaItem.filter((i) => !isPromo(i));
  const kategoriList = [SEMUA, ...Array.from(new Set(items.map((i) => i.kategori).filter(Boolean)))];
  const tampil = kategori === SEMUA ? items : items.filter((i) => i.kategori === kategori);

  return (
    <section className="lp-wrap lp-section" id="harga" style={{ paddingTop: 40 }}>
      <p className="lp-label">Paket &amp; harga</p>
      <h2 className="lp-display lp-h2">
        Pilih paket, <span className="lp-accent lp-violet">bayar</span> sesuai kebutuhan.
      </h2>

      {status === 'loading' && <p className="lp-menu-note">Memuat daftar paket…</p>}
      {status === 'error' && (
        <p className="lp-menu-note">Daftar paket belum bisa dimuat. Coba muat ulang halaman, atau tanyakan lewat chat di pojok kanan bawah.</p>
      )}

      {status === 'ok' && (
        <>
          <div className="lp-menu-filter" role="group" aria-label="Filter kategori">
            {kategoriList.map((k) => (
              <button
                key={k}
                type="button"
                className={`lp-chip ${k === kategori ? 'is-on' : ''}`}
                aria-pressed={k === kategori}
                onClick={() => setKategori(k)}
              >
                {k}
              </button>
            ))}
          </div>
          <div className="lp-menu-grid">
            {tampil.map((item) => (
              <MenuCard key={item.kode || item.nama} item={item} />
            ))}
          </div>
        </>
      )}
    </section>
  );
};
