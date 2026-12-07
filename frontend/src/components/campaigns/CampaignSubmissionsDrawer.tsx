import { useEffect, useMemo, useRef, useState, type FC, type FormEvent } from 'react';
import { BarChart3, ExternalLink, Plus, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import type {
  Campaign,
  CampaignSubmission,
  PublishPlatform,
  SubmissionPayoutStatus,
} from '../../types';
import {
  createCampaignSubmission,
  deleteCampaignSubmission,
  fetchCampaignSubmissions,
  formatIdr,
  updateCampaignSubmission,
} from '../../lib/api';
import { Button } from '../ui/button';
import { Input } from '../ui/input';

const PAYOUT_STATUS_OPTIONS: ReadonlyArray<{
  value: SubmissionPayoutStatus;
  label: string;
  badgeClass: string;
}> = [
  {
    value: 'pending',
    label: 'Pending',
    badgeClass: 'border-amber-500/40 bg-amber-950/60 text-amber-200',
  },
  {
    value: 'approved',
    label: 'Disetujui',
    badgeClass: 'border-cyan-500/40 bg-cyan-950/60 text-cyan-200',
  },
  {
    value: 'paid',
    label: 'Sudah Cair',
    badgeClass: 'border-emerald-500/40 bg-emerald-950/60 text-emerald-200',
  },
  {
    value: 'rejected',
    label: 'Ditolak',
    badgeClass: 'border-rose-500/40 bg-rose-950/60 text-rose-200',
  },
];

function estimatePayoutIdr(viewsCount: number, cpmIdr: number, capIdr: number): number {
  const views = Math.max(0, Math.floor(viewsCount || 0));
  const cpm = Math.max(0, Math.floor(cpmIdr || 0));
  const cap = Math.max(0, Math.floor(capIdr || 0));
  if (views <= 0 || cpm <= 0) return 0;
  const raw = Math.floor((views * cpm) / 1000);
  return cap > 0 ? Math.min(raw, cap) : raw;
}

function normalizePostUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z0-9.-]+\.[a-z]{2,}\//i.test(trimmed)) return `https://${trimmed}`;
  return trimmed;
}

interface CampaignSubmissionsDrawerProps {
  campaign: Campaign | null;
  onClose: () => void;
  onCampaignUpdated: (campaign: Campaign) => void;
}

export const CampaignSubmissionsDrawer: FC<CampaignSubmissionsDrawerProps> = ({
  campaign,
  onClose,
  onCampaignUpdated,
}) => {
  const [submissions, setSubmissions] = useState<CampaignSubmission[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [platform, setPlatform] = useState<PublishPlatform>('tiktok');
  const [postUrl, setPostUrl] = useState('');
  const [clipTitle, setClipTitle] = useState('');
  const [viewsInput, setViewsInput] = useState('0');
  const [payoutStatus, setPayoutStatus] = useState<SubmissionPayoutStatus>('pending');
  const [isSaving, setIsSaving] = useState(false);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [viewsDrafts, setViewsDrafts] = useState<Record<string, string>>({});
  const panelRef = useRef<HTMLDivElement | null>(null);

  const [loadedCampaignId, setLoadedCampaignId] = useState<string | null>(null);
  const campaignId = campaign?.id ?? null;
  const isLoading = Boolean(campaignId) && loadedCampaignId !== campaignId;
  const [prevCampaignId, setPrevCampaignId] = useState<string | null>(campaignId);
  if (prevCampaignId !== campaignId) {
    setPrevCampaignId(campaignId);
    setLoadError(null);
    setPostUrl('');
    setClipTitle('');
    setViewsInput('0');
    setPayoutStatus('pending');
  }

  useEffect(() => {
    if (!campaignId) return;
    let active = true;

    fetchCampaignSubmissions(campaignId)
      .then((res) => {
        if (!active) return;
        setSubmissions(res.submissions);
        const draftMap: Record<string, string> = {};
        for (const item of res.submissions) {
          draftMap[item.id] = String(item.views_count);
        }
        setViewsDrafts(draftMap);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Gagal memuat submission.');
      })
      .finally(() => {
        if (active) setLoadedCampaignId(campaignId);
      });

    return () => {
      active = false;
    };
  }, [campaignId]);

  useEffect(() => {
    if (!campaign) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panelRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      const panel = panelRef.current;
      if (e.key !== 'Tab' || !panel) return;
      const focusables = panel.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])'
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
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      opener?.focus();
    };
  }, [campaign, onClose]);

  const previewPayout = useMemo(() => {
    if (!campaign || payoutStatus === 'rejected') return 0;
    const parsedViews = Math.max(0, Number.parseInt(viewsInput, 10) || 0);
    return estimatePayoutIdr(parsedViews, campaign.cpm_idr, campaign.per_clip_cap_idr);
  }, [campaign, viewsInput, payoutStatus]);

  const summary = useMemo(() => {
    let totalViews = 0;
    let estimatedIdr = 0;
    let paidIdr = 0;
    for (const sub of submissions) {
      totalViews += sub.views_count;
      if (sub.payout_status !== 'rejected') {
        estimatedIdr += sub.payout_idr;
      }
      if (sub.payout_status === 'paid') {
        paidIdr += sub.payout_idr;
      }
    }
    return { totalViews, estimatedIdr, paidIdr };
  }, [submissions]);

  if (!campaign) return null;

  const handleAddSubmission = async (e: FormEvent) => {
    e.preventDefault();
    const normalizedUrl = normalizePostUrl(postUrl);
    const cleanTitle = clipTitle.trim();
    if (!normalizedUrl && !cleanTitle) {
      toast.error('Isi minimal link postingan atau judul klip.');
      return;
    }

    setIsSaving(true);
    try {
      const viewsCount = Math.max(0, Number.parseInt(viewsInput, 10) || 0);
      const res = await createCampaignSubmission(campaign.id, {
        platform,
        post_url: normalizedUrl,
        clip_title: cleanTitle,
        views_count: viewsCount,
        payout_status: payoutStatus,
      });
      setSubmissions((prev) => [res.submission, ...prev]);
      setViewsDrafts((prev) => ({
        ...prev,
        [res.submission.id]: String(res.submission.views_count),
      }));
      if (res.campaign) {
        onCampaignUpdated(res.campaign);
      }
      setPostUrl('');
      setClipTitle('');
      setViewsInput('0');
      setPayoutStatus('pending');
      toast.success('Log klip & views disimpan.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyimpan submission.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleUpdateRow = async (
    sub: CampaignSubmission,
    patch: { views_count?: number; payout_status?: SubmissionPayoutStatus }
  ) => {
    setBusyId(sub.id);
    try {
      const res = await updateCampaignSubmission(sub.id, patch);
      setSubmissions((prev) => prev.map((item) => (item.id === sub.id ? res.submission : item)));
      setViewsDrafts((prev) => ({
        ...prev,
        [sub.id]: String(res.submission.views_count),
      }));
      if (res.campaign) {
        onCampaignUpdated(res.campaign);
      }
      toast.success('Views & status diperbarui.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memperbarui submission.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteRow = async (sub: CampaignSubmission) => {
    setBusyId(sub.id);
    try {
      const res = await deleteCampaignSubmission(sub.id);
      setSubmissions((prev) => prev.filter((item) => item.id !== sub.id));
      if (res.campaign) {
        onCampaignUpdated(res.campaign);
      }
      toast.success('Log submission dihapus.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menghapus submission.');
    } finally {
      setBusyId(null);
    }
  };

  const inputClass =
    'min-h-[44px] h-11 rounded-lg border border-zinc-700 bg-zinc-950 px-3 text-sm text-zinc-100 placeholder:text-zinc-400 focus:border-violet-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/75"
      role="dialog"
      aria-modal="true"
      aria-labelledby="submissions-drawer-title"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="relative flex h-full w-full max-w-xl flex-col border-l border-white/10 bg-[#0A0A0F] text-zinc-100 overscroll-contain focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-white/10 px-5 py-4">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-violet-300">
              <BarChart3 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Log Klip &amp; Payout</span>
            </div>
            <h2 id="submissions-drawer-title" className="truncate font-headline text-lg font-bold text-zinc-100">
              {campaign.title}
            </h2>
            <p className="text-xs text-zinc-400 font-mono">
              CPM {formatIdr(campaign.cpm_idr)}/1K · Cap{' '}
              {campaign.per_clip_cap_idr > 0 ? formatIdr(campaign.per_clip_cap_idr) : 'Bebas'}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            aria-label="Tutup log submission"
            className="min-h-[44px] min-w-[44px] h-11 w-11 shrink-0 p-0 rounded-xl border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          <dl className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl border border-white/[0.08] bg-[#12121A] p-3">
              <dt className="text-[11px] text-zinc-400">Total Views</dt>
              <dd className="mt-1 font-mono text-base font-bold text-zinc-100">
                {summary.totalViews.toLocaleString('id-ID')}
              </dd>
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-[#12121A] p-3">
              <dt className="text-[11px] text-zinc-400">Estimasi Cuan</dt>
              <dd className="mt-1 font-mono text-base font-bold text-cyan-300">
                {formatIdr(summary.estimatedIdr)}
              </dd>
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-[#12121A] p-3">
              <dt className="text-[11px] text-zinc-400">Sudah Cair</dt>
              <dd className="mt-1 font-mono text-base font-bold text-emerald-300">
                {formatIdr(summary.paidIdr)}
              </dd>
            </div>
          </dl>

          <form
            onSubmit={(e) => void handleAddSubmission(e)}
            className="rounded-xl border border-white/10 bg-[#12121A] p-4 space-y-3"
          >
            <h3 className="text-sm font-bold text-zinc-100">Catat Klip yang Sudah Diposting</h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="sub-platform" className="block text-xs text-zinc-400 mb-1">
                  Platform
                </label>
                <select
                  id="sub-platform"
                  value={platform}
                  onChange={(e) => setPlatform(e.target.value as PublishPlatform)}
                  className={`${inputClass} w-full cursor-pointer`}
                >
                  <option value="tiktok">TikTok</option>
                  <option value="instagram">Instagram Reels</option>
                  <option value="youtube">YouTube Shorts</option>
                </select>
              </div>
              <div>
                <label htmlFor="sub-status" className="block text-xs text-zinc-400 mb-1">
                  Status Payout
                </label>
                <select
                  id="sub-status"
                  value={payoutStatus}
                  onChange={(e) => setPayoutStatus(e.target.value as SubmissionPayoutStatus)}
                  className={`${inputClass} w-full cursor-pointer`}
                >
                  {PAYOUT_STATUS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="sub-url" className="block text-xs text-zinc-400 mb-1">
                Link Postingan
              </label>
              <Input
                id="sub-url"
                type="text"
                value={postUrl}
                onChange={(e) => setPostUrl(e.target.value)}
                placeholder="https://www.tiktok.com/@akun/video/..."
                className={inputClass}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="sub-title" className="block text-xs text-zinc-400 mb-1">
                  Judul / Catatan Klip
                </label>
                <Input
                  id="sub-title"
                  type="text"
                  value={clipTitle}
                  onChange={(e) => setClipTitle(e.target.value)}
                  placeholder="Klip #1 - Hook Podcast"
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="sub-views" className="block text-xs text-zinc-400 mb-1">
                  Views Saat Ini
                </label>
                <Input
                  id="sub-views"
                  type="number"
                  min={0}
                  value={viewsInput}
                  onChange={(e) => setViewsInput(e.target.value)}
                  className={`${inputClass} font-mono`}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-xs text-zinc-300 font-mono">
                Estimasi otomatis: <strong className="text-emerald-300">{formatIdr(previewPayout)}</strong>
              </span>
              <Button
                type="submit"
                disabled={isSaving}
                className="min-h-[44px] h-11 px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold gap-1.5 cursor-pointer"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>{isSaving ? 'Menyimpan...' : 'Simpan Log Klip'}</span>
              </Button>
            </div>
          </form>

          <div className="space-y-2.5">
            <h3 className="text-xs font-mono uppercase tracking-wider text-zinc-400">
              Riwayat Submission ({submissions.length})
            </h3>

            {isLoading ? (
              <p className="text-xs text-zinc-400 py-4">Memuat log submission...</p>
            ) : loadError ? (
              <p role="alert" className="text-xs text-rose-300 py-2">
                {loadError}
              </p>
            ) : submissions.length === 0 ? (
              <p className="rounded-xl border border-dashed border-white/10 bg-[#12121A] p-4 text-xs text-zinc-400">
                Belum ada klip tercatat untuk campaign ini. Masukkan link video yang sudah lu upload buat pantau views &amp; cuannya.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {submissions.map((sub) => {
                  const statusMeta =
                    PAYOUT_STATUS_OPTIONS.find((opt) => opt.value === sub.payout_status) ||
                    PAYOUT_STATUS_OPTIONS[0];
                  const draftViews = viewsDrafts[sub.id] ?? String(sub.views_count);
                  const isRowBusy = busyId === sub.id;

                  return (
                    <li
                      key={sub.id}
                      className="rounded-xl border border-white/[0.08] bg-[#12121A] p-3.5 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded border border-zinc-700 bg-zinc-950 px-2 py-0.5 font-mono text-[10px] uppercase text-zinc-200">
                              {sub.platform}
                            </span>
                            <span
                              className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${statusMeta.badgeClass}`}
                            >
                              {statusMeta.label}
                            </span>
                          </div>
                          <p className="truncate text-sm font-semibold text-zinc-100">
                            {sub.clip_title || sub.post_url || 'Klip tanpa judul'}
                          </p>
                          {sub.post_url && (
                            <a
                              href={sub.post_url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex max-w-full items-center gap-1 text-xs text-cyan-300 hover:text-cyan-100"
                            >
                              <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span className="min-w-0 truncate">{sub.post_url}</span>
                            </a>
                          )}
                        </div>
                        <div className="text-right shrink-0">
                          <span className="block font-mono text-sm font-bold text-emerald-300">
                            {formatIdr(sub.payout_idr)}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-white/[0.06]">
                        <label htmlFor={`views-${sub.id}`} className="sr-only">
                          Update views
                        </label>
                        <Input
                          id={`views-${sub.id}`}
                          type="number"
                          min={0}
                          value={draftViews}
                          onChange={(e) =>
                            setViewsDrafts((prev) => ({ ...prev, [sub.id]: e.target.value }))
                          }
                          className="min-h-[44px] h-11 w-28 rounded-lg border-zinc-700 bg-zinc-950 px-2.5 font-mono text-xs text-zinc-100"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          disabled={isRowBusy}
                          onClick={() =>
                            void handleUpdateRow(sub, {
                              views_count: Math.max(0, Number.parseInt(draftViews, 10) || 0),
                            })
                          }
                          className="min-h-[44px] h-11 px-3 rounded-lg border-zinc-700 bg-zinc-900 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 cursor-pointer"
                        >
                          Update Views
                        </Button>
                        <select
                          aria-label="Ubah status payout"
                          value={sub.payout_status}
                          disabled={isRowBusy}
                          onChange={(e) =>
                            void handleUpdateRow(sub, {
                              payout_status: e.target.value as SubmissionPayoutStatus,
                            })
                          }
                          className="min-h-[44px] h-11 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 text-xs text-zinc-100 cursor-pointer"
                        >
                          {PAYOUT_STATUS_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={isRowBusy}
                          onClick={() => void handleDeleteRow(sub)}
                          aria-label="Hapus submission"
                          className="min-h-[44px] min-w-[44px] h-11 w-11 p-0 ml-auto rounded-lg border-zinc-700 bg-zinc-900 text-rose-300 hover:bg-rose-950 hover:border-rose-500/50 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
