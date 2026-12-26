import { describe, expect, it } from "vitest";
import { buildPrompt, DEFAULT_PROMPT, TODAY } from "./prompt";

describe("buildPrompt", () => {
  it("puts today's limits on one line of the default prompt", () => {
    const out = buildPrompt(DEFAULT_PROMPT, " 30 minutes.\nNo filming. ");
    expect(out).toContain("Today: 30 minutes. No filming. (Ignore");
    expect(out).not.toContain(TODAY);
  });
  it("drops the whole line when there are no limits", () => {
    const out = buildPrompt(DEFAULT_PROMPT, "  ");
    expect(out).not.toContain("Today:");
    expect(out).not.toContain("\n\n\n");
  });
  it("keeps limits literal, including $ patterns", () => {
    expect(buildPrompt("a {today} b", "$& and $1")).toBe("a $& and $1 b");
  });
  it("adds limits to a custom prompt that has no slot for them", () => {
    expect(buildPrompt("Do it", "10 minutes")).toBe("Do it\n\nToday: 10 minutes");
  });
  it("falls back to the default when the setting is blank", () => {
    expect(buildPrompt("", "x")).toContain("What needs me?");
  });
});
