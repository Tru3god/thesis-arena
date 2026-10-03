import { beforeEach, describe, expect, it } from "vitest";
import {
  readLocalTheses,
  readTheses,
  sampleTheses,
  saveThesis,
  thesisRouteId,
  updateThesis,
} from "@/lib/theses";

beforeEach(() => localStorage.clear());

describe("existing browser demos", () => {
  it("keeps legacy posts and gives them a separate local URL", () => {
    const thesis = {
      ...sampleTheses[0]!,
      id: "old-browser-id",
      demo: false,
      author: "You",
      handle: "you",
    };
    localStorage.setItem("thesis-demo-posts-v1", JSON.stringify([thesis]));
    const local = readLocalTheses()[0]!;
    expect(local.headline).toBe(thesis.headline);
    expect(thesisRouteId(local)).toBe("local-old-browser-id");
    expect(thesisRouteId(sampleTheses[0]!)).toBe(sampleTheses[0]!.id);
  });
  it("ignores corrupted rows without discarding valid local work", () => {
    localStorage.setItem(
      "thesis-demo-posts-v1",
      JSON.stringify([
        {},
        null,
        { ...sampleTheses[0]!, id: "valid" },
        { ...sampleTheses[1]!, votes: null },
      ]),
    );
    expect(readLocalTheses().map((t) => t.id)).toEqual(["valid"]);
  });
  it("keeps originals immutable while retaining appended local discussion", () => {
    saveThesis({ ...sampleTheses[0]!, id: "local-post", demo: false });
    updateThesis("local-post", (t) => ({
      ...t,
      headline: "Rewritten history",
      date: "1900-01-01",
      comments: [...t.comments, { author: "You", text: "A counterpoint", date: "2026-10-03" }],
    }));
    const saved = readTheses().find((t) => t.id === "local-post")!;
    expect(saved.headline).toBe(sampleTheses[0]!.headline);
    expect(saved.date).toBe(sampleTheses[0]!.date);
    expect(saved.comments).toHaveLength(1);
  });
  it("retains previous local interactions on sample theses", () => {
    updateThesis(sampleTheses[0]!.id, (t) => ({ ...t, votes: { agree: 1, disagree: 0 } }));
    expect(readLocalTheses().find((t) => t.id === sampleTheses[0]!.id)?.votes.agree).toBe(1);
  });
});
