import type { FC } from 'react';
import {
  Archive,
  ArchiveRestore,
  BarChart3,
  Calculator,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  Film,
  Flame,
  Globe,
  MessageSquare,
  RotateCcw,
  StickyNote,
  Timer,
  Trash2,
  Trophy,
  Users,
} from 'lucide-react';
import type { Campaign, CampaignStatus } from '../../types';
import { buildDiscordLinks, formatIdr, formatPlatformLabel } from '../../lib/api';
import { Button } from '../ui/button';
import {
  computeEarningsPreview,
  getDeadlineInfo,
  isCampaignReady,
  platformAvatar,
  tierMeta,
} from './campaignUtils';
import { ScoreRing } from './ScoreRing';

interface CampaignCardProps {
  campaign: Campaign;
  featured: boolean;
  index: number;
  nowMs: number;
  isSelectedForWork: boolean;
  isBusy: boolean;
  isEnrichingDiscord: boolean;
  onSelectCampaign: (campaign: Campaign) => void;
  onEdit: (campaign: Campaign) => void;
  onEnrichBrief: (campaign: Campaign) => void;
  onQuickDiscordFetch: (campaign: Campaign) => void;
  onQuickStatusChange: (campaign: Campaign, nextStatus: CampaignStatus) => void;
  onOpenSubmissions: (campaign: Campaign) => void;
  onDelete: (campaign: Campaign) => void;
}

export const CampaignCard: FC<CampaignCardProps> = ({
  campaign: c,
  featured,
  index,
  nowMs,
  isSelectedForWork,
  isBusy,
  isEnrichingDiscord,
  onSelectCampaign,
  onEdit,
  onEnrichBrief,
  onQuickDiscordFetch,
  onQuickStatusChange,
  onOpenSubmissions,
  onDelete,
}) => {
  const enterStyle = { animationDelay: `${Math.min(index, 8) * 45}ms` };
  const meta = tierMeta(c.profit_tier);
  const TierIcon = meta.Icon;
  const pctClamped = Math.min(100, Math.max(0, Math.round(c.remaining_budget_pct)));
  const budgetKnown = c.budget_pct_known !== false;
  const platformLabel = formatPlatformLabel(c.platform);
  const avatar = platformAvatar(platformLabel);
  const deadline = getDeadlineInfo(c.deadline_at, nowMs);
  const ready = isCampaignReady(c);
  const earnings = computeEarningsPreview(c.cpm_idr, c.per_clip_cap_idr);
  const discordLinks = buildDiscordLinks(c.discord_url || '');
  const showPlatformUrl = Boolean(c.campaign_url && c.campaign_url !== c.discord_url);

  const chipClass =
    'inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-zinc-300';
  const iconButtonClass =
    'min-h-[44px] min-w-[44px] h-11 w-11 p-0 inline-flex items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400';
  const actionLinkClass =
    'min-h-[44px] h-11 px-3 inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400';

  const cardClass = featured
    ? `anim-fade-up relative overflow-hidden rounded-2xl border p-5 sm:p-6 transition-[border-color] duration-200 ${
        isSelectedForWork
          ? 'border-violet-400 bg-[#171528]'
          : 'border-violet-500/60 bg-[#12121A]'
      }`
    : `anim-fade-up relative overflow-hidden rounded-2xl border p-4 sm:p-5 transition-[translate,border-color] duration-200 hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:hover:translate-y-0 ${
        isSelectedForWork
          ? 'border-violet-400 bg-[#171528]'
          : 'border-white/[0.1] bg-[#12121A] hover:border-white/20'
      }`;

  return (
    <article
      style={enterStyle}
      aria-label={featured ? `Top pick: ${c.title}` : c.title}
      className={cardClass}
    >
      <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-1 ${meta.barClass}`} />

      {featured && (
        <p className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-violet-400/50 bg-violet-500/15 px-2.5 py-1 text-xs font-bold text-violet-200">
          <Trophy className="w-3.5 h-3.5" aria-hidden="true" />
          Top Pick · Skor tertinggi
        </p>
      )}

      <div className="flex items-start gap-4">
        <ScoreRing score={c.profit_score} tier={c.profit_tier} size={featured ? 'lg' : 'md'} />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span
              aria-hidden="true"
              className={`inline-flex w-7 h-7 items-center justify-center rounded-lg border text-[11px] font-bold ${avatar.className}`}
            >
              {avatar.initials}
            </span>
            <span className="text-xs font-semibold text-zinc-300">{platformLabel}</span>
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-bold font-mono ${meta.badgeClass}`}
            >
              <TierIcon className="w-3 h-3 shrink-0" aria-hidden="true" />
              {meta.label}
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                ready
                  ? 'border-emerald-500/40 bg-emerald-950/70 text-emerald-200'
                  : 'border-amber-500/40 bg-amber-950/70 text-amber-200'
              }`}
            >
              {ready ? (
                <>
                  <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                  Siap Garap
                </>
              ) : (
                <>
                  <MessageSquare className="w-3 h-3 shrink-0" aria-hidden="true" />
                  Butuh Brief
                </>
              )}
            </span>
            {c.status !== 'active' && (
              <span
                className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                  c.status === 'working'
                    ? 'border-violet-400/50 bg-violet-500/15 text-violet-200'
                    : 'border-zinc-700 bg-zinc-900 text-zinc-300'
                }`}
              >
                {c.status === 'working'
                  ? 'Sedang Digarap'
                  : c.status === 'archived'
                    ? 'Diarsipkan'
                    : 'Selesai'}
              </span>
            )}
          </div>

          <h3
            className={`font-headline font-bold text-zinc-100 break-words ${
              featured ? 'text-lg sm:text-2xl' : 'text-base sm:text-lg'
            }`}
          >
            {c.title}
          </h3>
          {c.creator_name && <p className="truncate text-xs text-zinc-400">oleh {c.creator_name}</p>}
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3">
        <div>
          <span className="block text-xs text-zinc-400">CPM / 1K</span>
          <span className="font-mono text-lg font-bold text-zinc-100">{formatIdr(c.cpm_idr)}</span>
        </div>
        <div>
          <span className="block text-xs text-zinc-400">Cap per Klip</span>
          <span className="font-mono text-lg font-bold text-zinc-100">
            {c.per_clip_cap_idr > 0 ? formatIdr(c.per_clip_cap_idr) : 'Tanpa Batas'}
          </span>
          {earnings.capViewsLabel && (
            <span className="block text-[11px] text-cyan-300 font-mono">
              Mentok cap di {earnings.capViewsLabel}
            </span>
          )}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-2 text-xs">
        {deadline && (
          <span
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 font-semibold ${
              deadline.urgent
                ? 'border-rose-500/50 bg-rose-950/60 text-rose-200'
                : 'border-zinc-700 bg-zinc-900 text-zinc-200'
            }`}
          >
            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
            {deadline.label}
          </span>
        )}
        <span className={chipClass}>
          <Users className="w-3.5 h-3.5" aria-hidden="true" />
          {c.competitor_count > 0 ? `${c.competitor_count} pesaing` : 'Pesaing belum tahu'}
        </span>
        <span className={chipClass}>
          <Timer className="w-3.5 h-3.5" aria-hidden="true" />
          {c.min_duration_sec > 0 || c.max_duration_sec > 0
            ? `${c.min_duration_sec || 0}-${c.max_duration_sec || 'bebas'} dtk`
            : 'Durasi bebas'}
        </span>
        {c.publish_stats && c.publish_stats.total > 0 && (
          <span className={chipClass}>
            <Film className="w-3.5 h-3.5 text-violet-300" aria-hidden="true" />
            {c.publish_stats.published > 0
              ? `${c.publish_stats.total} klip (${c.publish_stats.published} published)`
              : `${c.publish_stats.total} klip draft`}
          </span>
        )}
        {c.estimated_hours_to_empty != null &&
          c.burn_rate_pct_per_hour != null &&
          c.burn_rate_pct_per_hour > 0 && (
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 font-semibold font-mono ${
                c.estimated_hours_to_empty < 18
                  ? 'border-rose-500/50 bg-rose-950/60 text-rose-200'
                  : 'border-zinc-700 bg-zinc-900 text-amber-200'
              }`}
              title={`Kecepatan budget berkurang ${c.burn_rate_pct_per_hour}% per jam`}
            >
              <Flame className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              Habis ~{c.estimated_hours_to_empty}j
            </span>
          )}
        {c.submission_stats && c.submission_stats.submitted_count > 0 && (
          <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-950/50 px-2 py-1 font-mono text-emerald-200">
            <BarChart3 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            {c.submission_stats.submitted_count} post ·{' '}
            {c.submission_stats.total_views.toLocaleString('id-ID')} views ·{' '}
            {formatIdr(c.submission_stats.estimated_payout_idr)}
          </span>
        )}
      </div>

      <div className="mt-4 space-y-1.5">
        <div className="flex items-center justify-between text-xs gap-2">
          <span className="font-semibold text-zinc-300">Sisa Budget</span>
          {budgetKnown ? (
            <span className="font-mono font-bold text-zinc-100">
              {pctClamped}%{c.total_budget_idr > 0 ? ` dari ${formatIdr(c.total_budget_idr)}` : ''}
            </span>
          ) : (
            <span className="font-mono text-zinc-400">
              Belum tercantum{c.total_budget_idr > 0 ? ` · Pool ${formatIdr(c.total_budget_idr)}` : ''}
            </span>
          )}
        </div>
        {budgetKnown && (
          <div
            role="progressbar"
            aria-label={`Sisa budget ${c.title}`}
            aria-valuenow={pctClamped}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-2 w-full rounded-full bg-zinc-800 overflow-hidden"
          >
            <div className={`h-full transition-all ${meta.barClass}`} style={{ width: `${pctClamped}%` }} />
          </div>
        )}
      </div>

      {(c.required_hashtags.length > 0 || c.sound_note || c.forbidden_rules || c.personal_notes) && (
        <div className="mt-3 space-y-1.5 text-xs text-zinc-300">
          {c.required_hashtags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {c.required_hashtags.map((tag) => (
                <span
                  key={tag}
                  className="font-mono rounded bg-zinc-900 border border-zinc-700 px-2 py-0.5 text-cyan-200"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}
          {c.sound_note && (
            <p>
              <span className="font-semibold text-zinc-200">Sound:</span> {c.sound_note}
            </p>
          )}
          {c.forbidden_rules && (
            <p>
              <span className="font-semibold text-amber-200">Larangan:</span> {c.forbidden_rules}
            </p>
          )}
          {c.personal_notes && (
            <p className="inline-flex items-start gap-1.5 text-violet-200">
              <StickyNote className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
              <span>{c.personal_notes}</span>
            </p>
          )}
        </div>
      )}

      {(discordLinks.webUrl || showPlatformUrl || c.source_url || !ready) && (
        <div className="mt-3 flex flex-wrap items-center gap-2 pt-2 border-t border-white/[0.06]">
          {discordLinks.webUrl && (
            <>
              <a
                href={discordLinks.webUrl}
                target="_blank"
                rel="noreferrer"
                className="min-h-[44px] h-11 px-3 inline-flex items-center gap-1.5 rounded-lg border border-indigo-400/50 bg-indigo-950/70 text-xs font-bold text-indigo-100 hover:bg-indigo-900/70 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
              >
                <MessageSquare className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Buka Discord</span>
              </a>
              {discordLinks.appUrl && (
                <a
                  href={discordLinks.appUrl}
                  title="Buka langsung di Discord Desktop App"
                  aria-label={`Buka ${c.title} di aplikasi Discord`}
                  className={actionLinkClass}
                >
                  <ExternalLink className="w-3.5 h-3.5 text-indigo-300" aria-hidden="true" />
                  <span>App</span>
                </a>
              )}
              {discordLinks.isChannelUrl && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={isBusy || isEnrichingDiscord}
                  onClick={() => onQuickDiscordFetch(c)}
                  className="min-h-[44px] h-11 px-3 rounded-lg border-cyan-500/40 bg-cyan-950/50 text-xs font-semibold text-cyan-100 hover:bg-cyan-900/60 gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                >
                  <Download className={`w-3.5 h-3.5 ${isEnrichingDiscord ? 'animate-pulse' : ''}`} aria-hidden="true" />
                  <span>{isEnrichingDiscord ? 'Menyedot...' : 'AI Sedot Discord'}</span>
                </Button>
              )}
            </>
          )}

          {showPlatformUrl && (
            <a
              href={c.campaign_url}
              target="_blank"
              rel="noreferrer"
              className={actionLinkClass}
            >
              <Globe className="w-3.5 h-3.5 text-zinc-300" aria-hidden="true" />
              <span>Halaman Platform</span>
            </a>
          )}

          {c.source_url && (
            <a
              href={c.source_url}
              target="_blank"
              rel="noreferrer"
              className={actionLinkClass}
            >
              <ExternalLink className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" />
              <span>Buka VOD</span>
            </a>
          )}

          <Button
            type="button"
            variant="outline"
            disabled={isBusy}
            onClick={() => onEnrichBrief(c)}
            className={`min-h-[44px] h-11 px-3 rounded-lg text-xs font-semibold gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${
              ready
                ? 'border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800 hover:text-white'
                : 'border-amber-400/50 bg-amber-950/60 text-amber-100 hover:bg-amber-900/70'
            }`}
          >
            <FileText className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{ready ? 'Update Brief' : 'Lengkapi Brief'}</span>
          </Button>
        </div>
      )}

      {(earnings.tiers.length > 0 || c.score_reasons.length > 0) && (
        <div className="mt-3 flex flex-col gap-1 border-t border-white/[0.06] pt-1">
          {earnings.tiers.length > 0 && (
            <details className="group">
              <summary className="list-none inline-flex min-h-[44px] items-center gap-1.5 rounded-md text-xs font-semibold text-cyan-300 hover:text-cyan-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 [&::-webkit-details-marker]:hidden">
                <Calculator className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Simulasi cuan per klip
                <ChevronDown
                  className="w-4 h-4 transition-transform group-open:rotate-180 motion-reduce:transition-none"
                  aria-hidden="true"
                />
              </summary>
              <div className="mb-2 grid grid-cols-3 gap-2">
                {earnings.tiers.map((tier) => (
                  <div
                    key={tier.viewsLabel}
                    className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-center"
                  >
                    <span className="block text-[11px] text-zinc-400 font-mono">{tier.viewsLabel} views</span>
                    <span className="block font-mono text-xs sm:text-sm font-bold text-emerald-300">
                      {formatIdr(tier.payoutIdr)}
                    </span>
                    {tier.capped && <span className="block text-[10px] text-amber-300">Mentok cap</span>}
                  </div>
                ))}
              </div>
            </details>
          )}

          {c.score_reasons.length > 0 && (
            <details className="group">
              <summary className="list-none inline-flex min-h-[44px] items-center gap-1.5 rounded-md text-xs font-semibold text-zinc-300 hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 [&::-webkit-details-marker]:hidden">
                <ChevronDown
                  className="w-4 h-4 transition-transform group-open:rotate-180 motion-reduce:transition-none"
                  aria-hidden="true"
                />
                Kenapa skor {c.profit_score}?
              </summary>
              <ul className="mb-1 space-y-1 text-xs text-zinc-300 list-disc pl-4">
                {c.score_reasons.map((r, idx) => (
                  <li key={idx}>{r}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            disabled={isBusy}
            onClick={() => onEdit(c)}
            aria-label={`Edit campaign ${c.title}`}
            title="Edit"
            className={iconButtonClass}
          >
            <Edit3 className="w-4 h-4" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={isBusy}
            onClick={() => onQuickStatusChange(c, c.status === 'completed' ? 'active' : 'completed')}
            aria-label={c.status === 'completed' ? `Aktifkan lagi ${c.title}` : `Tandai selesai ${c.title}`}
            title={c.status === 'completed' ? 'Aktifkan Lagi' : 'Tandai Selesai'}
            className={iconButtonClass}
          >
            {c.status === 'completed' ? (
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
            )}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={isBusy}
            onClick={() => onQuickStatusChange(c, c.status === 'archived' ? 'active' : 'archived')}
            aria-label={c.status === 'archived' ? `Pulihkan ${c.title}` : `Arsipkan ${c.title}`}
            title={c.status === 'archived' ? 'Pulihkan dari Arsip' : 'Arsipkan'}
            className={iconButtonClass}
          >
            {c.status === 'archived' ? (
              <ArchiveRestore className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Archive className="w-4 h-4" aria-hidden="true" />
            )}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={isBusy}
            onClick={() => onDelete(c)}
            aria-label={`Hapus campaign ${c.title}`}
            title="Hapus"
            className={`${iconButtonClass} text-rose-300 hover:bg-rose-950 hover:border-rose-500/50 hover:text-rose-100 focus-visible:ring-rose-400`}
          >
            <Trash2 className="w-4 h-4" aria-hidden="true" />
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={isBusy}
            onClick={() => onOpenSubmissions(c)}
            className="min-h-[44px] h-11 px-3 rounded-xl border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800 hover:text-white font-semibold text-xs gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
          >
            <BarChart3 className="w-4 h-4 text-cyan-400" aria-hidden="true" />
            <span>
              Log Klip
              {c.submission_stats && c.submission_stats.submitted_count > 0
                ? ` (${c.submission_stats.submitted_count})`
                : ''}
            </span>
          </Button>
          <Button
            type="button"
            onClick={() => onSelectCampaign(c)}
            className={`min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-xs sm:text-sm cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 ${
              featured ? 'h-12 px-5' : 'h-11 px-4'
            }`}
          >
            {isSelectedForWork ? 'Lanjut di Buat Klip' : 'Garap Campaign'}
          </Button>
        </div>
      </div>
    </article>
  );
};
