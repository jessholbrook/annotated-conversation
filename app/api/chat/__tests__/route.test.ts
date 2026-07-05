import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatStreamEvent } from "@/lib/types";

// A single shared mock for client.messages.stream, controlled per test.
const { streamMock } = vi.hoisted(() => ({ streamMock: vi.fn() }));

vi.mock("@anthropic-ai/sdk", () => {
  class APIError extends Error {}
  class Anthropic {
    messages = { stream: (...args: unknown[]) => streamMock(...args) };
    static APIError = APIError;
  }
  return { default: Anthropic };
});

// Imported after the mock is registered.
import { POST } from "../route";

// Builds a fake MessageStream: async-iterable over `events`, with a
// finalMessage() resolving to `final` (or throwing, to exercise the error path).
function makeStream(
  events: unknown[],
  final: unknown,
  opts: { throwDuring?: unknown; throwOnFinal?: unknown } = {}
) {
  return {
    async *[Symbol.asyncIterator]() {
      for (const e of events) {
        if (opts.throwDuring) throw opts.throwDuring;
        yield e;
      }
    },
    async finalMessage() {
      if (opts.throwOnFinal) throw opts.throwOnFinal;
      return final;
    },
  };
}

async function readNdjson(res: Response): Promise<ChatStreamEvent[]> {
  const text = await res.text();
  return text
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as ChatStreamEvent);
}

function post(body: unknown, init?: RequestInit): Request {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
    ...init,
  });
}

const IMAGE = "data:image/png;base64,abc123";
const PIN = { kind: "pin", label: "knob", point: { x: 0.5, y: 0.5 } };

// A content_block_start for the annotate tool, then two input_json_delta chunks
// that together spell one complete pin.
const annotateEvents = [
  {
    type: "content_block_start",
    index: 0,
    content_block: { type: "tool_use", name: "annotate" },
  },
  {
    type: "content_block_delta",
    index: 0,
    delta: { type: "input_json_delta", partial_json: '{"annotations":[{"kind":"pin","label":"knob",' },
  },
  {
    type: "content_block_delta",
    index: 0,
    delta: { type: "input_json_delta", partial_json: '"point":{"x":0.5,"y":0.5}}]}' },
  },
];

const finalWithPin = {
  id: "msg_1",
  content: [{ type: "tool_use", name: "annotate", input: { annotations: [PIN] } }],
  usage: {},
};

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = "test-key";
  streamMock.mockReset();
});

describe("POST /api/chat", () => {
  it("streams text, live partial annotations, then the authoritative set", async () => {
    const events = [
      ...annotateEvents,
      { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Hello" } },
    ];
    streamMock.mockReturnValue(makeStream(events, finalWithPin));

    const res = await POST(post({ message: "hi", imageDataUrl: IMAGE }));
    const evs = await readNdjson(res);

    expect(evs).toContainEqual({ type: "text", text: "Hello" });

    const partial = evs.find((e) => e.type === "partial_annotations");
    expect(partial).toBeDefined();
    expect(partial!.type === "partial_annotations" && partial!.annotations).toHaveLength(1);
    expect(partial!.type === "partial_annotations" && partial!.annotations[0].kind).toBe("pin");

    const finalEv = evs.find((e) => e.type === "annotations");
    expect(finalEv?.type === "annotations" && finalEv.annotations[0].id).toBe("a-msg_1-0");

    expect(evs.at(-1)).toEqual({ type: "done" });
  });

  it("synthesizes a text line when the reply is annotations-only", async () => {
    streamMock.mockReturnValue(makeStream(annotateEvents, finalWithPin));

    const res = await POST(post({ message: "", imageDataUrl: IMAGE }));
    const evs = await readNdjson(res);

    expect(evs).toContainEqual({ type: "text", text: "I've marked that on the image." });
    const finalEv = evs.find((e) => e.type === "annotations");
    expect(finalEv?.type === "annotations" && finalEv.annotations).toHaveLength(1);
  });

  it("assigns unique ids across multiple annotate tool calls", async () => {
    const final = {
      id: "msg_2",
      content: [
        { type: "tool_use", name: "annotate", input: { annotations: [PIN] } },
        { type: "tool_use", name: "annotate", input: { annotations: [PIN] } },
      ],
      usage: {},
    };
    streamMock.mockReturnValue(makeStream([], final));

    const res = await POST(post({ message: "hi", imageDataUrl: IMAGE }));
    const evs = await readNdjson(res);
    const finalEv = evs.find((e) => e.type === "annotations");
    const ids =
      finalEv?.type === "annotations" ? finalEv.annotations.map((a) => a.id) : [];
    expect(ids).toEqual(["a-msg_2-0", "a-msg_2-1"]);
  });

  it("emits an error event when the stream fails", async () => {
    const events = [
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "partial" } },
    ];
    streamMock.mockReturnValue(
      makeStream(events, null, { throwOnFinal: new Error("kaboom") })
    );

    const res = await POST(post({ message: "hi", imageDataUrl: IMAGE }));
    const evs = await readNdjson(res);
    expect(evs).toContainEqual({ type: "error", error: "kaboom" });
  });

  it("returns 500 when the API key is missing", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const res = await POST(post({ message: "hi", imageDataUrl: IMAGE }));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toContain("ANTHROPIC_API_KEY");
    expect(streamMock).not.toHaveBeenCalled();
  });

  it("rejects a non-image data URL with 400", async () => {
    const res = await POST(post({ message: "hi", imageDataUrl: "not-a-data-url" }));
    expect(res.status).toBe(400);
    expect(streamMock).not.toHaveBeenCalled();
  });

  it("rejects a malformed JSON body with 400", async () => {
    const res = await POST(post("{ not json"));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("Invalid JSON");
  });

  it("rejects an oversized body with 413", async () => {
    const res = await POST(
      post({ message: "hi", imageDataUrl: IMAGE }, { headers: { "content-length": "99000000" } })
    );
    expect(res.status).toBe(413);
    expect(streamMock).not.toHaveBeenCalled();
  });
});
