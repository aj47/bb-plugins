# bb-plugin-message-rail

A rail of ticks at the right edge of every chat, one tick per user message,
like Codex. The tick for the message you're reading is longer. Hover the rail
to preview a message and click to jump to it, even when it's far up the
thread and not loaded yet. The rail appears once a thread has two user
messages.

Keyboard: `Mod+Alt+Up` and `Mod+Alt+Down` step to the previous and next user
message. Both are palette commands ("Jump to previous/next user message") and
can be rebound in bb's keyboard settings.

The message list comes from the thread's conversation outline, and a jump
uses the same router state as bb's search palette, so bb itself pages in and
scrolls to the message. It reads bb's DOM only to find each chat's scroll
area and to tell which message is on screen. Split panes get one rail each.

It also works around a bb bug where scrolling up with the pointer over an
inline-vis artifact snaps the chat back to the bottom: wheel events inside the
artifact's sandboxed iframe never reach bb's scroll keeper, so the plugin
tells the keeper the scroll came from the user.
