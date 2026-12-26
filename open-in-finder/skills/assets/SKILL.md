---
name: assets
description: List or open the local files a bb thread has shared (paths in agent replies, files the user attached, files the agent wrote) with the `bb assets` command, or point the user to the Assets button in the thread header. Use when the user asks to see, open, reveal or collect a thread's files, images, videos or outputs in Finder, Preview or Quick Look.
---

# Thread assets

The Open in Finder plugin finds every local file a thread mentions:

- paths in agent replies: `::media{file="..."}` and other directive attributes, Markdown links, code spans, bare absolute or `~/` paths, and relative code spans such as `vo/script.txt` listed under a folder named in the same reply
- files the user attached
- files the agent wrote (kept apart as "Other files the agent wrote")

Only files and folders that exist on this Mac are listed.

## In the app

Threads with assets show an **Assets N** button in the thread header. It opens the Assets panel tab: each row has Open (default app), Quick Look, Reveal in Finder and Copy path; double-click opens, clicking the thumbnail Quick Looks. The toolbar has **Show all in Finder** (one Finder window of symlinks to every listed file, so space bar Quick Look and arrow keys browse them all), **Quick Look all** and **Open in Preview** for images and PDFs.

Clicking a PDF anywhere in the bb Mac app opens it in the Mac's default PDF app, not in a side panel tab. PDFs opened with `bb thread open`, PDFs on another machine, and PDFs on phones or in a browser show in bb. To view one in bb, right-click its link and choose Open with; to turn this off for every PDF, set the pdf opener in Settings → Files → File openers.

## CLI

The thread defaults to the current one.

```sh
bb assets list [thread] [--json]          # newest first: kind, sources, path
bb assets collect [thread]                # open one Finder folder linking every asset; prints its path
bb assets open <path> [thread] --with open|reveal|preview|quicklook
```

`open` only accepts a path that is an asset of that thread. The collected folder lives under `$TMPDIR/bb-chat-assets/` and holds only symlinks.

To make a file show up, write its absolute path in the reply (for media, prefer the `::media` directive).
