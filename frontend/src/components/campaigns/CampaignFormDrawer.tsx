import { useEffect, useRef, useState, type FC, type ReactNode } from 'react';
import {
  ChevronDown,
  ClipboardPaste,
  Download,
  ImagePlus,
  MessageSquare,
  X,
} from 'lucide-react';
import type { AppConfig, Campaign, CampaignPlatform } from '../../types';
import { CAMPAIGN_PLATFORM_OPTIONS, buildDiscordLinks } from '../../lib/api';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import {
  tierMeta,
  type CampaignFormState,
  type ScorePreview,
} from './campaignUtils';
import { ScoreRing } from './ScoreRing';

const FormSection: FC<{
  title: string;
  hint: string;
  defaultOpen?: boolean;
  children: ReactNode;
}> = ({ title, hint, defaultOpen = false, children }) => (
  <details open={defaultOpen} className="group rounded-xl border border-white/[0.08] bg-zinc-950/60">
    <summary className="list-none flex min-h-[44px] items-center justify-between gap-2 px-3.5 py-2.5 text-sm font-bold text-zinc-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 rounded-xl [&::-webkit-details-marker]:hidden">
      <span>
        {title} <span className="ml-1.5 text-xs font-normal text-zinc-400">· {hint}</span>
      </span>
      <ChevronDown
        className="w-4 h-4 shrink-0 text-zinc-400 transition-transform group-open:rotate-180 motion-reduce:transition-none"
        aria-hidden="true"
      />
    </summary>
    <div className="space-y-3 border-t border-white/[0.06] p-3.5">{children}</div>
  </details>
);

interface CampaignFormDrawerProps {
  isOpen: boolean;
  config: AppConfig | null;
  form: CampaignFormState;
  setForm: React.Dispatch<React.SetStateAction<CampaignFormState>>;
  enrichTarget: Campaign | null;
  discordChannelUrl: string;
  onChangeDiscordChannelUrl: (url: string) => void;
  rawBrief: string;
  onChangeRawBrief: (value: string) => void;
  screenshotDataUrl: string | null;
  screenshotName: string;
  onClearScreenshot: () => void;
  onReadImageFile: (file: File) => void;
  onExtractWithAi: () => void;
  onEnrichWithBrief: () => void;
  onEnrichWithDiscordUrl: () => void;
  onSaveCampaign: (e: React.FormEvent) => void;
  onResetForm: () => void;
  onClose: () => void;
  onOpenSettings: () => void;
  isParsing: boolean;
  isEnriching: boolean;
  isSaving: boolean;
  livePreview: ScorePreview;
}

export const CampaignFormDrawer: FC<CampaignFormDrawerProps> = ({
  isOpen,
  config,
  form,
  setForm,
  enrichTarget,
  discordChannelUrl,
  onChangeDiscordChannelUrl,
  rawBrief,
  onChangeRawBrief,
  screenshotDataUrl,
  screenshotName,
  onClearScreenshot,
  onReadImageFile,
  onExtractWithAi,
  onEnrichWithBrief,
  onEnrichWithDiscordUrl,
  onSaveCampaign,
  onResetForm,
  onClose,
  onOpenSettings,
  isParsing,
  isEnriching,
  isSaving,
  livePreview,
}) => {
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const formPanelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    formPanelRef.current?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      const panel = formPanelRef.current;
      if (e.key !== 'Tab' || !panel) return;
      const focusables = panel.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]):not([type="file"]), select:not([disabled]), textarea:not([disabled]), summary'
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
      opener?.focus();
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const previewMeta = tierMeta(livePreview.tier);
  const PreviewIcon = previewMeta.Icon;
  const isGeminiActive = (config?.llm_provider || 'gemini').toLowerCase() === 'gemini';
  const enrichDiscordLinks = enrichTarget?.discord_url ? buildDiscordLinks(enrichTarget.discord_url) : null;

  const handlePasteBriefArea = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          onReadImageFile(file);
          return;
        }
      }
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-end">
      <div
        aria-hidden="true"
        onClick={onClose}
        className="anim-fade-in absolute inset-0 bg-black/60 backdrop-blur-sm"
      />
      <div
        ref={formPanelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="campaign-form-heading"
        tabIndex={-1}
        className="anim-sheet-up sm:anim-slide-in-right relative w-full max-h-[92dvh] overflow-y-auto overscroll-contain rounded-t-3xl border-t border-white/[0.1] bg-[#12121A] p-4 space-y-5 shadow-2xl focus:outline-none sm:h-dvh sm:max-h-none sm:max-w-[500px] sm:rounded-none sm:border-t-0 sm:border-l sm:p-5"
      >
        <div aria-hidden="true" className="mx-auto h-1.5 w-10 rounded-full bg-zinc-700 sm:hidden" />

        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 id="campaign-form-heading" className="font-headline text-base sm:text-lg font-bold text-zinc-100">
              {enrichTarget
                ? 'Lengkapi Brief Campaign'
                : form.editingId
                  ? 'Edit Data Campaign'
                  : 'Smart Paste Brief'}
            </h2>
            <div className="flex items-center gap-2">
              {form.editingId && (
                <button
                  type="button"
                  onClick={onResetForm}
                  className="min-h-[44px] px-3 rounded-lg border border-zinc-700 bg-zinc-900 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                >
                  Batal Edit
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup panel campaign"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {enrichTarget && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-950/40 p-3 space-y-2 text-xs">
              <p className="font-semibold text-amber-100">
                Melengkapi: <span className="text-white">{enrichTarget.title}</span>
              </p>
              <p className="text-amber-200/90">
                Ekstraksi langsung memperbarui campaign ini tanpa membuat entri duplikat.
              </p>
              {enrichDiscordLinks?.webUrl && (
                <a
                  href={enrichDiscordLinks.webUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg border border-indigo-400/50 bg-indigo-950 text-xs font-bold text-indigo-100 hover:bg-indigo-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                >
                  <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Buka Discord Campaign Ini</span>
                </a>
              )}
            </div>
          )}

          {enrichTarget && (
            <div className="rounded-xl border border-cyan-500/30 bg-zinc-950/80 p-3 space-y-2">
              <label htmlFor="enrich-discord-channel-url" className="block text-xs font-semibold text-cyan-200">
                Opsi A · Ambil Otomatis dari Link Channel Discord (AI)
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <Input
                  id="enrich-discord-channel-url"
                  type="url"
                  value={discordChannelUrl}
                  onChange={(e) => onChangeDiscordChannelUrl(e.target.value)}
                  placeholder="https://discord.com/channels/SERVER_ID/CHANNEL_ID"
                  className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400 font-mono text-xs"
                />
                <Button
                  type="button"
                  disabled={isEnriching || !discordChannelUrl.trim()}
                  onClick={onEnrichWithDiscordUrl}
                  className="min-h-[44px] h-11 px-3.5 rounded-lg bg-cyan-700 hover:bg-cyan-600 text-white font-bold text-xs gap-1.5 shrink-0 cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{isEnriching ? 'Menyedot...' : 'Ambil dari Discord'}</span>
                </Button>
              </div>
            </div>
          )}

          {!enrichTarget && (
            <div className="space-y-1.5">
              <label htmlFor="campaign-platform" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                Platform Sumber
              </label>
              <select
                id="campaign-platform"
                value={form.platform}
                onChange={(e) => setForm((prev) => ({ ...prev, platform: e.target.value as CampaignPlatform }))}
                className="w-full min-h-[44px] h-11 px-3 rounded-lg bg-zinc-950 border border-zinc-700 text-zinc-100 text-sm font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
              >
                {CAMPAIGN_PLATFORM_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="raw-brief-input" className="block text-xs sm:text-sm font-semibold text-zinc-200">
              {enrichTarget
                ? 'Opsi B · Tempel Teks / Screenshot dari Discord (Ctrl+V)'
                : 'Teks Brief atau Screenshot (Ctrl+V)'}
            </label>
            <textarea
              id="raw-brief-input"
              rows={4}
              value={rawBrief}
              onChange={(e) => onChangeRawBrief(e.target.value)}
              onPaste={handlePasteBriefArea}
              placeholder="Tempel teks pengumuman Discord, link VOD YouTube/Drive, aturan larangan, hashtag, atau tekan Ctrl+V screenshot..."
              className="w-full rounded-lg bg-zinc-950 border border-zinc-700 p-3 text-sm text-zinc-100 placeholder-zinc-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 resize-y"
            />
          </div>

          {screenshotDataUrl && (
            <div className="flex items-center justify-between gap-3 p-2.5 rounded-lg border border-zinc-700 bg-zinc-950">
              <div className="flex items-center gap-2.5 min-w-0">
                <img
                  src={screenshotDataUrl}
                  alt="Preview screenshot brief yang ditempel"
                  width={48}
                  height={48}
                  className="w-12 h-12 rounded object-cover border border-zinc-700 shrink-0"
                />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-zinc-200 truncate">{screenshotName}</p>
                  <p className="text-xs text-zinc-400">
                    {isGeminiActive ? 'Siap dibaca Gemini Vision' : 'Butuh provider Gemini untuk gambar'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClearScreenshot}
                aria-label="Hapus screenshot brief"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900 text-zinc-300 hover:text-white hover:bg-zinc-800 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onReadImageFile(file);
              e.target.value = '';
            }}
          />

          {!screenshotDataUrl && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingFile(true);
              }}
              onDragLeave={() => setIsDraggingFile(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingFile(false);
                const file = e.dataTransfer.files?.[0];
                if (file) onReadImageFile(file);
              }}
              className={`w-full flex flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-4 py-4 text-center cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
                isDraggingFile
                  ? 'border-cyan-400 bg-cyan-500/10'
                  : 'border-zinc-700 bg-zinc-950 hover:border-zinc-500'
              }`}
            >
              <ImagePlus className="pointer-events-none w-5 h-5 text-cyan-400" aria-hidden="true" />
              <span className="pointer-events-none text-xs sm:text-sm font-semibold text-zinc-200">
                {isDraggingFile ? 'Lepas untuk menempel screenshot' : 'Tarik screenshot brief ke sini'}
              </span>
              <span className="pointer-events-none text-xs text-zinc-400">
                atau klik pilih file · PNG/JPG/WebP maks 8 MB
              </span>
            </button>
          )}

          <Button
            type="button"
            onClick={enrichTarget ? onEnrichWithBrief : onExtractWithAi}
            disabled={isParsing || isEnriching || (!rawBrief.trim() && !screenshotDataUrl)}
            className="w-full min-h-[44px] h-11 px-3 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white font-bold text-xs sm:text-sm gap-2 cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
          >
            <ClipboardPaste className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              {isParsing || isEnriching
                ? 'Memproses Brief...'
                : enrichTarget
                  ? 'Lengkapi & Simpan Brief (AI)'
                  : 'Ekstrak Brief (AI)'}
            </span>
          </Button>

          {!config?.has_gemini_key && !config?.has_openai_key && (
            <div className="p-3 rounded-lg border border-amber-500/40 bg-amber-950/60 text-xs text-amber-200 flex items-center justify-between gap-2">
              <span>Isi API key Gemini/OpenAI jika ingin ekstraksi otomatis. Input manual tetap aktif.</span>
              <button
                type="button"
                onClick={onOpenSettings}
                className="min-h-[44px] px-2.5 rounded-md border border-amber-400/50 bg-amber-900/50 font-semibold text-amber-100 hover:bg-amber-900 shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
              >
                Pengaturan
              </button>
            </div>
          )}
        </div>

        <form onSubmit={onSaveCampaign} className="space-y-3 border-t border-white/[0.08] pt-4">
          <FormSection title="Dasar & Tautan" hint="judul, VOD, Discord, platform" defaultOpen>
            <div className="space-y-1.5">
              <label htmlFor="campaign-title" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                Judul Campaign <span className="text-rose-400">*</span>
              </label>
              <Input
                id="campaign-title"
                type="text"
                required
                value={form.title}
                onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                placeholder="Contoh: Podcast Deddy Corbuzier Ep. Baru"
                className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="campaign-creator" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                  Kreator / Brand
                </label>
                <Input
                  id="campaign-creator"
                  type="text"
                  value={form.creator_name}
                  onChange={(e) => setForm((prev) => ({ ...prev, creator_name: e.target.value }))}
                  placeholder="Nama channel / brand"
                  className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="campaign-deadline" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                  Deadline (Opsional)
                </label>
                <Input
                  id="campaign-deadline"
                  type="datetime-local"
                  value={form.deadline_at}
                  onChange={(e) => setForm((prev) => ({ ...prev, deadline_at: e.target.value }))}
                  className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 font-mono text-xs"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="campaign-source-url" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                Link VOD Sumber (YouTube / Drive)
              </label>
              <Input
                id="campaign-source-url"
                type="url"
                value={form.source_url}
                onChange={(e) => setForm((prev) => ({ ...prev, source_url: e.target.value }))}
                placeholder="https://www.youtube.com/watch?v=..."
                className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400 font-mono text-xs sm:text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="campaign-discord-url" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                  Link Discord (Invite / Channel)
                </label>
                <Input
                  id="campaign-discord-url"
                  type="url"
                  value={form.discord_url}
                  onChange={(e) => setForm((prev) => ({ ...prev, discord_url: e.target.value }))}
                  placeholder="https://discord.gg/... atau /channels/..."
                  className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400 font-mono text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="campaign-platform-url" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                  Link Halaman Platform
                </label>
                <Input
                  id="campaign-platform-url"
                  type="url"
                  value={form.campaign_url}
                  onChange={(e) => setForm((prev) => ({ ...prev, campaign_url: e.target.value }))}
                  placeholder="https://motionklip.online/..."
                  className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400 font-mono text-xs"
                />
              </div>
            </div>
          </FormSection>

          <FormSection title="Angka Cuan" hint="CPM, budget, cap, pesaing" defaultOpen>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="campaign-cpm" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                  CPM / 1.000 Views (Rp)
                </label>
                <Input
                  id="campaign-cpm"
                  type="number"
                  min={0}
                  step={100}
                  value={form.cpm_idr}
                  onChange={(e) => setForm((prev) => ({ ...prev, cpm_idr: e.target.value }))}
                  placeholder="4500"
                  className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400 font-mono"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="campaign-budget-pct" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                  Sisa Budget (%)
                </label>
                <Input
                  id="campaign-budget-pct"
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  value={form.remaining_budget_pct}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      remaining_budget_pct: e.target.value,
                      budget_pct_known: e.target.value.trim() !== '',
                    }))
                  }
                  placeholder="100"
                  className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400 font-mono"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="campaign-cap" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                  Cap per Klip (Rp, 0 = bebas)
                </label>
                <Input
                  id="campaign-cap"
                  type="number"
                  min={0}
                  step={10000}
                  value={form.per_clip_cap_idr}
                  onChange={(e) => setForm((prev) => ({ ...prev, per_clip_cap_idr: e.target.value }))}
                  placeholder="0"
                  className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400 font-mono"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="campaign-competitors" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                  Clipper Pesaing (0 = belum tahu)
                </label>
                <Input
                  id="campaign-competitors"
                  type="number"
                  min={0}
                  step={1}
                  value={form.competitor_count}
                  onChange={(e) => setForm((prev) => ({ ...prev, competitor_count: e.target.value }))}
                  placeholder="0"
                  className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400 font-mono"
                />
              </div>
            </div>
          </FormSection>

          <FormSection title="Aturan Brief & Catatan" hint="durasi, hashtag, sound, larangan, catatan">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="campaign-min-dur" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                  Durasi Min (detik)
                </label>
                <Input
                  id="campaign-min-dur"
                  type="number"
                  min={0}
                  value={form.min_duration_sec}
                  onChange={(e) => setForm((prev) => ({ ...prev, min_duration_sec: e.target.value }))}
                  className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 font-mono"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="campaign-max-dur" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                  Durasi Maks (detik)
                </label>
                <Input
                  id="campaign-max-dur"
                  type="number"
                  min={0}
                  value={form.max_duration_sec}
                  onChange={(e) => setForm((prev) => ({ ...prev, max_duration_sec: e.target.value }))}
                  className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 font-mono"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="campaign-hashtags" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                Hashtag Wajib
              </label>
              <Input
                id="campaign-hashtags"
                type="text"
                value={form.hashtags_text}
                onChange={(e) => setForm((prev) => ({ ...prev, hashtags_text: e.target.value }))}
                placeholder="#podcastindo #klipviral"
                className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400 font-mono text-xs sm:text-sm"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="campaign-sound-note" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                  Catatan Sound / Musik
                </label>
                <Input
                  id="campaign-sound-note"
                  type="text"
                  value={form.sound_note}
                  onChange={(e) => setForm((prev) => ({ ...prev, sound_note: e.target.value }))}
                  placeholder="Contoh: Wajib sound resmi di TikTok"
                  className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400 text-xs sm:text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="campaign-rules" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                  Larangan Brief
                </label>
                <Input
                  id="campaign-rules"
                  type="text"
                  value={form.forbidden_rules}
                  onChange={(e) => setForm((prev) => ({ ...prev, forbidden_rules: e.target.value }))}
                  placeholder="Contoh: Dilarang potong konteks"
                  className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400 text-xs sm:text-sm"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="campaign-personal-notes" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                Catatan Pribadi Clipper
              </label>
              <Input
                id="campaign-personal-notes"
                type="text"
                value={form.personal_notes}
                onChange={(e) => setForm((prev) => ({ ...prev, personal_notes: e.target.value }))}
                placeholder="Contoh: Garap menit 12:30-18:00, hook lucu"
                className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400 text-xs sm:text-sm"
              />
            </div>
          </FormSection>

          <div className="sticky -bottom-4 sm:-bottom-5 z-10 -mx-4 sm:-mx-5 -mb-4 sm:-mb-5 border-t border-white/[0.08] bg-[#12121A] px-4 sm:px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-3">
            <div className="flex items-center gap-3">
              <ScoreRing score={livePreview.score} tier={livePreview.tier} />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-zinc-300">Estimasi Skor Cuan</span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-bold font-mono ${previewMeta.badgeClass}`}
                  >
                    <PreviewIcon className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span>{previewMeta.label}</span>
                  </span>
                </div>
                <p className="line-clamp-2 text-xs text-zinc-400">{livePreview.reasons[0]}</p>
              </div>
            </div>

            <Button
              type="submit"
              disabled={isSaving || !form.title.trim()}
              className="w-full min-h-[48px] h-12 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-sm sm:text-base cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300"
            >
              {isSaving
                ? 'Menyimpan...'
                : form.editingId
                  ? 'Simpan Perubahan Campaign'
                  : 'Simpan ke Papan Ranking'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
};
