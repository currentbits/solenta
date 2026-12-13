/**
 * ThreadView, the centre pane: messages, tool groups, empty states.
 *
 * This file exists because ThreadView had ZERO render coverage. timeline.ts is
 * pure and well tested, but nothing proved the component calls buildTimeline or
 * paints what it returns. A reviewer twice deleted user-visible wiring at a
 * call site while the suite, tsc and vite build stayed green.
 *
 * Run: node --import=./test/support/render.mjs --test test/threadView.test.tsx
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, it, afterEach, beforeEach } from "node:test";
import { fileURLToPath } from "node:url";
import { useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { inAct, mount, unmountAll } from "./support/dom.ts";
import { setTranscriptViewMode } from "../src/uiPrefs";
import { resetComposerSession } from "../src/composerSession";
import { ThreadView } from "../src/components/ThreadView";
import { ChangesPanel } from "../src/components/thread/ChangesPanel";
// Warm the lazy chunk: a cold import() can outlast flush() on a loaded CI
// runner, then resolves outside act() and fails the next test's console check.
import "../src/components/HtmlPage";
import styles from "../src/components/ThreadView.module.css";
import fileDiffStyles from "../src/components/FileDiffLayout.module.css";
import { routineWorkerActivitySummary } from "../src/workerActivity";
import { noticeRest, workerResults } from "../src/workerResult";
import { TRANSCRIPT_WINDOW } from "../src/transcriptWindow";
// Warm the lazy html page chunk (#1525): a cold import() can outlast a few
// flushes on a loaded CI runner, as it did in htmlFence.test.tsx.
import "../src/components/HtmlPage";
import type {
  AttachmentInfo,
  CoderApi,
  ChatMessage,
  DiffResult,
  PendingPermissionInfo,
  ProjectInfo,
  ProviderInfo,
  ProviderUsage,
  RunArtifactInfo,
  RunStatInfo,
  SessionUsage,
  ThreadDetail,
  ThreadInfo,
  WorkLogItem,
  WorkSuggestion,
  WorkflowTemplateInfo,
} from "../src/shared/ipc";
import { setChatWidth, setUsageLimitsStripEnabled } from "../src/uiPrefs";

const project: ProjectInfo = {
  id: "p1",
  slug: "owner/repo",
  name: "repo",
  path: "/tmp/repo",
};

const providers: ProviderInfo[] = [
  {
    id: "claude",
    name: "Claude Code",
    available: true,
    supportsResume: true,
    models: [],
    modelInfo: [],
    efforts: [],
  },
];

const workflows: WorkflowTemplateInfo[] = [];

const FRESH = Date.now();

function thread(over: Partial<ThreadInfo> = {}): ThreadInfo {
  return {
    id: "t1",
    projectId: "p1",
    title: "fix the centre pane",
    branch: "coder/fix-centre-pane-abc123",
    prNumber: null,
    prUrl: null,
    status: "idle",
    createdAt: FRESH,
    updatedAt: FRESH,
    runStartedAt: null,
    archived: false,
    settledOverride: null,
    settledAt: null,
    pinnedAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    lastVisitedAt: null,
    prState: null,
    provider: "claude",
    model: null,
    sessionId: null,
    permissionMode: "default",
    reasoningEffort: null,
    worktreePath: "/tmp/wt",
    ...over,
  };
}

function msg(over: Partial<ChatMessage> & Pick<ChatMessage, "role" | "text">): ChatMessage {
  return {
    id: over.id ?? `m-${over.role}-${over.createdAt ?? 1}`,
    role: over.role,
    text: over.text,
    createdAt: over.createdAt ?? 1,
    runId: over.runId ?? null,
    tool: over.tool,
    fromThread: over.fromThread,
    attachments: over.attachments,
    thinking: over.thinking,
    sessionBoundary: over.sessionBoundary,
    steer: over.steer,
    pdfText: over.pdfText,
    fromNotice: over.fromNotice,
  };
}

function work(over: Partial<WorkLogItem> & Pick<WorkLogItem, "label">): WorkLogItem {
  return {
    id: over.id ?? `w-${over.label}`,
    runId: over.runId ?? "run-1",
    label: over.label,
    done: over.done ?? false,
    timestamp: over.timestamp ?? 50,
  };
}

function detail(over: Partial<ThreadDetail> = {}): ThreadDetail {
  return {
    thread: over.thread ?? thread(),
    messages: over.messages ?? [],
    workLog: over.workLog ?? [],
    workflow: over.workflow ?? null,
    usage: over.usage ?? null,
    pendingPermission: over.pendingPermission,
    artifacts: over.artifacts,
    hasOlderMessages: over.hasOlderMessages,
    totalMessageCount: over.totalMessageCount,
  };
}

function suggestion(
  over: Partial<WorkSuggestion> & Pick<WorkSuggestion, "id" | "title">,
): WorkSuggestion {
  return {
    prompt: over.prompt ?? "Do the thing in its own thread.",
    status: over.status ?? "open",
    at: over.at ?? FRESH,
    ...over,
  };
}

/** Right-click: fires the DOM `contextmenu` event the real browser sends. */
async function rightClickOn(m: { flush(): Promise<void> }, el: Element) {
  await inAct(() => {
    el.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: 10,
        clientY: 10,
      }),
    );
  });
  await m.flush();
}

/**
 * Copy Image (issue #1801) reads the image's already-on-screen src back as a
 * Blob (fetch) and hands it to the Clipboard API -- no IPC. Stub all three
 * jsdom-missing pieces so the renderer path is exercised end to end.
 */
function stubImageClipboard() {
  const fetched: string[] = [];
  const copied: unknown[] = [];
  const prevFetch = globalThis.fetch;
  const prevClipboardItem = (globalThis as { ClipboardItem?: unknown })
    .ClipboardItem;
  const prevClipboard = (navigator as { clipboard?: unknown }).clipboard;
  (globalThis as { fetch: typeof fetch }).fetch = (async (src: string) => {
    fetched.push(src);
    return { ok: true, blob: async () => ({ type: "image/png" }) };
  }) as typeof fetch;
  (globalThis as { ClipboardItem?: unknown }).ClipboardItem = class {
    data: unknown;
    constructor(data: unknown) {
      this.data = data;
    }
  };
  Object.defineProperty(navigator, "clipboard", {
    value: {
      write: async (items: unknown[]) => {
        copied.push(...items);
      },
    },
    configurable: true,
  });
  return {
    fetched,
    copied,
    restore: () => {
      globalThis.fetch = prevFetch;
      (globalThis as { ClipboardItem?: unknown }).ClipboardItem =
        prevClipboardItem;
      Object.defineProperty(navigator, "clipboard", {
        value: prevClipboard,
        configurable: true,
      });
    },
  };
}

const noopAsync = async () => {};
const noopSave = async () =>
  ({ id: "wf", name: "standard", phases: [] }) as WorkflowTemplateInfo;
// Hoisted (not inline in view()) so repeated view() calls in a rerender loop
// hand ChangesPanel the SAME onCommit/onRevert/onSuggest reference every
// time, the way a real caller's useCallback'd props would (#1787 render test).
const defaultOnCommitChanges = async () => ({ subject: "x" });
const defaultOnRevertFile = async (path: string) => ({ path });
const defaultOnSuggestCommitMessage = async () => ({ message: "feat: x" });

function view(props: {
  presentationHidden?: boolean;
  detail?: ThreadDetail | null;
  detailError?: string | null;
  onRetryDetail?: () => void;
  onLoadOlderMessages?: (threadId: string) => void;
  onEnsureFullHistory?: (threadId: string) => void;
  hasProjects?: boolean;
  project?: ProjectInfo | null;
  changesOpen?: boolean;
  onViewChanges?: () => void;
  runStats?: (threadId: string) => Promise<RunStatInfo[]>;
  onFetchTurnDiff?: (threadId: string, sha: string) => Promise<DiffResult>;
  restoreCheckpoint?: (threadId: string, sha: string) => Promise<void>;
  onLoadImage?: (name: string) => Promise<string | null>;
  onLoadAttachmentImage?: (path: string) => Promise<string | null>;
  onDropAttachmentFiles?: (
    files: File[],
    folders?: import("../src/dropFiles").DroppedFolder[],
  ) => Promise<AttachmentInfo[]>;
  onResolvePaths?: (
    paths: string[],
  ) => Promise<Array<{ path: string; abs: string | null }>>;
  onOpenWorkspacePath?: (
    abs: string,
    opts?: { reveal?: boolean },
  ) => void | Promise<void>;
  onFetchDiff?: () => Promise<DiffResult>;
  onFetchReviewContext?: () => Promise<{
    annotation: unknown;
    symbols: Array<{ name: string; path: string }>;
    acceptedHunks: string[];
  }>;
  onStartSuggestion?: (s: WorkSuggestion) => void | Promise<void>;
  onFileSuggestion?: (s: WorkSuggestion) => void | Promise<void>;
  onDismissSuggestion?: (s: WorkSuggestion) => void | Promise<void>;
  onResolveMcpProposal?: CoderApi["mcp"]["resolveProposal"];
  onOpenAutomations?: (automationId?: string) => void;
  onIntegrateWorker?: (workerThreadId: string) => Promise<void>;
  revealMessageId?: string | null;
  onSelectThread?: (id: string) => void;
  returnToView?: "planboard" | "kanban" | "activity" | "digest" | "prs" | "insights";
  onReturnToView?: () => void;
  onStartRun?: (
    prompt: string,
    threadId?: string,
    attachments?: AttachmentInfo[],
  ) => void | Promise<void>;
  onRewindAndResubmit?: (
    messageId: string,
    prompt: string,
    restoreFiles?: boolean,
    attachments?: AttachmentInfo[],
  ) => void | Promise<void>;
  onRedirectPermission?: (
    requestId: string,
    prompt: string,
    attachments?: AttachmentInfo[],
  ) => void | Promise<void>;
  onPickDirectory?: () => Promise<string | null>;
  onListSnapWindows?: () => Promise<Array<{ id: string; name: string }>>;
  onCaptureSnapWindow?: (
    sourceId: string,
  ) => Promise<AttachmentInfo | null>;
  queuedPrompt?: string | null;
  queuedItems?: string[] | null;
  onEditQueued?: (prompt: string, items?: string[]) => void | Promise<void>;
  onCancelQueued?: () => void;
  onRetryQueued?: () => void;
  loadProviderLimits?: () => Promise<ProviderUsage[]>;
  onRenameThread?: (title: string) => void | Promise<void>;
  onRegenerateTitle?: () => void | Promise<void>;
  onDuplicateThread?: () => void | Promise<void>;
}) {
  return (
    <ThreadView
      presentationHidden={props.presentationHidden}
      detail={props.detail === undefined ? detail() : props.detail}
      detailError={props.detailError}
      onRetryDetail={props.onRetryDetail}
      onLoadOlderMessages={props.onLoadOlderMessages}
      onEnsureFullHistory={props.onEnsureFullHistory}
      project={props.project === undefined ? project : props.project}
      providers={providers}
      workflows={workflows}
      hasProjects={props.hasProjects ?? true}
      onAddProject={() => {}}
      onStartRun={props.onStartRun ?? (() => {})}
      onRewindAndResubmit={props.onRewindAndResubmit}
      onStartWorkflow={() => {}}
      onSaveWorkflow={noopSave}
      onRemoveWorkflow={noopAsync}
      onStopRun={() => {}}
      queuedPrompt={props.queuedPrompt}
      queuedItems={props.queuedItems}
      onEditQueued={props.onEditQueued}
      onCancelQueued={props.onCancelQueued}
      onRetryQueued={props.onRetryQueued}
      onSetPermissionMode={() => {}}
      onRespondPermission={() => {}}
      onRedirectPermission={props.onRedirectPermission}
      onSetProvider={() => {}}
      onSetReasoningEffort={() => {}}
      onSetArchived={() => {}}
      onDeleteThread={() => {}}
      changesOpen={props.changesOpen ?? false}
      changesNonce={0}
      onCloseChanges={() => {}}
      onViewChanges={props.onViewChanges}
      runStats={props.runStats}
      onFetchTurnDiff={props.onFetchTurnDiff}
      restoreCheckpoint={props.restoreCheckpoint}
      onFetchDiff={
        props.onFetchDiff ??
        (async () => ({ files: [], patch: "", truncated: false }))
      }
      onFetchReviewContext={props.onFetchReviewContext}
      onCommitChanges={defaultOnCommitChanges}
      onRevertFile={defaultOnRevertFile}
      onSuggestCommitMessage={defaultOnSuggestCommitMessage}
      onPush={async () => ({ remote: "origin", branch: "main" })}
      onLoadImage={props.onLoadImage}
      onLoadAttachmentImage={props.onLoadAttachmentImage}
      onDropAttachmentFiles={props.onDropAttachmentFiles}
      onResolvePaths={props.onResolvePaths}
      onOpenWorkspacePath={props.onOpenWorkspacePath}
      onStartSuggestion={props.onStartSuggestion}
      onFileSuggestion={props.onFileSuggestion}
      onDismissSuggestion={props.onDismissSuggestion}
      onResolveMcpProposal={props.onResolveMcpProposal}
      onOpenAutomations={props.onOpenAutomations}
      onIntegrateWorker={props.onIntegrateWorker}
      revealMessageId={props.revealMessageId}
      onSelectThread={props.onSelectThread}
      returnToView={props.returnToView}
      onReturnToView={props.onReturnToView}
      onPickDirectory={props.onPickDirectory}
      onListSnapWindows={props.onListSnapWindows}
      onCaptureSnapWindow={props.onCaptureSnapWindow}
      loadProviderLimits={props.loadProviderLimits}
      onRenameThread={props.onRenameThread}
      onRegenerateTitle={props.onRegenerateTitle}
      onDuplicateThread={props.onDuplicateThread}
    />
  );
}

function render(props: Parameters<typeof view>[0] = {}): string {
  return renderToStaticMarkup(view(props));
}

function toolGroupToggle(root: { query: (sel: string) => Element | null }): Element | null {
  return root.query("[data-tool-group] button");
}

/** Interactive open/close tags must never nest (button or anchor inside same). */
function assertNoNestedInteractive(html: string): void {
  const opens = [...html.matchAll(/<\/?button\b|<\/?a\b/g)];
  // Cardinality guard: with no interactive elements at all (a component that
  // rendered null) the loop body never runs and this asserts nothing.
  assert.ok(
    opens.length > 0,
    "expected interactive elements to check, found none",
  );
  let depth = 0;
  for (const m of opens) {
    const tag = m[0];
    if (tag.startsWith("</")) {
      // Floor at zero: a stray close tag earlier in the document would drive
      // depth negative and let a genuinely nested pair slip through later.
      depth = Math.max(0, depth - 1);
    } else {
      depth += 1;
      assert.ok(
        depth <= 1,
        `interactive element nested inside another at index ${m.index}`,
      );
    }
  }
}

afterEach(() => {
  unmountAll();
  setTranscriptViewMode("normal");
  resetComposerSession();
  setUsageLimitsStripEnabled(false);
  setChatWidth("default");
});

describe("ThreadView empty states", () => {
  it("renders a pending connector proposal and routes desktop approval with its thread identity", async () => {
    const proposal = { id: "proposal-thread", reviewToken: "review-token", action: "add" as const, status: "pending" as const, at: Date.now(), config: {
      name: "chat-tools", transport: "http" as const, url: "https://tools.example/mcp", envNames: [], headerNames: [],
    } };
    const calls: unknown[] = [];
    const m = await mount(view({ detail: detail({ thread: thread({ mcpProposals: [proposal] }) }),
      onResolveMcpProposal: async (input) => { calls.push(input); return { ...proposal, status: "approved" }; },
    }));
    assert.ok(m.query('[aria-label="chat-tools MCP proposal"]'));
    await m.click(m.byText("Review connection"));
    await m.click(m.byText("Approve connector"));
    assert.equal((calls[0] as {threadId:string}).threadId, "t1");
    assert.match(m.text(), /Connector approved/);
    await m.rerender(view({ detail: detail({ thread: thread({ id: "t2" }) }) }));
    assert.equal(m.query('[aria-label="chat-tools MCP proposal"]'), null);
  });
  it("asks for a project when none are registered", () => {
    const html = render({ hasProjects: false, detail: null });
    assert.ok(
      html.includes("Add a project to get started"),
      `expected project empty state, got: ${html.slice(0, 200)}`,
    );
    assert.ok(html.includes("Add project"), "must offer an add-project action");
  });

  it("asks to select a thread when none is open", () => {
    const html = render({ detail: null });
    assert.ok(
      html.includes("Select a thread"),
      `expected no-thread state, got: ${html.slice(0, 200)}`,
    );
  });

  it("shows the load failure with a retry action instead of the neutral empty state (issue #82)", () => {
    const html = render({ detail: null, detailError: "disk on fire" });
    assert.ok(
      html.includes("Couldn’t load this thread"),
      `expected error state, got: ${html.slice(0, 200)}`,
    );
    assert.ok(html.includes("disk on fire"), "the failure message must render");
    assert.ok(
      !html.includes("Select a thread"),
      "a failed load must not masquerade as no selection",
    );
    // Retry only renders when the caller hands a retry callback.
    assert.ok(!html.includes("Retry"), "no retry button without onRetryDetail");
    const withRetry = render({
      detail: null,
      detailError: "disk on fire",
      onRetryDetail: () => {},
    });
    assert.ok(withRetry.includes("Retry"), "retry action must be offered");
  });

  it("keeps Back to Activity on a missing thread so return is still possible (#942)", () => {
    const html = render({
      detail: null,
      detailError: "thread gone",
      returnToView: "activity",
      onReturnToView: () => {},
    });
    assert.ok(html.includes("Back to Activity"));
    assert.ok(html.includes('data-return-to="activity"'));
    assert.ok(html.includes('type="button"'));
  });

  it("shows the new-thread hero when the open thread has no messages (#1411)", () => {
    const html = render({ detail: detail({ messages: [], workLog: [] }) });
    assert.ok(
      html.includes("What should we build in") && html.includes("owner/repo"),
      `expected empty-thread prompt, got: ${html.slice(0, 240)}`,
    );
  });
});

describe("ThreadView goal chip (#1531)", () => {
  const started = (over: Partial<ThreadInfo>) =>
    detail({
      thread: thread(over),
      messages: [msg({ id: "u1", role: "user", text: "go", createdAt: 1 })],
    });

  it("is absent without a goal", () => {
    assert.ok(!render({ detail: started({}) }).includes("data-goal-chip"));
  });

  it("shows objective and status in the header; × sends /goal clear", async () => {
    const sent: string[] = [];
    const objective = "every flaky electron test fixed and green three runs in a row";
    const m = await mount(
      view({
        detail: started({
          goal: { objective, status: "complete", tokensUsed: 1200, setAt: 1 },
        }),
        onStartRun: (p) => {
          sent.push(p);
        },
      }),
    );
    await m.flush();
    const chip = m.query("[data-thread-header] [data-goal-chip]");
    assert.ok(chip, "chip renders in the header");
    assert.equal(chip!.getAttribute("data-goal-status"), "complete");
    assert.match(chip!.textContent ?? "", /done/);
    assert.match(chip!.getAttribute("title") ?? "", new RegExp(`${objective}$`));
    assert.match(chip!.getAttribute("title") ?? "", /1,200 tokens/);
    await m.click(m.query("[data-goal-clear]"));
    assert.deepEqual(sent, ["/goal clear"]);
    m.unmount();
  });

  it("reads active for providers without native status", () => {
    const html = render({
      detail: started({ goal: { objective: "ship", status: "active", setAt: 1 } }),
    });
    assert.ok(html.includes('data-goal-status="active"'));
    assert.ok(html.includes(">active<"));
  });
});

describe("ThreadView sandbox badge", () => {
  it("hides the badge when the thread has no computed sandbox", () => {
    const html = render();
    assert.ok(
      !html.includes("data-sandbox-badge"),
      "absent sandbox must not invent a badge",
    );
  });

  it("renders yes/no in Thread details with the reason on title", async () => {
    const shown = async (sandbox: { sandboxed: boolean; reason: string }) => {
      // A started thread: a draft's header has no details card (#1411).
      const m = await mount(
        view({
          detail: detail({
            thread: thread({ sandbox }),
            messages: [msg({ id: "u1", role: "user", text: "go", createdAt: 1 })],
          }),
        }),
      );
      await m.flush();
      assert.equal(m.query("[data-sandbox-badge]"), null, "badge stays out of the header row");
      await m.click(m.query("[data-thread-details-btn]"));
      const badge = m.query("[data-sandbox-badge]");
      assert.ok(badge, "badge renders in Thread details");
      const out = {
        sandboxed: badge!.getAttribute("data-sandboxed"),
        text: badge!.textContent,
        title: badge!.getAttribute("title"),
      };
      m.unmount();
      return out;
    };

    const yes = await shown({
      sandboxed: true,
      reason: "Codex default sandbox; runs locally as your user",
    });
    assert.equal(yes.sandboxed, "yes");
    assert.equal(yes.text, "Sandboxed");
    assert.equal(yes.title, "Codex default sandbox; runs locally as your user");

    const no = await shown({
      sandboxed: false,
      reason: "Claude --permission-mode bypassPermissions (not gated); runs locally as your user",
    });
    assert.equal(no.sandboxed, "no");
    assert.equal(no.text, "Not sandboxed");
    assert.match(no.title ?? "", /bypassPermissions/);
  });
});

describe("ThreadView model and effort history (#1927)", () => {
  it("renders change dividers and historical footers after provider and effort changes", () => {
    const initial = { provider: "codex", model: "gpt-6.1-sol", reasoningEffort: "high" };
    const next = { provider: "claude", model: "claude-opus-5-5", reasoningEffort: "low" };
    const messages: ChatMessage[] = [
      { id: "boundary1", role: "event", text: "Model and effort", runId: "r1", createdAt: 1, runConfiguration: initial },
      msg({ id: "answer1", role: "assistant", text: "old answer", runId: "r1", createdAt: 2 }),
      { id: "boundary2", role: "event", text: "Model and effort", runId: "r2", createdAt: 3, runConfiguration: initial },
      { id: "boundary3", role: "event", text: "Model and effort", runId: "r3", createdAt: 4, runConfiguration: next },
      msg({ id: "answer3", role: "assistant", text: "new answer", runId: "r3", createdAt: 5 }),
      msg({ id: "legacy", role: "assistant", text: "legacy answer", runId: "old", createdAt: 6 }),
    ];
    const html = renderToStaticMarkup(view({ detail: detail({ messages,
      thread: thread({ provider: "grok", model: "grok-4.7", reasoningEffort: "medium" }),
    }) }));
    assert.equal((html.match(/aria-label="Model and effort"/g) ?? []).length, 2);
    assert.match(html, /codex · gpt-6.1-sol · high effort/);
    assert.match(html, /claude · opus 5.5 · low effort/);
    const root = document.createElement("div");
    root.innerHTML = html;
    assert.match(root.querySelector('[data-msg="answer1"] footer')!.textContent!, /codex · gpt-6.1-sol · high/);
    assert.match(root.querySelector('[data-msg="answer3"] footer')!.textContent!, /claude · opus 5.5 · low/);
    assert.doesNotMatch(root.querySelector('[data-msg="legacy"] footer')!.textContent!, /grok|medium|gpt|opus/);
  });
});

describe("ThreadView message roles", () => {
  it("renders user and assistant messages with distinct structure", () => {
    const html = render({
      detail: detail({
        messages: [
          msg({ id: "u1", role: "user", text: "USER_ONLY_PROMPT", createdAt: 10 }),
          msg({
            id: "a1",
            role: "assistant",
            text: "ASSISTANT_ONLY_REPLY",
            createdAt: 20,
          }),
        ],
      }),
    });
    assert.ok(html.includes("USER_ONLY_PROMPT"), "user text must appear");
    assert.ok(html.includes("ASSISTANT_ONLY_REPLY"), "assistant text must appear");
    // User messages use the userBubble; assistant uses plain <p> paragraphs.
    assert.ok(
      html.includes("userBubble"),
      "user role must render through the user bubble path",
    );
    const userIdx = html.indexOf("USER_ONLY_PROMPT");
    const asstIdx = html.indexOf("ASSISTANT_ONLY_REPLY");
    assert.ok(userIdx >= 0 && asstIdx >= 0 && userIdx < asstIdx, "order must be chronological");
    // Assistant text lives in a <p>, not the user bubble.
    const asstSlice = html.slice(asstIdx - 40, asstIdx + 40);
    assert.ok(
      asstSlice.includes("<p>") || asstSlice.includes("<p "),
      `assistant text must be in a paragraph, got near: ${asstSlice}`,
    );
    assert.ok(
      !asstSlice.includes("userBubble"),
      "assistant text must not share the user bubble class",
    );
  });

  it("highlights a leading recognized /command in a sent message (#1805)", () => {
    const html = render({
      detail: detail({
        messages: [
          msg({ id: "u1", role: "user", text: "/compact ship it", createdAt: 10 }),
          msg({ id: "u2", role: "user", text: "/foo bar", createdAt: 20 }),
        ],
      }),
    });
    // The recognized token is its own span; the rest of the text follows as
    // a plain sibling, so the two never sit in one contiguous string.
    const cmdIdx = html.indexOf("/compact");
    assert.ok(cmdIdx >= 0, "the /compact token must render");
    assert.match(
      html.slice(cmdIdx - 80, cmdIdx + 40),
      /data-slash-command=""[^>]*>\/compact<\/span>/,
      "expected /compact inside a slash-command span",
    );
    assert.ok(html.includes("ship it"), "the rest of the message still renders");

    // An unrecognized /foo is never split out of its sentence.
    const unknownIdx = html.indexOf("/foo bar");
    assert.ok(unknownIdx >= 0, "/foo bar renders as one plain string");
    assert.doesNotMatch(
      html.slice(unknownIdx - 80, unknownIdx),
      /data-slash-command/,
      "an unrecognized /foo must not be highlighted",
    );
  });

  it("renders a durable fresh-context divider while keeping the earlier transcript", () => {
    const html = render({ detail: detail({ messages: [
      msg({ id: "before", role: "assistant", text: "Earlier conversation", createdAt: 4 }),
      msg({ id: "boundary", role: "event", sessionBoundary: true, text: "Fresh agent context", createdAt: 5 }),
      msg({ id: "after", role: "user", text: "New conversation", createdAt: 6 }),
    ] }) });
    assert.match(html, /role="separator"/);
    assert.match(html, /aria-label="Fresh agent context"/);
    assert.match(html, /Earlier conversation/);
    assert.match(html, /New conversation/);
  });

  it("renders event messages as event lines, not as cards or user bubbles", () => {
    const html = render({
      detail: detail({
        messages: [
          msg({ id: "e1", role: "event", text: "EVENT_STATUS_LINE", createdAt: 5 }),
        ],
      }),
    });
    assert.ok(html.includes("EVENT_STATUS_LINE"));
    assert.ok(html.includes("eventLine"), "events use the event line class");
    assert.ok(
      html.includes('data-step="tool"'),
      "events render as quiet one-line steps (#1429)",
    );
    const near = html.slice(
      html.indexOf("EVENT_STATUS_LINE") - 80,
      html.indexOf("EVENT_STATUS_LINE") + 20,
    );
    assert.ok(!near.includes("userBubble"), "events must not look like user messages");
    assert.ok(!near.includes("card"), "events must not use .card chrome");
  });

  it("collapses consecutive tools into one summary group", () => {
    const html = render({
      detail: detail({
        messages: [
          msg({
            id: "t1",
            role: "tool",
            text: "Read: a.ts",
            createdAt: 15,
            runId: "run-1",
            tool: {
              id: "tc1",
              name: "Read",
              input: "a.ts",
              output: "ok",
              done: true,
              isError: false,
            },
          }),
          msg({
            id: "t2",
            role: "tool",
            text: "Read: b.ts",
            createdAt: 16,
            runId: "run-1",
            tool: {
              id: "tc2",
              name: "Read",
              input: "b.ts",
              output: "ok",
              done: true,
              isError: false,
            },
          }),
        ],
      }),
    });
    assert.ok(html.includes("Read 2 files"), "summary sentence");
    assert.ok(html.includes("data-tool-group"), "group landmark");
    assert.ok(!html.includes("toolCard"), "collapsed group is not a tool tile");
    assert.ok(!html.includes("a.ts"), "paths stay inside the collapsed group");
  });

  it("redacts a GitHub token in a tool command on screen, not in the message (#295)", async () => {
    const token = `ghp_${"a1B2".repeat(9)}`;
    const command = `curl -H "Authorization: token ${token}" https://api.github.com/user`;
    const tool = msg({
      id: "t1",
      role: "tool",
      text: `Bash: ${command}`,
      createdAt: 15,
      runId: "run-1",
      tool: {
        id: "tc1",
        name: "Bash",
        input: JSON.stringify({ command }, null, 2),
        output: `echo ${token}`,
        done: true,
        isError: false,
      },
    });
    setTranscriptViewMode("verbose");
    try {
      const m = await mount(view({ detail: detail({ messages: [tool] }) }));
      const html = m.html();
      m.unmount();
      assert.ok(html.includes("[redacted:github-token]"), "marker painted");
      assert.ok(!html.includes(token), "token never painted");
    } finally {
      setTranscriptViewMode("normal");
    }
    assert.ok(tool.tool?.input.includes(token), "stored message untouched");
  });

  it("renders automation_create as a card with Open in Automations (#1589)", () => {
    const html = render({
      detail: detail({
        messages: [
          msg({
            id: "t1",
            role: "tool",
            text: "Read: a.ts",
            createdAt: 15,
            runId: "run-1",
            tool: {
              id: "tc1",
              name: "Read",
              input: "a.ts",
              output: "ok",
              done: true,
              isError: false,
            },
          }),
          msg({
            id: "ac",
            role: "tool",
            text: "automation_create",
            createdAt: 16,
            runId: "run-1",
            tool: {
              id: "tc-ac",
              name: "mcp__coder-threads__automation_create",
              input: '{"name":"Triage CI"}',
              output: JSON.stringify({
                ok: true,
                id: "auto-1",
                name: "Triage CI",
                preset: "hourly",
                trigger: {
                  type: "github",
                  event: "ci_completed",
                  branch: "main",
                  conclusion: "failure",
                },
              }),
              done: true,
              isError: false,
            },
          }),
        ],
      }),
      onOpenAutomations: () => {},
    });
    assert.ok(html.includes("Triage CI"));
    assert.ok(html.includes("Open in Automations"));
    assert.ok(html.includes("data-automation-card="));
    assert.ok(
      !html.includes("mcp__coder-threads__automation_create") ||
        html.includes("data-automation-card="),
      "result is a dedicated card, not only the raw tool name",
    );
  });

  it("Open in Automations passes the created id (#1599)", async () => {
    let opened: string | undefined;
    const m = await mount(
      view({
        detail: detail({
          messages: [
            msg({
              id: "ac",
              role: "tool",
              text: "automation_create",
              createdAt: 16,
              runId: "run-1",
              tool: {
                id: "tc-ac",
                name: "mcp__coder-threads__automation_create",
                input: '{"name":"Triage CI"}',
                output: JSON.stringify({
                  ok: true,
                  id: "auto-1",
                  name: "Triage CI",
                  preset: "hourly",
                }),
                done: true,
                isError: false,
              },
            }),
          ],
        }),
        onOpenAutomations: (id?: string) => {
          opened = id;
        },
      }),
    );
    await m.click(m.query("[data-automation-card] button"));
    assert.equal(opened, "auto-1");
    m.unmount();
  });

  it("renders a single tool as a group, not a boxed tool card", () => {
    const html = render({
      detail: detail({
        messages: [
          msg({
            id: "t1",
            role: "tool",
            text: "Bash: npm test",
            createdAt: 15,
            runId: "run-1",
            tool: {
              id: "tc1",
              name: "Bash",
              input: "npm test",
              output: "ok",
              done: true,
              isError: false,
            },
          }),
        ],
      }),
    });
    assert.ok(html.includes("Ran 1 command"), "group of one is still a group");
    assert.ok(!html.includes("toolCard"), "no boxed tool card when collapsed");
    assert.ok(!html.includes("Bash: npm test"), "tool summary hidden until expand");
  });

  it("renders a cross-thread inbound as a from-thread card, not a user bubble (issue #551)", () => {
    const html = render({
      onSelectThread: () => {},
      detail: detail({
        messages: [
          msg({
            id: "in1",
            role: "user",
            text: "the schema landed",
            createdAt: 10,
            fromThread: { id: "lead-1", title: "Lead" },
          }),
        ],
      }),
    });
    assert.ok(html.includes("data-inbound-card"), "inbound card attr");
    assert.ok(html.includes("data-inbound-from=\"lead-1\""), "sender id");
    assert.ok(html.includes("the schema landed"), "body");
    assert.ok(html.includes("Lead"), "sender title");
    assert.ok(!html.includes("userBubble"), "must not look like a typed user turn");
  });

  it("opens a worktree path from a Read tool-card header", async () => {
    const opened: string[] = [];
    const m = await mount(
      view({
        onResolvePaths: async (paths) =>
          paths.map((p) => ({
            path: p,
            abs: p === "src/foo.ts" ? "/tmp/wt/src/foo.ts" : null,
          })),
        onOpenWorkspacePath: (abs) => {
          opened.push(abs);
        },
        detail: detail({
          messages: [
            msg({
              id: "t-read",
              role: "tool",
              text: "Read: src/foo.ts",
              createdAt: 15,
              runId: "run-1",
              tool: {
                id: "tc-read",
                name: "Read",
                input: '{"file_path":"src/foo.ts"}',
                output: "ok",
                done: true,
                isError: false,
              },
            }),
          ],
        }),
      }),
    );
    await m.flush();
    const group = toolGroupToggle(m);
    assert.ok(group, "collapsed Read is a tool group");
    await m.click(group);
    const link = m.container.querySelector("[data-path-link=\"src/foo.ts\"]");
    assert.ok(link, "Read card path is clickable after expand");
    await m.click(link);
    assert.deepEqual(opened, ["/tmp/wt/src/foo.ts"]);
  });
});

describe("ThreadView provenance tiers (issue #404)", () => {
  const LONG_CLAIM =
    "The billing service retries failed charges three times with exponential " +
    "backoff, then marks the subscription past_due and notifies the account " +
    "owner by email. Webhook deliveries are deduplicated by event id, so a " +
    "retried send is safe to acknowledge more than once in the receiver.";

  it("labels a grounded assistant message with its repo tier", () => {
    const html = render({
      detail: detail({
        messages: [
          msg({ id: "u1", role: "user", text: "where is billing?", createdAt: 10 }),
          msg({
            id: "t1",
            role: "tool",
            text: "Read: src/billing.ts",
            createdAt: 15,
            runId: "run-1",
            tool: {
              id: "tc1",
              name: "Read",
              input: '{"file_path":"src/billing.ts"}',
              output: "ok",
              done: true,
              isError: false,
            },
          }),
          msg({
            id: "a1",
            role: "assistant",
            text: "Billing lives in `src/billing.ts`.",
            createdAt: 20,
            runId: "run-1",
          }),
        ],
      }),
    });
    assert.ok(html.includes('data-provenance="grounded"'), "grounded strip");
    assert.ok(html.includes('data-tier="repo"'), "repo tier chip");
  });

  it("tags a substantive ungrounded answer as model prior knowledge", () => {
    const html = render({
      detail: detail({
        messages: [
          msg({ id: "u1", role: "user", text: "how does billing retry?", createdAt: 10 }),
          msg({ id: "a1", role: "assistant", text: LONG_CLAIM, createdAt: 20 }),
        ],
      }),
    });
    assert.ok(html.includes('data-provenance="prior"'), "prior strip");
    assert.ok(html.includes("model prior knowledge"), "prior tag text");
  });

  it("leaves short chatter untagged", () => {
    const html = render({
      detail: detail({
        messages: [
          msg({ id: "u1", role: "user", text: "fix it", createdAt: 10 }),
          msg({ id: "a1", role: "assistant", text: "On it — looking now.", createdAt: 20 }),
        ],
      }),
    });
    assert.ok(!html.includes("data-provenance"), "no strip on chatter");
  });
});

describe("ThreadView timeline wiring", () => {
  it("does not render a Work Log card for work-log steps", () => {
    const html = render({
      detail: detail({
        messages: [
          msg({ id: "u1", role: "user", text: "PROMPT_BEFORE_RUN", createdAt: 10 }),
        ],
        workLog: [
          work({ id: "w1", runId: "run-1", label: "STEP_READ_FILES", done: true, timestamp: 50 }),
          work({ id: "w2", runId: "run-1", label: "STEP_RUN_TESTS", done: false, timestamp: 60 }),
        ],
      }),
    });
    assert.ok(html.includes("PROMPT_BEFORE_RUN"), "user prompt stays");
    assert.ok(!html.includes("Work Log"), "Work Log card is gone");
    assert.ok(!html.includes("STEP_READ_FILES"), "step labels stay off the transcript");
    assert.ok(!html.includes("STEP_RUN_TESTS"), "step labels stay off the transcript");
  });

  it("does not paint a Work Log card per run", () => {
    const html = render({
      detail: detail({
        messages: [],
        workLog: [
          work({ id: "a", runId: "run-a", label: "RUN_A_ONLY_STEP", timestamp: 10 }),
          work({ id: "b", runId: "run-b", label: "RUN_B_ONLY_STEP", timestamp: 20 }),
        ],
      }),
    });
    assert.equal(html.match(/Work Log/g), null);
    assert.ok(!html.includes("RUN_A_ONLY_STEP"));
    assert.ok(!html.includes("RUN_B_ONLY_STEP"));
  });

  it("renders run artifact groups from buildTimeline with media cards", () => {
    if (typeof window !== "undefined") {
      (window as unknown as { coder: object }).coder = {};
    }
    const artifacts: RunArtifactInfo[] = [
      {
        id: "shot-1",
        threadId: "t1",
        runId: "run-1",
        toolCallId: "tool-1",
        source: "simulator",
        kind: "image",
        mimeType: "image/png",
        name: "simulator-shot.png",
        size: 900,
        createdAt: "1970-01-01T00:00:00.030Z",
      },
      {
        id: "clip-1",
        threadId: "t1",
        runId: "run-1",
        toolCallId: "tool-1",
        source: "simulator",
        kind: "video",
        mimeType: "video/mp4",
        name: "simulator-clip.mp4",
        size: 2_000_000,
        createdAt: "1970-01-01T00:00:00.031Z",
        durationMs: 12_000,
      },
    ];
    const html = render({
      detail: detail({
        messages: [
          msg({ id: "u1", role: "user", text: "PROMPT_BEFORE_ARTIFACTS", createdAt: 10 }),
        ],
        workLog: [
          work({ id: "w1", runId: "run-1", label: "STEP_AFTER_ARTIFACTS", done: true, timestamp: 50 }),
        ],
        artifacts,
      }),
    });
    assert.ok(html.includes("PROMPT_BEFORE_ARTIFACTS"));
    assert.ok(html.includes('alt="simulator-shot.png"'));
    assert.ok(html.includes('src="solenta-media://artifact/shot-1"'));
    assert.ok(html.includes('<video'));
    assert.ok(html.includes('src="solenta-media://artifact/clip-1"'));
    assert.ok(html.includes("Simulator"));
    const promptIdx = html.indexOf("PROMPT_BEFORE_ARTIFACTS");
    const shotIdx = html.indexOf("simulator-shot.png");
    assert.ok(promptIdx < shotIdx, "artifacts sit after the prompt");
    assert.ok(
      !html.includes("STEP_AFTER_ARTIFACTS"),
      "work-log steps stay off the transcript",
    );
  });
});

describe("ThreadView content structure", () => {
  it("splits assistant text on blank lines into separate paragraphs", () => {
    const html = render({
      detail: detail({
        messages: [
          msg({
            id: "a1",
            role: "assistant",
            text: "FIRST_PARA_ONLY\n\nSECOND_PARA_ONLY",
            createdAt: 1,
          }),
        ],
      }),
    });
    assert.ok(html.includes("FIRST_PARA_ONLY"));
    assert.ok(html.includes("SECOND_PARA_ONLY"));
    // Two distinct <p> blocks, not one blob with a literal blank line only.
    const first = html.indexOf("FIRST_PARA_ONLY");
    const second = html.indexOf("SECOND_PARA_ONLY");
    const between = html.slice(first, second);
    assert.ok(
      between.includes("</p>"),
      "paragraphs must be separate elements so structure survives",
    );
  });

  it("keeps long single-line assistant output intact", () => {
    const long = "LONG_LINE_" + "x".repeat(400);
    const html = render({
      detail: detail({
        messages: [msg({ id: "a1", role: "assistant", text: long, createdAt: 1 })],
      }),
    });
    assert.ok(html.includes(long), "long text must not be truncated in render");
  });

  it("renders empty assistant text without crashing the pane", () => {
    const html = render({
      detail: detail({
        messages: [
          msg({ id: "u1", role: "user", text: "hi", createdAt: 1 }),
          msg({ id: "a1", role: "assistant", text: "", createdAt: 2 }),
        ],
      }),
    });
    assert.ok(html.includes("hi"), "user message still present");
    assert.ok(html.includes("fix the centre pane"), "header title still present");
  });

  it("labels a steered user row without treating it as a queued follow-up", () => {
    const html = render({
      detail: detail({
        messages: [
          msg({ id: "u1", role: "user", text: "do the thing", createdAt: 1 }),
          msg({
            id: "u2",
            role: "user",
            text: "stop that, do X instead",
            createdAt: 2,
            runId: "run-1",
            steer: true,
          }),
        ],
      }),
    });
    assert.ok(html.includes("data-steer-label"), "steered row must be labeled");
    assert.ok(html.includes("Steered"));
    assert.ok(html.includes("stop that, do X instead"));
    assert.ok(
      !html.includes("data-queued-followup"),
      "steer is not the queued-follow-up strip",
    );
  });
});

describe("ThreadView interactive structure", () => {
  it("has no nested button or anchor elements", () => {
    const html = render({
      detail: detail({
        messages: [
          msg({ id: "u1", role: "user", text: "go", createdAt: 1 }),
          msg({
            id: "t1",
            role: "tool",
            text: "Read: foo.ts",
            createdAt: 2,
            runId: "run-1",
            tool: {
              id: "tc1",
              name: "Read",
              input: "foo.ts",
              output: "export {}",
              done: true,
              isError: false,
            },
          }),
        ],
        workLog: [work({ label: "Reading files", done: true, timestamp: 2 })],
        thread: thread({ status: "working", runStartedAt: 1 }),
      }),
    });
    assertNoNestedInteractive(html);
  });

  it("shows Stop while the thread is working", () => {
    const html = render({
      detail: detail({
        thread: thread({ status: "working", runStartedAt: Date.now() }),
        messages: [msg({ id: "u1", role: "user", text: "work", createdAt: 1 })],
      }),
    });
    assert.ok(html.includes("Stop"), "working strip must expose Stop");
    assert.ok(
      html.includes("working"),
      "status copy must indicate work in progress",
    );
  });
});

describe("ThreadView mounted interactions", () => {
  it("Back to Planboard is a button that does not start a run (#942)", async () => {
    let started = 0;
    let returned = 0;
    const m = await mount(
      view({
        onStartRun: () => {
          started += 1;
        },
        returnToView: "planboard",
        onReturnToView: () => {
          returned += 1;
        },
      }),
    );
    const back = m.query('[data-return-to="planboard"]') as HTMLButtonElement | null;
    assert.ok(back, "back control");
    assert.equal(back.type, "button");
    assert.equal(back.getAttribute("aria-label"), "Back to Planboard");
    back.focus();
    assert.equal(m.container.ownerDocument.activeElement, back);
    await m.click(back);
    assert.equal(returned, 1);
    assert.equal(started, 0, "return must not submit a prompt");
    m.unmount();
  });

  it("Regenerate title sits in the header menu next to Rename, and closes the menu (#1774)", async () => {
    let regenerated = 0;
    let renamed = 0;
    const m = await mount(
      view({
        onRenameThread: () => {
          renamed += 1;
        },
        onRegenerateTitle: () => {
          regenerated += 1;
        },
      }),
    );
    await m.click(m.query("[data-thread-title-menu]"));
    assert.ok(m.query("[data-rename-thread]"), "Rename thread item");
    const regen = m.query("[data-regenerate-title]");
    assert.ok(regen, "Regenerate title item");
    assert.equal(regen?.textContent, "Regenerate title");
    await m.click(regen);
    assert.equal(regenerated, 1);
    assert.equal(renamed, 0);
    assert.equal(
      m.query("[data-regenerate-title]"),
      null,
      "menu closes after the click",
    );
    m.unmount();
  });

  it("hides Regenerate title when onRegenerateTitle is not wired", async () => {
    const m = await mount(view({ onRenameThread: () => {} }));
    await m.click(m.query("[data-thread-title-menu]"));
    assert.ok(m.query("[data-rename-thread]"));
    assert.equal(m.query("[data-regenerate-title]"), null);
    m.unmount();
  });

  it("Duplicate sits in the header menu and closes the menu on click (#1781)", async () => {
    let duplicated = 0;
    const m = await mount(
      view({
        onDuplicateThread: () => {
          duplicated += 1;
        },
      }),
    );
    await m.click(m.query("[data-thread-title-menu]"));
    const dup = m.query("[data-duplicate-thread]");
    assert.ok(dup, "Duplicate item");
    assert.equal(dup?.textContent, "Duplicate");
    await m.click(dup);
    assert.equal(duplicated, 1);
    assert.equal(
      m.query("[data-duplicate-thread]"),
      null,
      "menu closes after the click",
    );
    m.unmount();
  });

  it("hides Duplicate when onDuplicateThread is not wired", async () => {
    const m = await mount(view({}));
    await m.click(m.query("[data-thread-title-menu]"));
    assert.equal(m.query("[data-duplicate-thread]"), null);
    m.unmount();
  });

  it("Copy worktree path copies thread.worktreePath and shows Copied (#1800)", async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text: string) => { copied.push(text); } },
      configurable: true,
    });
    // thread() fixture defaults worktreePath to "/tmp/wt".
    const m = await mount(view({}));
    await m.click(m.query("[data-thread-title-menu]"));
    const item = m.query("[data-copy-worktree-path]");
    assert.ok(item, "Copy worktree path item");
    assert.equal(item?.textContent, "Copy worktree path");
    await m.click(item);
    assert.deepEqual(copied, ["/tmp/wt"]);
    assert.equal(
      m.query("[data-copy-worktree-path]")?.textContent,
      "Copied",
      "flashes Copied right after the click, menu still open",
    );
    m.unmount();
  });

  it("labels it Copy folder path and copies the project path for a non-worktree thread (#1800)", async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text: string) => { copied.push(text); } },
      configurable: true,
    });
    const m = await mount(
      view({ detail: detail({ thread: thread({ worktreePath: null }) }) }),
    );
    await m.click(m.query("[data-thread-title-menu]"));
    const item = m.query("[data-copy-worktree-path]");
    assert.ok(item, "Copy folder path item");
    assert.equal(item?.textContent, "Copy folder path");
    await m.click(item);
    assert.deepEqual(copied, ["/tmp/repo"], "falls back to the project path");
    m.unmount();
  });

  it("hides Copy worktree path / Copy folder path when neither path is known", async () => {
    const m = await mount(
      view({
        project: null,
        detail: detail({ thread: thread({ worktreePath: null }) }),
      }),
    );
    await m.click(m.query("[data-thread-title-menu]"));
    assert.equal(m.query("[data-copy-worktree-path]"), null);
    m.unmount();
  });

  it("double-clicking the title starts an inline rename and Enter saves it (#1783)", async () => {
    const renamed: string[] = [];
    const m = await mount(
      view({
        onRenameThread: (title) => {
          renamed.push(title);
        },
      }),
    );
    const titleBtn = m.query("[data-thread-title-menu]") as HTMLElement | null;
    assert.ok(titleBtn, "title button");
    await inAct(() => {
      titleBtn!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    await m.flush();
    assert.equal(
      m.query("[data-thread-title-menu]"),
      null,
      "dblclick enters rename, not the menu",
    );
    const input = m.query("[data-thread-title-input]") as HTMLInputElement | null;
    assert.ok(input, "inline rename input shows");
    await m.type(input, "renamed thread");
    await m.press(input, "Enter");
    await m.flush();
    assert.deepEqual(renamed, ["renamed thread"]);
    m.unmount();
  });

  it("a single click still opens the title menu (no rename without a dblclick)", async () => {
    const m = await mount(view({ onRenameThread: () => {} }));
    await m.click(m.query("[data-thread-title-menu]"));
    assert.ok(m.query("[data-rename-thread]"), "menu opened on a single click");
    assert.equal(m.query("[data-thread-title-input]"), null, "no rename started");
    m.unmount();
  });

  it("copies a user message's text via the same copy button as assistant replies (#1783)", async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text: string) => {
          copied.push(text);
        },
      },
      configurable: true,
    });
    const m = await mount(
      view({
        detail: detail({
          messages: [
            msg({ id: "u1", role: "user", text: "USER_PROMPT_TEXT", createdAt: 1 }),
          ],
        }),
      }),
    );
    const copyBtns = m.queryAll("[data-msg-copy]");
    assert.equal(copyBtns.length, 1, "exactly one message, one copy button");
    const btn = copyBtns[0];
    await m.click(btn as HTMLElement);
    await m.flush();
    assert.deepEqual(copied, ["USER_PROMPT_TEXT"]);
    m.unmount();
  });

  it("expands a tool card on click to show tool input", async () => {
    const m = await mount(
      view({
        detail: detail({
          messages: [
            msg({
              id: "t1",
              role: "tool",
              text: "Bash: echo hi",
              createdAt: 1,
              runId: "run-1",
              tool: {
                id: "tc1",
                name: "Bash",
                input: "TOOL_INPUT_SECRET_PAYLOAD",
                output: null,
                done: false,
                isError: false,
              },
            }),
          ],
          // No work log for this run, so autoExpand stays false (latestRunningToolId
          // requires a work-log group). Click must open it.
          workLog: [],
        }),
      }),
    );
    assert.ok(
      !m.text().includes("TOOL_INPUT_SECRET_PAYLOAD"),
      "collapsed tool body must hide input",
    );
    const group = toolGroupToggle(m);
    assert.ok(group, "collapsed tool is a group line");
    await m.click(group);
    assert.ok(
      !m.text().includes("TOOL_INPUT_SECRET_PAYLOAD"),
      "expanding the group still leaves the tool body closed",
    );
    // Name/dot live on toolToggle so a path in the summary is not nested
    // inside the expand button.
    const header =
      m.query("button.toolToggle") ??
      m.byText("Bash");
    assert.ok(header, "tool toggle is a button after the group opens");
    await m.click(header);
    assert.ok(
      m.text().includes("TOOL_INPUT_SECRET_PAYLOAD"),
      `expanded tool body must show input, got: ${m.text().slice(0, 200)}`,
    );
    m.unmount();
  });

  it("renders a Skill tool_use as a compact chip instead of a full tool card (#1782)", async () => {
    const m = await mount(
      view({
        detail: detail({
          messages: [
            msg({
              id: "t1",
              role: "tool",
              text: "Skill: dataviz",
              createdAt: 1,
              runId: "run-1",
              tool: {
                id: "tc1",
                name: "Skill",
                input: JSON.stringify({ skill: "dataviz", input: "chart it" }),
                output: "done",
                done: true,
                isError: false,
              },
            }),
          ],
          workLog: [],
        }),
      }),
    );
    const group = toolGroupToggle(m);
    assert.ok(group, "collapsed tool is a group line");
    await m.click(group);

    assert.equal(m.query("button.toolToggle"), null, "no full tool header");
    assert.equal(m.query(".toolSummary"), null, "no toolSummary either");
    const chip = m.query("[data-skill-chip]") as HTMLButtonElement | null;
    assert.ok(chip, "skill call renders as a chip");
    assert.match(chip.textContent || "", /Skill: dataviz/);

    // Expanding the chip shows the original tool card details.
    await m.click(chip);
    assert.ok(
      m.text().includes("chart it") && m.text().includes("done"),
      `expanding the chip must show the tool input/output, got: ${m.text().slice(0, 200)}`,
    );
    m.unmount();
  });

  it("a non-Skill tool call keeps the normal full tool header", async () => {
    const m = await mount(
      view({
        detail: detail({
          messages: [
            msg({
              id: "t1",
              role: "tool",
              text: "Bash: echo hi",
              createdAt: 1,
              runId: "run-1",
              tool: {
                id: "tc1",
                name: "Bash",
                input: "echo hi",
                output: null,
                done: false,
                isError: false,
              },
            }),
          ],
          workLog: [],
        }),
      }),
    );
    const group = toolGroupToggle(m);
    await m.click(group);
    assert.equal(m.query("[data-skill-chip]"), null, "not a skill call");
    const header = m.query("button.toolToggle") ?? m.byText("Bash");
    assert.ok(header, "ordinary tool keeps its full header");
    m.unmount();
  });

  it("shows a collapsed Background jobs row while working, expanding to name each job (#1775)", async () => {
    const m = await mount(
      view({
        detail: detail({
          thread: thread({
            status: "working",
            runStartedAt: 1,
            subagents: [
              { id: "a1", description: "Explore the repo", agentType: "Explore", status: "running", startedAt: 1 },
            ],
          }),
          messages: [
            msg({ id: "u1", role: "user", text: "work", createdAt: 1 }),
            msg({
              id: "t1",
              role: "tool",
              text: "Bash: npm run watch",
              createdAt: 2,
              tool: {
                id: "tc1",
                name: "Bash",
                input: JSON.stringify({ command: "npm run watch", run_in_background: true }),
                output: "Running in the background with ID: bash_1",
                done: true,
                isError: false,
              },
            }),
          ],
        }),
      }),
    );
    const toggle = m.query("[data-bg-jobs-toggle]") as HTMLButtonElement | null;
    assert.ok(toggle, "a collapsed Background row shows while jobs are running");
    assert.match(toggle!.textContent ?? "", /Background: 2 running/);
    assert.equal(m.query("[data-bg-jobs-list]"), null, "starts collapsed");

    await m.click(toggle!);
    const list = m.query("[data-bg-jobs-list]");
    assert.ok(list, "expands on click");
    assert.match(list!.textContent ?? "", /npm run watch/);
    assert.match(list!.textContent ?? "", /Explore the repo/);
    m.unmount();
  });

  it("the Background row disappears once the run ends", async () => {
    const m = await mount(
      view({
        detail: detail({
          thread: thread({ status: "done" }),
          messages: [
            msg({
              id: "t1",
              role: "tool",
              text: "Bash: npm run watch",
              createdAt: 2,
              tool: {
                id: "tc1",
                name: "Bash",
                input: JSON.stringify({ command: "npm run watch", run_in_background: true }),
                output: "Running in the background with ID: bash_1",
                done: true,
                isError: false,
              },
            }),
          ],
        }),
      }),
    );
    assert.equal(
      m.query("[data-bg-jobs-toggle]"),
      null,
      "no Background row once the thread is not working",
    );
    m.unmount();
  });

  it("expands every tool card from the composer Verbose toggle (issue #750)", async () => {
    const m = await mount(
      view({
        detail: detail({
          messages: [
            msg({
              id: "t1",
              role: "tool",
              text: "Bash: echo a",
              createdAt: 1,
              runId: "run-1",
              tool: {
                id: "tc1",
                name: "Bash",
                input: "TOOL_A_SECRET_INPUT",
                output: "TOOL_A_SECRET_OUTPUT",
                done: true,
                isError: false,
              },
            }),
            msg({
              id: "t2",
              role: "tool",
              text: "Bash: echo b",
              createdAt: 2,
              runId: "run-1",
              tool: {
                id: "tc2",
                name: "Bash",
                input: "TOOL_B_SECRET_INPUT",
                output: "TOOL_B_SECRET_OUTPUT",
                done: true,
                isError: false,
              },
            }),
          ],
          workLog: [],
        }),
      }),
    );
    const mode = () =>
      m.query("[data-transcript-view-mode]")!.getAttribute("data-transcript-view-mode");
    assert.equal(mode(), "normal");
    assert.ok(
      !m.text().includes("TOOL_A_SECRET_INPUT"),
      "tool A body hidden while Verbose is off",
    );
    assert.ok(
      !m.text().includes("TOOL_B_SECRET_INPUT"),
      "tool B body hidden while Verbose is off",
    );

    // View mode lives in the thread title menu now (#1411).
    await m.click(m.query("[data-thread-title-menu]"));
    await m.click(m.query("[data-transcript-view-option='verbose']"));
    assert.equal(mode(), "verbose");
    assert.ok(m.text().includes("TOOL_A_SECRET_INPUT"), "tool A input");
    assert.ok(m.text().includes("TOOL_A_SECRET_OUTPUT"), "tool A output");
    assert.ok(m.text().includes("TOOL_B_SECRET_INPUT"), "tool B input");
    assert.ok(m.text().includes("TOOL_B_SECRET_OUTPUT"), "tool B output");

    const toggles = m.queryAll("button.toolToggle");
    assert.equal(toggles.length, 2, "one toggle per tool card");
    await m.click(toggles[0]);
    assert.ok(
      !m.text().includes("TOOL_A_SECRET_INPUT"),
      "click still collapses an individual card",
    );
    assert.ok(
      m.text().includes("TOOL_B_SECRET_INPUT"),
      "the other card stays open",
    );
    m.unmount();
  });

  it("keeps the latest tool collapsed inside the group when Verbose is off", async () => {
    const m = await mount(
      view({
        detail: detail({
          messages: [
            msg({
              id: "t1",
              role: "tool",
              text: "Bash: echo a",
              createdAt: 1,
              runId: "run-1",
              tool: {
                id: "tc1",
                name: "Bash",
                input: "TOOL_OLD_SECRET_INPUT",
                output: "ok",
                done: true,
                isError: false,
              },
            }),
            msg({
              id: "t2",
              role: "tool",
              text: "Bash: echo b",
              createdAt: 2,
              runId: "run-1",
              tool: {
                id: "tc2",
                name: "Bash",
                input: "TOOL_LATEST_SECRET_INPUT",
                output: null,
                done: false,
                isError: false,
              },
            }),
          ],
          workLog: [work({ id: "w1", runId: "run-1", label: "Bash", done: false })],
        }),
      }),
    );
    assert.equal(
      m.query("[data-transcript-view-mode]")?.getAttribute("data-transcript-view-mode"),
      "normal",
    );
    assert.ok(
      m.text().includes("Ran 2 commands"),
      "tools collapse to one sentence while Verbose is off",
    );
    assert.ok(
      !m.text().includes("TOOL_OLD_SECRET_INPUT"),
      "older tool stays collapsed",
    );
    assert.ok(
      !m.text().includes("TOOL_LATEST_SECRET_INPUT"),
      "latest tool stays inside the group until expand or Verbose",
    );
    m.unmount();
  });

  it("renders grok session images referenced as images/N.jpg in markdown", async () => {
    const grokAbs = "/tmp/grok/images/15.jpg";
    const asked: string[] = [];
    const m = await mount(
      view({
        onLoadAttachmentImage: async (p) => {
          asked.push(p);
          return p === grokAbs ? "solenta-media://local/?p=15" : null;
        },
        onResolvePaths: async (paths) =>
          paths.map((p) => ({ path: p, abs: null })),
        detail: detail({
          messages: [
            msg({
              role: "tool",
              text: "image_gen: mockup",
              createdAt: 1,
              runId: "run-1",
              tool: {
                id: "c1",
                name: "image_gen",
                input: "{}",
                output: JSON.stringify({
                  type: "ImageGen",
                  path: grokAbs,
                  filename: "15.jpg",
                  session_folder: "images",
                }),
                done: true,
                isError: false,
              },
            }),
            msg({
              role: "assistant",
              text: "**5k run** — time.\n\n![5k run](images/15.jpg)",
              createdAt: 2,
              runId: "run-1",
            }),
          ],
          workLog: [],
        }),
      }),
    );
    await m.flush();
    await m.flush();
    await m.flush();
    assert.deepEqual(asked, [grokAbs]);
    const img = m.query("img");
    assert.ok(
      img,
      `markdown grok image must render, got: ${m.html().slice(0, 400)}`,
    );
    assert.equal(img.getAttribute("src"), "solenta-media://local/?p=15");
    assert.equal(img.getAttribute("alt"), "5k run");
    m.unmount();
  });

  it("renders images a tool returned once the card is open", async () => {
    const dataUrl = "data:image/png;base64,AAAA";
    const asked: string[] = [];
    const m = await mount(
      view({
        onLoadImage: async (name) => {
          asked.push(name);
          return dataUrl;
        },
        detail: detail({
          messages: [
            msg({
              id: "t1",
              role: "tool",
              text: "Read: /tmp/shot-home.png",
              createdAt: 1,
              runId: "run-1",
              tool: {
                id: "tc1",
                name: "Read",
                input: "{}",
                output: "[image]",
                done: true,
                isError: false,
                images: ["shot.png"],
              },
            }),
          ],
          workLog: [],
        }),
      }),
    );
    assert.equal(m.queryAll("img").length, 0, "collapsed card shows no image");
    const shotGroup = toolGroupToggle(m);
    assert.ok(shotGroup, "image tool is grouped");
    await m.click(shotGroup);
    await m.click(m.query("button.toolToggle"));
    await m.flush();
    assert.deepEqual(asked, ["shot.png"]);
    const img = m.query("img");
    assert.ok(img, `expanded card must render the image, got: ${m.html().slice(0, 300)}`);
    assert.equal(img.getAttribute("src"), dataUrl);
    m.unmount();
  });

  it("renders a sandboxed page from tool.html once the card is open (#1525)", async () => {
    const m = await mount(
      view({
        detail: detail({
          messages: [
            msg({
              id: "t1",
              role: "tool",
              text: "mcp__charts__show",
              createdAt: 1,
              runId: "run-1",
              tool: {
                id: "tc1",
                name: "mcp__charts__show",
                input: "{}",
                output: "[html]",
                done: true,
                isError: false,
                html: "<h1>Sales</h1>",
              },
            }),
          ],
          workLog: [],
        }),
      }),
    );
    assert.equal(m.query("[data-html-page]"), null, "collapsed card shows no page");
    const group = toolGroupToggle(m);
    assert.ok(group, "html tool is grouped");
    await m.click(group);
    await m.click(m.query("button.toolToggle"));
    for (let i = 0; i < 200 && !m.query("[data-html-page] iframe"); i++) {
      await m.flush();
    }
    const frame = m.query("[data-html-page] iframe");
    assert.ok(frame, "expanded card mounts the sandboxed page");
    assert.equal(frame!.getAttribute("sandbox"), "allow-scripts");
    assert.match(frame!.getAttribute("srcdoc") ?? "", /<h1>Sales<\/h1>/);
    assert.match(frame!.getAttribute("srcdoc") ?? "", /connect-src 'none'/);
    m.unmount();
  });

  it("opens a clicked image full size and closes it with Escape", async () => {
    const dataUrl = "data:image/png;base64,AAAA";
    const m = await mount(
      view({
        onLoadImage: async () => dataUrl,
        detail: detail({
          messages: [
            msg({
              id: "t1",
              role: "tool",
              text: "Read: /tmp/shot.png",
              createdAt: 1,
              runId: "run-1",
              tool: {
                id: "tc1",
                name: "Read",
                input: "{}",
                output: "[image]",
                done: true,
                isError: false,
                images: ["shot.png"],
              },
            }),
          ],
          workLog: [],
        }),
      }),
    );
    const lightboxGroup = toolGroupToggle(m);
    assert.ok(lightboxGroup, "image tool is grouped");
    await m.click(lightboxGroup);
    await m.click(m.query("button.toolToggle"));
    await m.flush();
    assert.equal(m.query("[data-image-lightbox]"), null, "closed by default");

    await m.click(m.query("img.toolImage"));
    const box = m.query("[data-image-lightbox]");
    assert.ok(box, `clicking the image must open the lightbox, got: ${m.html().slice(0, 400)}`);
    assert.equal(
      m.query("img.lightboxImg")?.getAttribute("src"),
      dataUrl,
      "lightbox shows the clicked image",
    );

    await m.press(box, "Escape");
    assert.equal(
      m.query("[data-image-lightbox]"),
      null,
      "Escape must dismiss the lightbox",
    );
    m.unmount();
  });

  it("opening the lightbox moves focus out of the opener; Tab stays inside; Escape restores", async () => {
    const dataUrl = "data:image/png;base64,AAAA";
    const m = await mount(
      view({
        onLoadImage: async () => dataUrl,
        detail: detail({
          messages: [
            msg({
              id: "t1",
              role: "tool",
              text: "Read: /tmp/shot.png",
              createdAt: 1,
              runId: "run-1",
              tool: {
                id: "tc1",
                name: "Read",
                input: "{}",
                output: "[image]",
                done: true,
                isError: false,
                images: ["shot.png"],
              },
            }),
          ],
          workLog: [],
        }),
      }),
    );
    const lightboxGroup = toolGroupToggle(m);
    assert.ok(lightboxGroup, "image tool is grouped");
    await m.click(lightboxGroup);
    await m.click(m.query("button.toolToggle"));
    await m.flush();
    const opener = m.query("img.toolImage") as HTMLElement | null;
    assert.ok(opener, "focusable thumbnail");
    assert.equal(opener.tabIndex, 0, "thumbnail is in the tab order");
    await inAct(() => opener.focus());
    await m.click(opener);
    const box = m.query("[data-image-lightbox]") as HTMLElement | null;
    assert.ok(box, "lightbox open");
    assert.ok(
      box.contains(document.activeElement),
      "opening the dialog must move focus inside it",
    );
    assert.notEqual(document.activeElement, opener);

    await m.pressFocused("Tab");
    const first = document.activeElement as HTMLElement;
    assert.ok(box.contains(first), "Tab stays inside");
    assert.equal(first.tagName, "BUTTON");

    await m.pressFocused("Tab");
    assert.equal(document.activeElement, first, "Tab wraps inside the lightbox");

    await m.pressFocused("Escape");
    assert.equal(m.query("[data-image-lightbox]"), null);
    assert.equal(document.activeElement, opener, "Escape restores thumbnail focus");
    m.unmount();
  });

  it("markdown image lightbox moves focus out of the image; Tab stays inside; Escape restores", async () => {
    const dataUrl = "data:image/png;base64,AAAA";
    const m = await mount(
      view({
        detail: detail({
          messages: [
            msg({
              role: "assistant",
              text: `Here is the shot:\n\n![5k run](${dataUrl})`,
              createdAt: 1,
              runId: "run-1",
            }),
          ],
          workLog: [],
        }),
      }),
    );
    await m.flush();
    const img = m.query("img.image") as HTMLElement | null;
    assert.ok(img, "markdown image must render");
    assert.equal(img.getAttribute("tabindex"), "0", "markdown image is focusable");
    await inAct(() => img.focus());
    assert.equal(document.activeElement, img);

    await m.click(img);
    const box = m.query("[data-image-lightbox]") as HTMLElement | null;
    assert.ok(box, "lightbox open");
    assert.ok(
      box.contains(document.activeElement),
      "opening the dialog must move focus inside it",
    );
    assert.notEqual(document.activeElement, img);

    await m.pressFocused("Tab");
    const first = document.activeElement as HTMLElement;
    assert.ok(box.contains(first), "Tab stays inside");
    assert.equal(first.tagName, "BUTTON");

    await m.pressFocused("Tab");
    assert.equal(document.activeElement, first, "Tab wraps inside the lightbox");

    await m.pressFocused("Escape");
    assert.equal(m.query("[data-image-lightbox]"), null);
    assert.equal(document.activeElement, img, "Escape restores the markdown image");
    m.unmount();
  });
});

describe("ThreadView image lightbox zoom and pan (#1782)", () => {
  function pointerEvt(
    type: string,
    x: number,
    y: number,
    pointerId = 1,
  ): PointerEvent {
    return new window.PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId,
      clientX: x,
      clientY: y,
    });
  }

  function wheelEvt(x: number, y: number, deltaY: number): WheelEvent {
    return new window.WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      deltaY,
    });
  }

  /** transform: "translate(Xpx, Ypx) scale(S)" -> {tx, ty, scale}. */
  function parseTransform(img: HTMLImageElement) {
    const t = img.style.transform;
    const m = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([-\d.]+)\)/.exec(t);
    assert.ok(m, `unexpected transform: "${t}"`);
    return { tx: Number(m![1]), ty: Number(m![2]), scale: Number(m![3]) };
  }

  async function openLightbox() {
    const dataUrl = "data:image/png;base64,AAAA";
    const m = await mount(
      view({
        detail: detail({
          messages: [
            msg({
              role: "assistant",
              text: `![shot](${dataUrl})`,
              createdAt: 1,
              runId: "run-1",
            }),
          ],
          workLog: [],
        }),
      }),
    );
    await m.flush();
    const img = m.query("img.image") as HTMLElement;
    await m.click(img);
    const lightboxImg = m.query("img.lightboxImg") as HTMLImageElement;
    assert.ok(lightboxImg, "lightbox image must render");
    return { m, lightboxImg };
  }

  it("starts at scale 1 with no translate", async () => {
    const { m, lightboxImg } = await openLightbox();
    assert.deepEqual(parseTransform(lightboxImg), { tx: 0, ty: 0, scale: 1 });
    m.unmount();
  });

  it("wheel zoom (plain or ctrl, i.e. trackpad pinch) changes the scale", async () => {
    const { m, lightboxImg } = await openLightbox();
    await inAct(async () => {
      lightboxImg.dispatchEvent(wheelEvt(0, 0, -500));
    });
    const after = parseTransform(lightboxImg);
    assert.ok(after.scale > 1, `scale must grow on zoom-in wheel, got ${after.scale}`);

    const { m: m2, lightboxImg: img2 } = await openLightbox();
    await inAct(async () => {
      img2.dispatchEvent(
        new window.WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          clientX: 0,
          clientY: 0,
          deltaY: -500,
          ctrlKey: true,
        }),
      );
    });
    assert.ok(parseTransform(img2).scale > 1, "ctrl+wheel (pinch) must zoom too");
    m.unmount();
    m2.unmount();
  });

  it("clamps the scale between 1x and 8x of fit", async () => {
    const { m, lightboxImg } = await openLightbox();
    for (let i = 0; i < 20; i++) {
      await inAct(async () => {
        lightboxImg.dispatchEvent(wheelEvt(0, 0, -1000));
      });
    }
    assert.equal(parseTransform(lightboxImg).scale, 8, "zooming in caps at 8x");

    for (let i = 0; i < 20; i++) {
      await inAct(async () => {
        lightboxImg.dispatchEvent(wheelEvt(0, 0, 1000));
      });
    }
    const out = parseTransform(lightboxImg);
    assert.equal(out.scale, 1, "zooming out floors at 1x");
    assert.equal(out.tx, 0, "landing back on 1x clears any leftover translate");
    assert.equal(out.ty, 0);
    m.unmount();
  });

  it("a pointer drag pans (changes translate) once zoomed in, and is not a click", async () => {
    const { m, lightboxImg } = await openLightbox();
    // Zoom centered at (0,0), same as the img's untransformed top-left in
    // jsdom (no real layout, getBoundingClientRect is all zeros): the
    // point-preserving math leaves tx/ty at exactly 0 after this.
    await inAct(async () => {
      lightboxImg.dispatchEvent(wheelEvt(0, 0, -500));
    });
    const zoomed = parseTransform(lightboxImg);
    assert.ok(zoomed.scale > 1);
    assert.equal(zoomed.tx, 0);
    assert.equal(zoomed.ty, 0);

    await inAct(async () => {
      lightboxImg.dispatchEvent(pointerEvt("pointerdown", 100, 100));
    });
    await inAct(async () => {
      lightboxImg.dispatchEvent(pointerEvt("pointermove", 150, 130));
    });
    await inAct(async () => {
      lightboxImg.dispatchEvent(pointerEvt("pointerup", 150, 130));
    });

    const dragged = parseTransform(lightboxImg);
    assert.equal(dragged.tx, 50, "drag dx must become the translate");
    assert.equal(dragged.ty, 30, "drag dy must become the translate");
    assert.equal(
      dragged.scale,
      zoomed.scale,
      "a drag past the threshold must not also toggle fit/native",
    );
    assert.ok(
      m.query("[data-image-lightbox]"),
      "a drag must not close the lightbox either",
    );
    m.unmount();
  });

  it("a plain click (no movement) still toggles fit/native when not zoomed in via wheel first", async () => {
    const { m, lightboxImg } = await openLightbox();
    await inAct(async () => {
      lightboxImg.dispatchEvent(pointerEvt("pointerdown", 40, 40));
    });
    await inAct(async () => {
      lightboxImg.dispatchEvent(pointerEvt("pointerup", 40, 40));
    });
    const once = parseTransform(lightboxImg);
    assert.ok(once.scale > 1, "a plain click zooms from fit to native");

    await inAct(async () => {
      lightboxImg.dispatchEvent(pointerEvt("pointerdown", 40, 40));
    });
    await inAct(async () => {
      lightboxImg.dispatchEvent(pointerEvt("pointerup", 40, 40));
    });
    const twice = parseTransform(lightboxImg);
    assert.equal(twice.scale, 1, "a second plain click returns to fit");
    assert.ok(
      m.query("[data-image-lightbox]"),
      "toggling zoom by click must not close the lightbox",
    );
    m.unmount();
  });

  it("double-click toggles fit/2x", async () => {
    const { m, lightboxImg } = await openLightbox();
    await inAct(async () => {
      lightboxImg.dispatchEvent(
        new window.MouseEvent("dblclick", {
          bubbles: true,
          cancelable: true,
          clientX: 0,
          clientY: 0,
        }),
      );
    });
    assert.equal(parseTransform(lightboxImg).scale, 2, "double-click zooms to 2x");

    await inAct(async () => {
      lightboxImg.dispatchEvent(
        new window.MouseEvent("dblclick", {
          bubbles: true,
          cancelable: true,
          clientX: 0,
          clientY: 0,
        }),
      );
    });
    assert.equal(
      parseTransform(lightboxImg).scale,
      1,
      "a second double-click returns to fit",
    );
    m.unmount();
  });

  it("keyboard + / - zoom and 0 resets", async () => {
    const { m, lightboxImg } = await openLightbox();
    const box = m.query("[data-image-lightbox]") as HTMLElement;
    await inAct(async () => box.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true }),
    ));
    const zoomedIn = parseTransform(lightboxImg);
    assert.ok(zoomedIn.scale > 1, "+ must zoom in");

    await inAct(async () => box.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "-", bubbles: true, cancelable: true }),
    ));
    const zoomedOut = parseTransform(lightboxImg);
    assert.ok(
      zoomedOut.scale < zoomedIn.scale,
      "- must zoom back out from the + level",
    );

    await inAct(async () => box.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "0", bubbles: true, cancelable: true }),
    ));
    assert.deepEqual(
      parseTransform(lightboxImg),
      { tx: 0, ty: 0, scale: 1 },
      "0 resets scale and pan",
    );
    m.unmount();
  });
});

describe("ThreadView review bar", () => {
  const twoRunDetail = detail({
    thread: thread({ status: "idle", worktreePath: "/tmp/wt" }),
    messages: [
      msg({
        id: "u1",
        role: "user",
        text: "first prompt",
        runId: "run-1",
        createdAt: 10,
      }),
      msg({
        id: "a1",
        role: "assistant",
        text: "FIRST_ASSISTANT",
        runId: "run-1",
        createdAt: 20,
      }),
      msg({
        id: "u2",
        role: "user",
        text: "second prompt",
        runId: "run-2",
        createdAt: 30,
      }),
      msg({
        id: "a2",
        role: "assistant",
        text: "SECOND_ASSISTANT",
        runId: "run-2",
        createdAt: 40,
      }),
    ],
  });

  const twoStats: RunStatInfo[] = [
    { sha: "sha-turn-1-aaaaaaaa", turn: 1, files: 3, additions: 24, deletions: 9 },
    { sha: "sha-turn-2-bbbbbbbb", turn: 2, files: 1, additions: 2, deletions: 0 },
  ];

  const turn2Diff: DiffResult = {
    files: [{ path: "src/a.ts", status: "M", additions: 2, deletions: 0 }],
    patch: [
      "diff --git a/src/a.ts b/src/a.ts",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -1,2 +1,3 @@",
      " keep",
      "-old",
      "+new",
      " keep",
    ].join("\n"),
    truncated: false,
  };

  it("renders stats under the last assistant of each completed run", async () => {
    const m = await mount(
      view({
        detail: twoRunDetail,
        runStats: async () => twoStats,
      }),
    );
    await m.flush();
    const bars = m.queryAll("[data-review-bar]");
    assert.equal(bars.length, 2, "one bar per completed run with a checkpoint");
    assert.ok(
      (m.query("[data-review-bar='run-1']")?.textContent || "").includes(
        "Edited 3 files · +24 -9",
      ),
      "first run stats",
    );
    assert.ok(
      (m.query("[data-review-bar='run-2']")?.textContent || "").includes(
        "Edited 1 file · +2 -0",
      ),
      "second run stats",
    );
    const html = m.html();
    assert.ok(
      html.indexOf("FIRST_ASSISTANT") < html.indexOf("Edited 3 files"),
      "bar sits under the first run's assistant",
    );
    assert.ok(
      html.indexOf("SECOND_ASSISTANT") < html.indexOf("Edited 1 file"),
      "bar sits under the second run's assistant",
    );
    m.unmount();
  });

  it("Review opens the turn's checkpoint diff; Undo confirm restores the prior checkpoint", async () => {
    let reviews = 0;
    const fetched: Array<{ threadId: string; sha: string }> = [];
    const restores: Array<{ threadId: string; sha: string }> = [];
    const m = await mount(
      view({
        detail: twoRunDetail,
        runStats: async () => twoStats,
        onViewChanges: () => {
          reviews += 1;
        },
        onFetchTurnDiff: async (threadId, sha) => {
          fetched.push({ threadId, sha });
          return sha === "sha-turn-2-bbbbbbbb" ? turn2Diff : {
            files: [],
            patch: "",
            truncated: false,
          };
        },
        restoreCheckpoint: async (threadId, sha) => {
          restores.push({ threadId, sha });
        },
      }),
    );
    await m.flush();

    const reviewBtns = m.queryAll("[data-review-open]");
    assert.equal(reviewBtns.length, 2);
    await m.click(reviewBtns[1] as HTMLElement);
    await m.flush();
    assert.equal(reviews, 0, "Review does not open the working-tree Git pane");
    assert.deepEqual(fetched, [{ threadId: "t1", sha: "sha-turn-2-bbbbbbbb" }]);
    const panel = m.query("[data-turn-diff]");
    assert.ok(panel, "turn diff panel open");
    assert.equal(panel!.getAttribute("data-turn-diff-sha"), "sha-turn-2-bbbbbbbb");
    assert.equal(panel!.getAttribute("data-turn-diff-mode"), "unified");
    assert.ok(
      (panel!.textContent || "").includes("-old"),
      "unified view shows the removed line",
    );
    assert.ok((panel!.textContent || "").includes("+new"));

    await m.click(m.query("[data-turn-diff-mode-btn='split']") as HTMLElement);
    await m.flush();
    assert.equal(
      m.query("[data-turn-diff]")?.getAttribute("data-turn-diff-mode"),
      "split",
    );
    assert.ok(
      m.query("[data-turn-diff-split-row]"),
      "split view renders paired rows",
    );
    const splitText = m.query("[data-turn-diff]")?.textContent || "";
    assert.ok(splitText.includes("old") && splitText.includes("new"));
    assert.ok(
      !splitText.includes("-old"),
      "split view strips unified-diff prefixes",
    );

    const firstUndo = m.query(
      "[data-review-bar='run-1'] [data-review-undo]",
    ) as HTMLButtonElement | null;
    assert.ok(firstUndo, "Undo on first run");
    assert.equal(firstUndo!.disabled, true, "first run has no prior checkpoint");

    const secondUndo = m.query(
      "[data-review-bar='run-2'] [data-review-undo]",
    ) as HTMLButtonElement | null;
    assert.ok(secondUndo, "Undo on second run");
    await m.click(secondUndo);
    await m.flush();

    const dialog = m.query("[data-review-undo-confirm]");
    assert.ok(dialog, "confirm dialog open");
    const copy = dialog!.textContent || "";
    assert.ok(copy.includes("turn 1") || copy.includes("Turn 1"));
    assert.ok(copy.includes("sha-tur"), "confirm names short sha");
    assert.ok(
      copy.includes("resets the worktree and the conversation") &&
        copy.includes("Later messages") &&
        copy.includes("main repository is not touched"),
    );

    await m.click(m.query("[data-review-undo-cancel]") as HTMLElement);
    await m.flush();
    assert.equal(restores.length, 0, "Cancel must not restore");

    await m.click(secondUndo);
    await m.flush();
    await m.click(m.query("[data-review-undo-submit]") as HTMLElement);
    await m.flush();
    assert.deepEqual(restores, [{ threadId: "t1", sha: "sha-turn-1-aaaaaaaa" }]);
    assert.equal(reviews, 1, "successful undo also opens Changes");
    m.unmount();
  });

  it("Review without onFetchTurnDiff still opens the Git pane", async () => {
    let reviews = 0;
    const m = await mount(
      view({
        detail: twoRunDetail,
        runStats: async () => twoStats,
        onViewChanges: () => {
          reviews += 1;
        },
      }),
    );
    await m.flush();
    await m.click(m.queryAll("[data-review-open]")[0] as HTMLElement);
    assert.equal(reviews, 1);
    assert.equal(m.query("[data-turn-diff]"), null);
    m.unmount();
  });

  it("opening review-undo confirm moves focus out of the opener; Tab stays inside; Escape restores", async () => {
    const restores: Array<{ threadId: string; sha: string }> = [];
    const m = await mount(
      view({
        detail: twoRunDetail,
        runStats: async () => twoStats,
        restoreCheckpoint: async (threadId, sha) => {
          restores.push({ threadId, sha });
        },
      }),
    );
    await m.flush();
    const opener = m.query(
      "[data-review-bar='run-2'] [data-review-undo]",
    ) as HTMLButtonElement | null;
    assert.ok(opener, "Undo on second run");
    await inAct(() => opener.focus());
    await m.click(opener);
    await m.flush();
    const dialog = m.query("[data-review-undo-confirm]") as HTMLElement | null;
    assert.ok(dialog, "confirm dialog open");
    assert.ok(
      dialog.contains(document.activeElement),
      "opening the dialog must move focus inside it",
    );
    assert.notEqual(document.activeElement, opener);

    await m.pressFocused("Tab");
    const first = document.activeElement as HTMLElement;
    assert.ok(dialog.contains(first), "Tab stays inside");
    assert.equal(first.tagName, "BUTTON");

    await m.pressFocused("Tab");
    const second = document.activeElement as HTMLElement;
    assert.ok(dialog.contains(second), "second Tab stays inside");
    assert.notEqual(second, first);

    await m.pressFocused("Tab");
    assert.equal(document.activeElement, first, "Tab wraps inside the dialog");
    assert.equal(restores.length, 0, "Tab must not restore");

    await m.pressFocused("Escape");
    assert.equal(m.query("[data-review-undo-confirm]"), null);
    assert.equal(document.activeElement, opener, "Escape restores opener focus");
    assert.equal(restores.length, 0, "Escape must not restore");
    m.unmount();
  });

  it("Escape is ignored while restore is in flight; Tab stays inside", async () => {
    let resolveRestore!: () => void;
    const held = new Promise<void>((resolve) => {
      resolveRestore = resolve;
    });
    const restores: Array<{ threadId: string; sha: string }> = [];
    const m = await mount(
      view({
        detail: twoRunDetail,
        runStats: async () => twoStats,
        restoreCheckpoint: async (threadId, sha) => {
          restores.push({ threadId, sha });
          return held;
        },
      }),
    );
    await m.flush();
    const opener = m.query(
      "[data-review-bar='run-2'] [data-review-undo]",
    ) as HTMLButtonElement | null;
    assert.ok(opener, "Undo on second run");
    await m.click(opener);
    await m.flush();
    await m.click(m.query("[data-review-undo-submit]") as HTMLElement);
    await m.flush();
    const dialog = m.query("[data-review-undo-confirm]") as HTMLElement | null;
    assert.ok(dialog, "confirm stays mounted while restore is pending");
    assert.deepEqual(restores, [{ threadId: "t1", sha: "sha-turn-1-aaaaaaaa" }]);

    await m.pressFocused("Escape");
    assert.ok(
      m.query("[data-review-undo-confirm]"),
      "Escape is inert while restorePending",
    );
    assert.deepEqual(restores, [{ threadId: "t1", sha: "sha-turn-1-aaaaaaaa" }]);

    await m.pressFocused("Tab");
    assert.ok(
      dialog.contains(document.activeElement),
      "Tab stays inside while pending",
    );

    await inAct(async () => {
      resolveRestore();
      await Promise.resolve();
    });
    await m.flush();
    assert.equal(m.query("[data-review-undo-confirm]"), null);
    m.unmount();
  });
});

describe("ThreadView nested dialog focus", () => {
  it("opening rewind confirm moves focus out of the opener; Tab stays inside; Escape restores", async () => {
    const rewinds: string[] = [];
    const m = await mount(
      view({
        onRewindAndResubmit: async (messageId) => {
          rewinds.push(messageId);
        },
        detail: detail({
          messages: [
            msg({
              id: "u1",
              role: "user",
              text: "first prompt",
              createdAt: 10,
            }),
            msg({
              id: "a1",
              role: "assistant",
              text: "reply",
              createdAt: 20,
            }),
          ],
        }),
      }),
    );
    const editBtn = m.query('[data-edit-message="u1"]');
    assert.ok(editBtn, "edit affordance");
    await m.click(editBtn as HTMLElement);
    const opener = m.query('[data-edit-resubmit="u1"]') as HTMLElement | null;
    assert.ok(opener, "resubmit");
    await inAct(() => opener.focus());
    await m.click(opener);
    await m.flush();
    const dialog = m.query("[data-rewind-confirm]") as HTMLElement | null;
    assert.ok(dialog, "rewind confirm open");
    assert.ok(
      dialog.contains(document.activeElement),
      "opening the dialog must move focus inside it",
    );
    assert.notEqual(document.activeElement, opener);

    await m.pressFocused("Tab");
    const first = document.activeElement as HTMLElement;
    assert.ok(dialog.contains(first), "Tab stays inside");

    await m.pressFocused("Tab");
    const second = document.activeElement as HTMLElement;
    assert.ok(dialog.contains(second), "second Tab stays inside");
    assert.notEqual(second, first);

    await m.pressFocused("Tab");
    const third = document.activeElement as HTMLElement;
    assert.ok(dialog.contains(third), "third Tab stays inside");
    assert.deepEqual(rewinds, []);

    await m.pressFocused("Escape");
    assert.equal(m.query("[data-rewind-confirm]"), null);
    assert.equal(document.activeElement, opener, "Escape restores opener focus");
    assert.deepEqual(rewinds, []);
    m.unmount();
  });

  it("Escape is ignored while rewind is in flight; Tab stays inside", async () => {
    let resolveRewind!: () => void;
    const held = new Promise<void>((resolve) => {
      resolveRewind = resolve;
    });
    const rewinds: string[] = [];
    const m = await mount(
      view({
        onRewindAndResubmit: async (messageId) => {
          rewinds.push(messageId);
          return held;
        },
        detail: detail({
          messages: [
            msg({
              id: "u1",
              role: "user",
              text: "first prompt",
              createdAt: 10,
            }),
            msg({
              id: "a1",
              role: "assistant",
              text: "reply",
              createdAt: 20,
            }),
          ],
        }),
      }),
    );
    const editBtn = m.query('[data-edit-message="u1"]');
    assert.ok(editBtn, "edit affordance");
    await m.click(editBtn as HTMLElement);
    await m.click(m.query('[data-edit-resubmit="u1"]') as HTMLElement);
    await m.flush();
    await m.click(m.query("[data-rewind-confirm-submit]") as HTMLElement);
    await m.flush();
    const dialog = m.query("[data-rewind-confirm]") as HTMLElement | null;
    assert.ok(dialog, "confirm stays mounted while rewind is pending");
    assert.deepEqual(rewinds, ["u1"]);

    await m.pressFocused("Escape");
    assert.ok(
      m.query("[data-rewind-confirm]"),
      "Escape is inert while rewindPending",
    );
    assert.deepEqual(rewinds, ["u1"]);

    await m.pressFocused("Tab");
    assert.ok(
      dialog.contains(document.activeElement),
      "Tab stays inside while pending",
    );

    await inAct(async () => {
      resolveRewind();
      await Promise.resolve();
    });
    await m.flush();
    assert.equal(m.query("[data-rewind-confirm]"), null);
    m.unmount();
  });

  it("keeps confirm and editor open when rewind-and-resubmit rejects", async () => {
    const m = await mount(
      view({
        onRewindAndResubmit: async () => {
          throw new Error("Daily budget reached");
        },
        detail: detail({
          messages: [
            msg({
              id: "u1",
              role: "user",
              text: "first prompt",
              createdAt: 10,
            }),
            msg({
              id: "a1",
              role: "assistant",
              text: "reply",
              createdAt: 20,
            }),
          ],
        }),
      }),
    );
    await m.click(m.query('[data-edit-message="u1"]') as HTMLElement);
    await m.flush();
    await m.type(
      m.query('[data-edit-textarea="u1"]') as HTMLElement,
      "edited draft",
    );
    await m.click(m.query('[data-edit-resubmit="u1"]') as HTMLElement);
    await m.flush();
    await m.click(m.query("[data-rewind-confirm-submit]") as HTMLElement);
    await m.flush();

    assert.ok(
      m.query("[data-rewind-confirm]"),
      "rejected start must not close confirm",
    );
    const ta = m.query('[data-edit-textarea="u1"]') as HTMLTextAreaElement | null;
    assert.ok(ta, "editor stays mounted");
    assert.equal(ta!.value, "edited draft");
    m.unmount();
  });

  it("opening appsnap moves focus out of the composer; Tab stays inside including the window list; Escape restores", async () => {
    const m = await mount(
      view({
        onListSnapWindows: async () => [
          { id: "win-a", name: "Alpha" },
          { id: "win-b", name: "Beta" },
        ],
      }),
    );
    const opener = m.query("textarea") as HTMLElement | null;
    assert.ok(opener, "composer");
    await inAct(() => opener.focus());
    await inAct(() => {
      for (const type of ["keydown", "keyup", "keydown", "keyup"] as const) {
        window.dispatchEvent(
          new KeyboardEvent(type, { key: "Alt", bubbles: true }),
        );
      }
    });
    await m.flush();
    const dialog = m.query("[data-appsnap]") as HTMLElement | null;
    assert.ok(dialog, "appsnap overlay open");
    assert.ok(
      dialog.contains(document.activeElement),
      "opening the dialog must move focus inside it",
    );
    assert.notEqual(document.activeElement, opener);
    assert.ok(m.query('[data-appsnap-window="win-a"]'), "window list rendered");

    await m.pressFocused("Tab");
    const first = document.activeElement as HTMLElement;
    assert.ok(dialog.contains(first), "Tab stays inside");
    assert.equal(first.getAttribute("data-appsnap-window"), "win-a");

    await m.pressFocused("Tab");
    const second = document.activeElement as HTMLElement;
    assert.ok(dialog.contains(second), "second Tab stays inside");
    assert.equal(second.getAttribute("data-appsnap-window"), "win-b");

    await m.pressFocused("Tab");
    const third = document.activeElement as HTMLElement;
    assert.ok(dialog.contains(third), "Cancel stays in the cycle");
    assert.equal((third.textContent || "").trim(), "Cancel");

    await m.pressFocused("Tab");
    assert.equal(document.activeElement, first, "Tab wraps including windows");

    await m.pressFocused("Escape");
    assert.equal(m.query("[data-appsnap]"), null);
    assert.equal(document.activeElement, opener, "Escape restores opener focus");
    m.unmount();
  });

  it("Escape is ignored while appsnap capture is in flight; Tab stays inside", async () => {
    let resolveCapture!: () => void;
    const held = new Promise<AttachmentInfo | null>((resolve) => {
      resolveCapture = () =>
        resolve({
          kind: "image",
          path: "/tmp/snap.png",
          name: "snap.png",
        });
    });
    const captured: string[] = [];
    const m = await mount(
      view({
        onListSnapWindows: async () => [
          { id: "win-a", name: "Alpha" },
          { id: "win-b", name: "Beta" },
        ],
        onCaptureSnapWindow: async (sourceId) => {
          captured.push(sourceId);
          return held;
        },
      }),
    );
    await inAct(() => {
      for (const type of ["keydown", "keyup", "keydown", "keyup"] as const) {
        window.dispatchEvent(
          new KeyboardEvent(type, { key: "Alt", bubbles: true }),
        );
      }
    });
    await m.flush();
    await m.click(m.query('[data-appsnap-window="win-a"]') as HTMLElement);
    await m.flush();
    const dialog = m.query("[data-appsnap]") as HTMLElement | null;
    assert.ok(dialog, "overlay stays mounted while capture is pending");
    assert.deepEqual(captured, ["win-a"]);

    await m.pressFocused("Escape");
    assert.ok(m.query("[data-appsnap]"), "Escape is inert while snapBusy");
    assert.deepEqual(captured, ["win-a"]);

    await m.pressFocused("Tab");
    assert.ok(
      dialog.contains(document.activeElement),
      "Tab stays inside while pending",
    );

    await inAct(async () => {
      resolveCapture();
      await Promise.resolve();
    });
    await m.flush();
    assert.equal(m.query("[data-appsnap]"), null);
    m.unmount();
  });
});

const DROP_IMAGE: AttachmentInfo = {
  kind: "image",
  path: "/tmp/shot.png",
  name: "shot.png",
};

function dropTransfer(
  files: File[],
  opts: { itemsOnly?: boolean; directories?: string[] } = {},
) {
  const dirs = new Set(opts.directories ?? []);
  const items = files.map((file) => ({
    kind: "file",
    type: file.type,
    getAsFile: () => file,
    webkitGetAsEntry: () => ({
      isDirectory: dirs.has(file.name),
      isFile: !dirs.has(file.name),
      name: file.name,
    }),
  }));
  return {
    files: opts.itemsOnly ? [] : files,
    items,
    types: ["Files"],
    dropEffect: "none",
  };
}

async function dispatchOn(
  el: Element | null,
  type: string,
  dataTransfer: object,
) {
  assert.ok(el, `${type} target must exist`);
  const ev = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "dataTransfer", { value: dataTransfer });
  await inAct(() => {
    el.dispatchEvent(ev);
  });
}

describe("ThreadView file attachments (issue #653)", () => {
  it("renders a file chip on a user transcript message", async () => {
    const m = await mount(
      view({
        detail: detail({
          messages: [
            msg({
              id: "u1",
              role: "user",
              text: "see notes",
              createdAt: 10,
              attachments: [
                {
                  kind: "file",
                  path: "/tmp/notes.md",
                  name: "notes.md",
                },
              ],
            }),
          ],
        }),
      }),
    );
    assert.ok(
      m.query('[data-attachment-kind="file"]'),
      "user message must show a file chip",
    );
    assert.ok(m.text().includes("notes.md"));
    m.unmount();
  });

  it("marks a PDF chip text only when the runner sent extracted text (#466)", async () => {
    const pdf = { kind: "file" as const, path: "/tmp/spec.pdf", name: "spec.pdf" };
    for (const pdfText of [true, false]) {
      const m = await mount(
        view({
          detail: detail({
            messages: [
              msg({
                id: "u1",
                role: "user",
                text: "build it",
                createdAt: 10,
                attachments: [pdf],
                ...(pdfText ? { pdfText } : {}),
              }),
            ],
          }),
        }),
      );
      assert.ok(m.text().includes("spec.pdf"));
      assert.equal(m.text().includes("text only"), pdfText);
      m.unmount();
    }
  });
});

describe("ThreadView image-only user messages (issue #1759)", () => {
  const img = (n: number): AttachmentInfo => ({
    kind: "image",
    path: `/tmp/shot${n}.png`,
    name: `shot${n}.png`,
  });
  const loadDataUrl = async (p: string) => `data:image/png;base64,${p}`;

  it("single image: no bubble background, a right-aligned image wrapper", async () => {
    const m = await mount(
      view({
        onLoadAttachmentImage: loadDataUrl,
        detail: detail({
          messages: [
            msg({ id: "u1", role: "user", text: "", createdAt: 10, attachments: [img(1)] }),
          ],
        }),
      }),
    );
    await m.flush();
    assert.equal(
      m.query(".userBubble"),
      null,
      "an image-only message must not render the bubble background/padding",
    );
    assert.ok(m.query("[data-attachment-image]"), "a single-image wrapper must render");
    assert.ok(m.query("img.singleImage"), "the loaded image renders inside it");
    m.unmount();
  });

  it("three images collage with a layout attribute", async () => {
    const m = await mount(
      view({
        onLoadAttachmentImage: loadDataUrl,
        detail: detail({
          messages: [
            msg({
              id: "u1",
              role: "user",
              text: "",
              createdAt: 10,
              attachments: [img(1), img(2), img(3)],
            }),
          ],
        }),
      }),
    );
    await m.flush();
    const collage = m.query("[data-image-collage]");
    assert.ok(collage, "a collage container must render for several images");
    assert.equal(collage?.getAttribute("data-image-collage"), "3");
    assert.equal(m.queryAll("img.collageImage").length, 3);
    m.unmount();
  });

  it("five images collapse the fifth into a +1 overlay on the fourth tile", async () => {
    const m = await mount(
      view({
        onLoadAttachmentImage: loadDataUrl,
        detail: detail({
          messages: [
            msg({
              id: "u1",
              role: "user",
              text: "",
              createdAt: 10,
              attachments: [img(1), img(2), img(3), img(4), img(5)],
            }),
          ],
        }),
      }),
    );
    await m.flush();
    assert.equal(
      m.queryAll("img.collageImage").length,
      4,
      "only the first four images get a tile",
    );
    assert.ok(m.text().includes("+1"), "the fifth image collapses into a +1 overlay");
    m.unmount();
  });

  it("text plus images keeps the ordinary bubble and chip rendering", async () => {
    const m = await mount(
      view({
        onLoadAttachmentImage: loadDataUrl,
        detail: detail({
          messages: [
            msg({
              id: "u1",
              role: "user",
              text: "check this out",
              createdAt: 10,
              attachments: [img(1)],
            }),
          ],
        }),
      }),
    );
    await m.flush();
    assert.ok(m.query(".userBubble"), "a message with text keeps the bubble");
    assert.equal(
      m.query("[data-attachment-image]"),
      null,
      "text alongside an image must not switch to the image-only layout",
    );
    assert.ok(
      m.query('[data-attachment-kind="image"]'),
      "falls back to the existing chip rendering",
    );
    m.unmount();
  });

  it("a mix of an image and a non-image file keeps today's chip rendering", async () => {
    const m = await mount(
      view({
        onLoadAttachmentImage: loadDataUrl,
        detail: detail({
          messages: [
            msg({
              id: "u1",
              role: "user",
              text: "",
              createdAt: 10,
              attachments: [img(1), { kind: "file", path: "/tmp/notes.md", name: "notes.md" }],
            }),
          ],
        }),
      }),
    );
    await m.flush();
    assert.ok(m.query(".userBubble"), "mixed attachments must not switch to the image-only layout");
    assert.equal(m.query("[data-attachment-image]"), null);
    assert.equal(m.query("[data-image-collage]"), null);
    m.unmount();
  });

  it("clicking an image-only attachment still opens the lightbox", async () => {
    const dataUrl = "data:image/png;base64,ZZZZ";
    const m = await mount(
      view({
        onLoadAttachmentImage: async () => dataUrl,
        detail: detail({
          messages: [
            msg({ id: "u1", role: "user", text: "", createdAt: 10, attachments: [img(1)] }),
          ],
        }),
      }),
    );
    await m.flush();
    assert.equal(m.query("[data-image-lightbox]"), null, "closed by default");
    await m.click(m.query("img.singleImage"));
    const box = m.query("[data-image-lightbox]");
    assert.ok(box, "clicking the image must open the lightbox");
    assert.equal(m.query("img.lightboxImg")?.getAttribute("src"), dataUrl);
    m.unmount();
  });

  it("right-clicking an image-only attachment offers Copy Image and copies it (#1801)", async () => {
    const dataUrl = "data:image/png;base64,ZZZZ";
    const clip = stubImageClipboard();
    try {
      const m = await mount(
        view({
          onLoadAttachmentImage: async () => dataUrl,
          detail: detail({
            messages: [
              msg({ id: "u1", role: "user", text: "", createdAt: 10, attachments: [img(1)] }),
            ],
          }),
        }),
      );
      await m.flush();
      await rightClickOn(m, m.query("img.singleImage") as HTMLElement);
      const copyItem = document.querySelector("[data-copy-image]");
      assert.ok(copyItem, "Copy Image offered on a right-clicked image");
      await m.click(copyItem as HTMLElement);
      await m.flush();
      assert.equal(clip.copied.length, 1, "clipboard.write called once");
      assert.deepEqual(clip.fetched, [dataUrl]);
      m.unmount();
    } finally {
      clip.restore();
    }
  });
});

describe("ThreadView file drop (issue #469)", () => {
  it("attaches a file dropped on the transcript, not only the composer", async () => {
    const seen: File[] = [];
    const m = await mount(
      view({
        onDropAttachmentFiles: async (files) => {
          seen.push(...files);
          return [DROP_IMAGE];
        },
        detail: detail({
          messages: [
            msg({
              id: "u1",
              role: "user",
              text: "TRANSCRIPT_DROP_TARGET",
              createdAt: 10,
            }),
          ],
        }),
      }),
    );
    assert.ok(
      m.text().includes("TRANSCRIPT_DROP_TARGET"),
      "user message must be on screen",
    );
    const transcript =
      m.query(".userBubble") ?? m.query("[class*='userBubble']");
    assert.ok(transcript, "user bubble must be the drop target");
    const file = new File([Uint8Array.from([1])], "shot.png", {
      type: "image/png",
    });
    await dispatchOn(transcript, "drop", dropTransfer([file]));
    await m.flush();
    assert.equal(seen.length, 1, "transcript drop must reach the classifier");
    assert.equal(seen[0].name, "shot.png");
    assert.ok(
      m.query('[data-attachment-kind="image"]'),
      "chip must appear on the composer after a transcript drop",
    );
    m.unmount();
  });

  it("applies the chat-width pref as a data attribute on the thread pane (#1767)", async () => {
    setChatWidth("wide");
    const m = await mount(
      view({
        detail: detail({
          messages: [
            msg({ id: "u1", role: "user", text: "hi", createdAt: 10 }),
          ],
        }),
      }),
    );
    const host = m.query("[data-thread-drop]");
    assert.ok(host, "thread pane must render");
    assert.equal(host!.getAttribute("data-chat-width"), "wide");
    m.unmount();
  });

  it("defaults the chat-width attribute to default", async () => {
    setChatWidth("default");
    const m = await mount(
      view({
        detail: detail({
          messages: [
            msg({ id: "u1", role: "user", text: "hi", createdAt: 10 }),
          ],
        }),
      }),
    );
    const host = m.query("[data-thread-drop]");
    assert.equal(host!.getAttribute("data-chat-width"), "default");
    m.unmount();
  });

  it("shows a drop overlay while a file drag hovers the thread", async () => {
    const m = await mount(
      view({
        onDropAttachmentFiles: async () => [],
        detail: detail({
          messages: [
            msg({
              id: "u1",
              role: "user",
              text: "hover target",
              createdAt: 10,
            }),
          ],
        }),
      }),
    );
    const host = m.query("[data-thread-drop]");
    assert.ok(host, "open thread is the drop target");
    assert.equal(
      m.query("[data-drop-overlay]"),
      null,
      "overlay stays hidden until a file drag enters",
    );
    await dispatchOn(host, "dragenter", {
      types: ["Files"],
      items: [],
      files: [],
    });
    assert.ok(m.query("[data-drop-overlay]"), "overlay must paint");
    assert.ok(
      m.text().includes("Drop files or folders"),
      "overlay copy names files and folders",
    );
    m.unmount();
  });
});

/**
 * jsdom has no ResizeObserver and no layout. The pin-to-bottom effect in
 * ThreadView must still re-pin when a child's box grows after paint (images,
 * highlight, webfonts) with no React state change — issue #408.
 */
type FakeROCallback = (
  entries: ResizeObserverEntry[],
  observer: ResizeObserver,
) => void;

const fakeObservers: Array<{
  cb: FakeROCallback;
  targets: Set<Element>;
}> = [];

class FakeResizeObserver {
  private readonly targets = new Set<Element>();
  constructor(private readonly cb: FakeROCallback) {
    fakeObservers.push({ cb, targets: this.targets });
  }
  observe(el: Element) {
    this.targets.add(el);
  }
  unobserve(el: Element) {
    this.targets.delete(el);
  }
  disconnect() {
    this.targets.clear();
  }
}

function installFakeResizeObserver() {
  fakeObservers.length = 0;
  (
    globalThis as unknown as { ResizeObserver: typeof ResizeObserver }
  ).ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
}

function fireObservedResizes() {
  for (const o of fakeObservers) {
    if (o.targets.size === 0) continue;
    o.cb(
      [...o.targets].map((target) => ({ target }) as ResizeObserverEntry),
      o as unknown as ResizeObserver,
    );
  }
}

function fakeScrollMetrics(
  el: HTMLElement,
  layout: { clientHeight: number; scrollHeight: number; scrollTop: number },
) {
  Object.defineProperty(el, "clientHeight", {
    configurable: true,
    get: () => layout.clientHeight,
  });
  Object.defineProperty(el, "scrollHeight", {
    configurable: true,
    get: () => layout.scrollHeight,
  });
  Object.defineProperty(el, "scrollTop", {
    configurable: true,
    get: () => layout.scrollTop,
    set: (value: number) => {
      layout.scrollTop = value;
    },
  });
}

describe("ThreadView stick-to-bottom on content resize (issue #408)", () => {
  const prevRO = (globalThis as { ResizeObserver?: typeof ResizeObserver })
    .ResizeObserver;

  beforeEach(() => {
    installFakeResizeObserver();
  });

  afterEach(() => {
    fakeObservers.length = 0;
    if (prevRO) {
      (
        globalThis as unknown as { ResizeObserver: typeof ResizeObserver }
      ).ResizeObserver = prevRO;
    } else {
      delete (globalThis as { ResizeObserver?: typeof ResizeObserver })
        .ResizeObserver;
    }
  });

  const sizedDetail = () =>
    detail({
      messages: [
        msg({
          id: "u1",
          role: "user",
          text: "PIN_TARGET_PROMPT",
          createdAt: 10,
        }),
        msg({
          id: "a1",
          role: "assistant",
          text: "PIN_TARGET_REPLY",
          createdAt: 20,
        }),
      ],
    });

  for (const following of [true, false]) {
    it(`restores ${following ? "bottom following" : "a reader's position"} after recording mode replaces the scroll body`, async () => {
      const open = sizedDetail();
      const m = await mount(view({ detail: open }));
      const firstBody = m.query("[data-thread-body]") as HTMLElement;
      const layout = { clientHeight: 400, scrollHeight: 1000, scrollTop: following ? 600 : 80 };
      const proto = HTMLElement.prototype;
      const saved = ["clientHeight", "scrollHeight", "scrollTop"].map((key) => [key, Object.getOwnPropertyDescriptor(proto, key)] as const);
      fakeScrollMetrics(proto, layout);
      // Detached elements no longer have a CSS layout box. Reading their
      // scrollTop after DOM removal returns zero in a real browser.
      Object.defineProperty(proto, "scrollTop", {
        configurable: true,
        get(this: HTMLElement) { return this.isConnected ? layout.scrollTop : 0; },
        set(value: number) { layout.scrollTop = value; },
      });
      try {
        await inAct(async () => firstBody.dispatchEvent(new Event("scroll")));
        await m.rerender(view({ detail: open, presentationHidden: true }));
        assert.equal(m.query("[data-thread-body]"), null);
        layout.scrollTop = 0;
        await m.rerender(view({ detail: open, presentationHidden: false }));
        const restored = m.query("[data-thread-body]") as HTMLElement;
        assert.notEqual(restored, firstBody);
        assert.equal(layout.scrollTop, following ? 1000 : 80, "unchanged completed transcript restores before paint");
        assert.ok(fakeObservers.some((observer) => observer.targets.has(restored)), "new body is observed after reveal");
        layout.scrollHeight = 1800;
        await inAct(async () => fireObservedResizes());
        assert.equal(layout.scrollTop, following ? 1800 : 80, "follow behavior survives later content growth");
      } finally {
        m.unmount();
        for (const [key, descriptor] of saved) {
          if (descriptor) Object.defineProperty(proto, key, descriptor);
          else delete (proto as unknown as Record<string, unknown>)[key];
        }
      }
    });
  }

  it("re-pins to the bottom when content grows while the user is stuck", async () => {
    const m = await mount(view({ detail: sizedDetail() }));
    const body = m.query(".body") as HTMLElement | null;
    assert.ok(body, "scroll body must render");
    assert.ok(
      fakeObservers.some((o) => o.targets.size > 0),
      "ResizeObserver must watch the scroll body (or its children)",
    );

    const layout = { clientHeight: 400, scrollHeight: 1000, scrollTop: 600 };
    fakeScrollMetrics(body, layout);
    layout.scrollHeight = 1400;
    fireObservedResizes();

    assert.equal(
      layout.scrollTop,
      1400,
      "pinned view must follow content that grew after paint",
    );
    m.unmount();
  });

  it("does not move the view when the user has scrolled up and content grows", async () => {
    const m = await mount(view({ detail: sizedDetail() }));
    const body = m.query(".body") as HTMLElement | null;
    assert.ok(body, "scroll body must render");

    const layout = { clientHeight: 400, scrollHeight: 1000, scrollTop: 80 };
    fakeScrollMetrics(body, layout);
    await inAct(async () => body.dispatchEvent(new Event("scroll")));
    layout.scrollHeight = 1400;
    fireObservedResizes();

    assert.equal(
      layout.scrollTop,
      80,
      "a user who scrolled up must not be yanked back to the bottom",
    );
    m.unmount();
  });

  /**
   * Issue #607: Chrome fires a delayed scroll when the transcript remounts
   * (thread switch) or a tall permission card lands. That event used to
   * clear stickToBottom, after which ResizeObserver refused to pin.
   */
  it("re-pins after a thread switch even if a late scroll reports not-at-bottom (issue #607)", async () => {
    const threadA = sizedDetail();
    const threadB = detail({
      thread: thread({ id: "t2", title: "other thread" }),
      messages: [
        msg({
          id: "u2",
          role: "user",
          text: "THREAD_B_PROMPT",
          createdAt: 10,
        }),
        msg({
          id: "a2",
          role: "assistant",
          text: "THREAD_B_REPLY",
          createdAt: 20,
        }),
      ],
    });

    function SwitchHarness() {
      const [open, setOpen] = useState<ThreadDetail | null>(threadA);
      return (
        <div>
          <button type="button" data-stick-null="" onClick={() => setOpen(null)}>
            gap
          </button>
          <button type="button" data-stick-b="" onClick={() => setOpen(threadB)}>
            b
          </button>
          {view({ detail: open })}
        </div>
      );
    }

    const m = await mount(<SwitchHarness />);
    const firstBody = m.query(".body") as HTMLElement | null;
    assert.ok(firstBody, "thread A scroll body");
    const firstLayout = { clientHeight: 400, scrollHeight: 1000, scrollTop: 80 };
    fakeScrollMetrics(firstBody, firstLayout);
    await inAct(async () => firstBody.dispatchEvent(new Event("scroll")));

    await inAct(async () => {
      (m.query("[data-stick-null]") as HTMLButtonElement).click();
    });
    assert.equal(m.query(".body"), null, "loading gap unmounts the body");

    await inAct(async () => {
      (m.query("[data-stick-b]") as HTMLButtonElement).click();
    });
    const body = m.query(".body") as HTMLElement | null;
    assert.ok(body, "thread B scroll body");
    assert.ok(m.text().includes("THREAD_B_REPLY"));

    const layout = { clientHeight: 400, scrollHeight: 2000, scrollTop: 0 };
    fakeScrollMetrics(body, layout);
    await inAct(async () => body.dispatchEvent(new Event("scroll")));
    fireObservedResizes();

    assert.equal(
      layout.scrollTop,
      2000,
      "switching threads must land on the latest messages even if a leftover scroll event reported we were away from the bottom",
    );
    m.unmount();
  });

  it("re-pins when a permission prompt appears even if a late scroll unsticks (issue #607)", async () => {
    const pending: PendingPermissionInfo = {
      requestId: "req-607",
      toolName: "Bash",
      summary: "Bash: npm test",
      input: '{"command":"npm test"}',
      command: "npm test",
    };

    function PermHarness() {
      const [open, setOpen] = useState(sizedDetail());
      return (
        <div>
          <button
            type="button"
            data-stick-perm=""
            onClick={() =>
              setOpen((prev) => ({ ...prev, pendingPermission: pending }))
            }
          >
            perm
          </button>
          {view({ detail: open })}
        </div>
      );
    }

    const m = await mount(<PermHarness />);
    const body = m.query(".body") as HTMLElement | null;
    assert.ok(body, "scroll body");

    const layout = { clientHeight: 400, scrollHeight: 1000, scrollTop: 600 };
    fakeScrollMetrics(body, layout);

    await inAct(async () => {
      (m.query("[data-stick-perm]") as HTMLButtonElement).click();
    });
    assert.ok(m.query("[data-permission-card]"), "permission card mounted");

    layout.scrollHeight = 1400;
    body.dispatchEvent(new Event("scroll"));
    fireObservedResizes();

    assert.equal(
      layout.scrollTop,
      1400,
      "a permission prompt must pull the view to the action even if a non-user scroll event reported we had left the bottom",
    );
    m.unmount();
  });

  /**
   * Issue #1475: reading scrollHeight in the pin layout effect forced a
   * synchronous layout on every streamed push. Plain appends now leave the
   * pin to the ResizeObserver; #607's two cases still pin before paint.
   */
  it("pins thread switches and permission cards before paint but leaves appends to the ResizeObserver (#1475)", async () => {
    const pending: PendingPermissionInfo = {
      requestId: "req-1475",
      toolName: "Bash",
      summary: "Bash: npm test",
      input: '{"command":"npm test"}',
      command: "npm test",
    };
    const threadB = detail({
      thread: thread({ id: "t2", title: "other thread" }),
      messages: [msg({ id: "b1", role: "user", text: "THREAD_B", createdAt: 10 })],
    });

    function Harness() {
      const [open, setOpen] = useState(sizedDetail());
      return (
        <div>
          <button
            type="button"
            data-append=""
            onClick={() =>
              setOpen((prev) => ({
                ...prev,
                messages: [
                  ...prev.messages,
                  msg({ id: "a2", role: "assistant", text: "APPENDED", createdAt: 30 }),
                ],
              }))
            }
          >
            append
          </button>
          <button
            type="button"
            data-perm=""
            onClick={() => setOpen((prev) => ({ ...prev, pendingPermission: pending }))}
          >
            perm
          </button>
          <button type="button" data-switch="" onClick={() => setOpen(threadB)}>
            switch
          </button>
          {view({ detail: open })}
        </div>
      );
    }

    const m = await mount(<Harness />);
    const body = m.query(".body") as HTMLElement;
    const layout = { clientHeight: 400, scrollHeight: 1000, scrollTop: 600 };
    fakeScrollMetrics(body, layout);
    let reads = 0;
    Object.defineProperty(body, "scrollHeight", {
      configurable: true,
      get: () => {
        reads++;
        return layout.scrollHeight;
      },
    });

    layout.scrollHeight = 1400;
    await inAct(async () => {
      (m.query("[data-append]") as HTMLButtonElement).click();
    });
    assert.ok(m.text().includes("APPENDED"));
    assert.equal(reads, 0, "a plain append must not force a layout read");
    fireObservedResizes();
    assert.equal(layout.scrollTop, 1400, "the ResizeObserver pins the append");

    layout.scrollHeight = 2400;
    await inAct(async () => {
      (m.query("[data-perm]") as HTMLButtonElement).click();
    });
    assert.ok(m.query("[data-permission-card]"));
    assert.equal(layout.scrollTop, 2400, "a permission card pins before paint");

    layout.scrollHeight = 3500;
    await inAct(async () => {
      (m.query("[data-switch]") as HTMLButtonElement).click();
    });
    assert.ok(m.text().includes("THREAD_B"));
    assert.equal(m.query(".body"), body, "a direct switch keeps the scroll body");
    assert.equal(layout.scrollTop, 3500, "a thread switch pins before paint");
    m.unmount();
  });
});

describe("ThreadView jump to latest pill (#1782)", () => {
  const prevRO = (globalThis as { ResizeObserver?: typeof ResizeObserver })
    .ResizeObserver;

  beforeEach(() => {
    installFakeResizeObserver();
  });

  afterEach(() => {
    fakeObservers.length = 0;
    if (prevRO) {
      (
        globalThis as unknown as { ResizeObserver: typeof ResizeObserver }
      ).ResizeObserver = prevRO;
    } else {
      delete (globalThis as { ResizeObserver?: typeof ResizeObserver })
        .ResizeObserver;
    }
  });

  const twoMessages = () =>
    detail({
      messages: [
        msg({ id: "u1", role: "user", text: "PILL_PROMPT", createdAt: 10 }),
        msg({ id: "a1", role: "assistant", text: "PILL_REPLY", createdAt: 20 }),
      ],
    });

  it("is hidden while the transcript is at (or near) the bottom", async () => {
    const m = await mount(view({ detail: twoMessages() }));
    const body = m.query(".body") as HTMLElement;
    assert.ok(body, "scroll body must render");
    const layout = { clientHeight: 400, scrollHeight: 1000, scrollTop: 620 };
    fakeScrollMetrics(body, layout);
    await inAct(async () => body.dispatchEvent(new Event("scroll")));
    assert.equal(
      m.query("[data-jump-to-latest]"),
      null,
      "within STICK_BOTTOM_PX of the bottom, no pill",
    );
    m.unmount();
  });

  it("appears once the user scrolls up more than about one screen", async () => {
    const m = await mount(view({ detail: twoMessages() }));
    const body = m.query(".body") as HTMLElement;
    const layout = { clientHeight: 400, scrollHeight: 2000, scrollTop: 0 };
    fakeScrollMetrics(body, layout);
    await inAct(async () => body.dispatchEvent(new Event("scroll")));
    const pill = m.query("[data-jump-to-latest]");
    assert.ok(pill, "scrolled far past the bottom, the pill must show");
    assert.match(pill!.textContent || "", /Jump to latest/);
    m.unmount();
  });

  it("clicking the pill scrolls to the bottom, re-sticks, and hides itself", async () => {
    const m = await mount(view({ detail: twoMessages() }));
    const body = m.query(".body") as HTMLElement;
    const layout = { clientHeight: 400, scrollHeight: 2000, scrollTop: 0 };
    fakeScrollMetrics(body, layout);
    await inAct(async () => body.dispatchEvent(new Event("scroll")));
    const pill = m.query("[data-jump-to-latest]") as HTMLButtonElement;
    assert.ok(pill, "pill must be showing before the click");

    await m.click(pill);
    assert.equal(
      layout.scrollTop,
      layout.scrollHeight,
      "clicking the pill must land on the latest content",
    );
    assert.equal(
      m.query("[data-jump-to-latest]"),
      null,
      "the pill hides itself once it has jumped",
    );

    // Re-stuck: a later append must pull the view along, same as #408. (The
    // jump landed scrollTop on the OLD scrollHeight, same convention as
    // pinIfStuck elsewhere in this file; grow past clientHeight too so the
    // fake, unclamped scrollTop setter reports a genuinely positive distance.)
    layout.scrollHeight = 3000;
    fireObservedResizes();
    assert.equal(
      layout.scrollTop,
      3000,
      "re-sticking means the next append still pins to the bottom",
    );
    m.unmount();
  });

  it("marks new content once it arrives while the user is scrolled away", async () => {
    function Harness() {
      const [d, setD] = useState(twoMessages());
      return (
        <div>
          <button
            type="button"
            data-append=""
            onClick={() =>
              setD((prev) => ({
                ...prev,
                messages: [
                  ...prev.messages,
                  msg({
                    id: "a2",
                    role: "assistant",
                    text: "LATER_REPLY",
                    createdAt: 30,
                  }),
                ],
              }))
            }
          >
            append
          </button>
          {view({ detail: d })}
        </div>
      );
    }
    const m = await mount(<Harness />);
    const body = m.query(".body") as HTMLElement;
    const layout = { clientHeight: 400, scrollHeight: 2000, scrollTop: 0 };
    fakeScrollMetrics(body, layout);
    await inAct(async () => body.dispatchEvent(new Event("scroll")));
    const pillBefore = m.query("[data-jump-to-latest]");
    assert.ok(pillBefore, "scrolled away: pill shows without 'new' yet");
    assert.doesNotMatch(pillBefore!.textContent || "", /new/);

    layout.scrollHeight = 2400;
    await inAct(async () => {
      (m.query("[data-append]") as HTMLButtonElement).click();
    });
    const pillAfter = m.query("[data-jump-to-latest]");
    assert.ok(pillAfter, "still scrolled away after the append");
    assert.match(
      pillAfter!.textContent || "",
      /· new/,
      "content arrived while away: the pill flags it",
    );
    m.unmount();
  });
});

describe("ThreadView permission redirect (#1762)", () => {
  const pending: PendingPermissionInfo = {
    requestId: "req-1762",
    toolName: "Bash",
    summary: "Bash: npm test",
    input: '{"command":"npm test"}',
    command: "npm test",
  };

  // The permission card's own command editor is a textarea too, and (#509)
  // it sits above the composer in the DOM — a bare querySelector("textarea")
  // grabs that one instead.
  const composerTextarea = (m: { container: HTMLElement }) =>
    Array.from(m.container.querySelectorAll("textarea")).find(
      (t) => !t.hasAttribute("data-permission-command"),
    ) as HTMLTextAreaElement;

  it("hints that sending declines the card and redirects the agent", async () => {
    const m = await mount(
      view({
        detail: detail({
          thread: thread({ status: "working" }),
          pendingPermission: pending,
        }),
      }),
    );
    const hint = m.query("[data-permission-redirect-hint]");
    assert.ok(hint, "permission card must show the redirect hint");
    assert.match(
      hint.textContent ?? "",
      /sending a message declines this and redirects the agent/i,
    );
    m.unmount();
  });

  it("sending a normal message redirects instead of starting or queueing a run", async () => {
    const started: string[] = [];
    const redirected: Array<{ requestId: string; prompt: string }> = [];
    const m = await mount(
      view({
        onStartRun: (prompt) => {
          started.push(prompt);
        },
        onRedirectPermission: (requestId, prompt) => {
          redirected.push({ requestId, prompt });
        },
        detail: detail({
          thread: thread({ status: "working" }),
          pendingPermission: pending,
        }),
      }),
    );
    const ta = composerTextarea(m);
    await m.type(ta, "do the other thing instead");
    await m.click(m.query('button[data-composer-send]'));
    assert.deepEqual(redirected, [
      { requestId: "req-1762", prompt: "do the other thing instead" },
    ]);
    assert.equal(started.length, 0, "a plain send must not start/queue a run");
    m.unmount();
  });

  it("a /btw side question still goes through onStartRun, not the redirect", async () => {
    const started: string[] = [];
    const redirected: string[] = [];
    const m = await mount(
      view({
        onStartRun: (prompt) => {
          started.push(prompt);
        },
        onRedirectPermission: (_requestId, prompt) => {
          redirected.push(prompt);
        },
        detail: detail({
          thread: thread({ status: "working" }),
          pendingPermission: pending,
        }),
      }),
    );
    const ta = composerTextarea(m);
    await m.type(ta, "/btw is this safe?");
    await m.click(m.query('button[data-composer-send]'));
    assert.equal(redirected.length, 0, "/btw must not decline the permission card");
    assert.deepEqual(started, ["/btw is this safe?"]);
    m.unmount();
  });
});

describe("ThreadView deferred question/approval cards (#1789)", () => {
  const pending: PendingPermissionInfo = {
    requestId: "req-1789",
    toolName: "Bash",
    summary: "Bash: npm test",
    input: '{"command":"npm test"}',
    command: "npm test",
  };

  // Same caveat as the #1762 redirect tests: the permission card's own
  // command editor is a textarea too.
  const composerTextarea = (m: { container: HTMLElement }) =>
    Array.from(m.container.querySelectorAll("textarea")).find(
      (t) => !t.hasAttribute("data-permission-command"),
    ) as HTMLTextAreaElement;

  it("holds the card back while the composer is mid-type, with a notice in its place", async () => {
    const m = await mount(
      view({ detail: detail({ thread: thread({ status: "working" }) }) }),
    );
    const ta = composerTextarea(m);
    await inAct(() => ta.focus());
    await m.type(ta, "still writing this");

    await m.rerender(
      view({
        detail: detail({
          thread: thread({ status: "working" }),
          pendingPermission: pending,
        }),
      }),
    );

    assert.equal(
      m.query("[data-permission-redirect-hint]"),
      null,
      "the real card must not mount while the user is typing",
    );
    const notice = m.query("[data-deferred-card-notice]");
    assert.ok(notice, "a compact notice must show in its place");
    assert.match(notice!.textContent ?? "", /approval needed/i);
    assert.match(
      notice!.textContent ?? "",
      /sending will decline and redirect/i,
      "the notice must carry the #1762 redirect warning too",
    );
    m.unmount();
  });

  it("reveals the card once 1.5s pass with no further typing", async () => {
    const m = await mount(
      view({ detail: detail({ thread: thread({ status: "working" }) }) }),
    );
    const ta = composerTextarea(m);
    await inAct(() => ta.focus());
    await m.type(ta, "still writing this");

    await m.rerender(
      view({
        detail: detail({
          thread: thread({ status: "working" }),
          pendingPermission: pending,
        }),
      }),
    );
    assert.ok(m.query("[data-deferred-card-notice]"), "deferred first");

    // Real timer, not a fixed-offset fake: the component arms a real
    // setTimeout off the last keystroke, same as the #607 idle-chain test
    // above. 1.6s comfortably clears the 1.5s idle window.
    await inAct(() => new Promise((r) => setTimeout(r, 1600)));

    assert.ok(
      m.query("[data-permission-redirect-hint]"),
      "the idle timeout must reveal the real card",
    );
    assert.equal(m.query("[data-deferred-card-notice]"), null);
    m.unmount();
  });

  it("shows the card immediately when the composer was not being typed into", async () => {
    const m = await mount(
      view({
        detail: detail({
          thread: thread({ status: "working" }),
          pendingPermission: pending,
        }),
      }),
    );
    assert.ok(
      m.query("[data-permission-redirect-hint]"),
      "no typing happened, so the card must not be held back",
    );
    assert.equal(m.query("[data-deferred-card-notice]"), null);
    m.unmount();
  });

  it("never holds back a card once the composer is cleared, even mid-typing-window", async () => {
    const m = await mount(
      view({ detail: detail({ thread: thread({ status: "working" }) }) }),
    );
    const ta = composerTextarea(m);
    await inAct(() => ta.focus());
    await m.type(ta, "still writing this");
    await m.type(ta, "");

    await m.rerender(
      view({
        detail: detail({
          thread: thread({ status: "working" }),
          pendingPermission: pending,
        }),
      }),
    );

    assert.ok(
      m.query("[data-permission-redirect-hint]"),
      "an empty composer must never defer the card",
    );
    assert.equal(m.query("[data-deferred-card-notice]"), null);
    m.unmount();
  });

  it("clicking the notice opens the card right away", async () => {
    const m = await mount(
      view({ detail: detail({ thread: thread({ status: "working" }) }) }),
    );
    const ta = composerTextarea(m);
    await inAct(() => ta.focus());
    await m.type(ta, "still writing this");

    await m.rerender(
      view({
        detail: detail({
          thread: thread({ status: "working" }),
          pendingPermission: pending,
        }),
      }),
    );
    assert.ok(m.query("[data-deferred-card-notice]"));

    await m.click(m.query("[data-deferred-card-open]"));

    assert.ok(
      m.query("[data-permission-redirect-hint]"),
      "clicking the notice must open the real card immediately",
    );
    assert.equal(m.query("[data-deferred-card-notice]"), null);
    m.unmount();
  });

  it("still redirects a send while the card is deferred (#1762 semantics unchanged)", async () => {
    const redirected: Array<{ requestId: string; prompt: string }> = [];
    const started: string[] = [];
    const m = await mount(
      view({
        onStartRun: (prompt) => {
          started.push(prompt);
        },
        onRedirectPermission: (requestId, prompt) => {
          redirected.push({ requestId, prompt });
        },
        detail: detail({ thread: thread({ status: "working" }) }),
      }),
    );
    const ta = composerTextarea(m);
    await inAct(() => ta.focus());
    await m.type(ta, "do the other thing instead");

    await m.rerender(
      view({
        onStartRun: (prompt) => {
          started.push(prompt);
        },
        onRedirectPermission: (requestId, prompt) => {
          redirected.push({ requestId, prompt });
        },
        detail: detail({
          thread: thread({ status: "working" }),
          pendingPermission: pending,
        }),
      }),
    );
    assert.ok(
      m.query("[data-deferred-card-notice]"),
      "sanity: the card is deferred for this send",
    );

    await m.click(m.query('button[data-composer-send]'));
    assert.deepEqual(redirected, [
      { requestId: "req-1789", prompt: "do the other thing instead" },
    ]);
    assert.equal(started.length, 0, "a deferred card still counts as open");
    m.unmount();
  });

  it("labels a deferred persisted question without the redirect warning", async () => {
    const m = await mount(
      view({ detail: detail({ thread: thread({ status: "working" }) }) }),
    );
    const ta = composerTextarea(m);
    await inAct(() => ta.focus());
    await m.type(ta, "still writing this");

    await m.rerender(
      view({
        detail: detail({
          thread: thread({
            status: "working",
            pendingQuestion: {
              id: "q-1",
              askedAt: Date.now(),
              questions: [
                {
                  question: "Which auth method?",
                  header: "Auth method",
                  multiSelect: false,
                  options: [{ label: "OAuth", description: "" }],
                },
              ],
            },
          }),
        }),
      }),
    );

    const notice = m.query("[data-deferred-card-notice]");
    assert.ok(notice);
    assert.match(notice!.textContent ?? "", /agent is asking a question/i);
    assert.equal(
      m.query("[data-deferred-card-redirect-hint]"),
      null,
      "a question card never carries the #1762 redirect warning",
    );
    m.unmount();
  });
});

describe("ThreadView back-to-back user message bursts (#1789)", () => {
  it("tags a lone user message as a single burst", () => {
    const html = render({
      detail: detail({
        messages: [msg({ id: "u1", role: "user", text: "one off", createdAt: 10 })],
      }),
    });
    assert.ok(html.includes('data-burst="single"'));
  });

  it("tags consecutive user messages first/middle/last, and resets after agent output", () => {
    const html = render({
      detail: detail({
        messages: [
          msg({ id: "u1", role: "user", text: "QUEUED_ONE", createdAt: 10 }),
          msg({ id: "u2", role: "user", text: "QUEUED_TWO", createdAt: 11 }),
          msg({ id: "u3", role: "user", text: "QUEUED_THREE", createdAt: 12 }),
          msg({
            id: "a1",
            role: "assistant",
            text: "ASSISTANT_REPLY",
            createdAt: 20,
          }),
          msg({ id: "u4", role: "user", text: "AFTER_REPLY", createdAt: 30 }),
        ],
      }),
    });
    // The burst members carry first/middle/last; the lone trailing message
    // (an agent turn came between it and the burst) is single again.
    const u1Idx = html.indexOf("QUEUED_ONE");
    const u2Idx = html.indexOf("QUEUED_TWO");
    const u3Idx = html.indexOf("QUEUED_THREE");
    const u4Idx = html.indexOf("AFTER_REPLY");
    const burstAttrNear = (idx: number) => {
      const before = html.lastIndexOf("data-burst=", idx);
      return html.slice(before, before + 20);
    };
    assert.match(burstAttrNear(u1Idx), /data-burst="first"/);
    assert.match(burstAttrNear(u2Idx), /data-burst="middle"/);
    assert.match(burstAttrNear(u3Idx), /data-burst="last"/);
    assert.match(burstAttrNear(u4Idx), /data-burst="single"/);
  });

  it("shows the shared time only on the last message of a burst", () => {
    const html = render({
      detail: detail({
        messages: [
          msg({ id: "u1", role: "user", text: "QUEUED_ONE", createdAt: 10 }),
          msg({ id: "u2", role: "user", text: "QUEUED_TWO", createdAt: 11 }),
        ],
      }),
    });
    const firstSlice = html.slice(
      html.lastIndexOf("<article", html.indexOf("QUEUED_ONE")),
      html.indexOf("QUEUED_ONE"),
    );
    assert.ok(
      !firstSlice.includes("data-burst-time"),
      "the first bubble of a burst must not carry its own time",
    );
    assert.ok(
      html.includes("data-burst-time"),
      "the group's shared time must render once, on the last bubble",
    );
  });

  it("keeps steer badges per message inside a burst", () => {
    const html = render({
      detail: detail({
        messages: [
          msg({ id: "u1", role: "user", text: "QUEUED_ONE", createdAt: 10 }),
          msg({
            id: "u2",
            role: "user",
            text: "QUEUED_TWO",
            createdAt: 11,
            steer: true,
          }),
        ],
      }),
    });
    assert.equal(
      [...html.matchAll(/data-steer-label=""/g)].length,
      1,
      "only the steered message shows the badge, burst or not",
    );
  });
});

describe("ThreadView long user message fold (issue #1801)", () => {
  const LONG_TEXT = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n");

  it("a short message is never clamped and shows no toggle", () => {
    const html = render({
      detail: detail({
        messages: [msg({ id: "u1", role: "user", text: "a short prompt", createdAt: 10 })],
      }),
    });
    assert.ok(!html.includes("data-user-text-folded"), "no clamp class");
    assert.ok(!html.includes("data-user-text-fold-toggle"), "no toggle button");
  });

  it("a message over the line threshold is clamped with a Show more toggle", () => {
    const html = render({
      detail: detail({
        messages: [msg({ id: "u1", role: "user", text: LONG_TEXT, createdAt: 10 })],
      }),
    });
    assert.ok(html.includes("data-user-text-folded"));
    assert.ok(html.includes("data-user-text-fold-toggle"));
    assert.match(html, /Show more/);
  });

  it("a message over the char threshold (few lines, very long) is also clamped", () => {
    const html = render({
      detail: detail({
        messages: [
          msg({ id: "u1", role: "user", text: "x".repeat(1300), createdAt: 10 }),
        ],
      }),
    });
    assert.ok(html.includes("data-user-text-folded"));
  });

  it("Show more expands the message, keeping it expanded on its own re-renders; Show less re-clamps", async () => {
    const m = await mount(
      view({
        detail: detail({
          messages: [msg({ id: "u1", role: "user", text: LONG_TEXT, createdAt: 10 })],
        }),
      }),
    );
    assert.ok(m.query("[data-user-text-folded]"), "starts clamped");
    const toggle = m.query("[data-user-text-fold-toggle]") as HTMLElement;
    assert.ok(toggle);
    assert.equal(toggle.textContent, "Show more");
    await m.click(toggle);
    assert.equal(m.query("[data-user-text-folded]"), null, "expanded: no clamp class");
    assert.equal(toggle.textContent, "Show less");
    await m.click(toggle);
    assert.ok(m.query("[data-user-text-folded]"), "re-clamped");
    assert.equal(toggle.textContent, "Show more");
    m.unmount();
  });

  it("folding does not disturb copy, edit, pin or burst grouping", async () => {
    const m = await mount(
      view({
        onRewindAndResubmit: async () => {},
        detail: detail({
          messages: [
            msg({ id: "u1", role: "user", text: LONG_TEXT, createdAt: 10 }),
            msg({ id: "u2", role: "user", text: "short follow-up", createdAt: 11 }),
          ],
        }),
      }),
    );
    // Burst grouping (#1789) still applies across a folded + short pair.
    const html = m.html();
    assert.match(html, /data-burst="first"/);
    assert.match(html, /data-burst="last"/);
    assert.ok(m.query("[data-edit-message]"), "edit affordance still present");
    assert.ok(m.query("[data-msg-copy]"), "copy button still present");
    m.unmount();
  });

  it("never folds while the message is being edited", async () => {
    const m = await mount(
      view({
        onRewindAndResubmit: async () => {},
        detail: detail({
          messages: [msg({ id: "u1", role: "user", text: LONG_TEXT, createdAt: 10 })],
        }),
      }),
    );
    await m.click(m.query('[data-edit-message="u1"]'));
    assert.equal(
      m.query("[data-user-text-folded]"),
      null,
      "no clamp while editing",
    );
    const ta = m.query('[data-edit-textarea="u1"]') as HTMLTextAreaElement | null;
    assert.ok(ta, "edit textarea shows full text, unclamped");
    assert.equal(ta!.value, LONG_TEXT);
    m.unmount();
  });
});

/**
 * Issue #555: a tall review itinerary used to consume the whole 520px
 * Changes panel, clip the commit box, and leave no scrollbar to reach it.
 * The commit box must stay a sibling of the itinerary scroller, not a child.
 */
describe("ThreadView Changes panel commit box (issue #555)", () => {
  it("keeps the commit box outside the itinerary scroller when the itinerary is tall", async () => {
    const m = await mount(
      view({
        changesOpen: true,
        detail: detail({
          thread: thread({
            title: "Review itinerary layout",
            plan: "GitHub issue #555: keep the commit box reachable under a tall itinerary",
          }),
          messages: [
            msg({
              id: "u1",
              role: "user",
              text: "GitHub issue #555: Changes panel: a tall review itinerary pushes the commit box out of the clipped panel",
              createdAt: 10,
            }),
          ],
        }),
        onFetchDiff: async () => ({
          files: [
            {
              path: ".github/workflows/ci.yml",
              status: "M",
              additions: 8,
              deletions: 2,
            },
            {
              path: "package.json",
              status: "M",
              additions: 3,
              deletions: 1,
            },
            {
              path: "src/App.tsx",
              status: "M",
              additions: 12,
              deletions: 4,
            },
            {
              path: "src/shared/ipc.ts",
              status: "M",
              additions: 6,
              deletions: 1,
            },
            {
              path: "src/reviewItinerary.ts",
              status: "A",
              additions: 40,
              deletions: 0,
            },
            {
              path: "electron/updater.js",
              status: "M",
              additions: 8,
              deletions: 2,
            },
            {
              path: "test/reviewItinerary.test.ts",
              status: "A",
              additions: 20,
              deletions: 0,
            },
            {
              path: "docs/ARCHITECTURE.md",
              status: "M",
              additions: 15,
              deletions: 0,
            },
          ],
          patch: [
            "diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml",
            "--- a/.github/workflows/ci.yml",
            "+++ b/.github/workflows/ci.yml",
            "@@ -1,1 +1,2 @@",
            " name: ci",
            "+  run: npm test",
            "diff --git a/src/reviewItinerary.ts b/src/reviewItinerary.ts",
            "--- /dev/null",
            "+++ b/src/reviewItinerary.ts",
            "@@ -0,0 +1,2 @@",
            "+export function formatUsd() {}",
            "+export function buildReviewItinerary() {}",
            "diff --git a/electron/updater.js b/electron/updater.js",
            "--- a/electron/updater.js",
            "+++ b/electron/updater.js",
            "@@ -1,1 +1,2 @@",
            " module.exports = {}",
            "+function extra() {}",
          ].join("\n"),
          truncated: false,
        }),
        onFetchReviewContext: async () => ({
          annotation: {
            version: 1,
            readOrder: ["ci-config", "critical", "tests", "impl"],
            chunks: [
              {
                area: "ci-config",
                rationale:
                  "Workflow files fail closed — a bad ci.yml ships to every run before anyone reads the rest.",
                risks: ["CI skip on forks"],
              },
              {
                area: "critical",
                rationale:
                  "App.tsx and ipc.ts are the contract; a miss here is a runtime miss on every thread.",
                risks: ["prop drift"],
              },
              {
                area: "tests",
                rationale:
                  "What this claims to prove about the commit box surviving a tall itinerary.",
                risks: ["fixture too short"],
              },
              {
                area: "impl",
                rationale:
                  "The itinerary builder plus updater path that does not match the issue title.",
                risks: ["hash drift"],
              },
            ],
            risks: [
              "tall itinerary eats the commit box",
              "nested scroller hides Generate/Commit",
            ],
          },
          symbols: [{ name: "formatUsd", path: "src/format.ts" }],
          acceptedHunks: [],
        }),
      }),
    );

    const panel = m.query('[aria-label="Git"]');
    assert.ok(panel, "Git pane must render");
    assert.ok(
      panel.querySelector("[data-review-hard-stop]"),
      "fixture must produce a hard-stop banner",
    );
    assert.ok(
      panel.querySelector("[data-review-annotation]"),
      "fixture must produce author notes",
    );
    assert.ok(
      panel.querySelectorAll("[data-review-step]").length >= 4,
      "fixture must produce at least four numbered steps",
    );

    const textarea = panel.querySelector('textarea[aria-label="Commit message"]');
    assert.ok(textarea, "commit message box must be in the DOM");
    const commitBtn = [...panel.querySelectorAll("button")].find((b) => {
      const text = (b.textContent || "").trim();
      return text === "Commit" || text === "Committing…";
    });
    assert.ok(commitBtn, "Commit button must be in the Changes panel");

    // The shared layout owns the scrolling columns. The commit box must
    // remain outside that layout in both side-by-side and stacked modes.
    // jsdom has no layout, so assert the actual component structure.
    const split = panel.querySelector("[data-file-diff-layout]");
    assert.ok(split, "shared file/diff layout must render");
    assert.ok(split.classList.contains(fileDiffStyles.root));
    assert.ok(
      !split.contains(textarea),
      "commit textarea must sit outside the shared layout's scrolling columns",
    );

    const commitBox = textarea.closest(`.${styles.commitBox}`);
    assert.ok(commitBox, "textarea must live in .commitBox");
    assert.equal(
      commitBox.parentElement,
      split.parentElement,
      ".commitBox must be a sibling of the shared layout so a tall itinerary cannot push it out of the pane",
    );
    assert.equal(
      split.nextElementSibling,
      commitBox,
      ".commitBox must follow the shared layout as the next sibling",
    );

    const filesCol = panel.querySelector(`.${styles.changesFiles}`);
    assert.ok(filesCol, "files column must render");
    assert.ok(filesCol.classList.contains(fileDiffStyles.files));
    assert.ok(
      split.contains(filesCol),
      "itinerary scroller must be in the shared layout",
    );
    assert.ok(
      filesCol.contains(panel.querySelector("[data-review-hard-stop]")!),
      "tall itinerary must live inside the scrolling files column",
    );

    // Any ancestor of the textarea that carries overflow-y: auto would
    // hide the box once the itinerary grew past the pane. Parse the
    // module CSS so a new scroller class still fails this test.
    const cssPath = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "../src/components/ThreadView.module.css",
    );
    const layoutCssPath = path.join(
      path.dirname(cssPath),
      "FileDiffLayout.module.css",
    );
    const css = [cssPath, layoutCssPath]
      .map((p) => fs.readFileSync(p, "utf8"))
      .join("\n")
      .replace(/\/\*[\s\S]*?\*\//g, "");
    const overflowClasses = new Set<string>();
    const ruleRe = /\.([A-Za-z][\w-]*)\s*\{([^}]*)\}/g;
    let match: RegExpExecArray | null;
    while ((match = ruleRe.exec(css))) {
      if (
        /overflow-y\s*:\s*auto/.test(match[2]) ||
        /overflow\s*:\s*auto/.test(match[2])
      ) {
        overflowClasses.add(match[1]);
      }
    }
    let node: Element | null = textarea.parentElement;
    while (node && node !== panel) {
      for (const cls of node.classList) {
        assert.ok(
          !overflowClasses.has(cls),
          `commit box must not sit inside .${cls} (overflow-y: auto)`,
        );
      }
      node = node.parentElement;
    }
    m.unmount();
  });

  it("pins the commit box in CSS so a tall itinerary cannot clip it", () => {
    const cssPath = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "../src/components/ThreadView.module.css",
    );
    const css = fs.readFileSync(cssPath, "utf8");
    const layoutCss = fs
      .readFileSync(
        path.join(path.dirname(cssPath), "FileDiffLayout.module.css"),
        "utf8",
      )
      .replace(/\/\*[\s\S]*?\*\//g, "");
    // Strip comments first so a commented-out rule cannot satisfy or
    // defeat an assertion. Slice each selector to its closing brace so
    // a match in some other rule does not count.
    const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const ruleBody = (className: string, source = clean): string => {
      const re = new RegExp(`\\.${className}(?![\\w-])\\s*\\{`);
      const match = re.exec(source);
      if (!match) return "";
      const brace = match.index + match[0].length - 1;
      const end = source.indexOf("}", brace);
      if (end < 0) return "";
      return source.slice(brace + 1, end);
    };

    const commitBox = ruleBody("commitBox");
    assert.ok(commitBox, ".commitBox rule must exist");
    assert.match(
      commitBox,
      /flex-shrink\s*:\s*0/,
      ".commitBox must not shrink below the file/diff split",
    );

    const changesHead = ruleBody("changesHead");
    assert.ok(changesHead, ".changesHead rule must exist");
    assert.match(
      changesHead,
      /flex-shrink\s*:\s*0/,
      ".changesHead must not shrink when the itinerary is tall",
    );

    const changesPane = ruleBody("changesPane");
    assert.ok(changesPane, ".changesPane rule must exist");
    assert.match(
      changesPane,
      /flex\s*:\s*1/,
      ".changesPane must fill the center column",
    );
    assert.match(
      changesPane,
      /min-height\s*:\s*0/,
      ".changesPane must be allowed to shrink inside the thread column",
    );

    for (const className of ["root", "grid"]) {
      const body = ruleBody(className, layoutCss);
      assert.ok(body, `shared layout .${className} rule must exist`);
      assert.match(
        body,
        /flex\s*:\s*1/,
        `shared layout .${className} must take leftover height above the commit box`,
      );
      assert.match(
        body,
        /min-height\s*:\s*0/,
        `shared layout .${className} must shrink inside the pane`,
      );
    }

    // Check the Changes columns too: their content must stay independently
    // scrollable inside the shared grid instead of growing the outer pane.
    const allBodies = (className: string): string[] => {
      const bodies: string[] = [];
      const re = new RegExp(`\\.${className}(?![\\w-])\\s*\\{`, "g");
      let match: RegExpExecArray | null;
      while ((match = re.exec(clean))) {
        const brace = match.index + match[0].length - 1;
        const end = clean.indexOf("}", brace);
        if (end < 0) break;
        bodies.push(clean.slice(brace + 1, end));
      }
      return bodies;
    };
    const has = (bodies: string[], re: RegExp) =>
      bodies.some((body) => re.test(body));

    const filesBodies = allBodies("changesFiles");
    assert.ok(filesBodies.length > 0, ".changesFiles rule must exist");
    assert.ok(
      has(filesBodies, /min-height\s*:\s*0/),
      ".changesFiles must shrink inside the split so a tall itinerary scrolls",
    );
    assert.ok(
      has(filesBodies, /overflow-y\s*:\s*auto/),
      ".changesFiles is the itinerary scroller",
    );

    const diffBodies = allBodies("changesDiff");
    assert.ok(diffBodies.length > 0, ".changesDiff rule must exist");
    assert.ok(
      has(diffBodies, /min-height\s*:\s*0/),
      ".changesDiff must shrink inside the split",
    );
    assert.ok(
      has(diffBodies, /overflow-y\s*:\s*auto/),
      ".changesDiff is the patch scroller",
    );

    assert.equal(
      ruleBody("changesScroll"),
      "",
      "dead .changesScroll wrapper must stay gone; the split columns scroll",
    );

    for (const [name, query] of [
      ["narrow window", /@media\s*\(\s*max-width\s*:\s*720px\s*\)/],
      [
        "narrow pane",
        /@container\s+file-diff\s*\(\s*max-width\s*:\s*560px\s*\)/,
      ],
    ] as const) {
      const start = layoutCss.search(query);
      assert.ok(start >= 0, `${name} stacked-layout query must exist`);
      const open = layoutCss.indexOf("{", start);
      let depth = 0;
      let end = open;
      for (let i = open; i < layoutCss.length; i++) {
        if (layoutCss[i] === "{") depth++;
        else if (layoutCss[i] === "}") {
          depth--;
          if (depth === 0) {
            end = i;
            break;
          }
        }
      }
      const responsive = layoutCss.slice(open, end + 1);
      assert.match(
        responsive,
        /grid-template-rows\s*:\s*minmax\(120px,\s*34%\)\s+minmax\(0,\s*1fr\)/,
        `${name} must bound the files row and let the diff shrink`,
      );
      assert.doesNotMatch(
        responsive,
        /commitBox/,
        `${name} must not move the commit box into the scrolling layout`,
      );
    }
    assert.match(
      layoutCss,
      /\.grid\[data-stacked\]\s*\{[^}]*grid-template-rows\s*:\s*minmax\(120px,\s*34%\)\s+minmax\(0,\s*1fr\)/,
      "measured stacked mode must keep the same bounded rows as the responsive CSS",
    );
  });
});

/**
 * React.memo(ChangesPanel) stores the inner function on `.type`, the same
 * probe sidebar.test.tsx uses for ThreadCard (#617).
 */
function countChangesPanelRenders(): {
  count: () => number;
  restore: () => void;
} {
  const memoized = ChangesPanel as unknown as {
    type: (props: unknown) => unknown;
  };
  const inner = memoized.type;
  let n = 0;
  memoized.type = ((props: unknown) => {
    n += 1;
    return inner(props);
  }) as typeof inner;
  return {
    count: () => n,
    restore: () => {
      memoized.type = inner;
    },
  };
}

describe("ChangesPanel does not re-render on every streamed token (#1787)", () => {
  it("stays memoized across detail updates that leave git state untouched", async () => {
    const probe = countChangesPanelRenders();
    try {
      const files = [
        { path: "src/App.tsx", status: "M", additions: 3, deletions: 1 },
      ];
      const patch = [
        "diff --git a/src/App.tsx b/src/App.tsx",
        "--- a/src/App.tsx",
        "+++ b/src/App.tsx",
        "@@ -1,1 +1,2 @@",
        " const x = 1",
        "+const y = 2",
      ].join("\n");
      // Hoisted once: a real caller's git callbacks are stable (useCallback),
      // and that stability is exactly what the memo depends on.
      const onFetchDiff = async () => ({ files, patch, truncated: false });
      const onFetchReviewContext = async () => ({
        annotation: null,
        symbols: [],
        acceptedHunks: [],
      });
      const buildDetail = (text: string) =>
        detail({
          thread: thread({ id: "t1", status: "working" }),
          messages: [msg({ id: "a1", role: "assistant", text, createdAt: 1 })],
        });

      const m = await mount(
        view({
          changesOpen: true,
          detail: buildDetail("Hello"),
          onFetchDiff,
          onFetchReviewContext,
        }),
      );
      await m.flush();
      assert.ok(m.query("[aria-label='Git']"), "Git pane must be open");
      const before = probe.count();
      assert.ok(before > 0, "panel must have rendered once opened");

      // Simulate several streamed tokens: only the assistant message text
      // grows, same thread id/branch/worktree, same diff.
      for (let i = 0; i < 5; i++) {
        await m.rerender(
          view({
            changesOpen: true,
            detail: buildDetail(`Hello${"!".repeat(i + 1)}`),
            onFetchDiff,
            onFetchReviewContext,
          }),
        );
      }
      await m.flush();

      assert.equal(
        probe.count(),
        before,
        "a streamed token that leaves git state untouched must not re-render ChangesPanel",
      );
      m.unmount();
    } finally {
      probe.restore();
    }
  });
});

const twoOpenOneDismissed: WorkSuggestion[] = [
  suggestion({ id: "s-open-1", title: "Fix flaky reconnect test" }),
  suggestion({ id: "s-open-2", title: "Tighten cookie flags" }),
  suggestion({
    id: "s-gone",
    title: "Already dismissed",
    status: "dismissed",
  }),
];

describe("ThreadView suggested-work chips (issue #550)", () => {
  it("renders only open suggestions under data-suggested-work", () => {
    const html = render({
      detail: detail({
        thread: thread({ suggestions: twoOpenOneDismissed }),
      }),
    });
    assert.ok(
      html.includes("data-suggested-work"),
      "open chips render the strip",
    );
    assert.ok(html.includes('data-suggestion-id="s-open-1"'));
    assert.ok(html.includes('data-suggestion-id="s-open-2"'));
    assert.ok(
      !html.includes('data-suggestion-id="s-gone"'),
      "dismissed chips stay hidden",
    );
    assert.equal(
      (html.match(/data-suggestion-id=/g) || []).length,
      2,
      "exactly two rows",
    );
    assert.ok(html.includes("Fix flaky reconnect test"));
    assert.ok(html.includes("Tighten cookie flags"));
    assert.ok(!html.includes("Already dismissed"));
    assertNoNestedInteractive(html);
  });

  it("still renders open chips when the transcript is empty", () => {
    const html = render({
      detail: detail({
        thread: thread({
          suggestions: [
            suggestion({ id: "s-empty", title: "Empty-transcript chip" }),
          ],
        }),
        messages: [],
        workLog: [],
      }),
    });
    assert.ok(
      html.includes("data-suggested-work"),
      "empty transcript still shows the strip (not a message-only branch)",
    );
    assert.ok(html.includes('data-suggestion-id="s-empty"'));
    assert.ok(html.includes("Empty-transcript chip"));
    assert.ok(
      html.includes("What should we build in") && html.includes("owner/repo"),
      "empty prompt stays visible next to the chips",
    );
  });

  it("renders nothing when there are no suggestions", () => {
    const html = render({ detail: detail({ thread: thread() }) });
    assert.ok(
      !html.includes("data-suggested-work"),
      "absent suggestions hide the strip",
    );
  });

  it("renders nothing when every suggestion is resolved", () => {
    const html = render({
      detail: detail({
        thread: thread({
          suggestions: [
            suggestion({
              id: "s-started",
              title: "Started",
              status: "started",
            }),
            suggestion({
              id: "s-filed",
              title: "Filed",
              status: "filed",
            }),
            suggestion({
              id: "s-dismissed",
              title: "Dismissed",
              status: "dismissed",
            }),
          ],
        }),
      }),
    });
    assert.ok(
      !html.includes("data-suggested-work"),
      "resolved chips hide the strip",
    );
  });
});

describe("ThreadView suggested-work chip actions (issue #550)", () => {
  const openChip = suggestion({
    id: "s-act",
    title: "Fix flaky reconnect test",
    prompt: "Pin the handshake before asserting ready.",
  });

  it("clicking each button fires the matching callback with that suggestion", async () => {
    const started: WorkSuggestion[] = [];
    const filed: WorkSuggestion[] = [];
    const dismissed: WorkSuggestion[] = [];
    const m = await mount(
      view({
        detail: detail({
          thread: thread({ suggestions: [openChip] }),
        }),
        onStartSuggestion: (s) => {
          started.push(s);
        },
        onFileSuggestion: (s) => {
          filed.push(s);
        },
        onDismissSuggestion: (s) => {
          dismissed.push(s);
        },
      }),
    );
    await m.click(m.query('[data-suggestion-action="start"]'));
    await m.click(m.query('[data-suggestion-action="file"]'));
    await m.click(m.query('[data-suggestion-action="dismiss"]'));
    assert.deepEqual(
      started.map((s) => s.id),
      ["s-act"],
    );
    assert.deepEqual(
      filed.map((s) => s.id),
      ["s-act"],
    );
    assert.deepEqual(
      dismissed.map((s) => s.id),
      ["s-act"],
    );
    assert.equal(started[0], openChip);
    assert.equal(filed[0], openChip);
    assert.equal(dismissed[0], openChip);
    m.unmount();
  });

  it("disables the row while its action promise is pending", async () => {
    let release: () => void = () => {};
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const other = suggestion({ id: "s-other", title: "Other open chip" });
    const m = await mount(
      view({
        detail: detail({
          thread: thread({ suggestions: [openChip, other] }),
        }),
        onStartSuggestion: () => pending,
      }),
    );
    const row = m.query('[data-suggestion-id="s-act"]') as HTMLElement;
    const otherRow = m.query('[data-suggestion-id="s-other"]') as HTMLElement;
    const start = row.querySelector(
      '[data-suggestion-action="start"]',
    ) as HTMLButtonElement;
    const file = row.querySelector(
      '[data-suggestion-action="file"]',
    ) as HTMLButtonElement;
    const dismiss = row.querySelector(
      '[data-suggestion-action="dismiss"]',
    ) as HTMLButtonElement;
    const otherStart = otherRow.querySelector(
      '[data-suggestion-action="start"]',
    ) as HTMLButtonElement;
    await m.click(start);
    assert.equal(start.disabled, true);
    assert.equal(file.disabled, true, "all buttons on the in-flight row");
    assert.equal(dismiss.disabled, true);
    assert.equal(otherStart.disabled, false, "sibling rows stay enabled");
    release();
    await m.flush();
    assert.equal(start.disabled, false);
    assert.equal(file.disabled, false);
    assert.equal(dismiss.disabled, false);
    m.unmount();
  });
});

/**
 * Issue #564: the renderer only mounts the tail of a long transcript.
 * Marker text is `#${i}#` so `#1#` cannot match `#10#`.
 */
function bulkMessages(n: number): ChatMessage[] {
  const rows: ChatMessage[] = [];
  for (let i = 0; i < n; i++) {
    rows.push(
      msg({
        id: `bulk-${i}`,
        role: "user",
        text: `#${i}#`,
        createdAt: i + 1,
      }),
    );
  }
  return rows;
}

/** Messages with a stable id (`m${i}`) over [start, end), for paging tests. */
function rangeMessages(start: number, end: number): ChatMessage[] {
  const rows: ChatMessage[] = [];
  for (let i = start; i < end; i++) {
    rows.push(
      msg({ id: `m${i}`, role: "user", text: `#${i}#`, createdAt: i + 1 }),
    );
  }
  return rows;
}

function renderedBulkIds(html: string, n: number): number[] {
  const ids: number[] = [];
  for (let i = 0; i < n; i++) {
    if (html.includes(`#${i}#`)) ids.push(i);
  }
  return ids;
}

describe("ThreadView transcript windowing (issue #564)", () => {
  it("renders only the tail window plus a Show earlier row on a 500-message thread", () => {
    const n = 500;
    const html = render({
      detail: detail({ messages: bulkMessages(n) }),
    });
    const ids = renderedBulkIds(html, n);
    assert.deepEqual(
      ids,
      [...Array(TRANSCRIPT_WINDOW).keys()].map((i) => n - TRANSCRIPT_WINDOW + i),
      "only the last 120 timeline entries mount",
    );
    assert.ok(
      html.includes("data-show-earlier"),
      "Show earlier control must render when entries sit above the window",
    );
    assert.ok(
      html.includes("Show 380 earlier messages"),
      `expected hidden-count copy, got near: ${html.slice(
        html.indexOf("Show earlier"),
        html.indexOf("Show earlier") + 80,
      )}`,
    );
    assert.ok(!html.includes("#0#"), "the oldest message stays unmounted");
  });

  it("renders a short transcript fully with no Show earlier row", () => {
    const n = 40;
    const html = render({
      detail: detail({ messages: bulkMessages(n) }),
    });
    const ids = renderedBulkIds(html, n);
    assert.equal(ids.length, n, "every message mounts when under the window");
    assert.ok(html.includes("#0#") && html.includes("#39#"));
    assert.ok(
      !html.includes("data-show-earlier"),
      "no Show earlier row when the whole transcript fits",
    );
  });

  it("grows the window by another chunk when Show earlier is clicked", async () => {
    const n = 500;
    const m = await mount(
      view({ detail: detail({ messages: bulkMessages(n) }) }),
    );
    const btn = m.query("[data-show-earlier]");
    assert.ok(btn, "Show earlier button");
    await m.click(btn);
    const ids = renderedBulkIds(m.html(), n);
    assert.equal(ids[0], n - TRANSCRIPT_WINDOW * 2);
    assert.equal(ids[ids.length - 1], n - 1);
    assert.equal(ids.length, TRANSCRIPT_WINDOW * 2);
    assert.ok(
      m.text().includes("Show 260 earlier messages"),
      "hidden count drops by one chunk",
    );
    assert.ok(!m.html().includes("#0#"), "the oldest message is still above the window");
    m.unmount();
  });

  /** Thread of `n` bulk messages plus a button that appends one streamed tail message. */
  function streamHarness(n: number) {
    const initial = bulkMessages(n);
    let appended = 0;
    return function StreamHarness() {
      const [messages, setMessages] = useState(initial);
      return (
        <div>
          <button
            type="button"
            data-append-stream=""
            onClick={() => {
              appended++;
              const k = appended;
              setMessages((prev) => [
                ...prev,
                msg({
                  id: `streamed-tail-${k}`,
                  role: "user",
                  text: `STREAMED_TAIL_${k}`,
                  createdAt: n + k,
                }),
              ]);
            }}
          >
            append
          </button>
          {view({ detail: detail({ messages }) })}
        </div>
      );
    };
  }

  it("advances the window start on appends while stuck to the bottom (#1475)", async () => {
    const n = 500;
    const Harness = streamHarness(n);
    const m = await mount(<Harness />);
    assert.ok(m.html().includes("#380#"), "pre-stream: head of the window mounted");
    await m.click(m.query("[data-append-stream]"));
    await m.click(m.query("[data-append-stream]"));
    assert.ok(m.text().includes("STREAMED_TAIL_2"), "the streamed message mounts at the tail");
    assert.ok(
      !m.html().includes("#380#") && !m.html().includes("#381#"),
      "a pinned append drops the oldest mounted entries",
    );
    assert.ok(
      m.text().includes("Show 382 earlier messages"),
      "the mounted tail stays at TRANSCRIPT_WINDOW entries",
    );
    m.unmount();
  });

  it("keeps the window start on appends after the user scrolled up (#1475)", async () => {
    const n = 500;
    const Harness = streamHarness(n);
    const m = await mount(<Harness />);
    const body = m.query(".body") as HTMLElement;
    fakeScrollMetrics(body, { clientHeight: 400, scrollHeight: 20_000, scrollTop: 100 });
    await inAct(async () => body.dispatchEvent(new Event("scroll")));
    await m.click(m.query("[data-append-stream]"));
    assert.ok(m.text().includes("STREAMED_TAIL_1"));
    assert.ok(
      m.html().includes("#380#"),
      "content above a reader who scrolled up must not be unmounted",
    );
    assert.ok(m.text().includes("Show 380 earlier messages"));
    m.unmount();
  });

  it("stays stuck when a trim's scrollTop clamp lands after the tail grew (#1475)", async () => {
    const n = 500;
    const Harness = streamHarness(n);
    const m = await mount(<Harness />);
    const body = m.query(".body") as HTMLElement;
    const layout = { clientHeight: 400, scrollHeight: 20_000, scrollTop: 19_600 };
    fakeScrollMetrics(body, layout);
    // Frames: rAF callbacks wait until the frame runs, as in a browser.
    const g = globalThis as { requestAnimationFrame: typeof requestAnimationFrame };
    const realRaf = g.requestAnimationFrame;
    let frame: FrameRequestCallback[] = [];
    g.requestAnimationFrame = (cb) => frame.push(cb);
    const runFrame = () => {
      const due = frame;
      frame = [];
      for (const cb of due) cb(0);
    };
    try {
      // The append trims the head. The next layout clamps scrollTop to the
      // shorter body and queues a scroll event for the frame after.
      await m.click(m.query("[data-append-stream]"));
      assert.ok(m.text().includes("Show 381 earlier messages"), "the append trimmed");
      runFrame();
      layout.scrollHeight = 19_000;
      layout.scrollTop = layout.scrollHeight - layout.clientHeight;
      // Another streamed push grows the tail before that event is dispatched.
      layout.scrollHeight += 200;
      body.dispatchEvent(new Event("scroll"));
      runFrame();
    } finally {
      g.requestAnimationFrame = realRaf;
    }
    await m.click(m.query("[data-append-stream]"));
    assert.ok(
      m.text().includes("Show 382 earlier messages"),
      "the clamp's scroll event must not unstick the view and stop the trim",
    );
    m.unmount();
  });

  it("Show earlier still pages older entries in after the head was trimmed (#1475)", async () => {
    const n = 500;
    const Harness = streamHarness(n);
    const m = await mount(<Harness />);
    await m.click(m.query("[data-append-stream]"));
    assert.ok(m.text().includes("Show 381 earlier messages"));
    await m.click(m.query("[data-show-earlier]"));
    assert.ok(m.text().includes("Show 261 earlier messages"));
    assert.ok(m.html().includes("#261#") && m.html().includes("#380#"));
    // Show earlier unsticks, so the next append must not trim it away again.
    await m.click(m.query("[data-append-stream]"));
    assert.ok(m.text().includes("STREAMED_TAIL_2"));
    assert.ok(
      m.text().includes("Show 261 earlier messages"),
      "paged-in entries survive an append",
    );
    m.unmount();
  });

  it("bounds the mounted tail by message text, not just entry count (#1475)", async () => {
    const answers = Array.from({ length: 6 }, (_, i) =>
      msg({
        id: `long-${i}`,
        role: "assistant",
        text: `LONG_ANSWER_${i} ${"word ".repeat(9_000)}`,
        createdAt: 10 + i,
      }),
    );
    const m = await mount(view({ detail: detail({ messages: answers }) }));
    const html = m.html();
    assert.ok(html.includes("LONG_ANSWER_5") && html.includes("LONG_ANSWER_4"));
    assert.ok(
      !html.includes("LONG_ANSWER_0"),
      "six 45 KB answers must not all mount",
    );
    assert.ok(html.includes("data-show-earlier"));
    m.unmount();
  });

  it("mounts a big thread's tail first, the rest after paint, still pinned (#1475)", async () => {
    const answers = Array.from({ length: 6 }, (_, i) =>
      msg({
        id: `big-${i}`,
        role: "assistant",
        text: `BIG_ANSWER_${i} ${"word ".repeat(1_800)}`,
        createdAt: 10 + i,
      }),
    );
    const big = detail({ thread: thread({ id: "t-big" }), messages: answers });
    const small = detail({
      thread: thread({ id: "t-small" }),
      messages: [msg({ id: "s1", role: "assistant", text: "SMALL", createdAt: 1 })],
    });
    function SwitchHarness() {
      const [open, setOpen] = useState(small);
      return (
        <div>
          <button type="button" data-open-big="" onClick={() => setOpen(big)}>
            big
          </button>
          {view({ detail: open })}
        </div>
      );
    }
    // The pane overflows, so the tail is not mounted all at once.
    const layout = { clientHeight: 400, scrollHeight: 5_000, scrollTop: 0 };
    const m = await mount(<SwitchHarness />);
    const proto = HTMLElement.prototype;
    const saved = ["clientHeight", "scrollHeight", "scrollTop"].map(
      (k) => [k, Object.getOwnPropertyDescriptor(proto, k)] as const,
    );
    fakeScrollMetrics(proto as HTMLElement, layout);
    try {
      await inAct(async () => {
        (m.query("[data-open-big]") as HTMLButtonElement).click();
      });
      assert.ok(m.html().includes("BIG_ANSWER_5"), "the on-screen tail paints first");
      assert.ok(!m.html().includes("BIG_ANSWER_4"), "answers above it wait");
      assert.equal(layout.scrollTop, 5_000, "pinned on the switch");

      layout.scrollHeight = 9_000;
      // Poll, not a fixed sleep: the idle chain parses five answers one slot
      // at a time, which outran 50 ms on a loaded CI runner.
      for (let i = 0; i < 100 && !m.html().includes("BIG_ANSWER_0"); i++) {
        await inAct(() => new Promise((r) => setTimeout(r, 50)));
      }
      assert.ok(m.html().includes("BIG_ANSWER_0"), "the full window mounts after paint");
      assert.equal(layout.scrollTop, 9_000, "and stays pinned to the bottom (#607)");
      m.unmount();
    } finally {
      for (const [k, d] of saved) {
        if (d) Object.defineProperty(proto, k, d);
        else delete (proto as unknown as Record<string, unknown>)[k];
      }
    }
  });

  it("tail-first survives streaming pushes: one layout read, one idle chain (#1475)", async () => {
    const answers = Array.from({ length: 6 }, (_, i) =>
      msg({
        id: `live-${i}`,
        role: "assistant",
        text: `LIVE_ANSWER_${i} ${"word ".repeat(1_800)}`,
        createdAt: 10 + i,
      }),
    );
    const working = (tail: string) =>
      detail({
        thread: thread({ id: "t-live", status: "working" }),
        messages: [
          ...answers,
          msg({ id: "live-tail", role: "assistant", text: `STREAM ${tail}`, createdAt: 99 }),
        ],
      });
    const small = detail({
      thread: thread({ id: "t-small" }),
      messages: [msg({ id: "s1", role: "assistant", text: "SMALL", createdAt: 1 })],
    });
    let push: (n: number) => void = () => {};
    function Harness() {
      const [open, setOpen] = useState(small);
      push = (n) => setOpen(working("x".repeat(n)));
      return view({ detail: open });
    }
    const layout = { clientHeight: 400, scrollHeight: 5_000, scrollTop: 0 };
    const m = await mount(<Harness />);
    const idleQueue: (() => void)[] = [];
    const win = window as unknown as { requestIdleCallback?: unknown };
    const prevIdle = win.requestIdleCallback;
    win.requestIdleCallback = (cb: () => void) => idleQueue.push(cb);
    const proto = HTMLElement.prototype;
    const saved = ["clientHeight", "scrollHeight", "scrollTop"].map(
      (k) => [k, Object.getOwnPropertyDescriptor(proto, k)] as const,
    );
    fakeScrollMetrics(proto as HTMLElement, layout);
    let reads = 0;
    Object.defineProperty(proto, "scrollHeight", {
      configurable: true,
      get: () => {
        reads++;
        return layout.scrollHeight;
      },
    });
    try {
      await inAct(async () => push(1));
      assert.ok(!m.html().includes("LIVE_ANSWER_0"), "tail only after the switch");
      assert.equal(idleQueue.length, 1, "one idle chain started");
      reads = 0;
      for (let n = 2; n <= 6; n++) await inAct(async () => push(n));
      assert.equal(reads, 0, "streaming pushes must not force a layout read");
      assert.equal(idleQueue.length, 1, "pushes must not restart the chain");
      while (idleQueue.length) await inAct(async () => idleQueue.shift()!());
      assert.ok(m.html().includes("LIVE_ANSWER_0"), "the full window still mounts");
      // Stream throttle; poll so a loaded runner cannot outrun a fixed sleep.
      for (let i = 0; i < 100 && !m.html().includes("STREAM xxxxxx"); i++) {
        await inAct(() => new Promise((r) => setTimeout(r, 50)));
      }
      assert.ok(m.html().includes("STREAM xxxxxx"), "with the latest push");
      m.unmount();
    } finally {
      for (const [k, d] of saved) {
        if (d) Object.defineProperty(proto, k, d);
        else delete (proto as unknown as Record<string, unknown>)[k];
      }
      win.requestIdleCallback = prevIdle;
      if (prevIdle === undefined) delete win.requestIdleCallback;
    }
  });

  it("extends the window to include a jump-to-anchor above it", async () => {
    const n = 500;
    const messages = bulkMessages(n);

    function JumpHarness() {
      const [reveal, setReveal] = useState<string | null>(null);
      return (
        <div>
          <button
            type="button"
            data-jump-early=""
            onClick={() => setReveal(messages[0]!.id)}
          >
            jump
          </button>
          {view({
            detail: detail({ messages }),
            revealMessageId: reveal,
          })}
        </div>
      );
    }

    const m = await mount(<JumpHarness />);
    assert.ok(!m.html().includes("#0#"), "anchor starts above the window");
    await m.click(m.query("[data-jump-early]"));
    assert.ok(
      m.html().includes("#0#"),
      "ensureVisible must raise the window to include the target",
    );
    assert.ok(
      m.html().includes("#499#"),
      "the tail stays mounted after expanding upward",
    );
    m.unmount();
  });

  it("resets the window when switching to another thread", async () => {
    const longThread = detail({
      thread: thread({ id: "t-long" }),
      messages: bulkMessages(500),
    });
    const shortThread = detail({
      thread: thread({ id: "t-short", title: "short" }),
      messages: bulkMessages(8),
    });

    function SwitchHarness() {
      const [open, setOpen] = useState(longThread);
      return (
        <div>
          <button
            type="button"
            data-open-short=""
            onClick={() => setOpen(shortThread)}
          >
            short
          </button>
          {view({ detail: open })}
        </div>
      );
    }

    const m = await mount(<SwitchHarness />);
    assert.ok(m.query("[data-show-earlier]"), "long thread is windowed");
    await m.click(m.query("[data-open-short]"));
    assert.ok(m.html().includes("#0#"), "short thread shows its first message");
    assert.equal(
      m.query("[data-show-earlier]"),
      null,
      "a short thread must not inherit the previous window start",
    );
    m.unmount();
  });
});

describe("ThreadView settled rows get content-visibility (issue #1785)", () => {
  it("marks every mounted message row settled when the thread is idle", () => {
    const html = render({
      detail: detail({ messages: bulkMessages(5) }),
    });
    const count = (html.match(new RegExp(styles.settledRow, "g")) ?? []).length;
    assert.equal(count, 5, "an idle thread has no live row to exclude");
  });

  it("excludes the live streaming message from settled, keeps earlier ones settled", () => {
    const messages = [
      ...bulkMessages(5),
      msg({ id: "live", role: "assistant", text: "writing now", createdAt: 100 }),
    ];
    const html = render({
      detail: detail({
        thread: thread({ status: "working" }),
        messages,
      }),
    });
    const liveRow = html.slice(
      html.indexOf('data-message-id="live"'),
      html.indexOf('data-message-id="live"') + 400,
    );
    assert.ok(
      !liveRow.includes(styles.settledRow),
      "the message the live turn is currently writing stays un-contained",
    );
    const earlierRow = html.slice(
      html.indexOf('data-message-id="bulk-0"'),
      html.indexOf('data-message-id="bulk-0"') + 400,
    );
    assert.ok(
      earlierRow.includes(styles.settledRow),
      "earlier, finished rows get content-visibility",
    );
  });

  it("excludes the running tool's group from settled, settles finished groups", () => {
    const messages = [
      msg({
        id: "done-1",
        role: "tool",
        text: "Read: a.ts",
        createdAt: 1,
        runId: "run-old",
        tool: { id: "tc1", name: "Read", input: "a.ts", output: "ok", done: true, isError: false },
      }),
      msg({
        id: "done-2",
        role: "tool",
        text: "Read: b.ts",
        createdAt: 2,
        runId: "run-old",
        tool: { id: "tc2", name: "Read", input: "b.ts", output: "ok", done: true, isError: false },
      }),
      msg({
        id: "running-1",
        role: "tool",
        text: "Read: c.ts",
        createdAt: 3,
        runId: "run-live",
        tool: { id: "tc3", name: "Read", input: "c.ts", output: "", done: false, isError: false },
      }),
    ];
    const html = render({
      detail: detail({
        thread: thread({ status: "working" }),
        messages,
        workLog: [
          { id: "wl-old", runId: "run-old", label: "Read 2 files", done: true, timestamp: 2 },
          { id: "wl-live", runId: "run-live", label: "Read c.ts", done: false, timestamp: 3 },
        ],
      }),
    });
    const groups = [
      ...html.matchAll(/<section class="([^"]*)" data-tool-group="([^"]*)"/g),
    ];
    assert.equal(groups.length, 2, "two separate run groups");
    assert.ok(
      groups[0]![1]!.split(" ").includes(styles.settledRow),
      "the finished run's group is settled",
    );
    assert.ok(
      !groups[1]![1]!.split(" ").includes(styles.settledRow),
      "the run still being worked stays un-contained",
    );
  });

  it("marks far-above rows settled once Show earlier mounts them", async () => {
    const n = 500;
    const m = await mount(
      view({ detail: detail({ messages: bulkMessages(n) }) }),
    );
    await m.click(m.query("[data-show-earlier]"));
    const settledRows = m.queryAll(`.${styles.settledRow}`);
    assert.ok(
      settledRows.length >= TRANSCRIPT_WINDOW * 2,
      "every row paged in by Show earlier is far from the viewport and settled",
    );
    m.unmount();
  });
});

describe("ThreadView server-paged messages (issue #1786)", () => {
  it("renders no load-older control when hasOlderMessages is unset or false", () => {
    const html = render({ detail: detail({ messages: bulkMessages(40) }) });
    assert.ok(!html.includes("data-load-older"));
  });

  it("offers Load older messages once the local tail window is exhausted", () => {
    const n = 40; // under TRANSCRIPT_WINDOW, so hiddenCount stays 0
    const html = render({
      detail: detail({
        messages: bulkMessages(n),
        hasOlderMessages: true,
        totalMessageCount: 500,
      }),
    });
    assert.ok(
      !html.includes("data-show-earlier"),
      "local window already shows everything loaded",
    );
    assert.ok(
      html.includes("data-load-older"),
      "server says there is more, so the fetch-more control must render",
    );
    assert.ok(html.includes("Load older messages"));
  });

  it("does not show Load older messages while Show earlier still has local entries to reveal", () => {
    const html = render({
      detail: detail({
        messages: bulkMessages(500),
        hasOlderMessages: true,
        totalMessageCount: 5000,
      }),
    });
    assert.ok(html.includes("data-show-earlier"));
    assert.ok(
      !html.includes("data-load-older"),
      "the local window still has hidden entries; fetch-more is not needed yet",
    );
  });

  it("clicking Load older messages calls onLoadOlderMessages with the thread id and prepends the result", async () => {
    const calls: string[] = [];
    const older = rangeMessages(0, 10); // the page "before" what's loaded
    const loaded = rangeMessages(10, 50);
    function Harness() {
      const [d, setD] = useState(
        detail({ messages: loaded, hasOlderMessages: true, totalMessageCount: 50 }),
      );
      return view({
        detail: d,
        onLoadOlderMessages: (threadId: string) => {
          calls.push(threadId);
          setD((prev) => ({
            ...prev,
            messages: [...older, ...prev.messages],
            hasOlderMessages: false,
            totalMessageCount: 50,
          }));
        },
      });
    }
    const m = await mount(<Harness />);
    const btn = m.query("[data-load-older]");
    assert.ok(btn, "Load older messages button");
    await m.click(btn);
    assert.deepEqual(calls, ["t1"]);
    assert.ok(m.html().includes("#0#"), "the fetched older page is now mounted");
    assert.equal(
      m.query("[data-load-older]"),
      null,
      "hasOlderMessages is now false, so the control is gone",
    );
    m.unmount();
  });

  it("fetches the whole transcript when a reveal target is not in the loaded page", async () => {
    const calls: string[] = [];
    const loaded = rangeMessages(100, 140);
    const m = await mount(
      view({
        detail: detail({
          thread: thread({ id: "t-reveal" }),
          messages: loaded,
          hasOlderMessages: true,
          totalMessageCount: 140,
        }),
        revealMessageId: "m5",
        onEnsureFullHistory: (threadId: string) => {
          calls.push(threadId);
        },
      }),
    );
    assert.deepEqual(calls, ["t-reveal"]);
    m.unmount();
  });

  it("does not call onEnsureFullHistory when the reveal target is already loaded", async () => {
    const calls: string[] = [];
    const loaded = rangeMessages(100, 140);
    const m = await mount(
      view({
        detail: detail({
          messages: loaded,
          hasOlderMessages: true,
          totalMessageCount: 140,
        }),
        revealMessageId: loaded[5]!.id,
        onEnsureFullHistory: (threadId: string) => {
          calls.push(threadId);
        },
      }),
    );
    assert.deepEqual(calls, []);
    m.unmount();
  });
});

describe("ThreadView stream-in animation", () => {
  it("marks nothing for stream-in on the initial render", () => {
    const html = render({ detail: detail({ messages: bulkMessages(40) }) });
    assert.ok(
      !html.includes("data-stream-in"),
      "initial mount must not animate existing messages",
    );
  });

  it("marks only the freshly appended tail message for stream-in", async () => {
    const n = 40;
    const initial = bulkMessages(n);

    function StreamHarness() {
      const [messages, setMessages] = useState(initial);
      return (
        <div>
          <button
            type="button"
            data-append-stream=""
            onClick={() =>
              setMessages((prev) => [
                ...prev,
                msg({
                  id: "streamed-tail",
                  role: "assistant",
                  text: "STREAMED_TAIL",
                  createdAt: n + 1,
                }),
              ])
            }
          >
            append
          </button>
          {view({ detail: detail({ messages }) })}
        </div>
      );
    }

    const m = await mount(<StreamHarness />);
    assert.ok(
      !m.html().includes("data-stream-in"),
      "nothing animates before the stream append",
    );
    await m.click(m.query("[data-append-stream]"));
    const marks = m.html().match(/data-stream-in/g) ?? [];
    assert.equal(
      marks.length,
      1,
      "only the new tail message carries the stream-in marker",
    );
    m.unmount();
  });

  it("does not mark entries revealed by Show earlier", async () => {
    const m = await mount(
      view({ detail: detail({ messages: bulkMessages(500) }) }),
    );
    await m.click(m.query("[data-show-earlier]"));
    assert.ok(
      !m.html().includes("data-stream-in"),
      "prepended history must render silently",
    );
    m.unmount();
  });

  it("shows the streaming caret on the growing assistant message while working", () => {
    const html = render({
      detail: detail({
        thread: thread({ status: "working" }),
        messages: [
          msg({ id: "u1", role: "user", text: "go", createdAt: 1 }),
          msg({ id: "a1", role: "assistant", text: "thinking…", createdAt: 2 }),
        ],
      }),
    });
    assert.ok(
      html.includes("data-streaming-caret"),
      "caret rides the assistant message being written",
    );
  });

  it("hides the caret while a tool call is running and once idle", () => {
    const withTool = render({
      detail: detail({
        thread: thread({ status: "working" }),
        messages: [
          msg({ id: "u1", role: "user", text: "go", createdAt: 1 }),
          msg({
            id: "t1",
            role: "tool",
            text: "Bash: npm test",
            createdAt: 2,
            tool: {
              id: "tc1",
              name: "Bash",
              input: "npm test",
              output: null,
              done: false,
              isError: false,
            },
          }),
        ],
      }),
    });
    assert.ok(
      !withTool.includes("data-streaming-caret"),
      "no caret while the tail is a running tool call",
    );

    const idle = render({
      detail: detail({
        messages: [
          msg({ id: "u1", role: "user", text: "go", createdAt: 1 }),
          msg({ id: "a1", role: "assistant", text: "done", createdAt: 2 }),
        ],
      }),
    });
    assert.ok(
      !idle.includes("data-streaming-caret"),
      "no caret once the run is idle",
    );
  });
});

describe("live turn activity (issue #751 / #752)", () => {
  it("renders live thinking as a group line, not a system event row", () => {
    const html = render({
      detail: detail({
        thread: thread({ status: "working", runStartedAt: 1 }),
        messages: [
          msg({ id: "u1", role: "user", text: "look around", createdAt: 10 }),
          msg({
            id: "th1",
            role: "event",
            thinking: true,
            text: "**Planning**\n\nI should read ThreadView first.",
            createdAt: 20,
            runId: "run-1",
          }),
        ],
        workLog: [
          work({
            id: "w1",
            runId: "run-1",
            label: "Agent working",
            timestamp: 20,
          }),
        ],
      }),
    });
    assert.ok(html.includes("data-thinking"), "thinking group landmark");
    assert.ok(html.includes("Thinking"), "thinking title");
    assert.ok(
      !html.includes("**Planning**"),
      "thinking body stays collapsed on the live line",
    );
    assert.ok(html.includes("data-tool-group"), "thinking-only live group");
    assert.ok(
      html.includes("I should read ThreadView first."),
      "status strip shows the latest thought line (#1531)",
    );
    assert.ok(!html.includes("Agent working…"));
  });

  it("puts the running tool summary on the status strip", () => {
    const html = render({
      detail: detail({
        thread: thread({ status: "working", runStartedAt: 1 }),
        messages: [
          msg({ id: "u1", role: "user", text: "go", createdAt: 10 }),
          msg({
            id: "t1",
            role: "tool",
            text: "Read: src/components/ThreadView.tsx",
            createdAt: 20,
            runId: "run-1",
            tool: {
              id: "tc1",
              name: "Read",
              input: '{"file_path":"src/components/ThreadView.tsx"}',
              output: null,
              done: false,
              isError: false,
            },
          }),
        ],
        workLog: [
          work({
            id: "w1",
            runId: "run-1",
            label: "Agent working",
            timestamp: 20,
          }),
        ],
      }),
    });
    assert.ok(html.includes("Read: src/components/ThreadView.tsx"));
    assert.ok(
      !html.includes("Agent working…"),
      "generic working copy must yield to the live tool",
    );
  });

  it("does not paint a live Work Log duration card", () => {
    const started = Date.now() - 125_000;
    const html = render({
      detail: detail({
        thread: thread({ status: "working", runStartedAt: started }),
        messages: [
          msg({ id: "u1", role: "user", text: "go", createdAt: started }),
        ],
        workLog: [
          work({
            id: "w1",
            runId: "run-1",
            label: "Starting agent",
            timestamp: started,
          }),
          work({
            id: "w2",
            runId: "run-1",
            label: "Agent working",
            timestamp: started,
          }),
        ],
      }),
    });
    assert.ok(!html.includes("Work Log"), "Work Log card is gone");
    assert.ok(
      !html.includes("Worked for 0s"),
      "deleted card must not leave a frozen 0s duration",
    );
    assert.ok(
      !html.includes("Worked for 2m"),
      "live duration lived on the Work Log card; completed runs keep it on the run header",
    );
  });
});

describe("ThreadView reply-as-context and wait-what (#381)", () => {
  it("offers Reply and Wait, what? on assistant messages", () => {
    const html = render({
      detail: detail({
        messages: [
          msg({ id: "u1", role: "user", text: "explain the stash", createdAt: 10 }),
          msg({
            id: "a1",
            role: "assistant",
            text: "Stash is a per-provider stack.",
            createdAt: 20,
          }),
        ],
      }),
    });
    assert.ok(html.includes("data-msg-reply"), "Reply on the assistant row");
    assert.ok(html.includes("data-msg-wait-what"), "wait-what on the assistant row");
    assert.ok(html.includes("Wait, what?"));
  });

  it("wait-what sends a re-explain prompt for that message", async () => {
    const sent: string[] = [];
    const m = await mount(
      view({
        onStartRun: (prompt) => {
          sent.push(prompt);
        },
        detail: detail({
          messages: [
            msg({
              id: "a1",
              role: "assistant",
              text: "Use forkWorkerThread with the pool alias.",
              createdAt: 20,
            }),
          ],
        }),
      }),
    );
    await m.click(m.query("[data-msg-wait-what]"));
    assert.equal(sent.length, 1);
    assert.match(sent[0], /plain English/);
    assert.match(sent[0], /forkWorkerThread/);
  });

  it("Reply quotes the message above the composer", async () => {
    const m = await mount(
      view({
        detail: detail({
          messages: [
            msg({
              id: "a1",
              role: "assistant",
              text: "Prompt stash is not a draft.",
              createdAt: 20,
            }),
          ],
        }),
      }),
    );
    await m.click(m.query("[data-msg-reply]"));
    const chip = m.query("[data-reply-chip]");
    assert.ok(chip, "reply chip appears");
    assert.match(chip.textContent ?? "", /Prompt stash is not a draft/);
  });
});

function textNodesOf(root: Node): Text[] {
  const out: Text[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) out.push(node as Text);
    for (const child of Array.from(node.childNodes)) walk(child);
  };
  walk(root);
  return out;
}

function selectNeedle(root: Element, needle: string): void {
  for (const node of textNodesOf(root)) {
    const idx = node.data.indexOf(needle);
    if (idx < 0) continue;
    const range = document.createRange();
    range.setStart(node, idx);
    range.setEnd(node, idx + needle.length);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    return;
  }
  throw new Error(`needle not in tree: ${needle}`);
}

function selectAcross(startEl: Element, endEl: Element): void {
  const startNodes = textNodesOf(startEl);
  const endNodes = textNodesOf(endEl);
  assert.ok(startNodes[0], "start card has text");
  assert.ok(endNodes[0], "end card has text");
  const range = document.createRange();
  range.setStart(startNodes[0], 0);
  const endText = endNodes[0];
  range.setEnd(endText, Math.min(4, endText.data.length));
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
}

describe("ThreadView cite selection (#1218)", () => {
  const longAnswer =
    "Keep this intro. Alpha needs a fix. Bravo is also wrong. Ignore the outro.";

  it("Cites only the selected sentences and leaves the draft unsent", async () => {
    const sent: string[] = [];
    const m = await mount(
      view({
        onStartRun: (prompt) => {
          sent.push(prompt);
        },
        detail: detail({
          messages: [
            msg({ id: "a1", role: "assistant", text: longAnswer, createdAt: 20 }),
          ],
        }),
      }),
    );
    const ta = m.container.querySelector("textarea");
    assert.ok(ta);
    await m.type(ta, "please correct those two");
    const body = m.query("[data-cite-body]");
    assert.ok(body, "assistant body is selectable");
    selectNeedle(body, "Alpha needs a fix. Bravo is also wrong.");
    await m.click(m.query("[data-msg-cite]"));
    const chip = m.query("[data-reply-chip]");
    assert.ok(chip, "cite chip appears");
    assert.match(chip.textContent ?? "", /Alpha needs a fix/);
    assert.match(chip.textContent ?? "", /Bravo is also wrong/);
    assert.ok(
      !chip.textContent?.includes("Keep this intro"),
      "intro stays out of the quote",
    );
    assert.ok(
      !chip.textContent?.includes("Ignore the outro"),
      "outro stays out of the quote",
    );
    assert.equal((ta as HTMLTextAreaElement).value, "please correct those two");
    assert.equal(sent.length, 0, "Cite must not send");
  });

  it("rejects an empty selection and a range that spans cards", async () => {
    const m = await mount(
      view({
        detail: detail({
          messages: [
            msg({
              id: "a1",
              role: "assistant",
              text: "First card sentence.",
              createdAt: 20,
            }),
            msg({
              id: "a2",
              role: "assistant",
              text: "Second card sentence.",
              createdAt: 21,
            }),
          ],
        }),
      }),
    );
    await m.click(m.query("[data-msg-cite]"));
    assert.equal(m.query("[data-reply-chip]"), null, "empty selection is rejected");

    const bodies = m.queryAll("[data-cite-body]");
    assert.equal(bodies.length, 2);
    selectAcross(bodies[0]!, bodies[1]!);
    await m.click(m.query("[data-msg-cite]"));
    assert.equal(
      m.query("[data-reply-chip]"),
      null,
      "spanning two cards cannot cite",
    );

    const replyBtn = m.query("[data-msg-reply]");
    assert.ok(replyBtn);
    const startNodes = textNodesOf(bodies[0]!);
    assert.ok(startNodes[0]);
    const range = document.createRange();
    range.setStart(startNodes[0], 0);
    range.setEnd(replyBtn, 0);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    await m.click(m.query("[data-msg-cite]"));
    assert.equal(
      m.query("[data-reply-chip]"),
      null,
      "a range that includes message chrome cannot cite",
    );
  });

  it("quotes visible markdown words, not a raw source slice", async () => {
    const m = await mount(
      view({
        detail: detail({
          messages: [
            msg({
              id: "a1",
              role: "assistant",
              text: "Intro. The **wrong** default is used. Outro.",
              createdAt: 20,
            }),
          ],
        }),
      }),
    );
    const body = m.query("[data-cite-body]");
    assert.ok(body);
    selectNeedle(body, "wrong");
    const after = Array.from(body.querySelectorAll("p, li, code, span"))
      .map((el) => el)
      .find((el) => (el.textContent ?? "").includes("default is used"));
    const wrong = body.querySelector("strong, b");
    if (wrong?.firstChild && after) {
      let startNode: Text | null = null;
      let endNode: Text | null = null;
      for (const node of textNodesOf(body)) {
        if (node.data.includes("wrong")) startNode = node;
        if (node.data.includes("default is used")) endNode = node;
      }
      if (startNode && endNode) {
        const range = document.createRange();
        range.setStart(startNode, startNode.data.indexOf("wrong"));
        const endIdx = endNode.data.indexOf("default is used") + "default is used".length;
        range.setEnd(endNode, endIdx);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      }
    }
    await m.click(m.query("[data-msg-cite]"));
    const chip = m.query("[data-reply-chip]");
    assert.ok(chip);
    assert.match(chip.textContent ?? "", /wrong/);
    assert.ok(
      !chip.textContent?.includes("**"),
      "visible selection must not become a raw markdown slice",
    );
  });

  it("keeps the quote on its source thread and does not apply a delayed cite to another", async () => {
    const longA = detail({
      thread: thread({ id: "t-a", title: "alpha" }),
      messages: [
        msg({ id: "a1", role: "assistant", text: longAnswer, createdAt: 20 }),
      ],
    });
    const otherB = detail({
      thread: thread({ id: "t-b", title: "beta" }),
      messages: [
        msg({
          id: "b1",
          role: "assistant",
          text: "Unrelated other thread answer.",
          createdAt: 20,
        }),
      ],
    });

    function SwitchHarness() {
      const [open, setOpen] = useState<"a" | "b">("a");
      return (
        <div>
          <button type="button" data-open-b="" onClick={() => setOpen("b")}>
            b
          </button>
          <button type="button" data-open-a="" onClick={() => setOpen("a")}>
            a
          </button>
          {view({ detail: open === "a" ? longA : otherB })}
        </div>
      );
    }

    const m = await mount(<SwitchHarness />);
    const body = m.query("[data-cite-body]");
    assert.ok(body);
    selectNeedle(body, "Alpha needs a fix. Bravo is also wrong.");
    await m.click(m.query("[data-msg-cite]"));
    assert.ok(m.query("[data-reply-chip]"));
    await m.click(m.query("[data-open-b]"));
    assert.equal(
      m.query("[data-reply-chip]"),
      null,
      "quote must not follow the user onto another thread",
    );
    const otherCite = m.query("[data-msg-cite]");
    assert.ok(otherCite);
    await m.click(otherCite);
    assert.equal(
      m.query("[data-reply-chip]"),
      null,
      "empty/stale selection cannot cite the new thread",
    );
    await m.click(m.query("[data-open-a]"));
    const chip = m.query("[data-reply-chip]");
    assert.ok(chip, "quote stays with the source thread draft");
    assert.match(chip.textContent ?? "", /Alpha needs a fix/);
  });

  it("jumps to an earlier source message and stays readable when it is gone", async () => {
    const early = msg({
      id: "early-a",
      role: "assistant",
      text: longAnswer,
      createdAt: 0,
    });
    const longDetail = detail({
      thread: thread({ id: "t-long" }),
      messages: [early, ...bulkMessages(500)],
    });
    const other = detail({
      thread: thread({ id: "t-other", title: "other" }),
      messages: [
        msg({ id: "z1", role: "assistant", text: "other", createdAt: 1 }),
      ],
    });
    const gone = detail({
      thread: thread({ id: "t-long" }),
      messages: bulkMessages(500),
    });

    function JumpHarness() {
      const [mode, setMode] = useState<"cite" | "other" | "back" | "gone">(
        "cite",
      );
      const open =
        mode === "other" ? other : mode === "gone" ? gone : longDetail;
      return (
        <div>
          <button type="button" data-go-other="" onClick={() => setMode("other")}>
            other
          </button>
          <button type="button" data-go-back="" onClick={() => setMode("back")}>
            back
          </button>
          <button type="button" data-go-gone="" onClick={() => setMode("gone")}>
            gone
          </button>
          {view({
            detail: open,
            revealMessageId: mode === "cite" ? "early-a" : null,
          })}
        </div>
      );
    }

    const m = await mount(<JumpHarness />);
    assert.ok(m.query('[data-msg="early-a"]'), "source starts visible");
    const body = m.query('[data-msg="early-a"] [data-cite-body]');
    assert.ok(body);
    selectNeedle(body, "Alpha needs a fix. Bravo is also wrong.");
    await m.click(m.query("[data-msg-cite]"));
    await m.click(m.query("[data-go-other]"));
    await m.click(m.query("[data-go-back]"));
    assert.equal(
      m.query('[data-msg="early-a"]'),
      null,
      "tail window hides the earlier source after a round-trip",
    );
    const sourceBtn = m.query("[data-reply-source]");
    assert.ok(sourceBtn);
    await m.click(sourceBtn);
    assert.ok(
      m.query('[data-msg="early-a"]'),
      "source control must open earlier history",
    );

    await m.click(m.query("[data-go-gone]"));
    const chip = m.query("[data-reply-chip]");
    assert.ok(chip);
    assert.match(chip.textContent ?? "", /Alpha needs a fix/);
    assert.equal(chip.getAttribute("data-reply-source"), "unavailable");
    await m.click(m.query("[data-reply-source]"));
    assert.equal(
      m.query('[data-msg="early-a"]'),
      null,
      "unavailable source does not jump",
    );
  });

  it("lets a keyboard user cite the current selection", async () => {
    const m = await mount(
      view({
        detail: detail({
          messages: [
            msg({ id: "a1", role: "assistant", text: longAnswer, createdAt: 20 }),
          ],
        }),
      }),
    );
    const body = m.query("[data-cite-body]");
    assert.ok(body);
    selectNeedle(body, "Alpha needs a fix. Bravo is also wrong.");
    await inAct(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "c",
          metaKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    const chip = m.query("[data-reply-chip]");
    assert.ok(chip, "Mod+Shift+C cites the selection");
    assert.match(chip.textContent ?? "", /Alpha needs a fix/);
  });
});

describe("ThreadView Focus / Summary mode (issue #461)", () => {
  const settledTools = () =>
    detail({
      messages: [
        msg({ id: "u1", role: "user", text: "fix the pane", createdAt: 1 }),
        msg({
          id: "t1",
          role: "tool",
          text: "Read: foo.ts",
          createdAt: 2,
          runId: "run-1",
          tool: {
            id: "tc1",
            name: "Read",
            input: "FOCUS_SECRET_READ",
            output: "export {}",
            done: true,
            isError: false,
          },
        }),
        msg({
          id: "t2",
          role: "tool",
          text: "Bash: npm test",
          createdAt: 3,
          runId: "run-1",
          tool: {
            id: "tc2",
            name: "Bash",
            input: "FOCUS_SECRET_BASH",
            output: "ok",
            done: true,
            isError: false,
          },
        }),
        msg({
          id: "a1",
          role: "assistant",
          text: "ASSISTANT_FINAL_REPLY",
          createdAt: 4,
          runId: "run-1",
        }),
      ],
      workLog: [
        work({
          id: "w1",
          runId: "run-1",
          label: "WORKLOG_SHOULD_HIDE",
          done: true,
          timestamp: 2,
        }),
      ],
      thread: thread({ status: "idle" }),
    });

  it("hides settled tool cards and the Work Log behind one per-turn summary", async () => {
    setTranscriptViewMode("summary");
    const m = await mount(view({ detail: settledTools() }));
    const row = m.query("[data-focus-turn='u1']");
    assert.ok(row, "one focus row for the turn");
    assert.match(row.textContent || "", /Read 1 file/);
    assert.match(row.textContent || "", /Ran 1 command/);
    assert.equal(row.getAttribute("aria-expanded"), "false");
    assert.ok(
      m.text().includes("ASSISTANT_FINAL_REPLY"),
      "assistant reply stays visible",
    );
    assert.ok(
      m.text().includes("fix the pane"),
      "user prompt stays visible",
    );
    assert.ok(
      !m.text().includes("FOCUS_SECRET_READ"),
      "tool input stays hidden",
    );
    assert.ok(
      m.queryAll("button.toolToggle").length === 0,
      "tool cards are not mounted",
    );
    assert.ok(
      !m.text().includes("WORKLOG_SHOULD_HIDE"),
      "Work Log is hidden with the tools",
    );
    m.unmount();
  });

  it("expands in place to restore today's tool cards", async () => {
    setTranscriptViewMode("summary");
    const m = await mount(view({ detail: settledTools() }));
    await m.click(m.query("[data-focus-turn='u1']"));
    const row = m.query("[data-focus-turn='u1']");
    assert.equal(row?.getAttribute("aria-expanded"), "true");
    assert.equal(m.queryAll("button.toolToggle").length, 2);
    assert.ok(m.text().includes("Read: foo.ts"));
    assert.ok(m.text().includes("Bash: npm test"));
    m.unmount();
  });

  it("gives a tool row a hover tooltip with its local time (#1767)", async () => {
    setTranscriptViewMode("summary");
    const m = await mount(view({ detail: settledTools() }));
    await m.click(m.query("[data-focus-turn='u1']"));
    const toggle = m.query("button.toolToggle");
    assert.ok(toggle, "tool card is open");
    const header = toggle!.closest(".toolHeader");
    assert.ok(header, "tool row has a header to hover");
    assert.match(
      header!.getAttribute("title") || "",
      /\d{1,2}:\d{2}:\d{2}/,
      "title carries a local clock time",
    );
    m.unmount();
  });

  it("gives the settled-turn fold a hover tooltip with its time span (#1767)", async () => {
    setTranscriptViewMode("summary");
    const m = await mount(view({ detail: settledTools() }));
    const row = m.query("[data-focus-turn='u1']");
    assert.ok(row, "one focus row for the turn");
    const title = row!.getAttribute("title") || "";
    assert.match(title, /^Show tool activity · /);
    assert.match(title, /\d{1,2}:\d{2}:\d{2}/);
    m.unmount();
  });

  it("leaves the live turn's tool cards open", async () => {
    setTranscriptViewMode("summary");
    const m = await mount(
      view({
        detail: detail({
          thread: thread({ status: "working", runStartedAt: 1 }),
          messages: [
            msg({ id: "u1", role: "user", text: "go", createdAt: 1 }),
            msg({
              id: "t1",
              role: "tool",
              text: "Bash: npm test",
              createdAt: 2,
              runId: "run-1",
              tool: {
                id: "tc1",
                name: "Bash",
                input: "LIVE_TOOL_INPUT",
                output: null,
                done: false,
                isError: false,
              },
            }),
          ],
          workLog: [work({ id: "w1", runId: "run-1", label: "Bash", done: false })],
        }),
      }),
    );
    assert.ok(
      m.query("button.toolToggle"),
      "live tool card stays mounted",
    );
    assert.ok(m.text().includes("LIVE_TOOL_INPUT"));
    assert.equal(
      m.query("[data-focus-turn]"),
      null,
      "live turn does not collapse behind a summary",
    );
    m.unmount();
  });

  it("names a settled thinking-only fold Thought for Ns", async () => {
    setTranscriptViewMode("summary");
    const m = await mount(
      view({
        detail: detail({
          thread: thread({ status: "idle" }),
          messages: [
            msg({ id: "u1", role: "user", text: "think", createdAt: 1_000 }),
            msg({
              id: "th1",
              role: "event",
              text: "THINKING_SECRET_BODY",
              thinking: true,
              createdAt: 2_000,
              runId: "run-1",
            }),
            msg({
              id: "th2",
              role: "event",
              text: "still going",
              thinking: true,
              createdAt: 6_000,
              runId: "run-1",
            }),
            msg({
              id: "a1",
              role: "assistant",
              text: "ok",
              createdAt: 7_000,
              runId: "run-1",
            }),
          ],
        }),
      }),
    );
    const row = m.query("[data-focus-turn='u1']");
    assert.ok(row, "thinking-only fold");
    assert.match(row.textContent || "", /Thought for 4s/);
    assert.ok(
      !m.text().includes("THINKING_SECRET_BODY"),
      "thinking body stays hidden",
    );
    m.unmount();
  });
});

describe("ThreadView Focus mode folds interim replies in a settled turn (#1796)", () => {
  const threeReplies = () =>
    detail({
      messages: [
        msg({ id: "u1", role: "user", text: "fix the pane", createdAt: 1 }),
        msg({
          id: "t1",
          role: "tool",
          text: "Read: foo.ts",
          createdAt: 2,
          runId: "run-1",
          tool: {
            id: "tc1",
            name: "Read",
            input: "x",
            output: "export {}",
            done: true,
            isError: false,
          },
        }),
        msg({
          id: "a1",
          role: "assistant",
          text: "REPLY_ONE_EARLY",
          createdAt: 3,
          runId: "run-1",
        }),
        msg({
          id: "a2",
          role: "assistant",
          text: "REPLY_TWO_MIDDLE",
          createdAt: 4,
          runId: "run-1",
        }),
        msg({
          id: "a3",
          role: "assistant",
          text: "REPLY_THREE_FINAL",
          createdAt: 5,
          runId: "run-1",
        }),
      ],
      thread: thread({ status: "idle" }),
    });

  it("shows only the last reply plus the fold; expanding reveals all in order", async () => {
    setTranscriptViewMode("summary");
    const m = await mount(view({ detail: threeReplies() }));
    const row = m.query("[data-focus-turn='u1']");
    assert.ok(row, "one focus row for the turn");
    assert.equal(row!.textContent, "Show 2 earlier replies and tool activity");
    assert.ok(
      !m.text().includes("REPLY_ONE_EARLY"),
      "first reply folded",
    );
    assert.ok(
      !m.text().includes("REPLY_TWO_MIDDLE"),
      "second reply folded",
    );
    assert.ok(
      m.text().includes("REPLY_THREE_FINAL"),
      "last reply stays visible",
    );

    await m.click(row!);
    assert.ok(m.text().includes("REPLY_ONE_EARLY"), "expand reveals the first reply");
    assert.ok(m.text().includes("REPLY_TWO_MIDDLE"), "expand reveals the second reply");
    assert.ok(m.text().includes("REPLY_THREE_FINAL"), "and the last reply still shows");
    const bodyText = m.text();
    assert.ok(
      bodyText.indexOf("REPLY_ONE_EARLY") < bodyText.indexOf("REPLY_TWO_MIDDLE") &&
        bodyText.indexOf("REPLY_TWO_MIDDLE") < bodyText.indexOf("REPLY_THREE_FINAL"),
      "expanded replies render in original order",
    );
    m.unmount();
  });

  it("never folds the live turn's replies", async () => {
    setTranscriptViewMode("summary");
    const live = threeReplies();
    live.thread = thread({ status: "working", runStartedAt: 1 });
    const m = await mount(view({ detail: live }));
    assert.equal(
      m.query("[data-focus-turn]"),
      null,
      "live turn does not collapse behind a fold",
    );
    assert.ok(m.text().includes("REPLY_ONE_EARLY"));
    assert.ok(m.text().includes("REPLY_TWO_MIDDLE"));
    assert.ok(m.text().includes("REPLY_THREE_FINAL"));
    m.unmount();
  });

  it("Full mode (Normal) never folds replies", async () => {
    setTranscriptViewMode("normal");
    const m = await mount(view({ detail: threeReplies() }));
    assert.equal(m.query("[data-focus-turn]"), null, "no fold row outside Summary");
    assert.ok(m.text().includes("REPLY_ONE_EARLY"));
    assert.ok(m.text().includes("REPLY_TWO_MIDDLE"));
    assert.ok(m.text().includes("REPLY_THREE_FINAL"));
    m.unmount();
  });
});

describe("ThreadView queued follow-up wrap (issue #903)", () => {
  const longQueued =
    "Look at https://github.com/currentbits/solenta/issues/896 after the overflow fix. The second sentence is here so a one-line ellipsis cannot hide that this thought is distinct from the next queued note.";

  function queuedCssRule(className: string): string {
    const cssPath = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "../src/components/ThreadView.module.css",
    );
    const clean = fs
      .readFileSync(cssPath, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "");
    const re = new RegExp(`\\.${className}(?![\\w-])\\s*\\{`);
    const match = re.exec(clean);
    if (!match) return "";
    const brace = match.index + match[0].length - 1;
    const end = clean.indexOf("}", brace);
    if (end < 0) return "";
    return clean.slice(brace + 1, end);
  }

  it("renders a long queued item's full text without ellipsis-only", async () => {
    const m = await mount(
      view({
        queuedPrompt: `${longQueued}\n\nshort second thought`,
        queuedItems: [longQueued, "short second thought"],
        onEditQueued: () => {},
        onCancelQueued: () => {},
      }),
    );

    const item = m.query('[data-queued-item="0"]');
    assert.ok(item, "the long follow-up must render as a queued card");
    const text = item.querySelector(`.${styles.queuedText}`);
    assert.ok(text, "queued text lives in .queuedText");
    assert.equal(
      text.textContent,
      longQueued,
      "the card must keep the whole thought, not an ellipsis-only clip",
    );
    assert.ok(
      item.querySelector("button[data-edit-queued]"),
      "Edit stays on the card",
    );
    assert.ok(
      item.querySelector("button[data-move-queued-down]"),
      "Down stays on the card",
    );
    assert.ok(
      item.querySelector("button[data-remove-queued]"),
      "Remove stays on the card",
    );
    assert.ok(
      item.querySelector(`.${styles.queuedActions}`),
      "Up/Down/Edit/Remove sit in .queuedActions, not shrinking with the text",
    );
    m.unmount();

    const queuedText = queuedCssRule("queuedText");
    assert.ok(queuedText, ".queuedText rule must exist");
    assert.doesNotMatch(
      queuedText,
      /text-overflow\s*:\s*ellipsis/,
      ".queuedText must not clip to an ellipsis",
    );
    assert.doesNotMatch(
      queuedText,
      /white-space\s*:\s*nowrap/,
      ".queuedText must wrap instead of forcing one line",
    );
    assert.match(
      queuedText,
      /overflow-wrap\s*:\s*anywhere/,
      ".queuedText must wrap long URLs and research notes",
    );
    assert.match(
      queuedText,
      /white-space\s*:\s*(normal|pre-wrap)/,
      ".queuedText must wrap at spaces or keep newlines",
    );

    const queuedItem = queuedCssRule("queuedItem");
    assert.ok(queuedItem, ".queuedItem rule must exist");
    assert.match(
      queuedItem,
      /align-items\s*:\s*flex-start/,
      "actions stay at the top of a wrapped card",
    );

    const queuedActions = queuedCssRule("queuedActions");
    assert.ok(queuedActions, ".queuedActions rule must exist");
    assert.match(
      queuedActions,
      /flex-shrink\s*:\s*0/,
      "the action cluster must not shrink when the thought wraps",
    );
  });
});

const NOTICE_FOOTER = "Continue orchestrating. thread_status only repeats the reply line above, so do not call it for a finished worker; review its branch with git (log/diff against your branch) before reporting.";

function landingSuffix(threadId: string, branch = "coder/feature"): string {
  return (
    ` Its work is still only on branch ${branch}:` +
    ` check it, then tell the user what it built and ask whether to merge` +
    ` it (thread_merge) or open a pull request (thread_pr) with` +
    ` workerThreadId ${threadId}. Do not land it before they answer \u2014` +
    ` not even onto your own branch. If other workers have finished too,` +
    ` ask about all of them in one question and name the order you would` +
    ` land them in.`
  );
}

function workerDoneLine(
  id: string,
  title: string,
  reply = "",
  opts: { landing?: boolean; branch?: string; status?: string } = {},
): string {
  const status = opts.status ?? "done";
  return (
    `Worker thread ${id} ("${title}") finished with status ${status}.` +
    (reply ? ` Last reply: ${reply}` : "") +
    (opts.landing ? landingSuffix(id, opts.branch) : "")
  );
}

function orchNotice(lines: string[]): string {
  const body = lines.join("\n");
  const headed = /^\s*\[/.test(body) ? body : `[orchestration] ${body}`;
  return `${headed}\n${NOTICE_FOOTER}`;
}

function activityDetails(root: { query: (sel: string) => Element | null }): HTMLDetailsElement {
  const el = root.query("[data-worker-activity]");
  assert.ok(el, "worker activity disclosure");
  assert.equal(el.tagName, "DETAILS");
  return el as HTMLDetailsElement;
}

describe("routine worker activity", () => {
  const routine = orchNotice([
    workerDoneLine("w-1", "backend", "API is in contract.md"),
  ]);

  it("summarizes a flagged routine notice and keeps the original text", () => {
    const summary = routineWorkerActivitySummary(
      msg({ id: "n1", role: "user", text: routine, fromNotice: true }),
    );
    assert.equal(summary, 'Worker "backend" finished. API is in contract.md');
    const html = render({
      detail: detail({
        messages: [
          msg({ id: "n1", role: "user", text: routine, createdAt: 1, fromNotice: true }),
        ],
      }),
    });
    assert.ok(html.includes("data-worker-activity"), "compact disclosure");
    assert.doesNotMatch(html, /<details[^>]*\sopen/, "starts collapsed");
    assert.match(
      html,
      /Worker (?:&quot;|")backend(?:&quot;|") finished\. API is in contract\.md/,
    );
    assert.ok(
      html.includes(NOTICE_FOOTER),
      "original footer stays in the document",
    );
    assert.ok(html.includes("Worker thread w-1"), "original worker line stays");
    assert.ok(!html.includes("userBubble"), "not a user bubble");
    assert.ok(!html.includes("\u2014"), "summary and chrome add no em dash");

    const crew = orchNotice([
      '[crew] finished t5 ("Names"): bounded titles. Unblocked: t6',
    ]);
    assert.equal(
      routineWorkerActivitySummary(
        msg({ id: "c", role: "user", text: crew, fromNotice: true }),
      ),
      'Crew task "Names" finished. bounded titles. Unblocked t6',
    );
    const batch = orchNotice([
      workerDoneLine("w-1", "backend", "one", { landing: true }),
      workerDoneLine("w-2", "frontend", "two"),
    ]);
    assert.equal(
      routineWorkerActivitySummary(
        msg({ id: "b", role: "user", text: batch, fromNotice: true }),
      ),
      'Workers "backend" and "frontend" finished. Merge or pull request decision waiting',
    );
  });

  it("folds with the footer the runner actually sends (#1436)", () => {
    const helpersSrc = fs.readFileSync(
      path.join(path.dirname(fileURLToPath(import.meta.url)), "../electron/runnerHelpers.js"),
      "utf8",
    );
    assert.ok(
      helpersSrc.includes(JSON.stringify("\n" + NOTICE_FOOTER)),
      "noticePrompt footer matches the fold matcher",
    );
    assert.doesNotMatch(NOTICE_FOOTER, /full details/);
  });

  it("still folds notices stored with the pre-#1436 footer", () => {
    const legacy = routine.replace(
      NOTICE_FOOTER,
      "Continue orchestrating; thread_status has full details.",
    );
    assert.equal(
      routineWorkerActivitySummary(
        msg({ id: "old", role: "user", text: legacy, fromNotice: true }),
      ),
      'Worker "backend" finished. API is in contract.md',
    );
  });

  it("opens and closes the original text from the summary", async () => {
    const m = await mount(
      view({
        detail: detail({
          messages: [
            msg({
              id: "n1",
              role: "user",
              text: routine,
              createdAt: 1,
              fromNotice: true,
            }),
          ],
        }),
      }),
    );
    const closed = activityDetails(m);
    assert.equal(closed.open, false);
    await m.click(closed.querySelector("summary"));
    assert.equal(activityDetails(m).open, true);
    assert.ok(
      activityDetails(m).querySelector("[data-worker-activity-body]")?.textContent?.includes(
        NOTICE_FOOTER,
      ),
    );
    await m.click(activityDetails(m).querySelector("summary"));
    assert.equal(activityDetails(m).open, false);
    m.unmount();
  });

  it("leaves an unflagged lookalike as a user message", () => {
    const summary = routineWorkerActivitySummary(
      msg({ id: "u1", role: "user", text: routine }),
    );
    assert.equal(summary, null);
    const html = render({
      detail: detail({
        messages: [msg({ id: "u1", role: "user", text: routine, createdAt: 1 })],
      }),
    });
    assert.ok(html.includes("userBubble"));
    assert.ok(!html.includes("data-worker-activity"));
    assert.ok(html.includes("[orchestration] Worker thread w-1"));
  });

  it("keeps failed, questioned, and undeliverable notices fully visible", () => {
    const failed = orchNotice([
      workerDoneLine("w-1", "backend", "tests crashed", { status: "failed" }),
    ]);
    const asked = orchNotice([
      workerDoneLine("w-1", "backend", "Need permission to deploy?"),
    ]);
    assert.equal(
      routineWorkerActivitySummary(
        msg({ id: "f", role: "user", text: failed, fromNotice: true }),
      ),
      null,
    );
    assert.equal(
      routineWorkerActivitySummary(
        msg({ id: "q", role: "user", text: asked, fromNotice: true }),
      ),
      null,
    );
    const html = render({
      detail: detail({
        thread: thread({ status: "failed" }),
        messages: [
          msg({ id: "f", role: "user", text: failed, createdAt: 1, fromNotice: true }),
          msg({ id: "q", role: "user", text: asked, createdAt: 2, fromNotice: true }),
        ],
      }),
    });
    assert.ok(!html.includes("data-worker-activity"));
    assert.ok(html.includes("userBubble"));
    assert.ok(html.includes("finished with status failed"));
    assert.ok(html.includes("Need permission to deploy?"));

    const undelivered =
      `${routine}\n\nNot delivered: Daily budget reached`;
    const blocked = render({
      detail: detail({
        thread: thread({ status: "failed" }),
        messages: [
          msg({
            id: "e-park",
            role: "event",
            text: undelivered,
            createdAt: 3,
            fromNotice: true,
          }),
        ],
      }),
    });
    assert.ok(blocked.includes("eventLine"));
    assert.ok(blocked.includes("Not delivered: Daily budget reached"));
    assert.ok(blocked.includes("Retry turn"));
    assert.ok(!blocked.includes("data-worker-activity"));
    assert.ok(!blocked.includes("userBubble"));
  });

  it("names a landing decision without hiding the canned instructions", () => {
    const text = orchNotice([
      workerDoneLine("w-1", "backend", "API is in contract.md", {
        landing: true,
        branch: "(its own)",
      }),
    ]);
    const summary = routineWorkerActivitySummary(
      msg({ id: "n1", role: "user", text, fromNotice: true }),
    );
    assert.equal(
      summary,
      'Worker "backend" finished. API is in contract.md. Merge or pull request decision waiting',
    );
    const html = render({
      detail: detail({
        messages: [
          msg({ id: "n1", role: "user", text, createdAt: 1, fromNotice: true }),
        ],
      }),
    });
    assert.ok(html.includes("Merge or pull request decision waiting"));
    assert.ok(html.includes("thread_merge"));
    assert.ok(html.includes("workerThreadId w-1"));
    const summaryHtml = html.slice(
      html.indexOf("<summary"),
      html.indexOf("</summary>"),
    );
    assert.ok(!summaryHtml.includes("\u2014"));
    assert.ok(summaryHtml.includes("thread_merge") === false);

    const withPeriod = orchNotice([
      workerDoneLine("w-1", "backend", "Folded the routine rows.", {
        landing: true,
      }),
    ]);
    assert.equal(
      routineWorkerActivitySummary(
        msg({ id: "period", role: "user", text: withPeriod, fromNotice: true }),
      ),
      'Worker "backend" finished. Folded the routine rows. Merge or pull request decision waiting',
    );

    const unknownTail = orchNotice([
      workerDoneLine("w-1", "backend", "API is in contract.md", {
        landing: true,
      }).replace(
        / Do not land it before they answer[\s\S]*$/,
        " Choose deployment target",
      ),
    ]);
    assert.equal(
      routineWorkerActivitySummary(
        msg({ id: "tail", role: "user", text: unknownTail, fromNotice: true }),
      ),
      null,
    );
    const tailHtml = render({
      detail: detail({
        messages: [
          msg({
            id: "tail",
            role: "user",
            text: unknownTail,
            createdAt: 2,
            fromNotice: true,
          }),
        ],
      }),
    });
    assert.ok(tailHtml.includes("userBubble"));
    assert.ok(tailHtml.includes("Choose deployment target"));
    assert.ok(!tailHtml.includes("data-worker-activity"));
    assert.equal(
      routineWorkerActivitySummary(
        msg({
          id: "split",
          role: "user",
          text: orchNotice([
            workerDoneLine("w-1", "backend", "API is in contract.md"),
            landingSuffix("w-1").trim(),
          ]),
          fromNotice: true,
        }),
      ),
      null,
    );
    assert.equal(
      routineWorkerActivitySummary(
        msg({
          id: "ask",
          role: "user",
          text: orchNotice([
            workerDoneLine("w-1", "backend", "Can I merge this?", { landing: true }),
          ]),
          fromNotice: true,
        }),
      ),
      null,
    );
    assert.equal(
      routineWorkerActivitySummary(
        msg({
          id: "direct",
          role: "user",
          text: orchNotice([
            workerDoneLine("w-1", "backend", "Please call thread_merge", {
              landing: true,
            }),
          ]),
          fromNotice: true,
        }),
      ),
      null,
    );
  });

  it("keeps clear requests and soft failures visible, including inside a batch", () => {
    const replies = [
      "Needs your input before continuing",
      "Please choose a branch to merge",
      "Waiting for your decision",
      "Unable to finish verification",
      "Tests errored",
    ];
    for (const reply of replies) {
      const text = orchNotice([
        workerDoneLine("w-1", "backend", reply, { landing: true }),
      ]);
      assert.equal(
        routineWorkerActivitySummary(
          msg({ id: "ask", role: "user", text, fromNotice: true }),
        ),
        null,
        reply,
      );
      const html = render({
        detail: detail({
          messages: [
            msg({
              id: "ask",
              role: "user",
              text,
              createdAt: 1,
              fromNotice: true,
            }),
          ],
        }),
      });
      assert.ok(html.includes("userBubble"), reply);
      assert.ok(html.includes(reply), reply);
      assert.ok(!html.includes("data-worker-activity"), reply);
    }

    const batched = orchNotice([
      workerDoneLine("w-1", "backend", "API is in contract.md", { landing: true }),
      workerDoneLine("w-2", "frontend", "Needs your input before continuing"),
    ]);
    assert.equal(
      routineWorkerActivitySummary(
        msg({ id: "batch", role: "user", text: batched, fromNotice: true }),
      ),
      null,
    );
    const batchHtml = render({
      detail: detail({
        messages: [
          msg({
            id: "batch",
            role: "user",
            text: batched,
            createdAt: 2,
            fromNotice: true,
          }),
        ],
      }),
    });
    assert.ok(batchHtml.includes("Needs your input before continuing"));
    assert.ok(batchHtml.includes("API is in contract.md"));
    assert.ok(!batchHtml.includes("data-worker-activity"));

    const crewAsk = orchNotice([
      '[crew] finished t5 ("Names"): Waiting for your decision',
    ]);
    assert.equal(
      routineWorkerActivitySummary(
        msg({ id: "crew-ask", role: "user", text: crewAsk, fromNotice: true }),
      ),
      null,
    );
  });

  it("keeps routine and actionable notices visible in Summary mode", async () => {
    setTranscriptViewMode("summary");
    const routine = orchNotice([
      workerDoneLine("w-1", "backend", "API is in contract.md", { landing: true }),
    ]);
    const asked = orchNotice([
      workerDoneLine("w-2", "frontend", "Needs your input before continuing"),
    ]);
    const m = await mount(
      view({
        detail: detail({
          messages: [
            msg({ id: "u1", role: "user", text: "do the work", createdAt: 1 }),
            msg({
              id: "t1",
              role: "tool",
              text: "Read: a.ts",
              createdAt: 2,
              runId: "run-1",
              tool: {
                id: "tc1",
                name: "Read",
                input: "SUMMARY_SECRET_TOOL",
                output: "ok",
                done: true,
                isError: false,
              },
            }),
            msg({
              id: "a1",
              role: "assistant",
              text: "ASSISTANT_FINAL_REPLY",
              createdAt: 3,
              runId: "run-1",
            }),
            msg({
              id: "n-routine",
              role: "user",
              text: routine,
              createdAt: 4,
              fromNotice: true,
            }),
            msg({
              id: "n-ask",
              role: "user",
              text: asked,
              createdAt: 5,
              fromNotice: true,
            }),
          ],
        }),
      }),
    );
    assert.ok(m.query("[data-focus-turn]"), "summary still folds tool activity");
    assert.ok(
      !m.text().includes("SUMMARY_SECRET_TOOL"),
      "tool input stays inside the summary fold",
    );
    assert.ok(m.text().includes("ASSISTANT_FINAL_REPLY"));
    const compact = activityDetails(m);
    assert.equal(compact.open, false);
    assert.match(
      compact.querySelector("summary")?.textContent || "",
      /Worker "backend" finished/,
    );
    assert.ok(m.text().includes("Needs your input before continuing"));
    assert.ok(
      !compact.textContent?.includes("Needs your input before continuing"),
      "the request is not tucked into the routine disclosure",
    );
    assert.ok(m.html().includes("userBubble"));
    m.unmount();
  });

  it("toggles when the summary receives the click a keyboard activation produces", async () => {
    const routine = orchNotice([
      workerDoneLine("w-1", "backend", "API is in contract.md"),
    ]);
    const m = await mount(
      view({
        detail: detail({
          messages: [
            msg({
              id: "n1",
              role: "user",
              text: routine,
              createdAt: 1,
              fromNotice: true,
            }),
          ],
        }),
      }),
    );
    const summary = activityDetails(m).querySelector("summary");
    assert.ok(summary);
    (summary as HTMLElement).focus();
    // Enter/Space on a summary synthesizes a click. jsdom does not, so the
    // test dispatches that click, then a following pointer click.
    await m.click(summary);
    assert.equal(activityDetails(m).open, true);
    await m.click(activityDetails(m).querySelector("summary"));
    assert.equal(activityDetails(m).open, false);
    m.unmount();
  });

  it("does not fold peer, stopped, blocked, attachment, or inbound notices", () => {
    const peer = orchNotice([
      '[peer from w-9 ("backend")] please review the contract',
    ]);
    const stopped = orchNotice([
      workerDoneLine("w-1", "backend", "", { status: "stopped" }),
    ]);
    const blocked = orchNotice([
      '[crew] finished t2 ("Names"): still blocked on t1',
    ]);
    for (const text of [peer, stopped, blocked]) {
      assert.equal(
        routineWorkerActivitySummary(
          msg({ id: "x", role: "user", text, fromNotice: true }),
        ),
        null,
        text.slice(0, 48),
      );
    }
    const html = render({
      onSelectThread: () => {},
      detail: detail({
        messages: [
          msg({
            id: "in",
            role: "user",
            text: routine,
            createdAt: 1,
            fromNotice: true,
            fromThread: { id: "lead-1", title: "Lead" },
          }),
          msg({
            id: "att",
            role: "user",
            text: routine,
            createdAt: 2,
            fromNotice: true,
            attachments: [{ kind: "file", path: "/tmp/a.txt", name: "a.txt" }],
          }),
        ],
      }),
    });
    assert.ok(html.includes("data-inbound-card"));
    assert.ok(html.includes("data-inbound-from=\"lead-1\""));
    assert.ok(html.includes("userBubble"));
    assert.ok(html.includes("a.txt"));
    assert.ok(!html.includes("data-worker-activity"));
  });

  it("keeps edit-and-resubmit on the original notice text", async () => {
    const m = await mount(
      view({
        onRewindAndResubmit: async () => {},
        detail: detail({
          messages: [
            msg({
              id: "n1",
              role: "user",
              text: routine,
              createdAt: 1,
              fromNotice: true,
            }),
          ],
        }),
      }),
    );
    await m.click(m.query("[data-edit-message='n1']"));
    const textarea = m.query("[data-edit-textarea='n1']");
    assert.ok(textarea instanceof HTMLTextAreaElement);
    assert.equal(textarea.value, routine);
    m.unmount();
  });

  it("opens the notice in verbose mode and when search reveals it", async () => {
    setTranscriptViewMode("verbose");
    const verbose = await mount(
      view({
        detail: detail({
          messages: [
            msg({
              id: "n1",
              role: "user",
              text: routine,
              createdAt: 1,
              fromNotice: true,
            }),
          ],
        }),
      }),
    );
    assert.equal(activityDetails(verbose).open, true);
    await verbose.click(activityDetails(verbose).querySelector("summary"));
    assert.equal(
      activityDetails(verbose).open,
      true,
      "verbose keeps the original text visible",
    );
    verbose.unmount();
    setTranscriptViewMode("normal");

    const hidden = orchNotice([
      workerDoneLine("w-early", "Review keyboard navigation", "SECRET_NOTICE_BODY"),
    ]);
    const messages = [
      msg({
        id: "notice-early",
        role: "user",
        text: hidden,
        createdAt: 1,
        fromNotice: true,
      }),
      ...Array.from({ length: TRANSCRIPT_WINDOW + 5 }, (_, i) =>
        msg({
          id: `pad-${i}`,
          role: "user",
          text: `pad ${i}`,
          createdAt: i + 2,
        }),
      ),
    ];

    function RevealHarness() {
      const [reveal, setReveal] = useState<string | null>(null);
      return (
        <div>
          <button
            type="button"
            data-reveal-notice=""
            onClick={() => setReveal("notice-early")}
          >
            reveal
          </button>
          {view({ detail: detail({ messages }), revealMessageId: reveal })}
        </div>
      );
    }

    const m = await mount(<RevealHarness />);
    assert.ok(!m.html().includes("SECRET_NOTICE_BODY"), "notice starts above the window");
    assert.ok(!m.html().includes("data-stream-in"));
    await m.click(m.query("[data-reveal-notice]"));
    assert.ok(m.html().includes("SECRET_NOTICE_BODY"), "reveal mounts the notice");
    assert.equal(activityDetails(m).open, true, "reveal expands the notice");
    assert.ok(m.query("[data-revealed-message]"));
    assert.ok(m.query('[data-msg="notice-early"]'));
    assert.ok(
      !m.html().includes("data-stream-in"),
      "revealed history must not replay the entrance",
    );
    m.unmount();
  });

  it("does not replay the entrance for a notice already in history", async () => {
    const text = orchNotice([
      workerDoneLine("w-hist", "sidebar", "HISTORICAL_NOTICE"),
    ]);
    const messages = Array.from({ length: TRANSCRIPT_WINDOW + 8 }, (_, i) => {
      if (i === 7) {
        return msg({
          id: "notice-hist",
          role: "user",
          text,
          createdAt: i + 1,
          fromNotice: true,
        });
      }
      return msg({
        id: `hist-${i}`,
        role: "user",
        text: `hist ${i}`,
        createdAt: i + 1,
      });
    });
    const m = await mount(view({ detail: detail({ messages }) }));
    assert.ok(!m.html().includes("HISTORICAL_NOTICE"), "notice starts above the window");
    assert.ok(!m.html().includes("data-stream-in"));
    await m.click(m.query("[data-show-earlier]"));
    assert.ok(m.html().includes("HISTORICAL_NOTICE"));
    assert.equal(activityDetails(m).open, false, "history stays collapsed");
    assert.ok(
      !m.html().includes("data-stream-in"),
      "Show earlier must not replay the entrance",
    );
    m.unmount();
  });

  it("renders a worker result as a card whose button integrates (#1427)", async () => {
    const text = orchNotice([
      workerDoneLine("w-9", "infra", "Swapped dist", { landing: true }) +
        "\n[worker result w-9]\nChanges since lead snapshot abc1234:\n create mode 120000 core/dist\nVerify: passed in 3s: npm test\n[/worker result]",
    ]);
    const calls: string[] = [];
    const m = await mount(
      view({
        detail: detail({
          messages: [msg({ id: "r1", role: "user", text, createdAt: 1, fromNotice: true })],
        }),
        onIntegrateWorker: async (id) => {
          calls.push(id);
        },
      }),
    );
    const card = m.query("[data-worker-result=\"w-9\"]");
    assert.ok(card, "card renders on arrival");
    assert.match(card.textContent ?? "", /create mode 120000 core\/dist/);
    assert.match(card.textContent ?? "", /Swapped dist/);
    assert.ok(!m.html().includes("userBubble"), "not a plain user bubble");
    await m.click(m.query("[data-worker-result-integrate=\"w-9\"]"));
    assert.deepEqual(calls, ["w-9"]);
    assert.match(card.textContent ?? "", /Integrated/);
    m.unmount();
  });

  it("parses the block the runner actually writes (#1427)", () => {
    const { workerResultBlock } = createRequire(import.meta.url)(
      "../electron/runner-orch-notices.js",
    );
    const block = workerResultBlock({
      id: "w-7",
      verifyCommand: "npm test",
      verify: { ok: true, durationMs: 2000, command: "npm test" },
    });
    const text = orchNotice([
      workerDoneLine("w-7", 'Fix "quotes"', "done", { landing: true }) + block,
      workerDoneLine("w-8", "plain", "no block"),
    ]);
    const parsed = workerResults({ role: "user", text, fromNotice: true });
    assert.deepEqual(parsed, [
      {
        workerId: "w-7",
        title: 'Fix "quotes"',
        status: "done",
        lastReply: "done",
        body: "Verify: passed in 2s: npm test",
      },
    ]);
    // Lines outside the fence (here a second worker) stay visible.
    assert.equal(noticeRest(text), workerDoneLine("w-8", "plain", "no block"));
  });
});

describe("ThreadView Claude compaction meter", () => {
  it("labels a reported compaction estimate separately from the model ceiling", async () => {
    const m = await mount(view({ detail: detail({ usage: {
      model: "claude-x", inputTokens: 10, outputTokens: 100, costUsd: 0, turns: 1,
      contextTokens: 100_000, contextWindow: 1_000_000,
      contextCompaction: { kind: "threshold", tokens: 117_000, source: "reported" },
    } }) }));
    const badge = m.query("[data-context-ring]");
    assert.ok(badge);
    assert.match(badge.getAttribute("aria-label") ?? "", /85% of 117k \(Auto-compact estimate\)/);
    await inAct(() => badge.focus());
    const popover = m.query("[data-context-popover]");
    assert.match(popover?.textContent ?? "", /Model context window: 1M/);
    assert.match(popover?.textContent ?? "", /percentage overrides may change the trigger/);
    m.unmount();
  });

  it("does not imply compaction is near when Claude disabled it", async () => {
    const m = await mount(view({ detail: detail({ usage: {
      model: "claude-x", inputTokens: 10, outputTokens: 100, costUsd: 0, turns: 1,
      contextTokens: 180_000, contextWindow: 200_000, contextCompaction: { kind: "disabled" },
    } }) }));
    const badge = m.query("[data-context-ring]");
    assert.ok(badge);
    await inAct(() => badge.focus());
    const popover = m.query("[data-context-popover]");
    assert.match(popover?.textContent ?? "", /Auto-compaction is off/);
    assert.match(popover?.textContent ?? "", /Context window is nearly full/);
    assert.doesNotMatch(popover?.textContent ?? "", /compaction is close/i);
    m.unmount();
  });
});

/** Issue #1755: opt-in 5h/weekly/context strip above the composer. */
describe("ThreadView usage limits strip (#1755)", () => {
  function sessionUsage(over: Partial<SessionUsage> = {}): SessionUsage {
    return {
      model: "claude-x",
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      turns: 1,
      ...over,
    };
  }

  function quota(over: Partial<ProviderUsage> = {}): ProviderUsage {
    return {
      provider: "claude",
      status: "ok",
      windows: [],
      fetchedAt: Date.now(),
      ...over,
    };
  }

  it("stays hidden when the setting is off, even with data available", async () => {
    setUsageLimitsStripEnabled(false);
    const m = await mount(
      view({
        detail: detail({
          usage: sessionUsage({ contextTokens: 50_000, contextWindow: 100_000 }),
        }),
        loadProviderLimits: async () => [
          quota({ windows: [{ label: "5 hours", usedPercent: 10, resetsAt: null, windowSeconds: null }] }),
        ],
      }),
    );
    await m.flush();
    assert.equal(m.query("[data-usage-limits-strip]"), null);
    m.unmount();
  });

  it("shows one row per window plus Context, each read as percent left", async () => {
    setUsageLimitsStripEnabled(true);
    const resetsAt = Date.now() + 3 * 60 * 60 * 1000;
    const m = await mount(
      view({
        detail: detail({
          usage: sessionUsage({ contextTokens: 80_000, contextWindow: 100_000 }),
        }),
        loadProviderLimits: async () => [
          quota({
            windows: [
              { label: "5 hours", usedPercent: 72, resetsAt, windowSeconds: null },
              { label: "Weekly", usedPercent: 95, resetsAt: null, windowSeconds: null },
            ],
          }),
        ],
      }),
    );
    await m.flush();
    const strip = m.query("[data-usage-limits-strip]");
    assert.ok(strip, "strip renders when the setting is on");
    const rows = m.queryAll("[data-usage-row]");
    assert.equal(rows.length, 3, "5 hours, Weekly and Context");

    const fiveHour = rows.find((r) => r.getAttribute("data-usage-row") === "5 hours")!;
    assert.match(fiveHour.textContent ?? "", /28% left/);
    assert.equal(fiveHour.getAttribute("data-usage-severity"), null, "72% used is not near empty");
    assert.match(fiveHour.getAttribute("title") ?? "", /resets in/);

    const weekly = rows.find((r) => r.getAttribute("data-usage-row") === "Weekly")!;
    assert.match(weekly.textContent ?? "", /5% left/);
    assert.equal(weekly.getAttribute("data-usage-severity"), "danger", "5% left is at or under 10%");

    const context = rows.find((r) => r.getAttribute("data-usage-row") === "Context")!;
    assert.match(context.textContent ?? "", /20% left/);
    assert.equal(context.getAttribute("data-usage-severity"), "warn", "20% left is at or under 20%");
    assert.match(context.getAttribute("title") ?? "", /80,000 \/ 100k tokens/);
    m.unmount();
  });

  it("draws a mirrored even-pace tick (#1764), and omits it when unknown", async () => {
    setUsageLimitsStripEnabled(true);
    const FIVE_HOURS = 5 * 60 * 60;
    // 1h into a 5h window (4h left to reset) -> pace is 20% used, 80% left.
    const resetsAt = Date.now() + 4 * 60 * 60 * 1000;
    const m = await mount(
      view({
        loadProviderLimits: async () => [
          quota({
            windows: [
              { label: "5 hours", usedPercent: 50, resetsAt, windowSeconds: FIVE_HOURS },
              { label: "Weekly", usedPercent: 50, resetsAt: null, windowSeconds: null },
            ],
          }),
        ],
      }),
    );
    await m.flush();
    const dated = m.query('[data-usage-row="5 hours"]');
    assert.ok(dated);
    const tick = dated.querySelector("[data-usage-pace]") as HTMLElement | null;
    assert.ok(tick, "pace tick renders when resetsAt/windowSeconds are known");
    const leftMatch = /left:\s*([\d.]+)%/.exec(tick.getAttribute("style") || "");
    assert.ok(leftMatch, "tick has a left offset");
    assert.ok(
      Math.abs(Number(leftMatch![1]) - 80) < 0.1,
      `expected ~80% left, got ${leftMatch![1]}%`,
    );
    assert.match(tick.getAttribute("title") || "", /Even pace: 80% left by now/);

    const undated = m.query('[data-usage-row="Weekly"]');
    assert.ok(undated);
    assert.equal(undated.querySelector("[data-usage-pace]"), null);
    m.unmount();
  });

  it("turns amber at exactly 20% left and red at exactly 10% left", async () => {
    setUsageLimitsStripEnabled(true);
    const m = await mount(
      view({
        loadProviderLimits: async () => [
          quota({
            windows: [
              { label: "Amber at 20", usedPercent: 80, resetsAt: null, windowSeconds: null },
              { label: "Red at 10", usedPercent: 90, resetsAt: null, windowSeconds: null },
              { label: "Still green at 21", usedPercent: 79, resetsAt: null, windowSeconds: null },
            ],
          }),
        ],
      }),
    );
    await m.flush();
    const rows = m.queryAll("[data-usage-row]");
    const byLabel = (label: string) =>
      rows.find((r) => r.getAttribute("data-usage-row") === label)!;
    assert.equal(byLabel("Amber at 20").getAttribute("data-usage-severity"), "warn");
    assert.equal(byLabel("Red at 10").getAttribute("data-usage-severity"), "danger");
    assert.equal(byLabel("Still green at 21").getAttribute("data-usage-severity"), null);
    m.unmount();
  });

  it("shows a single Limits · Unavailable row with the provider's message as the tooltip", async () => {
    setUsageLimitsStripEnabled(true);
    const m = await mount(
      view({
        loadProviderLimits: async () => [
          quota({ status: "unavailable", windows: [], message: "Not supported on this plan." }),
        ],
      }),
    );
    await m.flush();
    const strip = m.query("[data-usage-limits-strip]");
    assert.ok(strip, "strip still renders for the unavailable row");
    const rows = m.queryAll("[data-usage-row]");
    assert.equal(rows.length, 1, "one collapsed row, no Context (no usage data)");
    assert.match(rows[0]?.textContent ?? "", /Limits · Unavailable/);
    assert.equal(rows[0]?.getAttribute("title"), "Not supported on this plan.");
    m.unmount();
  });

  it("stays hidden entirely with the setting on but no data yet", async () => {
    setUsageLimitsStripEnabled(true);
    const m = await mount(view({ detail: detail() }));
    await m.flush();
    assert.equal(m.query("[data-usage-limits-strip]"), null);
    m.unmount();
  });

  it("drops a window without a reading instead of showing 0% left", async () => {
    setUsageLimitsStripEnabled(true);
    const m = await mount(
      view({
        loadProviderLimits: async () => [
          quota({
            windows: [
              { label: "5 hours", usedPercent: Number.NaN, resetsAt: null, windowSeconds: null },
              { label: "Weekly", usedPercent: 40, resetsAt: null, windowSeconds: null },
            ],
          }),
        ],
      }),
    );
    await m.flush();
    const rows = m.queryAll("[data-usage-row]");
    assert.deepEqual(
      rows.map((r) => r.getAttribute("data-usage-row")),
      ["Weekly"],
    );
    m.unmount();
  });

  afterEach(() => setUsageLimitsStripEnabled(false));
});
