import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import type { Annotation, ChatRequest, ChatStreamEvent } from "@/lib/types";
import { describeUserAnnotations } from "@/lib/describe";
import { parseDataUrl, sanitizeAnnotation } from "@/lib/validate";

export const runtime = "nodejs";
export const maxDuration = 60;

const MODEL = process.env.ANTHROPIC_MODEL || "claude-opus-4-8";

// Hard cap on the request body. The client downscales each image to ~2.5MB of
// base64; this leaves generous room for two images plus history text while
// refusing anything pathological from a caller that bypasses the client.
const MAX_BODY_BYTES = 12_000_000;
// User-drawn labels are echoed into the prompt verbatim — bound them here since
// sanitizeAnnotation only runs on the model's own output.
const MAX_USER_LABEL = 120;

const SYSTEM_PROMPT = `You are looking at an image that is the shared object of a conversation between you and a person. The image stays pinned beside the chat — it is not disposable context, it is the thing you are both discussing.

You and the person can point at specific regions of the image by placing annotations on it. The person draws annotations (pins, lassoed regions, arrows) to show you exactly what they mean. You do the same back, using the "annotate" tool.

COORDINATE SYSTEM (critical):
- All coordinates are normalized floats from 0 to 1.
- x runs left→right: 0 is the left edge, 1 is the right edge.
- y runs top→bottom: 0 is the top edge, 1 is the bottom edge.
- Look carefully at the actual pixels and place annotations precisely on the regions you mean.

HOW TO ANNOTATE:
- Use "pin" to mark a single spot ("this knob here").
- Use "arrow" (from → to) to direct attention or show a direction/relationship.
- Use "lasso" (a path of points) to outline a region or object.
- Give every annotation a short, specific label (1–5 words).
- Only annotate when pointing at the image genuinely helps. A normal answer with no annotations is fine. Don't over-annotate — a few precise marks beat many vague ones.

When the person has drawn annotations, they are described to you with their coordinates and labels — treat them as the person physically pointing at those spots, and refer to them naturally ("the cabinet you circled", "where you dropped the pin"). When they draw, you may also receive a copy of the image with their marks rendered on it — use it to see exactly where they are pointing, but always place your own annotations relative to the original, unmarked image.

Keep your spoken replies conversational and concise. Put the spatial pointing in the annotations, not in long verbal descriptions of coordinates.`;

const annotateTool: Anthropic.Tool = {
  name: "annotate",
  description:
    "Place one or more annotations on the shared image to point the person at specific regions. Use normalized coordinates (0–1, top-left origin). Call this in the same turn as your spoken reply whenever pointing at the image would help.",
  input_schema: {
    type: "object",
    properties: {
      annotations: {
        type: "array",
        description: "The annotations to place on the image.",
        items: {
          type: "object",
          properties: {
            kind: {
              type: "string",
              enum: ["pin", "lasso", "arrow"],
              description:
                "pin = a single marked point; lasso = an outlined region; arrow = a directional pointer.",
            },
            label: {
              type: "string",
              description: "Short label for this annotation (1–5 words).",
            },
            point: {
              type: "object",
              description: "For kind=pin: the marked point.",
              properties: { x: { type: "number" }, y: { type: "number" } },
            },
            from: {
              type: "object",
              description: "For kind=arrow: the tail of the arrow.",
              properties: { x: { type: "number" }, y: { type: "number" } },
            },
            to: {
              type: "object",
              description: "For kind=arrow: the head of the arrow.",
              properties: { x: { type: "number" }, y: { type: "number" } },
            },
            path: {
              type: "array",
              description:
                "For kind=lasso: ordered points outlining the region (5–20 points).",
              items: {
                type: "object",
                properties: { x: { type: "number" }, y: { type: "number" } },
              },
            },
          },
          required: ["kind", "label"],
        },
      },
    },
    required: ["annotations"],
  },
};

function imageBlock(
  image: NonNullable<ReturnType<typeof parseDataUrl>>,
  cache = false
): Anthropic.ImageBlockParam {
  return {
    type: "image",
    source: {
      type: "base64",
      media_type: image.mediaType,
      data: image.data,
    },
    ...(cache ? { cache_control: { type: "ephemeral" as const } } : {}),
  };
}

function errorMessage(err: unknown): string {
  // Surface the model's own message (e.g. billing / rate-limit) verbatim,
  // falling back to a generic string.
  if (err instanceof Anthropic.APIError) {
    const apiErr = (err.error as { error?: { message?: string } })?.error;
    return apiErr?.message || err.message;
  }
  if (err instanceof Error) return err.message;
  return "Unknown error calling the model.";
}

// Extracts the complete top-level object literals inside the first JSON array of
// a partially-streamed `annotate` tool input (i.e. the `annotations` array).
// Objects still being written (no closing brace yet) are excluded, so we only
// ever surface annotations the model has finished describing. Nested arrays like
// a lasso's `path` are handled because we track brace depth, not brackets.
function completeAnnotationObjects(buf: string): string[] {
  const start = buf.indexOf("[");
  if (start < 0) return [];
  const out: string[] = [];
  let depth = 0;
  let objStart = -1;
  let inStr = false;
  let esc = false;
  for (let i = start + 1; i < buf.length; i++) {
    const c = buf[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") {
      if (depth === 0) objStart = i;
      depth++;
    } else if (c === "}") {
      depth--;
      if (depth === 0 && objStart >= 0) {
        out.push(buf.slice(objStart, i + 1));
        objStart = -1;
      }
    } else if (c === "]" && depth === 0) {
      break; // end of the annotations array
    }
  }
  return out;
}

export async function POST(req: Request) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "ANTHROPIC_API_KEY is not set. Copy .env.local.example to .env.local and add your key." },
      { status: 500 }
    );
  }

  const declaredLength = Number(req.headers.get("content-length") || 0);
  if (declaredLength > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "Request too large." }, { status: 413 });
  }

  let body: ChatRequest;
  try {
    // Read as text first so an absent/spoofed content-length can't slip a huge
    // body past the check above.
    const raw = await req.text();
    if (raw.length > MAX_BODY_BYTES) {
      return NextResponse.json({ error: "Request too large." }, { status: 413 });
    }
    body = JSON.parse(raw) as ChatRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const image = parseDataUrl(body.imageDataUrl || "");
  if (!image) {
    return NextResponse.json(
      { error: "Image must be a base64 data URL (jpeg, png, gif, or webp)." },
      { status: 400 }
    );
  }
  // Optional copy with the user's marks baked in; ignored if malformed.
  const marked = body.markedImageDataUrl
    ? parseDataUrl(body.markedImageDataUrl)
    : null;

  const client = new Anthropic({ apiKey });

  // Build the message list. The image lives in the first user turn so it
  // persists as the shared object across the whole conversation. Cache
  // breakpoints sit on the (large, stable) image block and on the last
  // history message, so each turn reuses the previous turn's prefix.
  const history = Array.isArray(body.history) ? body.history : [];
  const messages: Anthropic.MessageParam[] = history.map((m, i) => {
    const isLast = i === history.length - 1;
    const blocks: Anthropic.ContentBlockParam[] = [];
    if (i === 0 && m.role === "user") blocks.push(imageBlock(image, true));
    blocks.push({
      type: "text",
      text: m.text,
      ...(isLast ? { cache_control: { type: "ephemeral" as const } } : {}),
    });
    return { role: m.role, content: blocks };
  });

  // The new user message (with any annotations they drew). Clamp label lengths
  // before they reach the prompt.
  const userAnnotations = Array.isArray(body.userAnnotations)
    ? body.userAnnotations.map((a) =>
        typeof a?.label === "string"
          ? { ...a, label: a.label.slice(0, MAX_USER_LABEL) }
          : a
      )
    : [];
  const newText = (body.message || "") + describeUserAnnotations(userAnnotations);
  const newContent: Anthropic.ContentBlockParam[] = [];
  if (messages.length === 0) newContent.push(imageBlock(image, true));
  if (marked) {
    newContent.push({
      type: "text",
      text: "For reference, here is the shared image with the person's new marks rendered onto it:",
    });
    newContent.push(imageBlock(marked));
  }
  newContent.push({ type: "text", text: newText });
  messages.push({ role: "user", content: newContent });

  const stream = client.messages.stream({
    model: MODEL,
    max_tokens: 8000,
    thinking: { type: "adaptive" },
    system: SYSTEM_PROMPT,
    tools: [annotateTool],
    messages,
  });

  // Relay the reply as newline-delimited JSON: text deltas as they arrive,
  // then the sanitized annotations from the tool call, then "done".
  const encoder = new TextEncoder();
  const ndjson = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (ev: ChatStreamEvent) =>
        controller.enqueue(encoder.encode(JSON.stringify(ev) + "\n"));
      try {
        let sawText = false;
        // Per-block accumulation of the streamed `annotate` tool input, so we
        // can forward each pin/lasso/arrow the moment the model finishes it.
        const annotateBlocks = new Set<number>();
        const buffers = new Map<number, string>();
        const emitted = new Map<number, number>();
        const partials: Annotation[] = [];

        for await (const event of stream) {
          if (
            event.type === "content_block_start" &&
            event.content_block.type === "tool_use" &&
            event.content_block.name === "annotate"
          ) {
            annotateBlocks.add(event.index);
            buffers.set(event.index, "");
            emitted.set(event.index, 0);
          } else if (
            event.type === "content_block_delta" &&
            event.delta.type === "text_delta" &&
            event.delta.text
          ) {
            sawText = true;
            send({ type: "text", text: event.delta.text });
          } else if (
            event.type === "content_block_delta" &&
            event.delta.type === "input_json_delta" &&
            annotateBlocks.has(event.index)
          ) {
            const buf =
              (buffers.get(event.index) || "") + (event.delta.partial_json || "");
            buffers.set(event.index, buf);
            const objs = completeAnnotationObjects(buf);
            const already = emitted.get(event.index) || 0;
            if (objs.length > already) {
              for (let i = already; i < objs.length; i++) {
                try {
                  const clean = sanitizeAnnotation(JSON.parse(objs[i]));
                  if (clean)
                    partials.push({ id: `p-${event.index}-${i}`, ...clean });
                } catch {
                  // Not parseable on its own yet — the final pass is authoritative.
                }
              }
              emitted.set(event.index, objs.length);
              if (partials.length)
                send({ type: "partial_annotations", annotations: [...partials] });
            }
          }
        }
        const final = await stream.finalMessage();

        const annotations: Annotation[] = [];
        // Single counter across all tool_use blocks — the model may call
        // annotate more than once, and IDs must stay unique within the reply.
        let annIdx = 0;
        for (const block of final.content) {
          if (block.type === "tool_use" && block.name === "annotate") {
            const input = block.input as { annotations?: unknown };
            const raw = Array.isArray(input?.annotations)
              ? input.annotations
              : [];
            for (const a of raw) {
              const clean = sanitizeAnnotation(a);
              if (clean)
                annotations.push({ id: `a-${final.id}-${annIdx++}`, ...clean });
            }
          }
        }

        if (!sawText && annotations.length) {
          send({ type: "text", text: "I've marked that on the image." });
        }
        send({ type: "annotations", annotations });
        send({ type: "done" });
      } catch (err) {
        send({ type: "error", error: errorMessage(err) });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(ndjson, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache",
    },
  });
}
