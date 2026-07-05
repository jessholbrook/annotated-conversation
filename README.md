# Annotated Conversation

**A new way to talk with an AI about an image.** Instead of an image being
disposable context that scrolls out of view, the image is **pinned beside the
conversation as the shared object** you're both discussing — and *both sides can
point at it*. You drop pins, lasso regions, and draw arrows to show the model
exactly what you mean; the model sees the image and points back with its own
marks. Every turn that points at something becomes a **layer** you can scrub
through, replay, and export as a collage.

Built with Next.js + Claude's vision model.

![The image pinned beside the conversation, with annotations from both sides](docs/screenshots/03-claude-points-back.png)

---

## Why

Today, including an image in a chat adds context for a single turn, then it's
gone — the model can't refer back to it, and neither can you. Pointing is
reduced to clumsy prose: *"the third thing from the left, near the top…"*

This demo treats the image as a **first-class, persistent object of the
conversation**:

- It stays on screen for the whole conversation, not just one turn.
- **You point at it directly** — pins, lassoed regions, arrows — and your marks
  ride along with your message.
- **The model points back** — it places its own annotations in the same
  coordinate space, so "this one here" becomes literal.
- **Pointing accumulates as layers** over time, so you can scrub the history of
  what was shown, by whom, and when.

## Features

| | |
|---|---|
| 🎯 **Point, don't describe** | Pin a spot, lasso a region, or draw an arrow. Each mark gets a short question/note and sends with your message. |
| 🤖 **The model points back** | Claude sees the image and replies with text **plus** its own pins/lassos/arrows via a structured tool — rendered as its own color-coded layer. |
| 🗂️ **Layers + scrubber** | Every pointing turn is a layer. Scrub the timeline, **solo** one layer, **stack** them, or **play** the conversation back visually. |
| 🎞️ **Story filmstrip & collage** | Each stage is snapshotted; scrub the thumbnails or open a **collage** of the whole exchange and download it as one PNG. |
| 📐 **Resolution-independent** | Annotations are stored in normalized 0–1 coordinates, so they stay aligned at any window size. |
| 🖼️ **Bring your own image** | Use the bundled sample or drop in any picture — large uploads are downscaled client-side before sending. |
| ⚡ **Streaming replies** | Text streams in as the model writes — and its pins, lassos, and arrows appear on the image as it draws them, not just when the reply finishes. |
| 💾 **Survives refresh** | The conversation, layers, and image persist in `localStorage`. |

### You point at the image

Pick a tool, mark the spot, and attach a question. Your annotations are sent to
the model as "the person is pointing here and asking this."

![Drawing labelled pins on the image before sending](docs/screenshots/02-you-annotate.png)

### …and the model points back

Claude answers each question *in place* and adds its own marks — here it
confirms the cooktop is gas, identifies the built-in microwave, and lassos the
bowl of fruit.

### Replay it as a collage

![The collage modal showing each stage of the conversation](docs/screenshots/04-collage.png)

---

## Quick start

```bash
git clone https://github.com/jessholbrook/annotated-conversation.git
cd annotated-conversation
npm install

cp .env.local.example .env.local   # then add your Anthropic API key
npm run dev
```

Open <http://localhost:3000>.

Get an API key at <https://console.anthropic.com/settings/keys>. The app
defaults to `claude-opus-4-8` (strong spatial grounding); override with the
`ANTHROPIC_MODEL` env var.

## How it works

The server is **stateless**. Each request carries the conversation so far, the
image (as a base64 data URL), and any annotations you drew this turn:

```jsonc
// POST /api/chat
{
  "history": [{ "role": "user", "text": "…" }, …],
  "message": "Answer my two questions, and circle the bowl of fruit.",
  "userAnnotations": [
    { "kind": "pin", "label": "Is this gas or electric?", "point": { "x": 0.5, "y": 0.83 } }
  ],
  "imageDataUrl": "data:image/jpeg;base64,…",
  // when you drew marks this turn: a copy with them rendered on, so the
  // model sees the pointing visually as well as in coordinates
  "markedImageDataUrl": "data:image/jpeg;base64,…"
}
```

On the server ([`app/api/chat/route.ts`](app/api/chat/route.ts)):

1. The image goes into the first user turn so it persists as the shared object
   across the whole conversation (with a prompt-cache breakpoint, so each turn
   reuses the previous turn's prefix instead of re-paying for the image).
2. Your annotations are described to the model in normalized coordinates and
   framed as *"the person is pointing here and asking this"* — and, when you
   drew this turn, shown visually via the marked copy. Prior turns replay both
   sides' annotations, so the model also remembers what *it* pointed at.
3. The model is given an **`annotate` tool** it can call to emit its own
   pins/lassos/arrows in the same 0–1 coordinate space. Its annotations are
   validated and clamped server-side before they reach the client. (The request
   body is size-capped and user-drawn labels are length-clamped on the way in.)
4. The reply streams back as newline-delimited JSON — text deltas as they're
   written, then each annotation as the model finishes drawing it (rendered live
   as a preview layer), and finally the authoritative set once the reply ends:

```jsonc
{ "type": "text", "text": "That cooktop is **gas** — you can see…" }
// streamed as the model draws — provisional ids, rendered immediately:
{ "type": "partial_annotations", "annotations": [
  { "kind": "lasso", "label": "Bowl of lemons", "path": [{ "x": 0.2, "y": 0.74 }, …] }
] }
// authoritative set (stable ids, clamped) — supersedes the preview:
{ "type": "annotations", "annotations": [
  { "kind": "lasso", "label": "Bowl of lemons", "path": [{ "x": 0.2, "y": 0.74 }, …] }
] }
{ "type": "done" }
```

### Coordinate system

All annotation geometry — yours and the model's — is stored as normalized
floats in `[0, 1]`, origin top-left. The live overlay (SVG) and the snapshot
renderer (canvas) both multiply by the rendered size, so a mark drawn at one
window size stays correct at any other, and round-trips cleanly to the model.

### Project structure

| Path | Responsibility |
|---|---|
| [`app/page.tsx`](app/page.tsx) | Two-pane layout, all state, send loop, snapshot generation |
| [`components/Chat.tsx`](components/Chat.tsx) | Conversation, message bubbles, layer chips, Clear |
| [`components/Stage.tsx`](components/Stage.tsx) | Image stage: drawing gestures, layers, scrubber |
| [`components/Annotations.tsx`](components/Annotations.tsx) | SVG rendering of pins / lassos / arrows |
| [`components/Filmstrip.tsx`](components/Filmstrip.tsx) / [`Collage.tsx`](components/Collage.tsx) | Per-stage snapshots, scrubbable strip, downloadable collage |
| [`components/Markdown.tsx`](components/Markdown.tsx) | Tiny dependency-free markdown renderer for replies |
| [`app/api/chat/route.ts`](app/api/chat/route.ts) | Claude vision call + `annotate` tool, streamed as NDJSON |
| [`lib/snapshot.ts`](lib/snapshot.ts) | Rasterizes image + annotations to a frame (canvas) |
| [`lib/describe.ts`](lib/describe.ts) | Turns annotations into model-facing text |
| [`lib/validate.ts`](lib/validate.ts) | Sanitizes model annotations + data URLs (unit-tested) |

## Tech stack

- **Next.js 15** (App Router) + **React 19** + **TypeScript**
- **Tailwind CSS v4** for styling
- **[@anthropic-ai/sdk](https://github.com/anthropics/anthropic-sdk-typescript)** —
  vision input + tool use, model `claude-opus-4-8`

## Development

```bash
npm test            # unit + API route tests (vitest)
npm run lint        # eslint
npm run typecheck   # tsc --noEmit
```

CI runs all three plus a production build on every push and PR
([`.github/workflows/ci.yml`](.github/workflows/ci.yml)).

Handy shortcuts while annotating: **Esc** drops the active tool, **⌘/Ctrl+Z**
removes the last mark you drew.

## Notes & limitations

- The model's spatial precision is good but not pixel-perfect — pins and arrows
  tolerate this well; model-drawn lassos are approximate.
- Replacing the image starts a fresh conversation, since the image is the
  subject of the discussion.
- Screenshots in this README are generated by
  [`scripts/shoot.mjs`](scripts/shoot.mjs) (Playwright) driving the real app.
- The bundled sample image is from [Unsplash](https://unsplash.com/) (free to
  use under the Unsplash License).

## License

MIT — see [LICENSE](LICENSE).

---

<sub>🤖 Built with [Claude Code](https://claude.com/claude-code).</sub>

