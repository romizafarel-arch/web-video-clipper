import { lazy, Suspense, useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { Toaster, toast } from 'sonner';
import { Film } from 'lucide-react';
import { Header } from './components/Header';
import { GeneratorForm } from './components/GeneratorForm';
import { JobProgressCard } from './components/JobProgressCard';
import { Button } from './components/ui/button';

const StudioWorkspace = lazy(() =>
  import('./components/StudioWorkspace').then((m) => ({ default: m.StudioWorkspace }))
);
const CampaignHubView = lazy(() =>
  import('./components/CampaignHubView').then((m) => ({ default: m.CampaignHubView }))
);
const ProfileHubView = lazy(() =>
  import('./components/ProfileHubView').then((m) => ({ default: m.ProfileHubView }))
);
const HistoryModal = lazy(() =>
  import('./components/HistoryModal').then((m) => ({ default: m.HistoryModal }))
);
const ClipReviewPanel = lazy(() =>
  import('./components/ClipReviewPanel').then((m) => ({ default: m.ClipReviewPanel }))
);
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
import type { AppConfig, AppViewMode, Campaign, GeneratePayload, JobState, JobResult, GeneratedShort, HistoryShort, SubtitleStyle, EditableClip, EditClipResponse, FramingMode, SessionAnalysis } from './types';
import {
  fetchConfig,
  submitGenerate,
  submitAnalyze,
  fetchSessionAnalysis,
  renderSession,
  deleteHistorySession,
  fetchJob,
  cancelJob,
  fetchActiveJob,
  fetchHistory,
  updateCampaign,
} from './lib/api';

const TERMINAL_STATUSES = new Set([
  'completed',
  'partial',
  'failed',
  'cancelled',
  'canceled',
  'timeout',
  'interrupted',
  'analyzed',
]);

export function App() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [historyCount, setHistoryCount] = useState<number>(0);
  const [isHistoryOpen, setIsHistoryOpen] = useState<boolean>(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [activeJob, setActiveJob] = useState<JobState | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [jobResult, setJobResult] = useState<JobResult | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isCanceling, setIsCanceling] = useState<boolean>(false);
  const [pollingError, setPollingError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<AppViewMode>('clipper');
  const [activeCampaign, setActiveCampaign] = useState<Campaign | null>(null);
  const [review, setReview] = useState<SessionAnalysis | null>(null);
  const [isStartingRender, setIsStartingRender] = useState<boolean>(false);

  const [selectedClip, setSelectedClip] = useState<GeneratedShort | HistoryShort | null>(null);
  const [activeClipList, setActiveClipList] = useState<Array<GeneratedShort | HistoryShort>>([]);
  const [aspectRatio, setAspectRatio] = useState<string>('9:16');
  const [framingMode, setFramingMode] = useState<FramingMode>('podcast');
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyle>('karaoke');
  const [fontFamily, setFontFamily] = useState<string>('Montserrat Black');

  const pollIntervalRef = useRef<number | null>(null);
  const lastPayloadRef = useRef<GeneratePayload | null>(null);
  const reviewRef = useRef<HTMLDivElement | null>(null);

  const stopPolling = useCallback(() => {
    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = null;
    }
  }, []);

  const refreshHistoryCount = useCallback(() => {
    fetchHistory().then((h) => setHistoryCount(h.total_videos)).catch(() => {});
  }, []);

  /** Puts a finished job's clips into the Studio. Returns false when it has none. */
  const openResultInStudio = useCallback((result: JobResult | undefined): boolean => {
    const shorts = result?.shorts;
    if (!result || !shorts || shorts.length === 0) return false;
    setJobResult(result);
    setActiveClipList(shorts);
    setSelectedClip(shorts[0]);
    setViewMode('studio');
    refreshHistoryCount();
    return true;
  }, [refreshHistoryCount]);

  /** Loads an analyzed session's candidates into the review screen. */
  const openReview = useCallback(async (folder: string): Promise<boolean> => {
    try {
      setReview(await fetchSessionAnalysis(folder));
      setViewMode('clipper');
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memuat hasil analisis.');
      return false;
    }
  }, []);

  const startPolling = useCallback((jobId: string, initialJob?: JobState | null) => {
    stopPolling();
    setIsLoading(true);
    setPollingError(null);
    setActiveJobId(jobId);
    if (initialJob) {
      setActiveJob(initialJob);
    }

    const poll = async () => {
      try {
        const job = await fetchJob(jobId);
        if (!job) {
          stopPolling();
          setIsLoading(false);
          setActiveJob(null);
          return;
        }

        setActiveJob(job);
        setPollingError(null);

        if (!TERMINAL_STATUSES.has(job.status)) return;

        stopPolling();
        setIsLoading(false);

        switch (job.status) {
          case 'completed':
            toast.success('Pembuatan klip selesai.');
            openResultInStudio(job.result);
            break;
          case 'partial': {
            const successClips = job.result?.shorts?.length ?? job.result?.stats?.success ?? 0;
            const failedCount = job.result?.stats?.failed ?? 0;
            if (successClips > 0 && openResultInStudio(job.result)) {
              toast.warning(
                job.error || `Selesai sebagian: ${successClips} klip berhasil dibuat, ${failedCount} klip gagal.`
              );
            } else {
              toast.error(job.error || 'Proses dihentikan dan tidak ada klip yang berhasil dibuat.');
            }
            break;
          }
          case 'analyzed':
            if (job.session_folder && (await openReview(job.session_folder))) {
              toast.success('Analisis selesai. Pilih klip yang mau dirender.');
            }
            refreshHistoryCount();
            break;
          case 'failed':
            toast.error(job.error || 'Proses pembuatan klip gagal.');
            break;
          case 'cancelled':
          case 'canceled':
            if (openResultInStudio(job.result)) {
              toast.info(`Pekerjaan dibatalkan. ${job.result?.shorts?.length ?? 0} klip tersimpan.`);
            } else {
              toast.info('Pekerjaan telah dibatalkan.');
            }
            break;
          case 'timeout':
            openResultInStudio(job.result);
            toast.error(job.error || 'Pekerjaan melampaui batas waktu pengerjaan.');
            break;
          case 'interrupted':
            toast.error(job.error || 'Pekerjaan terinterupsi (server terhenti).');
            break;
        }
      } catch (err) {
        console.error('Polling error:', err);
        setPollingError('Koneksi polling ke server terputus. Memeriksa kembali...');
      }
    };

    void poll();
    pollIntervalRef.current = window.setInterval(poll, 1500);
  }, [stopPolling, openResultInStudio, openReview, refreshHistoryCount]);

  // Initialize config, check active job, load history
  useEffect(() => {
    async function init() {
      try {
        const conf = await fetchConfig();
        setConfig(conf);
      } catch (err) {
        console.warn('Config fetch error:', err);
      }

      try {
        const hist = await fetchHistory();
        setHistoryCount(hist.total_videos);
      } catch (err) {
        console.warn('History fetch error:', err);
      }

      try {
        const active = await fetchActiveJob();
        if (active.active && active.job_id) {
          toast.info(`Melanjutkan pemantauan pekerjaan (${active.job_id})...`);
          startPolling(active.job_id, active as unknown as JobState);
        }
      } catch (err) {
        console.warn('Active job check error:', err);
      }
    }

    init();

    return () => {
      stopPolling();
    };
  }, [startPolling, stopPolling]);

  const handleGenerate = async (payload: GeneratePayload, reviewFirst: boolean) => {
    setJobResult(null);
    setReview(null);
    lastPayloadRef.current = payload;
    setIsLoading(true);
    setPollingError(null);

    try {
      const res = reviewFirst ? await submitAnalyze(payload) : await submitGenerate(payload);
      toast.info(
        reviewFirst
          ? 'Analisis dimulai. Klip belum dirender.'
          : 'Pekerjaan dimulai di server. Menginisialisasi pipeline...'
      );
      startPolling(res.job_id);
    } catch (err) {
      setIsLoading(false);
      const msg = err instanceof Error ? err.message : 'Gagal memulai proses.';
      toast.error(msg);
    }
  };

  const handleRenderSelected = async (highlightIndexes: number[]) => {
    if (!review) return;
    const base = lastPayloadRef.current;
    setIsStartingRender(true);
    try {
      const res = await renderSession(review.folder_name, {
        highlight_indexes: highlightIndexes,
        aspect_ratio: aspectRatio,
        framing_mode: framingMode,
        subtitle_style: subtitleStyle,
        font_family: fontFamily,
        gaming_preset: base?.gaming_preset,
        gaming_layout: base?.gaming_layout,
        enable_sfx: base?.enable_sfx,
        remove_silence: base?.remove_silence,
        auto_delete_source_video: base?.auto_delete_source_video,
      });
      setReview(null);
      setJobResult(null);
      toast.info(`Render ${highlightIndexes.length} klip terpilih dimulai.`);
      startPolling(res.job_id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memulai render.');
    } finally {
      setIsStartingRender(false);
    }
  };

  const handleDiscardReview = async () => {
    if (!review) return;
    if (!window.confirm('Buang sesi analisis ini beserta video sumbernya?')) return;
    try {
      await deleteHistorySession(review.folder_name);
      setReview(null);
      refreshHistoryCount();
      toast.success('Sesi analisis dibuang.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal membuang sesi.');
    }
  };

  const handleCancel = async () => {
    if (!activeJob?.job_id) return;
    setIsCanceling(true);

    try {
      const success = await cancelJob(activeJob.job_id);
      if (success) {
        toast.info('Perintah pembatalan terkirim.');
      } else {
        toast.error('Gagal mengirim perintah pembatalan.');
      }
    } catch {
      toast.error('Terjadi kesalahan jaringan saat membatalkan.');
    } finally {
      setIsCanceling(false);
    }
  };

  const handleRetryPolling = () => {
    if (activeJobId) {
      toast.info('Menyambungkan kembali ke server...');
      startPolling(activeJobId);
    }
  };

  const handleClipUpdated = (updatedClip: EditClipResponse['clip']) => {
    setJobResult((prev) => {
      if (!prev || !prev.shorts) return prev;
      return {
        ...prev,
        shorts: prev.shorts.map((s, idx) => {
          const matches =
            s.filename === updatedClip.filename ||
            idx + 1 === updatedClip.clip_index;
          if (matches) {
            return {
              ...s,
              ...updatedClip,
              score: updatedClip.score ?? s.score,
              vtt_url: updatedClip.vtt_url || undefined,
            };
          }
          return s;
        }),
      };
    });

    if (
      selectedClip &&
      (selectedClip.filename === updatedClip.filename ||
        (selectedClip as GeneratedShort).title === updatedClip.title)
    ) {
      setSelectedClip((prev) =>
        prev
          ? {
              ...prev,
              ...updatedClip,
              vtt_url: updatedClip.vtt_url || undefined,
            }
          : null
      );
    }

    setActiveClipList((prev) =>
      prev.map((c) =>
        c.filename === updatedClip.filename ||
        ('web_url' in c && c.web_url === updatedClip.web_url)
          ? {
              ...c,
              ...updatedClip,
              vtt_url: updatedClip.vtt_url || undefined,
            }
          : c
      )
    );

    refreshHistoryCount();
  };

  const handleClipVideoUrlUpdated = useCallback(
    (sessionFolder: string, clipIndex: number, newWebUrl: string, sizeBytes?: number) => {
      const targetFilename = `short_${String(clipIndex).padStart(2, '0')}.mp4`;
      const matchesClip = (c: GeneratedShort | HistoryShort, idx?: number, fallbackFolder?: string) => {
        const folder = ('folder_name' in c && c.folder_name) || fallbackFolder || '';
        if (sessionFolder && folder && folder !== sessionFolder) return false;
        return (
          c.filename === targetFilename ||
          c.clip_index === clipIndex ||
          (typeof idx === 'number' && idx + 1 === clipIndex)
        );
      };

      setJobResult((prev) => {
        if (!prev?.shorts) return prev;
        if (sessionFolder && prev.session_folder && prev.session_folder !== sessionFolder) return prev;
        return {
          ...prev,
          shorts: prev.shorts.map((s, idx) =>
            matchesClip(s, idx, prev.session_folder) ? { ...s, web_url: newWebUrl } : s
          ),
        };
      });
      setSelectedClip((prev) => {
        if (!prev) return prev;
        return matchesClip(prev)
          ? { ...prev, web_url: newWebUrl, ...(sizeBytes ? { size_bytes: sizeBytes } : {}) }
          : prev;
      });
      setActiveClipList((prev) =>
        prev.map((c) =>
          matchesClip(c)
            ? { ...c, web_url: newWebUrl, ...(sizeBytes ? { size_bytes: sizeBytes } : {}) }
            : c
        )
      );
    },
    []
  );

  // Delayed so it runs after the history dialog releases its scroll lock.
  useEffect(() => {
    if (!review) return;
    const timer = window.setTimeout(
      () => reviewRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
      250
    );
    return () => window.clearTimeout(timer);
  }, [review]);

  const studioClips =
    activeClipList.length > 0
      ? activeClipList
      : jobResult?.shorts && jobResult.shorts.length > 0
      ? jobResult.shorts
      : selectedClip
      ? [selectedClip]
      : [];

  const editableClip = useMemo<EditableClip | null>(() => {
    if (!selectedClip) return null;

    const folder =
      'folder_name' in selectedClip && selectedClip.folder_name
        ? selectedClip.folder_name
        : jobResult?.session_folder ?? '';
    if (!folder) return null;

    let clipIndex = 1;
    if ('clip_index' in selectedClip && typeof selectedClip.clip_index === 'number') {
      clipIndex = selectedClip.clip_index;
    } else if (jobResult?.shorts) {
      const idx = jobResult.shorts.findIndex(
        (s) => s.filename === selectedClip.filename || (s.web_url && s.web_url === selectedClip.web_url)
      );
      if (idx !== -1) clipIndex = idx + 1;
    }

    return {
      session_folder: folder,
      clip_index: clipIndex,
      title: selectedClip.title || selectedClip.filename || `Klip #${clipIndex}`,
      start_time: typeof selectedClip.start_time === 'number' ? selectedClip.start_time : 0,
      end_time: typeof selectedClip.end_time === 'number' ? selectedClip.end_time : 15,
      aspect_ratio: selectedClip.aspect_ratio || aspectRatio || '9:16',
      web_url: selectedClip.web_url || ('clip_url' in selectedClip ? (selectedClip as GeneratedShort).clip_url : '') || '',
      vtt_url: selectedClip.vtt_url || null,
      score: selectedClip.score,
      framing_mode: selectedClip.framing_mode || framingMode,
      gaming_preset: selectedClip.gaming_preset,
      gaming_layout: selectedClip.gaming_layout,
      subtitle_style: selectedClip.subtitle_style || subtitleStyle,
      font_family: selectedClip.font_family || fontFamily,
      hook_sentence: selectedClip.hook_sentence,
      enable_sfx: selectedClip.enable_sfx,
      remove_silence: selectedClip.remove_silence,
    };
  }, [selectedClip, jobResult, aspectRatio, framingMode, subtitleStyle, fontFamily]);

  const hasStudioClips = Boolean(jobResult?.shorts?.length) || studioClips.length > 0;

  const handleSelectCampaignForWork = useCallback((campaign: Campaign) => {
    setActiveCampaign(campaign);
    setViewMode('clipper');
    if (campaign.status === 'active') {
      void updateCampaign(campaign.id, { status: 'working' })
        .then((updated) => setActiveCampaign(updated))
        .catch(() => {});
    }
    if (campaign.source_url) {
      toast.success(`Campaign "${campaign.title}" dimuat. URL VOD terisi otomatis.`);
    } else {
      toast.info(`Campaign "${campaign.title}" aktif. Tempel URL VOD YouTube untuk mulai memotong.`);
    }
  }, []);

  return (
    <div className="min-h-dvh flex flex-col bg-[#0A0A0F] text-[#F8FAFC] selection:bg-violet-600/30 selection:text-violet-300 w-full max-w-full overflow-x-clip font-sans">
      <div className="ambient-bg" aria-hidden="true" />
      <Toaster position="top-right" richColors theme="dark" />
      <Header
        config={config}
        historyCount={historyCount}
        view={viewMode}
        studioAvailable={hasStudioClips}
        onChangeView={setViewMode}
        onOpenHistory={() => setIsHistoryOpen(true)}
        onOpenSettings={() => setIsSettingsOpen(true)}
      />

      <main className="flex-1 w-full max-w-[1536px] mx-auto px-3.5 sm:px-6 lg:px-8 py-5 sm:py-6">
        {viewMode === 'campaigns' ? (
          <div className="w-full animate-in fade-in duration-200">
            <Suspense fallback={<div className="py-16 text-center text-sm text-zinc-400">Memuat Campaign Hub...</div>}>
              <CampaignHubView
                config={config}
                activeCampaignId={activeCampaign?.id ?? null}
                onSelectCampaign={handleSelectCampaignForWork}
                onOpenSettings={() => setIsSettingsOpen(true)}
              />
            </Suspense>
          </div>
        ) : viewMode === 'clipper' ? (
          <div className="w-full max-w-7xl mx-auto space-y-6 animate-in fade-in duration-200">
            <GeneratorForm
              config={config}
              isLoading={isLoading}
              onSubmit={handleGenerate}
              aspectRatio={aspectRatio}
              onAspectRatioChange={(ratio) => setAspectRatio(ratio)}
              subtitleStyle={subtitleStyle}
              onSubtitleStyleChange={(style) => setSubtitleStyle(style)}
              fontFamily={fontFamily}
              onFontFamilyChange={(font) => setFontFamily(font)}
              framingMode={framingMode}
              onFramingModeChange={(mode) => setFramingMode(mode)}
              activeCampaign={activeCampaign}
              onClearCampaign={() => setActiveCampaign(null)}
              onOpenCampaignHub={() => setViewMode('campaigns')}
            />

            {activeJob && (activeJob.status === 'running' || activeJob.status === 'queued' || activeJob.status === 'canceling') && (
              <div className="animate-in fade-in duration-300">
                <JobProgressCard
                  job={activeJob}
                  onCancel={handleCancel}
                  isCanceling={isCanceling}
                  pollingError={pollingError}
                  onRetry={handleRetryPolling}
                />
              </div>
            )}

            {review && (
              <div ref={reviewRef} className="animate-in fade-in duration-300 scroll-mt-4">
                <Suspense fallback={null}>
                  <ClipReviewPanel
                    key={review.folder_name}
                    analysis={review}
                    isBusy={isStartingRender}
                    onRender={handleRenderSelected}
                    onDiscard={handleDiscardReview}
                  />
                </Suspense>
              </div>
            )}

            {Boolean(jobResult?.shorts && jobResult.shorts.length > 0) && (
              <div className="flex justify-center sm:justify-end pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setViewMode('studio')}
                  className="text-xs h-9 px-4 text-violet-300 hover:text-white border-violet-800/60 bg-violet-950/40 hover:bg-violet-900/50 cursor-pointer flex items-center gap-2 transition-colors font-medium rounded-xl shadow-lg shadow-violet-950/20"
                >
                  <Film className="w-3.5 h-3.5 text-violet-400" />
                  <span>Buka Studio →</span>
                </Button>
              </div>
            )}
          </div>
        ) : viewMode === 'profile' ? (
          <div className="w-full animate-in fade-in duration-200">
            <Suspense fallback={<div className="py-16 text-center text-sm text-zinc-400">Memuat Profil &amp; Sosmed...</div>}>
              <ProfileHubView
                config={config}
                onConfigUpdated={(newConfig) => setConfig(newConfig)}
                onUseCampaign={handleSelectCampaignForWork}
                onOpenCampaignHub={() => setViewMode('campaigns')}
                onOpenClipInStudio={(clip, sessionClips) => {
                  setSelectedClip(clip);
                  setActiveClipList(sessionClips && sessionClips.length > 0 ? sessionClips : [clip]);
                  setViewMode('studio');
                }}
                onOpenSettings={() => setIsSettingsOpen(true)}
              />
            </Suspense>
          </div>
        ) : (
          <div className="w-full animate-in fade-in duration-200">
            <Suspense fallback={<div className="py-16 text-center text-sm text-zinc-400">Memuat Studio...</div>}>
              <StudioWorkspace
                clips={studioClips}
                selected={selectedClip}
                editable={editableClip}
                activeCampaign={activeCampaign}
                onSelect={setSelectedClip}
                onClipSaved={handleClipUpdated}
                onClipVideoUrlUpdated={handleClipVideoUrlUpdated}
                onNewClip={() => setViewMode('clipper')}
              />
            </Suspense>
          </div>
        )}
      </main>

      <div className="glow-divider w-full max-w-[1536px] mx-auto" aria-hidden="true" />
      <footer className="py-4 text-center text-xs text-zinc-500 w-full max-w-[1536px] mx-auto px-4 font-sans">
        <p>Reef Clipper • Studio Pemotong Video YouTube ke Klip Pendek</p>
      </footer>

      {isHistoryOpen && (
        <Suspense fallback={null}>
          <HistoryModal
            isOpen={isHistoryOpen}
            onClose={() => setIsHistoryOpen(false)}
            onHistoryChange={(newCount) => setHistoryCount(newCount)}
            onClipVideoUrlUpdated={handleClipVideoUrlUpdated}
            onResumeReview={(folder) => {
              setIsHistoryOpen(false);
              void openReview(folder);
            }}
            onSelectClipForStudio={(clip, sessionClips) => {
              setSelectedClip(clip);
              setActiveClipList(sessionClips && sessionClips.length > 0 ? sessionClips : [clip]);
              setViewMode('studio');
            }}
          />
        </Suspense>
      )}

      {isSettingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal
            isOpen={isSettingsOpen}
            onClose={() => setIsSettingsOpen(false)}
            config={config}
            onConfigUpdated={(newConfig) => setConfig(newConfig)}
          />
        </Suspense>
      )}
    </div>
  );
}

export default App;
