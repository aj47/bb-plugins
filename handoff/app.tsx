// bb-plugin-handoff — frontend entry.
//
// "Handoff from here" on every chat message opens a Handoff panel that starts
// a new thread, on any agent and model, whose first message points back at
// that message: `Continue from @thread:<id>#msg=<seq>`. It is bb's built-in
// "Handoff to new thread" (which always starts from the latest turn) anchored
// to the message you picked.
//
// Compiled by `bb plugin build` into dist/app.js + dist/app.css. React and
// @get-bb/plugin-sdk/app are provided by the BB app at load time.
import { useEffect, useMemo, useState } from "react";
import {
  definePluginApp,
  experimental_Icon as Icon,
  experimental_ProviderModelPicker as ProviderModelPicker,
  useBbNavigate,
  useSdk,
} from "@get-bb/plugin-sdk/app";
import type {
  ExperimentalProviderModelPickerValue,
  ExperimentalThreadActionTabProps,
  JsonValue,
} from "@get-bb/plugin-sdk/app";

const HANDOFF_TAB = {
  id: "handoff",
  context: { kind: "thread" as const },
  availability: "action" as const,
};

/** Params the message action passes to the panel; untrusted on read. */
interface HandoffParams {
  messageSeq: number | null;
  role: "user" | "assistant" | null;
  preview: string;
  selectedText: string;
}

function readParams(params: JsonValue | null): HandoffParams {
  const record =
    params !== null && typeof params === "object" && !Array.isArray(params)
      ? params
      : {};
  const seq = record.messageSeq;
  const role = record.role;
  const preview = record.preview;
  const selected = record.selectedText;
  return {
    messageSeq:
      typeof seq === "number" && Number.isInteger(seq) && seq >= 0 ? seq : null,
    role: role === "user" || role === "assistant" ? role : null,
    preview: typeof preview === "string" ? preview.slice(0, 600) : "",
    selectedText: typeof selected === "string" ? selected.slice(0, 4000) : "",
  };
}

type WorkspaceChoice = "same" | "worktree" | "personal";

const WORKSPACE_CHOICES: { value: WorkspaceChoice; label: string }[] = [
  { value: "same", label: "Same workspace" },
  { value: "worktree", label: "New worktree" },
  { value: "personal", label: "New personal workspace" },
];

function spawnEnvironment(choice: WorkspaceChoice, environmentId: string | null) {
  if (choice === "worktree") {
    return {
      type: "host" as const,
      workspace: {
        type: "managed-worktree" as const,
        baseBranch: { kind: "default" as const },
      },
    };
  }
  if (choice === "personal") {
    return { type: "host" as const, workspace: { type: "personal" as const } };
  }
  return environmentId === null
    ? { type: "project-default" as const }
    : { type: "reuse" as const, environmentId };
}

/** The handoff block, matching bb's own, anchored to one message. */
function handoffInput(args: {
  sourceThreadId: string;
  sourceTitle: string;
  projectId: string;
  messageSeq: number | null;
  selectedText: string;
  note: string;
}) {
  const ref = `@thread:${args.sourceThreadId}`;
  const lead = "Continue from ";
  const anchor = args.messageSeq === null ? "" : `#msg=${args.messageSeq}`;
  const parts = [`${lead}${ref}${anchor}`];
  if (args.messageSeq !== null) {
    parts.push(
      "Pick up from that message. Later messages in the source thread are not part of this handoff.",
    );
  }
  if (args.selectedText.trim() !== "") {
    parts.push(
      args.selectedText
        .trim()
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n"),
    );
  }
  if (args.note.trim() !== "") parts.push(args.note.trim());
  return [
    {
      type: "text" as const,
      text: parts.join("\n\n"),
      mentions: [
        {
          start: lead.length,
          end: lead.length + ref.length,
          resource: {
            kind: "thread" as const,
            projectId: args.projectId,
            threadId: args.sourceThreadId,
            label: args.sourceTitle,
          },
        },
      ],
    },
  ];
}

interface SourceThread {
  projectId: string;
  title: string;
  environmentId: string | null;
  permissionMode: "accept-edits" | "auto" | "full" | null;
}

function useSourceThread(threadId: string) {
  const sdk = useSdk();
  const [source, setSource] = useState<SourceThread | null>(null);
  const [execution, setExecution] =
    useState<ExperimentalProviderModelPickerValue | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const [thread, options] = await Promise.all([
          sdk.threads.get({ threadId, signal: controller.signal }),
          sdk.threads.defaultExecutionOptions({ threadId }).catch(() => null),
        ]);
        if (controller.signal.aborted) return;
        setSource({
          projectId: thread.projectId,
          title: thread.title ?? thread.titleFallback ?? threadId,
          environmentId: thread.environmentId,
          permissionMode: options?.permissionMode ?? null,
        });
        setExecution({
          providerId: thread.providerId,
          model: options?.model ?? "",
          reasoningLevel: options?.reasoningLevel ?? "medium",
          ...(options?.serviceTier ? { serviceTier: options.serviceTier } : {}),
        });
      } catch (cause) {
        if (controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    })();
    return () => controller.abort();
  }, [sdk, threadId]);
  return { source, execution, setExecution, error };
}

function HandoffPanel({ threadId, params }: ExperimentalThreadActionTabProps) {
  const sdk = useSdk();
  const navigate = useBbNavigate();
  const handoff = useMemo(() => readParams(params), [params]);
  const { source, execution, setExecution, error: loadError } =
    useSourceThread(threadId);
  const [note, setNote] = useState("");
  const [workspace, setWorkspace] = useState<WorkspaceChoice>("same");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ready = source !== null && execution !== null && execution.model !== "";

  const submit = async () => {
    if (pending || !ready) return;
    setPending(true);
    setError(null);
    try {
      const created = await sdk.threads.spawn({
        projectId: source.projectId,
        environment: spawnEnvironment(workspace, source.environmentId),
        providerId: execution.providerId,
        model: execution.model,
        reasoningLevel: execution.reasoningLevel,
        ...(execution.serviceTier ? { serviceTier: execution.serviceTier } : {}),
        ...(source.permissionMode === null
          ? {}
          : { permissionMode: source.permissionMode }),
        executionInputSources: {
          providerId: "explicit",
          model: "explicit",
          reasoningLevel: "explicit",
          ...(source.permissionMode === null ? {} : { permissionMode: "explicit" }),
          ...(execution.serviceTier ? { serviceTier: "explicit" } : {}),
        },
        startedOnBehalfOf: null,
        input: handoffInput({
          sourceThreadId: threadId,
          sourceTitle: source.title,
          projectId: source.projectId,
          messageSeq: handoff.messageSeq,
          selectedText: handoff.selectedText,
          note,
        }),
      });
      navigate.toThread(created.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  };

  const anchorLabel =
    handoff.messageSeq === null
      ? "Hands off the whole conversation."
      : handoff.role === "user"
        ? "Hands off from this request."
        : "Hands off from this reply.";

  return (
    <div className="flex flex-col gap-4 text-sm">
      <div>
        <p className="text-muted-foreground">{anchorLabel}</p>
        {handoff.selectedText !== "" || handoff.preview !== "" ? (
          <blockquote className="mt-2 line-clamp-6 whitespace-pre-wrap rounded-md border border-border bg-card px-3 py-2 text-xs text-muted-foreground">
            {handoff.selectedText !== "" ? handoff.selectedText : handoff.preview}
          </blockquote>
        ) : null}
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="font-medium">Agent and model</span>
        {execution === null ? (
          <p className="text-muted-foreground">
            {loadError === null ? "Loading…" : loadError}
          </p>
        ) : (
          <ProviderModelPicker
            value={execution}
            onChange={setExecution}
            {...(source?.environmentId
              ? {
                  routing: {
                    kind: "environment" as const,
                    environmentId: source.environmentId,
                  },
                }
              : {})}
          />
        )}
      </div>
      <label className="flex flex-col gap-1.5">
        <span className="font-medium">Instructions (optional)</span>
        <textarea
          value={note}
          onChange={(event) => setNote(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              void submit();
            }
          }}
          rows={4}
          placeholder="What the new thread should do next"
          className="w-full resize-y rounded-md border border-input bg-transparent px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        />
      </label>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 font-medium">Workspace</legend>
        {WORKSPACE_CHOICES.map((choice) => (
          <label key={choice.value} className="flex items-center gap-2">
            <input
              type="radio"
              name="handoff-workspace"
              value={choice.value}
              checked={workspace === choice.value}
              onChange={() => setWorkspace(choice.value)}
            />
            {choice.label}
          </label>
        ))}
      </fieldset>
      {error === null ? null : (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div>
        <button
          type="button"
          onClick={() => void submit()}
          disabled={pending || !ready}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50"
        >
          <Icon name="MessageSquarePlus" className="size-4" aria-hidden />
          {pending ? "Handing off…" : "Hand off"}
        </button>
      </div>
    </div>
  );
}

export default definePluginApp((app) => {
  app.slots.experimental_tab({
    ...HANDOFF_TAB,
    title: "Handoff",
    icon: "MessageSquarePlus",
    tooltip: "Hand off this thread to a new thread",
    layout: "padded",
    component: HandoffPanel,
  });
  app.slots.messageAction({
    id: "handoff-from-here",
    title: "Handoff from here",
    icon: "MessageSquarePlus",
    run: ({ message, selectedText, experimental_panel }) => {
      experimental_panel.openTab({
        tab: HANDOFF_TAB,
        title: "Handoff",
        params: {
          messageSeq: message.experimental_messageSeq,
          role: message.role,
          preview: message.text.slice(0, 600),
          selectedText: selectedText ?? "",
        },
      });
    },
  });
});
