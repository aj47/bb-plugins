# What Needs Me

A **What needs me?** button on bb's New thread screen. One press starts a thread that works through everything waiting on you, three decisions at a time.

Type a note in the field beside it if something applies right now, such as "I have 30 minutes, work only". It goes into that one thread, then the field clears. Press Enter in the field to start.

The thread uses the project, model and permissions picked in the composer. A message you had half-typed is put back after the thread starts.

On a phone the button sits just above the composer, because bb puts plugin sections below the whole Recent list there.

## Settings

- `prompt`: what the button sends. `{note}` is replaced with your note, and its line is left out when there is none.

Restore the original prompt with `bb plugin config what-needs-me unset prompt`.

The default prompt needs no other plugin. It tells the agent to check your threads and whichever boards, trackers, inboxes and calendars it can already reach. To point it at a specific one, name it in the prompt.

## Develop

```sh
npm install --include=dev
npm test
npm run typecheck
bb plugin build
```
