import type { FC } from 'react';
import { MenuCard } from './MenuSection';
import { isPromo, useMenu } from './useMenu';

export const PromoSection: FC = () => {
  const { items, status } = useMenu();
  const promo = items.filter(isPromo);

  return (
    <section className="lp-wrap lp-section" id="promo" style={{ paddingTop: 40 }}>
      <p className="lp-label">Promo</p>
      <h2 className="lp-display lp-h2">
        Penawaran <span className="lp-accent lp-violet">terbaru</span>.
      </h2>

      {status === 'loading' && <p className="lp-menu-note">Memuat promo…</p>}
      {status === 'error' && (
        <p className="lp-menu-note">Promo belum bisa dimuat. Coba muat ulang halaman, atau tanyakan lewat chat di pojok kanan bawah.</p>
      )}
      {status === 'ok' && promo.length === 0 && (
        <p className="lp-menu-note">
          Belum ada promo aktif saat ini. Promo baru muncul di sini otomatis, atau tanyakan admin lewat chat di pojok kanan bawah.
        </p>
      )}
      {status === 'ok' && promo.length > 0 && (
        <div className="lp-menu-grid" style={{ marginTop: 32 }}>
          {promo.map((item) => (
            <MenuCard key={item.kode || item.nama} item={item} />
          ))}
        </div>
      )}
    </section>
  );
};
