/**
 * ThreadView header additions: "Worked for" run headers, sync pill,
 * and Copy thread ID in the overflow menu.
 *
 * Run: npm run test:renderer
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { describe, it, afterEach } from "node:test";
import { useState } from "react";
import { inAct, mount, unmountAll } from "./support/dom.ts";
import { ThreadView } from "../src/components/ThreadView";
import {
  defaultPaneLayout,
  openPane,
  savePaneLayout,
} from "../src/paneLayout";
import type {
  ChatMessage,
  GitSyncInfo,
  ProjectInfo,
  ProviderInfo,
  ThreadDetail,
  ThreadInfo,
  TerminalState,
  WorkflowTemplateInfo,
} from "../src/shared/ipc";
import { setRunDurationEnabled } from "../src/uiPrefs";
import {
  getContextChips,
  keptDrafts,
  resetComposerSession,
} from "../src/composerSession";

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

function thread(over: Partial<ThreadInfo> = {}): ThreadInfo {
  return {
    id: "t1",
    projectId: "p1",
    title: "header features",
    branch: "coder/header-features-abc123",
    prNumber: null,
    prUrl: null,
    status: "idle",
    createdAt: 1,
    updatedAt: 1,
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

function msg(
  over: Partial<ChatMessage> & Pick<ChatMessage, "role" | "text">,
): ChatMessage {
  return {
    id: over.id ?? `m-${over.role}-${over.createdAt ?? 1}`,
    role: over.role,
    text: over.text,
    createdAt: over.createdAt ?? 1,
    runId: over.runId ?? null,
    runConfiguration: over.runConfiguration,
    tool: over.tool,
  };
}

// A started thread by default: a message-less detail is a draft, whose
// header has no git step or details card (#1411). Draft tests pass [].
function detail(over: Partial<ThreadDetail> = {}): ThreadDetail {
  return {
    thread: over.thread ?? thread(),
    messages: over.messages ?? [
      {
        id: "u-start",
        role: "user",
        text: "start",
        createdAt: 1,
      } as ThreadDetail["messages"][number],
    ],
    workLog: over.workLog ?? [],
    workflow: over.workflow ?? null,
    usage: over.usage ?? null,
  };
}

const noopSave = async () =>
  ({ id: "wf", name: "standard", phases: [] }) as WorkflowTemplateInfo;

/** No shell under jsdom; the pane only needs the four calls to resolve. */
const fakeTerminalApi = {
  open: async () => idleTerminal(),
  write: async () => ({ ok: true }),
  resize: async () => ({ ok: true }),
  read: async () => idleTerminal(),
  // Never settles: these tests only toggle the pane, and a mounted view
  // would load the real xterm, which jsdom cannot lay out.
  list: () => new Promise<string[]>(() => {}),
  close: async () => idleTerminal(),
  onData: () => () => {},
};

/** One-file checkout for the Files pane seam test (#1506). */
const fakeFilesApi = {
  tree: async (input: { dir?: string; all?: boolean }) => ({
    entries: input.dir || input.all
      ? []
      : [{ name: "a.ts", path: "a.ts", dir: false }],
    truncated: false,
  }),
  read: async () => ({ kind: "text" as const, size: 8, text: "one\ntwo\n" }),
  editors: async () => [],
  openIn: async () => {},
};

function idleTerminal(): TerminalState {
  return {
    termId: "1",
    running: false,
    pty: true,
    cwd: "/tmp/repo",
    shell: "/bin/zsh",
    cursor: 0,
    text: "",
    reset: true,
    startedAt: 0,
    staleRoot: false,
  };
}

function view(props: {
  detail?: ThreadDetail | null;
  project?: ProjectInfo;
  gitSyncInfo?: (threadId: string) => Promise<GitSyncInfo>;
  gitFetch?: (threadId: string) => Promise<void>;
  onPush?: () => Promise<{ remote: string; branch: string }>;
  onStartRun?: (prompt: string, threadId?: string) => void | Promise<void>;
  onRepeatSchedule?: () => void;
  onDistillWorkflow?: () => void;
  onCreateThread?: (
    projectId?: string,
    opts?: { worktree?: boolean; orchestrate?: boolean },
  ) => void;
  onRenameThread?: (title: string) => void | Promise<void>;
  onEnsureFullHistory?: (threadId: string) => void;
  onExportReport?: (input: { threadId: string }) => Promise<string | null>;
  onExportReportMarkdown?: (input: { threadId: string }) => Promise<string | null>;
  onSetCrossThreadInbound?: (
    policy: "accept" | "queue-only" | "refuse",
  ) => void | Promise<void>;
  changesOpen?: boolean;
  onViewChanges?: () => void;
  onCloseChanges?: () => void;
  onPanesNeedRoom?: () => void;
  onRunCommand?: (
    threadId: string,
    actionId?: string,
  ) => Promise<unknown>;
  onSetupWorktree?: () => Promise<unknown>;
  onMergeWorktree?: () => Promise<unknown>;
  onOpenCrewLead?: (leadId: string) => void;
  onRemoveWorktree?: (force?: boolean) => Promise<unknown>;
  workerCount?: number;
  onOpenWorkers?: () => void;
  handoffSource?: ThreadInfo | null;
  onSelectThread?: (id: string) => void;
  onSetPendingWorktree?: (
    threadId: string,
    worktree: boolean,
    fromOrigin?: boolean,
  ) => Promise<void>;
  listBaseBranches?: (
    projectId: string,
  ) => Promise<{ defaultBranch: string; branches: string[] }>;
  onSetBaseBranch?: (threadId: string, baseBranch: string | null) => Promise<void>;
  previousWorktree?: { branch: string; title: string } | null;
  heroProjects?: ProjectInfo[];
  onMoveDraftToProject?: (threadId: string, projectId: string) => void;
  onStartWithoutProject?: (threadId: string) => void;
  listEditors?: () => Promise<{ id: "cursor" | "vscode" | "zed" | "terminal" | "finder"; name: string }[]>;
  onOpenWorktreeIn?: (editor: "cursor" | "vscode" | "zed" | "terminal" | "finder") => void;
  providers?: ProviderInfo[];
  onFork?: (opts?: {
    provider?: string;
    model?: string | null;
  }) => void | Promise<void | ThreadInfo | null>;
}) {
  return (
    <ThreadView
      detail={props.detail === undefined ? detail() : props.detail}
      project={props.project ?? project}
      onRunCommand={props.onRunCommand}
      providers={props.providers ?? providers}
      workflows={[]}
      hasProjects={true}
      onAddProject={() => {}}
      onCreateThread={props.onCreateThread}
      onRenameThread={props.onRenameThread}
      onEnsureFullHistory={props.onEnsureFullHistory}
      onExportReport={props.onExportReport}
      onExportReportMarkdown={props.onExportReportMarkdown}
      onStartRun={props.onStartRun ?? (() => {})}
      onStartWorkflow={() => {}}
      onSaveWorkflow={noopSave}
      onRemoveWorkflow={async () => {}}
      onStopRun={() => {}}
      onSetPermissionMode={() => {}}
      onSetProvider={() => {}}
      onSetReasoningEffort={() => {}}
      onSetArchived={() => {}}
      onSetCrossThreadInbound={props.onSetCrossThreadInbound}
      onRepeatSchedule={props.onRepeatSchedule}
      onDistillWorkflow={props.onDistillWorkflow}
      onDeleteThread={() => {}}
      changesOpen={props.changesOpen ?? false}
      changesNonce={0}
      onCloseChanges={props.onCloseChanges ?? (() => {})}
      onViewChanges={props.onViewChanges}
      terminalApi={fakeTerminalApi}
      filesApi={fakeFilesApi}
      onPanesNeedRoom={props.onPanesNeedRoom}
      onFetchDiff={async () => ({ files: [], patch: "", truncated: false })}
      onCommitChanges={async () => ({ subject: "x" })}
      onRevertFile={async (path) => ({ path })}
      onSuggestCommitMessage={async () => ({ message: "feat: x" })}
      onPush={props.onPush ?? (async () => ({ remote: "origin", branch: "main" }))}
      gitSyncInfo={props.gitSyncInfo}
      gitFetch={props.gitFetch}
      onSetupWorktree={props.onSetupWorktree}
      onMergeWorktree={props.onMergeWorktree}
      onOpenCrewLead={props.onOpenCrewLead}
      onRemoveWorktree={props.onRemoveWorktree}
      workerCount={props.workerCount}
      onOpenWorkers={props.onOpenWorkers}
      handoffSource={props.handoffSource}
      onSelectThread={props.onSelectThread}
      onSetPendingWorktree={props.onSetPendingWorktree}
      listBaseBranches={props.listBaseBranches}
      onSetBaseBranch={props.onSetBaseBranch}
      previousWorktree={props.previousWorktree}
      heroProjects={props.heroProjects}
      onMoveDraftToProject={props.onMoveDraftToProject}
      onStartWithoutProject={props.onStartWithoutProject}
      listEditors={props.listEditors}
      onOpenWorktreeIn={props.onOpenWorktreeIn}
      onFork={props.onFork}
    />
  );
}

afterEach(unmountAll);

const twoRuns = detail({
  messages: [
    msg({ id: "u1", role: "user", text: "first prompt", runId: "r1", createdAt: 1_000 }),
    msg({ id: "a1", role: "assistant", text: "FIRST_RUN_REPLY", runId: "r1", createdAt: 126_000 }),
    msg({ id: "u2", role: "user", text: "second prompt", runId: "r2", createdAt: 200_000 }),
    msg({ id: "a2", role: "assistant", text: "SECOND_RUN_REPLY", runId: "r2", createdAt: 210_000 }),
  ],
});

describe("time spent in the message footer", () => {
  const withWorkLog = detail({
    messages: twoRuns.messages,
    workLog: [
      { id: "w1", runId: "r1", label: "step", done: true, timestamp: 1_000 },
      { id: "w2", runId: "r1", label: "step", done: true, timestamp: 126_000 },
    ],
  });

  it("is off by default and appears once the pref is on", async () => {
    const off = await mount(view({ detail: withWorkLog }));
    await off.flush();
    assert.ok(
      !off.text().includes("2m 5s ·"),
      "no duration segment in the footer by default",
    );
    off.unmount();

    setRunDurationEnabled(true);
    try {
      const on = await mount(view({ detail: withWorkLog }));
      await on.flush();
      assert.ok(on.text().includes("2m 5s ·"), "duration segment once enabled");
      on.unmount();
    } finally {
      setRunDurationEnabled(false);
    }
  });
});

describe("run headers", () => {
  const configuration = {
    provider: "codex",
    model: "gpt-6.1-sol",
    reasoningEffort: "high",
  };
  const snapshot = (id: string, runId: string, createdAt: number) => msg({
    id, runId, createdAt, role: "event", text: "Model and effort",
    runConfiguration: configuration,
  });

  it("keeps configuration-anchored run headers when adjacent snapshots deduplicate", async () => {
    const m = await mount(view({ detail: detail({ messages: [
      snapshot("config1", "r1", 1_000),
      msg({ id: "a1", role: "assistant", text: "FIRST_REPLY", runId: "r1", createdAt: 2_000 }),
      snapshot("config2", "r2", 3_000),
      snapshot("config2-repeat", "r2", 3_001),
      msg({ id: "a2", role: "assistant", text: "SECOND_REPLY", runId: "r2", createdAt: 4_000 }),
    ] }) }));
    await m.flush();
    assert.equal(m.queryAll('[aria-label="Model and effort"]').length, 1);
    assert.equal(m.queryAll("[data-run-header]").length, 2);
    assert.equal(m.queryAll("[data-run-header='r2']").length, 1);
    assert.ok(m.html().indexOf('data-run-header="r1"') < m.html().indexOf("FIRST_REPLY"));
    await m.click(m.query("[data-run-header='r2']"));
    assert.ok(!m.text().includes("SECOND_REPLY"));
    assert.ok(m.text().includes("FIRST_REPLY"));
    assert.equal(m.queryAll("[data-run-header='r2']").length, 1);
    await m.click(m.query("[data-run-header='r2']"));
    assert.ok(m.text().includes("SECOND_REPLY"));
  });

  it("does not add another header when the configuration follows the user row", async () => {
    const m = await mount(view({ detail: detail({ messages: [
      msg({ id: "u1", role: "user", text: "prompt", runId: "r1", createdAt: 1_000 }),
      snapshot("config1", "r1", 1_001),
      msg({ id: "a1", role: "assistant", text: "reply", runId: "r1", createdAt: 2_000 }),
    ] }) }));
    await m.flush();
    assert.equal(m.queryAll("[data-run-header='r1']").length, 1);
    assert.equal(m.queryAll('[aria-label="Model and effort"]').length, 1);
  });

  it("preserves a collapsed run header when an older configuration page is prepended", async () => {
    const answer = msg({ id: "a1", role: "assistant", text: "PAGED_REPLY", runId: "r1", createdAt: 2_000 });
    const m = await mount(view({ detail: {
      ...detail({ messages: [answer] }), hasOlderMessages: true,
    } }));
    await m.flush();
    await m.click(m.query("[data-run-header='r1']"));
    await m.rerender(view({ detail: detail({ messages: [
      snapshot("config1", "r1", 1_000), answer,
    ] }) }));
    assert.equal(m.queryAll("[data-run-header='r1']").length, 1);
    assert.ok(!m.text().includes("PAGED_REPLY"));
    await m.click(m.query("[data-run-header='r1']"));
    assert.ok(m.text().includes("PAGED_REPLY"));
  });

  it("renders a Worked for header above each completed run", async () => {
    const m = await mount(view({ detail: twoRuns }));
    await m.flush();
    const headers = m.queryAll("[data-run-header]");
    assert.equal(headers.length, 2, "one header per completed run");
    assert.ok(
      (m.query("[data-run-header='r1']")?.textContent || "").includes(
        "Worked for 2m 5s",
      ),
      "first run duration",
    );
    assert.ok(
      (m.query("[data-run-header='r2']")?.textContent || "").includes(
        "Worked for 10s",
      ),
      "second run duration",
    );
    const html = m.html();
    assert.ok(
      html.indexOf("Worked for 2m 5s") < html.indexOf("first prompt"),
      "header sits above the run's first message",
    );
    m.unmount();
  });

  it("collapsing a run hides its messages but keeps the header", async () => {
    const m = await mount(view({ detail: twoRuns }));
    await m.flush();
    assert.ok(m.text().includes("FIRST_RUN_REPLY"));
    await m.click(m.query("[data-run-header='r1']"));
    await m.flush();
    assert.ok(
      !m.text().includes("FIRST_RUN_REPLY"),
      "collapsed run messages are hidden",
    );
    assert.ok(
      !m.text().includes("first prompt"),
      "the run's user message is hidden too",
    );
    assert.ok(
      m.text().includes("SECOND_RUN_REPLY"),
      "other runs stay visible",
    );
    assert.ok(m.query("[data-run-header='r1']"), "header row stays");
    await m.click(m.query("[data-run-header='r1']"));
    await m.flush();
    assert.ok(m.text().includes("FIRST_RUN_REPLY"), "expanding restores messages");
    m.unmount();
  });

  it("gives the in-progress run no header while the thread is working", async () => {
    const m = await mount(
      view({
        detail: detail({
          thread: thread({ status: "working", runStartedAt: 1 }),
          messages: [
            msg({ id: "a1", role: "assistant", text: "OLD_RUN", runId: "r1", createdAt: 1_000 }),
            msg({ id: "a2", role: "assistant", text: "LIVE_RUN", runId: "r2", createdAt: 2_000 }),
          ],
        }),
      }),
    );
    await m.flush();
    const headers = m.queryAll("[data-run-header]");
    assert.equal(headers.length, 1, "only the completed run gets a header");
    assert.ok(m.query("[data-run-header='r1']"));
    m.unmount();
  });
});

describe("cost badge (#1725)", () => {
  const usage = (over: Partial<NonNullable<ThreadDetail["usage"]>> = {}) => ({
    model: "claude-opus-5-5",
    inputTokens: 100,
    outputTokens: 50,
    costUsd: 1.234,
    turns: 2,
    ...over,
  });

  it("shows the running total with a per-model tooltip", async () => {
    const m = await mount(
      view({
        detail: detail({
          usage: usage({
            costByModel: { "claude-sonnet-5": 0.234, "claude-opus-5-5": 1 },
          }),
        }),
      }),
    );
    await m.flush();
    const badge = m.query("[data-cost-badge]");
    assert.ok(badge, "badge in the header");
    assert.equal(badge.textContent, "$1.23");
    assert.equal(
      badge.getAttribute("title"),
      "Thread cost $1.23\nclaude-opus-5-5: $1.00\nclaude-sonnet-5: $0.23",
    );
  });

  it("falls back to the session model when no split was recorded", async () => {
    const m = await mount(view({ detail: detail({ usage: usage() }) }));
    await m.flush();
    assert.match(
      m.query("[data-cost-badge]")?.getAttribute("title") ?? "",
      /claude-opus-5-5: \$1\.23$/,
    );
  });

  it("is hidden with no usage or zero cost (subscription billing)", async () => {
    for (const u of [null, usage({ costUsd: 0, inputTokens: 5000 })]) {
      const m = await mount(view({ detail: detail({ usage: u }) }));
      await m.flush();
      assert.equal(m.query("[data-cost-badge]"), null);
      m.unmount();
    }
  });
});

describe("sync pill", () => {
  it("is hidden without an upstream", async () => {
    const m = await mount(
      view({
        gitFetch: async () => {},
        gitSyncInfo: async () => ({ hasUpstream: false }),
      }),
    );
    await m.flush();
    await m.click(m.query("[data-thread-details-btn]"));
    assert.equal(m.query("[data-sync-pill]"), null);
    m.unmount();
  });

  it("is hidden entirely when no sync props are wired", async () => {
    const m = await mount(view({}));
    await m.flush();
    assert.equal(m.query("[data-sync-pill]"), null);
    m.unmount();
  });

  it("shows Synced, ahead, behind, and both", async () => {
    const cases: Array<[GitSyncInfo, string]> = [
      [{ hasUpstream: true, ahead: 0, behind: 0 }, "Synced"],
      [{ hasUpstream: true, ahead: 3, behind: 0 }, "3 ahead"],
      [{ hasUpstream: true, ahead: 0, behind: 2 }, "2 behind"],
      [{ hasUpstream: true, ahead: 3, behind: 2 }, "3 ahead · 2 behind"],
    ];
    for (const [info, label] of cases) {
      const m = await mount(
        view({ gitFetch: async () => {}, gitSyncInfo: async () => info }),
      );
      await m.flush();
      await m.click(m.query("[data-thread-details-btn]"));
      const pill = m.query("[data-sync-pill]");
      assert.ok(pill, `pill visible for ${label}`);
      assert.equal((pill!.textContent || "").trim(), label);
      m.unmount();
    }
  });

  it("fetches when Thread details opens, then refetches and re-reads on click", async () => {
    const calls: string[] = [];
    const m = await mount(
      view({
        gitFetch: async () => {
          calls.push("fetch");
        },
        gitSyncInfo: async () => {
          calls.push("syncInfo");
          return { hasUpstream: true, ahead: 1, behind: 0 };
        },
      }),
    );
    await m.flush();
    await m.click(m.query("[data-thread-details-btn]"));
    assert.ok(calls.includes("fetch"), "fetch on mount");
    assert.ok(calls.includes("syncInfo"), "sync read on mount");
    const fetches = calls.filter((c) => c === "fetch").length;
    const reads = calls.filter((c) => c === "syncInfo").length;
    await m.click(m.query("[data-sync-pill]"));
    await m.flush();
    assert.equal(
      calls.filter((c) => c === "fetch").length,
      fetches + 1,
      "click fetches",
    );
    assert.equal(
      calls.filter((c) => c === "syncInfo").length,
      reads + 1,
      "click re-reads",
    );
    m.unmount();
  });

  it("refetches after a push completes", async () => {
    let syncReads = 0;
    const m = await mount(
      view({
        detail: detail({
          thread: thread({
            prNumber: 4,
            prUrl: "https://github.com/acme/repo/pull/4",
            prState: "OPEN",
          }),
        }),
        gitFetch: async () => {},
        gitSyncInfo: async () => {
          syncReads += 1;
          return { hasUpstream: true, ahead: 1, behind: 0 };
        },
        onPush: async () => ({ remote: "origin", branch: "main" }),
      }),
    );
    await m.flush();
    const before = syncReads;
    assert.ok(before >= 1, "sync read on mount");
    const push = m.byText("Push");
    assert.ok(push, "Push button present");
    await m.click(push);
    await m.flush();
    assert.ok(syncReads > before, "sync re-read after push");
    m.unmount();
  });
});

const HANDOFF_PROVIDERS: ProviderInfo[] = [
  ...providers,
  {
    id: "grok",
    name: "Grok",
    available: true,
    supportsResume: true,
    models: [],
    modelInfo: [],
    efforts: [],
  },
  {
    id: "kimi",
    name: "Kimi",
    available: false,
    supportsResume: true,
    models: [],
    modelInfo: [],
    efforts: [],
  },
];

describe("header Fork / Hand off (moved from the Environment tab)", () => {
  it("has no dev menu, and no Fork or Hand off without onFork", async () => {
    const m = await mount(view({}));
    await m.flush();
    const header = m.query("header");
    assert.ok(header, "thread header present");
    assert.equal(header!.querySelector("[data-dev-menu]"), null);
    assert.equal(header!.querySelector("[data-thread-fork]"), null);
    assert.equal(header!.querySelector("[data-thread-handoff]"), null);
    m.unmount();
  });

  it("forks with the same harness and hands off to another provider", async () => {
    const forks: Array<{ provider?: string; model?: string | null } | undefined> = [];
    const m = await mount(
      view({
        providers: HANDOFF_PROVIDERS,
        onFork: (opts) => {
          forks.push(opts);
        },
      }),
    );
    await m.flush();
    const header = m.query("[data-thread-header]")!;
    const fork = header.querySelector("[data-thread-fork]");
    assert.ok(fork, "Fork sits in the thread header");
    assert.equal(fork.getAttribute("title"), "Fork thread (same harness)");
    await m.click(fork);
    assert.deepEqual(forks, [undefined], "plain Fork passes no provider");

    const handoff = header.querySelector("[data-thread-handoff]");
    assert.ok(handoff, "Hand off to… sits next to Fork");
    assert.equal(handoff.getAttribute("aria-expanded"), "false");
    await m.click(handoff);
    const entries = m
      .queryAll("[data-thread-handoff-menu] [data-handoff-provider]")
      .map((el) => el.getAttribute("data-handoff-provider"));
    assert.deepEqual(entries, ["grok", "kimi"], "the current provider is not offered");
    const kimi = m.query('[data-handoff-provider="kimi"]') as HTMLButtonElement;
    assert.equal(kimi.disabled, true);
    assert.equal(kimi.getAttribute("title"), "Kimi is not installed");
    await m.click(kimi);
    assert.deepEqual(forks, [undefined], "a disabled entry is click-dead");
    await m.click(m.query('[data-handoff-provider="grok"]'));
    assert.deepEqual(forks, [undefined, { provider: "grok" }]);
    assert.equal(m.query("[data-thread-handoff-menu]"), null, "a pick closes the menu");
    m.unmount();
  });

  it("hides Fork and Hand off while the thread is working", async () => {
    const m = await mount(
      view({
        detail: detail({ thread: thread({ status: "working" }) }),
        providers: HANDOFF_PROVIDERS,
        onFork: () => {},
      }),
    );
    await m.flush();
    assert.equal(m.query("[data-thread-fork]"), null);
    assert.equal(m.query("[data-thread-handoff]"), null);
    m.unmount();
  });

  it("hides them on a draft header with no conversation yet", async () => {
    const m = await mount(
      view({
        detail: detail({ messages: [] }),
        providers: HANDOFF_PROVIDERS,
        onFork: () => {},
      }),
    );
    await m.flush();
    assert.equal(m.query("[data-thread-fork]"), null);
    m.unmount();
  });

  it("offers Fork but no Hand off when no other provider exists", async () => {
    const m = await mount(view({ onFork: () => {} }));
    await m.flush();
    assert.ok(m.query("[data-thread-header] [data-thread-fork]"));
    assert.equal(m.query("[data-thread-handoff]"), null);
    m.unmount();
  });
});

describe("worktree in Thread details (#680)", () => {
  it("is hidden until the worktree handlers are wired", async () => {
    const m = await mount(view({}));
    await m.flush();
    assert.equal(m.query("[data-thread-details-btn]"), null, "nothing to show, no details button");
    assert.equal(m.query("[data-worktree-control]"), null);
    m.unmount();
  });

  it("shows Merge onto destination in Thread details when the thread has a worktree", async () => {
    const merges: number[] = [];
    const m = await mount(
      view({
        onSetupWorktree: async () => {},
        onMergeWorktree: async () => {
          merges.push(1);
        },
        onRemoveWorktree: async () => {},
      }),
    );
    await m.flush();
    await m.click(m.query("[data-thread-details-btn]"));
    const header = m.query("[data-thread-header]");
    assert.ok(header, "thread header present");
    const merge = header!.querySelector("[data-worktree-merge]");
    assert.ok(merge, "Merge lives in Thread details");
    assert.equal((merge!.textContent || "").trim(), "Merge onto repo default");
    await m.click(merge);
    assert.equal(merges.length, 1);
    m.unmount();
  });

  it("offers Clean up instead of Merge when the branch has already landed (#1556)", async () => {
    const merges: number[] = [];
    const m = await mount(
      view({
        onSetupWorktree: async () => {},
        onMergeWorktree: async () => {
          merges.push(1);
        },
        onRemoveWorktree: async () => {},
        gitSyncInfo: async () => ({ hasUpstream: false, landed: true }),
      }),
    );
    await m.flush();
    await m.click(m.query("[data-thread-details-btn]"));
    await m.flush();
    const merge = m.query("[data-thread-header] [data-worktree-merge]");
    assert.ok(merge);
    assert.equal((merge!.textContent || "").trim(), "Clean up");
    assert.match(merge!.getAttribute("title") || "", /nothing to merge/);
    await m.click(merge);
    assert.equal(merges.length, 1, "same merge action; the host only cleans up");
    m.unmount();
  });

  it("shows Set up worktree in Thread details when the thread has none", async () => {
    const m = await mount(
      view({
        detail: detail({ thread: thread({ worktreePath: null }) }),
        onSetupWorktree: async () => {},
        onMergeWorktree: async () => {},
        onRemoveWorktree: async () => {},
      }),
    );
    await m.flush();
    await m.click(m.query("[data-thread-details-btn]"));
    const setup = m.query("[data-worktree-setup]");
    assert.ok(setup);
    assert.ok(m.query("[data-thread-header]")!.contains(setup));
    m.unmount();
  });

  it("shows the recorded stacked base on the worktree control (#187)", async () => {
    const m = await mount(
      view({
        detail: detail({ thread: thread({ baseBranch: "stacked-base" }) }),
        onSetupWorktree: async () => {},
        onMergeWorktree: async () => {},
        onRemoveWorktree: async () => {},
      }),
    );
    await m.flush();
    await m.click(m.query("[data-thread-details-btn]"));
    const header = m.query("[data-thread-header]");
    assert.ok(header, "thread header present");
    const stacked = header!.querySelector("[data-stacked-base]");
    assert.ok(stacked, "stacked-base label is shown");
    assert.equal((stacked!.textContent || "").trim(), "stacked-base");
    m.unmount();
  });

  it("names the merge destination on the Merge button (#954)", async () => {
    const m = await mount(
      view({
        detail: detail({ thread: thread({ baseBranch: "release" }) }),
        onSetupWorktree: async () => {},
        onMergeWorktree: async () => {},
        onRemoveWorktree: async () => {},
      }),
    );
    await m.flush();
    await m.click(m.query("[data-thread-details-btn]"));
    const merge = m.query("[data-thread-header] [data-worktree-merge]");
    assert.ok(merge);
    assert.equal((merge!.textContent || "").trim(), "Merge onto release");
    m.unmount();
  });

  it("points orchWorker threads at the lead Integration view (#954)", async () => {
    const opened: string[] = [];
    const merges: number[] = [];
    const m = await mount(
      view({
        detail: detail({
          thread: thread({
            orchWorker: true,
            handoffFrom: "lead-1",
            baseBranch: "main",
          }),
        }),
        onSetupWorktree: async () => {},
        onMergeWorktree: async () => {
          merges.push(1);
        },
        onRemoveWorktree: async () => {},
        onOpenCrewLead: (id: string) => {
          opened.push(id);
        },
      }),
    );
    await m.flush();
    await m.click(m.query("[data-thread-details-btn]"));
    const leadBtn = m.query("[data-thread-header] [data-crew-lead]");
    assert.ok(leadBtn, "crew workers get an Integrate from lead control");
    await m.click(leadBtn);
    assert.deepEqual(opened, ["lead-1"]);
    const merge = m.query("[data-thread-header] [data-worktree-merge]");
    assert.ok(merge);
    assert.equal((merge!.textContent || "").trim(), "Merge onto main");
    assert.equal(merges.length, 0, "Integrate from lead does not merge");
    m.unmount();
  });

  it("shows repo default when the stacked base is unset (#187)", async () => {
    const m = await mount(
      view({
        onSetupWorktree: async () => {},
        onMergeWorktree: async () => {},
        onRemoveWorktree: async () => {},
      }),
    );
    await m.flush();
    await m.click(m.query("[data-thread-details-btn]"));
    const stacked = m.query("[data-thread-header] [data-stacked-base]");
    assert.ok(stacked, "unset threads still name the merge base");
    assert.equal((stacked!.textContent || "").trim(), "repo default");
    m.unmount();
  });
});

describe("draft workspace strip under the composer", () => {
  const draft = () =>
    detail({ thread: thread({ worktreePath: null, branch: null }), messages: [] });

  it("lets a draft pick New worktree and a base branch, then names them", async () => {
    const calls: unknown[] = [];
    let current = draft();
    const m = await mount(
      view({
        detail: current,
        onSetPendingWorktree: async (id, worktree) => {
          calls.push(["worktree", id, worktree]);
        },
        listBaseBranches: async () => ({ defaultBranch: "main", branches: ["main", "release"] }),
        onSetBaseBranch: async (id, base) => {
          calls.push(["base", id, base]);
        },
      }),
    );
    await m.flush();
    const trigger = m.query("[data-workspace-trigger]");
    assert.ok(trigger, "strip renders on a draft");
    assert.equal(trigger!.getAttribute("data-workspace-trigger"), "local");
    assert.equal(m.query("[data-workspace-base]"), null, "no base picker for Local checkout");
    await m.click(trigger);
    await m.click(m.query('[data-workspace-option="worktree"]'));
    assert.deepEqual(calls, [["worktree", "t1", true]]);

    current = detail({ ...current, thread: { ...current.thread, pendingWorktree: true } });
    await m.rerender(
      view({
        detail: current,
        onSetPendingWorktree: async () => {},
        listBaseBranches: async () => ({ defaultBranch: "main", branches: ["main", "release"] }),
        onSetBaseBranch: async (id, base) => {
          calls.push(["base", id, base]);
        },
      }),
    );
    await m.flush();
    const base = m.query("[data-workspace-base]");
    assert.ok(base, "base picker for New worktree");
    assert.match(base!.textContent ?? "", /From main/);
    await m.click(base);
    await m.flush();
    await m.click(m.query('[data-workspace-base-option="release"]'));
    assert.deepEqual(calls.at(-1), ["base", "t1", "release"]);
    m.unmount();
  });

  it("offers Previous worktree: a fresh worktree stacked on the last worktree branch", async () => {
    const calls: unknown[] = [];
    const prev = { branch: "coder/api-contract-1a2b3c", title: "API contract" };
    const props = {
      onSetPendingWorktree: async (id: string, worktree: boolean) => {
        calls.push(["worktree", id, worktree]);
      },
      onSetBaseBranch: async (id: string, base: string | null) => {
        calls.push(["base", id, base]);
      },
      previousWorktree: prev,
    };
    const m = await mount(view({ detail: draft(), ...props }));
    await m.flush();
    await m.click(m.query("[data-workspace-trigger]"));
    const option = m.query('[data-workspace-option="previous"]');
    assert.ok(option, "Previous worktree is offered");
    assert.match(option!.textContent ?? "", /coder\/api-contract-1a2b3c/);
    await m.click(option);
    assert.deepEqual(calls, [
      ["worktree", "t1", true],
      ["base", "t1", "coder/api-contract-1a2b3c"],
    ]);

    // Armed + stacked on that branch reads as Previous worktree…
    const stacked = draft();
    stacked.thread = { ...stacked.thread, pendingWorktree: true, baseBranch: prev.branch };
    await m.rerender(view({ detail: stacked, ...props }));
    await m.flush();
    assert.equal(m.query("[data-workspace-trigger]")!.getAttribute("data-workspace-trigger"), "previous");
    assert.match(m.query("[data-workspace-trigger]")!.textContent ?? "", /Previous worktree/);

    // …and switching to plain New worktree drops the stacked base.
    calls.length = 0;
    await m.click(m.query("[data-workspace-trigger]"));
    await m.click(m.query('[data-workspace-option="worktree"]'));
    assert.deepEqual(calls, [
      ["worktree", "t1", true],
      ["base", "t1", null],
    ]);
    m.unmount();
  });

  it("toggles Start from origin in the base picker", async () => {
    const calls: unknown[] = [];
    const armed = draft();
    armed.thread = { ...armed.thread, pendingWorktree: true };
    const m = await mount(
      view({
        detail: armed,
        onSetPendingWorktree: async (id, worktree, fromOrigin) => {
          calls.push([id, worktree, fromOrigin]);
        },
        listBaseBranches: async () => ({ defaultBranch: "main", branches: ["main"] }),
        onSetBaseBranch: async () => {},
      }),
    );
    await m.flush();
    await m.click(m.query("[data-workspace-base]"));
    await m.flush();
    const toggle = m.query("[data-workspace-from-origin]") as HTMLInputElement;
    assert.ok(toggle, "Start from origin switch");
    assert.equal(toggle.checked, false);
    await m.click(toggle);
    assert.deepEqual(calls, [["t1", true, true]]);
    m.unmount();
  });

  it("hides Previous worktree when the project has no other worktree thread", async () => {
    const m = await mount(
      view({ detail: draft(), onSetPendingWorktree: async () => {}, onSetBaseBranch: async () => {} }),
    );
    await m.flush();
    await m.click(m.query("[data-workspace-trigger]"));
    assert.equal(m.query('[data-workspace-option="previous"]'), null);
    m.unmount();
  });

  it("turns read-only once the thread has a user message", async () => {
    const m = await mount(
      view({
        detail: detail({
          thread: thread({ worktreePath: null, branch: "main" }),
          messages: [msg({ id: "u1", role: "user", text: "go" })],
        }),
        onSetPendingWorktree: async () => {},
      }),
    );
    await m.flush();
    const strip = m.query("[data-workspace-strip]");
    assert.equal(strip?.getAttribute("data-workspace-strip"), "readonly");
    assert.equal(strip?.textContent, "Local checkout · main");
    assert.equal(m.query("[data-workspace-trigger]"), null, "no picker after send");
    m.unmount();
  });

  it("names the worktree branch and its base once a worktree exists", async () => {
    const m = await mount(
      view({
        detail: detail({
          thread: thread({ baseBranch: "release" }),
          messages: [],
        }),
        onSetPendingWorktree: async () => {},
      }),
    );
    await m.flush();
    const strip = m.query("[data-workspace-strip]");
    assert.equal(strip?.getAttribute("data-workspace-strip"), "readonly");
    assert.equal(
      strip?.textContent,
      "Worktree · coder/header-features-abc123from release",
    );
    assert.equal(m.query("[data-workspace-base]"), null, "base is not editable");
    m.unmount();
  });

  it("shows a pending worktree in Thread details instead of Set up worktree", async () => {
    const m = await mount(
      view({
        detail: detail({
          thread: thread({ worktreePath: null, pendingWorktree: true, baseBranch: "release" }),
        }),
        onSetupWorktree: async () => {},
        onMergeWorktree: async () => {},
        onRemoveWorktree: async () => {},
      }),
    );
    await m.flush();
    await m.click(m.query("[data-thread-details-btn]"));
    assert.equal(m.query("[data-worktree-setup]"), null);
    const pending = m.query('[data-worktree-control="pending"]');
    assert.ok(pending);
    assert.match(pending!.textContent ?? "", /Worktree on first send · from release/);
    m.unmount();
  });
});

describe("thread title menu (#1411)", () => {
  it("the title opens the thread menu; there is no separate … button", async () => {
    const m = await mount(view({}));
    await m.flush();
    const title = m.query("[data-thread-title-menu]");
    assert.ok(title, "title is the menu trigger");
    assert.equal(title!.getAttribute("aria-label"), "Thread actions");
    assert.match(title!.textContent ?? "", /header features/);
    assert.equal(m.queryAll("[aria-label='Thread actions']").length, 1, "only one trigger");
    await m.click(title);
    assert.ok(m.query("[data-copy-thread-id]"), "menu items are there");
    m.unmount();
  });

  it("picks Summary / Normal / Verbose from the title menu", async () => {
    const m = await mount(view({}));
    await m.flush();
    await m.click(m.query("[data-thread-title-menu]"));
    for (const mode of ["summary", "normal", "verbose"]) {
      assert.ok(m.query(`[data-transcript-view-option='${mode}']`), mode);
    }
    await m.click(m.query("[data-transcript-view-option='summary']"));
    assert.equal(
      m.query("[data-transcript-view-mode]")?.getAttribute("data-transcript-view-mode"),
      "summary",
    );
    await m.click(m.query("[data-thread-title-menu]"));
    await m.click(m.query("[data-transcript-view-option='normal']"));
    m.unmount();
  });
});

describe("Thread details card rows (#1411)", () => {
  it("lists worktree, branch → base and the delete action as rows", async () => {
    const m = await mount(
      view({
        detail: detail({ thread: thread({ baseBranch: "release" }) }),
        onSetupWorktree: async () => {},
        onMergeWorktree: async () => {},
        onRemoveWorktree: async () => {},
      }),
    );
    await m.flush();
    await m.click(m.query("[data-thread-details-btn]"));
    const card = m.query("[data-thread-details]")!;
    assert.match(card.textContent ?? "", /Worktree\/tmp\/wt/);
    assert.match(card.textContent ?? "", /Branchcoder\/header-features-abc123→ release/);
    assert.ok(card.querySelector("[data-worktree-copy-path]"));
    assert.ok(card.querySelector("[data-worktree-merge]"));
    assert.ok(card.querySelector("[data-worktree-delete]"));
    assert.equal(card.querySelector("[data-worktree-menu]"), null, "no header pill inside the card");
    m.unmount();
  });

  it("shows the PR pill next to the branch when the thread has a linked PR (#1781)", async () => {
    const m = await mount(
      view({
        detail: detail({
          thread: thread({
            prNumber: 4,
            prUrl: "https://github.com/acme/repo/pull/4",
            prState: "OPEN",
          }),
        }),
        onSetupWorktree: async () => {},
        onMergeWorktree: async () => {},
        onRemoveWorktree: async () => {},
      }),
    );
    await m.flush();
    await m.click(m.query("[data-thread-details-btn]"));
    const card = m.query("[data-thread-details]")!;
    const pill = card.querySelector("[data-pr-pill]");
    assert.ok(pill, "PR pill must be present");
    assert.equal(pill!.getAttribute("data-pr-state"), "open");
    assert.equal(pill!.getAttribute("href"), "https://github.com/acme/repo/pull/4");
    assert.match(pill!.textContent ?? "", /#4/);
    m.unmount();
  });

  it("hides the PR pill when the thread has no linked PR", async () => {
    const m = await mount(
      view({
        onSetupWorktree: async () => {},
        onMergeWorktree: async () => {},
        onRemoveWorktree: async () => {},
      }),
    );
    await m.flush();
    await m.click(m.query("[data-thread-details-btn]"));
    const card = m.query("[data-thread-details]")!;
    assert.equal(card.querySelector("[data-pr-pill]"), null);
    m.unmount();
  });

  it("copies the branch name from the row icon and flashes Copied (#1781)", async () => {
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
        onSetupWorktree: async () => {},
        onMergeWorktree: async () => {},
        onRemoveWorktree: async () => {},
      }),
    );
    await m.flush();
    await m.click(m.query("[data-thread-details-btn]"));
    const btn = m.query("[data-copy-branch]") as HTMLButtonElement | null;
    assert.ok(btn, "copy-branch row icon must be present");
    await m.click(btn as HTMLElement);
    await m.flush();
    assert.deepEqual(copied, ["coder/header-features-abc123"]);
    assert.equal(btn!.textContent, "Copied");
    m.unmount();
  });

  it("opens the worktree in a chosen editor and remembers it", async () => {
    globalThis.window?.localStorage.removeItem("solenta:openInEditor");
    const opened: string[] = [];
    const m = await mount(
      view({
        onSetupWorktree: async () => {},
        onMergeWorktree: async () => {},
        onRemoveWorktree: async () => {},
        listEditors: async () => [
          { id: "cursor", name: "Cursor" },
          { id: "zed", name: "Zed" },
          { id: "finder", name: "Finder" },
        ],
        onOpenWorktreeIn: (id) => opened.push(id),
      }),
    );
    await m.flush();
    await m.click(m.query("[data-thread-details-btn]"));
    await m.flush();
    const main = m.query("[data-worktree-open]")!;
    assert.equal(main.textContent, "Cursor", "first installed editor by default");
    await m.click(m.query("[data-editor-menu]"));
    await m.click(m.query('[data-editor-option="zed"]'));
    assert.deepEqual(opened, ["zed"]);
    assert.equal(window.localStorage.getItem("solenta:openInEditor"), "zed");
    assert.equal(m.query("[data-worktree-open]")!.textContent, "Zed", "remembered");
    m.unmount();
    window.localStorage.removeItem("solenta:openInEditor");
  });

  it("offers Commit / Push / Create PR from what the branch needs", async () => {
    const opened: string[] = [];
    const m = await mount(
      view({
        onViewChanges: () => opened.push("changes"),
        gitFetch: async () => {},
        gitSyncInfo: async () => ({ hasUpstream: true, ahead: 2, behind: 0 }),
      }),
    );
    await m.flush();
    await m.click(m.query("[data-thread-details-btn]"));
    await m.flush();
    assert.ok(m.query("[data-details-push]"), "ahead → Push");
    assert.ok(m.query("[data-details-create-pr]"), "no PR yet → Create PR");
    assert.equal(m.query("[data-details-commit]"), null, "clean tree → no Commit");
    assert.match(m.query("[data-details-status]")?.textContent ?? "", /0 changed/);
    m.unmount();
  });

  it("marks the details toggle amber when the branch is behind upstream", async () => {
    const m = await mount(
      view({
        gitFetch: async () => {},
        gitSyncInfo: async () => ({ hasUpstream: true, ahead: 0, behind: 3 }),
      }),
    );
    await m.flush();
    const btn = m.query("[data-thread-details-btn]")!;
    assert.ok(btn.querySelector("[data-attention-dot]"), "amber dot");
    assert.match(btn.getAttribute("title") ?? "", /3 behind upstream/);
    m.unmount();
  });

  it("puts the notes dot on the details toggle when the thread has notes", async () => {
    const m = await mount(
      view({
        detail: detail({ thread: thread({ notes: "ship after #42" }) }),
        gitFetch: async () => {},
        gitSyncInfo: async () => ({ hasUpstream: true, ahead: 0, behind: 0 }),
      }),
    );
    await m.flush();
    assert.ok(m.query("[data-thread-details-btn] [data-notes-dot]"));
    m.unmount();
  });
});

describe("new-thread hero (#1411)", () => {
  it("centres the draft and moves it to another project from the chooser", async () => {
    const moved: string[][] = [];
    const other = { ...project, id: "p2", slug: "acme/billing", name: "billing" };
    const m = await mount(
      view({
        detail: detail({ thread: thread({ worktreePath: null }), messages: [] }),
        heroProjects: [project, other],
        onMoveDraftToProject: (tid, pid) => moved.push([tid, pid]),
      }),
    );
    await m.flush();
    assert.ok(m.query("[data-pane-chat][data-draft-hero]"), "draft layout");
    assert.match(m.query("[data-draft-hero-title]")?.textContent ?? "", /What should we build in/);
    await m.click(m.query("[data-hero-project]"));
    await m.click(m.query('[data-hero-project-option="p2"]'));
    assert.deepEqual(moved, [["t1", "p2"]]);
    m.unmount();
  });

  it("offers 'start without a project' in the project menu and renders the Scratch variant", async () => {
    const started: string[] = [];
    const m = await mount(
      view({
        detail: detail({ thread: thread({ worktreePath: null }), messages: [] }),
        onStartWithoutProject: (id) => started.push(id),
        onSetPendingWorktree: async () => {},
      }),
    );
    await m.flush();
    assert.equal(
      m.query("[data-start-without-project]"),
      null,
      "moved into the project menu (#1429)",
    );
    assert.match(m.text(), /Every agent here starts where the last one stopped\./);
    await m.click(m.query("[data-hero-project]"));
    await m.click(m.query("[data-start-without-project]"));
    assert.deepEqual(started, ["t1"]);
    m.unmount();

    const scratch = { ...project, id: "p-scratch", slug: "Scratch", name: "Scratch", scratch: true };
    const s2 = await mount(
      view({
        project: scratch,
        detail: detail({ thread: thread({ projectId: "p-scratch", worktreePath: null }), messages: [] }),
        heroProjects: [project, scratch],
        onMoveDraftToProject: () => {},
        onSetPendingWorktree: async () => {},
        onSetupWorktree: async () => {},
        onMergeWorktree: async () => {},
        onRemoveWorktree: async () => {},
      }),
    );
    await s2.flush();
    assert.match(s2.query("[data-draft-hero-title]")?.textContent ?? "", /What should we build\?/);
    assert.ok(s2.query("[data-hero-scratch]"));
    assert.equal(s2.query("[data-workspace-strip]"), null, "no worktree strip in Scratch");
    assert.equal(s2.query("[data-start-without-project]"), null);
    await s2.click(s2.query("[data-hero-project]"));
    assert.equal(s2.query('[data-hero-project-option="p-scratch"]'), null, "Scratch is not a move target");
    assert.ok(s2.query('[data-hero-project-option="p1"]'));
    s2.unmount();
  });

  it("shows the memory pill from memory.recent and hides it when down (#1429 F8)", async () => {
    const w = window as unknown as { coder?: unknown };
    const prev = w.coder;
    const calls: unknown[] = [];
    try {
      w.coder = {
        memory: {
          recent: async (input: unknown) => {
            calls.push(input);
            return [
              { id: "m1", title: "a", createdAt: new Date(Date.now() - 2 * 3600e3).toISOString(), agent: "codex" },
              { id: "m2", title: "b", createdAt: new Date(0).toISOString() },
            ];
          },
        },
      };
      const m = await mount(
        view({ detail: detail({ thread: thread({ worktreePath: null }), messages: [] }) }),
      );
      await m.flush();
      assert.deepEqual(calls, [{ project: project.path, limit: 50 }]);
      assert.equal(
        m.query("[data-memory-pill]")?.textContent,
        "2 memories in owner/repo · last from codex 2h ago",
      );
      m.unmount();

      w.coder = { memory: { recent: async () => { throw new Error("Memory server is not running."); } } };
      const down = await mount(
        view({ detail: detail({ thread: thread({ worktreePath: null }), messages: [] }) }),
      );
      await down.flush();
      assert.equal(down.query("[data-memory-pill]"), null);
      down.unmount();
    } finally {
      w.coder = prev;
    }
  });

  it("drops the hero once the thread has messages", async () => {
    const m = await mount(
      view({ detail: detail({ messages: [msg({ id: "u1", role: "user", text: "go" })] }) }),
    );
    await m.flush();
    assert.equal(m.query("[data-draft-hero]"), null);
    assert.equal(m.query("[data-draft-hero-title]"), null);
    m.unmount();
  });
});

describe("worktree line at the top of the transcript (#1411)", () => {
  const sent = [msg({ id: "u1", role: "user", text: "go" })];

  it("says Worktree ready with branch and base once the worktree exists", async () => {
    const m = await mount(
      view({
        detail: detail({
          thread: thread({ baseBranch: "release", worktreeSetupMs: 2140 }),
          messages: sent,
        }),
      }),
    );
    await m.flush();
    const line = m.query('[data-worktree-line="ready"]');
    assert.ok(line);
    assert.match(line!.textContent ?? "", /Worktree ready·coder\/header-features-abc123from release· 2\.1s/);
    m.unmount();
  });

  it("says Setting up worktree while the first send materializes it", async () => {
    const m = await mount(
      view({
        detail: detail({
          thread: thread({ worktreePath: null, pendingWorktree: true, status: "working" }),
          messages: sent,
        }),
      }),
    );
    await m.flush();
    assert.ok(m.query('[data-worktree-line="setup"]'));
    m.unmount();
  });

  it("shows nothing for a draft, a plain thread, or a failed setup", async () => {
    for (const t of [
      { worktreePath: null, pendingWorktree: true },
      { worktreePath: null },
      { worktreePath: null, pendingWorktree: true, status: "failed" as const },
    ]) {
      const m = await mount(
        view({
          detail: detail({
            thread: thread(t),
            messages: t.pendingWorktree && !t.status ? [] : sent,
          }),
        }),
      );
      await m.flush();
      assert.equal(m.query("[data-worktree-line]"), null, JSON.stringify(t));
      m.unmount();
    }
  });
});

describe("Views menu pane workspace (issue #552)", () => {
  it("defaults to chat only, with a Views menu in the session toolbar", async () => {
    const m = await mount(view({}));
    await m.flush();
    assert.ok(m.query("[data-views-btn]"), "Views control");
    assert.ok(m.query("[data-pane-chat]"), "chat leaf");
    assert.equal(m.query("[data-git-pane]"), null);
    m.unmount();
  });

  it("opens Git beside chat from Views and reports onViewChanges", async () => {
    const opened: string[] = [];
    const m = await mount(
      view({
        onViewChanges: () => {
          opened.push("git");
        },
      }),
    );
    await m.flush();
    await m.click(m.query("[data-views-btn]"));
    await m.click(m.query("[data-views-item='diff']"));
    assert.deepEqual(opened, ["git"]);
    assert.ok(m.query("[data-git-pane]"), "Git pane mounts");
    assert.ok(m.query("[data-pane-chat]"), "chat stays visible");
    m.unmount();
  });

  it("mounts Git when changesOpen is already true (Environment / next-git)", async () => {
    const open = await mount(view({ changesOpen: true }));
    await open.flush();
    assert.ok(open.query("[data-git-pane]"), "Git pane mounts when open");
    assert.ok(open.query("[data-pane-chat]"), "chat stays beside Git");
    open.unmount();
  });

  it("Reset layout restores a single chat pane", async () => {
    const closed: string[] = [];
    const m = await mount(
      view({
        changesOpen: true,
        onCloseChanges: () => {
          closed.push("thread");
        },
      }),
    );
    await m.flush();
    await m.click(m.query("[data-views-btn]"));
    await m.click(m.query("[data-views-reset]"));
    assert.equal(m.query("[data-git-pane]"), null);
    assert.ok(m.query("[data-pane-chat]"));
    assert.deepEqual(closed, ["thread"]);
    m.unmount();
  });

  it("reloads a persisted layout when an already-mounted ThreadView receives a thread", async () => {
    savePaneLayout(
      "t-restore",
      openPane(defaultPaneLayout(), "diff", "pane-1").layout,
    );

    function Harness() {
      const [d, setD] = useState<ThreadDetail | null>(null);
      return (
        <>
          <button
            type="button"
            data-open-thread=""
            onClick={() =>
              setD(detail({ thread: thread({ id: "t-restore" }) }))
            }
          >
            Open
          </button>
          {view({ detail: d })}
        </>
      );
    }

    const m = await mount(<Harness />);
    await m.flush();
    assert.equal(
      m.query("[data-git-pane]"),
      null,
      "empty state has no git pane",
    );
    await m.click(m.query("[data-open-thread]"));
    assert.ok(
      m.query("[data-git-pane]"),
      "selecting a thread must restore its saved split, not a fresh chat-only default",
    );
    m.unmount();
  });

  it("does not leak one thread's split onto the next thread", async () => {
    savePaneLayout(
      "t-a",
      openPane(defaultPaneLayout(), "diff", "pane-1").layout,
    );
    savePaneLayout("t-b", defaultPaneLayout());

    function Harness() {
      const [id, setId] = useState("t-a");
      return (
        <>
          <button type="button" data-go="t-b" onClick={() => setId("t-b")}>
            B
          </button>
          {view({ detail: detail({ thread: thread({ id }) }) })}
        </>
      );
    }

    const m = await mount(<Harness />);
    await m.flush();
    assert.ok(m.query("[data-git-pane]"), "thread A restores Git");
    await m.click(m.query("[data-go='t-b']"));
    assert.equal(
      m.query("[data-git-pane]"),
      null,
      "thread B stays chat-only; A's split must not write under B's key",
    );
    m.unmount();
  });

  it("Files pane line picks land as composer chips (#1506)", async () => {
    resetComposerSession();
    const m = await mount(view({}));
    await m.flush();
    await m.click(m.query("[data-views-btn]"));
    await m.click(m.query("[data-views-item='files']"));
    await m.flush();
    assert.equal(m.query("[data-pane-placeholder='files']"), null);
    await m.click(m.query("[data-files-row='a.ts']"));
    await m.flush();
    await m.click(m.query("[data-files-line='2']"));
    await m.click(m.query("[data-files-add]"));
    const chip = m.query("[data-review-comment-chip]");
    assert.ok(chip, "chip in the composer");
    assert.match(chip!.textContent ?? "", /a\.ts:L2.*Add a note/);
    m.unmount();
    resetComposerSession();
  });

  it("a show_user card opens the Files pane on its file and line (#293)", async () => {
    const shown = msg({
      id: "show-1",
      role: "tool",
      text: "show_user",
      tool: {
        id: "tc-show",
        name: "mcp__coder-threads__show_user",
        input: "{}",
        output: JSON.stringify({ shown: true, target: "file", path: "a.ts", line: 2, reason: null }),
        done: true,
        isError: false,
      },
    });
    const m = await mount(
      view({
        detail: detail({
          thread: thread({ id: "t-show" }),
          messages: [msg({ id: "u1", role: "user", text: "go" }), shown],
        }),
      }),
    );
    await m.flush();
    assert.equal(m.query("[data-files-pane]"), null, "history card does not auto-open");
    await m.click(m.query("[data-show-user-open]"));
    await m.flush();
    assert.ok(m.query("[data-files-pane]"), "Files pane opens");
    assert.equal(
      m.query("[data-files-line='2']")?.getAttribute("aria-pressed"),
      "true",
      "line 2 is highlighted",
    );
    m.unmount();
  });

  it("opens the Browser pane as a real preview, not a placeholder", async () => {
    const m = await mount(view({}));
    await m.flush();
    await m.click(m.query("[data-views-btn]"));
    await m.click(m.query("[data-views-item='browser']"));
    assert.ok(m.query("[data-browser-pane]"), "Browser pane mounts");
    assert.equal(m.query("[data-pane-placeholder='browser']"), null);
    assert.ok(m.query("[data-pane-chat]"), "chat stays");
    m.unmount();
  });

  it("keeps unbuilt pane types out of the Views menu", async () => {
    const m = await mount(view({}));
    await m.flush();
    await m.click(m.query("[data-views-btn]"));
    for (const type of ["tasks", "subagent"]) {
      assert.equal(m.query(`[data-views-item='${type}']`), null, `${type} is not offered`);
    }
    assert.ok(m.query("[data-views-item='diff']"), "Git is offered");
    assert.ok(m.query("[data-views-item='files']"), "Files is offered (#1506)");
    m.unmount();
  });

  it("toggles the terminal pane from the header", async () => {
    const m = await mount(view({}));
    await m.flush();
    const toggle = m.query("[data-terminal-toggle]");
    assert.ok(toggle);
    assert.equal(toggle!.getAttribute("aria-pressed"), "false");
    await m.click(toggle);
    assert.ok(m.query("[data-terminal-pane]"), "terminal pane opens");
    assert.equal(m.query("[data-terminal-toggle]")!.getAttribute("aria-pressed"), "true");
    await m.click(m.query("[data-terminal-toggle]"));
    assert.equal(m.query("[data-terminal-pane]"), null, "second click closes it");
    assert.equal(m.query("[data-terminal-toggle]")!.getAttribute("aria-pressed"), "false");
    assert.ok(m.query("[data-pane-chat]"), "chat stays");
    m.unmount();
  });

  it("reopens the last closed pane with Mod+Shift+T (#1531)", async () => {
    const m = await mount(view({}));
    await m.flush();
    await m.click(m.query("[data-terminal-toggle]"));
    await m.click(m.query("[data-terminal-toggle]"));
    assert.equal(m.query("[data-terminal-pane]"), null);
    const press = () =>
      inAct(() => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "T",
            metaKey: true,
            shiftKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
      });
    await press();
    assert.ok(m.query("[data-terminal-pane]"), "terminal comes back");
    await press();
    assert.ok(m.query("[data-terminal-pane]"), "empty stack is a no-op");
    m.unmount();
  });

  it("opens Terminal as a pane beside chat, not a drawer", async () => {
    const m = await mount(view({}));
    await m.flush();
    await m.click(m.query("[data-views-btn]"));
    await m.click(m.query("[data-views-item='terminal']"));
    assert.ok(m.query("[data-terminal-pane]"), "terminal pane renders");
    assert.ok(m.query("[data-pane-chat]"), "chat stays");
    assert.equal(
      m.query("[data-pane-split]")?.getAttribute("data-pane-split"),
      "horizontal",
      "side by side, same split as Git",
    );
    m.unmount();
  });

  it("asks for room as soon as a second pane exists", async () => {
    let asked = 0;
    const m = await mount(view({ onPanesNeedRoom: () => (asked += 1) }));
    await m.flush();
    assert.equal(asked, 0, "chat alone does not collapse the agents rail");

    for (const type of ["terminal", "diff"]) {
      await m.click(m.query("[data-views-btn]"));
      await m.click(m.query(`[data-views-item='${type}']`));
    }
    await m.flush();
    assert.ok(asked >= 1, "opening a pane collapses the agents rail");
    m.unmount();
  });

  it("keeps Spec / Teach / Ask off the header chrome", async () => {
    const m = await mount(view({}));
    await m.flush();
    const header = m.query("header");
    assert.equal(header!.querySelector("[data-spec-mode-btn]"), null);
    assert.equal(header!.querySelector("[data-teach-mode-btn]"), null);
    assert.equal(header!.querySelector("[data-ask-mode-btn]"), null);
    m.unmount();
  });
});

describe("repeat-thread overflow items", () => {
  it("shows Schedule and Distill when idle and the props are wired", async () => {
    const m = await mount(
      view({
        onRepeatSchedule: () => {},
        onDistillWorkflow: () => {},
      }),
    );
    await m.flush();
    const menuBtn = m.query("[aria-label='Thread actions']");
    assert.ok(menuBtn);
    await m.click(menuBtn);
    assert.ok(m.query("[data-repeat-schedule]"));
    assert.ok(m.query("[data-distill-workflow]"));
    m.unmount();
  });

  it("hides Schedule and Distill while the thread is working", async () => {
    const m = await mount(
      view({
        detail: detail({ thread: thread({ status: "working" }) }),
        onRepeatSchedule: () => {},
        onDistillWorkflow: () => {},
      }),
    );
    await m.flush();
    await m.click(m.query("[aria-label='Thread actions']"));
    assert.equal(m.query("[data-repeat-schedule]"), null);
    assert.equal(m.query("[data-distill-workflow]"), null);
    m.unmount();
  });
});

describe("inbound policy overflow (issue #551)", () => {
  it("lets the receiver pick accept / queue-only / refuse", async () => {
    const picked: string[] = [];
    const m = await mount(
      view({
        onSetCrossThreadInbound: (policy) => {
          picked.push(policy);
        },
      }),
    );
    await m.flush();
    await m.click(m.query("[aria-label='Thread actions']"));
    assert.ok(m.query("[data-inbound-policy-menu]"));
    const refuse = m.query("[data-inbound-policy='refuse']");
    assert.ok(refuse);
    await m.click(refuse);
    assert.deepEqual(picked, ["refuse"]);
    m.unmount();
  });
});

describe("copy thread id", () => {
  it("copies the thread id and flashes Copied inline", async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text: string) => {
          copied.push(text);
        },
      },
      configurable: true,
    });
    const m = await mount(view({}));
    await m.flush();
    const menuBtn = m.query("[aria-label='Thread actions']");
    assert.ok(menuBtn, "overflow menu button");
    await m.click(menuBtn);
    await m.flush();
    const item = m.query("[data-copy-thread-id]");
    assert.ok(item, "Copy thread ID menu item");
    assert.equal((item!.textContent || "").trim(), "Copy thread ID");
    await m.click(item);
    await m.flush();
    assert.deepEqual(copied, ["t1"]);
    assert.equal(
      (m.query("[data-copy-thread-id]")?.textContent || "").trim(),
      "Copied",
      "inline confirmation",
    );
    m.unmount();
  });
});

describe("export bug report (#394)", () => {
  it("exports this thread and flashes Saved; a cancel stays quiet", async () => {
    const asked: string[] = [];
    let result: string | null = null;
    const m = await mount(
      view({
        onExportReport: async ({ threadId }) => {
          asked.push(threadId);
          return result;
        },
      }),
    );
    await m.flush();
    await m.click(m.query("[aria-label='Thread actions']"));
    const label = () => (m.query("[data-export-report]")?.textContent || "").trim();
    assert.equal(label(), "Export bug report…");
    await m.click(m.query("[data-export-report]"));
    await m.flush();
    assert.equal(label(), "Export bug report…", "cancelled dialog: no flash");
    result = "/tmp/t1-report.html";
    await m.click(m.query("[data-export-report]"));
    await m.flush();
    assert.deepEqual(asked, ["t1", "t1"]);
    assert.equal(label(), "Saved");
    m.unmount();
  });
});

describe("export as Markdown (#1783)", () => {
  it("calls the Markdown export IPC and flashes Saved; a cancel stays quiet", async () => {
    const asked: string[] = [];
    let result: string | null = null;
    const m = await mount(
      view({
        onExportReportMarkdown: async ({ threadId }) => {
          asked.push(threadId);
          return result;
        },
      }),
    );
    await m.flush();
    await m.click(m.query("[aria-label='Thread actions']"));
    const label = () =>
      (m.query("[data-export-report-markdown]")?.textContent || "").trim();
    assert.equal(label(), "Export as Markdown…");
    await m.click(m.query("[data-export-report-markdown]"));
    await m.flush();
    assert.equal(label(), "Export as Markdown…", "cancelled dialog: no flash");
    result = "/tmp/t1-report.md";
    await m.click(m.query("[data-export-report-markdown]"));
    await m.flush();
    assert.deepEqual(asked, ["t1", "t1"]);
    assert.equal(label(), "Saved");
    m.unmount();
  });

  it("sits next to the HTML export item and is absent when not wired", async () => {
    const m = await mount(view({ onExportReport: async () => null }));
    await m.flush();
    await m.click(m.query("[aria-label='Thread actions']"));
    assert.ok(m.query("[data-export-report]"), "HTML export present");
    assert.equal(
      m.query("[data-export-report-markdown]"),
      null,
      "Markdown export hidden without the handler",
    );
    m.unmount();
  });
});

describe("create PR button", () => {
  it("asks the agent to open a PR with the provider-name bullet", async () => {
    const prompts: string[] = [];
    const m = await mount(
      view({
        gitSyncInfo: async () => ({ hasUpstream: true, ahead: 0, behind: 0 }),
        onStartRun: (prompt) => {
          prompts.push(prompt);
        },
      }),
    );
    await m.flush();
    const btn = m.query("[data-create-pr]");
    assert.ok(btn, "Create PR button");
    await m.click(btn);
    await m.flush();
    assert.equal(prompts.length, 1);
    assert.ok(prompts[0]!.includes("pull request"));
    assert.ok(
      prompts[0]!.includes('"- PR created by the Claude Code agent"'),
      "prompt must carry the provider-name bullet",
    );
    m.unmount();
  });
});

describe("breadcrumb new thread (issue #445)", () => {
  it("turns the project slug into New thread in {slug}", async () => {
    const m = await mount(view({ onCreateThread: () => {} }));
    await m.flush();
    const slug = m.query("[data-new-thread-in]") as HTMLButtonElement | null;
    assert.ok(slug, "project slug is a create control");
    assert.equal(slug!.tagName, "BUTTON");
    assert.equal(
      slug!.querySelector("[data-project-avatar]")?.getAttribute("aria-hidden"),
      "true",
      "breadcrumb leads with the decorative project avatar (#1429)",
    );
    assert.match(slug!.textContent?.trim() ?? "", /owner\/repo$/);
    assert.equal(slug!.getAttribute("aria-label"), "New thread in owner/repo");
    assert.equal(slug!.getAttribute("title"), "New thread in owner/repo");
    m.unmount();
  });

  it("click calls onCreateThread with the thread project and no extra opts", async () => {
    const calls: Array<{
      projectId?: string;
      opts?: { worktree?: boolean; orchestrate?: boolean };
    }> = [];
    const m = await mount(
      view({
        onCreateThread: (projectId, opts) => {
          calls.push({ projectId, opts });
        },
      }),
    );
    await m.flush();
    await m.click(m.query("[data-new-thread-in]"));
    await m.flush();
    assert.deepEqual(calls, [{ projectId: "p1", opts: undefined }]);
    m.unmount();
  });

  it("does not steal a title rename click", async () => {
    const creates: string[] = [];
    const m = await mount(
      view({
        onCreateThread: (projectId) => {
          creates.push(projectId ?? "");
        },
        onRenameThread: () => {},
      }),
    );
    await m.flush();
    const title = [...m.container.querySelectorAll("span")].find(
      (el) => el.textContent === "header features",
    );
    assert.ok(title, "thread title stays a separate control");
    await m.click(title);
    await m.flush();
    assert.deepEqual(creates, [], "title click must not create a thread");
    assert.equal(
      m.query("[data-thread-title-input]"),
      null,
      "slug is the only breadcrumb control; title is not a create button",
    );
    m.unmount();
  });
});

describe("project quick actions in Thread details (#153)", () => {
  it("hides the command row when the project has none", async () => {
    const m = await mount(view({ onRunCommand: async () => {} }));
    await m.flush();
    assert.equal(m.query("[data-thread-details-btn]"), null, "nothing to show, no details button");
    assert.equal(m.query("[data-thread-commands]"), null);
    m.unmount();
  });

  it("renders Setup and named actions and records the click", async () => {
    const calls: Array<{ threadId: string; actionId?: string }> = [];
    const m = await mount(
      view({
        project: {
          ...project,
          setupCommand: "npm install",
          quickActions: [
            { id: "lint", name: "Lint", command: "npm run lint" },
            { id: "db", name: "Reset db", command: "npm run db:reset" },
          ],
        },
        onRunCommand: async (threadId, actionId) => {
          calls.push({ threadId, actionId });
        },
      }),
    );
    await m.flush();
    await m.click(m.query("[data-thread-details-btn]"));
    assert.ok(m.query("[data-thread-commands]"));
    assert.ok(m.query('[data-thread-command="setup"]'));
    assert.equal(
      m.query('[data-thread-command="setup"]')?.textContent,
      "Setup",
    );
    assert.equal(m.query('[data-thread-command="lint"]')?.textContent, "Lint");
    assert.equal(
      m.query('[data-thread-command="db"]')?.textContent,
      "Reset db",
    );
    await m.click(m.query('[data-thread-command="lint"]'));
    await m.flush();
    assert.deepEqual(calls, [{ threadId: "t1", actionId: "lint" }]);
    m.unmount();
  });

  it("shows a thrown error next to the buttons", async () => {
    const m = await mount(
      view({
        project: {
          ...project,
          setupCommand: "npm install",
        },
        onRunCommand: async () => {
          throw new Error("A run is already active on this thread");
        },
      }),
    );
    await m.flush();
    await m.click(m.query("[data-thread-details-btn]"));
    await m.click(m.query('[data-thread-command="setup"]'));
    await m.flush();
    const err = m.query("[data-thread-command-error]");
    assert.ok(err);
    assert.match(err!.textContent || "", /already active/);
    m.unmount();
  });
});

describe("quick-action output through the real service (#1216)", () => {
  const require = createRequire(import.meta.url);
  const { Store } = require("../electron/store.js");
  const pc = require("../electron/projectCommands.js");
  const action = { id: "cov", name: "Coverage", command: "npm run cov" };
  const withAction = { ...project, quickActions: [action] };
  type Ran = { ok: boolean; exitCode: number | null; timedOut: boolean; log: string; durationMs: number };

  /** Real Store + runCommand; only the shell is simulated. */
  function service(opts: { busy?: boolean } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qa-output-"));
    const store = new Store(path.join(dir, "store.json"));
    store.setProjects([{ ...withAction, path: dir }]);
    store.setThreads([thread({ worktreePath: dir }), thread({ id: "t2", worktreePath: dir })]);
    const queue: Array<Ran | Promise<Ran>> = [];
    let spawned = 0;
    pc.setRunCommandFn(async () => {
      spawned++;
      return queue.shift();
    });
    return {
      dir,
      store,
      queue,
      spawned: () => spawned,
      onRunCommand: (threadId: string, actionId?: string, trust?: string) =>
        pc.runCommand(
          store,
          { threadId, actionId, trustRepoConfig: trust },
          { runner: { isRunning: () => Boolean(opts.busy) } },
        ),
      /**
       * saveNow supersedes any in-flight async flush, so it cannot log a
       * failed mkdir into the next test once the dir is gone (Windows CI).
       */
      async done() {
        pc.setRunCommandFn(null);
        store.saveNow();
        await store.flushPending();
        fs.rmSync(dir, { recursive: true, force: true });
      },
    };
  }

  it("keeps success, failure and timeout output per invocation; Add to prompt fills only this draft", async () => {
    const svc = service();
    try {
      let release!: (r: Ran) => void;
      svc.queue.push(
        new Promise<Ran>((r) => (release = r)),
        { ok: false, exitCode: 2, timedOut: false, log: "y".repeat(20_000) + "\nFAIL summary", durationMs: 9 },
        { ok: false, exitCode: null, timedOut: true, log: "hung\n[verify] killed after 600s", durationMs: 600_000 },
      );
      const m = await mount(view({ project: withAction, onRunCommand: svc.onRunCommand }));
      await m.flush();
      await m.click(m.query("[data-thread-details-btn]"));
      const btn = () => m.query('[data-thread-command="cov"]');
      await m.click(btn());
      await m.click(btn());
      assert.equal(svc.spawned(), 1, "a duplicate click launches no second copy");
      await inAct(async () => {
        release({ ok: true, exitCode: 0, timedOut: false, log: "Coverage 91.2%", durationMs: 40 });
        await pc.waitForCommand("t1");
      });
      for (let i = 0; i < 2; i++) {
        await m.click(btn());
        await inAct(() => pc.waitForCommand("t1"));
      }
      await m.flush();
      assert.equal(svc.spawned(), 3);
      m.unmount();

      // Remount from the persisted transcript, as after a thread switch.
      keptDrafts["t1"] = "my own words";
      const r = await mount(
        view({
          project: withAction,
          onRunCommand: svc.onRunCommand,
          detail: detail({ thread: thread({ worktreePath: svc.dir }), messages: svc.store.getMessages("t1") }),
        }),
      );
      await r.flush();
      const rows = r.queryAll("[data-command-result]");
      assert.deepEqual(
        rows.map((el) => el.getAttribute("data-command-result")),
        ["ok", "failed", "timeout"],
        "two runs of one action stay separate, in order",
      );
      assert.equal(rows[0]!.querySelector("[data-command-output]"), null, "success starts folded");
      await r.click(rows[0]!.querySelector("button[aria-expanded]"));
      assert.equal(rows[0]!.querySelector("[data-command-output]")?.textContent, "Coverage 91.2%");
      const failed = rows[1]!.querySelector("[data-command-output]")?.textContent || "";
      assert.match(failed, /^…\[\d+ chars trimmed\]…/, "truncation is visible");
      assert.match(failed, /FAIL summary$/);
      assert.match(rows[2]!.querySelector("[data-command-output]")?.textContent || "", /killed after 600s/);

      await r.click(rows[0]!.querySelector("[data-command-add]"));
      const chips = getContextChips("t1");
      assert.equal(chips.length, 1);
      const chip = chips[0]!;
      assert.equal(chip.kind, "terminal");
      assert.equal(chip.kind === "terminal" && chip.command, "npm run cov");
      assert.equal(
        chip.kind === "terminal" && chip.text,
        `[Coverage] ok in 0.0s\ncwd: ${svc.dir}\n\nCoverage 91.2%`,
      );
      assert.deepEqual(getContextChips("t2"), [], "no other thread's draft");
      assert.equal(keptDrafts["t1"], "my own words", "typed text kept");
      assert.equal(svc.spawned(), 3, "inspecting and adding never reruns");
      r.unmount();
    } finally {
      await svc.done();
    }
  });

  it("a rejected start shows the error and records no result", async () => {
    const svc = service({ busy: true });
    try {
      const m = await mount(view({ project: withAction, onRunCommand: svc.onRunCommand }));
      await m.flush();
      await m.click(m.query("[data-thread-details-btn]"));
      await m.click(m.query('[data-thread-command="cov"]'));
      await m.flush();
      assert.match(m.query("[data-thread-command-error]")?.textContent || "", /already active/);
      assert.equal(svc.spawned(), 0);
      assert.deepEqual(svc.store.getMessages("t1"), []);
      m.unmount();
    } finally {
      await svc.done();
    }
  });
});

describe("solenta.json commands in Thread details (#1506)", () => {
  const HASH = "b".repeat(64);
  const repoProject = (trusted: boolean) => ({
    ...project,
    repoConfig: {
      setupCommand: "npm ci",
      quickActions: [{ id: "repo:0", name: "Test", command: "npm test" }],
      hash: HASH,
      trusted,
    },
  });

  it("asks once before running an unapproved file command, listing all of them", async () => {
    const calls: unknown[][] = [];
    const m = await mount(
      view({
        project: repoProject(false),
        onRunCommand: async (...args) => {
          calls.push(args);
        },
      }),
    );
    await m.flush();
    await m.click(m.query("[data-thread-details-btn]"));
    assert.equal(m.query('[data-thread-command="repo:0"]')?.textContent, "Test");
    await m.click(m.query('[data-thread-command="repo:0"]'));
    await m.flush();
    assert.deepEqual(calls, [], "nothing runs before approval");
    const card = m.query("[data-repo-config-approve]");
    assert.ok(card);
    assert.match(card!.textContent || "", /npm ci/);
    assert.match(card!.textContent || "", /npm test/);
    await m.click(m.query("[data-repo-config-approve-run]"));
    await m.flush();
    assert.deepEqual(calls, [["t1", "repo:0", HASH]]);
    assert.equal(m.query("[data-repo-config-approve]"), null);
    m.unmount();
  });

  it("runs approved file commands directly, and own settings win", async () => {
    const calls: unknown[][] = [];
    const m = await mount(
      view({
        project: { ...repoProject(true), setupCommand: "make deps" },
        onRunCommand: async (...args) => {
          calls.push(args);
        },
      }),
    );
    await m.flush();
    await m.click(m.query("[data-thread-details-btn]"));
    assert.equal(m.query('[data-thread-command="setup"]')?.getAttribute("title"), "make deps");
    await m.click(m.query('[data-thread-command="repo:0"]'));
    await m.flush();
    assert.deepEqual(calls, [["t1", "repo:0", undefined]]);
    m.unmount();
  });

  it("reopens the approval when main says the file changed", async () => {
    const m = await mount(
      view({
        project: repoProject(true),
        onRunCommand: async () => {
          throw new Error("REPO_CONFIG_UNTRUSTED: approve this repo's solenta.json commands before they run");
        },
      }),
    );
    await m.flush();
    await m.click(m.query("[data-thread-details-btn]"));
    await m.click(m.query('[data-thread-command="setup"]'));
    await m.flush();
    assert.ok(m.query("[data-repo-config-approve]"));
    assert.equal(m.query("[data-thread-command-error]"), null);
    m.unmount();
  });

  it("an onSettle-only file gets an On settle button and lists it for approval (#1531)", async () => {
    const calls: unknown[][] = [];
    const m = await mount(
      view({
        project: {
          ...project,
          repoConfig: { onSettleCommand: "make down", hash: HASH, trusted: false },
        },
        onRunCommand: async (...args) => {
          calls.push(args);
        },
      }),
    );
    await m.flush();
    await m.click(m.query("[data-thread-details-btn]"));
    const btn = m.query('[data-thread-command="onSettle"]');
    assert.equal(btn?.textContent, "On settle");
    await m.click(btn);
    await m.flush();
    assert.deepEqual(calls, []);
    assert.match(m.query("[data-repo-config-approve]")?.textContent || "", /make down/);
    await m.click(m.query("[data-repo-config-approve-run]"));
    await m.flush();
    assert.deepEqual(calls, [["t1", "onSettle", HASH]]);
    m.unmount();
  });
});

describe("Workers header control and parent navigation", () => {
  it("shows Workers (n) and opens the inspector callback", async () => {
    const opened: number[] = [];
    const m = await mount(
      view({
        workerCount: 3,
        onOpenWorkers: () => {
          opened.push(1);
        },
      }),
    );
    await m.flush();
    const btn = m.query("[data-thread-header] [data-open-workers]");
    assert.ok(btn, "orchestrators with workers get a header control");
    assert.equal((btn!.textContent || "").trim(), "Workers (3)");
    assert.equal(btn!.getAttribute("aria-label"), "Workers (3)");
    await m.click(btn);
    assert.deepEqual(opened, [1]);
    m.unmount();
  });

  it("hides Workers on a single thread and when the opener is missing", async () => {
    const lone = await mount(view({ onOpenWorkers: () => {} }));
    await lone.flush();
    assert.equal(lone.query("[data-open-workers]"), null);
    lone.unmount();

    const counted = await mount(view({ workerCount: 2 }));
    await counted.flush();
    assert.equal(
      counted.query("[data-open-workers]"),
      null,
      "count without an opener does not render a dead control",
    );
    counted.unmount();
  });

  it("keeps worker task navigation persistent and distinct from a fork banner", async () => {
    const selected: string[] = [];
    const lead = thread({ id: "lead-1", title: "Lead task" });
    const m = await mount(
      view({
        detail: detail({
          thread: thread({
            orchWorker: true,
            handoffFrom: "lead-1",
            title: "Review permissions",
          }),
        }),
        handoffSource: lead,
        onSelectThread: (id) => {
          selected.push(id);
        },
      }),
    );
    await m.flush();
    assert.equal(m.query("[data-handoff-banner]"), null);
    assert.equal(
      m.query("[aria-label='Dismiss handoff banner']"),
      null,
    );
    const nav = m.query("[data-worker-nav]");
    assert.ok(nav, "crew workers get persistent task navigation");
    assert.ok((nav!.textContent || "").includes("Task"));
    assert.ok((nav!.textContent || "").includes("Lead task"));
    const link = m.query('[data-task-source="lead-1"]');
    assert.ok(link);
    await m.click(link as HTMLElement);
    assert.deepEqual(selected, ["lead-1"]);
    m.unmount();

    const nested = await mount(
      view({
        detail: detail({
          thread: thread({
            orchWorker: true,
            handoffFrom: "w1",
            title: "Nested helper",
          }),
        }),
        handoffSource: thread({
          id: "w1",
          title: "Review permissions",
          orchWorker: true,
        }),
      }),
    );
    await nested.flush();
    const nestedNav = nested.query("[data-worker-nav]");
    assert.ok(nestedNav);
    assert.match(nestedNav!.textContent || "", /^Parent worker/);
    assert.doesNotMatch(nestedNav!.textContent || "", /^Task /);
    nested.unmount();
  });

  it("keeps ordinary forks dismissible and labels a missing parent", async () => {
    const fork = await mount(
      view({
        detail: detail({
          thread: thread({
            handoffFrom: "lead-1",
            title: "Fork: Lead task",
          }),
        }),
        handoffSource: thread({ id: "lead-1", title: "Lead task" }),
      }),
    );
    await fork.flush();
    assert.equal(fork.query("[data-worker-nav]"), null);
    assert.ok(fork.query("[data-handoff-banner]"));
    assert.ok(fork.query("[aria-label='Dismiss handoff banner']"));
    await fork.click(fork.query("[aria-label='Dismiss handoff banner']"));
    await fork.flush();
    assert.equal(fork.query("[data-handoff-banner]"), null);
    fork.unmount();

    const missingFork = await mount(
      view({
        detail: detail({
          thread: thread({ handoffFrom: "gone" }),
        }),
      }),
    );
    await missingFork.flush();
    assert.ok(
      (missingFork.query("[data-handoff-missing]")?.textContent || "").includes(
        "Forked from a deleted thread",
      ),
    );
    missingFork.unmount();

    const missingTask = await mount(
      view({
        detail: detail({
          thread: thread({ orchWorker: true, handoffFrom: "gone" }),
        }),
      }),
    );
    await missingTask.flush();
    assert.equal(missingTask.query("[data-handoff-banner]"), null);
    assert.ok(missingTask.query("[data-worker-nav]"));
    assert.equal(
      missingTask.query("[aria-label='Dismiss handoff banner']"),
      null,
      "missing task parent stays on screen",
    );
    assert.equal(
      (missingTask.query("[data-worker-nav-missing]")?.textContent || "").trim(),
      "Task is no longer available",
    );
    missingTask.unmount();
  });
});


describe("copy conversation and branch", () => {
  it("waits for complete history, copies Markdown, and reports clipboard failure", async () => {
    const copied: string[] = [];
    let fail = false;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async (text: string) => { if (fail) throw new Error("denied"); copied.push(text); },
    } });
    const requested: string[] = [];
    const partial = { ...detail(), hasOlderMessages: true };
    const m = await mount(view({ detail: partial, onEnsureFullHistory: id => requested.push(id) }));
    await m.click(m.query('[aria-label="Thread actions"]'));
    await m.click(m.query('[data-copy-conversation]'));
    assert.deepEqual(requested, ["t1"]);
    assert.deepEqual(copied, [], "never copies a partial transcript silently");
    const complete = detail({ messages: [msg({role: "user", text: "Original request"}), msg({role: "assistant", text: "Final **answer**"})] });
    await m.rerender(view({ detail: complete }));
    await m.click(m.query('[data-copy-conversation]'));
    assert.match(copied[0]!, /Original request/);
    assert.match(copied[0]!, /Final \*\*answer\*\*/);
    await m.click(m.query('[data-copy-branch]'));
    assert.equal(copied[1], "coder/header-features-abc123");
    fail = true;
    await m.click(m.query('[data-copy-conversation]'));
    assert.match(m.text(), /Could not copy/);
  });
});
