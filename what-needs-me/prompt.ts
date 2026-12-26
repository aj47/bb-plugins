// The prompt the button sends, and how today's limits are placed in it.

/** Where today's limits go. A line holding it is dropped when there are none. */
export const TODAY = "{today}";

export const DEFAULT_PROMPT = `What needs me? Get me through it fast.

Today: ${TODAY} (Ignore anything here whose date has passed.)

Look at the kanban board, threads that stopped on a question to me, and anything due in the next 7 days. Leave out anything I've already answered in another thread.

Show me the 3 most urgent decisions, numbered so I can answer them all in one message. Only check that those 3 are still true before you reply. Check the rest once I've answered.

For each one, give me:
- the decision in one sentence, and what happens if I ignore it
- your pick and why, then one or two other options
- the image, video or draft itself, here in the chat

Only suggest things I can actually do today. Finish your part before you ask me, and tell me up front if I'll need to sign in, pay or film.

When I answer, start on all of it, then show the next 3 in the same reply. You have my OK to start threads for longer jobs, run cards with \`bb kanban run\`, and send my answers to the threads that asked.

"Next" means skip, never yes. Add my answers and skips to the card's note, keeping what's already there, so no other thread asks again. "Do better" means a different idea, not a reworded one.

Post, send, delete or spend $20 or more only if I picked an option that says so.

After the decisions, give me filming, sign-ins and forms as one list. Then tell me the one thing most worth my next hour.`;

/** Fills today's limits into the template; a blank template means the default. */
export function buildPrompt(template: string, today: string): string {
  const source = template.trim() === "" ? DEFAULT_PROMPT : template.trim();
  const limits = today.trim().replace(/\s+/g, " ");
  if (limits !== "") {
    return source.includes(TODAY)
      ? source.replaceAll(TODAY, () => limits)
      : `${source}\n\nToday: ${limits}`;
  }
  return source
    .split("\n")
    .filter((line) => !line.includes(TODAY))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
