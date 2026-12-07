import { useState, useEffect, type FC } from 'react';
import {
  Video,
  Sparkles,
  Wand2,
  Users,
  User,
  Crop,
  Gamepad2,
  Layers,
  ClipboardPaste,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  HardDrive,
  Cloud,
  Check,
  AlertTriangle,
  Settings2,
  Edit3,
  FileText,
  UploadCloud,
  X,
  Volume2,
  Zap,
  Type,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  GeneratePayload,
  FramingMode,
  GamingLayout,
  SubtitleStyle,
  AppConfig,
  ProcessingMode,
  LLMProvider,
  TranscriberProvider,
  ModelOption,
  Campaign,
} from '../types';
import { fetchModels, formatIdr, formatPlatformLabel, testModel } from '../lib/api';
import { VisualPresetPicker } from './VisualPresetPicker';
import { FontFamilyPicker } from './FontFamilyPicker';
import { SubtitleVideoPreview } from './SubtitleVideoPreview';
import { TEXT_PRESETS, normalizePresetId } from '../lib/textPresets';
import { getDefaultFontForPreset } from '../lib/fontFamilyLibrary';
import { getIllustrationTranscript } from '../lib/illustrationTranscript';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from './ui/card';
import { Input } from './ui/input';
import { Tabs, TabsList, TabsTrigger } from './ui/tabs';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
export interface QuickSampleUrl {
  id: string;
  label: string;
  badge: string;
  url: string;
  framingMode: FramingMode;
  aspectRatio: string;
}

const QUICK_SAMPLE_URLS: QuickSampleUrl[] = [
  {
    id: 'podcast',
    label: 'Podcast Dialog',
    badge: 'Podcast',
    url: 'https://www.youtube.com/watch?v=0tUqIHwHDEc',
    framingMode: 'podcast',
    aspectRatio: '9:16',
  },
  {
    id: 'gaming',
    label: 'Gaming Stream',
    badge: 'Gaming',
    url: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
    framingMode: 'gaming',
    aspectRatio: '9:16',
  },
  {
    id: 'vlog',
    label: 'Vlog / Monolog',
    badge: 'Single',
    url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw',
    framingMode: 'single',
    aspectRatio: '9:16',
  },
  {
    id: 'center',
    label: 'Studio Center',
    badge: 'Center',
    url: 'https://www.youtube.com/watch?v=21X5lGlDOfg',
    framingMode: 'center',
    aspectRatio: '9:16',
  },
];

interface GeneratorFormProps {
  config: AppConfig | null;
  isLoading: boolean;
  onSubmit: (payload: GeneratePayload, reviewFirst: boolean) => void;
  aspectRatio?: string;
  onAspectRatioChange?: (ratio: string) => void;
  subtitleStyle?: SubtitleStyle;
  onSubtitleStyleChange?: (style: SubtitleStyle) => void;
  fontFamily?: string;
  onFontFamilyChange?: (font: string) => void;
  framingMode?: FramingMode;
  onFramingModeChange?: (mode: FramingMode) => void;
  activeCampaign?: Campaign | null;
  onClearCampaign?: () => void;
  onOpenCampaignHub?: () => void;
}

export const GeneratorForm: FC<GeneratorFormProps> = ({
  config,
  isLoading,
  onSubmit,
  aspectRatio: propAspectRatio,
  onAspectRatioChange,
  subtitleStyle: propSubtitleStyle,
  onSubtitleStyleChange,
  fontFamily: propFontFamily,
  onFontFamilyChange,
  framingMode: propFramingMode,
  onFramingModeChange,
  activeCampaign,
  onClearCampaign,
  onOpenCampaignHub,
}) => {
  // Creative parameters
  const [url, setUrl] = useState('');
  const [numClips, setNumClips] = useState(3);
  const [localAspectRatio, setLocalAspectRatio] = useState('9:16');
  const [localFramingMode, setLocalFramingMode] = useState<FramingMode>('podcast');
  const [localSubtitleStyle, setLocalSubtitleStyle] = useState<SubtitleStyle>('karaoke');
  const [subtitleTab, setSubtitleTab] = useState<'preset' | 'font'>('preset');
  const [customPreviewText, setCustomPreviewText] = useState<string | null>(null);
  const [isSubtitleOpen, setIsSubtitleOpen] = useState(false);
  const [isAdvancedOpen, setIsAdvancedOpen] = useState(false);
  const [cookiesFile, setCookiesFile] = useState<File | null>(null);

  const aspectRatio = propAspectRatio ?? localAspectRatio;
  const subtitleStyle = propSubtitleStyle ?? localSubtitleStyle;
  const framingMode = propFramingMode ?? localFramingMode;

  const syncedPreviewText = getIllustrationTranscript(aspectRatio, framingMode).text;
  const previewText = customPreviewText ?? syncedPreviewText;
  const handlePreviewTextChange = (nextText: string) => {
    setCustomPreviewText(
      nextText.trim().toLowerCase() === syncedPreviewText.toLowerCase() ? null : nextText
    );
  };

  const defaultFontForActivePreset = getDefaultFontForPreset(normalizePresetId(subtitleStyle));
  const [localFontFamily, setLocalFontFamily] = useState<string>(() => propFontFamily || defaultFontForActivePreset);
  const activeFont = propFontFamily ?? localFontFamily;

  const handleFontChange = (val: string) => {
    setLocalFontFamily(val);
    onFontFamilyChange?.(val);
  };

  const [gamingPreset, setGamingPreset] = useState<string>('auto');
  const [gamingLayout, setGamingLayout] = useState<GamingLayout>('cam_top');
  const [videoQuality, setVideoQuality] = useState('1080');
  const [autoDeleteSource, setAutoDeleteSource] = useState(
    () => config?.auto_delete_source_video ?? true
  );
  const [enableSfx, setEnableSfx] = useState<boolean>(true);
  const [removeSilence, setRemoveSilence] = useState<boolean>(false);
  const [reviewFirst, setReviewFirst] = useState<boolean>(false);

  const handleAspectRatioChange = (val: string) => {
    setLocalAspectRatio(val);
    onAspectRatioChange?.(val);
  };

  const handleSubtitleStyleChange = (val: SubtitleStyle) => {
    setLocalSubtitleStyle(val);
    onSubtitleStyleChange?.(val);
    if (val !== 'none') {
      const nextDefault = getDefaultFontForPreset(normalizePresetId(val));
      setLocalFontFamily(nextDefault);
      onFontFamilyChange?.(nextDefault);
    }
  };

  const handleFramingModeChange = (val: FramingMode) => {
    setLocalFramingMode(val);
    onFramingModeChange?.(val);
  };

  // Engine & Model parameters
  const [mode, setMode] = useState<ProcessingMode>(() =>
    config?.mode_default === 'api' || config?.mode_default === 'local' ? config.mode_default : 'local'
  );
  const [llmProvider, setLlmProvider] = useState<LLMProvider>(() =>
    config?.llm_provider === 'openai' ? 'openai' : 'gemini'
  );
  const [geminiModel, setGeminiModel] = useState(() => config?.gemini_model || 'gemini-3.5-flash');
  const [openaiModel, setOpenaiModel] = useState(() => config?.openai_model || 'gpt-4o-mini');
  const [isManualModelInput, setIsManualModelInput] = useState(false);
  const [transcriberProvider, setTranscriberProvider] = useState<TranscriberProvider>(() =>
    config?.transcriber_provider === 'whisper' ? 'whisper' : 'gemini'
  );
  const [geminiTranscriberModel, setGeminiTranscriberModel] = useState(
    () => config?.gemini_transcriber_model || 'gemini-3.5-transcribe'
  );
  const [whisperModel, setWhisperModel] = useState(() => config?.whisper_model || 'base');
  const [geminiModels, setGeminiModels] = useState<ModelOption[]>([
    { id: 'gemini-3.5-flash', name: 'gemini-3.5-flash (Direkomendasikan)' },
    { id: 'gemini-2.5-flash', name: 'gemini-2.5-flash (Cepat)' },
    { id: 'gemini-2.5-pro', name: 'gemini-2.5-pro (Analisis Mendalam)' },
  ]);
  const [openaiModels, setOpenaiModels] = useState<ModelOption[]>(() => {
    const list: ModelOption[] = [
      { id: 'gpt-4o-mini', name: 'gpt-4o-mini (Cepat & Ringan)' },
      { id: 'gpt-4o', name: 'gpt-4o (Standar)' },
      { id: 'gpt-4.1-mini', name: 'gpt-4.1-mini (Preview)' },
    ];
    if (config?.openai_model && !list.some((m) => m.id === config.openai_model)) {
      list.unshift({ id: config.openai_model, name: `${config.openai_model} (Aktif)` });
    }
    return list;
  });
  const [whisperModels] = useState<ModelOption[]>([
    { id: 'tiny', name: 'tiny (Sangat Cepat)' },
    { id: 'base', name: 'base (Standar Cepat)' },
    { id: 'small', name: 'small (Seimbang)' },
    { id: 'medium', name: 'medium (Akurasi Tinggi)' },
    { id: 'large-v3', name: 'large-v3 (Maksimal)' },
  ]);
  const [isFetchingModels, setIsFetchingModels] = useState(false);
  const [isTestingModel, setIsTestingModel] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);

  const [prevConfig, setPrevConfig] = useState(config);
  if (config && config !== prevConfig) {
    setPrevConfig(config);
    if (config.llm_provider === 'openai' || config.llm_provider === 'gemini') {
      setLlmProvider(config.llm_provider as LLMProvider);
    }
    if (config.gemini_model) {
      setGeminiModel(config.gemini_model);
    }
    if (config.openai_model) {
      setOpenaiModel(config.openai_model);
      setOpenaiModels((prev) => {
        if (!prev.some((m) => m.id === config.openai_model)) {
          return [{ id: config.openai_model, name: `${config.openai_model} (Aktif)` }, ...prev];
        }
        return prev;
      });
    }
    if (config.transcriber_provider === 'whisper' || config.transcriber_provider === 'gemini') {
      setTranscriberProvider(config.transcriber_provider as TranscriberProvider);
    }
    if (config.gemini_transcriber_model) {
      setGeminiTranscriberModel(config.gemini_transcriber_model);
    }
    if (config.whisper_model) {
      setWhisperModel(config.whisper_model);
    }
    if (config.mode_default === 'api' || config.mode_default === 'local') {
      setMode(config.mode_default as ProcessingMode);
    }
    if (typeof config.auto_delete_source_video === 'boolean') {
      setAutoDeleteSource(config.auto_delete_source_video);
    }
  }

  const campaignSourceKey = activeCampaign
    ? `${activeCampaign.id}:${activeCampaign.source_url ?? ''}`
    : '';
  const [prevCampaignSourceKey, setPrevCampaignSourceKey] = useState(campaignSourceKey);
  if (campaignSourceKey !== prevCampaignSourceKey) {
    setPrevCampaignSourceKey(campaignSourceKey);
    if (activeCampaign?.source_url) {
      setUrl(activeCampaign.source_url);
    }
  }

  const applyFetchedModels = (provider: LLMProvider, data: unknown, notify: boolean) => {
    const list = Array.isArray(data)
      ? data
      : Array.isArray((data as { models?: ModelOption[] })?.models)
        ? (data as { models: ModelOption[] }).models
        : [];
    if (list.length === 0) return;

    if (provider === 'gemini') {
      setGeminiModels(list);
      setGeminiModel((curr) => (list.some((m) => m.id === curr) ? curr : list[0].id));
    } else {
      setOpenaiModels(list);
      setOpenaiModel((curr) => (list.some((m) => m.id === curr) ? curr : list[0].id));
    }
    if (notify) {
      toast.success(`Daftar model ${provider.toUpperCase()} diperbarui (${list.length} model).`);
    }
  };

  const loadModels = async (forceRefresh: boolean = false) => {
    setIsFetchingModels(true);
    try {
      const data = await fetchModels(llmProvider, forceRefresh);
      applyFetchedModels(llmProvider, data, forceRefresh);
    } catch {
      if (forceRefresh) {
        toast.error('Gagal mengambil daftar model dari server.');
      }
    } finally {
      setIsFetchingModels(false);
    }
  };

  useEffect(() => {
    let alive = true;
    fetchModels(llmProvider, false)
      .then((data) => {
        if (alive) applyFetchedModels(llmProvider, data, false);
      })
      .catch(() => {
        // Fallback to default model options when server is unreachable
      });
    return () => {
      alive = false;
    };
  }, [llmProvider]);

  const handleTestModel = async () => {
    setIsTestingModel(true);
    setTestResult(null);
    const targetModel = llmProvider === 'gemini' ? geminiModel : openaiModel;
    try {
      const res = await testModel(llmProvider, targetModel);
      const msg = res.message || res.error || (res.success ? 'Model berhasil merespons.' : 'Pengujian model gagal.');
      setTestResult({ success: res.success, message: msg });
      if (res.success) {
        toast.success(msg);
      } else {
        toast.error(msg);
      }
    } catch {
      const failMsg = 'Koneksi ke endpoint pengujian model gagal.';
      setTestResult({ success: false, message: failMsg });
      toast.error(failMsg);
    } finally {
      setIsTestingModel(false);
    }
  };

  // Clipboard Paste Helper
  const handlePaste = async () => {
    try {
      if (!navigator.clipboard?.readText) {
        toast.error('Browser tidak mendukung pembacaan clipboard otomatis.');
        return;
      }
      const text = await navigator.clipboard.readText();
      if (!text || !text.trim()) {
        toast.warning('Clipboard kosong.');
        return;
      }
      const trimmed = text.trim();
      setUrl(trimmed);
      toast.success('URL video berhasil ditempel.');
    } catch {
      toast.error('Gagal membaca clipboard. Berikan izin clipboard pada browser.');
    }
  };

  const handleSelectQuickSample = (sample: QuickSampleUrl) => {
    setUrl(sample.url);
    handleFramingModeChange(sample.framingMode);
    if (aspectRatio !== sample.aspectRatio) {
      handleAspectRatioChange(sample.aspectRatio);
    }
    toast.info(`URL contoh ${sample.label} dimuat (${sample.badge}).`);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) {
      toast.error('Harap masukkan URL video YouTube.');
      return;
    }

    const payload: GeneratePayload = {
      url: url.trim(),
      num_clips: numClips,
      aspect_ratio: aspectRatio,
      framing_mode: framingMode,
      subtitle_style: subtitleStyle,
      font_family: activeFont,
      format: videoQuality,
      auto_delete_source_video: autoDeleteSource,
      mode,
      llm_provider: llmProvider,
      gemini_model: geminiModel,
      openai_model: openaiModel,
      transcriber_provider: transcriberProvider,
      gemini_transcriber_model: geminiTranscriberModel,
      whisper_model: whisperModel,
      cookies_file: cookiesFile || undefined,
      enable_sfx: enableSfx,
      remove_silence: removeSilence,
      campaign_id: activeCampaign?.id,
    };

    if (framingMode === 'gaming') {
      payload.gaming_preset = gamingPreset;
      payload.gaming_layout = gamingLayout;
    }

    onSubmit(payload, reviewFirst && mode === 'local');
  };

  const activePresetDef = TEXT_PRESETS.find((p) => p.id === normalizePresetId(subtitleStyle));

  return (
    <>
    <div className="flex flex-col items-center gap-3 pt-4 pb-2 text-center sm:pt-8">
      <Badge
        variant="outline"
        className="rounded-full border-violet-500/40 bg-violet-500/10 px-3 py-1 font-mono text-[11px] font-bold uppercase tracking-[0.08em] text-violet-200"
      >
        AI clipper YouTube · {mode.toUpperCase()}
      </Badge>
      <h1 className="max-w-3xl font-headline text-3xl font-extrabold leading-[1.1] tracking-tight text-white sm:text-5xl">
        Tempel link, dapat klip siap upload.
      </h1>
      <p className="max-w-xl text-sm text-zinc-400 sm:text-base">
        AI memilih momen terbaik, mengikuti wajah, dan menambah subtitle. Semua bisa dipoles lagi di Studio.
      </p>
    </div>
    <Card className="border border-white/[0.08] bg-[#12121A] text-zinc-100 shadow-md relative overflow-clip rounded-2xl w-full max-w-full">
      <form onSubmit={handleSubmit} className="p-3 sm:p-5 space-y-3.5 sm:space-y-4">
        <CardHeader className="sr-only">
          <CardTitle>
            <Video aria-hidden="true" />
            Pengaturan Klip
          </CardTitle>
          <CardDescription>Tempel URL YouTube dan tentukan parameter untuk memotong klip video.</CardDescription>
        </CardHeader>

        <CardContent className="p-0 space-y-4 sm:space-y-4.5">
          {activeCampaign && (
            <div className="rounded-xl border border-violet-500/40 bg-[#171528] p-3.5 sm:p-4 space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md border border-violet-400/40 bg-violet-950 px-2 py-0.5 text-xs font-semibold text-violet-200">
                      Campaign Aktif · {formatPlatformLabel(activeCampaign.platform)}
                    </span>
                    <span className="font-mono text-xs font-bold text-emerald-300">
                      CPM {formatIdr(activeCampaign.cpm_idr)}/1K · Skor {activeCampaign.profit_score}/100
                    </span>
                  </div>
                  <p className="font-headline text-sm sm:text-base font-bold text-zinc-100 break-words">
                    {activeCampaign.title}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {onOpenCampaignHub && (
                    <button
                      type="button"
                      onClick={onOpenCampaignHub}
                      className="min-h-[44px] px-3 rounded-lg border border-zinc-700 bg-zinc-900 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                    >
                      Ganti
                    </button>
                  )}
                  {onClearCampaign && (
                    <button
                      type="button"
                      onClick={onClearCampaign}
                      className="min-h-[44px] px-3 rounded-lg border border-zinc-700 bg-zinc-900 text-xs font-semibold text-zinc-300 hover:bg-zinc-800 hover:text-white inline-flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Lepas Campaign</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-zinc-300">
                <span>
                  <strong className="text-zinc-100">Durasi:</strong>{' '}
                  {activeCampaign.min_duration_sec > 0 || activeCampaign.max_duration_sec > 0
                    ? `${activeCampaign.min_duration_sec || 0}-${activeCampaign.max_duration_sec || 'bebas'} dtk`
                    : 'Bebas'}
                </span>
                {activeCampaign.required_hashtags.length > 0 && (
                  <span className="font-mono text-cyan-200">
                    {activeCampaign.required_hashtags.join(' ')}
                  </span>
                )}
                {activeCampaign.sound_note && (
                  <span>
                    <strong className="text-zinc-100">Sound:</strong> {activeCampaign.sound_note}
                  </span>
                )}
                {activeCampaign.forbidden_rules && (
                  <span className="text-amber-300">
                    <strong className="text-amber-200">Larangan:</strong> {activeCampaign.forbidden_rules}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* 1. URL Input Field */}
          <div className="space-y-1.5">
            <label
              htmlFor="youtube-url"
              className="text-xs sm:text-sm font-semibold uppercase tracking-wider text-zinc-200 flex items-center gap-1.5 cursor-pointer font-headline"
            >
              <span>URL Video YouTube</span>
            </label>
            <div className="relative flex items-center rounded-2xl bg-gradient-to-r from-violet-500/80 to-cyan-400/60 p-[2px] shadow-[0_16px_48px_rgba(139,92,246,0.2)]">
              <Input
                id="youtube-url"
                type="url"
                required
                placeholder="https://www.youtube.com/watch?v=..."
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                disabled={isLoading}
                className="w-full h-12 sm:h-14 pl-4 pr-28 rounded-[14px] bg-[#0f0f18] border-0 text-zinc-100 placeholder-zinc-500 focus-visible:border-violet-500 focus-visible:ring-violet-500 text-sm sm:text-base font-medium transition-colors"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handlePaste}
                className="absolute right-3 h-8 sm:h-9 px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 border-zinc-700/80 text-xs sm:text-sm text-zinc-200 flex items-center gap-1.5 font-medium cursor-pointer"
                title="Tempel dari Clipboard"
                aria-label="Tempel URL dari Clipboard"
              >
                <ClipboardPaste className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                <span>Tempel</span>
              </Button>
            </div>

            {/* Quick Sample URL Pills */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-xs font-semibold text-zinc-400 select-none">
                Contoh URL:
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {QUICK_SAMPLE_URLS.map((sample) => {
                  const isCurrent = url === sample.url;
                  return (
                    <button
                      key={sample.id}
                      type="button"
                      onClick={() => handleSelectQuickSample(sample)}
                      className={`card-hover-lift text-xs px-3 py-2 min-h-[44px] rounded-lg border transition-all flex items-center gap-1.5 font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${
                        isCurrent
                          ? 'bg-violet-950/80 border-violet-500/80 text-violet-100 ring-1 ring-violet-500/40'
                          : 'bg-zinc-950/70 border-zinc-800 text-zinc-300 hover:text-white hover:border-zinc-700 hover:bg-zinc-900/80'
                      }`}
                      title={`Muat contoh ${sample.label} (${sample.url})`}
                      aria-label={`Pilih URL contoh ${sample.label}`}
                    >
                      <span className="font-semibold">{sample.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 2. Pengaturan Inti: Rasio Aspek & Target Jumlah Klip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
            {/* Rasio Aspek */}
            <div className="p-3 sm:p-3.5 rounded-xl border border-white/[0.08] bg-zinc-950/60 space-y-2">
              <label className="text-xs sm:text-sm font-semibold text-zinc-200 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-violet-400" />
                <span>Rasio Aspek</span>
              </label>
              <div className="grid grid-cols-3 gap-1.5 sm:gap-2" role="radiogroup" aria-label="Pilih Rasio Aspek Video">
                {[
                  { id: '9:16', label: '9:16', desc: 'Vertikal' },
                  { id: '1:1', label: '1:1', desc: 'Persegi' },
                  { id: '16:9', label: '16:9', desc: 'Lanskap' },
                ].map((ar) => (
                  <button
                    key={ar.id}
                    type="button"
                    role="radio"
                    aria-checked={aspectRatio === ar.id}
                    onClick={() => handleAspectRatioChange(ar.id)}
                    className={`card-hover-lift min-h-[44px] py-2 px-2 sm:px-3 rounded-lg border text-center transition-colors cursor-pointer flex flex-col items-center justify-center ${
                      aspectRatio === ar.id
                        ? 'bg-violet-600 text-white border-violet-500 font-semibold shadow-sm'
                        : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/80'
                    }`}
                  >
                    <div className="text-sm sm:text-base font-bold font-mono">{ar.label}</div>
                    <div className="text-xs text-zinc-300/80 mt-0.5">{ar.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Target Jumlah Klip */}
            <div className="p-3 sm:p-3.5 rounded-xl border border-white/[0.08] bg-zinc-950/60 space-y-2 flex flex-col justify-between">
              <div className="flex justify-between items-center">
                <label htmlFor="num-clips" className="text-xs sm:text-sm font-semibold text-zinc-200 cursor-pointer">
                  Jumlah Klip
                </label>
                <Badge variant="default" className="text-xs sm:text-sm font-mono font-bold px-2 py-0.5 bg-violet-600 text-white">
                  {numClips} Klip
                </Badge>
              </div>
              <div className="min-h-[44px] flex items-center">
                <input
                  id="num-clips"
                  type="range"
                  min="1"
                  max="10"
                  step="1"
                  value={numClips}
                  onChange={(e) => setNumClips(parseInt(e.target.value, 10))}
                  aria-label="Jumlah klip yang dihasilkan"
                  className="w-full accent-violet-500 h-2 bg-zinc-800 rounded-lg appearance-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
                />
              </div>
              <div className="flex justify-between text-xs font-semibold text-zinc-400 px-0.5 font-mono" aria-hidden="true">
                <span>1</span>
                <span>3</span>
                <span>5</span>
                <span>8</span>
                <span>10</span>
              </div>
              {numClips > 5 && (
                <p className="text-[11px] leading-snug text-zinc-300">
                  Target &gt;5 klip butuh video cukup panjang dan waktu render lebih lama.
                </p>
              )}
            </div>
          </div>

          {/* 3. Mode Framing Kamera */}
          <div className="space-y-2">
            <label className="text-sm sm:text-base font-bold text-zinc-100 flex items-center gap-2">
              <Video className="w-4 h-4 text-cyan-400" />
              <span>Mode Framing Kamera</span>
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 sm:gap-2.5" role="radiogroup" aria-label="Mode Framing Kamera">
              {[
                {
                  id: 'podcast',
                  label: 'Podcast Multi',
                  desc: 'Auto track speaker',
                  icon: Users,
                  iconColor: 'text-sky-400',
                  badgeBg: 'bg-sky-500/15',
                  activeBorder: 'border-sky-500',
                  activeBg: 'bg-sky-950/40',
                },
                {
                  id: 'dual',
                  label: 'Dual Wajah',
                  desc: 'Split 2 bagian',
                  icon: Layers,
                  iconColor: 'text-violet-400',
                  badgeBg: 'bg-violet-500/15',
                  activeBorder: 'border-violet-500',
                  activeBg: 'bg-violet-950/40',
                },
                {
                  id: 'single',
                  label: 'Single Face',
                  desc: 'Kunci 1 wajah',
                  icon: User,
                  iconColor: 'text-amber-400',
                  badgeBg: 'bg-amber-500/15',
                  activeBorder: 'border-amber-500',
                  activeBg: 'bg-amber-950/40',
                },
                {
                  id: 'center',
                  label: 'Center Crop',
                  desc: 'Tengah statis',
                  icon: Crop,
                  iconColor: 'text-emerald-400',
                  badgeBg: 'bg-emerald-500/15',
                  activeBorder: 'border-emerald-500',
                  activeBg: 'bg-emerald-950/40',
                },
                {
                  id: 'gaming',
                  label: 'Gaming 2-Layer',
                  desc: 'Facecam + game',
                  icon: Gamepad2,
                  iconColor: 'text-fuchsia-400',
                  badgeBg: 'bg-fuchsia-500/15',
                  activeBorder: 'border-fuchsia-500',
                  activeBg: 'bg-fuchsia-950/40',
                },
              ].map((m) => {
                const Icon = m.icon;
                const isSelected = framingMode === m.id;
                return (
                  <button
                    type="button"
                    key={m.id}
                    role="radio"
                    aria-checked={isSelected}
                    onClick={() => handleFramingModeChange(m.id as FramingMode)}
                    className={`group card-hover-lift min-h-[64px] sm:min-h-[72px] p-2.5 sm:p-3 rounded-xl border text-left transition-all cursor-pointer ${
                      isSelected
                        ? `${m.activeBg} ${m.activeBorder} text-white shadow-sm`
                        : 'bg-zinc-950/60 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900/60 hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                      <div className={`p-1 rounded-md shrink-0 flex items-center justify-center transition-colors ${m.badgeBg}`}>
                        <Icon className={`w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 ${m.iconColor}`} />
                      </div>
                      <span className={`text-sm sm:text-base font-bold truncate ${isSelected ? 'text-white' : 'text-zinc-200'}`}>
                        {m.label}
                      </span>
                    </div>
                    <div className="text-xs sm:text-sm text-zinc-300 font-medium mt-1 truncate pl-0.5">
                      {m.desc}
                    </div>
                  </button>
                );
              })}
            </div>

            {framingMode === 'gaming' && (
              <div className="p-3 sm:p-3.5 rounded-xl bg-zinc-950/80 border border-zinc-800 space-y-3 mt-2">
                {/* 1. Susunan Layout 9:16 */}
                <div className="space-y-1.5">
                  <label className="text-xs sm:text-sm font-bold text-zinc-200 flex items-center gap-2">
                    <Layers className="w-3.5 h-3.5 text-fuchsia-400" />
                    <span>Susunan Layout 9:16</span>
                  </label>
                  <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Susunan Layout Gaming">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={gamingLayout === 'cam_top'}
                      onClick={() => setGamingLayout('cam_top')}
                      className={`min-h-[48px] p-2 sm:p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
                        gamingLayout === 'cam_top'
                          ? 'bg-fuchsia-950/50 border-fuchsia-500 text-white shadow-sm ring-1 ring-fuchsia-500/50'
                          : 'bg-zinc-900 border-zinc-700/70 text-zinc-300 hover:text-white hover:bg-zinc-850 hover:border-zinc-600'
                      }`}
                    >
                      <div className="text-xs sm:text-sm font-bold truncate">Facecam Atas</div>
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={gamingLayout === 'cam_bottom'}
                      onClick={() => setGamingLayout('cam_bottom')}
                      className={`min-h-[48px] p-2 sm:p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
                        gamingLayout === 'cam_bottom'
                          ? 'bg-fuchsia-950/50 border-fuchsia-500 text-white shadow-sm ring-1 ring-fuchsia-500/50'
                          : 'bg-zinc-900 border-zinc-700/70 text-zinc-300 hover:text-white hover:bg-zinc-850 hover:border-zinc-600'
                      }`}
                    >
                      <div className="text-xs sm:text-sm font-bold truncate">Gameplay Atas</div>
                      <div className="text-[11px] sm:text-xs text-zinc-400 font-medium truncate">Facecam Bawah (Klasik)</div>
                    </button>
                  </div>
                </div>

                {/* 2. Posisi Webcam di Video Sumber */}
                <div className="space-y-1.5">
                  <label htmlFor="generator-gaming-preset" className="text-xs sm:text-sm font-bold text-zinc-200 flex items-center gap-2">
                    <Gamepad2 className="w-3.5 h-3.5 text-fuchsia-400" />
                    <span>Posisi Webcam di Video Sumber</span>
                  </label>
                  <select
                    id="generator-gaming-preset"
                    value={gamingPreset}
                    onChange={(e) => setGamingPreset(e.target.value)}
                    className="w-full h-10 px-3 rounded-lg bg-zinc-900 border border-zinc-700/80 text-zinc-100 text-sm sm:text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 font-medium cursor-pointer"
                  >
                    <option value="auto">Deteksi Otomatis (AI)</option>
                    <option value="clean_2layer_bottom_right">Kanan Bawah</option>
                    <option value="clean_2layer_bottom_left">Kiri Bawah</option>
                    <option value="clean_2layer_top_right">Kanan Atas</option>
                    <option value="clean_2layer_top_left">Kiri Atas</option>
                    <option value="discord_top_cam_bottom_right">Squad Atas + Webcam Kanan Bawah (3-Layer)</option>
                  </select>
                </div>
              </div>
            )}
          </div>

          {/* 4. Subtitle & Tipografi (Collapsible Accordion) */}
          <div className="rounded-xl border border-white/[0.08] bg-zinc-950/70 overflow-clip">
            <button
              type="button"
              onClick={() => setIsSubtitleOpen((prev) => !prev)}
              className="w-full min-h-[44px] sm:min-h-[48px] flex items-center justify-between px-3.5 py-2.5 text-sm sm:text-base font-bold text-zinc-200 hover:text-white transition-colors cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
            >
              <div className="flex items-center gap-2">
                <Type className="w-4 h-4 sm:w-5 sm:h-5 text-violet-400 shrink-0" />
                <span className="font-headline">Gaya & Preset Subtitle</span>
              </div>
              {isSubtitleOpen ? (
                <ChevronUp className="w-4 h-4 text-zinc-400 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-zinc-400 shrink-0" />
              )}
            </button>

            {isSubtitleOpen && (
              <div className="p-3.5 sm:p-5 border-t border-white/[0.08] space-y-3.5 sm:space-y-4 bg-zinc-950/90 animate-in fade-in duration-200 lg:grid lg:grid-cols-[minmax(340px,400px)_minmax(0,1fr)] lg:gap-5 lg:items-start lg:space-y-0">
                <div className="min-w-0 lg:sticky lg:top-4">
                  <SubtitleVideoPreview
                    subtitleStyle={subtitleStyle}
                    activeFont={activeFont}
                    aspectRatio={aspectRatio}
                    previewText={previewText}
                    onPreviewTextChange={handlePreviewTextChange}
                    framingMode={framingMode}
                    gamingLayout={gamingLayout}
                  />
                </div>

                {/* Segmented Control Tabs */}
                <div className="space-y-3 pt-1 min-w-0">
                  <div className="grid grid-cols-2 p-1 bg-zinc-950 border border-zinc-800/90 rounded-xl gap-1.5" role="tablist">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={subtitleTab === 'preset'}
                      onClick={() => setSubtitleTab('preset')}
                      className={`min-w-0 min-h-[44px] py-2 px-2.5 sm:px-3.5 rounded-lg text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 overflow-hidden transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${
                        subtitleTab === 'preset'
                          ? 'bg-violet-600 text-white shadow-sm'
                          : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900/60'
                      }`}
                    >
                      <span className="truncate">Gaya Preset</span>
                      {subtitleStyle !== 'none' && (
                        <span className="hidden sm:inline-block text-xs font-mono font-medium px-2 py-0.5 rounded bg-violet-700/80 text-violet-100 truncate max-w-[100px]">
                          {activePresetDef?.name?.split(' ')[0] || 'Aktif'}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={subtitleTab === 'font'}
                      onClick={() => setSubtitleTab('font')}
                      className={`min-w-0 min-h-[44px] py-2 px-2.5 sm:px-3.5 rounded-lg text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 overflow-hidden transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${
                        subtitleTab === 'font'
                          ? 'bg-violet-600 text-white shadow-sm'
                          : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900/60'
                      }`}
                    >
                      <span className="truncate">Pilihan Font</span>
                      <span className="hidden sm:inline-block text-xs font-mono font-medium px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 truncate max-w-[110px]">
                        {activeFont}
                      </span>
                    </button>
                  </div>

                  {/* Inline Picker Panes */}
                  {subtitleTab === 'preset' ? (
                    <div className="pt-1 animate-in fade-in duration-150">
                      <VisualPresetPicker
                        selectedStyle={subtitleStyle}
                        onSelectPreset={handleSubtitleStyleChange}
                        compact={false}
                        hideHeader={true}
                        gridOnDesktop
                      />
                    </div>
                  ) : (
                    <div className="pt-1 space-y-2 animate-in fade-in duration-150">
                      {subtitleStyle === 'none' && (
                        <div className="p-2.5 rounded-lg bg-amber-950/30 border border-amber-800/40 text-xs sm:text-sm text-amber-300 flex items-center gap-2">
                          <AlertTriangle className="w-4 h-4 shrink-0" />
                          <span>Subtitle saat ini nonaktif. Font yang dipilih akan otomatis diterapkan saat mengaktifkan preset subtitle.</span>
                        </div>
                      )}
                      <FontFamilyPicker
                        selectedFont={activeFont}
                        onSelectFont={handleFontChange}
                        presetDefaultFont={defaultFontForActivePreset}
                        compact={false}
                      />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 5. Pengaturan Lanjutan (Accordion) */}
          <div className="rounded-xl border border-white/[0.08] bg-zinc-950/40 overflow-hidden">
            <button
              type="button"
              onClick={() => setIsAdvancedOpen((prev) => !prev)}
              className="w-full min-h-[44px] sm:min-h-[48px] flex items-center justify-between px-3.5 py-2.5 text-sm sm:text-base font-bold text-zinc-200 hover:text-white transition-colors cursor-pointer select-none"
            >
              <div className="flex items-center gap-2">
                <Settings2 className="w-4 h-4 sm:w-5 sm:h-5 text-violet-400 shrink-0" />
                <span>Pengaturan Lanjutan (Resolusi & AI)</span>
              </div>
              {isAdvancedOpen ? <ChevronUp className="w-4 h-4 text-zinc-400 shrink-0" /> : <ChevronDown className="w-4 h-4 text-zinc-400 shrink-0" />}
            </button>

            {isAdvancedOpen && (
              <div className="p-3.5 sm:p-4 border-t border-white/[0.08] space-y-4 bg-zinc-950/90 text-sm sm:text-base">
                {/* Engine Selector */}
                <div className="space-y-2">
                  <span className="text-sm sm:text-base font-bold text-zinc-100 block">Mode Engine</span>
                  <Tabs value={mode} onValueChange={(val) => setMode(val as ProcessingMode)} className="w-full">
                    <TabsList className="grid grid-cols-2 w-full h-auto p-1.5 bg-zinc-900 border border-zinc-800 rounded-lg gap-1.5">
                      <TabsTrigger
                        value="local"
                        className="py-2 px-3 text-sm sm:text-base font-semibold cursor-pointer data-active:bg-violet-600 data-active:text-white"
                      >
                        <HardDrive className="w-4 h-4 mr-2" />
                        <span>Lokal</span>
                      </TabsTrigger>
                      <TabsTrigger
                        value="api"
                        className="py-2 px-3 text-sm sm:text-base font-semibold cursor-pointer data-active:bg-cyan-600 data-active:text-white"
                      >
                        <Cloud className="w-4 h-4 mr-2" />
                        <span>Cloud API</span>
                      </TabsTrigger>
                    </TabsList>
                  </Tabs>
                </div>

                {/* Resolusi */}
                <div className="space-y-2">
                  <span className="text-sm sm:text-base font-bold text-zinc-100 block">Resolusi Video</span>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {[
                      { id: '720', label: '720p HD' },
                      { id: '1080', label: '1080p FHD' },
                      { id: '1440', label: '1440p QHD' },
                      { id: '2160', label: '2160p 4K' },
                    ].map((q) => (
                      <button
                        type="button"
                        key={q.id}
                        onClick={() => setVideoQuality(q.id)}
                        className={`py-2 px-2.5 rounded-lg border text-center transition-colors cursor-pointer text-sm sm:text-base font-semibold ${
                          videoQuality === q.id
                            ? 'bg-violet-600 border-violet-500 text-white'
                            : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:text-zinc-100'
                        }`}
                      >
                        {q.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Model LLM Provider & Selector */}
                <div className="space-y-2.5 pt-2 border-t border-zinc-800">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="llm-provider" className="text-sm sm:text-base font-semibold text-zinc-100 block mb-1.5">
                        Penyedia LLM
                      </label>
                      <select
                        id="llm-provider"
                        value={llmProvider}
                        onChange={(e) => setLlmProvider(e.target.value as LLMProvider)}
                        className="w-full h-10 px-3 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-100 text-sm sm:text-base font-medium cursor-pointer"
                      >
                        <option value="gemini">Google Gemini</option>
                        <option value="openai">OpenAI / Kompatibel</option>
                      </select>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label htmlFor="llm-model" className="text-sm sm:text-base font-semibold text-zinc-100">
                          Model
                        </label>
                        <div className="flex items-center gap-2 text-xs sm:text-sm">
                          <button
                            type="button"
                            onClick={() => setIsManualModelInput(!isManualModelInput)}
                            className="text-zinc-400 hover:text-white cursor-pointer flex items-center gap-1 transition-colors"
                            title={isManualModelInput ? 'Pilih dari daftar model' : 'Ketik nama model kustom secara manual'}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline text-xs">{isManualModelInput ? 'Daftar' : 'Manual'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => loadModels(true)}
                            disabled={isFetchingModels}
                            className="text-violet-400 hover:text-white cursor-pointer"
                            title="Refresh daftar model dari API"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${isFetchingModels ? 'animate-spin' : ''}`} />
                          </button>
                          <button
                            type="button"
                            onClick={handleTestModel}
                            disabled={isTestingModel}
                            className="text-cyan-400 hover:text-white cursor-pointer"
                            title="Tes ping respons model"
                          >
                            {isTestingModel ? 'Tes...' : 'Ping'}
                          </button>
                        </div>
                      </div>
                      {isManualModelInput ? (
                        <Input
                          id="llm-model"
                          type="text"
                          placeholder={llmProvider === 'gemini' ? 'gemini-3.5-flash' : 'claude-sonnet-4-6-free'}
                          value={llmProvider === 'gemini' ? geminiModel : openaiModel}
                          onChange={(e) =>
                            llmProvider === 'gemini'
                              ? setGeminiModel(e.target.value)
                              : setOpenaiModel(e.target.value)
                          }
                          className="w-full h-10 px-3 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-100 text-sm sm:text-base font-mono"
                        />
                      ) : (
                        <select
                          id="llm-model"
                          value={llmProvider === 'gemini' ? geminiModel : openaiModel}
                          onChange={(e) =>
                            llmProvider === 'gemini'
                              ? setGeminiModel(e.target.value)
                              : setOpenaiModel(e.target.value)
                          }
                          className="w-full h-10 px-3 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-100 text-sm sm:text-base font-mono cursor-pointer"
                        >
                          {(llmProvider === 'gemini' ? geminiModels : openaiModels).map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name || m.id}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  </div>

                  {testResult && (
                    <div className={`text-xs sm:text-sm flex items-center gap-1.5 ${testResult.success ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {testResult.success ? <Check className="w-3.5 h-3.5 shrink-0" /> : <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
                      <span className="truncate">{testResult.message}</span>
                    </div>
                  )}
                </div>

                {/* Transcriber Selector */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-zinc-800">
                  <div>
                    <label htmlFor="transcriber-provider" className="text-sm sm:text-base font-semibold text-zinc-100 block mb-1.5">
                      Transkripsi Audio
                    </label>
                    <select
                      id="transcriber-provider"
                      value={transcriberProvider}
                      onChange={(e) => setTranscriberProvider(e.target.value as TranscriberProvider)}
                      className="w-full h-10 px-3 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-100 text-sm sm:text-base font-medium cursor-pointer"
                    >
                      <option value="gemini">Google Gemini Audio</option>
                      <option value="whisper">Faster-Whisper Lokal</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="transcriber-model" className="text-sm sm:text-base font-semibold text-zinc-100 block mb-1.5">
                      Model Transkripsi
                    </label>
                    {transcriberProvider === 'whisper' ? (
                      <select
                        id="transcriber-model"
                        value={whisperModel}
                        onChange={(e) => setWhisperModel(e.target.value)}
                        className="w-full h-10 px-3 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-100 text-sm sm:text-base font-mono cursor-pointer"
                      >
                        {whisperModels.map((wm) => (
                          <option key={wm.id} value={wm.id}>
                            {wm.name || wm.id}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <select
                        id="transcriber-model"
                        value={geminiTranscriberModel}
                        onChange={(e) => setGeminiTranscriberModel(e.target.value)}
                        className="w-full h-10 px-3 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-100 text-sm sm:text-base font-mono cursor-pointer"
                      >
                        <option value="gemini-3.5-transcribe">gemini-3.5-transcribe</option>
                        <option value="gemini-2.5-flash">gemini-2.5-flash</option>
                      </select>
                    )}
                  </div>
                </div>

                {/* Fitur Retensi Viral (Sound Design & Silence Cutter) */}
                <div className="pt-3 border-t border-zinc-800 space-y-2.5">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-violet-400" />
                    <span className="text-sm font-bold text-zinc-100">Optimasi Retensi &amp; Audio (Viral Boost)</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {/* Auto SFX Layering */}
                    <label
                      htmlFor="enable-sfx-toggle"
                      className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer select-none transition-colors ${
                        enableSfx ? 'bg-violet-950/20 border-violet-500/40 text-white' : 'bg-zinc-900/60 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      <input
                        id="enable-sfx-toggle"
                        type="checkbox"
                        checked={enableSfx}
                        onChange={(e) => setEnableSfx(e.target.checked)}
                        className="w-4 h-4 mt-0.5 rounded border-zinc-700 bg-zinc-900 text-violet-600 focus-visible:ring-2 focus-visible:ring-violet-500 accent-violet-600 cursor-pointer shrink-0"
                      />
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5 font-semibold text-xs sm:text-sm">
                          <Volume2 className="w-3.5 h-3.5 text-violet-400" />
                          <span>Smart Sound Design (SFX)</span>
                        </div>
                        <p className="text-[11px] leading-relaxed text-zinc-400">
                          Auto layering whoosh &amp; pop pada kata penekanan subtitle.
                        </p>
                      </div>
                    </label>

                    {/* Silence Cutter */}
                    <label
                      htmlFor="remove-silence-toggle"
                      className={`flex items-start gap-2.5 p-3 rounded-lg border cursor-pointer select-none transition-colors ${
                        removeSilence ? 'bg-cyan-950/20 border-cyan-500/40 text-white' : 'bg-zinc-900/60 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      <input
                        id="remove-silence-toggle"
                        type="checkbox"
                        checked={removeSilence}
                        onChange={(e) => setRemoveSilence(e.target.checked)}
                        className="w-4 h-4 mt-0.5 rounded border-zinc-700 bg-zinc-900 text-cyan-600 focus-visible:ring-2 focus-visible:ring-cyan-500 accent-cyan-600 cursor-pointer shrink-0"
                      />
                      <div className="space-y-1">
                        <div className="flex items-center gap-1.5 font-semibold text-xs sm:text-sm">
                          <Zap className="w-3.5 h-3.5 text-cyan-400" />
                          <span>Pangkas Jeda Hening</span>
                        </div>
                        <p className="text-[11px] leading-relaxed text-zinc-400">
                          Hilangkan dead air (&gt;0.45s) agar ritme bicara padat &amp; cepat.
                        </p>
                      </div>
                    </label>
                  </div>
                </div>

                {/* Auto Delete Master Checkbox */}
                <div className="pt-2 border-t border-zinc-800">
                  <label htmlFor="auto-delete-form" className="flex items-center gap-2 cursor-pointer text-zinc-300 hover:text-white select-none">
                    <input
                      id="auto-delete-form"
                      type="checkbox"
                      checked={autoDeleteSource}
                      onChange={(e) => setAutoDeleteSource(e.target.checked)}
                      className="w-4 h-4 rounded border-zinc-700 bg-zinc-900 text-violet-600 focus-visible:ring-2 focus-visible:ring-violet-500 accent-violet-600 cursor-pointer shrink-0"
                    />
                    <span className="text-xs sm:text-sm">Hapus file master setelah selesai</span>
                  </label>
                </div>

                {/* cookies.txt YouTube (Opsional) */}
                <div className="pt-2 border-t border-zinc-800 space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <label htmlFor="cookies-upload" className="text-xs sm:text-sm font-semibold text-zinc-200 flex items-center gap-1.5 cursor-pointer">
                      <FileText className="w-3.5 h-3.5 text-violet-400" />
                      <span>cookies.txt YouTube (Opsional)</span>
                    </label>
                    <span className="text-[11px] text-zinc-400" title="Bypass proteksi bot YouTube, video login-only, dan download resolusi 4K">
                      Bypass bot check & unduh 4K
                    </span>
                  </div>
                  <div>
                    <input
                      id="cookies-upload"
                      type="file"
                      accept=".txt"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          setCookiesFile(file);
                          toast.success(`cookies.txt dimuat: ${file.name}`);
                        }
                      }}
                      className="hidden"
                    />
                    {cookiesFile ? (
                      <div className="flex items-center justify-between w-full px-3 py-2 rounded-lg bg-zinc-900 border border-violet-500/40 text-xs text-zinc-200">
                        <div className="flex items-center gap-2 truncate">
                          <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                          <span className="truncate font-mono">{cookiesFile.name}</span>
                          <span className="text-zinc-500">({(cookiesFile.size / 1024).toFixed(1)} KB)</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setCookiesFile(null);
                            toast.info('cookies.txt dihapus');
                          }}
                          className="p-1 hover:bg-zinc-800 rounded text-zinc-400 hover:text-white transition-colors cursor-pointer"
                          title="Hapus cookies.txt"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <label
                        htmlFor="cookies-upload"
                        className="flex items-center justify-center gap-2 w-full px-3 py-2.5 rounded-lg bg-zinc-900 hover:bg-zinc-800/80 border border-dashed border-zinc-700 hover:border-violet-500/60 text-xs text-zinc-300 hover:text-white transition-all cursor-pointer font-medium"
                      >
                        <UploadCloud className="w-4 h-4 text-zinc-400" />
                        <span>Pilih berkas cookies.txt (Netscape format)</span>
                      </label>
                    )}
                  </div>
                  <p className="text-[11px] text-zinc-500 leading-relaxed">
                    Dibutuhkan untuk video dengan batasan umur, YouTube Member, atau download 4K. Ekspor cookie browser via ekstensi "Get cookies.txt LOCALLY". File otomatis dihapus setelah download.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Review sebelum render (hanya Local Engine) */}
          <label
            htmlFor="review-first-toggle"
            className={`flex items-start gap-2.5 p-3 rounded-lg border select-none transition-colors ${
              mode !== 'local'
                ? 'opacity-50 bg-zinc-900/60 border-zinc-800 text-zinc-500'
                : reviewFirst
                ? 'bg-violet-950/20 border-violet-500/40 text-white cursor-pointer'
                : 'bg-zinc-900/60 border-zinc-800 text-zinc-400 hover:text-zinc-200 cursor-pointer'
            }`}
          >
            <input
              id="review-first-toggle"
              type="checkbox"
              checked={reviewFirst && mode === 'local'}
              disabled={mode !== 'local'}
              onChange={(e) => setReviewFirst(e.target.checked)}
              className="w-4 h-4 mt-0.5 rounded border-zinc-700 bg-zinc-900 accent-violet-600 focus-visible:ring-2 focus-visible:ring-violet-500 cursor-pointer shrink-0"
            />
            <div className="space-y-1">
              <div className="font-semibold text-xs sm:text-sm">Lihat klip pilihan AI sebelum render</div>
              <p className="text-[11px] leading-relaxed text-zinc-400">
                {mode === 'local'
                  ? 'AI menganalisis video dulu. Kamu pilih klip mana yang dirender.'
                  : 'Hanya tersedia di Local Engine.'}
              </p>
            </div>
          </label>

          {/* 6. Grand Primary Submit Button */}
          <Button
            type="submit"
            variant="default"
            size="lg"
            disabled={isLoading || !url.trim()}
            className="btn-shine w-full min-h-[48px] h-12 sm:h-14 rounded-xl text-white font-bold text-sm sm:text-base tracking-wide active:scale-[0.99] disabled:opacity-50 disabled:pointer-events-none disabled:!animation-none transition-all flex items-center justify-center gap-2.5 cursor-pointer font-headline shadow-lg shadow-violet-900/30"
          >
            {isLoading ? (
              <>
                <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                <span>Memproses Video...</span>
              </>
            ) : (
              <>
                <Wand2 className="w-5 h-5" />
                <span>{reviewFirst && mode === 'local' ? 'Analisis & Pilih Klip' : 'Buat Klip Video'}</span>
              </>
            )}
          </Button>
        </CardContent>
      </form>
    </Card>
    </>
  );
};
