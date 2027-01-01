// bb-plugin-what-needs-me — frontend entry.
//
// A button on the New thread screen that sends a saved prompt through that
// screen's own composer, so the thread uses the project, model and permissions
// already picked there. Anything typed in the composer is put back afterwards.
//
// On phone-sized screens bb puts homepage sections below its whole Recent list,
// out of sight. There the same controls sit in a banner above the composer, and
// the buried section is hidden.
import { useState } from "react";
import type { KeyboardEvent } from "react";
import {
  definePluginApp,
  experimental_showErrorToast as showErrorToast,
  useComposer,
  useSettings,
} from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { COMPACT_VIEWPORT_QUERY, useIsCompactViewport } from "@/components/ui/hooks/use-compact-viewport";
import { buildPrompt } from "./prompt";
import { whenReady } from "./ready";

const text = (value: unknown) => (typeof value === "string" ? value : "");

function WhatNeedsMe() {
  const composer = useComposer();
  const { values, isLoading } = useSettings();
  // For one press only. A saved note goes stale and steers later threads wrong.
  const [note, setNote] = useState("");
  const [starting, setStarting] = useState(false);

  async function start() {
    if (starting || isLoading) return;
    setStarting(true);
    const typed = composer.isEmpty ? null : composer.draft;
    try {
      composer.replace({ text: buildPrompt(text(values?.prompt), note), mentions: [], attachments: [] });
      await whenReady(composer);
      await composer.submit();
      setNote("");
    } catch (error) {
      if (typed === null) composer.replace({ text: "", mentions: [], attachments: [] });
      showErrorToast({ error, fallbackMessage: "Couldn't start the thread" });
    } finally {
      if (typed !== null) composer.replace(typed);
      setStarting(false);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void start();
  }

  return (
    <div className="flex items-center gap-2">
      <Button type="button" className="shrink-0" disabled={starting || isLoading} onClick={() => void start()}>
        <Icon name="Play" className="size-4" aria-hidden />
        {starting ? "Starting…" : "What needs me?"}
      </Button>
      <Input
        value={note}
        maxLength={500}
        disabled={isLoading}
        aria-label="Note for this thread"
        className="min-w-0 flex-1"
        placeholder="Optional: I have 30 minutes, work only"
        onChange={(event) => setNote(event.target.value)}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}

// bb gives each homepage section this id. If it ever changes, phones just get a
// second copy at the end of the Recent list again.
const HIDE_SECTION_ON_PHONES = `
@media ${COMPACT_VIEWPORT_QUERY} {
  [id="plugin-homepage:what-needs-me:what-needs-me"] { display: none; }
}`;

function HomepageSection() {
  return (
    <>
      <style>{HIDE_SECTION_ON_PHONES}</style>
      <WhatNeedsMe />
    </>
  );
}

/** Phones only: wider screens already show the homepage section. */
function PhoneBanner() {
  if (!useIsCompactViewport()) return null;
  return (
    <div className="pb-2">
      <WhatNeedsMe />
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.homepageSection({ id: "what-needs-me", title: "Your queue", component: HomepageSection });
  app.composer.customize({
    id: "what-needs-me",
    scopes: ["new-thread"],
    banners: [{ id: "what-needs-me", chrome: "bare", component: PhoneBanner }],
  });
});
