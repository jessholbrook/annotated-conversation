"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Annotation, AnnotationKind, Layer, Point } from "@/lib/types";
import { AUTHOR_COLOR, AUTHOR_NAME } from "@/lib/colors";
import AnnotationSvg from "./Annotations";

export type Tool = "none" | "pin" | "lasso" | "arrow";

interface Props {
  imageSrc: string;
  nw: number;
  nh: number;
  layers: Layer[];
  draft: Annotation[];
  onDraftChange: (next: Annotation[]) => void;
  tool: Tool;
  onToolChange: (t: Tool) => void;
  onUpload: (file: File) => void;
  responding?: boolean;
  // When this nonce changes, scrub to the layer with focusLayerId.
  focusLayerId?: string | null;
  focusNonce?: number;
}

interface Drawing {
  kind: AnnotationKind;
  from?: Point;
  to?: Point;
  points?: Point[];
}

const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `id-${Math.floor(Math.random() * 1e9)}`;

function clamp01(n: number) {
  return Math.max(0, Math.min(1, n));
}

export default function Stage({
  imageSrc,
  nw,
  nh,
  layers,
  draft,
  onDraftChange,
  tool,
  onToolChange,
  onUpload,
  responding,
  focusLayerId,
  focusNonce,
}: Props) {
  const areaRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });

  // --- scrubber ---
  // activeIndex in [0, layers.length]; layers.length === "Now" (show all + draft).
  const [activeIndex, setActiveIndex] = useState(layers.length);
  const [mode, setMode] = useState<"stack" | "solo">("stack");
  const [playing, setPlaying] = useState(false);
  const prevLen = useRef(layers.length);

  // When a new layer arrives, snap to "Now".
  useEffect(() => {
    if (layers.length !== prevLen.current) {
      setActiveIndex(layers.length);
      prevLen.current = layers.length;
    }
  }, [layers.length]);

  // Focus a specific layer when chat requests it.
  useEffect(() => {
    if (focusNonce === undefined || !focusLayerId) return;
    const idx = layers.findIndex((l) => l.id === focusLayerId);
    if (idx >= 0) {
      setPlaying(false);
      setActiveIndex(idx);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusNonce]);

  // Play through layers.
  useEffect(() => {
    if (!playing) return;
    if (layers.length === 0) {
      setPlaying(false);
      return;
    }
    setActiveIndex(0);
    let i = 0;
    const t = setInterval(() => {
      i += 1;
      if (i > layers.length) {
        clearInterval(t);
        setPlaying(false);
        setActiveIndex(layers.length);
      } else {
        setActiveIndex(i);
      }
    }, 950);
    return () => clearInterval(t);
  }, [playing, layers.length]);

  const atNow = activeIndex >= layers.length;
  const canDraw = atNow && tool !== "none" && !responding;

  // --- fit the image to the available area, preserving aspect (no letterbox) ---
  useLayoutEffect(() => {
    const el = areaRef.current;
    if (!el || !nw || !nh) return;
    const measure = () => {
      const aw = el.clientWidth;
      const ah = el.clientHeight;
      if (!aw || !ah) return;
      const scale = Math.min(aw / nw, ah / nh);
      setBox({ w: Math.round(nw * scale), h: Math.round(nh * scale) });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [nw, nh]);

  // --- drawing ---
  const [drawing, setDrawing] = useState<Drawing | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const lastPt = useRef<Point | null>(null);

  const toNorm = useCallback((e: React.PointerEvent): Point => {
    const rect = stageRef.current!.getBoundingClientRect();
    return {
      x: clamp01((e.clientX - rect.left) / rect.width),
      y: clamp01((e.clientY - rect.top) / rect.height),
    };
  }, []);

  const commit = useCallback(
    (a: Annotation) => {
      onDraftChange([...draft, a]);
      setEditing(a.id);
    },
    [draft, onDraftChange]
  );

  const onPointerDown = (e: React.PointerEvent) => {
    if (!canDraw) return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const p = toNorm(e);
    if (tool === "pin") {
      commit({ id: uid(), kind: "pin", point: p, label: "" });
      return;
    }
    if (tool === "arrow") {
      setDrawing({ kind: "arrow", from: p, to: p });
      return;
    }
    if (tool === "lasso") {
      lastPt.current = p;
      setDrawing({ kind: "lasso", points: [p] });
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!drawing) return;
    const p = toNorm(e);
    if (drawing.kind === "arrow") {
      setDrawing({ ...drawing, to: p });
    } else if (drawing.kind === "lasso") {
      const last = lastPt.current;
      const far =
        !last || Math.hypot(p.x - last.x, p.y - last.y) > 0.01;
      if (far) {
        lastPt.current = p;
        setDrawing({ kind: "lasso", points: [...(drawing.points || []), p] });
      }
    }
  };

  const onPointerUp = () => {
    if (!drawing) return;
    if (drawing.kind === "arrow" && drawing.from && drawing.to) {
      const moved =
        Math.hypot(
          drawing.to.x - drawing.from.x,
          drawing.to.y - drawing.from.y
        ) > 0.02;
      if (moved) {
        commit({
          id: uid(),
          kind: "arrow",
          from: drawing.from,
          to: drawing.to,
          label: "",
        });
      }
    } else if (drawing.kind === "lasso" && (drawing.points?.length || 0) > 2) {
      commit({ id: uid(), kind: "lasso", path: drawing.points!, label: "" });
    }
    setDrawing(null);
    lastPt.current = null;
  };

  // visible layers from the scrubber position
  const visible = useMemo(() => {
    if (atNow) return layers;
    if (mode === "solo") return layers.slice(activeIndex, activeIndex + 1);
    return layers.slice(0, activeIndex + 1);
  }, [layers, activeIndex, mode, atNow]);

  const focusLabel = atNow
    ? "Now"
    : `Layer ${activeIndex + 1} · ${AUTHOR_NAME[layers[activeIndex].author]}`;

  // position the label editor near the annotation being named
  const editingAnn = draft.find((a) => a.id === editing);
  const editorPos = useMemo(() => {
    if (!editingAnn) return null;
    let p: Point | undefined;
    if (editingAnn.kind === "pin") p = editingAnn.point;
    else if (editingAnn.kind === "arrow") p = editingAnn.from;
    else if (editingAnn.kind === "lasso" && editingAnn.path?.length) {
      const n = editingAnn.path.length;
      p = editingAnn.path.reduce(
        (a, q) => ({ x: a.x + q.x / n, y: a.y + q.y / n }),
        { x: 0, y: 0 }
      );
    }
    if (!p) return null;
    return { left: p.x * box.w, top: p.y * box.h };
  }, [editingAnn, box.w, box.h]);

  // Keyboard: Escape drops the active tool, ⌘/Ctrl+Z removes the last mark.
  // Skipped while typing (the label editor handles its own Escape).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)
      )
        return;
      if (e.key === "Escape" && tool !== "none") {
        onToolChange("none");
      } else if (
        (e.metaKey || e.ctrlKey) &&
        !e.shiftKey &&
        e.key.toLowerCase() === "z" &&
        draft.length > 0
      ) {
        e.preventDefault();
        const removed = draft[draft.length - 1];
        onDraftChange(draft.slice(0, -1));
        if (editing === removed.id) setEditing(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tool, onToolChange, draft, onDraftChange, editing]);

  const setLabel = (id: string, label: string) => {
    onDraftChange(draft.map((a) => (a.id === id ? { ...a, label } : a)));
  };

  const removeDraft = (id: string) => {
    onDraftChange(draft.filter((a) => a.id !== id));
    if (editing === id) setEditing(null);
  };

  return (
    <div className="flex h-full flex-col">
      {/* toolbar */}
      <div className="flex items-center gap-2 px-4 py-3 border-b border-[var(--border)]">
        <span className="text-xs font-medium text-[var(--text-dim)] mr-1">
          Point at the image
        </span>
        {(
          [
            ["pin", "Pin"],
            ["lasso", "Lasso"],
            ["arrow", "Arrow"],
          ] as [Tool, string][]
        ).map(([t, label]) => (
          <button
            key={t}
            onClick={() => onToolChange(tool === t ? "none" : t)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors border ${
              tool === t
                ? "border-[var(--user)] text-[var(--user)] bg-[color-mix(in_srgb,var(--user)_12%,var(--panel))]"
                : "border-[var(--border)] text-[var(--text-dim)] hover:text-[var(--text)] hover:border-[var(--text-dim)]"
            }`}
          >
            {label}
          </button>
        ))}
        <div className="flex-1" />
        {draft.length > 0 && (
          <button
            onClick={() => onDraftChange([])}
            className="rounded-md px-3 py-1.5 text-xs font-medium border border-[var(--border)] text-[var(--text-dim)] hover:text-[var(--text)]"
          >
            Clear {draft.length} draft
          </button>
        )}
        <label className="rounded-md px-3 py-1.5 text-xs font-medium border border-[var(--border)] text-[var(--text-dim)] hover:text-[var(--text)] cursor-pointer">
          Replace image
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUpload(f);
              e.currentTarget.value = "";
            }}
          />
        </label>
      </div>

      {/* image area */}
      <div
        ref={areaRef}
        className="relative flex-1 min-h-0 flex items-center justify-center p-4"
      >
        <div
          ref={stageRef}
          className="relative rounded-lg overflow-hidden ring-1 ring-[var(--border)]"
          style={{
            width: box.w || undefined,
            height: box.h || undefined,
            cursor: canDraw ? "crosshair" : "default",
            touchAction: "none",
            boxShadow: "0 18px 50px -18px rgba(70,55,40,0.35)",
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageSrc}
            alt="Conversation subject"
            draggable={false}
            className="block select-none"
            style={{ width: box.w, height: box.h }}
          />

          {box.w > 0 && (
            <svg
              className="absolute inset-0"
              width={box.w}
              height={box.h}
              viewBox={`0 0 ${box.w} ${box.h}`}
              style={{ pointerEvents: "none" }}
            >
              {visible.map((layer, i) => (
                <AnnotationSvg
                  key={layer.id}
                  annotations={layer.annotations}
                  w={box.w}
                  h={box.h}
                  color={AUTHOR_COLOR[layer.author]}
                  idPrefix={layer.id}
                  dim={mode === "stack" && !atNow && i !== activeIndex}
                  animate={atNow}
                />
              ))}

              {/* draft (current user pointing), only at Now */}
              {atNow && (
                <AnnotationSvg
                  annotations={draft}
                  w={box.w}
                  h={box.h}
                  color={AUTHOR_COLOR.user}
                  idPrefix="draft"
                />
              )}

              {/* live in-progress gesture */}
              {drawing?.kind === "arrow" && drawing.from && drawing.to && (
                <AnnotationSvg
                  annotations={[
                    {
                      id: "live",
                      kind: "arrow",
                      from: drawing.from,
                      to: drawing.to,
                    },
                  ]}
                  w={box.w}
                  h={box.h}
                  color={AUTHOR_COLOR.user}
                  idPrefix="live"
                />
              )}
              {drawing?.kind === "lasso" && (drawing.points?.length || 0) > 1 && (
                <polyline
                  points={drawing
                    .points!.map((p) => `${p.x * box.w},${p.y * box.h}`)
                    .join(" ")}
                  fill="none"
                  stroke={AUTHOR_COLOR.user}
                  strokeWidth={2.5}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              )}
            </svg>
          )}

          {/* label editor */}
          {editorPos && editingAnn && (
            <div
              className="absolute z-10"
              style={{
                left: Math.min(editorPos.left + 14, box.w - 190),
                top: Math.max(editorPos.top - 14, 6),
              }}
              // Keep clicks/drags inside the editor from reaching the stage
              // (otherwise the pin tool would drop another pin).
              onPointerDown={(e) => e.stopPropagation()}
              onPointerMove={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-1 rounded-md bg-[var(--panel-2)] border border-[var(--user)] p-1 shadow-xl">
                <input
                  autoFocus
                  value={editingAnn.label || ""}
                  placeholder="Ask about this…"
                  onChange={(e) => setLabel(editingAnn.id, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") setEditing(null);
                    if (e.key === "Escape") {
                      if (!editingAnn.label) removeDraft(editingAnn.id);
                      else setEditing(null);
                    }
                  }}
                  className="w-44 bg-transparent text-xs text-[var(--text)] outline-none px-1.5 py-1"
                />
                <button
                  onClick={() => setEditing(null)}
                  className="text-xs text-[var(--text-dim)] hover:text-[var(--text)] px-1.5 py-1"
                >
                  ✓
                </button>
                <button
                  onClick={() => removeDraft(editingAnn.id)}
                  className="text-xs text-[var(--text-dim)] hover:text-[var(--text)] px-1.5 py-1"
                >
                  ✕
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* scrubber */}
      <div className="px-4 py-3 border-t border-[var(--border)]">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setPlaying((p) => !p)}
            disabled={layers.length === 0}
            className="rounded-md px-3 py-1.5 text-xs font-medium border border-[var(--border)] text-[var(--text-dim)] enabled:hover:text-[var(--text)] disabled:opacity-40"
          >
            {playing ? "❚❚ Pause" : "▶ Play"}
          </button>

          <div className="flex-1">
            <input
              type="range"
              min={0}
              max={layers.length}
              value={activeIndex}
              disabled={layers.length === 0}
              onChange={(e) => setActiveIndex(Number(e.target.value))}
              className="w-full accent-[var(--accent)] disabled:opacity-40"
            />
            <div className="mt-1 flex items-center gap-1.5">
              {layers.map((l, i) => (
                <button
                  key={l.id}
                  onClick={() => setActiveIndex(i)}
                  title={`Layer ${i + 1} · ${AUTHOR_NAME[l.author]}`}
                  className="h-1.5 flex-1 rounded-full transition-opacity"
                  style={{
                    background: AUTHOR_COLOR[l.author],
                    opacity: !atNow && i === activeIndex ? 1 : 0.5,
                  }}
                />
              ))}
              <button
                onClick={() => setActiveIndex(layers.length)}
                title="Now"
                className="h-1.5 w-6 rounded-full transition-opacity"
                style={{ background: "var(--text-dim)", opacity: atNow ? 1 : 0.4 }}
              />
            </div>
          </div>

          <div className="w-28 text-right">
            <div className="text-xs font-semibold text-[var(--text)]">
              {focusLabel}
            </div>
            <button
              onClick={() => setMode((m) => (m === "stack" ? "solo" : "stack"))}
              className="text-[11px] text-[var(--text-dim)] hover:text-[var(--text)]"
            >
              {mode === "stack" ? "Stacking layers" : "Solo layer"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
