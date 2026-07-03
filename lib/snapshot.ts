import type { Annotation, Author, Point } from "./types";
import { AUTHOR_COLOR } from "./colors";

// A rasterized snapshot of the image with annotations baked in.
export interface Frame {
  id: string;
  turn: number;
  author: Author;
  caption: string;
  dataUrl: string;
  w: number;
  h: number;
}

export interface LayerLike {
  author: Author;
  annotations: Annotation[];
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function centroid(path: Point[]): Point {
  const n = path.length || 1;
  const s = path.reduce((a, p) => ({ x: a.x + p.x, y: a.y + p.y }), {
    x: 0,
    y: 0,
  });
  return { x: s.x / n, y: s.y / n };
}

function drawLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  k: number,
  anchor: "start" | "middle"
) {
  if (!text) return;
  ctx.font = `600 ${12 * k}px ui-sans-serif, system-ui, sans-serif`;
  const tw = ctx.measureText(text).width;
  const padX = 7 * k;
  const h = 20 * k;
  const boxW = tw + padX * 2;
  const bx = anchor === "middle" ? x - boxW / 2 : x;
  const by = y - h;
  roundRect(ctx, bx, by, boxW, h, 6 * k);
  ctx.fillStyle = "rgba(12,13,16,0.82)";
  ctx.fill();
  ctx.lineWidth = 1 * k;
  ctx.strokeStyle = color;
  ctx.stroke();
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, bx + boxW / 2, by + h / 2);
}

function drawAnnotation(
  ctx: CanvasRenderingContext2D,
  a: Annotation,
  W: number,
  H: number,
  color: string,
  k: number
) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;

  if (a.kind === "pin" && a.point) {
    const cx = a.point.x * W;
    const cy = a.point.y * H;
    ctx.lineWidth = 2.5 * k;
    ctx.beginPath();
    ctx.arc(cx, cy, 11 * k, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, 3.5 * k, 0, Math.PI * 2);
    ctx.fill();
    drawLabel(ctx, a.label || "", cx + 16 * k, cy - 4 * k, color, k, "start");
  } else if (a.kind === "arrow" && a.from && a.to) {
    const x1 = a.from.x * W;
    const y1 = a.from.y * H;
    const x2 = a.to.x * W;
    const y2 = a.to.y * H;
    ctx.lineWidth = 3 * k;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    // arrowhead
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const len = 10 * k;
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(
      x2 - len * Math.cos(ang - Math.PI / 7),
      y2 - len * Math.sin(ang - Math.PI / 7)
    );
    ctx.lineTo(
      x2 - len * Math.cos(ang + Math.PI / 7),
      y2 - len * Math.sin(ang + Math.PI / 7)
    );
    ctx.closePath();
    ctx.fill();
    drawLabel(ctx, a.label || "", x1, y1 - 2 * k, color, k, "start");
  } else if (a.kind === "lasso" && a.path && a.path.length > 1) {
    ctx.lineWidth = 2.5 * k;
    ctx.lineJoin = "round";
    ctx.beginPath();
    a.path.forEach((p, i) => {
      const px = p.x * W;
      const py = p.y * H;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.globalAlpha = 0.1;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.stroke();
    const c = centroid(a.path);
    drawLabel(ctx, a.label || "", c.x * W, c.y * H - 2 * k, color, k, "middle");
  }
  ctx.restore();
}

// Render the image with the given (cumulative) layers baked in → data URL.
export function renderAnnotatedFrame(
  img: HTMLImageElement,
  layers: LayerLike[],
  maxW = 640
): { dataUrl: string; w: number; h: number } | null {
  const nw = img.naturalWidth;
  const nh = img.naturalHeight;
  if (!nw || !nh) return null;
  const W = maxW;
  const H = Math.round((maxW * nh) / nw);
  const k = W / 700; // scale annotation weights to roughly match the live view

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  // JPEG has no alpha — flatten transparent sources onto white, not black.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, W, H);
  ctx.drawImage(img, 0, 0, W, H);
  for (const layer of layers) {
    const color = AUTHOR_COLOR[layer.author];
    for (const a of layer.annotations) drawAnnotation(ctx, a, W, H, color, k);
  }
  return { dataUrl: canvas.toDataURL("image/jpeg", 0.85), w: W, h: H };
}
