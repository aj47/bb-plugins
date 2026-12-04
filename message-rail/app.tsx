// bb-plugin-message-rail — a Codex-style rail of ticks beside each chat
// timeline, one tick per user message.
//
// The timeline is windowed, so most messages are not in the DOM. The list of
// user messages comes from the thread's conversation outline instead, and a
// jump hands the message seq to bb's own reveal (the same router state its
// search palette uses), which pages in and scrolls to rows that are not
// rendered yet. The DOM is only read to find each timeline's scroll area and
// to work out which message is currently on screen.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { definePluginApp, useSdk } from "@get-bb/plugin-sdk/app";

const ROW_LIST = '[data-timeline-row-list="top-level"]';
const USER_ROW = '[data-timeline-row-id*=":user-seed:"]';
// User rows are `<threadId>:user-seed:<seq>`, or `<seq>-<n>` for the n-th
// visible part of a multi-part input.
const USER_ROW_ID = /^(.+):user-seed:(\d+)(?:-(\d+))?$/;
const REFRESH_MS = 30_000;
const MIN_REFETCH_GAP_MS = 2_000;

interface Tick {
  seq: number;
  preview: string;
}

interface Timeline {
  scroller: HTMLElement;
  threadId: string;
}

interface RailController {
  step(direction: -1 | 1): void;
}

// Rails register here so palette commands can drive the focused thread's rail.
const controllers = new Map<string, RailController>();

function parseUserRowId(id: string | null): { threadId: string; seq: number; part: number } | null {
  const match = id === null ? null : USER_ROW_ID.exec(id);
  if (match === null) return null;
  return { threadId: match[1], seq: Number(match[2]), part: match[3] === undefined ? 0 : Number(match[3]) };
}

function scrollParent(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node !== null; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if (overflow === "auto" || overflow === "scroll") return node;
  }
  return null;
}

function findTimelines(): Timeline[] {
  const found: Timeline[] = [];
  for (const list of document.querySelectorAll<HTMLElement>(ROW_LIST)) {
    const scroller = scrollParent(list);
    if (scroller === null) continue;
    let threadId: string | null = null;
    for (const row of list.querySelectorAll<HTMLElement>("[data-timeline-row-id]")) {
      const id = row.getAttribute("data-timeline-row-id") ?? "";
      threadId = parseUserRowId(id)?.threadId ?? /^(thr_[A-Za-z0-9]+):/.exec(id)?.[1] ?? null;
      if (threadId !== null) break;
    }
    if (threadId !== null && !found.some((t) => t.scroller === scroller)) {
      found.push({ scroller, threadId });
    }
  }
  return found;
}

/** Ask bb to reveal a message, exactly as its search palette does. */
function reveal(threadId: string, seq: number) {
  const current: Record<string, unknown> =
    history.state !== null && typeof history.state === "object" ? history.state : {};
  const usr = current.usr !== null && typeof current.usr === "object" ? current.usr : {};
  const next = {
    ...current,
    usr: { ...usr, searchMessageSeq: seq, searchThreadId: threadId },
    key: Math.random().toString(36).slice(2, 10),
  };
  // Drop any #msg= hash: bb prefers it over router state.
  history.replaceState(next, "", location.pathname + location.search);
  window.dispatchEvent(new PopStateEvent("popstate", { state: next }));
}

function useTimelines(): Timeline[] {
  const [timelines, setTimelines] = useState<Timeline[]>([]);
  useEffect(() => {
    let timer: number | null = null;
    const scan = () => {
      timer = null;
      const next = findTimelines();
      setTimelines((prev) =>
        prev.length === next.length &&
        prev.every((t, i) => t.scroller === next[i].scroller && t.threadId === next[i].threadId)
          ? prev
          : next,
      );
    };
    const schedule = () => {
      if (timer === null) timer = window.setTimeout(scan, 250);
    };
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    scan();
    return () => {
      observer.disconnect();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, []);
  return timelines;
}

function useOutline(threadId: string) {
  const sdk = useSdk();
  const [ticks, setTicks] = useState<Tick[]>([]);
  const lastFetch = useRef(0);

  const refetch = useCallback(() => {
    lastFetch.current = Date.now();
    sdk.threads.conversationOutline({ threadId, role: "user" }).then(
      (outline) => {
        const seen = new Set<number>();
        const next: Tick[] = [];
        for (const item of outline.items) {
          const parsed = parseUserRowId(item.id);
          if (parsed === null || seen.has(parsed.seq)) continue;
          seen.add(parsed.seq);
          next.push({ seq: parsed.seq, preview: item.preview });
        }
        next.sort((a, b) => a.seq - b.seq);
        setTicks(next);
      },
      () => {
        // Leave the last good outline in place; the next refresh retries.
      },
    );
  }, [sdk, threadId]);

  useEffect(() => {
    setTicks([]);
    refetch();
    const interval = window.setInterval(refetch, REFRESH_MS);
    return () => window.clearInterval(interval);
  }, [refetch]);

  /** Refetch when the DOM shows a user message the outline does not have. */
  const noteSeen = useCallback(
    (seqs: number[], known: Set<number>) => {
      if (Date.now() - lastFetch.current < MIN_REFETCH_GAP_MS) return;
      if (seqs.some((seq) => !known.has(seq))) refetch();
    },
    [refetch],
  );

  return { ticks, noteSeen };
}

interface Geometry {
  top: number;
  bottom: number;
  right: number;
  height: number;
  width: number;
}

function useGeometry(scroller: HTMLElement): Geometry | null {
  const [geometry, setGeometry] = useState<Geometry | null>(null);
  useEffect(() => {
    const measure = () => {
      const r = scroller.getBoundingClientRect();
      setGeometry((prev) =>
        prev !== null &&
        prev.top === r.top &&
        prev.bottom === r.bottom &&
        prev.right === r.right &&
        prev.width === r.width
          ? prev
          : { top: r.top, bottom: r.bottom, right: r.right, height: r.height, width: r.width },
      );
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(scroller);
    window.addEventListener("resize", measure);
    // Panes can move without resizing (sidebar toggles, split drags).
    const interval = window.setInterval(measure, 1000);
    return () => {
      resize.disconnect();
      window.removeEventListener("resize", measure);
      window.clearInterval(interval);
    };
  }, [scroller]);
  return geometry;
}

/** The seq of the user message whose turn is on screen. */
function computeActive(scroller: HTMLElement, threadId: string, ticks: Tick[]) {
  const rect = scroller.getBoundingClientRect();
  const threshold = rect.top + rect.height * 0.35;
  let above: number | null = null;
  let below: number | null = null;
  const rendered: number[] = [];
  for (const row of scroller.querySelectorAll<HTMLElement>(USER_ROW)) {
    const parsed = parseUserRowId(row.getAttribute("data-timeline-row-id"));
    if (parsed === null || parsed.threadId !== threadId) continue;
    const r = row.getBoundingClientRect();
    if (r.height === 0) continue;
    rendered.push(parsed.seq);
    if (r.top <= threshold) above = above === null ? parsed.seq : Math.max(above, parsed.seq);
    else below = below === null ? parsed.seq : Math.min(below, parsed.seq);
  }
  let active = above;
  if (active === null && below !== null) {
    const index = ticks.findIndex((t) => t.seq === below);
    active = index > 0 ? ticks[index - 1].seq : below;
  }
  return { active, rendered };
}

const STYLE = `
.mr-rail { position: fixed; z-index: 30; display: flex; flex-direction: column; align-items: flex-end;
  padding: 6px 4px; cursor: pointer; opacity: .55; transition: opacity .15s; }
.mr-rail:hover { opacity: 1; }
.mr-tick { display: flex; align-items: center; justify-content: flex-end; width: 22px; flex: none; }
.mr-tick > span { display: block; height: 2px; width: 10px; border-radius: 1px;
  background: var(--muted-foreground); opacity: .7; transition: width .12s, opacity .12s, background .12s; }
.mr-tick[data-active] > span { width: 18px; opacity: 1; background: var(--foreground); }
.mr-tick[data-hover] > span { width: 18px; opacity: 1; background: var(--foreground); }
.mr-card { position: fixed; z-index: 31; max-width: 320px; padding: 6px 10px; border-radius: 8px;
  background: var(--popover); color: var(--popover-foreground); border: 1px solid var(--border);
  box-shadow: 0 4px 16px rgb(0 0 0 / .18); font-size: 12px; line-height: 1.4; pointer-events: none;
  transform: translateY(-50%); }
.mr-card-label { color: var(--muted-foreground); font-size: 11px; margin-bottom: 2px; }
.mr-card-text { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;
  white-space: pre-wrap; word-break: break-word; }
`;

function Rail({ scroller, threadId }: Timeline) {
  const { ticks, noteSeen } = useOutline(threadId);
  const geometry = useGeometry(scroller);
  const [active, setActive] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const known = useMemo(() => new Set(ticks.map((t) => t.seq)), [ticks]);

  useEffect(() => {
    let frame: number | null = null;
    const update = () => {
      frame = null;
      const result = computeActive(scroller, threadId, ticks);
      setActive(result.active);
      noteSeen(result.rendered, known);
    };
    const schedule = () => {
      if (frame === null) frame = requestAnimationFrame(update);
    };
    update();
    scroller.addEventListener("scroll", schedule, { passive: true });
    const observer = new MutationObserver(schedule);
    observer.observe(scroller, { childList: true, subtree: true });
    return () => {
      scroller.removeEventListener("scroll", schedule);
      observer.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [scroller, threadId, ticks, known, noteSeen]);

  const jumpTo = useCallback(
    (seq: number) => {
      setActive(seq);
      reveal(threadId, seq);
    },
    [threadId],
  );

  useEffect(() => {
    const controller: RailController = {
      step(direction) {
        if (ticks.length === 0) return;
        const index = active === null ? -1 : ticks.findIndex((t) => t.seq === active);
        let target: number;
        if (index === -1) target = direction === 1 ? 0 : ticks.length - 1;
        else target = Math.min(ticks.length - 1, Math.max(0, index + direction));
        jumpTo(ticks[target].seq);
      },
    };
    controllers.set(threadId, controller);
    return () => {
      if (controllers.get(threadId) === controller) controllers.delete(threadId);
    };
  }, [threadId, ticks, active, jumpTo]);

  if (geometry === null || ticks.length < 2) return null;
  if (geometry.height < 200 || geometry.width < 320) return null;

  const pitch = Math.max(3, Math.min(12, (geometry.height * 0.6) / ticks.length));
  const railHeight = pitch * ticks.length + 12;
  const top = geometry.top + (geometry.height - railHeight) / 2;
  const right = window.innerWidth - geometry.right + 12;

  const indexAt = (event: ReactMouseEvent) => {
    const r = railRef.current?.getBoundingClientRect();
    if (r === undefined) return null;
    const index = Math.floor((event.clientY - r.top - 6) / pitch);
    return Math.min(ticks.length - 1, Math.max(0, index));
  };

  const hoverIndex = hover === null ? -1 : ticks.findIndex((t) => t.seq === hover);
  const hovered = hoverIndex === -1 ? null : ticks[hoverIndex];

  return (
    <>
      <div
        ref={railRef}
        className="mr-rail"
        role="navigation"
        aria-label="User messages"
        style={{ top, right }}
        onMouseMove={(event) => {
          const index = indexAt(event);
          setHover(index === null ? null : ticks[index].seq);
        }}
        onMouseLeave={() => setHover(null)}
        onClick={(event) => {
          const index = indexAt(event);
          if (index !== null) jumpTo(ticks[index].seq);
        }}
      >
        {ticks.map((tick) => (
          <div
            key={tick.seq}
            className="mr-tick"
            style={{ height: pitch }}
            data-active={tick.seq === active ? "" : undefined}
            data-hover={tick.seq === hover ? "" : undefined}
          >
            <span />
          </div>
        ))}
      </div>
      {hovered !== null && (
        <div
          className="mr-card"
          style={{ top: top + 6 + pitch * hoverIndex + pitch / 2, right: right + 34 }}
        >
          <div className="mr-card-label">
            Message {hoverIndex + 1} of {ticks.length}
          </div>
          <div className="mr-card-text">{hovered.preview || "(attachment)"}</div>
        </div>
      )}
    </>
  );
}

/**
 * Workaround for a bb bug: its timeline scroll keeper only counts a scroll as
 * the user's if it sees a wheel, touch or key event on the timeline. Wheel
 * events inside a sandboxed iframe (inline-vis artifacts) never reach this
 * document, so scrolling up over an artifact while pinned to the bottom gets
 * snapped back down. When a timeline scrolls with the pointer over one of its
 * iframes, tell the keeper the user did it, before its own scroll handler runs.
 */
function useIframeWheelBridge() {
  useEffect(() => {
    let hovered: HTMLIFrameElement | null = null;
    const onOver = (event: PointerEvent) => {
      hovered = event.target instanceof HTMLIFrameElement ? event.target : null;
    };
    // Capture on window runs before the keeper's listener on the scroller.
    const onScroll = (event: Event) => {
      const scroller = event.target;
      if (hovered === null || !(scroller instanceof HTMLElement)) return;
      if (!scroller.contains(hovered) || !hovered.matches(":hover")) return;
      scroller.dispatchEvent(new WheelEvent("wheel"));
    };
    document.addEventListener("pointerover", onOver, true);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerover", onOver, true);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, []);
}

function MessageRails() {
  useIframeWheelBridge();
  const timelines = useTimelines();
  return (
    <>
      <style>{STYLE}</style>
      {timelines.map((timeline, index) => (
        <Rail key={`${timeline.threadId}:${index}`} {...timeline} />
      ))}
    </>
  );
}

function stepFocused(threadId: string | null, direction: -1 | 1) {
  const controller =
    (threadId === null ? undefined : controllers.get(threadId)) ?? controllers.values().next().value;
  controller?.step(direction);
}

export default definePluginApp((app) => {
  app.slots.experimental_appOverlay({ id: "message-rail", component: MessageRails });
  app.commands.register({
    id: "previous-user-message",
    title: "Jump to previous user message",
    defaultShortcut: { key: "ArrowUp", mod: true, alt: true },
    isAvailable: (context) => context.threadId !== null,
    run: (context) => stepFocused(context.threadId, -1),
  });
  app.commands.register({
    id: "next-user-message",
    title: "Jump to next user message",
    defaultShortcut: { key: "ArrowDown", mod: true, alt: true },
    isAvailable: (context) => context.threadId !== null,
    run: (context) => stepFocused(context.threadId, 1),
  });
});
