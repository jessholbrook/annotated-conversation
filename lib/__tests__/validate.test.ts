import { describe, expect, it } from "vitest";
import { parseDataUrl, sanitizeAnnotation } from "../validate";

describe("parseDataUrl", () => {
  it("parses an allowed image data URL", () => {
    expect(parseDataUrl("data:image/jpeg;base64,abc123")).toEqual({
      mediaType: "image/jpeg",
      data: "abc123",
    });
  });

  it("rejects disallowed media types", () => {
    expect(parseDataUrl("data:image/svg+xml;base64,abc")).toBeNull();
    expect(parseDataUrl("data:text/html;base64,abc")).toBeNull();
  });

  it("rejects non-base64 and malformed URLs", () => {
    expect(parseDataUrl("data:image/png,plain")).toBeNull();
    expect(parseDataUrl("https://example.com/a.png")).toBeNull();
    expect(parseDataUrl("")).toBeNull();
  });
});

describe("sanitizeAnnotation", () => {
  it("accepts a valid pin", () => {
    expect(
      sanitizeAnnotation({ kind: "pin", label: "knob", point: { x: 0.5, y: 0.5 } })
    ).toEqual({ kind: "pin", label: "knob", point: { x: 0.5, y: 0.5 } });
  });

  it("clamps coordinates to [0, 1]", () => {
    const pin = sanitizeAnnotation({ kind: "pin", point: { x: -0.2, y: 1.7 } });
    expect(pin?.point).toEqual({ x: 0, y: 1 });
  });

  it("rejects a pin without a point", () => {
    expect(sanitizeAnnotation({ kind: "pin", label: "lost" })).toBeNull();
  });

  it("rejects an arrow missing either end", () => {
    expect(
      sanitizeAnnotation({ kind: "arrow", from: { x: 0.1, y: 0.1 } })
    ).toBeNull();
    expect(
      sanitizeAnnotation({ kind: "arrow", to: { x: 0.9, y: 0.9 } })
    ).toBeNull();
  });

  it("rejects non-numeric and non-finite coordinates", () => {
    expect(sanitizeAnnotation({ kind: "pin", point: { x: "0.5", y: 0.5 } })).toBeNull();
    expect(sanitizeAnnotation({ kind: "pin", point: { x: NaN, y: 0.5 } })).toBeNull();
  });

  it("rejects lassos with fewer than 3 valid points", () => {
    expect(
      sanitizeAnnotation({
        kind: "lasso",
        path: [
          { x: 0.1, y: 0.1 },
          { x: 0.2, y: 0.2 },
        ],
      })
    ).toBeNull();
    // Invalid points don't count toward the minimum.
    expect(
      sanitizeAnnotation({
        kind: "lasso",
        path: [{ x: 0.1, y: 0.1 }, { x: 0.2, y: 0.2 }, "junk"],
      })
    ).toBeNull();
  });

  it("caps lasso paths at 64 points", () => {
    const path = Array.from({ length: 200 }, (_, i) => ({
      x: i / 200,
      y: i / 200,
    }));
    const lasso = sanitizeAnnotation({ kind: "lasso", path });
    expect(lasso?.path).toHaveLength(64);
  });

  it("truncates very long labels", () => {
    const pin = sanitizeAnnotation({
      kind: "pin",
      label: "x".repeat(500),
      point: { x: 0.5, y: 0.5 },
    });
    expect(pin?.label).toHaveLength(120);
  });

  it("rejects unknown kinds and non-objects", () => {
    expect(sanitizeAnnotation({ kind: "blob", point: { x: 0, y: 0 } })).toBeNull();
    expect(sanitizeAnnotation(null)).toBeNull();
    expect(sanitizeAnnotation("pin")).toBeNull();
  });
});
