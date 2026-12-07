import type { FC } from 'react';
import { CheckCircle2, AlertCircle, Clock, Settings } from 'lucide-react';
import type { AppConfig, AppViewMode } from '../types';
import { Button } from './ui/button';
import { Badge } from './ui/badge';

interface HeaderProps {
  config: AppConfig | null;
  historyCount: number;
  view: AppViewMode;
  studioAvailable: boolean;
  onChangeView: (view: AppViewMode) => void;
  onOpenHistory?: () => void;
  onOpenSettings?: () => void;
}

export const Header: FC<HeaderProps> = ({
  config,
  historyCount,
  view,
  studioAvailable,
  onChangeView,
  onOpenHistory,
  onOpenSettings,
}) => {
  const isConnected = Boolean(config?.has_gemini_key || config?.has_openai_key);
  const stepClass = (active: boolean) =>
    `flex min-h-[44px] items-center justify-center gap-1.5 rounded-full px-2.5 sm:px-3.5 text-xs sm:text-[13px] font-semibold whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:cursor-not-allowed disabled:opacity-40 ${
      active ? 'bg-violet-600 font-bold text-white' : 'text-zinc-300 hover:text-white'
    }`;

  return (
    <header className="header-glow-line sticky top-0 z-40 w-full shrink-0 border-b border-white/[0.08] bg-[#0A0A0F]/85 backdrop-blur-2xl px-4 sm:px-6 xl:px-8 py-2.5 sm:py-3">
      <div className="max-w-[1536px] mx-auto flex flex-wrap xl:flex-nowrap items-center justify-between gap-y-2.5 gap-x-3 xl:gap-4">
        {/* Brand / Title Reef Clipper */}
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 shrink-0">
          <img
            src="/favicon.svg"
            alt=""
            aria-hidden="true"
            width="40"
            height="40"
            className="w-8 h-8 sm:w-9 sm:h-9 min-w-8 rounded-xl shrink-0 object-contain drop-shadow-[0_0_12px_rgba(139,92,246,0.35)]"
          />
          <span className="font-extrabold text-base sm:text-xl tracking-tight text-white font-headline whitespace-nowrap">
            Reef Clipper
          </span>
        </div>

        <nav
          aria-label="Langkah"
          className="order-last xl:order-none w-full xl:w-auto grid grid-cols-4 xl:flex items-center gap-1 sm:gap-1.5 rounded-full border border-white/10 bg-[rgba(21,21,32,0.65)] p-1 shrink-0"
        >
          <button
            type="button"
            aria-current={view === 'campaigns' ? 'page' : undefined}
            onClick={() => onChangeView('campaigns')}
            className={stepClass(view === 'campaigns')}
          >
            <span className="hidden font-mono text-[11px] sm:inline">01</span>
            <span>Campaign</span>
          </button>
          <button
            type="button"
            aria-current={view === 'clipper' ? 'page' : undefined}
            onClick={() => onChangeView('clipper')}
            className={stepClass(view === 'clipper')}
          >
            <span className="hidden font-mono text-[11px] sm:inline">02</span>
            <span>
              Buat<span className="hidden sm:inline"> klip</span>
            </span>
          </button>
          <button
            type="button"
            aria-current={view === 'studio' ? 'page' : undefined}
            disabled={!studioAvailable}
            onClick={() => onChangeView('studio')}
            className={stepClass(view === 'studio')}
          >
            <span className="hidden font-mono text-[11px] sm:inline">03</span>
            <span>Studio</span>
          </button>
          <button
            type="button"
            aria-current={view === 'profile' ? 'page' : undefined}
            onClick={() => onChangeView('profile')}
            className={stepClass(view === 'profile')}
          >
            <span className="hidden font-mono text-[11px] sm:inline">04</span>
            <span>Profil</span>
          </button>
        </nav>

        {/* Engine Status & Quick Actions */}
        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          <div className="hidden md:flex items-center">
            {isConnected ? (
              <Badge
                variant="success"
                className="gap-1.5 px-3 py-1.5 min-h-[44px] h-auto text-xs font-sans rounded-xl border border-emerald-500/25 bg-emerald-500/10 whitespace-nowrap"
              >
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                <span className="text-zinc-100 font-semibold">Engine Siap</span>
                <span className="text-zinc-500" aria-hidden="true">·</span>
                <span className="text-[#A78BFA] font-mono text-xs font-bold bg-violet-500/15 border border-violet-500/25 px-1.5 py-0.5 rounded-md">
                  {config?.llm_provider || 'Local'}
                </span>
              </Badge>
            ) : (
              <Badge
                variant="warning"
                className="gap-1.5 px-3 py-1.5 min-h-[44px] h-auto text-xs font-sans rounded-xl border border-amber-500/25 bg-amber-500/10 whitespace-nowrap"
              >
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
                <span className="text-amber-200 font-semibold">Cek API Key</span>
              </Badge>
            )}
          </div>

          <Button
            type="button"
            variant="outline"
            size="default"
            onClick={onOpenHistory}
            className="min-h-[44px] h-11 px-3 sm:px-3.5 gap-2 text-xs sm:text-sm font-semibold rounded-xl border-white/12 bg-white/[0.05] hover:bg-white/[0.1] hover:border-white/20 text-zinc-200 hover:text-white cursor-pointer transition-all whitespace-nowrap"
            title="Buka Riwayat Sesi & Video Shorts"
            aria-label={`Buka Riwayat Sesi (${historyCount} klip)`}
          >
            <Clock className="w-4 h-4 text-cyan-400 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Riwayat</span>
            <span className="text-cyan-300 font-mono font-bold text-xs bg-cyan-500/15 border border-cyan-500/30 px-2 py-0.5 rounded-lg">
              {historyCount}
            </span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={onOpenSettings}
            className="min-h-[44px] min-w-[44px] size-11 rounded-xl border-white/12 bg-white/[0.05] hover:bg-white/[0.1] hover:border-white/20 text-zinc-300 hover:text-white cursor-pointer transition-all shrink-0"
            title="Pengaturan API & Engine"
            aria-label="Buka Pengaturan API & Engine"
          >
            <Settings className="w-5 h-5" aria-hidden="true" />
          </Button>

          <a
            href="/classic"
            className="min-h-[44px] hidden lg:inline-flex items-center px-2.5 text-xs font-medium text-zinc-400 hover:text-zinc-200 transition-colors underline decoration-dotted whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 rounded-xl"
            title="Buka interface klasik Flask jika perlu"
          >
            Versi Klasik
          </a>
        </div>
      </div>
    </header>
  );
};
