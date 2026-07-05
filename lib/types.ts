// Shared types for the annotated-conversation demo.
// All spatial coordinates are NORMALIZED to the image: x,y in [0,1],
// origin (0,0) = top-left, (1,1) = bottom-right. This keeps annotations
// correct at any rendered size.

export type Author = "user" | "assistant";

export type AnnotationKind = "pin" | "lasso" | "arrow";

export interface Point {
  x: number;
  y: number;
}

export interface Annotation {
  id: string;
  kind: AnnotationKind;
  label?: string;
  // pin
  point?: Point;
  // lasso (open or closed freehand path)
  path?: Point[];
  // arrow
  from?: Point;
  to?: Point;
}

export interface Layer {
  id: string;
  author: Author;
  // The conversation turn index this layer belongs to.
  turn: number;
  // Short caption shown in the scrubber, e.g. "You" / "Claude".
  caption: string;
  annotations: Annotation[];
}

export interface Message {
  id: string;
  role: Author;
  text: string;
  // The layer created alongside this message, if any.
  layerId?: string;
}

// ---- API contract ----

export interface ChatRequest {
  // Conversation so far (most recent last). Does not include the new message.
  history: { role: Author; text: string }[];
  // The new user message text.
  message: string;
  // Annotations the user drew to accompany this message (normalized coords).
  userAnnotations: Annotation[];
  // The image, as a data URL (data:image/...;base64,...). Sent each request
  // so the server stays stateless.
  imageDataUrl: string;
  // Optional copy of the image with the user's new marks rendered onto it,
  // so the model sees the pointing visually as well as in coordinates.
  markedImageDataUrl?: string;
}

// The response is streamed as newline-delimited JSON, one event per line.
export type ChatStreamEvent =
  | { type: "text"; text: string }
  // Annotations the model has finished drawing so far, streamed live. Provisional
  // ids; superseded by the authoritative "annotations" event when the reply ends.
  | { type: "partial_annotations"; annotations: Annotation[] }
  | { type: "annotations"; annotations: Annotation[] }
  | { type: "error"; error: string }
  | { type: "done" };
