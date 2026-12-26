// bb-plugin-suggested-next-steps — backend entry.
//
// Asks every agent to end its replies with a ```next-steps fence; app.tsx
// renders that fence as one-click follow-up buttons. The fence's opening line
// also carries a thread title, applied here when the turn ends (titles.ts).
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { mayRetitle, parseTitle } from "./titles";
import type { TitleRecord } from "./titles";

const INSTRUCTIONS = [
  "When a reply has natural follow-ups, end it with a fenced code block whose language is `next-steps`.",
  "Put one suggestion per line, 2 to 4 lines, each under 80 characters, written as the user's next message in the imperative (\"Run the test suite\", \"Commit these changes\").",
  "No bullets, numbering, or other text inside the block. Make each suggestion specific to what just happened.",
  "bb shows the block as buttons that send the line as the user's next message.",
  "Omit the block when there is no clear follow-up, when you asked the user a question, or in subagent and side-chat replies.",
].join(" ");

const TITLE_INSTRUCTIONS = [
  "On the block's opening line, after `next-steps`, add `title: ` and a title for the whole thread, like this: ```next-steps title: Fix login redirect on Safari",
  "bb renames the thread to it. Write 4 to 8 words in sentence case that say what the thread is about now, not just what the last reply did.",
  "Repeat your previous title word for word unless the thread's focus has changed.",
].join(" ");

const recordKey = (threadId: string) => `title:${threadId}`;

export default async function plugin(bb: BbPluginApi) {
  // Settings are read once per load: reload the plugin after changing one.
  const settings = bb.settings.define({
    enabled: {
      type: "boolean",
      label: "Ask agents for suggested next steps",
      default: true,
    },
    updateTitles: {
      type: "boolean",
      label: "Keep thread titles up to date",
      description: "Agents write a title with their suggestions. Titles you typed yourself are kept.",
      default: true,
    },
    // Read by app.tsx through useSettings; no reload needed.
    autoSend: {
      type: "boolean",
      label: "Auto-send a clicked suggestion after a countdown",
      description: "Off: clicking a suggestion only puts it in the composer.",
      default: true,
    },
    autoSendDelaySeconds: {
      type: "number",
      label: "Countdown before auto-send (seconds)",
      description: "0 sends immediately. Capped at 30.",
      default: 3,
    },
  });
  const { enabled, updateTitles } = await settings.get();

  // Takes effect when a provider session is next constructed.
  bb.agents.contributeInstructions(() => {
    if (!enabled) return null;
    return updateTitles ? `${INSTRUCTIONS} ${TITLE_INSTRUCTIONS}` : INSTRUCTIONS;
  });

  if (enabled && updateTitles) keepTitlesCurrent(bb);

  bb.log.info(`loaded (enabled=${enabled}, updateTitles=${updateTitles})`);
}

function keepTitlesCurrent(bb: BbPluginApi) {
  const kv = bb.storage.kv;
  const save = (threadId: string, record: TitleRecord) => kv.set(recordKey(threadId), record);
  // New threads whose generated title hasn't arrived yet.
  const awaitingFirstTitle = new Set<string>();

  bb.events.on("thread.created", async ({ thread }) => {
    if (thread.title !== null) {
      // Spawned with a title: whoever spawned it chose that name.
      await save(thread.id, { kind: "manual" });
      return;
    }
    awaitingFirstTitle.add(thread.id);
    await save(thread.id, { kind: "auto", title: null });
  });

  // The first title a new thread gets is bb's own. Remember it, so a rename
  // made later in the same turn is recognised as the user's.
  bb.events.on("experimental_thread.events", async ({ thread }) => {
    if (thread.title === null || !awaitingFirstTitle.delete(thread.id)) return;
    await save(thread.id, { kind: "auto", title: thread.title });
  });

  bb.events.on("thread.idle", async ({ thread, lastAssistantText }) => {
    awaitingFirstTitle.delete(thread.id);
    if (thread.visibility === "hidden" || thread.originPluginId === "side-chat") return;
    const next = parseTitle(lastAssistantText);
    if (next === null) return;

    const { title: current } = await bb.sdk.threads.get({ threadId: thread.id });
    const record = await kv.get<TitleRecord>(recordKey(thread.id));
    if (!mayRetitle(current, record)) {
      if (record?.kind !== "manual") await save(thread.id, { kind: "manual" });
      return;
    }
    if (next !== current) {
      await bb.sdk.threads.update({ threadId: thread.id, title: next });
      bb.log.info(`retitled ${thread.id}: ${JSON.stringify(current)} -> ${JSON.stringify(next)}`);
    }
    await save(thread.id, { kind: "auto", title: next });
  });

  bb.events.on("thread.deleted", async ({ thread }) => {
    awaitingFirstTitle.delete(thread.id);
    await kv.delete(recordKey(thread.id));
  });
}
