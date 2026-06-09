"use client";

import type { Frame } from "@/lib/snapshot";
import { AUTHOR_COLOR, AUTHOR_NAME } from "@/lib/colors";

interface Props {
  frames: Frame[];
  onSelect: (layerId: string) => void;
  onOpenCollage: () => void;
}

export default function Filmstrip({ frames, onSelect, onOpenCollage }: Props) {
  if (frames.length === 0) return null;

  return (
    <div className="border-t border-[var(--border)] bg-[var(--panel)]/40 px-4 py-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-medium text-[var(--text-dim)]">
          Story · {frames.length} stage{frames.length > 1 ? "s" : ""}
        </span>
        <button
          onClick={onOpenCollage}
          className="rounded-md border border-[var(--border)] px-2.5 py-1 text-xs font-medium text-[var(--text-dim)] transition-colors hover:text-[var(--text)] hover:border-[var(--text-dim)]"
        >
          ⊞ Collage
        </button>
      </div>
      <div className="scroll-quiet flex gap-2.5 overflow-x-auto pb-1">
        {frames.map((f) => (
          <div
            key={f.id}
            className="group relative shrink-0 overflow-hidden rounded-md border-2 transition-transform hover:-translate-y-0.5"
            style={{ borderColor: AUTHOR_COLOR[f.author] }}
          >
            <button
              onClick={() => onSelect(f.id)}
              title={`Stage ${f.turn + 1} · ${AUTHOR_NAME[f.author]}`}
              className="block"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={f.dataUrl}
                alt={`Stage ${f.turn + 1}`}
                className="block h-[72px] w-auto"
              />
            </button>
            <span
              className="absolute left-1 top-1 rounded px-1 py-0.5 text-[9px] font-semibold leading-none text-white"
              style={{ background: AUTHOR_COLOR[f.author] }}
            >
              {f.turn + 1}
            </span>
            <a
              href={f.dataUrl}
              download={`stage-${f.turn + 1}.jpg`}
              title="Download this stage"
              className="absolute right-1 top-1 rounded bg-black/60 px-1 py-0.5 text-[10px] leading-none text-white opacity-0 transition-opacity group-hover:opacity-100"
            >
              ↓
            </a>
          </div>
        ))}
      </div>
    </div>
  );
}
