import { useCallback, useRef, useState, type FC } from 'react';
import { Film, Plus } from 'lucide-react';
import type { Campaign, EditableClip, EditClipResponse, GeneratedShort, HistoryShort } from '../types';
import { ClipEditor } from './ClipEditorModal';

type StudioClip = GeneratedShort | HistoryShort;

export interface StudioWorkspaceProps {
  clips: StudioClip[];
  selected: StudioClip | null;
  /** The selected clip prepared for editing; null when it cannot be edited (no session folder). */
  editable: EditableClip | null;
  activeCampaign?: Campaign | null;
  onSelect: (clip: StudioClip) => void;
  onClipSaved: (updatedClip: EditClipResponse['clip']) => void;
  onClipVideoUrlUpdated?: (sessionFolder: string, clipIndex: number, newWebUrl: string, sizeBytes?: number) => void;
  onNewClip: () => void;
}

const clipKey = (clip: StudioClip, idx: number) => clip.filename || clip.web_url || `clip-${idx}`;

const formatClock = (sec?: number | null) => {
  if (typeof sec !== 'number') return '--:--';
  return `${Math.floor(sec / 60).toString().padStart(2, '0')}:${Math.floor(sec % 60).toString().padStart(2, '0')}`;
};

export const StudioWorkspace: FC<StudioWorkspaceProps> = ({
  clips,
  selected,
  editable,
  activeCampaign,
  onSelect,
  onClipSaved,
  onClipVideoUrlUpdated,
  onNewClip,
}) => {
  // Bumped after a save so the editor remounts from the freshly rendered clip.
  const [rev, setRev] = useState(0);
  const dirtyRef = useRef(0);
  const handleDirty = useCallback((count: number) => {
    dirtyRef.current = count;
  }, []);

  const guarded = (action: () => void) => {
    if (dirtyRef.current > 0 && !window.confirm('Perubahan yang belum dirender akan hilang. Lanjut?')) return;
    action();
  };

  const rail = (
    <aside
      aria-label="Klip sesi ini"
      className="w-full shrink-0 lg:w-[272px] lg:border-r lg:border-white/10 lg:pr-4"
    >
      <div className="mb-3 flex items-baseline justify-between px-1">
        <h2 className="font-headline text-sm font-bold text-white">Klip sesi ini</h2>
        <span className="font-mono text-[11px] font-bold uppercase tracking-[0.08em] text-slate-400">
          {clips.length} klip
        </span>
      </div>

      <ul className="flex gap-3 overflow-x-auto pb-2 lg:flex-col lg:overflow-visible lg:pb-0">
        {clips.map((clip, idx) => {
          const isSelected = selected !== null && clipKey(selected, 0) === clipKey(clip, 0);
          const duration =
            typeof clip.start_time === 'number' && typeof clip.end_time === 'number'
              ? clip.end_time - clip.start_time
              : null;
          return (
            <li key={clipKey(clip, idx)} className="w-44 shrink-0 lg:w-auto">
              <button
                type="button"
                aria-current={isSelected ? 'true' : undefined}
                onClick={() => !isSelected && guarded(() => onSelect(clip))}
                className={`flex w-full cursor-pointer flex-col gap-2.5 rounded-[20px] border p-2.5 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
                  isSelected
                    ? 'border-violet-500/70 bg-gradient-to-b from-violet-500/15 to-[rgba(21,21,32,0.65)] shadow-[0_0_0_3px_rgba(139,92,246,0.12),0_12px_32px_rgba(139,92,246,0.18)]'
                    : 'border-white/10 bg-[rgba(21,21,32,0.65)] hover:border-white/20 hover:bg-white/[0.06]'
                }`}
              >
                <div
                  aria-hidden="true"
                  className="relative flex h-24 items-center justify-center rounded-xl bg-gradient-to-br from-[#2a2640] via-[#1e1e2d] to-[#17222c] lg:h-36"
                >
                  <Film className="h-6 w-6 text-white/25" />
                  {typeof clip.score === 'number' && clip.score > 0 && (
                    <span className="absolute left-2 top-2 rounded-lg bg-gradient-to-br from-violet-500 to-violet-700 px-2 py-0.5 font-mono text-base font-bold text-white">
                      {Math.round(clip.score)}
                    </span>
                  )}
                  {duration !== null && (
                    <span className="absolute bottom-2 right-2 rounded-md bg-black/60 px-1.5 py-0.5 font-mono text-[11px] text-white">
                      {Math.round(duration)}s
                    </span>
                  )}
                </div>
                <span className="line-clamp-2 font-headline text-[13px] font-semibold leading-snug text-white">
                  {clip.title || clip.filename || `Klip #${idx + 1}`}
                </span>
                <span className="font-mono text-[11px] text-slate-400">
                  {formatClock(clip.start_time)} – {formatClock(clip.end_time)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <button
        type="button"
        onClick={() => guarded(onNewClip)}
        className="mt-3 flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-dashed border-white/20 text-[13px] font-semibold text-slate-400 transition-colors hover:border-white/40 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
      >
        <Plus className="h-4 w-4" />
        Video lain
      </button>
    </aside>
  );

  if (!selected || !editable) {
    return (
      <div className="flex flex-col gap-4 lg:flex-row">
        {rail}
        <p className="flex-1 rounded-2xl border border-white/10 bg-[rgba(21,21,32,0.65)] p-10 text-center text-sm text-slate-400">
          {selected
            ? 'Klip ini tidak punya folder sesi, jadi belum bisa diedit. Buat klip baru atau buka dari Riwayat.'
            : 'Pilih klip di daftar untuk mulai mengedit.'}
        </p>
      </div>
    );
  }

  return (
    <ClipEditor
      key={`${editable.session_folder}:${editable.clip_index}:${rev}`}
      layout="workspace"
      clip={editable}
      activeCampaign={activeCampaign}
      rail={rail}
      score={selected.score}
      scoreBreakdown={selected.score_breakdown}
      onDirtyChange={handleDirty}
      onVideoUrlUpdated={(newUrl, sizeBytes) => {
        onClipVideoUrlUpdated?.(editable.session_folder, editable.clip_index, newUrl, sizeBytes);
      }}
      onClipSaved={(updated) => {
        onClipSaved(updated);
        setRev((r) => r + 1);
      }}
    />
  );
};
