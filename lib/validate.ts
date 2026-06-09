import type { Annotation, AnnotationKind, Point } from "./types";

// Server-side sanitation of annotations coming back from the model (and of
// data URLs coming from the client). Pure functions, shared with tests.

export const ALLOWED_MEDIA = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
]);

export type AllowedMediaType =
  | "image/jpeg"
  | "image/png"
  | "image/gif"
  | "image/webp";

export function parseDataUrl(
  dataUrl: string
): { mediaType: AllowedMediaType; data: string } | null {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(dataUrl);
  if (!match || !ALLOWED_MEDIA.has(match[1])) return null;
  return { mediaType: match[1] as AllowedMediaType, data: match[2] };
}

const MAX_LABEL_LENGTH = 120;
const MAX_PATH_POINTS = 64;

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

function sanitizePoint(p: unknown): Point | null {
  if (!p || typeof p !== "object") return null;
  const { x, y } = p as { x?: unknown; y?: unknown };
  if (typeof x !== "number" || typeof y !== "number") return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x: clamp01(x), y: clamp01(y) };
}

// Validates one model-emitted annotation: correct kind, the fields that kind
// requires, coordinates clamped to [0,1]. Returns null when unusable.
export function sanitizeAnnotation(raw: unknown): Omit<Annotation, "id"> | null {
  if (!raw || typeof raw !== "object") return null;
  const a = raw as Partial<Annotation>;
  const kind = a.kind as AnnotationKind;
  if (kind !== "pin" && kind !== "lasso" && kind !== "arrow") return null;

  const label =
    typeof a.label === "string"
      ? a.label.slice(0, MAX_LABEL_LENGTH)
      : undefined;

  if (kind === "pin") {
    const point = sanitizePoint(a.point);
    if (!point) return null;
    return { kind, label, point };
  }

  if (kind === "arrow") {
    const from = sanitizePoint(a.from);
    const to = sanitizePoint(a.to);
    if (!from || !to) return null;
    return { kind, label, from, to };
  }

  // lasso
  const path = (Array.isArray(a.path) ? a.path : [])
    .map(sanitizePoint)
    .filter((p): p is Point => p !== null)
    .slice(0, MAX_PATH_POINTS);
  if (path.length < 3) return null;
  return { kind, label, path };
}
