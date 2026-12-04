# handoff

A bb plugin that hands off from any message to a new thread.

bb's built-in **Handoff to new thread** always starts from the latest turn. This plugin adds **Handoff from here** to every chat message's action bar and to the assistant text-selection menu, so the new thread picks up from the message you choose.

The **Handoff** panel shows the message and lets you pick:

- the agent and model, with bb's own provider and model picker
- optional instructions for the new thread
- the workspace: the same one, a new worktree, or a new personal workspace

The new thread's first message matches bb's handoff block, anchored to the message:

```
Continue from @thread:<id>#msg=<seq>

Pick up from that message. Later messages in the source thread are not part of this handoff.

<your instructions>
```

Text you highlighted before choosing **Handoff from here** is quoted in that message. **Handoff** in the side panel's new-tab list hands off the whole conversation. The new thread inherits the source thread's permission mode.

Unlike a fork, a handoff does not clone the provider session, so it works across agents (Claude Code to Codex, and so on). The new agent reads the source thread through the `@thread` link.

## Files

- `app.tsx` holds everything; it calls the bb SDK from the frontend.
- `server.ts` is a stub, because bb requires a backend entry.
