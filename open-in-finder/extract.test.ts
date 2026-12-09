import { describe, expect, it } from "vitest";
import { pathsInText, refsFromEvent, relativeCandidates } from "./extract.ts";

const HOME = "/Users/aj";

describe("pathsInText", () => {
  it("finds directives, links, code spans and bare paths", () => {
    const text = [
      '::media{file="/Users/aj/Videos/cut v2.mp4" caption="Cut"}',
      "Backup path: `/Users/aj/Videos/cut v2.mp4`",
      "Open [the report](/Users/aj/Documents/report.pdf) or [file](file:///Users/aj/My%20Notes/a.md).",
      "Wrote ~/Desktop/thumb.png, and /tmp/out.wav.",
      "See `server.ts:12` and `/Users/aj/dev/app.ts:40:2`",
      "```sh\nffmpeg -i /Users/aj/in.mov -c copy /Users/aj/out.mov\n```",
    ].join("\n");
    expect(pathsInText(text, HOME)).toEqual([
      "/Users/aj/Videos/cut v2.mp4",
      "/Users/aj/Documents/report.pdf",
      "/Users/aj/My Notes/a.md",
      "/Users/aj/dev/app.ts",
      "/Users/aj/Desktop/thumb.png",
      "/tmp/out.wav",
      "/Users/aj/in.mov",
      "/Users/aj/out.mov",
    ]);
  });

  it("ignores code spans that are commands and globs", () => {
    expect(pathsInText("`ls -la /Users/aj/x`", HOME)).toEqual(["/Users/aj/x"]);
    expect(pathsInText("`/Users/aj/*.png`", HOME)).toEqual([]);
  });
});

describe("relativeCandidates", () => {
  it("joins relative code spans to folders named in the same text", () => {
    const text = "Files are in `/Users/aj/proj/`:\n- `vo/script.txt`\n- `shots.md`\n- `v2/`\n- `npm run build`";
    expect(relativeCandidates(text, HOME)).toEqual([
      "/Users/aj/proj/vo/script.txt",
      "/Users/aj/proj/shots.md",
      "/Users/aj/proj/v2",
    ]);
  });
});

describe("refsFromEvent", () => {
  it("reads agent messages, file changes and user attachments", () => {
    expect(
      refsFromEvent(
        { seq: "7", type: "item/completed", data: { item: { type: "agentMessage", text: "Done: /Users/aj/a.png" } } },
        HOME,
      ),
    ).toEqual([{ path: "/Users/aj/a.png", source: "chat", seq: 7 }]);
    expect(
      refsFromEvent(
        {
          seq: 8,
          type: "item/completed",
          data: { item: { type: "fileChange", changes: [{ path: "/Users/aj/b.md", kind: "add" }, { path: "/Users/aj/c.md", kind: "delete" }] } },
        },
        HOME,
      ),
    ).toEqual([{ path: "/Users/aj/b.md", source: "written", seq: 8 }]);
    expect(
      refsFromEvent(
        {
          seq: 9,
          type: "client/turn/requested",
          data: {
            initiator: "user",
            input: [
              { type: "text", text: "use this", mentions: [{ resource: { kind: "attachment", path: "/Users/aj/d.pdf" } }] },
              { type: "localImage", path: "/Users/aj/e.png" },
            ],
          },
        },
        HOME,
      ).map((r) => r.path),
    ).toEqual(["/Users/aj/d.pdf", "/Users/aj/e.png"]);
  });

  it("skips agent-initiated turns", () => {
    expect(
      refsFromEvent(
        { seq: 1, type: "client/turn/requested", data: { initiator: "agent", input: [{ type: "text", text: "/Users/aj/x.png" }] } },
        HOME,
      ),
    ).toEqual([]);
  });
});
