// The prompt the button sends, and how the note typed beside it is placed in it.

/** Where the note goes. A line holding it is dropped when there is no note. */
export const NOTE = "{note}";
/** `{today}` is the slot's name from 0.1.0, still honoured in saved prompts. */
const SLOT = /\{(?:note|today)\}/;

export const DEFAULT_PROMPT = `What needs me? Get me through it fast.

For this session: ${NOTE}

Look for anything waiting on me: threads that stopped on a question or an approval, finished work I haven't reviewed, and anything due in the next 7 days. Check whichever task boards, trackers, inboxes and calendars you can already reach, and skip the ones you can't. Leave out anything I've already answered in another thread.

Show me the 3 most urgent decisions, numbered so I can answer them all in one message. Only check that those 3 are still true before you reply. Check the rest once I've answered. If fewer than 3 are waiting, show only those. If nothing is, say so.

For each one, give me:
- the decision in one sentence, and what happens if I ignore it
- your pick and why, then one or two other options
- the thing I'm deciding on, here in the chat: the draft, image, diff or link

Only suggest things I can actually do now. Finish your part before you ask me, and tell me up front if I'll need to sign in, pay or do something away from the computer.

When I answer, start on all of it, then show the next 3 in the same reply. You have my OK to start threads for longer jobs and to send my answers to the threads that asked.

"Next" means skip, never yes. Record my answers and skips where each item is tracked, keeping what's already there, so no other thread asks again.

Publish, send, merge, delete or spend money only if I picked an option that says so.

After the decisions, list anything only I can do, such as sign-ins and forms. Then tell me the one thing most worth my next hour.`;

/** Fills the note into the template; a blank template means the default. */
export function buildPrompt(template: string, note: string): string {
  const source = template.trim() === "" ? DEFAULT_PROMPT : template.trim();
  const filled = note.trim().replace(/\s+/g, " ");
  if (filled !== "") {
    return SLOT.test(source)
      ? source.replace(new RegExp(SLOT, "g"), () => filled)
      : `${source}\n\nFor this session: ${filled}`;
  }
  const kept = source
    .split("\n")
    .filter((line) => !SLOT.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  // A one-line prompt with the slot in it would otherwise send nothing.
  return kept === "" ? source.replace(new RegExp(SLOT, "g"), "").trim() : kept;
}
