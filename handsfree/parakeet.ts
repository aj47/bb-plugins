// Local voice transcription: runs AJ's transcribe-anything with CoreML
// Parakeet v3 on this Mac, so voice input (composer mic, hands-free Free mode,
// `bb voice transcribe`) works without bb cloud or an OpenAI account.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { BbPluginApi } from "@get-bb/plugin-sdk";

const BIN = join(homedir(), ".local/bin/transcribe-anything");

const EXT: Record<string, string> = { webm: "webm", ogg: "ogg", mp4: "m4a", m4a: "m4a", mpeg: "mp3", wav: "wav", "x-wav": "wav", aiff: "aiff" };

function extFor(audio: File) {
  const fromName = audio.name?.split(".").pop();
  if (fromName && fromName !== audio.name && fromName.length <= 5) return fromName;
  const sub = audio.type.split("/")[1]?.split(";")[0] ?? "";
  return EXT[sub] ?? "webm";
}

export async function transcribeLocally(audio: File, signal?: AbortSignal): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "bb-parakeet-"));
  try {
    const input = join(dir, `audio.${extFor(audio)}`);
    await writeFile(input, Buffer.from(await audio.arrayBuffer()));
    const out = join(dir, "out");
    await new Promise<void>((resolve, reject) => {
      execFile(
        BIN,
        [input, "--device", "parakeet", "--model", "parakeet-v3", "--language", "en", "--output_dir", out],
        { signal, timeout: 60_000, env: { ...process.env, PATH: `${join(homedir(), ".local/bin")}:${join(homedir(), ".pyenv/shims")}:/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ""}` } },
        (err, _stdout, stderr) => (err ? reject(new Error(`Parakeet failed: ${String(stderr || err.message).slice(-400)}`)) : resolve()),
      );
    });
    return (await readFile(join(out, "out.txt"), "utf8")).trim();
  } finally {
    void rm(dir, { recursive: true, force: true });
  }
}

export function registerParakeet(bb: BbPluginApi) {
  bb.experimental_aiServices.register({
    id: "parakeet",
    displayName: "Parakeet (local)",
    transcribe: (audio, { signal }) => transcribeLocally(audio, signal),
    status: async () =>
      existsSync(BIN) ? { ready: true } : { ready: false, message: `Install transcribe-anything at ${BIN}` },
  });
}
