"use client";

import { useEffect, useRef, useState } from "react";
import type { Layer, Message } from "@/lib/types";
import { AUTHOR_COLOR } from "@/lib/colors";
import Markdown from "./Markdown";

interface Props {
  messages: Message[];
  layers: Layer[];
  onSend: (text: string) => void;
  onClear: () => void;
  draftCount: number;
  responding: boolean;
  error: string | null;
  onFocusLayer: (layerId: string) => void;
}

function LayerChip({
  layer,
  onClick,
}: {
  layer: Layer;
  onClick: () => void;
}) {
  const color = AUTHOR_COLOR[layer.author];
  const kinds = layer.annotations.reduce<Record<string, number>>((acc, a) => {
    acc[a.kind] = (acc[a.kind] || 0) + 1;
    return acc;
  }, {});
  const parts = Object.entries(kinds).map(([k, n]) => `${n} ${k}${n > 1 ? "s" : ""}`);
  return (
    <button
      onClick={onClick}
      className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors hover:brightness-125"
      style={{
        borderColor: color,
        color,
        background: `color-mix(in srgb, ${color} 12%, transparent)`,
      }}
      title="Show this layer on the image"
    >
      <span
        className="inline-block h-2 w-2 rounded-full"
        style={{ background: color }}
      />
      pointed at {parts.join(", ")}
    </button>
  );
}

export default function Chat({
  messages,
  layers,
  onSend,
  onClear,
  draftCount,
  responding,
  error,
  onFocusLayer,
}: Props) {
  const [text, setText] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  // Follow the bottom as messages arrive AND as the streaming reply grows —
  // depending on the last message's text keeps the effect firing per delta.
  const lastMessageText = messages.length
    ? messages[messages.length - 1].text
    : "";
  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages.length, lastMessageText, responding]);

  const send = () => {
    const t = text.trim();
    if (!t && draftCount === 0) return;
    if (responding) return;
    onSend(t);
    setText("");
  };

  const layerById = (id?: string) => layers.find((l) => l.id === id);

  return (
    <div className="flex h-full flex-col bg-[var(--panel)]">
      <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-[var(--border)]">
        <div>
          <h1 className="text-sm font-semibold text-[var(--text)]">
            Annotated Conversation
          </h1>
          <p className="text-xs text-[var(--text-dim)] mt-0.5">
            The image is the shared object. Point at it — and Claude points back.
          </p>
        </div>
        {messages.length > 0 && (
          <button
            onClick={onClear}
            disabled={responding}
            title="Clear the conversation and all annotation layers"
            className="shrink-0 rounded-md border border-[var(--border)] px-2.5 py-1 text-xs font-medium text-[var(--text-dim)] transition-colors enabled:hover:text-[var(--text)] enabled:hover:border-[var(--text-dim)] disabled:opacity-40"
          >
            Clear
          </button>
        )}
      </div>

      <div
        ref={scrollRef}
        className="scroll-quiet flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4"
      >
        {messages.length === 0 && (
          <div className="text-sm text-[var(--text-dim)] leading-relaxed anim-fade-up">
            <p className="mb-3">
              Ask Claude about the image, or use the tools above it to draw a{" "}
              <span style={{ color: AUTHOR_COLOR.user }}>pin</span>, lasso, or
              arrow showing exactly what you mean.
            </p>
            <p className="mb-2">Try:</p>
            <ul className="space-y-1.5 text-[var(--text)]">
              <li>· “What’s in this scene?”</li>
              <li>· “Point at everything I’d need to clean up.”</li>
              <li>· Circle a region and ask “what is this?”</li>
            </ul>
          </div>
        )}

        {messages.map((m) => {
          const isUser = m.role === "user";
          const layer = layerById(m.layerId);
          return (
            <div
              key={m.id}
              className={`flex flex-col anim-fade-up ${
                isUser ? "items-end" : "items-start"
              }`}
            >
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed text-[var(--text)] ${
                  isUser
                    ? "whitespace-pre-wrap bg-[color-mix(in_srgb,var(--user)_14%,var(--panel))] rounded-br-sm"
                    : "bg-[var(--panel-2)] rounded-bl-sm"
                }`}
              >
                {isUser ? (
                  m.text || "(pointed at the image)"
                ) : m.text ? (
                  <Markdown text={m.text} />
                ) : (
                  ""
                )}
              </div>
              {layer && layer.annotations.length > 0 && (
                <LayerChip layer={layer} onClick={() => onFocusLayer(layer.id)} />
              )}
            </div>
          );
        })}

        {responding && (
          <div className="flex items-start anim-fade-up">
            <div className="rounded-2xl rounded-bl-sm bg-[var(--panel-2)] px-4 py-3">
              <span className="inline-flex gap-1">
                <Dot d={0} />
                <Dot d={150} />
                <Dot d={300} />
              </span>
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}
      </div>

      <div className="border-t border-[var(--border)] p-3">
        {draftCount > 0 && (
          <div className="mb-2 px-1 text-[11px] font-medium" style={{ color: AUTHOR_COLOR.user }}>
            {draftCount} annotation{draftCount > 1 ? "s" : ""} drawn — they’ll send with your message.
          </div>
        )}
        <div className="flex items-end gap-2">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            rows={1}
            placeholder="Message Claude about the image…"
            className="scroll-quiet flex-1 resize-none rounded-xl border border-[var(--border)] bg-[var(--panel-2)] px-3.5 py-2.5 text-sm text-[var(--text)] outline-none placeholder:text-[var(--text-dim)] focus:border-[var(--user)] max-h-32"
          />
          <button
            onClick={send}
            disabled={responding || (!text.trim() && draftCount === 0)}
            className="rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors disabled:opacity-40"
            style={{ background: AUTHOR_COLOR.user, color: "white" }}
          >
            Send
          </button>
        </div>
      </div>
    </div>
  );
}

function Dot({ d }: { d: number }) {
  return (
    <span
      className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--text-dim)]"
      style={{ animation: "pop-in 1s ease-in-out infinite", animationDelay: `${d}ms` }}
    />
  );
}
