import { describe, expect, it } from "vitest";
import { buildPrompt, DEFAULT_PROMPT, NOTE } from "./prompt";

describe("buildPrompt", () => {
  it("puts the note on one line of the default prompt", () => {
    const out = buildPrompt(DEFAULT_PROMPT, " 30 minutes.\nWork only. ");
    expect(out).toContain("For this session: 30 minutes. Work only.\n");
    expect(out).not.toContain(NOTE);
  });
  it("drops the whole line when there is no note", () => {
    const out = buildPrompt(DEFAULT_PROMPT, "  ");
    expect(out).not.toContain("For this session");
    expect(out).not.toContain("\n\n\n");
  });
  it("keeps the note literal, including $ patterns", () => {
    expect(buildPrompt("a {note} b {note}", "$& and $1")).toBe("a $& and $1 b $& and $1");
  });
  it("still fills {today} in prompts saved before 0.2.0", () => {
    expect(buildPrompt("Go. {today}", "10 minutes")).toBe("Go. 10 minutes");
    expect(buildPrompt("Go.\nToday: {today}", "")).toBe("Go.");
  });
  it("keeps a one-line prompt when there is no note", () => {
    expect(buildPrompt("Go. {note}", "")).toBe("Go.");
  });
  it("adds the note to a custom prompt that has no slot for it", () => {
    expect(buildPrompt("Do it", "10 minutes")).toBe("Do it\n\nFor this session: 10 minutes");
  });
  it("falls back to the default when the setting is blank", () => {
    expect(buildPrompt("", "x")).toContain("What needs me?");
  });
});
