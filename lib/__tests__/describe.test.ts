import { describe, expect, it } from "vitest";
import {
  describeAssistantAnnotations,
  describeUserAnnotations,
} from "../describe";
import type { Annotation } from "../types";

const pin: Annotation = {
  id: "1",
  kind: "pin",
  label: "Is this gas?",
  point: { x: 0.5, y: 0.83 },
};
const arrow: Annotation = {
  id: "2",
  kind: "arrow",
  from: { x: 0.1, y: 0.2 },
  to: { x: 0.3, y: 0.4 },
};
const lasso: Annotation = {
  id: "3",
  kind: "lasso",
  label: "Bowl of lemons",
  path: [
    { x: 0.2, y: 0.7 },
    { x: 0.3, y: 0.7 },
    { x: 0.25, y: 0.8 },
  ],
};

describe("describeUserAnnotations", () => {
  it("returns empty string for no annotations", () => {
    expect(describeUserAnnotations([])).toBe("");
  });

  it("describes each kind with coordinates and labels", () => {
    const out = describeUserAnnotations([pin, arrow, lasso]);
    expect(out).toContain('a pin at (0.50, 0.83) — they ask/note: "Is this gas?"');
    expect(out).toContain("an arrow from (0.10, 0.20) to (0.30, 0.40)");
    expect(out).toContain("a lassoed region outlining (0.20, 0.70) (0.30, 0.70) (0.25, 0.80)");
    expect(out).toContain("The person marked the image");
  });

  it("omits the note when there is no label", () => {
    const out = describeUserAnnotations([arrow]);
    expect(out).not.toContain("ask/note");
  });
});

describe("describeAssistantAnnotations", () => {
  it("returns empty string for no annotations", () => {
    expect(describeAssistantAnnotations([])).toBe("");
  });

  it("is phrased as the model's own past pointing", () => {
    const out = describeAssistantAnnotations([lasso]);
    expect(out).toContain("you placed these annotations");
    expect(out).toContain('labeled "Bowl of lemons"');
    expect(out).toContain("(0.20, 0.70)");
  });
});
