import { useEffect, useState } from 'react';

export interface MenuItem {
  kode: string;
  nama: string;
  kategori: string;
  harga: number;
  deskripsi: string;
  tersedia: string;
  gambar?: string;
}

export type MenuStatus = 'loading' | 'ok' | 'error';

// Web app URL Apps Script (berakhiran /exec). Kosong = bagian menu menampilkan pesan, bukan data.
const MENU_URL: string = (import.meta.env.VITE_MENU_URL as string | undefined) ?? '';

export const PROMO_KATEGORI = 'promo';
export const isPromo = (item: MenuItem): boolean => item.kategori.trim().toLowerCase() === PROMO_KATEGORI;

// Satu permintaan dipakai bersama oleh bagian Paket dan Promo.
let cache: Promise<MenuItem[]> | null = null;

const loadMenu = (): Promise<MenuItem[]> => {
  if (!MENU_URL) return Promise.reject(new Error('VITE_MENU_URL kosong'));
  // Penanda waktu mencegah data lama dari cache browser.
  return fetch(`${MENU_URL}?t=${Date.now()}`)
    .then((res) => res.json())
    .then((data: unknown) => {
      if (!Array.isArray(data)) throw new Error('Format data tidak dikenal');
      return data as MenuItem[];
    });
};

export const useMenu = (): { items: MenuItem[]; status: MenuStatus } => {
  const [items, setItems] = useState<MenuItem[]>([]);
  const [status, setStatus] = useState<MenuStatus>('loading');

  useEffect(() => {
    cache ??= loadMenu();
    cache
      .then((data) => {
        setItems(data);
        setStatus('ok');
      })
      .catch(() => {
        cache = null;
        setStatus('error');
      });
  }, []);

  return { items, status };
};
