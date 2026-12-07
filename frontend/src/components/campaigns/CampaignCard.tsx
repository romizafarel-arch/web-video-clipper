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
  const enterStyle = { animationDelay: `${Math.min(index, 8) * 40}ms` };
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
    'inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-[#060609] px-2 py-1 text-zinc-300';
  const secondaryActionClass =
    'min-h-[44px] h-11 px-3 inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-zinc-900 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400';

  const cardClass = featured
    ? `anim-fade-up rounded-2xl border p-5 sm:p-6 transition-[border-color] duration-200 ${
        isSelectedForWork
          ? 'border-violet-400 bg-[#171528]'
          : 'border-violet-500/50 bg-[#12121A]'
      }`
    : `anim-fade-up rounded-2xl border p-4 sm:p-5 transition-[border-color] duration-200 ${
        isSelectedForWork
          ? 'border-violet-400 bg-[#171528]'
          : 'border-white/[0.1] bg-[#12121A] hover:border-white/20'
      }`;

  const renderPrimaryAction = () => {
    if (ready) {
      return (
        <Button
          type="button"
          onClick={() => onSelectCampaign(c)}
          className={`min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-xs sm:text-sm cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 ${
            featured ? 'h-12 px-5' : 'h-11 px-4'
          }`}
        >
          {isSelectedForWork ? 'Lanjut di Studio' : 'Garap di Studio'}
        </Button>
      );
    }

    if (discordLinks.isChannelUrl) {
      return (
        <Button
          type="button"
          disabled={isBusy || isEnrichingDiscord}
          onClick={() => onQuickDiscordFetch(c)}
          className="min-h-[44px] h-11 px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-xs sm:text-sm gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300"
        >
          <Download className="w-4 h-4" aria-hidden="true" />
          <span>{isEnrichingDiscord ? 'Menarik Brief...' : 'Tarik Brief Discord'}</span>
        </Button>
      );
    }

    return (
      <Button
        type="button"
        disabled={isBusy}
        onClick={() => onEnrichBrief(c)}
        className="min-h-[44px] h-11 px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-xs sm:text-sm gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300"
      >
        <FileText className="w-4 h-4" aria-hidden="true" />
        <span>Lengkapi Brief</span>
      </Button>
    );
  };

  return (
    <article
      style={enterStyle}
      aria-label={featured ? `Rekomendasi teratas: ${c.title}` : c.title}
      className={cardClass}
    >
      {/* Zone 1: Identity & Score */}
      <div className="flex items-start gap-4">
        <ScoreRing score={c.profit_score} tier={c.profit_tier} size={featured ? 'lg' : 'md'} />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {featured && (
              <span className="inline-flex items-center gap-1 rounded-md border border-violet-400/50 bg-violet-500/15 px-2 py-0.5 text-[11px] font-bold text-violet-200">
                <Trophy className="w-3 h-3" aria-hidden="true" />
                Skor Tertinggi
              </span>
            )}
            <span
              aria-hidden="true"
              className={`inline-flex w-6 h-6 items-center justify-center rounded-md border text-[10px] font-bold ${avatar.className}`}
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
                  ? 'Digarap'
                  : c.status === 'archived'
                    ? 'Arsip'
                    : 'Selesai'}
              </span>
            )}
          </div>

          <h3
            className={`font-headline font-bold text-zinc-100 break-words leading-snug ${
              featured ? 'text-lg sm:text-2xl' : 'text-base sm:text-lg'
            }`}
          >
            {c.title}
          </h3>
          {c.creator_name && <p className="truncate text-xs text-zinc-400">Kreator: {c.creator_name}</p>}
        </div>
      </div>

      {/* Zone 2: Profit Snapshot */}
      <div className="mt-4 rounded-xl border border-white/[0.08] bg-[#060609] p-3.5 grid grid-cols-2 sm:grid-cols-3 gap-3">
        <div className="min-w-0">
          <span className="block text-[11px] font-medium text-zinc-400">CPM / 1K views</span>
          <span className="mt-0.5 block font-mono text-base sm:text-lg font-bold text-zinc-100 truncate">
            {formatIdr(c.cpm_idr)}
          </span>
        </div>

        <div className="min-w-0">
          <span className="block text-[11px] font-medium text-zinc-400">Batas per Klip</span>
          <span className="mt-0.5 block font-mono text-base sm:text-lg font-bold text-zinc-100 truncate">
            {c.per_clip_cap_idr > 0 ? formatIdr(c.per_clip_cap_idr) : 'Tanpa Batas'}
          </span>
          {earnings.capViewsLabel && (
            <span className="block text-[11px] text-cyan-300 font-mono">
              Cap di {earnings.capViewsLabel}
            </span>
          )}
        </div>

        <div className="col-span-2 sm:col-span-1 min-w-0 flex flex-col justify-center space-y-1.5">
          <div className="flex items-center justify-between text-[11px] gap-2">
            <span className="font-medium text-zinc-400">Sisa Budget</span>
            {budgetKnown ? (
              <span className="font-mono font-bold text-zinc-100">{pctClamped}%</span>
            ) : (
              <span className="font-mono text-zinc-400">Belum info</span>
            )}
          </div>
          {budgetKnown ? (
            <div
              role="progressbar"
              aria-label={`Sisa budget ${c.title}`}
              aria-valuenow={pctClamped}
              aria-valuemin={0}
              aria-valuemax={100}
              className="h-2 w-full rounded-full bg-zinc-800 overflow-hidden"
            >
              <div className={`h-full ${meta.barClass}`} style={{ width: `${pctClamped}%` }} />
            </div>
          ) : (
            <span className="font-mono text-[11px] text-zinc-400 truncate">
              {c.total_budget_idr > 0 ? `Pool ${formatIdr(c.total_budget_idr)}` : 'Cek di halaman sumber'}
            </span>
          )}
        </div>
      </div>

      {/* Compact Real Meta Row */}
      <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
        {deadline && (
          <span
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 font-semibold ${
              deadline.urgent
                ? 'border-rose-500/50 bg-rose-950/60 text-rose-200'
                : 'border-white/[0.08] bg-[#060609] text-zinc-200'
            }`}
          >
            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
            {deadline.label}
          </span>
        )}
        <span className={chipClass}>
          <Users className="w-3.5 h-3.5 text-zinc-400" aria-hidden="true" />
          {c.competitor_count > 0 ? `${c.competitor_count} pesaing` : 'Pesaing belum info'}
        </span>
        {(c.min_duration_sec > 0 || c.max_duration_sec > 0) && (
          <span className={chipClass}>
            <Timer className="w-3.5 h-3.5 text-zinc-400" aria-hidden="true" />
            {c.min_duration_sec || 0}-{c.max_duration_sec || 'bebas'} dtk
          </span>
        )}
        {c.estimated_hours_to_empty != null &&
          c.burn_rate_pct_per_hour != null &&
          c.burn_rate_pct_per_hour > 0 && (
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 font-semibold font-mono ${
                c.estimated_hours_to_empty < 18
                  ? 'border-rose-500/50 bg-rose-950/60 text-rose-200'
                  : 'border-white/[0.08] bg-[#060609] text-amber-200'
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
            {c.submission_stats.submitted_count} post · {formatIdr(c.submission_stats.estimated_payout_idr)}
          </span>
        )}
        {c.publish_stats && c.publish_stats.total > 0 && (
          <span className={chipClass}>
            <Film className="w-3.5 h-3.5 text-violet-300" aria-hidden="true" />
            {c.publish_stats.published > 0
              ? `${c.publish_stats.total} klip (${c.publish_stats.published} live)`
              : `${c.publish_stats.total} draft`}
          </span>
        )}
      </div>

      {/* Zone 3: Focused Primary Action + Max 2 Quick Actions */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/[0.08]">
        <div className="flex flex-wrap items-center gap-2">
          {renderPrimaryAction()}

          <Button
            type="button"
            variant="outline"
            disabled={isBusy}
            onClick={() => onOpenSubmissions(c)}
            className="min-h-[44px] h-11 px-3 rounded-xl border-white/15 bg-zinc-900 text-zinc-200 hover:bg-zinc-800 hover:text-white font-semibold text-xs gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
          >
            <BarChart3 className="w-4 h-4 text-cyan-400" aria-hidden="true" />
            <span>
              Log Klip
              {c.submission_stats && c.submission_stats.submitted_count > 0
                ? ` (${c.submission_stats.submitted_count})`
                : ''}
            </span>
          </Button>

          {discordLinks.webUrl ? (
            <a
              href={discordLinks.webUrl}
              target="_blank"
              rel="noreferrer"
              className="min-h-[44px] h-11 px-3 inline-flex items-center gap-1.5 rounded-xl border border-indigo-400/40 bg-indigo-950/60 text-xs font-semibold text-indigo-100 hover:bg-indigo-900/70 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
            >
              <MessageSquare className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Discord</span>
            </a>
          ) : c.source_url ? (
            <a
              href={c.source_url}
              target="_blank"
              rel="noreferrer"
              className={secondaryActionClass}
            >
              <ExternalLink className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" />
              <span>VOD</span>
            </a>
          ) : null}
        </div>
      </div>

      {/* Unified Expandable Details & Management */}
      <details className="group mt-2 border-t border-white/[0.06] pt-1">
        <summary className="list-none inline-flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg px-1 text-xs font-semibold text-zinc-300 hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 [&::-webkit-details-marker]:hidden">
          <span className="inline-flex items-center gap-1.5">
            <Calculator className="w-3.5 h-3.5 text-cyan-400 shrink-0" aria-hidden="true" />
            Detail Brief, Simulasi Cuan &amp; Kelola
          </span>
          <ChevronDown
            className="w-4 h-4 text-zinc-400 transition-transform group-open:rotate-180 motion-reduce:transition-none"
            aria-hidden="true"
          />
        </summary>

        <div className="mt-2 space-y-3 rounded-xl border border-white/[0.08] bg-[#060609] p-3.5 text-xs">
          {earnings.tiers.length > 0 && (
            <div className="space-y-1.5">
              <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                Simulasi Cuan per Klip
              </p>
              <div className="grid grid-cols-3 gap-2">
                {earnings.tiers.map((tier) => (
                  <div
                    key={tier.viewsLabel}
                    className="rounded-lg border border-white/[0.08] bg-[#12121A] px-2.5 py-2 text-center"
                  >
                    <span className="block text-[11px] text-zinc-400 font-mono">{tier.viewsLabel}</span>
                    <span className="block font-mono text-xs sm:text-sm font-bold text-emerald-300">
                      {formatIdr(tier.payoutIdr)}
                    </span>
                    {tier.capped && <span className="block text-[10px] text-amber-300">Cap</span>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {c.score_reasons.length > 0 && (
            <div className="space-y-1">
              <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                Alasan Skor {c.profit_score}
              </p>
              <ul className="space-y-1 text-zinc-300 list-disc pl-4">
                {c.score_reasons.map((r, idx) => (
                  <li key={idx}>{r}</li>
                ))}
              </ul>
            </div>
          )}

          {(c.required_hashtags.length > 0 || c.sound_note || c.forbidden_rules || c.personal_notes) && (
            <div className="space-y-1.5 border-t border-white/[0.08] pt-2.5 text-zinc-300">
              {c.required_hashtags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {c.required_hashtags.map((tag) => (
                    <span
                      key={tag}
                      className="font-mono rounded bg-[#12121A] border border-white/10 px-2 py-0.5 text-cyan-200"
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

          {/* Extra Links & Quick Brief Tools */}
          <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.08] pt-2.5">
            {!ready && (
              <Button
                type="button"
                variant="outline"
                onClick={() => onSelectCampaign(c)}
                className="min-h-[44px] h-11 px-3 rounded-xl border-violet-500/40 bg-violet-950/40 text-violet-100 hover:bg-violet-900/50 text-xs font-semibold cursor-pointer"
              >
                Buka di Studio Tanpa VOD
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={isBusy}
              onClick={() => onEnrichBrief(c)}
              className="min-h-[44px] h-11 px-3 rounded-xl border-white/15 bg-[#12121A] text-zinc-200 hover:bg-zinc-800 text-xs font-semibold gap-1.5 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{ready ? 'Update Brief' : 'Isi Brief Manual'}</span>
            </Button>
            {discordLinks.appUrl && (
              <a
                href={discordLinks.appUrl}
                aria-label={`Buka ${c.title} di Discord Desktop App`}
                className={secondaryActionClass}
              >
                <ExternalLink className="w-3.5 h-3.5 text-indigo-300" aria-hidden="true" />
                <span>Discord App</span>
              </a>
            )}
            {showPlatformUrl && (
              <a
                href={c.campaign_url}
                target="_blank"
                rel="noreferrer"
                className={secondaryActionClass}
              >
                <Globe className="w-3.5 h-3.5 text-zinc-300" aria-hidden="true" />
                <span>Halaman Sumber</span>
              </a>
            )}
            {c.source_url && (
              <a
                href={c.source_url}
                target="_blank"
                rel="noreferrer"
                className={secondaryActionClass}
              >
                <ExternalLink className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" />
                <span>Buka VOD</span>
              </a>
            )}
          </div>

          {/* Management Row */}
          <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.08] pt-2.5">
            <Button
              type="button"
              variant="outline"
              disabled={isBusy}
              onClick={() => onEdit(c)}
              className="min-h-[44px] h-11 px-3 rounded-xl border-white/15 bg-[#12121A] text-zinc-200 hover:bg-zinc-800 text-xs font-semibold gap-1.5 cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Edit</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={isBusy}
              onClick={() => onQuickStatusChange(c, c.status === 'completed' ? 'active' : 'completed')}
              className="min-h-[44px] h-11 px-3 rounded-xl border-white/15 bg-[#12121A] text-zinc-200 hover:bg-zinc-800 text-xs font-semibold gap-1.5 cursor-pointer"
            >
              {c.status === 'completed' ? (
                <>
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Aktifkan Lagi</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Tandai Selesai</span>
                </>
              )}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={isBusy}
              onClick={() => onQuickStatusChange(c, c.status === 'archived' ? 'active' : 'archived')}
              className="min-h-[44px] h-11 px-3 rounded-xl border-white/15 bg-[#12121A] text-zinc-200 hover:bg-zinc-800 text-xs font-semibold gap-1.5 cursor-pointer"
            >
              {c.status === 'archived' ? (
                <>
                  <ArchiveRestore className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Pulihkan</span>
                </>
              ) : (
                <>
                  <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Arsipkan</span>
                </>
              )}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={isBusy}
              onClick={() => onDelete(c)}
              className="min-h-[44px] h-11 px-3 rounded-xl border-rose-500/40 bg-rose-950/40 text-rose-200 hover:bg-rose-900/60 text-xs font-semibold gap-1.5 cursor-pointer focus-visible:ring-rose-400"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Hapus</span>
            </Button>
          </div>
        </div>
      </details>
    </article>
  );
};
