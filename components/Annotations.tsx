"use client";

import type { Annotation, Point } from "@/lib/types";

interface Props {
  annotations: Annotation[];
  w: number;
  h: number;
  color: string;
  idPrefix: string;
  // Slightly dim non-focused layers when stacking.
  dim?: boolean;
  animate?: boolean;
}

const LABEL_H = 20;
const CHAR_W = 6.6;

function centroid(path: Point[]): Point {
  const n = path.length || 1;
  const s = path.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), {
    x: 0,
    y: 0,
  });
  return { x: s.x / n, y: s.y / n };
}

function Label({
  text,
  x,
  y,
  color,
  anchor = "start",
}: {
  text: string;
  x: number;
  y: number;
  color: string;
  anchor?: "start" | "middle";
}) {
  const width = text.length * CHAR_W + 14;
  const rx = anchor === "middle" ? x - width / 2 : x;
  return (
    <g style={{ pointerEvents: "none" }}>
      <rect
        x={rx}
        y={y - LABEL_H}
        width={width}
        height={LABEL_H}
        rx={6}
        fill="rgba(12,13,16,0.82)"
        stroke={color}
        strokeWidth={1}
      />
      <text
        x={rx + width / 2}
        y={y - LABEL_H / 2}
        fill="#fff"
        fontSize={11}
        fontWeight={600}
        textAnchor="middle"
        dominantBaseline="central"
        style={{ fontFamily: "ui-sans-serif, system-ui, sans-serif" }}
      >
        {text}
      </text>
    </g>
  );
}

export default function AnnotationSvg({
  annotations,
  w,
  h,
  color,
  idPrefix,
  dim = false,
  animate = false,
}: Props) {
  const opacity = dim ? 0.4 : 1;
  const arrowId = `arrow-${idPrefix}`;

  return (
    <g opacity={opacity}>
      <defs>
        <marker
          id={arrowId}
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" fill={color} />
        </marker>
      </defs>

      {annotations.map((a, i) => {
        const key = `${idPrefix}-${a.id || i}`;
        const style = animate
          ? { animation: `fade-up 0.3s ease both`, animationDelay: `${i * 80}ms` }
          : undefined;

        if (a.kind === "pin" && a.point) {
          const cx = a.point.x * w;
          const cy = a.point.y * h;
          return (
            <g key={key} style={style}>
              <circle cx={cx} cy={cy} r={11} fill="none" stroke={color} strokeWidth={2.5} />
              <circle cx={cx} cy={cy} r={3.5} fill={color} />
              {a.label && <Label text={a.label} x={cx + 16} y={cy - 4} color={color} />}
            </g>
          );
        }

        if (a.kind === "arrow" && a.from && a.to) {
          const x1 = a.from.x * w;
          const y1 = a.from.y * h;
          const x2 = a.to.x * w;
          const y2 = a.to.y * h;
          return (
            <g key={key} style={style}>
              <line
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={color}
                strokeWidth={3}
                strokeLinecap="round"
                markerEnd={`url(#${arrowId})`}
              />
              {a.label && <Label text={a.label} x={x1} y={y1 - 2} color={color} />}
            </g>
          );
        }

        if (a.kind === "lasso" && a.path && a.path.length > 1) {
          const pts = a.path.map((p) => `${p.x * w},${p.y * h}`).join(" ");
          const c = centroid(a.path);
          return (
            <g key={key} style={style}>
              <polygon
                points={pts}
                fill={color}
                fillOpacity={0.1}
                stroke={color}
                strokeWidth={2.5}
                strokeLinejoin="round"
              />
              {a.label && (
                <Label
                  text={a.label}
                  x={c.x * w}
                  y={c.y * h - 2}
                  color={color}
                  anchor="middle"
                />
              )}
            </g>
          );
        }

        return null;
      })}
    </g>
  );
}
