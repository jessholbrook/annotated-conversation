"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Chat from "@/components/Chat";
import Stage, { type Tool } from "@/components/Stage";
import Filmstrip from "@/components/Filmstrip";
import Collage from "@/components/Collage";
import {
  describeAssistantAnnotations,
  describeUserAnnotations,
} from "@/lib/describe";
import { renderAnnotatedFrame, type Frame } from "@/lib/snapshot";
import type {
  Annotation,
  Author,
  ChatStreamEvent,
  Layer,
  Message,
} from "@/lib/types";
import { AUTHOR_NAME } from "@/lib/colors";

interface ImageState {
  dataUrl: string;
  nw: number;
  nh: number;
}

const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `id-${Math.floor(Math.random() * 1e9)}`;

// Above ~1568px on the long edge the vision API downsamples anyway, so larger
// uploads only add latency and tokens (and can exceed the 5MB request limit).
const MAX_EDGE = 1568;
// Roughly 1.9MB of binary — small enough to leave the original bytes alone.
const MAX_DATA_URL_CHARS = 2_500_000;

// Load a blob/file into a data URL + dimensions, downscaling / re-encoding
// anything too large for the API to make good use of.
function loadImage(blob: Blob): Promise<ImageState> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image."));
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const img = new Image();
      img.onload = () => {
        const nw = img.naturalWidth;
        const nh = img.naturalHeight;
        const scale = Math.min(1, MAX_EDGE / Math.max(nw, nh));
        if (scale === 1 && dataUrl.length <= MAX_DATA_URL_CHARS) {
          resolve({ dataUrl, nw, nh });
          return;
        }
        const w = Math.round(nw * scale);
        const h = Math.round(nh * scale);
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve({ dataUrl, nw, nh });
          return;
        }
        // JPEG has no alpha — flatten transparent sources onto white, not black.
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve({ dataUrl: canvas.toDataURL("image/jpeg", 0.85), nw: w, nh: h });
      };
      img.onerror = () => reject(new Error("Could not decode image."));
      img.src = dataUrl;
    };
    reader.readAsDataURL(blob);
  });
}

// Conversation state survives a refresh (best-effort; quota errors ignored).
const STORAGE_KEY = "annotated-conversation-v1";

interface SavedState {
  image: ImageState;
  messages: Message[];
  layers: Layer[];
}

export default function Page() {
  const [image, setImage] = useState<ImageState | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [layers, setLayers] = useState<Layer[]>([]);
  const [draft, setDraft] = useState<Annotation[]>([]);
  const [tool, setTool] = useState<Tool>("none");
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ layerId: string; nonce: number }>({
    layerId: "",
    nonce: 0,
  });

  // Decoded source image + per-stage rasterized snapshots.
  const imgElRef = useRef<HTMLImageElement | null>(null);
  const [imgReady, setImgReady] = useState(false);
  const [frames, setFrames] = useState<Frame[]>([]);
  const [collageOpen, setCollageOpen] = useState(false);
  // Rasterized frames keyed by `${layer.id}:${annotationCount}`. A frame bakes
  // in layers[0..i]; only the last (streaming) layer ever mutates, so every
  // earlier frame is stable and reused instead of re-rendered each turn.
  const frameCacheRef = useRef<Map<string, { dataUrl: string; w: number; h: number }>>(
    new Map()
  );

  // Restore a saved conversation, falling back to the bundled sample.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as SavedState;
        if (saved?.image?.dataUrl && saved.image.nw && saved.image.nh) {
          setImage(saved.image);
          setMessages(Array.isArray(saved.messages) ? saved.messages : []);
          setLayers(Array.isArray(saved.layers) ? saved.layers : []);
          return;
        }
      }
    } catch {
      // Corrupt saved state — start fresh below.
    }
    fetch("/sample.jpg")
      .then((r) => r.blob())
      .then(loadImage)
      .then(setImage)
      .catch(() => setError("Could not load the sample image."));
  }, []);

  // Persist the conversation (debounced — streaming updates arrive fast).
  useEffect(() => {
    if (!image) return;
    const t = setTimeout(() => {
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({ image, messages, layers } satisfies SavedState)
        );
      } catch {
        // Quota exceeded etc. — persistence is best-effort.
      }
    }, 400);
    return () => clearTimeout(t);
  }, [image, messages, layers]);

  // Keep a decoded <img> around for rasterizing snapshots.
  useEffect(() => {
    frameCacheRef.current.clear(); // a new image invalidates every cached frame
    if (!image) {
      imgElRef.current = null;
      setImgReady(false);
      return;
    }
    setImgReady(false);
    const im = new Image();
    im.onload = () => {
      imgElRef.current = im;
      setImgReady(true);
    };
    im.src = image.dataUrl;
  }, [image]);

  // Rebuild the per-stage snapshot frames whenever layers change. Each frame
  // bakes in the cumulative annotations up to that stage.
  useEffect(() => {
    if (!imgReady || !imgElRef.current || layers.length === 0) {
      setFrames([]);
      return;
    }
    const img = imgElRef.current;
    const cache = frameCacheRef.current;
    const out: Frame[] = [];
    layers.forEach((layer, i) => {
      // Cache by id + annotation count: stable layers hit the cache, only the
      // actively-growing last layer re-rasterizes (captions still update cheaply).
      const key = `${layer.id}:${layer.annotations.length}`;
      let r = cache.get(key);
      if (!r) {
        const rendered = renderAnnotatedFrame(img, layers.slice(0, i + 1));
        if (!rendered) return;
        r = { dataUrl: rendered.dataUrl, w: rendered.w, h: rendered.h };
        cache.set(key, r);
      }
      const msg = messages.find((m) => m.layerId === layer.id);
      out.push({
        id: layer.id,
        turn: i,
        author: layer.author,
        caption: msg?.text || "",
        dataUrl: r.dataUrl,
        w: r.w,
        h: r.h,
      });
    });
    setFrames(out);
  }, [layers, messages, imgReady]);

  // Invalidates any in-flight response: bump the epoch so late stream events
  // are dropped, and abort the request itself.
  const epochRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const cancelInFlight = useCallback(() => {
    epochRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setResponding(false);
  }, []);

  const handleUpload = useCallback(
    async (file: File) => {
      try {
        const img = await loadImage(file);
        // New subject → fresh conversation; drop any reply still streaming
        // in about the old image.
        cancelInFlight();
        setImage(img);
        setMessages([]);
        setLayers([]);
        setDraft([]);
        setTool("none");
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not load that image.");
      }
    },
    [cancelInFlight]
  );

  const focusLayer = useCallback((layerId: string) => {
    setFocus((f) => ({ layerId, nonce: f.nonce + 1 }));
  }, []);

  const handleClear = useCallback(() => {
    // Reset the conversation and all layers; keep the current image.
    cancelInFlight();
    frameCacheRef.current.clear();
    setMessages([]);
    setLayers([]);
    setDraft([]);
    setTool("none");
    setError(null);
  }, [cancelInFlight]);

  const addLayer = (author: Author, turn: number, annotations: Annotation[]) => {
    const layer: Layer = {
      id: uid(),
      author,
      turn,
      caption: AUTHOR_NAME[author],
      annotations,
    };
    setLayers((prev) => [...prev, layer]);
    return layer.id;
  };

  const send = useCallback(
    async (text: string) => {
      if (!image || responding) return;
      setError(null);

      const userAnnotations = draft;
      const turn = messages.length;

      // user message (+ layer if they pointed at anything)
      const userMsg: Message = { id: uid(), role: "user", text };
      let userLayerId: string | undefined;
      if (userAnnotations.length) {
        userLayerId = addLayer("user", turn, userAnnotations);
        userMsg.layerId = userLayerId;
      }
      setMessages((prev) => [...prev, userMsg]);
      setDraft([]);
      setTool("none");
      setResponding(true);

      // Build history with prior annotation descriptions baked into both
      // sides' turns, so the model retains what was pointed at — by the
      // person and by itself — earlier in the conversation.
      const history = messages.map((m) => {
        const lyr = m.layerId ? layers.find((l) => l.id === m.layerId) : undefined;
        const suffix = !lyr
          ? ""
          : m.role === "user"
            ? describeUserAnnotations(lyr.annotations)
            : describeAssistantAnnotations(lyr.annotations);
        return { role: m.role, text: m.text + suffix };
      });

      // Bake the user's new marks onto a copy of the image so the model sees
      // the pointing visually, not just as coordinate text.
      let markedImageDataUrl: string | undefined;
      if (userAnnotations.length && imgElRef.current) {
        const marked = renderAnnotatedFrame(
          imgElRef.current,
          [{ author: "user", annotations: userAnnotations }],
          Math.min(1280, image.nw)
        );
        markedImageDataUrl = marked?.dataUrl;
      }

      const epoch = epochRef.current;
      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            history,
            message: text,
            userAnnotations,
            imageDataUrl: image.dataUrl,
            markedImageDataUrl,
          }),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          const data = await res.json().catch(() => null);
          throw new Error(data?.error || `Request failed (${res.status}).`);
        }

        // Read the NDJSON stream, growing the assistant bubble as text lands.
        const assistantId = uid();
        let started = false;
        let fullText = "";
        const applyText = () => {
          if (epochRef.current !== epoch) return;
          if (!started) {
            started = true;
            setMessages((prev) => [
              ...prev,
              { id: assistantId, role: "assistant", text: fullText },
            ]);
          } else {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, text: fullText } : m))
            );
          }
        };
        // The model's layer, created on the first annotation (live preview) and
        // updated in place — including the final authoritative swap.
        let modelLayerId: string | undefined;
        const upsertModelLayer = (annotations: Annotation[]) => {
          if (!started) applyText(); // keep the bubble present even with no text
          if (!modelLayerId) {
            modelLayerId = addLayer("assistant", turn + 1, annotations);
            const id = modelLayerId;
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, layerId: id } : m))
            );
          } else {
            const id = modelLayerId;
            setLayers((prev) =>
              prev.map((l) => (l.id === id ? { ...l, annotations } : l))
            );
          }
        };
        const handleEvent = (ev: ChatStreamEvent) => {
          if (epochRef.current !== epoch) return;
          if (ev.type === "text") {
            fullText += ev.text;
            applyText();
          } else if (ev.type === "partial_annotations") {
            // Pins/lassos appear as Claude draws them.
            if (ev.annotations.length) upsertModelLayer(ev.annotations);
          } else if (ev.type === "annotations") {
            // Authoritative set (server ids, clamped) replaces the live preview.
            if (ev.annotations.length || modelLayerId)
              upsertModelLayer(ev.annotations);
          } else if (ev.type === "error") {
            throw new Error(ev.error);
          }
        };

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let nl;
          while ((nl = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (line) handleEvent(JSON.parse(line) as ChatStreamEvent);
          }
        }
        if (!started) applyText(); // no text, no annotations — keep the turn visible
      } catch (e) {
        if (epochRef.current !== epoch) return; // cancelled by Clear / Replace image
        setError(e instanceof Error ? e.message : "Something went wrong.");
      } finally {
        if (epochRef.current === epoch) setResponding(false);
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    [image, responding, draft, messages, layers]
  );

  return (
    <main className="h-screen w-screen overflow-hidden flex flex-col-reverse md:flex-row">
      {/* conversation (below the stage on small screens) */}
      <section className="h-[45%] w-full border-t border-[var(--border)] md:h-full md:w-[420px] md:shrink-0 md:border-t-0 md:border-r">
        <Chat
          messages={messages}
          layers={layers}
          onSend={send}
          onClear={handleClear}
          draftCount={draft.length}
          responding={responding}
          error={error}
          onFocusLayer={focusLayer}
        />
      </section>

      {/* image stage + snapshot filmstrip */}
      <section className="flex-1 min-w-0 min-h-0 md:h-full flex flex-col">
        {image ? (
          <>
            <div className="flex-1 min-h-0">
              <Stage
                imageSrc={image.dataUrl}
                nw={image.nw}
                nh={image.nh}
                layers={layers}
                draft={draft}
                onDraftChange={setDraft}
                tool={tool}
                onToolChange={setTool}
                onUpload={handleUpload}
                responding={responding}
                focusLayerId={focus.layerId}
                focusNonce={focus.nonce}
              />
            </div>
            <Filmstrip
              frames={frames}
              onSelect={focusLayer}
              onOpenCollage={() => setCollageOpen(true)}
            />
          </>
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-[var(--text-dim)]">
            Loading image…
          </div>
        )}
      </section>

      {collageOpen && (
        <Collage frames={frames} onClose={() => setCollageOpen(false)} />
      )}
    </main>
  );
}
