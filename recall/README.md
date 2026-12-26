# Recall

Agents search every past thread before starting work that has history, whichever project it happened in.

```sh
bb recall "pyramid film narrator"
bb recall "gmclip export" --days 30 --limit 5
bb recall "upload bug" --project proj_abc
```

- **Threads:** all visible threads in every project, archived included. Any word can match and the best match comes first. Each result gives the message number to open with `bb thread log <id> --message <n> --context 2`. The thread you search from is left out, and repeated automation runs collapse to one.
- **Notes:** Claude Code memory files from every folder (`~/.claude/projects/*/memory/*.md`). Claude keeps these per folder, so a Personal thread never sees the notes of another one.
- **Default behaviour:** the plugin adds a short instruction to every new agent session, for all providers. Turn it off with the `instructAgents` setting, then reload the plugin.

## Limits

It reads the full-text index in bb's own database (`bb.db`), read-only. That schema is internal to bb, so an update can break it; the command then says so and points to `bb thread search`. Queries run inside the bb server, so keep them fast: see the comment in `threads.ts` before changing the SQL.

Matching is by word, not meaning. Notes are read from the machine that runs the bb server.
