import type { FC } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Globe,
  Link2,
  LogIn,
  MessageSquare,
  RefreshCw,
  Square,
  X,
} from 'lucide-react';
import type {
  CampaignSyncPlatformInfo,
  CampaignSyncResult,
  CampaignSyncStatusResponse,
  SyncPlatformId,
  SyncSessionState,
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
  isCancellingLogin: boolean;
  isWaitingLoginClose: boolean;
  isSyncing: boolean;
  lastSyncResult: CampaignSyncResult | null;
  onDismissResult: () => void;
  selectedSyncPlatformInfo: CampaignSyncPlatformInfo;
  onOpenSyncLogin: () => void;
  onCancelSyncLogin: () => void;
  onRunSyncNow: () => void;
  onCopyInstallHint: () => void;
}

const FALLBACK_PLATFORMS: ReadonlyArray<CampaignSyncPlatformInfo> = [
  { id: 'motion_klip', label: 'Motion Klip', default_url: 'https://www.motionklip.online/explore', session_state: 'unverified' },
  { id: 'ternakklip', label: 'TernakKlip', default_url: 'https://app.ternakklip.com', session_state: 'unverified' },
  { id: 'discord', label: 'Discord Web', default_url: 'https://discord.com/app', session_state: 'unverified' },
];

const PLATFORM_HINT: Record<SyncPlatformId, string> = {
  motion_klip: 'Tarik daftar campaign & link VOD dari halaman explore',
  ternakklip: 'Tarik campaign aktif dari dashboard TernakKlip',
  discord: 'Baca brief & link VOD langsung dari channel Discord',
};

function formatShortTime(iso?: string | null): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffMin = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (diffMin < 1) return 'baru saja';
  if (diffMin < 60) return `${diffMin}m lalu`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24) return `${diffH}j lalu`;
  return new Date(ts).toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
}

function sessionMeta(state: SyncSessionState | undefined): {
  label: string;
  badgeClass: string;
} {
  if (state === 'connected') {
    return {
      label: 'Tersambung',
      badgeClass: 'border-emerald-500/40 bg-emerald-950/70 text-emerald-200',
    };
  }
  if (state === 'needs_login') {
    return {
      label: 'Perlu Login',
      badgeClass: 'border-amber-500/40 bg-amber-950/70 text-amber-200',
    };
  }
  return {
    label: 'Belum Dicek',
    badgeClass: 'border-zinc-700 bg-zinc-900 text-zinc-300',
  };
}

function progressPercent(stage: string, cur: number, total: number): number {
  if (stage === 'opening_browser') return 18;
  if (stage === 'reading_list') return 40;
  if (stage === 'enriching_details') {
    if (total > 0) return Math.min(88, 45 + Math.round((cur / total) * 43));
    return 65;
  }
  if (stage === 'saving') return 94;
  return 25;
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
  isCancellingLogin,
  isWaitingLoginClose,
  isSyncing,
  lastSyncResult,
  onDismissResult,
  selectedSyncPlatformInfo,
  onOpenSyncLogin,
  onCancelSyncLogin,
  onRunSyncNow,
  onCopyInstallHint,
}) => {
  const platforms = syncStatus?.platforms?.length ? syncStatus.platforms : FALLBACK_PLATFORMS;
  const activeInfo =
    platforms.find((p) => p.id === syncPlatform) || selectedSyncPlatformInfo;
  const activeState: SyncSessionState = activeInfo.session_state || 'unverified';
  const isDiscordMode = syncPlatform === 'discord';
  const urlInputVisible = showSyncUrlInput || isDiscordMode;
  const loginOpen = Boolean(syncStatus?.login_browser_open || isWaitingLoginClose);
  const needsLoginFirst = activeState === 'needs_login';
  const liveProgress = syncStatus?.sync_progress;
  const pct = isSyncing
    ? progressPercent(
        liveProgress?.stage || 'opening_browser',
        liveProgress?.detail_current || 0,
        liveProgress?.detail_total || 0
      )
    : 0;

  return (
    <section
      aria-label="Sumber Sync Campaign"
      className="rounded-2xl border border-white/[0.1] bg-[#12121A] p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="space-y-0.5">
          <h2 className="font-headline text-sm sm:text-base font-bold text-zinc-100">
            Tarik Campaign via Browser Lokal
          </h2>
          <p className="text-xs text-zinc-400">
            Pilih sumber di bawah. Login sekali di jendela Chromium, lalu klik Tarik Campaign kapan saja.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isLoadingSyncStatus ? (
            <span className="text-xs font-mono text-zinc-400">Memeriksa sesi...</span>
          ) : syncStatusError ? (
            <span className="text-xs font-medium text-rose-300">Gagal cek status sync</span>
          ) : syncStatus && !syncStatus.playwright_installed ? (
            <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-950/70 px-2.5 py-1 text-xs font-semibold text-amber-100">
              <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
              Playwright belum terpasang
            </span>
          ) : (
            <span className="font-mono text-[11px] text-zinc-400">
              Mode Read-Only · Profil Lokal
            </span>
          )}
        </div>
      </div>

      {/* 3 Visual Source Cards */}
      <div
        role="group"
        aria-label="Pilih sumber platform campaign"
        className="grid grid-cols-1 sm:grid-cols-3 gap-2.5"
      >
        {platforms.map((p) => {
          const selected = p.id === syncPlatform;
          const meta = sessionMeta(p.session_state);
          const syncedTime = formatShortTime(p.last_sync_at);
          const Icon = p.id === 'discord' ? MessageSquare : Globe;
          return (
            <button
              key={p.id}
              type="button"
              aria-pressed={selected}
              disabled={isSyncing || isOpeningLogin}
              onClick={() => onChangePlatform(p.id)}
              className={`min-h-[68px] text-left rounded-xl border p-3 transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
                selected
                  ? 'border-violet-500 bg-[#171528]'
                  : 'border-white/[0.08] bg-[#060609] hover:border-white/20 hover:bg-zinc-900/70'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs sm:text-sm font-bold text-zinc-100">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${selected ? 'text-violet-400' : 'text-zinc-400'}`}
                    aria-hidden="true"
                  />
                  {p.label}
                </span>
                <span
                  className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold ${meta.badgeClass}`}
                >
                  {meta.label}
                </span>
              </div>
              <p className="mt-1.5 text-[11px] text-zinc-400 line-clamp-1">
                {syncedTime && (p.last_synced_count || 0) > 0
                  ? `Terakhir ${p.last_synced_count} campaign · ${syncedTime}`
                  : PLATFORM_HINT[p.id]}
              </p>
            </button>
          );
        })}
      </div>

      {/* Guided 2-Step Action Strip */}
      <div className="rounded-xl border border-white/[0.08] bg-[#060609] p-3.5 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md font-mono text-xs font-bold ${
                  needsLoginFirst
                    ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                    : 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40'
                }`}
              >
                {activeState === 'connected' ? <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" /> : '1'}
              </span>
              <span className="text-xs text-zinc-200">
                {loginOpen
                  ? 'Login di jendela Chromium yang terbuka, lalu tutup jendelanya untuk auto-sync.'
                  : needsLoginFirst
                    ? `Login dulu ke ${activeInfo.label} lewat tombol Login Browser.`
                    : `Sesi ${activeInfo.label} siap. Langsung tarik data atau ganti URL sumber.`}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!isDiscordMode && (
              <Button
                type="button"
                variant="outline"
                onClick={onToggleSyncUrlInput}
                aria-expanded={showSyncUrlInput}
                aria-controls="sync-url-override-panel"
                className="min-h-[44px] h-11 px-3 rounded-xl border-white/15 bg-zinc-900 text-zinc-200 hover:bg-zinc-800 hover:text-white gap-1.5 text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
              >
                <Link2 className="w-4 h-4" aria-hidden="true" />
                <span>{showSyncUrlInput ? 'Tutup URL' : 'Atur URL'}</span>
              </Button>
            )}

            {loginOpen ? (
              <Button
                type="button"
                variant="outline"
                onClick={onCancelSyncLogin}
                disabled={isCancellingLogin}
                className="min-h-[44px] h-11 px-3.5 rounded-xl border-amber-500/50 bg-amber-950/60 text-amber-100 hover:bg-amber-900/70 gap-2 text-xs sm:text-sm font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
              >
                <Square className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isCancellingLogin ? 'Menutup...' : 'Tutup & Batalkan Login'}</span>
              </Button>
            ) : (
              <Button
                type="button"
                variant={needsLoginFirst ? 'default' : 'outline'}
                onClick={onOpenSyncLogin}
                disabled={isOpeningLogin || isSyncing || syncStatus?.playwright_installed === false}
                className={`min-h-[44px] h-11 px-3.5 rounded-xl gap-2 text-xs sm:text-sm font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
                  needsLoginFirst
                    ? 'bg-violet-600 hover:bg-violet-500 text-white'
                    : 'border-white/15 bg-zinc-900 text-zinc-100 hover:bg-zinc-800 hover:text-white'
                }`}
              >
                <LogIn className="w-4 h-4" aria-hidden="true" />
                <span>{isOpeningLogin ? 'Membuka...' : '1. Login Browser'}</span>
              </Button>
            )}

            <Button
              type="button"
              onClick={onRunSyncNow}
              disabled={isSyncing || isOpeningLogin || loginOpen || syncStatus?.playwright_installed === false}
              className={`min-h-[44px] h-11 px-4 rounded-xl gap-2 text-xs sm:text-sm font-bold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 ${
                needsLoginFirst
                  ? 'border border-white/15 bg-zinc-900 text-zinc-100 hover:bg-zinc-800'
                  : 'bg-violet-600 hover:bg-violet-500 text-white'
              }`}
            >
              <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>
                {isSyncing
                  ? 'Menyinkronkan...'
                  : isDiscordMode
                    ? '2. Ambil Brief AI'
                    : '2. Tarik Campaign'}
              </span>
            </Button>
          </div>
        </div>

        {urlInputVisible && (
          <div
            id="sync-url-override-panel"
            className="flex flex-col sm:flex-row sm:items-center gap-2 pt-3 border-t border-white/[0.08]"
          >
            <label htmlFor="sync-url-override" className="text-xs font-medium text-zinc-300 shrink-0">
              {isDiscordMode ? 'Link channel Discord:' : 'URL halaman campaign:'}
            </label>
            <Input
              id="sync-url-override"
              type="url"
              value={syncUrlOverride}
              onChange={(e) => onChangeSyncUrlOverride(e.target.value)}
              placeholder={
                isDiscordMode
                  ? 'https://discord.com/channels/SERVER_ID/CHANNEL_ID'
                  : activeInfo.default_url
              }
              className="min-h-[44px] h-11 bg-[#12121A] border-white/15 text-zinc-100 placeholder:text-zinc-500 text-xs sm:text-sm font-mono"
            />
          </div>
        )}

        {isSyncing && (
          <div role="status" aria-live="polite" className="pt-2 border-t border-white/[0.08] space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-zinc-200 font-medium">
                {liveProgress?.message || `Membuka ${activeInfo.label} lewat profil lokal...`}
              </span>
              <span className="font-mono text-cyan-300 shrink-0">{pct}%</span>
            </div>
            <div
              role="progressbar"
              aria-label="Progres sinkronisasi campaign"
              aria-valuenow={pct}
              aria-valuemin={0}
              aria-valuemax={100}
              className="h-2 w-full rounded-full bg-zinc-800 overflow-hidden"
            >
              <div
                className="h-full bg-violet-500 transition-[width] duration-300 motion-reduce:transition-none"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {syncStatus && !syncStatus.playwright_installed && (
        <div
          role="status"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-950/40 px-3.5 py-2.5 text-xs text-amber-100"
        >
          <div className="min-w-0 space-y-1">
            <p className="font-semibold">
              Playwright belum terpasang di backend. Jalankan perintah ini sekali, atau gunakan tombol Tambah Campaign untuk tempel brief manual.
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

      {!isSyncing && lastSyncResult && (
        <div
          role="status"
          aria-live="polite"
          className={`flex items-start justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs ${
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
                Ekstraksi: {lastSyncResult.extraction_mode === 'llm_fallback' ? 'AI Extractor' : 'Selector DOM'} · Total {lastSyncResult.synced_count} ({lastSyncResult.created_count} baru, {lastSyncResult.updated_count} diperbarui).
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
    </section>
  );
};
