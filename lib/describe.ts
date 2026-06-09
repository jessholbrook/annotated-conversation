import type { Annotation } from "./types";

const fmt = (p?: { x: number; y: number }) =>
  p ? `(${p.x.toFixed(2)}, ${p.y.toFixed(2)})` : "";

function lines(annotations: Annotation[], note: (a: Annotation) => string) {
  return annotations
    .map((a) => {
      if (a.kind === "pin") return `- a pin at ${fmt(a.point)}${note(a)}`;
      if (a.kind === "arrow")
        return `- an arrow from ${fmt(a.from)} to ${fmt(a.to)}${note(a)}`;
      const pts = (a.path || []).map(fmt).join(" ");
      return `- a lassoed region outlining ${pts}${note(a)}`;
    })
    .join("\n");
}

// Human-readable, model-facing description of annotations a person drew,
// expressed in normalized coordinates. Used both when sending a new message
// and when replaying prior user turns into history.
export function describeUserAnnotations(annotations: Annotation[]): string {
  if (!annotations || !annotations.length) return "";
  const note = (a: Annotation) =>
    a.label ? ` — they ask/note: "${a.label}"` : "";
  return `\n\n[The person marked the image to point at what they mean (normalized coords). Treat each as them pointing at that spot and address their question/note directly:\n${lines(
    annotations,
    note
  )}]`;
}

// Replays the model's own prior annotations into its history turns, so it
// keeps grounding for follow-ups like "the one you circled".
export function describeAssistantAnnotations(annotations: Annotation[]): string {
  if (!annotations || !annotations.length) return "";
  const note = (a: Annotation) => (a.label ? ` — labeled "${a.label}"` : "");
  return `\n\n[With this reply you placed these annotations on the image (normalized coords). They are still visible to the person:\n${lines(
    annotations,
    note
  )}]`;
}
