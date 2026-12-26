// bb-plugin-what-needs-me — frontend entry.
//
// A button on the New thread screen that sends a saved prompt through that
// screen's own composer, so the thread uses the project, model and permissions
// already picked there. Anything typed in the composer is put back afterwards.
//
// On phone-sized screens bb puts homepage sections below its whole Recent list,
// out of sight. There the same controls sit in a banner above the composer, and
// the buried section is hidden.
import { useEffect, useState } from "react";
import type { KeyboardEvent } from "react";
import {
  definePluginApp,
  experimental_showErrorToast as showErrorToast,
  useComposer,
  useRpc,
  useSettings,
} from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "./server";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { COMPACT_VIEWPORT_QUERY, useIsCompactViewport } from "@/components/ui/hooks/use-compact-viewport";
import { buildPrompt } from "./prompt";
import { whenReady } from "./ready";

const text = (value: unknown) => (typeof value === "string" ? value : "");

function WhatNeedsMe() {
  const composer = useComposer();
  const rpc = useRpc<typeof rpcContract>();
  const { values, isLoading } = useSettings();
  const saved = text(values?.today);
  // null: nothing typed here since the last save, so show the saved value.
  const [edited, setEdited] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const today = edited ?? saved;

  useEffect(() => {
    if (edited !== null && edited.trim() === saved) setEdited(null);
  }, [saved]);

  async function saveToday() {
    if (edited === null || edited.trim() === saved) return;
    try {
      await rpc.call("saveToday", { today: edited });
    } catch (error) {
      showErrorToast({ error, fallbackMessage: "Couldn't save today's limits" });
    }
  }

  async function start() {
    if (starting || isLoading) return;
    setStarting(true);
    void saveToday();
    const typed = composer.isEmpty ? null : composer.draft;
    try {
      composer.replace({ text: buildPrompt(text(values?.prompt), today), mentions: [], attachments: [] });
      await whenReady(composer);
      await composer.submit();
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
        value={today}
        maxLength={500}
        disabled={isLoading}
        aria-label="Today's limits"
        className="min-w-0 flex-1"
        placeholder="Today's limits, like: 30 minutes, can't film"
        onChange={(event) => setEdited(event.target.value)}
        onBlur={() => void saveToday()}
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
