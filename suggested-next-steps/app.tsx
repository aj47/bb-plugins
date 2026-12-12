// bb-plugin-suggested-next-steps — frontend entry.
//
// Renders ```next-steps fences in assistant messages as buttons. Click puts
// the suggestion in the composer and sends it after a short countdown that the
// user can cancel (Cancel, Esc, click the chip again, or type). Alt/Option-click
// (or a non-empty draft) inserts it without sending so nothing typed is lost.
import { useEffect, useRef, useState } from "react";
import type { MouseEvent } from "react";
import {
  definePluginApp,
  experimental_showErrorToast,
  useComposer,
  useSettings,
} from "@get-bb/plugin-sdk/app";
import type { ExperimentalCodeFenceRendererProps } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";

const MAX_STEPS = 4;
const MAX_STEP_LENGTH = 200;
const DEFAULT_DELAY_SECONDS = 3;
const MAX_DELAY_SECONDS = 30;

/** Fence body → trimmed suggestions. The body is model output: plain text only. */
function parseSteps(code: string): string[] {
  const steps: string[] = [];
  for (const raw of code.split("\n")) {
    const step = raw
      .trim()
      .replace(/^(?:[-*•]|\d+[.)])\s+/, "")
      .slice(0, MAX_STEP_LENGTH)
      .trim();
    if (step.length > 0 && !steps.includes(step)) steps.push(step);
    if (steps.length === MAX_STEPS) break;
  }
  return steps;
}

function useAutoSendConfig(): { autoSend: boolean; delayMs: number } {
  const { values } = useSettings();
  const autoSend = values?.autoSend !== false;
  const raw = Number(values?.autoSendDelaySeconds ?? DEFAULT_DELAY_SECONDS);
  const seconds = Number.isFinite(raw)
    ? Math.min(Math.max(raw, 0), MAX_DELAY_SECONDS)
    : DEFAULT_DELAY_SECONDS;
  return { autoSend, delayMs: seconds * 1000 };
}

interface Pending {
  step: string;
  start: number;
  deadline: number;
}

const startedAt = (pending: Pending) => pending.start;

function NextSteps({ code, status }: ExperimentalCodeFenceRendererProps) {
  const composer = useComposer();
  const { autoSend, delayMs } = useAutoSendConfig();
  const [sending, setSending] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ticker = useRef<ReturnType<typeof setInterval> | null>(null);

  function clearTimers() {
    if (timer.current) clearTimeout(timer.current);
    if (ticker.current) clearInterval(ticker.current);
    timer.current = null;
    ticker.current = null;
  }

  function cancel() {
    clearTimers();
    setPending(null);
  }

  async function send(step: string) {
    clearTimers();
    setPending(null);
    // The user edited or cleared the draft during the countdown: don't send.
    if (composer.text.trim() !== step) return;
    setSending(true);
    try {
      await composer.submit();
    } catch (error) {
      experimental_showErrorToast({ error, fallbackMessage: "Couldn't send the suggestion" });
    } finally {
      setSending(false);
    }
  }

  // Typing in the composer during the countdown cancels it and keeps the draft.
  // Wait until the draft has shown the suggestion once: `replace` may land a
  // render after the countdown starts.
  const seenStep = useRef(false);
  useEffect(() => {
    if (!pending) {
      seenStep.current = false;
      return;
    }
    if (composer.text.trim() === pending.step) seenStep.current = true;
    else if (seenStep.current) cancel();
  }, [composer.text, pending]);

  // Esc cancels the countdown.
  useEffect(() => {
    if (!pending) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") cancel();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [pending]);

  useEffect(() => clearTimers, []);

  if (status === "streaming") return null;
  const steps = parseSteps(code);
  if (steps.length === 0) return null;
  const available = composer.scope.kind === "thread";

  function choose(step: string, event: MouseEvent) {
    if (pending?.step === step) {
      cancel();
      return;
    }
    const ownDraft = pending !== null;
    if ((!composer.isEmpty && !ownDraft) || event.altKey) {
      cancel();
      composer.insert(step, { at: "end", block: !composer.isEmpty });
      composer.focus();
      return;
    }
    clearTimers();
    seenStep.current = false;
    composer.replace({ text: step, mentions: [] });
    composer.focus();
    if (!autoSend) {
      setPending(null);
      return;
    }
    if (delayMs === 0) {
      void send(step);
      return;
    }
    const start = Date.now();
    const deadline = start + delayMs;
    setNow(start);
    setPending({ step, start, deadline });
    ticker.current = setInterval(() => setNow(Date.now()), 200);
    timer.current = setTimeout(() => void send(step), delayMs);
  }

  const secondsLeft = pending ? Math.max(1, Math.ceil((pending.deadline - now) / 1000)) : 0;
  const hint = autoSend
    ? "Click to send after a short countdown · Option-click to edit first"
    : "Click to put in the composer";

  return (
    <div className="my-2 flex flex-col gap-2">
      <style>{KEYFRAMES}</style>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Suggested next steps" title={hint}>
        {steps.map((step) => {
          const active = pending?.step === step;
          return (
            <Button
              key={step}
              type="button"
              variant="outline"
              size="sm"
              className={
                "relative h-auto min-h-8 max-w-full overflow-hidden whitespace-normal rounded-full py-1.5 text-left " +
                (active ? "border-foreground/50 text-foreground" : "")
              }
              disabled={!available || sending}
              aria-pressed={active}
              onClick={(event) => choose(step, event)}
            >
              {active && pending && (
                <span
                  key={pending.deadline}
                  aria-hidden
                  data-sns-anim
                  className="pointer-events-none absolute inset-0 origin-left bg-foreground/15"
                  style={{ animation: `sns-fill ${pending.deadline - startedAt(pending)}ms linear forwards` }}
                />
              )}
              <span className="relative">{step}</span>
            </Button>
          );
        })}
      </div>
      {pending && (
        <div
          className="inline-flex w-fit items-center gap-2 rounded-full border border-input bg-muted/40 py-1 pl-1 pr-1 text-xs text-muted-foreground"
          role="status"
          aria-live="polite"
        >
          <CountdownRing
            key={pending.deadline}
            durationMs={pending.deadline - startedAt(pending)}
            label={secondsLeft}
          />
          <span>
            Sending in <span className="font-medium tabular-nums text-foreground">{secondsLeft}s</span>
          </span>
          <span className="hidden sm:inline">· type or Esc to stop</span>
          <Button type="button" variant="outline" size="sm" className="h-6 rounded-full px-2.5 text-xs" onClick={cancel}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="default"
            size="sm"
            className="h-6 rounded-full px-2.5 text-xs"
            onClick={() => void send(pending.step)}
          >
            Send now
          </Button>
        </div>
      )}
    </div>
  );
}

const RING_SIZE = 22;
const RING_STROKE = 2.5;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const KEYFRAMES = `
@keyframes sns-fill { from { transform: scaleX(0); } to { transform: scaleX(1); } }
@keyframes sns-ring { from { stroke-dashoffset: 0; } to { stroke-dashoffset: ${RING_CIRCUMFERENCE}; } }
@media (prefers-reduced-motion: reduce) { [data-sns-anim] { animation: none !important; } }
`;

/** Radial countdown: a ring that drains over `durationMs` around the seconds left. */
function CountdownRing({ durationMs, label }: { durationMs: number; label: number }) {
  const c = RING_SIZE / 2;
  return (
    <span className="relative inline-flex shrink-0 items-center justify-center" style={{ width: RING_SIZE, height: RING_SIZE }}>
      <svg width={RING_SIZE} height={RING_SIZE} className="-rotate-90" aria-hidden>
        <circle cx={c} cy={c} r={RING_RADIUS} fill="none" stroke="currentColor" strokeOpacity={0.2} strokeWidth={RING_STROKE} />
        <circle
          data-sns-anim
          cx={c}
          cy={c}
          r={RING_RADIUS}
          fill="none"
          stroke="currentColor"
          strokeWidth={RING_STROKE}
          strokeLinecap="round"
          strokeDasharray={RING_CIRCUMFERENCE}
          className="text-foreground"
          style={{ animation: `sns-ring ${durationMs}ms linear forwards` }}
        />
      </svg>
      <span className="absolute text-[10px] font-semibold tabular-nums text-foreground">{label}</span>
    </span>
  );
}

export default definePluginApp((app) => {
  app.slots.experimental_codeFenceRenderer({
    id: "next-steps",
    languages: ["next-steps"],
    component: NextSteps,
  });
});
