"use client";

import React from "react";

// Minimal, safe markdown for chat: **bold**, *italic* / _italic_, `code`,
// bullet/numbered lists, and paragraphs. Builds React nodes (no raw HTML),
// so there's no injection surface.

// _italic_ requires word boundaries (\b works because _ is a word character),
// so identifiers like snake_case_names don't render as italics.
const INLINE =
  /(\*\*([^*]+)\*\*)|(`([^`]+)`)|(\*([^*\n]+)\*)|(\b_([^_\n]+)_\b)/g;

function renderInline(text: string, keyBase: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let last = 0;
  let i = 0;
  let m: RegExpExecArray | null;
  INLINE.lastIndex = 0;
  while ((m = INLINE.exec(text)) !== null) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    if (m[1]) nodes.push(<strong key={`${keyBase}-b${i}`}>{m[2]}</strong>);
    else if (m[3])
      nodes.push(
        <code
          key={`${keyBase}-c${i}`}
          className="rounded bg-[var(--panel-2)] px-1 py-0.5 text-[0.85em] font-mono"
        >
          {m[4]}
        </code>
      );
    else if (m[5]) nodes.push(<em key={`${keyBase}-i${i}`}>{m[6]}</em>);
    else if (m[7]) nodes.push(<em key={`${keyBase}-u${i}`}>{m[8]}</em>);
    last = INLINE.lastIndex;
    i++;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

export default function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r/g, "").split("\n");
  const blocks: React.ReactNode[] = [];
  let para: string[] = [];

  const flushPara = () => {
    if (!para.length) return;
    const k = blocks.length;
    blocks.push(
      <p key={`p${k}`} className="leading-relaxed">
        {para.map((l, idx) => (
          <React.Fragment key={idx}>
            {renderInline(l, `p${k}-${idx}`)}
            {idx < para.length - 1 ? <br /> : null}
          </React.Fragment>
        ))}
      </p>
    );
    para = [];
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const isUl = /^\s*[-*]\s+/.test(line);
    const isOl = /^\s*\d+\.\s+/.test(line);

    if (isUl || isOl) {
      flushPara();
      const ordered = isOl;
      const items: string[] = [];
      while (i < lines.length) {
        const l = lines[i];
        const mu = /^\s*[-*]\s+(.*)/.exec(l);
        const mo = /^\s*\d+\.\s+(.*)/.exec(l);
        if (ordered && mo) items.push(mo[1]);
        else if (!ordered && mu) items.push(mu[1]);
        else break;
        i++;
      }
      const k = blocks.length;
      const cls = ordered
        ? "list-decimal pl-5 space-y-1"
        : "list-disc pl-5 space-y-1";
      blocks.push(
        ordered ? (
          <ol key={`l${k}`} className={cls}>
            {items.map((it, idx) => (
              <li key={idx}>{renderInline(it, `l${k}-${idx}`)}</li>
            ))}
          </ol>
        ) : (
          <ul key={`l${k}`} className={cls}>
            {items.map((it, idx) => (
              <li key={idx}>{renderInline(it, `l${k}-${idx}`)}</li>
            ))}
          </ul>
        )
      );
      continue;
    }

    if (line.trim() === "") {
      flushPara();
      i++;
      continue;
    }
    para.push(line);
    i++;
  }
  flushPara();

  return <div className="space-y-2">{blocks}</div>;
}
