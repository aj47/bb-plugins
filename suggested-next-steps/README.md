# bb-plugin-suggested-next-steps

Agents end their replies with a `next-steps` fence, and bb shows each line as a button under the message.

- `server.ts` adds an instruction to every thread with `bb.agents.contributeInstructions`. The `enabled` setting turns it off.
- `titles.ts` reads the `title:` on the fence's opening line, and `server.ts` renames the thread to it when the turn ends. Titles typed by hand or set at spawn are kept. The `updateTitles` setting turns it off.
- `app.tsx` registers an `experimental_codeFenceRenderer` for `next-steps`. A click puts the line in the composer and sends it after a countdown (`autoSendDelaySeconds`, default 3). Cancel, Esc, clicking the button again or typing stops it. Option-click, or click while the composer has text, to insert the line without sending. `autoSend` off makes every click insert only.
- `skills/suggested-next-steps/SKILL.md` documents the fence format.

```
bb plugin install .
bb plugin dev
```
