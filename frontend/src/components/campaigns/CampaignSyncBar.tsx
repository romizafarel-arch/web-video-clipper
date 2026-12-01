import type { FC } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Globe,
  Info,
  Link2,
  LogIn,
  RefreshCw,
  X,
} from 'lucide-react';
import type {
  CampaignSyncPlatformInfo,
  CampaignSyncResult,
  CampaignSyncStatusResponse,
  SyncPlatformId,
} from '../../types';
import { Button } from '../ui/button';
import { Input } from '../ui/input';

interface CampaignSyncBarProps {
  syncPlatform: SyncPlatformId;
  onChangePlatform: (platform: SyncPlatformId) => void;
  syncUrlOverride: string;
  onChangeSyncUrlOverride: (url: string) => void;
  showSyncUrlInput: boolean;
  onToggleSyncUrlInput: () => void;
  syncStatus: CampaignSyncStatusResponse | null;
  isLoadingSyncStatus: boolean;
  syncStatusError: string | null;
  isOpeningLogin: boolean;
  isWaitingLoginClose: boolean;
  isSyncing: boolean;
  lastSyncResult: CampaignSyncResult | null;
  onDismissResult: () => void;
  selectedSyncPlatformInfo: CampaignSyncPlatformInfo;
  onOpenSyncLogin: () => void;
  onRunSyncNow: () => void;
  onCopyInstallHint: () => void;
}

export const CampaignSyncBar: FC<CampaignSyncBarProps> = ({
  syncPlatform,
  onChangePlatform,
  syncUrlOverride,
  onChangeSyncUrlOverride,
  showSyncUrlInput,
  onToggleSyncUrlInput,
  syncStatus,
  isLoadingSyncStatus,
  syncStatusError,
  isOpeningLogin,
  isWaitingLoginClose,
  isSyncing,
  lastSyncResult,
  onDismissResult,
  selectedSyncPlatformInfo,
  onOpenSyncLogin,
  onRunSyncNow,
  onCopyInstallHint,
}) => {
  const isDiscordMode = syncPlatform === 'discord';
  const urlInputVisible = showSyncUrlInput || isDiscordMode;

  return (
    <div
      aria-label="Sync Campaign dari Browser Lokal"
      className="rounded-2xl border border-white/[0.1] bg-[#12121A] p-4 space-y-3"
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Globe className="w-4 h-4 text-zinc-300 shrink-0" aria-hidden="true" />
            <h2 className="text-sm font-bold text-zinc-100">Sync Platform &amp; Discord (Read-Only)</h2>
            {isLoadingSyncStatus ? (
              <span className="text-xs text-zinc-300">Memeriksa profil lokal...</span>
            ) : syncStatusError ? (
              <span className="text-xs font-medium text-rose-200">Status sync gagal dimuat</span>
            ) : syncStatus && !syncStatus.playwright_installed ? (
              <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-950/70 px-2 py-0.5 text-xs font-semibold text-amber-100">
                <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                Playwright belum terpasang
              </span>
            ) : syncStatus?.login_browser_open || isWaitingLoginClose ? (
              <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-950/70 px-2 py-0.5 text-xs font-semibold text-amber-100">
                <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                Browser login terbuka: login lalu tutup jendela untuk auto-sync
              </span>
            ) : syncStatus?.profile_exists ? (
              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-950/70 px-2 py-0.5 text-xs font-semibold text-emerald-100">
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                Profil sesi tersimpan
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-xs font-medium text-zinc-300">
                Belum ada sesi login
              </span>
            )}
            <details className="sm:relative">
              <summary
                aria-label="Info profil sync"
                className="list-none min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 [&::-webkit-details-marker]:hidden"
              >
                <Info className="w-4 h-4" aria-hidden="true" />
              </summary>
              <p className="mt-1 w-full sm:w-72 sm:absolute sm:left-0 sm:top-full z-20 rounded-xl border border-white/10 bg-[#151520] p-3 text-xs text-zinc-300 shadow-xl">
                Profil Chromium lokal tersimpan di <code className="text-zinc-200">backend/.playwright_profile/</code>. Sync Motion Klip/TernakKlip otomatis mengintip halaman detail (maks 8 kartu) untuk menarik link Discord &amp; VOD. Mode Discord membaca channel saat Anda klik Sync.
              </p>
            </details>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <label htmlFor="sync-platform-select" className="sr-only">
              Pilih platform sync
            </label>
            <select
              id="sync-platform-select"
              value={syncPlatform}
              onChange={(e) => onChangePlatform(e.target.value as SyncPlatformId)}
              disabled={isSyncing || isOpeningLogin}
              className="min-h-[44px] h-11 w-full sm:w-auto rounded-xl border border-white/15 bg-zinc-900 px-3 text-xs sm:text-sm font-medium text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
            >
              <option value="motion_klip">Motion Klip</option>
              <option value="ternakklip">TernakKlip</option>
              <option value="discord">Discord Web (Channel AI)</option>
            </select>

            {!isDiscordMode && (
              <Button
                type="button"
                variant="outline"
                onClick={onToggleSyncUrlInput}
                aria-expanded={showSyncUrlInput}
                aria-controls="sync-url-override-panel"
                className="min-h-[44px] h-11 px-3 rounded-xl border-white/15 bg-zinc-900 text-zinc-200 hover:bg-zinc-800 hover:text-white gap-1.5 text-xs font-semibold cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
              >
                <Link2 className="w-4 h-4" aria-hidden="true" />
                <span>URL</span>
              </Button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={onOpenSyncLogin}
              disabled={isOpeningLogin || isSyncing}
              className="min-h-[44px] h-11 flex-1 sm:flex-initial px-3.5 rounded-xl border-white/15 bg-zinc-900 text-zinc-100 hover:bg-zinc-800 hover:text-white gap-2 text-xs sm:text-sm font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
            >
              <LogIn className="w-4 h-4" aria-hidden="true" />
              <span>{isOpeningLogin ? 'Membuka...' : 'Login Browser'}</span>
            </Button>

            <Button
              type="button"
              onClick={onRunSyncNow}
              disabled={isSyncing || isOpeningLogin}
              className="min-h-[44px] h-11 flex-1 sm:flex-initial px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white gap-2 text-xs sm:text-sm font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300"
            >
              <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{isSyncing ? 'Menyinkronkan...' : isDiscordMode ? 'Ambil Brief AI' : 'Sync Now'}</span>
            </Button>
          </div>
        </div>
      </div>

      {urlInputVisible && (
        <div
          id="sync-url-override-panel"
          className="flex flex-col sm:flex-row sm:items-center gap-2 pt-2 border-t border-white/[0.08]"
        >
          <label htmlFor="sync-url-override" className="text-xs font-medium text-zinc-300 shrink-0">
            {isDiscordMode ? 'URL channel/pesan Discord:' : 'URL halaman campaign (opsional):'}
          </label>
          <Input
            id="sync-url-override"
            type="url"
            value={syncUrlOverride}
            onChange={(e) => onChangeSyncUrlOverride(e.target.value)}
            placeholder={
              isDiscordMode
                ? 'https://discord.com/channels/SERVER_ID/CHANNEL_ID'
                : selectedSyncPlatformInfo.default_url
            }
            className="min-h-[44px] h-11 bg-zinc-950 border-white/15 text-zinc-100 placeholder:text-zinc-400 text-xs sm:text-sm font-mono"
          />
        </div>
      )}

      {syncStatus && !syncStatus.playwright_installed && (
        <div
          role="status"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-950/40 px-3 py-2.5 text-xs text-amber-100"
        >
          <div className="min-w-0 space-y-1">
            <p className="font-semibold">
              Dependensi sync browser belum dipasang. Smart Paste manual tetap bisa dipakai langsung.
            </p>
            <code className="block break-all rounded bg-zinc-950/80 px-2 py-1 text-[11px] text-amber-200">
              {syncStatus.install_hint}
            </code>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={onCopyInstallHint}
            className="min-h-[44px] h-11 px-3 rounded-lg border-amber-400/40 bg-zinc-950/70 text-amber-100 hover:bg-amber-900/50 gap-1.5 text-xs font-semibold shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
          >
            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Salin Perintah</span>
          </Button>
        </div>
      )}

      {isSyncing && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-white/10 bg-zinc-900/80 px-3 py-2 text-xs text-zinc-200"
        >
          {isDiscordMode
            ? 'Membuka channel Discord via profil lokal dan mengekstrak brief dengan AI...'
            : `Membuka ${selectedSyncPlatformInfo.label} lewat profil lokal dan membaca daftar serta detail campaign...`}
        </div>
      )}

      {!isSyncing && lastSyncResult && (
        <div
          role="status"
          aria-live="polite"
          className={`flex items-start justify-between gap-3 rounded-xl border px-3 py-2.5 text-xs ${
            lastSyncResult.status === 'ok'
              ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-100'
              : lastSyncResult.status === 'login_required' ||
                  lastSyncResult.status === 'blocked_challenge' ||
                  lastSyncResult.status === 'busy' ||
                  lastSyncResult.status === 'empty'
                ? 'border-amber-500/40 bg-amber-950/40 text-amber-100'
                : 'border-rose-500/40 bg-rose-950/40 text-rose-100'
          }`}
        >
          <div className="min-w-0 space-y-0.5">
            <p className="font-semibold">{lastSyncResult.message}</p>
            {lastSyncResult.status === 'ok' && (
              <p className="text-[11px] opacity-90">
                Mode ekstraksi: {lastSyncResult.extraction_mode === 'llm_fallback' ? 'AI Extractor' : 'Selector DOM'} | Total masuk: {lastSyncResult.synced_count} ({lastSyncResult.created_count} baru, {lastSyncResult.updated_count} diperbarui).
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onDismissResult}
            aria-label="Tutup pesan status sync"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg hover:bg-white/10 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
};
