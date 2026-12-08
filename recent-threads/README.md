# Recent Threads

A bb sidebar thread list sorted by latest activity, so Cmd+1…9 jump to your most recent threads.

bb's `thread.jump.1`–`9` shortcuts target sidebar rows in on-screen order. This plugin replaces the sidebar list (`experimental_threadList`) with one flat list, newest activity first, so the numbers always mean "Nth most recent".

## Layout

Threads are grouped by when they last did something: **Today**, **Yesterday**, **This week** and **Earlier**, plus **Pinned** (when pinned threads are on top) and **Automations**. Click a group's name to open or close it.

- Today shows each thread's title with the agent's latest message under it in smaller text, wrapped to at most two lines.
- The three most recent idle threads in Today also show a Next steps button that opens their suggested next steps (the `next-steps` block) as a dropdown. Picking one sends that line to the thread, the same as clicking it in the thread itself.
- Right-click any thread (or open its actions menu) and pick **This row** to set that one row to **Collapsed** (title only, one line), **Default** (two lines of the latest message, one line per next step) or **Expanded** (four wrapped lines of the latest message, two per next step). It stays until you pick another mode or **Same as group**. This works in older groups too, which are otherwise one line.
- On a Today thread, **All Today rows** sets the mode for the whole group and clears Today's per-row choices. Both are saved per window.
- Double-click a thread's title to rename it in place. Enter or clicking away saves, Escape cancels, and an empty title hands naming back to bb. The menu's Rename uses the same inline field.
- Older groups show one quieter line per thread.
- A small two-letter chip names the device each thread runs on (`M4 MacBook Pro` → M4, `Aj’s MacBook Pro` → AJ, `windows-desktop` → WD), each device in its own color. It sits under the harness icon when the row has a second line, and beside it on one-line rows. Hover it for the full name.
- Hovering a thread shows an archive button and its actions menu, as in bb's own list. Archive is bb's own action, with its confirmation for threads with sub-threads and its Undo.
- This week, Earlier and Automations start closed. A closed group shows its count and the strongest status inside it, such as a failure or a question.

Jump numbers follow what is on screen, so closed groups take no Cmd+1…9 numbers.

## Options

The options icon at the right of the list's "Recent" label opens one menu, saved per window:

| Option | Choices |
| --- | --- |
| Pinned threads | Hide (default), On top, Mixed in |
| Automation threads | Own group (default), Mixed in, Hide |
| Show latest message (today) | On (default): the latest message and next steps under Today's threads |
| Today rows | Collapsed, Default (default), Expanded. Same as All Today rows in a Today row's right-click menu |
| Running threads first | On (default): working threads above idle ones. Off: pure recency |
| Fold sub-threads into parents | On (default). Off lists each sub-thread on its own row |
| Switch to bb's list | Same as the footer clock icon |

Automation threads are the ones bb's Automations plugin started (`originPluginId: "automations"`). Their section sits below your own threads, so they take jump numbers only after them, and none while the section is collapsed.

Previews come from `threads.output`, fetched only for rows on screen, four at a time, and cached until the thread's activity changes. Running threads refresh every 15 seconds.

Recency is `latestAttentionAt`, the last time the agent finished or needed input. `updatedAt` also moves when you open a thread, which would reshuffle the list as you jump.

## Install

```sh
bb plugin install git:https://github.com/aj47/bb-plugins.git@main --plugin recent-threads
```

Or from a clone, to pick up local edits:

```sh
cd recent-threads
npm install --include=dev
bb plugin install .
```

## Switching back to bb's list

The **clock icon in the sidebar footer** switches between the two lists in one click. bb draws the footer, so the icon shows under either list. The list-icon button in this list's header also switches to bb's list, and **Mod+Alt+L** (Cmd+Option+L on macOS), or **Switch sidebar list** in the command palette, toggles between the two from either list. Rebind it with `bb settings keyboard set plugin:recent-threads/toggle-list <shortcut>`.

The choice is the `sidebar.threadListProvider` UI preference (`recent-threads/recent` or `thread-list/thread-list`), shared by every window. Settings → Appearance → Sidebar sets it too.
