---
name: suggested-next-steps
description: Format of the `next-steps` fence that the Suggested Next Steps plugin renders as follow-up buttons, how its `title:` keeps the thread title current, and how to turn either off. Use when writing suggested follow-ups at the end of a reply or when the user asks about the suggestion buttons or automatic thread titles.
---

# Suggested next steps

End a reply that has natural follow-ups with a fenced block whose language is `next-steps`:

````
```next-steps title: Fix login redirect on Safari
Run the test suite
Commit these changes
```
````

bb renders each line as a button under the message. Clicking a button puts that line in the composer and sends it after a 3-second countdown, which the user can cancel. Option-clicking it, or clicking while the composer already holds text, inserts the line into the composer.

- 2 to 4 lines, each under 80 characters, written as the user's next message in the imperative.
- One suggestion per line. Do not add bullets, numbering or other text. bb strips stray markers, keeps the first 4 unique lines, and cuts each to 200 characters.
- Leave the block out when there is no clear follow-up or when the reply ends with a question to the user.

## Thread title

The text after `title:` on the opening line becomes the thread's title when the turn ends. Write 4 to 8 words in sentence case about the whole thread, and repeat the previous title unless the focus has changed. Titles over 80 characters are ignored.

bb keeps a title the user typed, or one a thread was spawned with. For threads older than this feature it can't tell, so it keeps titles under four words or in all capitals. `updateTitles` (default `true`) turns this off.

## Setting

`enabled` (default `true`) controls whether agents are told to emit the block. `autoSend` (default `true`) and `autoSendDelaySeconds` (default `3`) control the click countdown and apply without a reload. Change it with `bb plugin config suggested-next-steps`, then reload the plugin. The change applies to provider sessions started afterwards. Existing fences keep rendering as buttons while the plugin is installed.
