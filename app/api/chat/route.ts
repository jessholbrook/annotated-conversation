import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import type { Annotation, ChatRequest } from "@/lib/types";
import { describeUserAnnotations } from "@/lib/describe";

export const runtime = "nodejs";
export const maxDuration = 60;

const MODEL = process.env.ANTHROPIC_MODEL || "claude-opus-4-8";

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

function parseDataUrl(dataUrl: string): { mediaType: string; data: string } | null {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(dataUrl);
  if (!match) return null;
  return { mediaType: match[1], data: match[2] };
}

const ALLOWED_MEDIA = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
]);

function imageBlock(image: {
  mediaType: string;
  data: string;
}): Anthropic.ImageBlockParam {
  return {
    type: "image",
    source: {
      type: "base64",
      media_type: image.mediaType as
        | "image/jpeg"
        | "image/png"
        | "image/gif"
        | "image/webp",
      data: image.data,
    },
  };
}

export async function POST(req: Request) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "ANTHROPIC_API_KEY is not set. Copy .env.local.example to .env.local and add your key." },
      { status: 500 }
    );
  }

  let body: ChatRequest;
  try {
    body = (await req.json()) as ChatRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const image = parseDataUrl(body.imageDataUrl || "");
  if (!image || !ALLOWED_MEDIA.has(image.mediaType)) {
    return NextResponse.json(
      { error: "Image must be a base64 data URL (jpeg, png, gif, or webp)." },
      { status: 400 }
    );
  }
  // Optional copy with the user's marks baked in; ignored if malformed.
  const markedRaw = body.markedImageDataUrl
    ? parseDataUrl(body.markedImageDataUrl)
    : null;
  const marked =
    markedRaw && ALLOWED_MEDIA.has(markedRaw.mediaType) ? markedRaw : null;

  const client = new Anthropic({ apiKey });

  // Build the message list. The image lives in the first user turn so it
  // persists as the shared object across the whole conversation.
  const history = Array.isArray(body.history) ? body.history : [];
  const messages: Anthropic.MessageParam[] = [];

  history.forEach((m, i) => {
    if (i === 0 && m.role === "user") {
      messages.push({
        role: "user",
        content: [imageBlock(image), { type: "text", text: m.text }],
      });
    } else {
      messages.push({ role: m.role, content: m.text });
    }
  });

  // The new user message (with any annotations they drew).
  const newText = (body.message || "") + describeUserAnnotations(body.userAnnotations || []);
  const newContent: Anthropic.ContentBlockParam[] = [];
  if (messages.length === 0) newContent.push(imageBlock(image));
  if (marked) {
    newContent.push({
      type: "text",
      text: "For reference, here is the shared image with the person's new marks rendered onto it:",
    });
    newContent.push(imageBlock(marked));
  }
  newContent.push({ type: "text", text: newText });
  messages.push({ role: "user", content: newContent });

  try {
    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 8000,
      thinking: { type: "adaptive" },
      system: SYSTEM_PROMPT,
      tools: [annotateTool],
      messages,
    });

    let text = "";
    const annotations: Annotation[] = [];

    for (const block of response.content) {
      if (block.type === "text") {
        text += block.text;
      } else if (block.type === "tool_use" && block.name === "annotate") {
        const input = block.input as { annotations?: unknown };
        const raw = Array.isArray(input?.annotations) ? input.annotations : [];
        raw.forEach((a, idx) => {
          const ann = a as Partial<Annotation>;
          if (!ann || (ann.kind !== "pin" && ann.kind !== "lasso" && ann.kind !== "arrow"))
            return;
          annotations.push({
            id: `a-${response.id}-${idx}`,
            kind: ann.kind,
            label: typeof ann.label === "string" ? ann.label : undefined,
            point: ann.point,
            path: ann.path,
            from: ann.from,
            to: ann.to,
          });
        });
      }
    }

    if (!text.trim() && annotations.length) {
      text = "I've marked that on the image.";
    }

    return NextResponse.json({ text: text.trim(), annotations });
  } catch (err) {
    // Surface the model's own message (e.g. billing / rate-limit) verbatim,
    // falling back to a generic string.
    let message = "Unknown error calling the model.";
    if (err instanceof Anthropic.APIError) {
      const apiErr = (err.error as { error?: { message?: string } })?.error;
      message = apiErr?.message || err.message;
    } else if (err instanceof Error) {
      message = err.message;
    }
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
