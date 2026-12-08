// bb-plugin-suggested-next-steps — frontend entry.
//
// Renders ```next-steps fences in assistant messages as one "Next steps"
// button that opens the suggestions in a dropdown (a bottom sheet on phones).
// Picking one sends it; Alt/Option-click (or a non-empty draft) inserts it into
// the composer instead so nothing the user typed is lost.
import { useRef, useState } from "react";
import { definePluginApp, useComposer } from "@get-bb/plugin-sdk/app";
import type { ExperimentalCodeFenceRendererProps } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const MAX_STEPS = 4;
const MAX_STEP_LENGTH = 200;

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

function NextSteps({ code, status }: ExperimentalCodeFenceRendererProps) {
  const composer = useComposer();
  const [sending, setSending] = useState(false);
  // Radix's onSelect carries no modifier keys, so remember Alt from the pointer.
  const altKey = useRef(false);
  if (status === "streaming") return null;
  const steps = parseSteps(code);
  if (steps.length === 0) return null;
  const available = composer.scope.kind === "thread";

  async function choose(step: string, edit: boolean) {
    if (!composer.isEmpty || edit) {
      composer.insert(step, { at: "end", block: !composer.isEmpty });
      composer.focus();
      return;
    }
    setSending(true);
    try {
      composer.replace({ text: step, mentions: [] });
      await composer.submit();
    } catch {
      // bb shows its own toast when a send fails; leave the text in the draft.
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="my-2">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 rounded-full"
            disabled={!available || sending}
          >
            <Icon name="Sparkles" className="size-3.5" />
            Next steps
            <span className="text-muted-foreground">{steps.length}</span>
            <Icon name="ChevronDown" className="size-3.5 text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-w-sm" mobileTitle="Next steps">
          {steps.map((step) => (
            <DropdownMenuItem
              key={step}
              className="whitespace-normal"
              title="Click to send · Option-click to edit first"
              onPointerDown={(event) => (altKey.current = event.altKey)}
              onKeyDown={() => (altKey.current = false)}
              onSelect={() => {
                const edit = altKey.current;
                altKey.current = false;
                void choose(step, edit);
              }}
            >
              {step}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.experimental_codeFenceRenderer({
    id: "next-steps",
    languages: ["next-steps"],
    component: NextSteps,
  });
});
