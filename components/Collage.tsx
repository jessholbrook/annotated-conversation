"use client";

import { useState } from "react";
import type { Frame } from "@/lib/snapshot";
import { AUTHOR_COLOR, AUTHOR_NAME } from "@/lib/colors";

interface Props {
  frames: Frame[];
  onClose: () => void;
}

function loadImg(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = reject;
    im.src = src;
  });
}

// Composite every stage into one downloadable PNG.
async function buildCollage(frames: Frame[]): Promise<string> {
  const cols = frames.length <= 1 ? 1 : frames.length <= 4 ? 2 : 3;
  const rows = Math.ceil(frames.length / cols);
  const cellW = 460;
  const pad = 24;
  const capH = 56;
  const ar = frames[0].h / frames[0].w;
  const cellImgH = Math.round(cellW * ar);
  const cellH = cellImgH + capH;

  const W = cols * cellW + pad * (cols + 1);
  const H = rows * cellH + pad * (rows + 1) + 56;

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#f3efe7";
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = "#2a2622";
  ctx.font = "700 26px ui-sans-serif, system-ui, sans-serif";
  ctx.textBaseline = "middle";
  ctx.fillText("Annotated Conversation", pad, 34);

  const imgs = await Promise.all(frames.map((f) => loadImg(f.dataUrl)));

  frames.forEach((f, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    const x = pad + c * (cellW + pad);
    const y = 56 + pad + r * (cellH + pad);

    ctx.drawImage(imgs[i], x, y, cellW, cellImgH);
    ctx.strokeStyle = AUTHOR_COLOR[f.author];
    ctx.lineWidth = 3;
    ctx.strokeRect(x + 1.5, y + 1.5, cellW - 3, cellImgH - 3);

    // caption
    ctx.fillStyle = AUTHOR_COLOR[f.author];
    ctx.font = "600 14px ui-sans-serif, system-ui, sans-serif";
    ctx.fillText(`${f.turn + 1}. ${AUTHOR_NAME[f.author]}`, x, y + cellImgH + 16);
    ctx.fillStyle = "#5a5347";
    ctx.font = "13px ui-sans-serif, system-ui, sans-serif";
    const text = f.caption || "";
    const clipped = text.length > 78 ? text.slice(0, 75) + "…" : text;
    ctx.fillText(clipped, x, y + cellImgH + 38);
  });

  return canvas.toDataURL("image/png");
}

export default function Collage({ frames, onClose }: Props) {
  const [busy, setBusy] = useState(false);

  const download = async () => {
    setBusy(true);
    try {
      const url = await buildCollage(frames);
      const a = document.createElement("a");
      a.href = url;
      a.download = "annotated-conversation.png";
      a.click();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[color-mix(in_srgb,var(--text)_55%,transparent)] p-6"
      onClick={onClose}
    >
      <div
        className="mx-auto flex h-full w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--bg)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text)]">
              Story collage
            </h2>
            <p className="text-xs text-[var(--text-dim)]">
              Every stage of the conversation, in order.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={download}
              disabled={busy}
              className="rounded-md px-3 py-1.5 text-xs font-semibold text-[var(--on-accent)] disabled:opacity-50"
              style={{ background: "var(--accent)" }}
            >
              {busy ? "Building…" : "↓ Download PNG"}
            </button>
            <button
              onClick={onClose}
              className="rounded-md border border-[var(--border)] px-3 py-1.5 text-xs font-medium text-[var(--text-dim)] hover:text-[var(--text)]"
            >
              Close
            </button>
          </div>
        </div>

        <div className="scroll-quiet grid flex-1 auto-rows-min content-start gap-4 overflow-y-auto p-5 sm:grid-cols-2 lg:grid-cols-3">
          {frames.map((f) => (
            <figure
              key={f.id}
              className="overflow-hidden rounded-lg border bg-[var(--panel)]"
              style={{ borderColor: AUTHOR_COLOR[f.author] }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={f.dataUrl} alt={`Stage ${f.turn + 1}`} className="block w-full" />
              <figcaption className="px-3 py-2">
                <div
                  className="text-[11px] font-semibold"
                  style={{ color: AUTHOR_COLOR[f.author] }}
                >
                  {f.turn + 1}. {AUTHOR_NAME[f.author]}
                </div>
                {f.caption && (
                  <div className="mt-0.5 line-clamp-2 text-xs text-[var(--text-dim)]">
                    {f.caption}
                  </div>
                )}
              </figcaption>
            </figure>
          ))}
        </div>
      </div>
    </div>
  );
}
