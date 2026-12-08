# bb-plugin-suggested-next-steps

Agents end their replies with a `next-steps` fence, and bb shows one Next steps button under the message that opens the lines as a dropdown.

- `server.ts` adds an instruction to every thread with `bb.agents.contributeInstructions`. The `enabled` setting turns it off.
- `app.tsx` registers an `experimental_codeFenceRenderer` for `next-steps`. Pick a suggestion from the dropdown to send it as the next message. Option-click, or pick while the composer has text, to insert the line instead.
- `skills/suggested-next-steps/SKILL.md` documents the fence format.

```
bb plugin install .
bb plugin dev
```
