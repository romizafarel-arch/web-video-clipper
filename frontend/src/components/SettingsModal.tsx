import { useState, useEffect, useCallback, type FC } from 'react';
import {
  X,
  Key,
  Settings,
  ExternalLink,
  Save,
  ShieldCheck,
  Cpu,
  RefreshCw,
  Globe,
  Link2,
  Trash2,
  Copy,
  Check,
  Radio,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import type {
  AppConfig,
  LLMProvider,
  ModelOption,
  SocialAccount,
  SocialTokenStatus,
  TunnelStatus,
} from '../types';
import {
  updateConfig,
  fetchConfig,
  fetchModels,
  fetchSocialAccounts,
  fetchTunnelStatus,
  startTunnel,
  stopTunnel,
  startTikTokOAuth,
  refreshSocialAccountToken,
  updateSocialAccount,
  deleteSocialAccount,
} from '../lib/api';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: AppConfig | null;
  onConfigUpdated: (config: AppConfig) => void;
}

type SettingsTab = 'engine' | 'social';

function tokenStatusMeta(status: SocialTokenStatus): { label: string; style: string } {
  if (status === 'valid') {
    return { label: 'Token Aktif', style: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300' };
  }
  if (status === 'expiring') {
    return { label: 'Segera Habis', style: 'border-amber-500/40 bg-amber-500/15 text-amber-300' };
  }
  return { label: 'Perlu Refresh', style: 'border-rose-500/40 bg-rose-500/15 text-rose-300' };
}

export const SettingsModal: FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  config,
  onConfigUpdated,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>('engine');

  const [geminiKey, setGeminiKey] = useState('');
  const [openaiKey, setOpenaiKey] = useState('');
  const [openaiBaseUrl, setOpenaiBaseUrl] = useState(config?.openai_base_url || '');
  const [muapiKey, setMuapiKey] = useState('');
  const [llmProvider, setLlmProvider] = useState<LLMProvider>(
    config?.llm_provider === 'openai' ? 'openai' : 'gemini',
  );
  const [geminiModel, setGeminiModel] = useState(config?.gemini_model || 'gemini-3.5-flash');
  const [openaiModel, setOpenaiModel] = useState(config?.openai_model || 'gpt-4o-mini');
  const [providerModels, setProviderModels] = useState<ModelOption[]>([]);
  const [isLoadingModels, setIsLoadingModels] = useState(false);
  const [modelFetchError, setModelFetchError] = useState<string | null>(null);
  const [autoDeleteSource, setAutoDeleteSource] = useState(config?.auto_delete_source_video ?? true);
  const [isSaving, setIsSaving] = useState(false);

  const [tiktokClientKey, setTiktokClientKey] = useState('');
  const [tiktokClientSecret, setTiktokClientSecret] = useState('');
  const [tiktokRedirectUri, setTiktokRedirectUri] = useState(config?.tiktok_redirect_uri || '');
  const [isSavingTikTok, setIsSavingTikTok] = useState(false);

  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [loadingAccounts, setLoadingAccounts] = useState(false);
  const [accountsError, setAccountsError] = useState<string | null>(null);
  const [newAccountLabel, setNewAccountLabel] = useState('');
  const [newAccountNiche, setNewAccountNiche] = useState('');
  const [isConnectingTikTok, setIsConnectingTikTok] = useState(false);
  const [pendingAuthUrl, setPendingAuthUrl] = useState<string | null>(null);
  const [pendingRedirectUri, setPendingRedirectUri] = useState<string | null>(null);
  const [busyAccountId, setBusyAccountId] = useState<string | null>(null);

  const [tunnel, setTunnel] = useState<TunnelStatus | null>(null);
  const [loadingTunnel, setLoadingTunnel] = useState(false);
  const [isTogglingTunnel, setIsTogglingTunnel] = useState(false);
  const [copiedCallbackUrl, setCopiedCallbackUrl] = useState(false);

  const loadProviderModels = useCallback(async (provider: LLMProvider, forceRefresh: boolean = false) => {
    setIsLoadingModels(true);
    setModelFetchError(null);
    try {
      const data = await fetchModels(provider, forceRefresh);
      const list = Array.isArray(data)
        ? data
        : Array.isArray((data as { models?: ModelOption[] }).models)
        ? ((data as { models?: ModelOption[] }).models ?? [])
        : [];
      const errMsg = !Array.isArray(data) ? (data as { error?: string }).error : undefined;
      setProviderModels(list);
      if (errMsg) setModelFetchError(errMsg);
    } catch {
      setProviderModels([]);
      setModelFetchError('Gagal mengambil daftar model dari server.');
    } finally {
      setIsLoadingModels(false);
    }
  }, []);

  const loadSocialState = useCallback(async () => {
    setLoadingAccounts(true);
    setAccountsError(null);
    setLoadingTunnel(true);
    try {
      const [accRes, tunRes] = await Promise.all([
        fetchSocialAccounts(),
        fetchTunnelStatus().catch(() => null),
      ]);
      setAccounts(accRes.accounts);
      setTunnel(tunRes);
    } catch (err) {
      setAccountsError(err instanceof Error ? err.message : 'Gagal memuat akun media sosial.');
    } finally {
      setLoadingAccounts(false);
      setLoadingTunnel(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen && config) {
      const initialProvider: LLMProvider = config.llm_provider === 'openai' ? 'openai' : 'gemini';
      queueMicrotask(() => {
        setOpenaiBaseUrl(config.openai_base_url || '');
        setLlmProvider(initialProvider);
        setGeminiModel(config.gemini_model || 'gemini-3.5-flash');
        setOpenaiModel(config.openai_model || 'gpt-4o-mini');
        setAutoDeleteSource(config.auto_delete_source_video ?? true);
        setTiktokRedirectUri(config.tiktok_redirect_uri || '');
      });
    }
  }, [isOpen, config]);

  useEffect(() => {
    if (isOpen) {
      queueMicrotask(() => {
        void loadProviderModels(llmProvider, false);
      });
    }
  }, [isOpen, llmProvider, loadProviderModels]);

  useEffect(() => {
    if (isOpen && activeTab === 'social') {
      queueMicrotask(() => {
        void loadSocialState();
      });
    }
  }, [isOpen, activeTab, loadSocialState]);

  useEffect(() => {
    if (!isOpen) return;
    const handleMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; success?: boolean; message?: string } | null;
      if (!data || (data.type !== 'tiktok-oauth-result' && data.type !== 'youtube-oauth-result')) return;
      if (data.success) {
        toast.success(data.message || 'Akun media sosial berhasil dihubungkan.');
        setPendingAuthUrl(null);
        setNewAccountLabel('');
        setNewAccountNiche('');
        void loadSocialState();
      } else {
        toast.error(data.message || 'Otorisasi media sosial gagal.');
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [isOpen, loadSocialState]);

  const activeLlmModel = llmProvider === 'openai' ? openaiModel : geminiModel;
  const setActiveLlmModel = (nextModel: string) => {
    if (llmProvider === 'openai') {
      setOpenaiModel(nextModel);
    } else {
      setGeminiModel(nextModel);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);

    const payload: Record<string, unknown> = {
      AUTO_DELETE_SOURCE_VIDEO: autoDeleteSource,
    };

    if (geminiKey.trim()) payload.GEMINI_API_KEY = geminiKey.trim();
    if (openaiKey.trim()) payload.OPENAI_API_KEY = openaiKey.trim();
    if (openaiBaseUrl.trim() !== (config?.openai_base_url || '')) {
      payload.OPENAI_BASE_URL = openaiBaseUrl.trim();
    }
    if (muapiKey.trim()) payload.MUAPI_API_KEY = muapiKey.trim();
    if (llmProvider !== (config?.llm_provider === 'openai' ? 'openai' : 'gemini')) {
      payload.LLM_PROVIDER = llmProvider;
    }
    if (geminiModel.trim() && geminiModel.trim() !== (config?.gemini_model || '')) {
      payload.GEMINI_MODEL = geminiModel.trim();
    }
    if (openaiModel.trim() && openaiModel.trim() !== (config?.openai_model || '')) {
      payload.OPENAI_MODEL = openaiModel.trim();
    }

    try {
      await updateConfig(payload);
      toast.success('Pengaturan API dan Engine tersimpan.');
      const updatedConfig = await fetchConfig();
      onConfigUpdated(updatedConfig);
      setGeminiKey('');
      setOpenaiKey('');
      setMuapiKey('');
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveTikTokConfig = async () => {
    const payload: Record<string, unknown> = {};
    if (tiktokClientKey.trim()) payload.TIKTOK_CLIENT_KEY = tiktokClientKey.trim();
    if (tiktokClientSecret.trim()) payload.TIKTOK_CLIENT_SECRET = tiktokClientSecret.trim();
    if (tiktokRedirectUri.trim() !== (config?.tiktok_redirect_uri || '')) {
      payload.TIKTOK_REDIRECT_URI = tiktokRedirectUri.trim();
    }
    if (Object.keys(payload).length === 0) {
      toast.info('Tidak ada perubahan kredensial TikTok.');
      return;
    }

    setIsSavingTikTok(true);
    try {
      await updateConfig(payload);
      const updatedConfig = await fetchConfig();
      onConfigUpdated(updatedConfig);
      setTiktokClientKey('');
      setTiktokClientSecret('');
      toast.success('Kredensial TikTok Developer tersimpan ke .env.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyimpan kredensial TikTok.');
    } finally {
      setIsSavingTikTok(false);
    }
  };

  const handleToggleTunnel = async () => {
    setIsTogglingTunnel(true);
    try {
      const next = tunnel?.running ? await stopTunnel() : await startTunnel();
      setTunnel(next);
      toast.success(next.running ? 'Tunnel cloudflared aktif.' : 'Tunnel cloudflared dimatikan.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengubah status tunnel.');
    } finally {
      setIsTogglingTunnel(false);
    }
  };

  const handleCopyCallbackUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedCallbackUrl(true);
      toast.success('Callback URL disalin. Tempel di TikTok Developer Portal.');
      window.setTimeout(() => setCopiedCallbackUrl(false), 2000);
    } catch {
      toast.error('Browser menolak akses clipboard. Salin URL secara manual.');
    }
  };

  const handleConnectTikTok = async () => {
    setIsConnectingTikTok(true);
    try {
      const res = await startTikTokOAuth({
        redirect_uri: tiktokRedirectUri.trim() || undefined,
        label: newAccountLabel.trim(),
        niche: newAccountNiche.trim(),
        auto_tunnel: true,
      });
      setPendingAuthUrl(res.auth_url);
      setPendingRedirectUri(res.redirect_uri);
      if (res.tunnel_url) {
        const nextTunnel = await fetchTunnelStatus().catch(() => null);
        if (nextTunnel) setTunnel(nextTunnel);
      }
      const popup = window.open(res.auth_url, 'tiktok_oauth_popup', 'width=540,height=720');
      if (!popup) {
        toast.warning('Popup diblokir browser. Klik tombol Buka Halaman Otorisasi di bawah.');
      } else {
        toast.info('Selesaikan login TikTok pada jendela popup.');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memulai koneksi TikTok.');
    } finally {
      setIsConnectingTikTok(false);
    }
  };

  const handleRefreshAccount = async (accountId: string) => {
    setBusyAccountId(accountId);
    try {
      await refreshSocialAccountToken(accountId);
      toast.success('Token akses TikTok berhasil diperbarui.');
      await loadSocialState();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memperbarui token TikTok.');
    } finally {
      setBusyAccountId(null);
    }
  };

  const handleSetDefault = async (accountId: string) => {
    setBusyAccountId(accountId);
    try {
      await updateSocialAccount(accountId, { is_default: true });
      toast.success('Akun default diperbarui.');
      await loadSocialState();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengubah akun default.');
    } finally {
      setBusyAccountId(null);
    }
  };

  const handleDeleteAccount = async (account: SocialAccount) => {
    setBusyAccountId(account.id);
    try {
      await deleteSocialAccount(account.id);
      setAccounts((prev) => prev.filter((item) => item.id !== account.id));
      toast.success(`Akun ${account.label || account.username} diputus.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memutus akun.');
    } finally {
      setBusyAccountId(null);
    }
  };

  const tunnelCallbackUrl = tunnel?.public_url ? `${tunnel.public_url}/api/social/tiktok/callback` : null;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-w-xl w-full max-h-[90dvh] bg-[#0f0f17] border border-white/10 rounded-2xl shadow-2xl overflow-hidden flex flex-col p-0 gap-0 sm:max-w-xl"
        showCloseButton={false}
      >
        <DialogHeader className="flex flex-row items-center justify-between px-4 sm:px-6 py-4 border-b border-white/10 bg-white/[0.02]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 shrink-0 rounded-xl bg-violet-600/20 border border-violet-500/30 flex items-center justify-center">
              <Settings className="w-5 h-5 text-violet-400" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <DialogTitle className="text-base sm:text-lg font-bold text-white font-['Sora'] truncate">
                Pengaturan Studio
              </DialogTitle>
              <p className="text-xs text-slate-400 truncate">
                Kredensial AI, tunnel lokal, dan akun media sosial
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] w-[44px] h-[44px] p-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white transition-colors cursor-pointer flex items-center justify-center shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
            aria-label="Tutup pengaturan"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-2 px-4 sm:px-6 py-3 border-b border-white/10 bg-[#0b0b12]" role="tablist" aria-label="Kategori pengaturan">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'engine'}
            onClick={() => setActiveTab('engine')}
            className={`min-h-[44px] rounded-xl px-3 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
              activeTab === 'engine'
                ? 'bg-violet-600 text-white'
                : 'bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            API & Engine
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'social'}
            onClick={() => setActiveTab('social')}
            className={`min-h-[44px] rounded-xl px-3 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
              activeTab === 'social'
                ? 'bg-violet-600 text-white'
                : 'bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            Akun Medsos ({accounts.length})
          </button>
        </div>

        {activeTab === 'engine' ? (
          <form onSubmit={handleSave} className="flex flex-col flex-1 min-h-0 overflow-hidden">
            <div className="p-4 sm:p-6 space-y-5 overflow-y-auto flex-1">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="gemini-key" className="text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer">
                    <Key className="w-3.5 h-3.5 text-violet-400" aria-hidden="true" />
                    Google Gemini API Key
                  </label>
                  <a
                    href="https://aistudio.google.com/app/apikey"
                    target="_blank"
                    rel="noreferrer"
                    className="text-[11px] text-violet-400 hover:text-violet-300 flex items-center gap-1 focus-visible:outline-none focus-visible:underline"
                  >
                    <span>Dapatkan Kunci</span>
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                </div>
                <input
                  id="gemini-key"
                  type="password"
                  placeholder={config?.gemini_key_masked || 'AIzaSy...'}
                  value={geminiKey}
                  onChange={(e) => setGeminiKey(e.target.value)}
                  className="w-full h-11 px-3 rounded-lg bg-white/5 border border-white/10 text-xs text-white placeholder-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 font-mono"
                />
                <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                  <ShieldCheck className={`w-3.5 h-3.5 ${config?.has_gemini_key ? 'text-emerald-400' : 'text-slate-500'}`} aria-hidden="true" />
                  <span>
                    Status: {config?.has_gemini_key ? <strong className="text-emerald-400">Tersambung ({config.gemini_key_masked})</strong> : 'Belum disetel'}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="openai-key" className="text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer">
                    <Key className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                    OpenAI / APMIX API Key
                  </label>
                  <a
                    href="https://platform.openai.com/api-keys"
                    target="_blank"
                    rel="noreferrer"
                    className="text-[11px] text-emerald-400 hover:text-emerald-300 flex items-center gap-1 focus-visible:outline-none focus-visible:underline"
                  >
                    <span>Dapatkan Kunci</span>
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                </div>
                <input
                  id="openai-key"
                  type="password"
                  placeholder={config?.openai_key_masked || 'sk-...'}
                  value={openaiKey}
                  onChange={(e) => setOpenaiKey(e.target.value)}
                  className="w-full h-11 px-3 rounded-lg bg-white/5 border border-white/10 text-xs text-white placeholder-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 font-mono"
                />
                <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                  <ShieldCheck className={`w-3.5 h-3.5 ${config?.has_openai_key ? 'text-emerald-400' : 'text-slate-500'}`} aria-hidden="true" />
                  <span>
                    Status: {config?.has_openai_key ? <strong className="text-emerald-400">Tersambung ({config.openai_key_masked})</strong> : 'Belum disetel'}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="openai-base-url" className="text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer">
                  <Cpu className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" />
                  OpenAI Base URL (Opsional / Proxy / APMIX)
                </label>
                <input
                  id="openai-base-url"
                  type="text"
                  placeholder="https://api.openai.com/v1 atau proxy kustom"
                  value={openaiBaseUrl}
                  onChange={(e) => setOpenaiBaseUrl(e.target.value)}
                  className="w-full h-11 px-3 rounded-lg bg-white/5 border border-white/10 text-xs text-white placeholder-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 font-mono"
                />
                <p className="text-[11px] text-slate-400">
                  Kosongkan jika memakai endpoint default OpenAI.
                </p>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="muapi-key" className="text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer">
                    <Key className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" />
                    MuAPI Key (Mode Cloud Engine)
                  </label>
                  <a
                    href="https://muapi.com"
                    target="_blank"
                    rel="noreferrer"
                    className="text-[11px] text-cyan-400 hover:text-cyan-300 flex items-center gap-1 focus-visible:outline-none focus-visible:underline"
                  >
                    <span>MuAPI Portal</span>
                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                  </a>
                </div>
                <input
                  id="muapi-key"
                  type="password"
                  placeholder={config?.muapi_key_masked || 'muapi-...'}
                  value={muapiKey}
                  onChange={(e) => setMuapiKey(e.target.value)}
                  className="w-full h-11 px-3 rounded-lg bg-white/5 border border-white/10 text-xs text-white placeholder-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 font-mono"
                />
              </div>

              <div className="space-y-3 pt-3 border-t border-white/10">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                    <Cpu className="w-3.5 h-3.5 text-violet-400" aria-hidden="true" />
                    Provider & Model AI (Ide & Analisis)
                  </span>
                  <button
                    type="button"
                    onClick={() => void loadProviderModels(llmProvider, true)}
                    disabled={isLoadingModels}
                    className="min-h-[44px] px-2.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-slate-200 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
                    aria-label="Muat ulang daftar model"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isLoadingModels ? 'animate-spin' : ''}`} aria-hidden="true" />
                    <span>Muat ulang</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="settings-llm-provider" className="text-[11px] font-semibold text-slate-300 block">
                      LLM Provider
                    </label>
                    <select
                      id="settings-llm-provider"
                      value={llmProvider}
                      onChange={(e) => setLlmProvider(e.target.value as LLMProvider)}
                      className="w-full h-11 px-3 rounded-lg bg-zinc-950 border border-white/10 text-xs text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
                    >
                      <option value="gemini">Google Gemini</option>
                      <option value="openai">OpenAI / APMIX</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="settings-llm-model" className="text-[11px] font-semibold text-slate-300 block">
                      Model AI ({llmProvider === 'gemini' ? 'Gemini' : 'OpenAI'})
                    </label>
                    {providerModels.length > 0 ? (
                      <select
                        id="settings-llm-model"
                        value={activeLlmModel}
                        onChange={(e) => setActiveLlmModel(e.target.value)}
                        disabled={isLoadingModels}
                        className="w-full h-11 px-3 rounded-lg bg-zinc-950 border border-white/10 text-xs text-white disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 font-mono"
                      >
                        {activeLlmModel && !providerModels.some((m) => m.id === activeLlmModel) && (
                          <option value={activeLlmModel}>{activeLlmModel} (saat ini)</option>
                        )}
                        {providerModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name || m.id}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id="settings-llm-model"
                        type="text"
                        value={activeLlmModel}
                        onChange={(e) => setActiveLlmModel(e.target.value)}
                        placeholder={llmProvider === 'gemini' ? 'gemini-3.5-flash-lite' : 'gpt-4o-mini'}
                        className="w-full h-11 px-3 rounded-lg bg-zinc-950 border border-white/10 text-xs text-white placeholder-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 font-mono"
                      />
                    )}
                  </div>
                </div>

                {providerModels.length === 0 && !isLoadingModels && (
                  <p className="text-[11px] text-slate-400">
                    {modelFetchError || 'Daftar model dari server kosong. Masukkan ID model secara manual atau ganti ke Google Gemini.'}
                  </p>
                )}
              </div>

              <div className="pt-3 border-t border-white/10">
                <label htmlFor="auto-delete-source" className="min-h-[44px] flex items-center gap-2.5 cursor-pointer text-xs text-slate-300 hover:text-white select-none py-2 px-1 transition-colors">
                  <input
                    id="auto-delete-source"
                    type="checkbox"
                    checked={autoDeleteSource}
                    onChange={(e) => setAutoDeleteSource(e.target.checked)}
                    className="w-5 h-5 rounded border-white/20 bg-white/5 text-violet-600 focus-visible:ring-2 focus-visible:ring-violet-500 accent-violet-600 cursor-pointer shrink-0"
                  />
                  <span>Hapus file master video YouTube otomatis setelah render selesai (hemat disk)</span>
                </label>
              </div>
            </div>

            <div className="sticky bottom-0 z-20 px-4 sm:px-6 py-3.5 bg-[#0f0f17] border-t border-white/10 flex items-center justify-end gap-3 shrink-0 shadow-lg">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs text-slate-300 hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="min-h-[44px] px-5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
              >
                {isSaving ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    <span>Menyimpan...</span>
                  </>
                ) : (
                  <>
                    <Save className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Simpan Perubahan</span>
                  </>
                )}
              </button>
            </div>
          </form>
        ) : (
          <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
            <div className="p-4 sm:p-6 space-y-5 overflow-y-auto flex-1">
              <section className="rounded-xl border border-white/10 bg-[#12121A] p-4 space-y-3" aria-label="Kredensial TikTok Developer">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-white">Kredensial TikTok Developer</h3>
                    <p className="text-[11px] text-slate-400">
                      Pakai Client Key dan Secret dari aplikasi Sandbox atau Production TikTok.
                    </p>
                  </div>
                  <span
                    className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold ${
                      config?.has_tiktok_credentials
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : 'border-white/10 bg-white/5 text-slate-300'
                    }`}
                  >
                    {config?.has_tiktok_credentials ? 'TERPASANG' : 'BELUM DISETEL'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="tiktok-client-key" className="text-[11px] font-semibold text-slate-300 block">
                      Client Key
                    </label>
                    <input
                      id="tiktok-client-key"
                      type="text"
                      value={tiktokClientKey}
                      onChange={(e) => setTiktokClientKey(e.target.value)}
                      placeholder={config?.tiktok_client_key_masked || 'sbaw... atau aw...'}
                      className="w-full h-11 px-3 rounded-lg bg-[#060609] border border-white/10 text-xs text-white placeholder-slate-400 font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="tiktok-client-secret" className="text-[11px] font-semibold text-slate-300 block">
                      Client Secret
                    </label>
                    <input
                      id="tiktok-client-secret"
                      type="password"
                      value={tiktokClientSecret}
                      onChange={(e) => setTiktokClientSecret(e.target.value)}
                      placeholder={config?.tiktok_client_secret_masked || 'Masukkan Client Secret'}
                      className="w-full h-11 px-3 rounded-lg bg-[#060609] border border-white/10 text-xs text-white placeholder-slate-400 font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label htmlFor="tiktok-redirect-uri" className="text-[11px] font-semibold text-slate-300 block">
                    Redirect URI (Opsional)
                  </label>
                  <input
                    id="tiktok-redirect-uri"
                    type="text"
                    value={tiktokRedirectUri}
                    onChange={(e) => setTiktokRedirectUri(e.target.value)}
                    placeholder="Kosongkan untuk otomatis memakai URL tunnel cloudflared"
                    className="w-full h-11 px-3 rounded-lg bg-[#060609] border border-white/10 text-xs text-white placeholder-slate-400 font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <a
                    href="https://developers.tiktok.com/apps"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-[44px] items-center gap-1.5 text-xs text-cyan-300 hover:text-cyan-200 focus-visible:outline-none focus-visible:underline"
                  >
                    <span>Buka TikTok Developer Portal</span>
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleSaveTikTokConfig()}
                    disabled={isSavingTikTok}
                    className="min-h-[44px] px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-xs font-semibold text-white inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                  >
                    <Save className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{isSavingTikTok ? 'Menyimpan...' : 'Simpan Kredensial TikTok'}</span>
                  </button>
                </div>
              </section>

              <section className="rounded-xl border border-white/10 bg-[#12121A] p-4 space-y-3" aria-label="Cloudflare Quick Tunnel">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Globe className="w-4 h-4 text-cyan-400" aria-hidden="true" />
                    <div>
                      <h3 className="text-xs font-bold text-white">Tunnel HTTPS On-Demand (cloudflared)</h3>
                      <p className="text-[11px] text-slate-400">
                        Dipakai untuk callback OAuth TikTok dan QR Transfer ke HP tanpa setting router.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleToggleTunnel()}
                    disabled={isTogglingTunnel || loadingTunnel || (tunnel !== null && !tunnel.binary_available)}
                    className={`min-h-[44px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
                      tunnel?.running
                        ? 'bg-rose-500/15 border border-rose-500/40 text-rose-200 hover:bg-rose-500/25'
                        : 'bg-white/10 border border-white/10 text-white hover:bg-white/15'
                    }`}
                  >
                    <Radio className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {isTogglingTunnel
                        ? 'Memproses...'
                        : tunnel?.running
                        ? 'Matikan Tunnel'
                        : 'Nyalakan Tunnel'}
                    </span>
                  </button>
                </div>

                {loadingTunnel ? (
                  <p className="text-xs text-slate-400">Memeriksa status cloudflared.exe...</p>
                ) : tunnel && !tunnel.binary_available ? (
                  <p className="text-xs text-rose-300">
                    Binary cloudflared.exe tidak ditemukan di {tunnel.binary_path}.
                  </p>
                ) : tunnel?.running && tunnelCallbackUrl ? (
                  <div className="rounded-lg border border-emerald-500/30 bg-[#060609] p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] font-bold text-emerald-300">TUNNEL AKTIF</span>
                      <button
                        type="button"
                        onClick={() => void handleCopyCallbackUrl(tunnelCallbackUrl)}
                        className="min-h-[44px] px-3 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 inline-flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                      >
                        {copiedCallbackUrl ? <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" /> : <Copy className="w-3.5 h-3.5" aria-hidden="true" />}
                        <span>{copiedCallbackUrl ? 'Disalin' : 'Salin Callback URL'}</span>
                      </button>
                    </div>
                    <p className="font-mono text-[11px] text-slate-200 break-all">{tunnelCallbackUrl}</p>
                    <p className="text-[11px] text-slate-400">
                      Daftarkan Callback URL di atas pada menu Login Kit / Redirect URI aplikasi TikTok Sandbox sebelum klik Hubungkan.
                    </p>
                  </div>
                ) : (
                  <p className="text-xs text-slate-400">
                    Tunnel sedang mati. Nyalakan manual untuk melihat URL callback, atau klik Hubungkan Akun TikTok untuk menyalakan otomatis.
                  </p>
                )}
              </section>

              <section className="rounded-xl border border-white/10 bg-[#12121A] p-4 space-y-3" aria-label="Akun Media Sosial Terhubung">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-white">Akun TikTok Terhubung</h3>
                    <p className="text-[11px] text-slate-400">
                      Skema siap multi-akun. Mulai dari 1 akun TikTok dulu untuk kirim klip ke Inbox/Draft.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadSocialState()}
                    disabled={loadingAccounts}
                    className="min-h-[44px] px-3 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingAccounts ? 'animate-spin' : ''}`} aria-hidden="true" />
                    <span>Muat ulang</span>
                  </button>
                </div>

                {accountsError && (
                  <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200" role="alert">
                    {accountsError}
                  </div>
                )}

                {loadingAccounts ? (
                  <p className="text-xs text-slate-400">Memuat daftar akun terhubung...</p>
                ) : accounts.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-white/15 bg-[#060609] p-3 text-xs text-slate-300">
                    Belum ada akun TikTok terhubung. Simpan Client Key dan Secret di atas, lalu hubungkan akun TikTok Sandbox kamu.
                  </div>
                ) : (
                  <ul className="space-y-2">
                    {accounts.map((acc) => {
                      const tMeta = tokenStatusMeta(acc.token_status);
                      const isBusy = busyAccountId === acc.id;
                      return (
                        <li
                          key={acc.id}
                          className="rounded-xl border border-white/10 bg-[#060609] p-3 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-bold text-white">{acc.label}</span>
                                <span className="font-mono text-[11px] text-slate-400">
                                  @{acc.username.replace(/^@/, '')}
                                </span>
                                {acc.is_default && (
                                  <span className="rounded border border-violet-500/40 bg-violet-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-violet-300">
                                    DEFAULT
                                  </span>
                                )}
                              </div>
                              {acc.niche && (
                                <p className="text-[11px] text-slate-400 mt-0.5">Niche: {acc.niche}</p>
                              )}
                            </div>
                            <span className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold ${tMeta.style}`}>
                              {tMeta.label}
                            </span>
                          </div>

                          <div className="flex flex-wrap gap-2">
                            {!acc.is_default && (
                              <button
                                type="button"
                                onClick={() => void handleSetDefault(acc.id)}
                                disabled={isBusy}
                                className="min-h-[44px] px-3 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                              >
                                Jadikan Default
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleRefreshAccount(acc.id)}
                              disabled={isBusy}
                              className="min-h-[44px] px-3 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                            >
                              <RefreshCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
                              <span>Refresh Token</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteAccount(acc)}
                              disabled={isBusy}
                              className="min-h-[44px] px-3 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-xs text-rose-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Putuskan</span>
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}

                <div className="pt-3 border-t border-white/10 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label htmlFor="tiktok-account-label" className="text-[11px] font-semibold text-slate-300 block">
                        Label Akun (Opsional)
                      </label>
                      <input
                        id="tiktok-account-label"
                        type="text"
                        value={newAccountLabel}
                        onChange={(e) => setNewAccountLabel(e.target.value)}
                        placeholder="Misal: Clipper Utama"
                        className="w-full h-11 px-3 rounded-lg bg-[#060609] border border-white/10 text-xs text-white placeholder-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="tiktok-account-niche" className="text-[11px] font-semibold text-slate-300 block">
                        Niche (Opsional)
                      </label>
                      <input
                        id="tiktok-account-niche"
                        type="text"
                        value={newAccountNiche}
                        onChange={(e) => setNewAccountNiche(e.target.value)}
                        placeholder="Misal: Podcast, Gaming"
                        className="w-full h-11 px-3 rounded-lg bg-[#060609] border border-white/10 text-xs text-white placeholder-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleConnectTikTok()}
                    disabled={isConnectingTikTok}
                    className="w-full min-h-[44px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-bold text-white inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300"
                  >
                    <Link2 className="w-4 h-4" aria-hidden="true" />
                    <span>{isConnectingTikTok ? 'Menyiapkan OAuth TikTok...' : 'Hubungkan Akun TikTok (OAuth PKCE)'}</span>
                  </button>

                  {pendingAuthUrl && (
                    <div className="rounded-lg border border-cyan-500/30 bg-[#060609] p-3 space-y-2 text-xs">
                      <p className="text-slate-200">
                        Tautan otorisasi siap. Pastikan Redirect URI berikut sudah terdaftar di TikTok Developer Portal:
                      </p>
                      {pendingRedirectUri && (
                        <p className="font-mono text-[11px] text-cyan-300 break-all">{pendingRedirectUri}</p>
                      )}
                      <a
                        href={pendingAuthUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-white/10 px-3 text-xs font-semibold text-white hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                      >
                        <span>Buka Halaman Otorisasi TikTok</span>
                        <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                      </a>
                    </div>
                  )}
                </div>
              </section>

              <section className="rounded-xl border border-white/10 bg-[#0b0b12] p-3.5 text-xs text-slate-300 space-y-1">
                <p className="font-semibold text-slate-200">YouTube Shorts &amp; Instagram Reels</p>
                <p className="text-slate-400">
                  Kredensial Google OAuth untuk YouTube Shorts dan pencocokan niche campaign tersedia lengkap di kanvas <strong className="text-white">04 Profil</strong>. Untuk Instagram Reels, gunakan fitur QR Transfer ke HP di tab Publish Studio atau 04 Profil.
                </p>
              </section>
            </div>

            <div className="sticky bottom-0 z-20 px-4 sm:px-6 py-3.5 bg-[#0f0f17] border-t border-white/10 flex items-center justify-end shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
              >
                Tutup
              </button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
