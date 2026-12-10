/**
 * A recording stand-in for the whole preload surface (`window.coder`).
 *
 * Why this exists: `useCoder` resolves its API from `window.coder`
 * (`useCoder.ts:137-141`), and every component test to date stubs the props a
 * component receives. Nothing checks that App and useCoder hand the RIGHT
 * preload channel to each component. Passing `searchMemory` where
 * `recentMemory` belongs, or wiring Stop to the wrong thread, is invisible to
 * both tsc (the signatures match) and to every existing test.
 *
 * Install it on window before mounting App, then assert on `calls`.
 *
 * Every method records `{ channel, args }` in call order, so a test can prove
 * not just THAT a channel fired but which one, with what, and in what sequence.
 */
import type {
  AppSettings,
  RecentRepoGroup,
  HistoryProject,
  AppStatus,
  AttachmentInfo,
  AutomationInfo,
  AutomationRunsResult,
  UpdateStatus,
  CheckpointInfo,
  CoderApi,
  DistilledWorkflow,
  DistilledMemory,
  RunStatInfo,
  DevServerState,
  TerminalState,
  PreviewSnapshot,
  DiffResult,
  ImageDiffResult,
  CreateIssueResult,
  FetchIssueResult,
  ListIssuesResult,
  SetPlanStatusResult,
  GitStatus,
  GitSyncInfo,
  GitRepoInfo,
  GitPullResult,
  ListPrsResult,
  CheckoutPrResult,
  PrCommentResult,
  PrDetail,
  PrDetailResult,
  PrTemplateResult,
  MergeOptionsResult,
  LocalServerInfo,
  McpImportPreview,
  McpInstallRequest,
  McpInstallResult,
  McpPreviewImportInput,
  McpServerInfo,
  McpServerDefinition,
  McpServerSaveInput,
  PairingCreated,
  PairingInfo,
  PairingList,
  WebAccessStatus,
  WebDeviceInfo,
  MemoryEntryInfo,
  MemoryMaintenanceReport,
  PrChecksResult,
  PrInfo,
  ProjectInfo,
  FsBrowseResult,
  ProviderInfo,
  FetchedModel,
  LocalModelServer,
  SourceControlDiscovery,
  CliSlashCommand,
  SkillCatalogEntry,
  SkillImportPreview,
  SkillInstallRequest,
  SkillInstallResult,
  SkillPluginExtra,
  SkillPluginInstallResult,
  SkillInfo,
  SkillPreviewImportInput,
  SkillTarget,
  HarnessSourceId,
  HarnessImportPreview,
  HarnessInstallRequest,
  HarnessInstallResult,
  SpaceInfo,
  StayAwakeStatus,
  ThreadDetail,
  ThreadPatch,
  ThreadInfo,
  ThreadListPush,
  ThreadMessagePin,
  ThreadSearchMessagesHit,
  TrashedThreadInfo,
  ThreadSummariesInput,
  ThreadSummaryInfo,
  CrewTaskView,
  CrewIntegration,
  CrewIntegrationReceipt,
  RewindResult,
  SimulatorCapabilitySnapshot,
  SimulatorDeviceInfo,
  SimulatorStatus,
  SpeechStatus,
  UsageReport,
  ProviderUsage,
  FleetEvidence,
  DigestResult,
  FailureMode,
  WorkLogItem,
  WorkflowTemplateInfo,
  GcScanResult,
  WebhookTestResult,
  ChannelStatus,
  ChannelKind,
  SlackSettings,
} from "../../src/shared/ipc";
import { normalizeMessagePins } from "../../src/messagePins";
import { pageMessages } from "../../src/shared/messagePaging";
import { queuedItemFiles, queuedRow } from "../../src/queuedFiles";
import { buildActivity } from "../../src/activity";
import {
  DEV_MCP_CATALOG,
  devMcpCatalogRows,
  devMcpTools,
  withToolRule,
} from "../../src/devCoder.ts";
import {
  mergeMcpSettingsPatch,
  parseMcpConfigDocument,
  redactMcpServer,
  redactMcpServers,
  redactSettings,
  upsertMcpServer,
  validateMcpServers,
} from "../../src/shared/mcpModel.ts";

export interface Call {
  channel: string;
  args: unknown[];
}

export interface FakeCoder {
  api: CoderApi;
  calls: Call[];
  /** Channels only, in order. Handy for sequence assertions. */
  channels(): string[];
  /** Every call to one channel. */
  of(channel: string): Call[];
  /** The single call to a channel; throws unless there is exactly one. */
  only(channel: string): Call;
  /** Push a threads:changed event to whatever subscribed. */
  emitThreads(push: ThreadListPush): void;
  /** Main-process select push (notification click or solenta:// link). */
  emitSelect(channel: "thread:select" | "project:select", id: string): void;
  /** solenta://new?prompt=...&project=... deep link push (#1766). */
  emitNewDraft(payload: { prompt: string; projectId: string | null }): void;
  /** Push a thread:updated event (a full detail is a valid ThreadPatch). */
  emitThread(detail: ThreadPatch): void;
  /** Push boot:ready so useCoder refetches lists (#618). */
  emitBootReady(): void;
  /** Push a stayAwake:changed event (#364). */
  emitStayAwake(s: StayAwakeStatus): void;
  /** Push a speech:changed event (#845). */
  emitSpeech(s: SpeechStatus): void;
  /** Subscriptions that have not been torn down. */
  liveSubscriptions(): number;
}

export function project(over: Partial<ProjectInfo> = {}): ProjectInfo {
  return {
    id: "p1",
    slug: "owner/repo",
    name: "repo",
    path: "/tmp/repo",
    ...over,
  };
}

export function space(over: Partial<SpaceInfo> = {}): SpaceInfo {
  return { id: "s1", name: "Client work", ...over };
}

/** Fresh activity clock so round-39 inactivity settle does not fold fixtures. */
const FRESH = Date.now();

export function thread(over: Partial<ThreadInfo> = {}): ThreadInfo {
  const createdAt = over.createdAt ?? FRESH;
  const updatedAt = over.updatedAt ?? createdAt;
  return {
    id: "t1",
    projectId: "p1",
    title: "first thread",
    branch: null,
    baseBranch: null,
    prNumber: null,
    prUrl: null,
    status: "idle",
    lastError: null,
    lastErrorKind: null,
    createdAt,
    updatedAt,
    runStartedAt: null,
    archived: false,
    settledOverride: null,
    settledAt: null,
    // Round 49: null unless created by threads.fork.
    handoffFrom: null,
    muted: false,
    ejected: false,
    notes: "",
    messagePins: [],
    tags: [],
    queued: null,
    pinnedAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    // Default lastVisitedAt to updatedAt so fixtures that only bump updatedAt
    // stay read. Pass lastVisitedAt explicitly for unread cases.
    lastVisitedAt:
      over.lastVisitedAt !== undefined ? over.lastVisitedAt : updatedAt,
    prState: null,
    provider: "claude",
    model: null,
    sessionId: null,
    permissionMode: "default",
    reasoningEffort: null,
    webSearch: false,
    worktreePath: null,
    ...over,
  } as ThreadInfo;
}

export function detail(over: Partial<ThreadDetail> = {}): ThreadDetail {
  return {
    thread: thread(),
    messages: [],
    workLog: [],
    usage: null,
    workflow: null,
    ...over,
  } as ThreadDetail;
}

/**
 * threads.get/peek page the transcript (#1786): slice `d.messages` for the
 * response, leaving the full-history object held in `details` untouched so
 * a later getOlderMessages call still sees everything.
 */
function pagedDetail(
  d: ThreadDetail,
  opts?: { limit?: number; before?: string },
): ThreadDetail {
  const page = pageMessages(d.messages, opts);
  return {
    ...d,
    messages: page.messages,
    hasOlderMessages: page.hasOlderMessages,
    totalMessageCount: page.totalMessageCount,
  };
}

export interface FakeOptions {
  projects?: ProjectInfo[];
  /** projects.discoverRecent result (#1501). */
  recentRepos?: RecentRepoGroup[];
  /** projects.discoverHistory result (#1858). */
  historyProjects?: HistoryProject[];
  spaces?: SpaceInfo[];
  threads?: ThreadInfo[];
  providers?: ProviderInfo[];
  /** providers.fetchModels result (#1714). */
  fetchedModels?: FetchedModel[];
  /** providers.detectLocal result (#1717); nothing running by default. */
  localServers?: LocalModelServer[];
  /** threads.listAgents rows (#172); empty by default. */
  agents?: Array<{ name: string; description: string; source: "builtin" | "project" | "user" }>;
  workflows?: WorkflowTemplateInfo[];
  automations?: AutomationInfo[];
  /** Per-automation retained runs for automations.listRuns. */
  automationRuns?: Record<string, AutomationRunsResult>;
  details?: Record<string, ThreadDetail>;
  status?: AppStatus;
  /** Override app.checkUpdate result (default: disabled / unstamped). */
  update?: UpdateStatus;
  settings?: Partial<AppSettings>;
  /**
   * Per-thread checkpoint lists (newest-first). listCheckpoints returns []
   * when the thread has no worktreePath regardless of this map.
   */
  checkpoints?: Record<string, CheckpointInfo[]>;
  /** Per-thread runStats override. When omitted, derived from checkpoints. */
  runStats?: Record<string, RunStatInfo[]>;
  /** Per-thread turnDiff override keyed by sha. */
  turnDiff?: Record<string, DiffResult>;
  /** Force a channel to reject, e.g. { "runs.start": new Error("boom") }. */
  fail?: Record<string, Error>;
  /** Override issues.fetch result (default: a successful fixture). */
  issueFetch?: FetchIssueResult;
  /** Override issues.create result (default: a successful fixture). */
  issueCreate?: CreateIssueResult;
  /** Override issues.list result (default: an empty board). */
  issueList?: ListIssuesResult;
  /** Override issues.setPlanStatus result (default: ok). */
  issueSetPlanStatus?: SetPlanStatusResult;
  /** Override attachments.saveImage result (default: { attachment: null }). */
  saveImage?: (input: unknown) => { attachment: AttachmentInfo | null };
  /** Override attachments.saveFile result (default: { attachment: null }). */
  saveFile?: (input: unknown) => { attachment: AttachmentInfo | null };
  /** Override attachments.saveFolder result (default: { attachment: null }). */
  saveFolder?: (input: unknown) => { attachment: AttachmentInfo | null };
  /** Override attachments.fromPaths result (default: { attachments: [] }). */
  fromPaths?: (input: unknown) => { attachments: AttachmentInfo[] };
  /** Override attachments.listWindows (default: none). */
  snapWindows?: Array<{ id: string; name: string }>;
  /** Override attachments.captureWindow. */
  captureWindow?: (input: unknown) => { attachment: AttachmentInfo | null };
  /** Override attachments.captureWindowText (default: nothing, not skipped). */
  captureWindowText?: (
    input: unknown,
  ) => { attachment: AttachmentInfo | null; skipped?: string };
  /** Electron-only path resolver for dropped Files. */
  droppedFilePath?: (file: File) => string;
  /** Override runs.distill result. */
  distill?: DistilledWorkflow;
  /** Override runs.distillMemory result. */
  distillMemory?: DistilledMemory;
  /** Override git.gcScan result (default: empty). */
  gcScan?: GcScanResult;
  /** Override settings.testWebhook result (default: HTTP 200). */
  testWebhook?: WebhookTestResult;
  /** Initial settings.channelStatus (default: telegram off). */
  channelStatus?: ChannelStatus;
  /** Make settings.connectChannel reject with this message. */
  connectChannelError?: string;
  /** Override fs.browse result (default: demo home directories). */
  browse?: (input: unknown) => FsBrowseResult;
  /**
   * Desktop simulator fake. Default `unsupported` (no live helper).
   * `attached` is a deterministic owned session.
   */
  simulator?: "unsupported" | "attached";
  /** Override speech.status (default: missing / no model). */
  speechStatus?: SpeechStatus;
  /** Override digest.list (default: empty window). */
  digest?: DigestResult;
  /** Override insights.failureModes (default: none). */
  insights?: FailureMode[];
  /** Override usage.byDay (default: empty ledger). */
  usage?: UsageReport;
  cliUsage?: UsageReport;
  /** Solenta Web (#1512 I2). Default: off, no devices, no Tailscale. */
  webAccess?: WebAccessStatus;
}

/** Idle terminal session for the harness; no shell exists under jsdom. */
function fakeTerminal(): TerminalState {
  return {
    termId: "1",
    running: true,
    pty: true,
    cwd: "/tmp/worktree",
    shell: "/bin/zsh",
    cursor: 0,
    text: "",
    reset: true,
    startedAt: 0,
    staleRoot: false,
  };
}

export function createFakeCoder(opts: FakeOptions = {}): FakeCoder {
  const calls: Call[] = [];
  let projects = opts.projects ?? [project()];
  let spaces = opts.spaces ?? [];
  let threads = opts.threads ?? [thread()];
  let peers: Array<{ key: string; url: string; label: string }> = [];
  const trashed = new Map<
    string,
    TrashedThreadInfo & { thread: ThreadInfo }
  >();
  const TRASH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  let nextSpaceId = 1;
  const providers =
    opts.providers ??
    ([
      {
        id: "claude",
        name: "Claude Code",
        available: true,
        supportsResume: true,
        models: [],
        modelInfo: [],
        efforts: [],
      },
    ] as ProviderInfo[]);
  const workflows = opts.workflows ?? [];
  let automations = opts.automations ?? [];
  const automationRuns = opts.automationRuns ?? {};
  const details = opts.details ?? {};
  const fail = opts.fail ?? {};
  const rewindRestore: Record<
    string,
    { messages: ThreadDetail["messages"]; workLog: ThreadDetail["workLog"]; thread: ThreadInfo }
  > = {};
  /** Mutable per-thread checkpoint lists (newest-first). */
  const checkpoints: Record<string, CheckpointInfo[]> = {
    ...(opts.checkpoints ?? {}),
  };
  const channelOff = { state: "off", botUsername: null, error: null } as const;
  let channelStatus: ChannelStatus = opts.channelStatus ?? {
    telegram: channelOff,
    slack: channelOff,
    discord: channelOff,
  };
  let settingsState: AppSettings = {
    dailyBudgetUsd: null,
    orchestrationBudgetUsd: null,
    autoSettleAfterDays: 3,
    autoSettleOnMerge: true,
    stripAgentCoauthors: false,
    prCrossReview: false,
    deleteBranchOnMergeOrClose: true,
    mcpServers: [],
    defaultWorktree: false,
    updateChannel: null,
    notifications: true,
    notificationSound: false,
    notifyEvents: {
      approval: true,
      turnFinished: true,
      turnFailed: true,
      automationFinished: true,
      ciFailed: false,
    },
    notificationProjects: [],
    theme: "dark",
    agentsPanelDefault: "closed",
    agentsPanelRememberLast: false,
    stayAwake: "agent",
    quotaWaitAutoResume: true,
    confirmQuitWithActiveWork: true,
    confirmColdClaudeResume: true,
    resumeInterruptedRuns: true,
    combineQueuedFollowUps: true,
    agentBugReports: true,
    prDiffCapLines: 400,
    maxConcurrentRuns: 4,
    onboardingSeen: true,
    uiScale: 1,
    webhook: { url: null, onDone: true, onFailed: true, onWaiting: true },
    agentProfiles: [],
    defaultOrchestratorProfileId: null,
    promptSnippets: [],
    ...(opts.settings ?? {}),
  };
  const ALL_SKILL_TARGETS: SkillTarget[] = [
    "claude",
    "agents",
    "codex",
    "grok",
    "opencode",
    "kimi",
    "cursor",
    "muse",
  ];

  function skillMdBytes(name: string, description: string, body: string): number {
    const md = `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`;
    return new TextEncoder().encode(md).length;
  }

  /** In-memory skill rows for the Skills tab; add/remove/sync mutate this. */
  let pendingSkillImport: {
    kind: "local" | "github" | "catalog";
    catalogId?: string;
  } | null = null;

  let pendingMcpImport: {
    previewId: string;
    kind: "json" | "github" | "catalog" | "local";
    catalogId?: string;
    servers: ReturnType<typeof parseMcpConfigDocument>["servers"];
  } | null = null;

  function mcpPreviewFromParsed(
    kind: "json" | "github" | "catalog" | "local",
    label: string,
    parsed: ReturnType<typeof parseMcpConfigDocument>,
    catalogId?: string,
  ): McpImportPreview {
    const previewId = "m".repeat(32);
    pendingMcpImport = { previewId, kind, catalogId, servers: parsed.servers };
    const existing = new Set(settingsState.mcpServers.map((s) => s.name));
    return {
      previewId,
      source: { kind, label },
      warnings: parsed.warnings,
      servers: parsed.servers.map((row) => {
        const stored = row.stored;
        return {
          name: stored.name,
          transport: stored.transport,
          command: stored.command,
          args: stored.args ? [...stored.args] : [],
          url: stored.url,
          cwd: stored.cwd,
          envNames: [...row.meta.envNames],
          headerNames: [...row.meta.headerNames],
          hasToken: row.meta.hasToken,
          requiresTrust: stored.transport === "stdio",
          collision: existing.has(stored.name),
          warnings: [...row.meta.warnings],
          providers: [
            { id: "claude", supported: true },
            { id: "kimi", supported: true },
            { id: "codex", supported: stored.transport !== "sse" },
            { id: "grok", supported: true },
          ],
        };
      }),
    };
  }

  function ponytailPluginPreviewExtras(): SkillPluginExtra[] {
    return [
      {
        provider: "claude",
        label: "ponytail",
        executableFiles: [],
        activation: { kind: "claude-plugin", status: "pending" },
      },
      {
        provider: "codex",
        label: "ponytail",
        executableFiles: [],
        activation: { kind: "codex-plugin", status: "pending" },
      },
      {
        provider: "grok",
        label: "ponytail",
        executableFiles: [],
        activation: { kind: "grok-plugin", status: "pending" },
      },
      {
        provider: "plugin",
        label: "ponytail",
        executableFiles: [],
        activation: { kind: "plugin", status: "pending" },
      },
      {
        provider: "hooks",
        label: "Hooks",
        executableFiles: [
          "hooks/ponytail-statusline.sh",
          "hooks/ponytail-statusline.ps1",
        ],
        activation: { kind: "hooks", status: "pending" },
      },
      {
        provider: "commands",
        label: "Commands",
        executableFiles: [],
        activation: { kind: "commands", status: "pending" },
      },
    ];
  }

  function ponytailPluginInstallResults(
    trustPluginCode: boolean,
  ): SkillPluginInstallResult[] {
    const extras: Array<{ provider: string; label: string }> = [
      { provider: "claude", label: "ponytail" },
      { provider: "codex", label: "ponytail" },
      { provider: "grok", label: "ponytail" },
      { provider: "plugin", label: "ponytail" },
      { provider: "hooks", label: "Hooks" },
      { provider: "commands", label: "Commands" },
    ];
    if (trustPluginCode !== true) {
      return extras.map((extra) => ({ ...extra, status: "skipped" as const }));
    }
    const instructions = [
      "/plugin marketplace add DietrichGebert/ponytail",
      "/plugin install ponytail@ponytail",
    ];
    return [
      { provider: "claude", label: "ponytail", status: "manual", instructions },
      { provider: "codex", label: "ponytail", status: "activated" },
      { provider: "grok", label: "ponytail", status: "activated" },
      { provider: "plugin", label: "ponytail", status: "covered" },
      { provider: "hooks", label: "Hooks", status: "covered" },
      { provider: "commands", label: "Commands", status: "covered" },
    ];
  }

  function cannedHarnessPreview(source: HarnessSourceId): HarnessImportPreview {
    const labels = {
      claude: "Claude Code",
      cursor: "Cursor",
      codex: "Codex",
    } as const;
    return {
      previewId: "h".repeat(32),
      source: { id: source, label: labels[source] },
      skills: [
        {
          id: "skill:house-style",
          name: "house-style",
          description: "Imported house style",
          origin: "skills",
          bytes: 80,
          alreadyImported: false,
          warnings: [],
        },
      ],
      commands: source === "claude" || source === "codex"
        ? [
            {
              id: "command:user:draft",
              name: "draft",
              description: "Draft a changelog",
              origin: "user" as const,
              bytes: 40,
              alreadyImported: false,
            },
          ]
        : [],
      mcp: [],
      memories: [],
      instructions: [],
      settings: null,
      plugins: [],
      warnings: [],
    };
  }

  let pendingHarnessPreview: HarnessImportPreview | null = null;
  let skillsState: SkillInfo[] = [
    {
      name: "review-pr",
      description: "Review a pull request end to end",
      source: "claude",
      installedIn: [...ALL_SKILL_TARGETS],
      missingFrom: [],
      bytes: 4800,
      provenance: "added",
    },
    {
      name: "write-tests",
      description: "Add tests for the current change",
      source: "agents",
      installedIn: ["claude", "agents", "codex", "grok", "opencode"],
      missingFrom: ["kimi"],
      bytes: 800,
      provenance: "added",
    },
    {
      name: "local-rules",
      description: "Project-local rules",
      source: "project",
      installedIn: [],
      missingFrom: [],
      bytes: 400,
      provenance: "project",
    },
  ];

  const threadSubs: Array<(t: ThreadListPush) => void> = [];
  const selectSubs: Array<{ channel: string; cb: (id: string) => void }> = [];
  const newDraftSubs: Array<
    (payload: { prompt: string; projectId: string | null }) => void
  > = [];
  const detailSubs: Array<(d: ThreadPatch) => void> = [];
  const bootReadySubs: Array<() => void> = [];
  const stayAwakeSubs: Array<(s: StayAwakeStatus) => void> = [];
  const simulatorSubs: Array<(s: SimulatorStatus) => void> = [];
  const speechSubs: Array<(s: SpeechStatus) => void> = [];
  const simulatorMode = opts.simulator ?? "unsupported";

  const unsupportedSimulatorCaps: SimulatorCapabilitySnapshot = {
    platform: "darwin",
    supported: false,
    developerDir: "",
    xcode: { version: "0", build: "0" },
    licenseAccepted: false,
    runtimes: [],
    capabilities: {
      deviceLifecycle: false,
      screenshot: false,
      recording: false,
      stream: false,
      touch: false,
      keyboard: false,
      hardwareButtons: false,
      accessibility: false,
    },
  };
  const attachedDevices: SimulatorDeviceInfo[] = [
    {
      udid: "UDID-1",
      name: "iPhone 16",
      state: "Booted",
      runtimeIdentifier: "com.apple.CoreSimulator.SimRuntime.iOS-18-0",
      runtimeName: "iOS 18.0",
    },
  ];
  const attachedCaps: SimulatorCapabilitySnapshot = {
    platform: "darwin",
    supported: true,
    developerDir: "/Applications/Xcode.app/Contents/Developer",
    xcode: { version: "26.0", build: "17A324" },
    licenseAccepted: true,
    runtimes: [
      {
        identifier: attachedDevices[0]!.runtimeIdentifier,
        name: attachedDevices[0]!.runtimeName,
        devices: [
          {
            udid: attachedDevices[0]!.udid,
            name: attachedDevices[0]!.name,
            state: attachedDevices[0]!.state,
          },
        ],
      },
    ],
    capabilities: {
      deviceLifecycle: true,
      screenshot: true,
      recording: true,
      stream: true,
      touch: true,
      keyboard: true,
      hardwareButtons: true,
      accessibility: true,
    },
  };
  const attachedStatus: SimulatorStatus = {
    attached: true,
    state: "active",
    isOwner: true,
    generation: 1,
    deviceUdid: "UDID-1",
    bootedBySolenta: true,
    stream: "connected",
    input: "connected",
    accessibility: "connected",
  };
  const detachedStatus: SimulatorStatus = {
    attached: false,
    state: null,
    isOwner: false,
    generation: null,
    deviceUdid: null,
    bootedBySolenta: null,
    stream: "disconnected",
    input: "disconnected",
    accessibility: "disconnected",
  };
  const simulatorUnsupported = () =>
    Object.assign(new Error("iOS Simulator requires macOS"), {
      code: "unsupported_platform",
    });

  let web: WebAccessStatus = opts.webAccess ?? {
    running: false,
    lan: false,
    port: 4620,
    urls: [],
    devices: [],
    tailscale: { installed: false, loggedIn: false, host: null, serving: false, url: null },
  };

  /** Record the call, then either reject (if configured) or resolve. */
  function rec<T>(channel: string, args: unknown[], value: T): Promise<T> {
    calls.push({ channel, args });
    const err = fail[channel];
    if (err) return Promise.reject(err);
    return Promise.resolve(value);
  }

  function simMutate<T>(channel: string, args: unknown[], value: T): Promise<T> {
    calls.push({ channel, args });
    const err = fail[channel];
    if (err) return Promise.reject(err);
    if (simulatorMode !== "attached") return Promise.reject(simulatorUnsupported());
    return Promise.resolve(value);
  }

  const api = {
    app: {
      claimStarPrompt: async () => false,
      status: () =>
        rec(
          "app.status",
          [],
          opts.status ??
            ({
              spendTodayUsd: 0,
              memory: {
                running: false,
                adopted: false,
                port: null,
                entries: null,
                vectors: null,
                lastError: null,
              },
              build: { version: "0.0.0-test", sha: null, time: null, channel: null },
            } as AppStatus),
        ),
      checkUpdate: () =>
        rec(
          "app.checkUpdate",
          [],
          opts.update ??
            ({
              state: "disabled",
              channel: null,
              tag: null,
              url: null,
              error: null,
              notesBody: null,
              publishedAt: null,
            } as UpdateStatus),
        ),
      downloadUpdate: () =>
        rec("app.downloadUpdate", [], {
          state: "disabled",
          channel: null,
          tag: null,
          url: null,
          error: null,
          notesBody: null,
          publishedAt: null,
        } as UpdateStatus),
      applyUpdate: () => rec("app.applyUpdate", [], undefined),
      openRemoteConnection: (input: unknown) =>
        rec("app.openRemoteConnection", [input], {
          host: "workstation",
          remotePort: 4620,
          tokenSaved: true,
        }),
      forgetRemoteConnection: (input: unknown) =>
        rec("app.forgetRemoteConnection", [input], undefined),
      setSidebarHosts: (hosts: unknown) =>
        rec("app.setSidebarHosts", [hosts], []),
      listPeers: () => rec("app.listPeers", [], peers),
      linkPeer: (input: { link: string; label?: string }) => {
        const url = new URL(input.link).origin;
        peers = [...peers.filter((p) => p.url !== url), { key: url, url, label: input.label || new URL(url).hostname }];
        return rec("app.linkPeer", [input], peers);
      },
      unlinkPeer: (input: { key: string }) => {
        peers = peers.filter((p) => p.key !== input.key);
        return rec("app.unlinkPeer", [input], peers);
      },
      diagnosticsPreview: () =>
        rec("app.diagnosticsPreview", [], [
          "app.json",
          "providers.json",
          "settings.redacted.json",
          "errors.json",
          "secrets-status.json",
        ]),
      exportDiagnostics: () =>
        rec("app.exportDiagnostics", [], "/tmp/solenta-diagnostics.zip" as string | null),
      installRemoteSolenta: (input: unknown) =>
        rec("app.installRemoteSolenta", [input], {
          tag: "v0.25.0",
          missingLibraries: [],
          aptCommand: null,
          restartNeeded: false,
        }),
      answerSshPrompt: (input: unknown) => rec("app.answerSshPrompt", [input], undefined),
      cloudStatus: () => rec("app.cloudStatus", [], { account: { configured: false, signedIn: false }, host: null }),
      cloudLogin: () => rec("app.cloudLogin", [], { configured: false, signedIn: false }),
      cloudLogout: () => rec("app.cloudLogout", [], { revocationPending: false }),
      cloudComputers: () => rec("app.cloudComputers", [], []),
      cloudLink: () => rec("app.cloudLink", [], { configured: false, supported: false, enabled: false, computerId: "local-computer", state: "unlinked" as const, revocationPending: false }),
      cloudUnlink: (input: unknown) => rec("app.cloudUnlink", [input], { revocationPending: false }),
      cloudConnect: (input: unknown) => rec("app.cloudConnect", [input], { host: "cloud.example.com", remotePort: 443, tokenSaved: false }),
    },
    memory: {
      search: (input: unknown) => rec("memory.search", [input], [] as MemoryEntryInfo[]),
      recent: (input: unknown) => rec("memory.recent", [input], [] as MemoryEntryInfo[]),
      get: (input: unknown) =>
        rec("memory.get", [input], {
          id: "m1",
          type: "knowledge",
          title: "t",
          body: "b",
          project: null,
          importance: 3,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        } as MemoryEntryInfo),
      store: (input: unknown) => rec("memory.store", [input], { id: "m-new" }),
      update: (input: unknown) => rec("memory.update", [input], { id: "m-upd" }),
      remove: (input: unknown) => rec("memory.remove", [input], undefined),
      maintenance: (input: unknown) =>
        rec("memory.maintenance", [input], {
          queue: { open: 0, oldestAgeDays: 0, items: [] },
          autoResolved: { last7Days: 0, invalidated: 0, kept: 0, byRule: {} },
          nearDupes: [],
          agingRuns: [],
          fatConventions: [],
          trust: { agents: [], suspect: [] },
        } as MemoryMaintenanceReport),
      resolve: (input: unknown) =>
        rec("memory.resolve", [input], { ok: true, id: 0, resolution: "noop" }),
      renameScope: (input: { root: string; key: string }) =>
        rec("memory.renameScope", [input], { ...input, moved: 0 }),
    },
    settings: {
      get: () =>
        rec("settings.get", [], {
          ...settingsState,
          mcpServers: redactMcpServers(
            settingsState.mcpServers,
          ) as AppSettings["mcpServers"],
        }),
      /**
       * Honest settings.set: validate like electron/store.setSettings so
       * round-trip modal tests cannot pass against a silent merge.
       */
      set: (patch: unknown) => {
        const p = (patch ?? {}) as Partial<AppSettings>;
        const next: AppSettings = { ...settingsState };
        if (Object.prototype.hasOwnProperty.call(p, "dailyBudgetUsd")) {
          const v = p.dailyBudgetUsd;
          if (v !== null && v !== undefined) {
            if (typeof v !== "number" || !Number.isFinite(v) || !(v > 0)) {
              calls.push({ channel: "settings.set", args: [patch] });
              return Promise.reject(
                new Error("Daily budget must be a positive number or null"),
              );
            }
          }
          next.dailyBudgetUsd = v === null || v === undefined ? null : v;
        }
        if (Object.prototype.hasOwnProperty.call(p, "orchestrationBudgetUsd")) {
          const v = p.orchestrationBudgetUsd;
          if (v !== null && v !== undefined) {
            if (typeof v !== "number" || !Number.isFinite(v) || !(v > 0)) {
              calls.push({ channel: "settings.set", args: [patch] });
              return Promise.reject(
                new Error(
                  "Orchestration budget must be a positive number or null",
                ),
              );
            }
          }
          next.orchestrationBudgetUsd = v === null || v === undefined ? null : v;
        }
        if (Object.prototype.hasOwnProperty.call(p, "autoSettleAfterDays")) {
          const v = p.autoSettleAfterDays;
          if (v !== null && v !== undefined) {
            if (
              typeof v !== "number" ||
              !Number.isFinite(v) ||
              !Number.isInteger(v) ||
              !(v > 0)
            ) {
              calls.push({ channel: "settings.set", args: [patch] });
              return Promise.reject(
                new Error(
                  `Auto-settle days must be a positive integer or null (got ${String(v)})`,
                ),
              );
            }
          }
          next.autoSettleAfterDays =
            v === null || v === undefined ? null : v;
        }
        if (Object.prototype.hasOwnProperty.call(p, "mcpServers")) {
          const v = p.mcpServers;
          if (!Array.isArray(v)) {
            calls.push({ channel: "settings.set", args: [patch] });
            return Promise.reject(new Error("mcpServers must be an array"));
          }
          try {
            next.mcpServers = validateMcpServers(
              mergeMcpSettingsPatch(settingsState.mcpServers, v),
            ) as McpServerInfo[];
          } catch (err) {
            calls.push({ channel: "settings.set", args: [patch] });
            return Promise.reject(err);
          }
        }
        if (Object.prototype.hasOwnProperty.call(p, "defaultWorktree")) {
          const v = p.defaultWorktree;
          if (typeof v !== "boolean") {
            calls.push({ channel: "settings.set", args: [patch] });
            return Promise.reject(
              new Error("defaultWorktree must be a boolean"),
            );
          }
          next.defaultWorktree = v;
        }
        if (Object.prototype.hasOwnProperty.call(p, "onboardingSeen")) {
          const v = p.onboardingSeen;
          if (typeof v !== "boolean") {
            calls.push({ channel: "settings.set", args: [patch] });
            return Promise.reject(
              new Error("onboardingSeen must be a boolean"),
            );
          }
          next.onboardingSeen = v;
        }
        if (Object.prototype.hasOwnProperty.call(p, "updateChannel")) {
          const v = p.updateChannel;
          if (v !== null && v !== undefined && v !== "prod" && v !== "nightly") {
            calls.push({ channel: "settings.set", args: [patch] });
            return Promise.reject(
              new Error('updateChannel must be "prod", "nightly", or null'),
            );
          }
          next.updateChannel = v ?? null;
        }
        if (Object.prototype.hasOwnProperty.call(p, "theme")) {
          const v = p.theme;
          if (v !== "system" && v !== "light" && v !== "dark") {
            calls.push({ channel: "settings.set", args: [patch] });
            return Promise.reject(
              new Error('theme must be "system", "light", or "dark"'),
            );
          }
          next.theme = v;
        }
        if (Object.prototype.hasOwnProperty.call(p, "agentsPanelDefault")) {
          const v = p.agentsPanelDefault;
          if (v !== "closed" && v !== "open") {
            calls.push({ channel: "settings.set", args: [patch] });
            return Promise.reject(
              new Error('agentsPanelDefault must be "closed" or "open"'),
            );
          }
          next.agentsPanelDefault = v;
        }
        if (Object.prototype.hasOwnProperty.call(p, "agentsPanelRememberLast")) {
          const v = p.agentsPanelRememberLast;
          if (typeof v !== "boolean") {
            calls.push({ channel: "settings.set", args: [patch] });
            return Promise.reject(
              new Error("agentsPanelRememberLast must be a boolean"),
            );
          }
          next.agentsPanelRememberLast = v;
        }
        if (Object.prototype.hasOwnProperty.call(p, "stayAwake")) {
          const v = p.stayAwake;
          if (v !== "agent" && v !== "on" && v !== "off") {
            calls.push({ channel: "settings.set", args: [patch] });
            return Promise.reject(
              new Error('stayAwake must be "agent", "on", or "off"'),
            );
          }
          next.stayAwake = v;
        }
        if (Object.prototype.hasOwnProperty.call(p, "quotaWaitAutoResume")) {
          const v = p.quotaWaitAutoResume;
          if (typeof v !== "boolean") {
            calls.push({ channel: "settings.set", args: [patch] });
            return Promise.reject(
              new Error("quotaWaitAutoResume must be a boolean"),
            );
          }
          next.quotaWaitAutoResume = v;
        }
        if (Object.prototype.hasOwnProperty.call(p, "confirmQuitWithActiveWork")) {
          const v = p.confirmQuitWithActiveWork;
          if (typeof v !== "boolean") {
            calls.push({ channel: "settings.set", args: [patch] });
            return Promise.reject(
              new Error("confirmQuitWithActiveWork must be a boolean"),
            );
          }
          next.confirmQuitWithActiveWork = v;
        }
        if (Object.prototype.hasOwnProperty.call(p, "confirmColdClaudeResume")) {
          const v = p.confirmColdClaudeResume;
          if (typeof v !== "boolean") {
            calls.push({ channel: "settings.set", args: [patch] });
            return Promise.reject(
              new Error("confirmColdClaudeResume must be a boolean"),
            );
          }
          next.confirmColdClaudeResume = v;
        }
        if (Object.prototype.hasOwnProperty.call(p, "worktreeRoot")) {
          const v = typeof p.worktreeRoot === "string" ? p.worktreeRoot.trim() : "";
          if (v && !v.startsWith("/")) {
            calls.push({ channel: "settings.set", args: [patch] });
            return Promise.reject(
              new Error("Worktree location must be an absolute path"),
            );
          }
          next.worktreeRoot = v || null;
        }
        if (Object.prototype.hasOwnProperty.call(p, "resumeInterruptedRuns")) {
          const v = p.resumeInterruptedRuns;
          if (typeof v !== "boolean") {
            calls.push({ channel: "settings.set", args: [patch] });
            return Promise.reject(
              new Error("resumeInterruptedRuns must be a boolean"),
            );
          }
          next.resumeInterruptedRuns = v;
        }
        if (Object.prototype.hasOwnProperty.call(p, "prDiffCapLines")) {
          const v = p.prDiffCapLines;
          if (
            v !== null &&
            (typeof v !== "number" || !Number.isInteger(v) || v <= 0)
          ) {
            calls.push({ channel: "settings.set", args: [patch] });
            return Promise.reject(
              new Error("PR diff cap must be a positive integer or null"),
            );
          }
          next.prDiffCapLines = v;
        }
        if (Object.prototype.hasOwnProperty.call(p, "maxConcurrentRuns")) {
          next.maxConcurrentRuns = p.maxConcurrentRuns ?? null;
        }
        if (Object.prototype.hasOwnProperty.call(p, "agentProfiles")) {
          const v = p.agentProfiles;
          if (!Array.isArray(v)) {
            calls.push({ channel: "settings.set", args: [patch] });
            return Promise.reject(new Error("agentProfiles must be an array"));
          }
          next.agentProfiles = v;
          if (
            next.defaultOrchestratorProfileId &&
            !v.some((row) => row.id === next.defaultOrchestratorProfileId)
          ) {
            next.defaultOrchestratorProfileId = null;
          }
        }
        if (
          Object.prototype.hasOwnProperty.call(p, "defaultOrchestratorProfileId")
        ) {
          const v = p.defaultOrchestratorProfileId;
          if (v !== null && typeof v !== "string") {
            calls.push({ channel: "settings.set", args: [patch] });
            return Promise.reject(
              new Error("defaultOrchestratorProfileId must be a string or null"),
            );
          }
          const id = v != null ? v.trim() : "";
          if (
            id &&
            !(next.agentProfiles ?? []).some((row) => row.id === id)
          ) {
            calls.push({ channel: "settings.set", args: [patch] });
            return Promise.reject(
              new Error(
                "defaultOrchestratorProfileId must match an agent profile or be null",
              ),
            );
          }
          next.defaultOrchestratorProfileId = id || null;
        }
        if (Object.prototype.hasOwnProperty.call(p, "uiScale")) {
          const v = p.uiScale;
          if (typeof v !== "number" || !Number.isFinite(v)) {
            calls.push({ channel: "settings.set", args: [patch] });
            return Promise.reject(new Error("uiScale must be a number"));
          }
          const stepped = Math.round(v * 10) / 10;
          next.uiScale = Math.min(1.6, Math.max(0.8, stepped));
        }
        if (Object.prototype.hasOwnProperty.call(p, "modelPrices")) {
          const rows = Object.values(p.modelPrices ?? {});
          const bad = rows.some((row) =>
            Object.values(row).some(
              (v) => typeof v !== "number" || !Number.isFinite(v) || v < 0,
            ),
          );
          if (bad) {
            calls.push({ channel: "settings.set", args: [patch] });
            return Promise.reject(
              new Error("Model prices must be non-negative numbers"),
            );
          }
          next.modelPrices = { ...p.modelPrices };
        }
        for (const kind of ["telegram", "slack", "discord"] as const) {
          // Same write-only token contract as main's redactSettings (#1718).
          const patchRow = p[kind] as SlackSettings | undefined;
          if (!patchRow) continue;
          const { botToken, appToken, hasToken: _h, hasAppToken: _a, ...rest } = patchRow;
          const prev = next[kind] as SlackSettings | undefined;
          next[kind] = {
            enabled: false,
            allowedSenderIds: [],
            projectId: null,
            agentProfileId: null,
            ...prev,
            ...rest,
            hasToken: botToken === undefined ? Boolean(prev?.hasToken) : Boolean(botToken),
            ...(kind === "slack"
              ? { hasAppToken: appToken === undefined ? Boolean(prev?.hasAppToken) : Boolean(appToken) }
              : {}),
          };
        }
        settingsState = next;
        return rec(
          "settings.set",
          [patch],
          redactSettings({ ...settingsState }) as AppSettings,
        );
      },
      testWebhook: () =>
        rec(
          "settings.testWebhook",
          [],
          opts.testWebhook ?? { ok: true, status: 200 },
        ),
      channelStatus: () =>
        rec("settings.channelStatus", [], channelStatus),
      connectChannel: (input: { channel: ChannelKind }) => {
        if (opts.connectChannelError) {
          calls.push({ channel: "settings.connectChannel", args: [input] });
          return Promise.reject(new Error(opts.connectChannelError));
        }
        channelStatus = {
          ...channelStatus,
          [input.channel]: { state: "connected", botUsername: "solenta_test_bot", error: null },
        };
        return rec("settings.connectChannel", [input], channelStatus);
      },
      disconnectChannel: (input: { channel: ChannelKind }) => {
        channelStatus = { ...channelStatus, [input.channel]: channelOff };
        return rec("settings.disconnectChannel", [input], channelStatus);
      },
    },
    stayAwake: {
      // No real power blocker in tests: derive the honest shape from
      // settings + thread fixtures (blocking false unless overridden).
      status: () =>
        rec("stayAwake.status", [], {
          mode: settingsState.stayAwake,
          blocking: false,
          onBattery: false,
          anyWorking: threads.some((t) => t.status === "working"),
        }),
    },
    mcp: {
      resolveProposal: async () => { throw new Error("MCP proposal fixture unavailable"); },
      list: () =>
        rec(
          "mcp.list",
          [],
          redactMcpServers(settingsState.mcpServers) as McpServerDefinition[],
        ),
      save: (input: McpServerSaveInput) => {
        try {
          settingsState = {
            ...settingsState,
            mcpServers: upsertMcpServer(
              settingsState.mcpServers,
              input,
            ) as McpServerInfo[],
          };
        } catch (err) {
          calls.push({ channel: "mcp.save", args: [input] });
          return Promise.reject(err);
        }
        const saved = settingsState.mcpServers.find((s) => s.name === input.name);
        if (!saved) {
          calls.push({ channel: "mcp.save", args: [input] });
          return Promise.reject(new Error("MCP save failed"));
        }
        return rec(
          "mcp.save",
          [input],
          redactMcpServer(saved) as McpServerDefinition,
        );
      },
      remove: (input: { name: string }) => {
        settingsState = {
          ...settingsState,
          mcpServers: settingsState.mcpServers.filter(
            (s) => s.name !== input.name,
          ),
        };
        return rec("mcp.remove", [input], undefined);
      },
      setEnabled: (input: { name: string; enabled: boolean }) => {
        const existing = settingsState.mcpServers.find(
          (s) => s.name === input.name,
        );
        if (!existing) {
          calls.push({ channel: "mcp.setEnabled", args: [input] });
          return Promise.reject(new Error(`Unknown MCP server: ${input.name}`));
        }
        if (
          existing.transport === "stdio" &&
          input.enabled &&
          existing.trusted !== true
        ) {
          calls.push({ channel: "mcp.setEnabled", args: [input] });
          return Promise.reject(
            new Error("Local MCP server must be trusted to enable"),
          );
        }
        settingsState = {
          ...settingsState,
          mcpServers: settingsState.mcpServers.map((s) =>
            s.name === input.name ? { ...s, enabled: input.enabled } : s,
          ),
        };
        const saved = settingsState.mcpServers.find((s) => s.name === input.name);
        if (!saved) {
          calls.push({ channel: "mcp.setEnabled", args: [input] });
          return Promise.reject(new Error(`Unknown MCP server: ${input.name}`));
        }
        return rec(
          "mcp.setEnabled",
          [input],
          redactMcpServer(saved) as McpServerDefinition,
        );
      },
      catalog: () =>
        rec("mcp.catalog", [], devMcpCatalogRows(settingsState.mcpServers)),
      xcodeStatus: (input: { projectPath: string }) =>
        rec("mcp.xcodeStatus", [input], null),
      pairXcode: (input: { projectPath: string }) => {
        calls.push({ channel: "mcp.pairXcode", args: [input] });
        return Promise.reject(new Error("No Xcode project or Swift package in this project."));
      },
      pickImport: () => rec("mcp.pickImport", [], null),
      previewImport: (input: McpPreviewImportInput) => {
        try {
          if (input.kind === "json") {
            const parsed = parseMcpConfigDocument(input.text);
            return rec(
              "mcp.previewImport",
              [input],
              mcpPreviewFromParsed("json", "JSON", parsed),
            );
          }
          if (input.kind === "github") {
            const parsed = parseMcpConfigDocument({
              mcpServers: {
                "gh-tools": { url: "https://gh.example.com/mcp" },
              },
            });
            return rec(
              "mcp.previewImport",
              [input],
              mcpPreviewFromParsed("github", "github", parsed),
            );
          }
          const entry = DEV_MCP_CATALOG.find((e) => e.id === input.id);
          if (!entry) throw new Error("Unknown catalog item");
          const parsed = parseMcpConfigDocument([entry.definition]);
          return rec(
            "mcp.previewImport",
            [input],
            mcpPreviewFromParsed("catalog", entry.name, parsed, entry.id),
          );
        } catch (err) {
          calls.push({ channel: "mcp.previewImport", args: [input] });
          return Promise.reject(err);
        }
      },
      installImport: (input: McpInstallRequest) => {
        if (!pendingMcpImport || pendingMcpImport.previewId !== input.previewId) {
          calls.push({ channel: "mcp.installImport", args: [input] });
          return Promise.reject(new Error("Import preview is invalid"));
        }
        const selected = new Set(input.selected);
        const installed: McpServerDefinition[] = [];
        try {
          for (const row of pendingMcpImport.servers) {
            if (!selected.has(row.stored.name)) continue;
            const entry = { ...row.stored };
            if (pendingMcpImport.catalogId) {
              entry.provenance = "curated";
              entry.catalogId = pendingMcpImport.catalogId;
            } else {
              entry.provenance = "added";
            }
            if (entry.transport === "stdio") {
              const trusted =
                input.trustLocal === true || input.trustLocalCommands === true;
              if (!trusted) {
                throw new Error("Local MCP commands require explicit trust");
              }
              entry.trusted = true;
              entry.enabled = true;
            }
            settingsState = {
              ...settingsState,
              mcpServers: upsertMcpServer(
                settingsState.mcpServers,
                entry,
              ) as McpServerInfo[],
            };
            installed.push(
              redactMcpServer(entry) as unknown as McpServerDefinition,
            );
          }
        } catch (err) {
          calls.push({ channel: "mcp.installImport", args: [input] });
          return Promise.reject(err);
        }
        pendingMcpImport = null;
        return rec(
          "mcp.installImport",
          [input],
          { installed } as McpInstallResult,
        );
      },
      discardImport: (input: { previewId: string }) => {
        if (pendingMcpImport?.previewId === input.previewId) pendingMcpImport = null;
        return rec("mcp.discardImport", [input], undefined);
      },
      oauthConnect: (input: { name: string }) => {
        const next = settingsState.mcpServers.map((s) =>
          s.name === input.name && s.transport !== "stdio"
            ? { ...s, oauth: { accessToken: "fake", refreshToken: "fake", expiresAt: Date.now() + 3_600_000 } }
            : s,
        ) as McpServerInfo[];
        settingsState = { ...settingsState, mcpServers: next };
        const saved = next.find((s) => s.name === input.name);
        if (!saved) {
          calls.push({ channel: "mcp.oauthConnect", args: [input] });
          return Promise.reject(new Error(`Unknown MCP server: ${input.name}`));
        }
        return rec("mcp.oauthConnect", [input], redactMcpServer(saved) as McpServerDefinition);
      },
      listTools: (input: { name: string }) =>
        rec("mcp.listTools", [input], { tools: devMcpTools(input.name) }),
      setToolRule: (input: { name: string; tool: string; action: "allow" | "ask" | "deny" | null }) => {
        const next = settingsState.mcpServers.map((s) =>
          s.name === input.name ? withToolRule(s, input.tool, input.action) : s,
        ) as McpServerInfo[];
        settingsState = { ...settingsState, mcpServers: next };
        const saved = next.find((s) => s.name === input.name);
        return rec("mcp.setToolRule", [input], redactMcpServer(saved) as McpServerDefinition);
      },
      oauthCancel: (input: { name: string }) =>
        rec("mcp.oauthCancel", [input], { cancelled: false }),
      oauthDisconnect: (input: { name: string }) => {
        const next = settingsState.mcpServers.map((s) => {
          if (s.name !== input.name) return s;
          const { oauth: _drop, ...rest } = s as McpServerInfo & { oauth?: unknown };
          return rest;
        }) as McpServerInfo[];
        settingsState = { ...settingsState, mcpServers: next };
        const saved = next.find((s) => s.name === input.name);
        return rec("mcp.oauthDisconnect", [input], redactMcpServer(saved) as McpServerDefinition);
      },
    },
    skills: {
      list: (input: unknown) =>
        rec(
          "skills.list",
          [input],
          skillsState.map((s) => ({
            ...s,
            installedIn: [...s.installedIn],
            missingFrom: [...s.missingFrom],
          })),
        ),
      add: (input: unknown) => {
        const w = input as {
          name: string;
          description: string;
          body: string;
        };
        if (!/^[a-z0-9-]+$/.test(w.name)) {
          calls.push({ channel: "skills.add", args: [input] });
          return Promise.reject(
            new Error("Skill name must be lowercase letters, digits, dashes"),
          );
        }
        const installedIn = [...ALL_SKILL_TARGETS];
        skillsState = [
          ...skillsState.filter(
            (s) => !(s.name === w.name && s.source !== "project"),
          ),
          {
            name: w.name,
            description: w.description,
            source: "claude",
            installedIn,
            missingFrom: [],
            bytes: skillMdBytes(w.name, w.description, w.body),
            provenance: "added",
          },
        ];
        return rec("skills.add", [input], {
          name: w.name,
          installedIn: [...installedIn],
        });
      },
      remove: (input: unknown) => {
        const r = input as { name: string };
        skillsState = skillsState.filter(
          (s) => !(s.name === r.name && s.source !== "project"),
        );
        return rec("skills.remove", [input], undefined);
      },
      sync: () => {
        const names: string[] = [];
        let copied = 0;
        skillsState = skillsState.map((s) => {
          if (s.source === "project" || s.missingFrom.length === 0) {
            return {
              ...s,
              installedIn: [...s.installedIn],
              missingFrom: [...s.missingFrom],
            };
          }
          copied += 1;
          names.push(s.name);
          return {
            ...s,
            installedIn: [...s.installedIn, ...s.missingFrom],
            missingFrom: [],
          };
        });
        return rec("skills.sync", [], { copied, skills: names });
      },
      commands: (input: unknown) => {
        const rows: CliSlashCommand[] = skillsState
          .filter((s) => s.source !== "project")
          .map((s) => ({
            name: `/${s.name}`,
            hint: s.description,
            kind: "insert" as const,
          }));
        return rec("skills.commands", [input], rows);
      },
      catalog: () => {
        const rows: SkillCatalogEntry[] = [
          {
            id: "ponytail",
            name: "Ponytail",
            description:
              "Lazy senior dev mode. Forces the simplest, shortest solution that actually works.",
            publisher: "Dietrich Gebert",
            sourceUrl: "https://github.com/DietrichGebert/ponytail",
            homepage: "https://github.com/DietrichGebert/ponytail",
            installed: skillsState.some(
              (s) =>
                s.provenance === "curated" && s.origin?.catalogId === "ponytail",
            ),
          },
        ];
        return rec("skills.catalog", [], rows);
      },
      pickImport: () => {
        pendingSkillImport = { kind: "local" };
        return rec("skills.pickImport", [], null);
      },
      previewImport: (input: SkillPreviewImportInput) => {
        pendingSkillImport =
          input.kind === "catalog"
            ? { kind: "catalog", catalogId: input.id }
            : { kind: "github" };
        const preview: SkillImportPreview = {
          previewId: "0".repeat(32),
          source: {
            kind: input.kind,
            label: input.kind === "catalog" ? "Ponytail" : "github",
          },
          skills: [
            {
              name: "review-pr",
              description: "Fake preview skill",
              files: ["SKILL.md"],
              bytes: 80,
              warnings: [],
              collision: skillsState.some((s) => s.name === "review-pr"),
            },
          ],
          plugins:
            input.kind === "catalog" ? ponytailPluginPreviewExtras() : [],
        };
        return rec("skills.previewImport", [input], preview);
      },
      installImport: (input: SkillInstallRequest) => {
        const installedIn = [...ALL_SKILL_TARGETS];
        const curated =
          pendingSkillImport?.kind === "catalog" &&
          Boolean(pendingSkillImport.catalogId);
        for (const name of input.selected) {
          skillsState = [
            ...skillsState.filter(
              (s) => !(s.name === name && s.source !== "project"),
            ),
            {
              name,
              description: name,
              source: "claude",
              installedIn,
              missingFrom: [],
              bytes: 80,
              provenance: curated ? "curated" : "added",
              origin: curated
                ? { catalogId: pendingSkillImport?.catalogId }
                : undefined,
            },
          ];
        }
        return rec("skills.installImport", [input], {
          installed: input.selected.map((name) => ({
            name,
            installedIn: [...installedIn],
          })),
          plugins:
            pendingSkillImport?.kind === "catalog" &&
            pendingSkillImport.catalogId === "ponytail"
              ? ponytailPluginInstallResults(input.trustPluginCode === true)
              : [],
        } satisfies SkillInstallResult);
      },
      discardImport: (input: { previewId: string }) =>
        rec("skills.discardImport", [input], undefined),
    },
    harness: {
      detectSources: () =>
        rec("harness.detectSources", [], [
          { id: "claude" as const, label: "Claude Code", present: true },
          { id: "cursor" as const, label: "Cursor", present: false },
          { id: "codex" as const, label: "Codex", present: false },
        ]),
      previewImport: (input: { source: HarnessSourceId; projectPath?: string }) => {
        pendingHarnessPreview = cannedHarnessPreview(input.source);
        return rec("harness.previewImport", [input], pendingHarnessPreview);
      },
      installImport: (input: HarnessInstallRequest) => {
        if (
          !pendingHarnessPreview ||
          pendingHarnessPreview.previewId !== input.previewId
        ) {
          calls.push({ channel: "harness.installImport", args: [input] });
          return Promise.reject(new Error("Import preview is invalid"));
        }
        const installedIn = [...ALL_SKILL_TARGETS];
        const skills: HarnessInstallResult["skills"] = [];
        const commands: HarnessInstallResult["commands"] = [];
        for (const id of input.selected) {
          if (id.startsWith("command:")) {
            commands.push({
              name: id.replace(/^command:(?:user|project|plugin):/, ""),
              status: "installed",
            });
            continue;
          }
          if (!id.startsWith("skill:")) continue;
          const name = id.slice("skill:".length);
          skillsState = [
            ...skillsState.filter(
              (s) => !(s.name === name && s.source !== "project"),
            ),
            {
              name,
              description: name,
              source: "claude",
              installedIn,
              missingFrom: [],
              bytes: 80,
              provenance: "added",
            },
          ];
          skills.push({ name, status: "installed" });
        }
        pendingHarnessPreview = null;
        return rec("harness.installImport", [input], {
          skills,
          commands,
          mcp: [],
          memories: [],
          instructions: [],
          settings: null,
          plugins: [],
        } satisfies HarnessInstallResult);
      },
      discardImport: (input: { previewId: string }) => {
        if (pendingHarnessPreview?.previewId === input.previewId) {
          pendingHarnessPreview = null;
        }
        return rec("harness.discardImport", [input], undefined);
      },
    },
    providers: {
      list: (input?: { threadId?: string }) => rec("providers.list", input ? [input] : [], providers),
      fetchModels: (input: { provider: string }) =>
        rec("providers.fetchModels", [input], opts.fetchedModels ?? []),
      detectLocal: (input?: { ollamaUrl?: string | null; lmstudioUrl?: string | null }) =>
        rec("providers.detectLocal", [input], opts.localServers ?? []),
    },
    sourceControl: {
      discover: (input?: { rescan?: boolean }) =>
        rec("sourceControl.discover", [input], {
          sourceControlProviders: [
            {
              kind: "github",
              label: "GitHub",
              status: "available",
              installHint: "gh auth login",
              version: "2.97.0",
              auth: { status: "authenticated", detail: "dev" },
            },
            {
              kind: "gitlab",
              label: "GitLab",
              status: "missing",
              installHint: "brew install glab",
              version: null,
              auth: {
                status: "unauthenticated",
                detail: "GitLab CLI (glab) is not installed.",
              },
            },
            {
              kind: "bitbucket",
              label: "Bitbucket",
              status: "available",
              installHint:
                'export SOLENTA_BITBUCKET_ACCESS_TOKEN="your-access-token"',
              version: null,
              auth: {
                status: "unauthenticated",
                detail: "Set SOLENTA_BITBUCKET_ACCESS_TOKEN.",
              },
            },
            {
              kind: "azure-devops",
              label: "Azure DevOps",
              status: "missing",
              installHint: "brew install azure-cli",
              version: null,
              auth: {
                status: "unauthenticated",
                detail: "Azure CLI (az) is not installed.",
              },
            },
          ],
          probedAt: 1,
        } satisfies SourceControlDiscovery),
    },
    workflows: {
      list: () => rec("workflows.list", [], workflows),
      save: (t: unknown) =>
        rec("workflows.save", [t], {
          id: "w-new",
          builtin: false,
          ...(t as object),
        } as WorkflowTemplateInfo),
      remove: (input: unknown) => rec("workflows.remove", [input], undefined),
      exportToRepo: (input: unknown) =>
        rec("workflows.exportToRepo", [input], {
          written: true,
          path: "/repo/WORKFLOW.md",
        }),
    },
    automations: {
      list: () =>
        rec("automations.list", [], automations.map((a) => ({ ...a }))),
      add: (input: unknown) => {
        const created = {
          id: "auto-new",
          model: null,
          hour: null,
          enabled: true,
          lastRunAt: null,
          nextRunAt: Date.now() + 3600_000,
          lastError: null,
          scope: "private" as const,
          ...(input as object),
        } as AutomationInfo;
        automations = [...automations, created];
        return rec("automations.add", [input], created);
      },
      update: (input: unknown) => {
        const patch = input as Partial<AutomationInfo> & { id: string };
        const existing = automations.find((a) => a.id === patch.id);
        const updated = { ...(existing ?? {}), ...patch } as AutomationInfo;
        automations = existing
          ? automations.map((a) => (a.id === patch.id ? updated : a))
          : automations;
        return rec("automations.update", [input], updated);
      },
      remove: (input: unknown) => {
        const id = String((input as { id?: string } | null)?.id ?? "");
        automations = automations.filter((a) => a.id !== id);
        return rec("automations.remove", [input], undefined);
      },
      trustFile: (input: unknown) =>
        rec("automations.trustFile", [input], undefined),
      runNow: (input: unknown) => {
        const id = String((input as { id?: string } | null)?.id ?? "");
        const existing = automations.find((a) => a.id === id);
        const updated = existing
          ? { ...existing, lastRunAt: Date.now() }
          : ({ id } as AutomationInfo);
        if (existing) {
          automations = automations.map((a) => (a.id === id ? updated : a));
        }
        return rec("automations.runNow", [input], updated);
      },
      listRuns: (input: unknown) => {
        const id = String((input as { id?: string } | null)?.id ?? "");
        const existing = automations.find((a) => a.id === id);
        if (!existing) {
          throw new Error(`Unknown automation: ${id}`);
        }
        const listed = automationRuns[id] ?? {
          automationId: id,
          runs: [],
          retentionLimitReached: false,
        };
        return rec("automations.listRuns", [input], listed);
      },
    },
    projects: {
      list: () => rec("projects.list", [], projects.map((p) => ({ ...p }))),
      add: (path: string, opts?: { remoteHost?: string; remotePath?: string }) => {
        const host = opts?.remoteHost?.trim() || "";
        const existing = host
          ? projects.find(
              (p) =>
                (p.remoteHost || "") === host &&
                (p.remotePath || "") === (opts?.remotePath || ""),
            )
          : projects.find((p) => p.path === path);
        const created =
          existing ??
          project({
            path: path || opts?.remotePath || "/tmp/repo",
            remoteHost: opts?.remoteHost,
            remotePath: opts?.remotePath,
          });
        return rec(
          "projects.add",
          opts ? [path, opts] : [path],
          created,
        );
      },
      addViaDialog: () => rec("projects.addViaDialog", [], project()),
      create: (input: { name: string; parentDir: string }) => {
        const name = input.name.trim();
        const created = project({
          name,
          slug: name,
          path: `${input.parentDir.trim().replace(/\/+$/, "")}/${name}`,
        });
        return rec("projects.create", [input], created);
      },
      clone: (input: { url: string; parentDir: string; name?: string }) => {
        const name =
          input.name?.trim() ||
          input.url.replace(/\/+$/, "").split(/[/:]/).pop()?.replace(/\.git$/, "") ||
          "repo";
        const cloned = project({
          name,
          slug: name,
          path: `${input.parentDir.trim().replace(/\/+$/, "")}/${name}`,
        });
        return rec("projects.clone", [input], cloned);
      },
      cancelClone: (input: { cloneId: string }) =>
        rec("projects.cancelClone", [input], undefined),
      discoverRecent: () =>
        rec("projects.discoverRecent", [], opts.recentRepos ?? ([] as RecentRepoGroup[])),
      discoverHistory: () =>
        rec("projects.discoverHistory", [], opts.historyProjects ?? ([] as HistoryProject[])),
      ensureScratch: () => {
        let found = projects.find((p) => p.scratch === true);
        if (!found) {
          found = project({
            id: "p-scratch",
            name: "Scratch",
            slug: "Scratch",
            path: "/tmp/solenta-data/scratch",
            scratch: true,
          });
          projects.push(found);
        }
        return rec("projects.ensureScratch", [], found);
      },
      pickDirectory: () =>
        rec("projects.pickDirectory", [], null as string | null),
      pickIcon: (input: { projectId: string }) =>
        rec(
          "projects.pickIcon",
          [input],
          null as { iconPath: string; iconUrl: string | null } | null,
        ),
      resolveIcon: (input: { projectId: string; iconPath?: string | null }) => {
        const found = projects.find((p) => p.id === input.projectId);
        const override =
          input.iconPath === undefined ? found?.iconPath : input.iconPath;
        const iconUrl =
          override && found?.iconUrl && override === found.iconPath
            ? found.iconUrl
            : found?.iconUrl ?? null;
        return rec("projects.resolveIcon", [input], {
          iconUrl: override === null ? null : iconUrl,
        });
      },
      update: (input: {
        projectId: string;
        name?: string;
        remoteHost?: string;
        remotePath?: string;
        spaceId?: string;
        iconPath?: string | null;
        setupCommand?: string | null;
        quickActions?: ProjectInfo["quickActions"];
        threadDefaults?: ProjectInfo["threadDefaults"] | null;
        defaultWorktree?: boolean | null;
      }) => {
        const found = projects.find((p) => p.id === input.projectId);
        const updated = found ? { ...found } : project();
        if (typeof input.name === "string" && input.name.trim()) {
          updated.name = input.name.trim();
        }
        if (typeof input.spaceId === "string") {
          const spaceId = input.spaceId.trim();
          if (spaceId) updated.spaceId = spaceId;
          else delete updated.spaceId;
        }
        const host = input.remoteHost?.trim() ?? "";
        if (host) {
          updated.remoteHost = host;
          updated.remotePath = input.remotePath?.trim() ?? "";
        } else if (
          input.remoteHost !== undefined ||
          input.remotePath !== undefined
        ) {
          delete updated.remoteHost;
          delete updated.remotePath;
        }
        if (Object.prototype.hasOwnProperty.call(input, "iconPath")) {
          if (input.iconPath) {
            updated.iconPath = input.iconPath;
          } else {
            delete updated.iconPath;
            delete updated.iconUrl;
          }
        }
        if (Object.prototype.hasOwnProperty.call(input, "setupCommand")) {
          const cmd = input.setupCommand?.trim() || "";
          if (cmd) updated.setupCommand = cmd;
          else delete updated.setupCommand;
        }
        if (Object.prototype.hasOwnProperty.call(input, "quickActions")) {
          const rows = Array.isArray(input.quickActions)
            ? input.quickActions.filter((a) => a && a.name && a.command)
            : [];
          if (rows.length) updated.quickActions = rows;
          else delete updated.quickActions;
        }
        if (Object.prototype.hasOwnProperty.call(input, "threadDefaults")) {
          if (input.threadDefaults) updated.threadDefaults = input.threadDefaults;
          else delete updated.threadDefaults;
        }
        if (input.defaultWorktree === true || input.defaultWorktree === false) {
          updated.defaultWorktree = input.defaultWorktree;
        } else if (
          Object.prototype.hasOwnProperty.call(input, "defaultWorktree")
        ) {
          delete updated.defaultWorktree;
        }
        return rec("projects.update", [input], updated).then((v) => {
          if (found) {
            projects = projects.map((p) => (p.id === updated.id ? updated : p));
          }
          return v;
        });
      },
      remove: (input: unknown) => {
        const projectId = String(
          (input as { projectId?: string } | null)?.projectId ?? "",
        );
        return rec("projects.remove", [input], undefined).then((v) => {
          // Mutate so a post-remove list() reflects the drop (useCoder
          // re-lists projects + threads after remove).
          projects = projects.filter((p) => p.id !== projectId);
          threads = threads.filter((t) => t.projectId !== projectId);
          return v;
        });
      },
      codeMap: (input: { projectId: string }) =>
        rec("projects.codeMap", [input], {
          projectId: input.projectId,
          updatedAt: Date.now() - 5 * 60_000,
          fileCount: 2,
          symbolCount: 4,
          headSha: "abc1234",
          defaultBranch: "main",
          modules: [
            {
              name: "src",
              fileCount: 2,
              symbolCount: 4,
              hot: [{ path: "src/App.tsx", symbols: ["App"], rank: 3 }],
            },
          ],
          dependencies: ["react"],
        }),
      lintAgentConfig: (input: { projectId: string }) =>
        rec("projects.lintAgentConfig", [input], {
          projectId: input.projectId,
          files: [],
          score: 0,
          grade: "F",
          memory: { considered: 0, covered: 0, missing: [] },
          issues: [],
          recommendations: [],
        }),
      previewAgentConfig: (input: { projectId: string; targets?: string[] }) =>
        rec("projects.previewAgentConfig", [input], {
          projectId: input.projectId,
          files: [
            {
              path: "AGENTS.md",
              content: "# preview\n",
              exists: false,
            },
          ],
        }),
      writeAgentConfig: (input: { projectId: string; targets?: string[] }) =>
        rec("projects.writeAgentConfig", [input], {
          projectId: input.projectId,
          written: ["AGENTS.md"],
        }),
      fusionPlan: (input: { projectId: string }) =>
        rec("projects.fusionPlan", [input], {
          projectId: input.projectId,
          files: [],
          agreed: [],
          conflicts: [],
          diffs: [],
          status: { synced: false, syncedAt: null },
        }),
      fusionSync: (input: { projectId: string; paths: string[] }) =>
        rec("projects.fusionSync", [input], {
          projectId: input.projectId,
          written: input.paths,
          status: { synced: true, syncedAt: 0 },
        }),
      moveConfigToRepo: (input: { projectId: string }) =>
        rec("projects.moveConfigToRepo", [input], {
          threadId: "t-migrate",
          prUrl: "https://github.com/o/r/pull/9",
          prNumber: 9,
        }),
    },
    spaces: {
      list: () => rec("spaces.list", [], spaces.map((s) => ({ ...s }))),
      add: (input: { name: string }) => {
        const created = space({
          id: `s-new-${nextSpaceId++}`,
          name: input.name.trim(),
        });
        return rec("spaces.add", [input], created).then((v) => {
          spaces = [...spaces, created];
          return v;
        });
      },
      update: (input: { id: string; name: string }) => {
        const found = spaces.find((s) => s.id === input.id);
        const updated = { ...(found ?? space({ id: input.id })), name: input.name.trim() };
        return rec("spaces.update", [input], updated).then((v) => {
          spaces = spaces.map((s) => (s.id === updated.id ? updated : s));
          return v;
        });
      },
      remove: (input: { id: string }) =>
        rec("spaces.remove", [input], undefined).then((v) => {
          spaces = spaces.filter((s) => s.id !== input.id);
          projects = projects.map((p) =>
            p.spaceId === input.id ? (({ spaceId, ...rest }) => rest)(p) : p,
          );
          return v;
        }),
    },
    threads: {
      list: () => rec("threads.list", [], threads.map((t) => ({ ...t }))),
      exportReport: (input: { threadId: string }) =>
        rec("threads.exportReport", [input], `/tmp/${input.threadId}-report.html`),
      exportReportMarkdown: (input: { threadId: string }) =>
        rec("threads.exportReportMarkdown", [input], `/tmp/${input.threadId}-report.md`),
      /** Mirror electron services.threadSummaries (team view). */
      summaries: (input?: ThreadSummariesInput) =>
        rec(
          "threads.summaries",
          [input],
          threads
            .filter((t) => !input?.projectId || t.projectId === input.projectId)
            .filter((t) => !input?.threadIds || input.threadIds.includes(t.id))
            .map((t): ThreadSummaryInfo => {
            const msgs = details[t.id]?.messages ?? [];
            let last: (typeof msgs)[number] | null = null;
            for (let i = msgs.length - 1; i >= 0; i--) {
              const m = msgs[i];
              if (m && m.role === "assistant" && m.text.trim() !== "") {
                last = m;
                break;
              }
            }
            return {
              id: t.id,
              title: t.title,
              provider: t.provider,
              status: t.status,
              handoffFrom: t.handoffFrom ?? null,
              ...(t.orchWorker === true ? { orchWorker: true as const } : {}),
              projectId: t.projectId,
              lastActivity: last
                ? {
                    text: last.text.split(/\r?\n/, 1)[0].trim(),
                    at: last.createdAt || t.updatedAt,
                  }
                : null,
            };
          }),
        ),
      crewTasks: (input: { threadId: string }) =>
        rec(
          "threads.crewTasks",
          [input],
          {
            rootThreadId: input.threadId,
            tasks: [] as CrewTaskView[],
          },
        ),
      crewIntegration: (input: { threadId: string }) =>
        rec(
          "threads.crewIntegration",
          [input],
          {
            leadThreadId: input.threadId,
            leadBranch: null,
            leadWorktreePath: null,
            missingLeadWorktree: true,
            finalTarget: "main",
            finalAction: "merge" as const,
            combinedFiles: [],
            leadHeadSha: null,
            leadVerify: null,
            verifyStale: false,
            landed: false,
            workers: [],
            receipts: [],
          } as CrewIntegration,
        ),
      search: (input: unknown) => rec("threads.search", [input], { threads: [] as ThreadInfo[], truncated: false }),
      searchMessages: (input: unknown) =>
        rec("threads.searchMessages", [input], {
          hits: [] as ThreadSearchMessagesHit[],
          truncated: false,
        }),
      create: (input: unknown) => {
        const createdAt = Date.now();
        const wantWorktree =
          typeof input === "object" &&
          input !== null &&
          (input as { worktree?: boolean }).worktree === true;
        const wantTeach =
          typeof input === "object" &&
          input !== null &&
          (input as { teach?: boolean }).teach === true;
        const wantAsk =
          typeof input === "object" &&
          input !== null &&
          (input as { ask?: boolean }).ask === true;
        const issueNumber =
          typeof input === "object" &&
          input !== null &&
          typeof (input as { issueNumber?: unknown }).issueNumber === "number"
            ? (input as { issueNumber: number }).issueNumber
            : null;
        const baseBranch =
          typeof input === "object" &&
          input !== null &&
          typeof (input as { baseBranch?: unknown }).baseBranch === "string"
            ? (input as { baseBranch: string }).baseBranch
            : null;
        // Match production createThread: a brand-new thread is visited at birth.
        const t = thread({
          id: "t-new",
          createdAt,
          updatedAt: createdAt,
          lastVisitedAt: createdAt,
          issueNumber,
          baseBranch,
          // Mirror the threads:create worktree flag (electron ipc.js): the
          // thread starts on the placeholder branch in its own worktree.
          ...(wantWorktree
            ? {
                branch: "coder/new-thread-t-new",
                worktreePath: "/fake/worktrees/t-new",
              }
            : {}),
          ...(wantTeach
            ? { teach: { autonomy: "hint" as const, reviewsPassed: 0 } }
            : {}),
          ...(wantAsk ? { ask: true } : {}),
          ...(typeof input === "object" &&
          input !== null &&
          typeof (input as { baseBranch?: unknown }).baseBranch === "string"
            ? { baseBranch: (input as { baseBranch: string }).baseBranch }
            : {}),
        });
        threads = [t, ...threads.filter((x) => x.id !== t.id)];
        return rec("threads.create", [input], t);
      },
      listCliSessions: (input?: unknown) =>
        rec("threads.listCliSessions", input == null ? [] : [input], []),
      importCliSession: (input: unknown) => {
        const i = input as {
          sessionId: string;
          projectId: string;
          provider?: "codex" | "grok" | "claude" | "cursor" | "opencode" | "kimi" | "muse";
        };
        const createdAt = Date.now();
        const t = thread({
          id: `t-cli-${i.sessionId}`,
          projectId: i.projectId,
          provider:
            i.provider === "grok" ||
            i.provider === "claude" ||
            i.provider === "cursor" ||
            i.provider === "opencode" ||
            i.provider === "kimi" ||
            i.provider === "muse"
              ? i.provider
              : "codex",
          sessionId: i.sessionId,
          createdAt,
          updatedAt: createdAt,
          lastVisitedAt: createdAt,
        });
        threads = [t, ...threads.filter((x) => x.id !== t.id)];
        return rec("threads.importCliSession", [input], t);
      },
      /**
       * Production stamps lastVisitedAt inside threads.get (select = visit)
       * without bumping updatedAt. Keep this fake honest so renderer tests
       * that select-and-clear-unread do not pass against a silent no-op.
       * Round-37 lesson: a fake that drifts from reality ships green and broken.
       */
      get: (id: string, opts?: { limit?: number; before?: string }) => {
        const stamp = Date.now();
        const existing = threads.find((t) => t.id === id);
        if (existing) {
          // Visiting is not activity: lastVisitedAt only, never updatedAt.
          const stampedRow: ThreadInfo = {
            ...existing,
            lastVisitedAt: stamp,
          };
          threads = threads.map((t) => (t.id === id ? stampedRow : t));
          const base = details[id] ?? detail({ thread: stampedRow });
          const stampedDetail: ThreadDetail = {
            ...base,
            thread: { ...base.thread, ...stampedRow, lastVisitedAt: stamp },
          };
          details[id] = stampedDetail;
          return rec("threads.get", [id, opts], pagedDetail(stampedDetail, opts));
        }
        const fallback = details[id] ?? detail({ thread: thread({ id, lastVisitedAt: stamp }) });
        const stampedFallback: ThreadDetail = {
          ...fallback,
          thread: { ...fallback.thread, lastVisitedAt: stamp },
        };
        return rec("threads.get", [id, opts], pagedDetail(stampedFallback, opts));
      },
      /**
       * Sibling load for the divergence compare (issue #393). Same payload
       * as get, but visiting is not implied — lastVisitedAt stays put.
       */
      peek: (id: string, opts?: { limit?: number; before?: string }) => {
        const existing = threads.find((t) => t.id === id);
        const base =
          details[id] ??
          detail({ thread: existing ?? thread({ id }) });
        const row = existing
          ? { ...base.thread, ...existing }
          : { ...base.thread };
        const peeked: ThreadDetail = { ...base, thread: row };
        details[id] = peeked;
        return rec("threads.peek", [id, opts], pagedDetail(peeked, opts));
      },
      /** "Load older" page (#1786): slices the canonical full history held in `details`. */
      getOlderMessages: (input: {
        threadId: string;
        before: string;
        limit?: number;
      }) => {
        const base = details[input.threadId] ?? detail();
        const page = pageMessages(base.messages, {
          limit: input.limit,
          before: input.before,
        });
        return rec("threads.getOlderMessages", [input], {
          messages: page.messages,
          hasOlderMessages: page.hasOlderMessages,
          totalMessageCount: page.totalMessageCount,
        });
      },
      setPermissionMode: (input: unknown) =>
        rec("threads.setPermissionMode", [input], thread()),
      applyAgentProfile: (input: unknown) =>
        rec("threads.applyAgentProfile", [input], thread()),
      restartAgentSession: (input: unknown) =>
        rec("threads.restartAgentSession", [input], undefined),
      setArchived: (input: unknown) => {
        const i = input as { threadId: string; archived: boolean };
        return rec(
          "threads.setArchived",
          [input],
          thread({ id: i.threadId, archived: i.archived }),
        );
      },
      setSettled: (input: unknown) => {
        const i = input as {
          threadId: string;
          override: "settled" | "active" | null;
        };
        const existing = threads.find((t) => t.id === i.threadId);
        // Mutual exclusion (contract): setSettled("settled") clears the pin
        // and unsnoozes immediately so the row leaves the snoozed shelf.
        const next: ThreadInfo = {
          ...(existing ?? thread({ id: i.threadId })),
          settledOverride: i.override,
          settledAt: i.override ? Date.now() : null,
          pinnedAt:
            i.override === "settled"
              ? null
              : (existing?.pinnedAt ?? null),
          snoozedUntil:
            i.override === "settled" ? null : (existing?.snoozedUntil ?? null),
          snoozedAt:
            i.override === "settled" ? null : (existing?.snoozedAt ?? null),
        };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return rec("threads.setSettled", [input], next);
      },
      /**
       * Honest pin (round 44). Pinning clears a "settled" override; never
       * bumps updatedAt. Round-37/43 lesson: fakes that drift ship green+broken.
       */
      setPinned: (input: unknown) => {
        const i = input as { threadId: string; pinned: boolean };
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return rec(
            "threads.setPinned",
            [input],
            thread({
              id: i.threadId,
              pinnedAt: i.pinned ? Date.now() : null,
            }),
          );
        }
        const now = Date.now();
        const next: ThreadInfo = {
          ...existing,
          pinnedAt: i.pinned ? now : null,
          // Mutual exclusion: pin clears a settled override, not "active".
          settledOverride:
            i.pinned && existing.settledOverride === "settled"
              ? null
              : existing.settledOverride,
          settledAt:
            i.pinned && existing.settledOverride === "settled"
              ? null
              : existing.settledAt,
          // Never bump updatedAt — pin is bookkeeping.
        };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return rec("threads.setPinned", [input], next);
      },
      /**
       * Honest manual reorder (#1769). Plain field write, same shape as
       * setPinned; the ordering math lives in src/threadOrder.ts.
       */
      setSortKey: (input: unknown) => {
        const i = input as { threadId: string; sortKey: number | null };
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return rec(
            "threads.setSortKey",
            [input],
            thread({ id: i.threadId, sortKey: i.sortKey }),
          );
        }
        const next: ThreadInfo = { ...existing, sortKey: i.sortKey };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return rec("threads.setSortKey", [input], next);
      },
      /**
       * Honest type-ahead queue (issue #137). prompt === null clears; a
       * non-null prompt appends, unless replace overwrites (issue #364).
       * Never bumps updatedAt.
       */
      setQueued: (input: unknown) => {
        const i = input as {
          threadId: string;
          prompt: string | null;
          attachments?: AttachmentInfo[];
          replace?: boolean;
          items?: string[];
          itemAttachments?: AttachmentInfo[][];
        };
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          calls.push({ channel: "threads.setQueued", args: [input] });
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        let queued: ThreadInfo["queued"] = null;
        if (i.prompt !== null && i.replace === true) {
          const items =
            i.items && i.items.length ? i.items.map(String) : [i.prompt];
          queued = queuedRow(items, queuedItemFiles(i, items.length));
        } else if (i.prompt !== null) {
          const prev = existing.queued;
          const prevItems = prev?.items
            ? prev.items.map(String)
            : prev?.prompt != null
              ? prev.prompt.split("\n\n")
              : [];
          queued = queuedRow(
            [...prevItems, i.prompt],
            [...queuedItemFiles(prev, prevItems.length), i.attachments ?? []],
          );
        }
        const next: ThreadInfo = { ...existing, queued };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return rec("threads.setQueued", [input], next);
      },
      /**
       * Honest snooze. Rejects non-future until; stamps snoozedAt = now.
       * Does NOT clear pin (suspends). Never bumps updatedAt.
       */
      setSnoozed: (input: unknown) => {
        const i = input as { threadId: string; until: number | null };
        const existing = threads.find((t) => t.id === i.threadId);
        const now = Date.now();
        calls.push({ channel: "threads.setSnoozed", args: [input] });
        if (i.until != null) {
          if (!Number.isFinite(i.until) || i.until <= now) {
            return Promise.reject(
              new Error(
                `Snooze until must be strictly in the future (got ${i.until})`,
              ),
            );
          }
        }
        const base = existing ?? thread({ id: i.threadId });
        const next: ThreadInfo = {
          ...base,
          snoozedUntil: i.until,
          snoozedAt: i.until == null ? null : now,
        };
        if (existing) {
          threads = threads.map((t) => (t.id === i.threadId ? next : t));
        } else {
          threads = [next, ...threads];
        }
        return Promise.resolve(next);
      },
      /**
       * Honest tags (issue #789). Same normalization as services.setTags:
       * trim, lowercase, dedupe, caps. Rejects an unknown thread.
       */
      setTags: (input: unknown) => {
        const i = input as { threadId: string; tags: string[] };
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          calls.push({ channel: "threads.setTags", args: [input] });
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        const seen = new Set<string>();
        const clean: string[] = [];
        for (const raw of i.tags ?? []) {
          const tag = String(raw ?? "").trim().toLowerCase().slice(0, 24);
          if (!tag || seen.has(tag)) continue;
          seen.add(tag);
          clean.push(tag);
          if (clean.length >= 12) break;
        }
        const next: ThreadInfo = { ...existing, tags: clean };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return rec("threads.setTags", [input], next);
      },
      /**
       * Honest recategorize (issue #737). Same-project no-op. Worktree and
       * active runs reject. Permitted moves drop cwd/session and git/GitHub
       * bindings; pendingWorktree retargets.
       */
      setThreadProject: (input: unknown) => {
        const i = input as { threadId: string; projectId: string };
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          calls.push({ channel: "threads.setThreadProject", args: [input] });
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        const id = i.projectId != null ? String(i.projectId) : "";
        if (!id) {
          calls.push({ channel: "threads.setThreadProject", args: [input] });
          return Promise.reject(new Error("projectId is required"));
        }
        const dest = projects.find((p) => p.id === id);
        if (!dest) {
          calls.push({ channel: "threads.setThreadProject", args: [input] });
          return Promise.reject(new Error(`Unknown project: ${id}`));
        }
        if (existing.projectId === id) {
          return rec("threads.setThreadProject", [input], existing);
        }
        if (existing.worktreePath) {
          calls.push({ channel: "threads.setThreadProject", args: [input] });
          return Promise.reject(
            new Error("Cannot move a thread that has a worktree"),
          );
        }
        if (existing.orchWorker || existing.leadSnapshotSha) {
          calls.push({ channel: "threads.setThreadProject", args: [input] });
          return Promise.reject(new Error("Cannot move a crew worker"));
        }
        if (
          existing.status === "working" ||
          existing.status === "quota-wait"
        ) {
          calls.push({ channel: "threads.setThreadProject", args: [input] });
          return Promise.reject(
            new Error("Cannot move a thread while a run is active"),
          );
        }
        const next: ThreadInfo = {
          ...existing,
          projectId: id,
          sessionId: null,
          replayContext: true,
          branch: null,
          baseBranch: null,
          prNumber: null,
          prUrl: null,
          prState: null,
          prMergeable: null,
          issueNumber: null,
        };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return rec("threads.setThreadProject", [input], next);
      },
      setQuotaWaitAutoResume: (input: unknown) => {
        const i = input as { threadId: string; enabled: boolean | null };
        calls.push({ channel: "threads.setQuotaWaitAutoResume", args: [input] });
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        if (i.enabled !== true && i.enabled !== false && i.enabled !== null) {
          return Promise.reject(
            new Error("quotaWaitAutoResume must be true, false, or null"),
          );
        }
        const next: ThreadInfo = {
          ...existing,
          quotaWaitAutoResume: i.enabled,
        };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return Promise.resolve(next);
      },
      setPrWatch: (input: unknown) => {
        const i = input as { threadId: string; enabled: boolean };
        calls.push({ channel: "threads.setPrWatch", args: [input] });
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        const next: ThreadInfo = {
          ...existing,
          prWatch: i.enabled,
          prWatchState: null,
        };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return Promise.resolve(next);
      },
      linkPullRequest: (input: unknown) => {
        const i = input as { threadId: string; number: number; repo?: string; url?: string };
        calls.push({ channel: "threads.linkPullRequest", args: [input] });
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        const link = {
          number: i.number,
          repo: i.repo ?? null,
          url: i.url ?? `https://github.com/acme/demo/pull/${i.number}`,
        };
        const prLinks = [...(existing.prLinks || []), link];
        const next: ThreadInfo = {
          ...existing,
          prLinks,
          prNumber: existing.prNumber ?? i.number,
          prUrl: existing.prUrl ?? link.url,
        };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return Promise.resolve(next);
      },
      /** Honest mute: flips the flag in place, never bumps updatedAt. */
      setMuted: (input: unknown) => {
        const i = input as { threadId: string; muted: boolean };
        calls.push({ channel: "threads.setMuted", args: [input] });
        const base =
          threads.find((t) => t.id === i.threadId) ?? thread({ id: i.threadId });
        const next: ThreadInfo = { ...base, muted: i.muted === true };
        threads = threads.some((t) => t.id === i.threadId)
          ? threads.map((t) => (t.id === i.threadId ? next : t))
          : [next, ...threads];
        return Promise.resolve(next);
      },
      teleport: (input: unknown) => {
        const i = input as { threadId: string; host: string; remotePort: number; label: string };
        calls.push({ channel: "threads.teleport", args: [input] });
        const base =
          threads.find((t) => t.id === i.threadId) ?? thread({ id: i.threadId });
        const next: ThreadInfo = {
          ...base,
          teleportedTo: { host: i.host, remotePort: i.remotePort, label: i.label, threadId: "remote-1" },
        };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return Promise.resolve(next);
      },
      teleportBack: (input: unknown) => {
        const i = input as { threadId: string };
        calls.push({ channel: "threads.teleportBack", args: [input] });
        const base =
          threads.find((t) => t.id === i.threadId) ?? thread({ id: i.threadId });
        const next: ThreadInfo = { ...base, teleportedTo: null };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return Promise.resolve(next);
      },
      teleportIn: () => Promise.reject(new Error("not in the fake")),
      teleportOut: () => Promise.reject(new Error("not in the fake")),
      setCrewRelay: () => Promise.reject(new Error("not in the fake")),
      crewReply: () => Promise.reject(new Error("not in the fake")),
      setEjected: (input: unknown) => {
        const i = input as { threadId: string; ejected: boolean };
        calls.push({ channel: "threads.setEjected", args: [input] });
        const base =
          threads.find((t) => t.id === i.threadId) ?? thread({ id: i.threadId });
        const next: ThreadInfo = { ...base, ejected: i.ejected === true };
        threads = threads.some((t) => t.id === i.threadId)
          ? threads.map((t) => (t.id === i.threadId ? next : t))
          : [next, ...threads];
        return Promise.resolve(next);
      },
      setBudget: (input: unknown) => {
        const i = input as { threadId: string; budget: ThreadInfo["budget"] | null };
        calls.push({ channel: "threads.setBudget", args: [input] });
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        const next: ThreadInfo = { ...existing };
        if (i.budget) next.budget = i.budget;
        else delete next.budget;
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return Promise.resolve(next);
      },
      setCrossThreadInbound: (input: unknown) => {
        const i = input as {
          threadId: string;
          policy: ThreadInfo["crossThreadInbound"];
        };
        calls.push({ channel: "threads.setCrossThreadInbound", args: [input] });
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        const next: ThreadInfo = {
          ...existing,
          crossThreadInbound:
            i.policy === "queue-only" || i.policy === "refuse"
              ? i.policy
              : undefined,
        };
        if (next.crossThreadInbound == null) delete next.crossThreadInbound;
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return Promise.resolve(next);
      },
      setBrowserAccess: (input: unknown) => {
        const i = input as { threadId: string; browserAccess: boolean };
        calls.push({ channel: "threads.setBrowserAccess", args: [input] });
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        const next: ThreadInfo = {
          ...existing,
          browserAccess: i.browserAccess !== false,
        };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return Promise.resolve(next);
      },
      startTeach: (input: unknown) => {
        const i = input as { threadId: string };
        calls.push({ channel: "threads.startTeach", args: [input] });
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        if (existing.teach) return Promise.resolve({ ...existing });
        const next: ThreadInfo = {
          ...existing,
          teach: { autonomy: "hint", reviewsPassed: 0 },
          permissionMode:
            existing.permissionMode === "default" ||
            existing.permissionMode === "plan"
              ? existing.permissionMode
              : "default",
        };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return Promise.resolve(next);
      },
      stopTeach: (input: unknown) => {
        const i = input as { threadId: string };
        calls.push({ channel: "threads.stopTeach", args: [input] });
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        const next: ThreadInfo = { ...existing, teach: null };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return Promise.resolve(next);
      },
      setGoal: (input: unknown) => {
        const i = input as { threadId: string; goal: string | null };
        calls.push({ channel: "threads.setGoal", args: [input] });
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        const objective = (i.goal ?? "").trim();
        const next: ThreadInfo = {
          ...existing,
          goal: objective ? { objective, status: "active", setAt: 0 } : null,
        };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return Promise.resolve(next);
      },
      startAsk: (input: unknown) => {
        const i = input as { threadId: string };
        calls.push({ channel: "threads.startAsk", args: [input] });
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        if (existing.ask) return Promise.resolve({ ...existing });
        const next: ThreadInfo = {
          ...existing,
          ask: true,
          pendingWorktree: false,
          teach: null,
        };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return Promise.resolve(next);
      },
      stopAsk: (input: unknown) => {
        const i = input as { threadId: string; worktree?: boolean };
        calls.push({ channel: "threads.stopAsk", args: [input] });
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        const next: ThreadInfo = {
          ...existing,
          ask: false,
          ...(i.worktree ? { pendingWorktree: true } : {}),
        };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return Promise.resolve(next);
      },
      btw: (input: unknown) => {
        const i = input as { threadId: string; question: string };
        calls.push({ channel: "threads.btw", args: [input] });
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        const question = String(i.question || "").trim();
        if (!question) {
          return Promise.reject(new Error("Side question is empty"));
        }
        const card = {
          id: `btw-${Date.now()}`,
          question,
          status: "running" as const,
          createdAt: Date.now(),
        };
        const next: ThreadInfo = {
          ...existing,
          btw: [...(existing.btw ?? []), card],
        };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return Promise.resolve(next);
      },
      dismissBtw: (input: unknown) => {
        const i = input as { threadId: string; id: string };
        calls.push({ channel: "threads.dismissBtw", args: [input] });
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        const remaining = (existing.btw ?? []).filter((c) => c.id !== i.id);
        const next: ThreadInfo = {
          ...existing,
          btw: remaining.length ? remaining : undefined,
        };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return Promise.resolve(next);
      },
      promoteBtw: (input: unknown) => {
        const i = input as { threadId: string; id: string };
        calls.push({ channel: "threads.promoteBtw", args: [input] });
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        const card = (existing.btw ?? []).find((c) => c.id === i.id);
        if (!card) {
          return Promise.reject(new Error(`Unknown side question: ${i.id}`));
        }
        const remaining = (existing.btw ?? []).filter((c) => c.id !== i.id);
        const prev = existing.queued;
        const prevItems = prev?.items
          ? prev.items.map(String)
          : prev?.prompt != null
            ? prev.prompt.split("\n\n")
            : [];
        const items = [...prevItems, card.question];
        const next: ThreadInfo = {
          ...existing,
          btw: remaining.length ? remaining : undefined,
          queued: {
            prompt: items.join("\n\n"),
            items,
            attachments: prev?.attachments,
          },
        };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return Promise.resolve(next);
      },
      requestTeachReview: (input: unknown) => {
        const i = input as { threadId: string };
        calls.push({ channel: "threads.requestTeachReview", args: [input] });
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        if (!existing.teach) {
          return Promise.reject(new Error("Thread is not in teach mode"));
        }
        return Promise.resolve({ ...existing });
      },
      /** Honest notes: trims, caps at 2000, never bumps updatedAt. */
      setNotes: (input: unknown) => {
        const i = input as { threadId: string; notes: string };
        calls.push({ channel: "threads.setNotes", args: [input] });
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        const next: ThreadInfo = {
          ...existing,
          notes: String(i.notes ?? "").trim().slice(0, 2000),
        };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return Promise.resolve(next);
      },
      /** Honest pins: normalize, never bump updatedAt. */
      setMessagePins: (input: unknown) => {
        const i = input as { threadId: string; pins: ThreadMessagePin[] };
        calls.push({ channel: "threads.setMessagePins", args: [input] });
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        if (!Array.isArray(i.pins)) {
          return Promise.reject(
            new Error(`pins must be an array (got ${JSON.stringify(i.pins)})`),
          );
        }
        const next: ThreadInfo = {
          ...existing,
          messagePins: normalizeMessagePins(i.pins),
        };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        const d = details[i.threadId];
        if (d) details[i.threadId] = { ...d, thread: next };
        return Promise.resolve(next);
      },
      setPendingWorktree: (input: unknown) => {
        const i = input as { threadId: string; worktree: boolean; fromOrigin?: boolean };
        calls.push({ channel: "threads.setPendingWorktree", args: [input] });
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        const next = {
          ...existing,
          pendingWorktree: i.worktree === true,
          ...(typeof i.fromOrigin === "boolean" ? { worktreeFromOrigin: i.fromOrigin } : {}),
        };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        const d = details[i.threadId];
        if (d) details[i.threadId] = { ...d, thread: next };
        return Promise.resolve(next);
      },
      setBaseBranch: (input: unknown) => {
        const i = input as { threadId: string; baseBranch?: string | null };
        calls.push({ channel: "threads.setBaseBranch", args: [input] });
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        if (existing.prNumber) {
          return Promise.reject(
            new Error("Cannot change the merge base after the first pull request"),
          );
        }
        const next: ThreadInfo = {
          ...existing,
          baseBranch: i.baseBranch ? String(i.baseBranch).trim() || null : null,
        };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return Promise.resolve(next);
      },
      refreshWorkerSnapshot: (input: unknown) => {
        const i = input as { threadId: string };
        calls.push({ channel: "threads.refreshWorkerSnapshot", args: [input] });
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        if (existing.status === "working") {
          return Promise.reject(
            new Error("Cannot refresh a running worker. Wait until it is idle."),
          );
        }
        if (!existing.orchWorker) {
          return Promise.reject(
            new Error("Refresh is only for orchestration workers."),
          );
        }
        const next: ThreadInfo = {
          ...existing,
          leadSnapshotSha: "refreshed0000000000000000000000000000000",
          leadSnapshotDirty: false,
        };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return Promise.resolve(next);
      },
      resolveSuggestion: (input: unknown) => {
        const i = input as {
          threadId: string;
          suggestionId: string;
          status: "started" | "filed" | "dismissed";
          startedThreadId?: string;
          issueNumber?: number;
        };
        calls.push({ channel: "threads.resolveSuggestion", args: [input] });
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        const next: ThreadInfo = {
          ...existing,
          suggestions: (existing.suggestions ?? []).map((s) =>
            s.id === i.suggestionId
              ? {
                  ...s,
                  status: i.status,
                  ...(i.startedThreadId
                    ? { startedThreadId: i.startedThreadId }
                    : {}),
                  ...(i.issueNumber != null
                    ? { issueNumber: i.issueNumber }
                    : {}),
                }
              : s,
          ),
        };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return Promise.resolve(next);
      },
      /** Honest felt estimate: saved shape or decline, never bumps updatedAt. */
      setFeltEstimate: (input: unknown) => {
        const i = input as { threadId: string; savedMs: number | null };
        calls.push({ channel: "threads.setFeltEstimate", args: [input] });
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        const at = Date.now();
        const next: ThreadInfo = {
          ...existing,
          feltEstimate:
            i.savedMs == null
              ? { kind: "declined", at }
              : { kind: "saved", savedMs: Math.max(0, Number(i.savedMs)), at },
        };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return Promise.resolve(next);
      },
      rename: (input: unknown) => {
        const i = input as { threadId: string; title: string };
        calls.push({ channel: "threads.rename", args: [input] });
        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        const title = String(i.title ?? "").trim().slice(0, 60);
        if (!title) {
          return Promise.reject(new Error("Thread title cannot be empty"));
        }
        const next: ThreadInfo = { ...existing, title };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        return Promise.resolve(next);
      },
      regenerateTitle: (input: unknown) => {
        const i = input as { threadIds: string[] };
        return rec(
          "threads.regenerateTitle",
          [input],
          i.threadIds.map((threadId) => ({ threadId, title: null })),
        );
      },
      setProvider: (input: unknown) => rec("threads.setProvider", [input], thread()),
      setReasoningEffort: (input: unknown) =>
        rec("threads.setReasoningEffort", [input], thread()),
      setPlanModel: (input: unknown) =>
        rec("threads.setPlanModel", [input], thread()),
      setWebSearch: (input: unknown) =>
        rec("threads.setWebSearch", [input], thread()),
      setFast: (input: unknown) => rec("threads.setFast", [input], thread()),
      setRoute: (input: unknown) => rec("threads.setRoute", [input], thread()),
      setAgent: (input: unknown) => rec("threads.setAgent", [input], thread()),
      listAgents: (input: unknown) =>
        rec("threads.listAgents", [input], opts.agents ?? []),
      /**
       * Honest fork (round 49 contract / electron forkThread): new thread
       * same project, copies provider/model/permissionMode unless overridden;
       * sessionId null; handoffFrom = source id; reasoningEffort always null
       * (production createThread+patch path never carries it). Title uses the
       * same THREAD_TITLE_MAX=60 cap as createThread. SOURCE is never modified.
       * Rejects unknown source and invalid provider/model with production
       * error strings (byte-equal).
       */
      savePlan: (input: unknown) =>
        rec("threads.savePlan", [input], { path: "docs/plans/2026-10-06-plan.md" }),
      fork: (input: unknown) => {
        const i = input as {
          threadId: string;
          provider?: string;
          model?: string | null;
          worktree?: boolean;
          leavePlan?: boolean;
          title?: string;
        };
        calls.push({ channel: "threads.fork", args: [input] });
        const err = fail["threads.fork"];
        if (err) return Promise.reject(err);

        const source = threads.find((t) => t.id === i.threadId);
        if (!source) {
          // Match electron/services.js forkThread exactly.
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }

        const providerProvided = Object.prototype.hasOwnProperty.call(
          i,
          "provider",
        );
        const modelProvided = Object.prototype.hasOwnProperty.call(i, "model");

        let nextProvider = source.provider;
        if (providerProvided) {
          const id = String(i.provider ?? "");
          const known = providers.some((p) => p.id === id) || id === "simulate";
          if (!known) {
            return Promise.reject(new Error(`Unknown provider: ${i.provider}`));
          }
          nextProvider = id;
        }

        const providerChanging =
          providerProvided && String(nextProvider) !== String(source.provider);

        let nextModel: string | null = source.model;
        if (providerChanging) {
          // Hand-off: drop the old harness model unless this call supplies one.
          if (modelProvided) {
            if (i.model == null || i.model === "") {
              nextModel = null;
            } else {
              const trimmed = String(i.model).trim();
              if (!trimmed) {
                return Promise.reject(
                  new Error("Model must be a non-empty string"),
                );
              }
              if (trimmed.length > 100) {
                return Promise.reject(
                  new Error("Model must be at most 100 characters"),
                );
              }
              nextModel = trimmed;
            }
          } else {
            nextModel = null;
          }
        } else if (modelProvided) {
          if (i.model == null || i.model === "") {
            nextModel = null;
          } else {
            const trimmed = String(i.model).trim();
            if (!trimmed) {
              return Promise.reject(
                new Error("Model must be a non-empty string"),
              );
            }
            if (trimmed.length > 100) {
              return Promise.reject(
                new Error("Model must be at most 100 characters"),
              );
            }
            nextModel = trimmed;
          }
        }

        const now = Date.now();
        // Match electron THREAD_TITLE_MAX / truncateThreadTitle (createThread path).
        const THREAD_TITLE_MAX = 60;
        const sourceTitle =
          source.title != null && String(source.title) !== ""
            ? String(source.title)
            : "New Thread";
        const explicitTitle = i.title != null ? String(i.title).trim() : "";
        const rawTitle = explicitTitle || `Fork: ${sourceTitle}`;
        const title =
          rawTitle.length > THREAD_TITLE_MAX
            ? rawTitle.slice(0, THREAD_TITLE_MAX)
            : rawTitle;
        const forked = thread({
          id: `t-fork-${now}`,
          projectId: source.projectId,
          title,
          createdAt: now,
          updatedAt: now,
          lastVisitedAt: now,
          status: "idle",
          runStartedAt: null,
          archived: false,
          settledOverride: null,
          settledAt: null,
          pinnedAt: null,
          snoozedUntil: null,
          snoozedAt: null,
          handoffFrom: source.id,
          provider: nextProvider,
          model: nextModel,
          sessionId: null,
          permissionMode:
            i.leavePlan && source.permissionMode === "plan"
              ? "default"
              : source.permissionMode,
          teach: source.teach ?? null,
          ask: source.ask === true,
          // Production fork never patches reasoningEffort; create leaves null.
          reasoningEffort: null,
          branch: null,
          prNumber: null,
          prUrl: null,
          prState: null,
          worktreePath: null,
          ...(i.worktree === true ? { pendingWorktree: true } : {}),
        });
        threads = [forked, ...threads];
        details[forked.id] = detail({ thread: forked, messages: [] });
        return Promise.resolve(forked);
      },
      /**
       * Edit-and-resubmit rewind (#254). Truncates at the target user
       * message and returns; does not start a run. Fail injection still
       * records the call then rejects, matching restoreCheckpoint.
       */
      rewind: (input: unknown) => {
        const i = input as {
          threadId: string;
          messageId?: string;
          prompt?: string;
          restoreFiles?: boolean;
          undo?: boolean;
        };
        calls.push({ channel: "threads.rewind", args: [input] });
        const err = fail["threads.rewind"];
        if (err) return Promise.reject(err);

        const existing = threads.find((t) => t.id === i.threadId);
        if (!existing) {
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        if (existing.status === "working") {
          return Promise.reject(
            new Error("Cannot rewind while a run is active"),
          );
        }
        if (i.undo === true) {
          const snap = rewindRestore[i.threadId];
          const d = details[i.threadId];
          if (snap && d) {
            d.messages = snap.messages.slice();
            d.workLog = snap.workLog.slice();
            d.thread = { ...snap.thread };
            threads = threads.map((t) =>
              t.id === i.threadId ? d.thread : t,
            );
            delete rewindRestore[i.threadId];
          }
          const row = threads.find((t) => t.id === i.threadId) || existing;
          return Promise.resolve({
            thread: row,
            droppedMessages: 0,
            restoredSha: null,
          } satisfies RewindResult);
        }
        if (!String(i.prompt ?? "").trim()) {
          return Promise.reject(new Error("Prompt cannot be empty"));
        }
        const d = details[i.threadId];
        const at = d?.messages.findIndex((m) => m.id === i.messageId) ?? -1;
        if (!d || at < 0 || d.messages[at]!.role !== "user") {
          return Promise.reject(
            new Error(`Not a user message: ${i.messageId}`),
          );
        }
        rewindRestore[i.threadId] = {
          messages: d.messages.slice(),
          workLog: (d.workLog ?? []).slice(),
          thread: { ...existing },
        };
        const dropped = d.messages.slice(at);
        d.messages = d.messages.slice(0, at);
        const next: ThreadInfo = {
          ...existing,
          sessionId: null,
          replayContext: true,
        };
        threads = threads.map((t) => (t.id === i.threadId ? next : t));
        d.thread = next;
        const result: RewindResult = {
          thread: next,
          droppedMessages: dropped.length,
          restoredSha: i.restoreFiles ? "deadbeef" : null,
        };
        return Promise.resolve(result);
      },
      dispatchSpec: (input: unknown) =>
        rec("threads.dispatchSpec", [input], {
          thread: thread({
            id: (input as { threadId: string }).threadId,
            spec: { slug: "spec", stage: "build", awaitingApproval: false },
          }),
          dispatched: [] as Array<{
            threadId: string;
            taskId: string;
            title: string;
          }>,
        }),
      convergeSpec: (input: unknown) =>
        rec(
          "threads.convergeSpec",
          [input],
          thread({
            id: (input as { threadId: string }).threadId,
            spec: { slug: "spec", stage: "build", awaitingApproval: false },
          }),
        ),
      runCommand: (input: unknown) =>
        rec(
          "threads.runCommand",
          [input],
          {
            name:
              (input as { actionId?: string }).actionId === "setup"
                ? "setup"
                : "action",
            command: "true",
            ok: true,
            exitCode: 0,
            timedOut: false,
            log: "",
            durationMs: 1,
            at: Date.now(),
          },
        ),
      delete: (input: unknown) =>
        rec("threads.delete", [input], undefined).then((v) => {
          const id = (input as { threadId: string }).threadId;
          const found = threads.find((t) => t.id === id);
          if (found) {
            const now = Date.now();
            const proj = projects.find((p) => p.id === found.projectId);
            trashed.set(id, {
              id,
              title: found.title,
              projectId: found.projectId,
              projectSlug: proj?.slug ?? null,
              projectMissing: !proj,
              trashedAt: now,
              expiresAt: now + TRASH_TTL_MS,
              thread: found,
            });
            threads = threads.filter((t) => t.id !== id);
          }
          return v;
        }),
      restore: (input: unknown) => {
        const id = (input as { threadId: string }).threadId;
        const row = trashed.get(id);
        if (!row) {
          calls.push({ channel: "threads.restore", args: [input] });
          return Promise.reject(new Error("Thread is not in Recently deleted"));
        }
        if (row.projectMissing) {
          calls.push({ channel: "threads.restore", args: [input] });
          return Promise.reject(
            new Error("Cannot restore: project is no longer available"),
          );
        }
        threads = [row.thread, ...threads];
        trashed.delete(id);
        return rec("threads.restore", [input], { ...row.thread });
      },
      purge: (input: unknown) =>
        rec("threads.purge", [input], undefined).then((v) => {
          const id = (input as { threadId: string }).threadId;
          trashed.delete(id);
          threads = threads.filter((t) => t.id !== id);
          delete details[id];
          return v;
        }),
      listTrashed: () =>
        rec(
          "threads.listTrashed",
          [],
          [...trashed.values()].map(({ thread: _thread, ...row }) => row),
        ),
    },
    hooks: {
      list: (input?: unknown) =>
        rec("hooks.list", [input], {
          user: { path: "/u/hooks.json", exists: false, hash: null, error: null, hooks: [] },
          project: null,
          nativePreToolUse: ["claude", "codex"],
        }),
      approve: (input: { hash: string }) =>
        rec("hooks.approve", [input], { hash: input.hash }),
      test: (input: { id: string }) =>
        rec("hooks.test", [input], {
          id: input.id,
          event: "PreToolUse" as const,
          exitCode: 0,
          durationMs: 1,
          timedOut: false,
          error: null,
          output: "",
          at: 0,
        }),
    },
    governance: {
      listAudit: (input?: unknown) => rec("governance.listAudit", [input], []),
      verifyAudit: () =>
        rec("governance.verifyAudit", [], { ok: true as const, entries: 0 }),
    },
    activity: {
      list: () => {
        const workLogByThread: Record<string, WorkLogItem[]> = {};
        for (const [id, d] of Object.entries(details)) {
          workLogByThread[id] = d.workLog;
        }
        return rec(
          "activity.list",
          [],
          buildActivity(threads, workLogByThread, Date.now()),
        );
      },
    },
    usage: {
      byDay: (input) =>
        rec(
          "usage.byDay",
          input ? [input] : [],
          (input?.scope === "cli" ? opts.cliUsage : opts.usage) ?? ({ byDay: {}, threadsByDay: {} } as UsageReport),
        ),
      providerLimits: () => rec("usage.providerLimits", [], [] as ProviderUsage[]),
    },
    fleet: {
      evidence: (input?: unknown) =>
        rec("fleet.evidence", [input], {
          collectedAt: Date.now(),
          durabilityWindowDays: 14,
          threads: [],
          prs: [],
          notes: [],
        } as FleetEvidence),
    },
    insights: {
      failureModes: () =>
        rec("insights.failureModes", [], opts.insights ?? []),
    },
    digest: {
      list: (input?: unknown) =>
        rec(
          "digest.list",
          [input],
          opts.digest ??
            ({
              sinceMs: Date.now() - 12 * 60 * 60 * 1000,
              generatedAt: Date.now(),
              runs: [],
            } as DigestResult),
        ),
      markSeen: (input?: unknown) =>
        rec("digest.markSeen", [input], { seenAt: Date.now() }),
    },
    runs: {
      start: (input: unknown) =>
        rec("runs.start", [input], { runId: "r1" }).then((value) => {
          const threadId = (input as { threadId?: string }).threadId;
          if (threadId) delete rewindRestore[threadId];
          return value;
        }),
      steer: (input: unknown) => rec("runs.steer", [input], { runId: "r1" }),
      sendQueued: (input: unknown) => rec("runs.sendQueued", [input], undefined),
      startWorkflow: (input: unknown) =>
        rec("runs.startWorkflow", [input], { runId: "r2" }),
      retryWorkflowAgent: (input: unknown) =>
        rec("runs.retryWorkflowAgent", [input], { runId: "r-retry" }),
      distill: (input: unknown) =>
        rec(
          "runs.distill",
          [input],
          opts.distill ?? {
            name: "Distilled workflow",
            phases: [
              {
                name: "replay",
                agentCount: 1,
                instruction: "Replay what worked",
                provider: "claude",
                model: null,
              },
            ],
          },
        ),
      distillMemory: (input: unknown) =>
        rec(
          "runs.distillMemory",
          [input],
          opts.distillMemory ?? {
            type: "knowledge",
            title: "Distilled lesson",
            body: "What future sessions should know.",
            citations: [{ kind: "thread", id: "t1" }],
          },
        ),
      stop: (input: unknown) => rec("runs.stop", [input], undefined),
      stopAll: () => rec("runs.stopAll", [], { stopped: 0 }),
      resumeQuotaWait: (input: unknown) =>
        rec("runs.resumeQuotaWait", [input], { runId: "r-quota" }),
      resumeCrew: (input: unknown) => rec("runs.resumeCrew", [input], undefined),
    },
    git: {
      listBranches: (input: unknown) =>
        rec("git.listBranches", [input], {
          defaultBranch: "main",
          branches: ["main"],
        }),
      status: (projectId: string) =>
        rec("git.status", [projectId], {
          isRepo: true,
          branch: "main",
          dirty: false,
        } as GitStatus),
      listBranches: (input: unknown) =>
        rec("git.listBranches", [input], {
          defaultBranch: "main",
          branches: ["main"],
        }),
      setupWorktree: (input: unknown) => rec("git.setupWorktree", [input], thread()),
      diff: (input: unknown) =>
        rec("git.diff", [input], {
          files: [],
          patch: "",
          truncated: false,
        } as DiffResult),
      imageDiff: (input: unknown) =>
        rec("git.imageDiff", [input], {
          before: { label: "HEAD abc1234", exists: false },
          after: { label: "Working tree", exists: false },
        } as ImageDiffResult),
      reviewContext: (input: unknown) =>
        rec("git.reviewContext", [input], {
          annotation: null,
          symbols: [],
          acceptedHunks: [],
        }),
      setReviewAccepted: (input: unknown) =>
        rec("git.setReviewAccepted", [input], thread()),
      commit: (input: unknown) =>
        rec("git.commit", [input], { subject: "test commit" }),
      revertFile: (input: unknown) =>
        rec("git.revertFile", [input], { path: "file.ts" }),
      revertHunk: (input: unknown) =>
        rec("git.revertHunk", [input], { path: "file.ts" }),
      suggestCommitMessage: (input: unknown) =>
        rec("git.suggestCommitMessage", [input], {
          message: "feat: suggested message",
        }),
      suggestPrText: (input: unknown) =>
        rec("git.suggestPrText", [input], {
          title: "feat: generated title",
          body: "## Summary\n\nGenerated body.",
        }),
      mergeOptions: (input: unknown) =>
        rec("git.mergeOptions", [input], {
          ok: true,
          methods: ["squash", "merge", "rebase"],
          defaultMethod: "squash",
        } as MergeOptionsResult),
      mergeWorktree: (input: unknown) => rec("git.mergeWorktree", [input], thread()),
      integrateWorker: (input: unknown) =>
        rec("git.integrateWorker", [input], {
          noop: true,
          merged: false,
          receipt: {
            workerId: "",
            sourceSha: "",
            leadId: "",
            leadShaAfter: "",
            at: 0,
          } as CrewIntegrationReceipt,
        }),
      conflictContext: (input: unknown) =>
        rec("git.conflictContext", [input], {
          files: [],
          omitted: 0,
          branch: null,
          baseBranch: "main",
        }),
      removeWorktree: (input: unknown) => rec("git.removeWorktree", [input], thread()),
      push: (input: unknown) =>
        rec("git.push", [input], { remote: "origin", branch: "b" }),
      createPr: (input: unknown) =>
        rec("git.createPr", [input], {
          number: 1,
          url: "https://github.com/owner/repo/pull/1",
          state: "OPEN",
          branch: "b",
          created: true,
        } as PrInfo),
      prStatus: (input: unknown) => rec("git.prStatus", [input], null),
      prChecks: (input: unknown) =>
        rec("git.prChecks", [input], {
          ok: true,
          checks: [],
        } as PrChecksResult),
      prMerge: (input: unknown) =>
        rec("git.prMerge", [input], {
          number: 1,
          url: "https://github.com/owner/repo/pull/1",
          state: "MERGED",
          branch: "b",
          created: false,
        } as PrInfo),
      listPrs: (projectPath: string, opts?: unknown) =>
        rec("git.listPrs", [projectPath, opts], {
          ok: true,
          prs: [],
          complete: true,
          limit: 50,
        } as ListPrsResult),
      checkoutPr: (input: unknown) => {
        const i = input as { projectId: string; prNumber: number };
        const t = thread({
          id: `t-pr-${i.prNumber}`,
          projectId: i.projectId,
          title: `PR #${i.prNumber}`,
          prNumber: i.prNumber,
          prUrl: `https://github.com/acme/demo/pull/${i.prNumber}`,
          branch: `feat/${i.prNumber}`,
          worktreePath: `/tmp/wt-pr-${i.prNumber}`,
        });
        threads = [t, ...threads];
        return rec("git.checkoutPr", [input], {
          ok: true as const,
          created: true,
          readOnly: false,
          prompt: `GitHub pull request #${i.prNumber}: review`,
          thread: t,
        } satisfies CheckoutPrResult);
      },
      prTemplate: (input: unknown) =>
        rec("git.prTemplate", [input], {
          ok: true,
          body: "",
          path: null,
          templates: [],
        } as PrTemplateResult),
      prDetail: (input: unknown) => {
        const i = input as { prNumber: number };
        return rec("git.prDetail", [input], {
          ok: true,
          pr: {
            number: i.prNumber,
            title: `PR #${i.prNumber}`,
            body: "",
            url: `https://github.com/acme/demo/pull/${i.prNumber}`,
            state: "OPEN",
            isDraft: false,
            headRefName: `feat/${i.prNumber}`,
            comments: [],
          } satisfies PrDetail,
        } as PrDetailResult);
      },
      prEdit: (input: unknown) => {
        const i = input as { prNumber: number; title?: string; body?: string };
        return rec("git.prEdit", [input], {
          ok: true,
          pr: {
            number: i.prNumber,
            title: i.title ?? `PR #${i.prNumber}`,
            body: i.body ?? "",
            url: `https://github.com/acme/demo/pull/${i.prNumber}`,
            state: "OPEN",
            isDraft: false,
            headRefName: `feat/${i.prNumber}`,
            comments: [],
          } satisfies PrDetail,
        } as PrDetailResult);
      },
      prRequestChanges: (input: unknown) =>
        rec("git.prRequestChanges", [input], { ok: false, reason: "GitLab review unavailable" } as const),
      prComment: (input: unknown) =>
        rec("git.prComment", [input], {
          ok: true,
          url: "https://github.com/acme/demo/pull/1#issuecomment-1",
        } as PrCommentResult),
      prClose: (input: unknown) => {
        const i = input as { prNumber: number };
        return rec("git.prClose", [input], {
          ok: true,
          pr: {
            number: i.prNumber,
            title: `PR #${i.prNumber}`,
            body: "",
            url: `https://github.com/acme/demo/pull/${i.prNumber}`,
            state: "CLOSED",
            isDraft: false,
            headRefName: `feat/${i.prNumber}`,
            comments: [],
          } satisfies PrDetail,
        } as PrDetailResult);
      },
      prReady: (input: unknown) => {
        const i = input as { prNumber: number; undo?: boolean };
        return rec("git.prReady", [input], {
          ok: true,
          pr: {
            number: i.prNumber,
            title: `PR #${i.prNumber}`,
            body: "",
            url: `https://github.com/acme/demo/pull/${i.prNumber}`,
            state: "OPEN",
            isDraft: Boolean(i.undo),
            headRefName: `feat/${i.prNumber}`,
            comments: [],
          } satisfies PrDetail,
        } as PrDetailResult);
      },
      prRevert: (input: unknown) =>
        rec("git.prRevert", [input], {
          ok: true as const,
          url: "https://github.com/acme/demo/pull/99",
          branch: "revert-pr-1",
        }),
      prMergeAt: (input: unknown) => {
        const i = input as { prNumber: number };
        return rec("git.prMergeAt", [input], {
          ok: true,
          pr: {
            number: i.prNumber,
            title: `PR #${i.prNumber}`,
            body: "",
            url: `https://github.com/acme/demo/pull/${i.prNumber}`,
            state: "MERGED",
            isDraft: false,
            headRefName: `feat/${i.prNumber}`,
            comments: [],
          } satisfies PrDetail,
        } as PrDetailResult);
      },
      prDiff: (input: unknown) =>
        rec("git.prDiff", [input], {
          ok: true as const,
          headSha: "abc1234",
          commits: [],
          files: [],
          patch: "",
          truncated: false,
        }),
      prViewed: (input: unknown) =>
        rec("git.prViewed", [input], { ok: true as const, marks: {} }),
      prMarkViewed: (input: unknown) =>
        rec("git.prMarkViewed", [input], { ok: true as const, marks: {} }),
      prStack: (input: unknown) =>
        rec("git.prStack", [input], { ok: true as const, stack: [], defaultBase: "main" }),
      prRebaseStack: (input: unknown) =>
        rec("git.prRebaseStack", [input], { ok: true as const, stack: [], defaultBase: "main" }),
      prMergeStack: (input: unknown) =>
        rec("git.prMergeStack", [input], { ok: true as const, stack: [], defaultBase: "main" }),
      /**
       * Round 50 contract: newest-first; empty without a worktree.
       * SOURCE list is never mutated by list.
       */
      listCheckpoints: (input: unknown) => {
        const i = input as { threadId: string };
        const t = threads.find((x) => x.id === i.threadId);
        if (!t || !t.worktreePath) {
          return rec("git.listCheckpoints", [input], [] as CheckpointInfo[]);
        }
        const list = (checkpoints[i.threadId] ?? []).slice();
        // Newest-first by `at` (stable for equal timestamps: keep insertion order).
        list.sort((a, b) => b.at - a.at);
        return rec("git.listCheckpoints", [input], list);
      },
      /**
       * Hard-reset worktree to a thread-owned sha. Production guards:
       * run active, missing worktree, unknown sha. Truncates later
       * (newer) checkpoints from the list so a subsequent list matches
       * a real reset, and rewinds the transcript (issue #149).
       */
      restoreCheckpoint: (input: unknown) => {
        const i = input as { threadId: string; sha: string };
        calls.push({ channel: "git.restoreCheckpoint", args: [input] });
        const err = fail["git.restoreCheckpoint"];
        if (err) return Promise.reject(err);

        const t = threads.find((x) => x.id === i.threadId);
        if (!t) {
          // Match electron/worktrees.js restoreCheckpoint.
          return Promise.reject(new Error(`Unknown thread: ${i.threadId}`));
        }
        if (t.status === "working") {
          return Promise.reject(
            new Error("Cannot restore a checkpoint while a run is active"),
          );
        }
        if (!t.worktreePath) {
          return Promise.reject(
            new Error(
              `Thread ${i.threadId} has no worktree; call setupWorktree first`,
            ),
          );
        }
        const list = (checkpoints[i.threadId] ?? []).slice();
        list.sort((a, b) => b.at - a.at);
        const idx = list.findIndex((c) => c.sha === i.sha);
        if (idx < 0) {
          return Promise.reject(new Error(`Unknown checkpoint: ${i.sha}`));
        }
        // Keep the restored checkpoint and older ones; drop newer (earlier
        // indices in newest-first order).
        checkpoints[i.threadId] = list.slice(idx);
        const match = list[idx]!;
        const d = details[i.threadId];
        if (d) {
          const slackEnd = match.at + 999;
          const dropIdx = d.messages.findIndex(
            (m) => Number.isFinite(m.createdAt) && m.createdAt > slackEnd,
          );
          if (dropIdx >= 0) {
            const droppedRuns = new Set(
              d.messages
                .slice(dropIdx)
                .map((m) => m.runId)
                .filter((r): r is string => !!r),
            );
            d.messages = d.messages.slice(0, dropIdx);
            d.workLog = d.workLog.filter(
              (w) => !w.runId || !droppedRuns.has(w.runId),
            );
          }
          const next = { ...t, sessionId: null, replayContext: true };
          threads = threads.map((x) => (x.id === i.threadId ? next : x));
          d.thread = next;
          for (const cb of detailSubs) cb(d);
        }
        return Promise.resolve(undefined);
      },
      syncInfo: (input: unknown) =>
        rec("git.syncInfo", [input], { hasUpstream: false } as GitSyncInfo),
      fetch: (input: unknown) => rec("git.fetch", [input], undefined),
      repoInfo: (input: unknown) =>
        rec("git.repoInfo", [input], {
          ok: true,
          owner: "owner",
          repo: "repo",
          webUrl: "https://github.com/owner/repo",
          originIdentity: "github.com/owner/repo",
        } as GitRepoInfo),
      publish: (input: unknown) =>
        rec("git.publish", [input], {
          forge: "github",
          webUrl: "https://github.com/owner/repo",
          branch: "main",
        }),
      pull: (input: unknown) =>
        rec("git.pull", [input], {
          ok: true,
          summary: "Already up to date",
        } as GitPullResult),
      gcScan: () =>
        rec(
          "git.gcScan",
          [],
          opts.gcScan ?? { candidates: [], usage: [], totalBytes: 0 },
        ),
      gcClean: (input: unknown) =>
        rec("git.gcClean", [input], { removed: [], failed: [], bytes: 0 }),
      runStats: (input: unknown) => {
        const i = input as { threadId: string };
        const t = threads.find((x) => x.id === i.threadId);
        if (!t || !t.worktreePath) {
          return rec("git.runStats", [input], [] as RunStatInfo[]);
        }
        const override = opts.runStats?.[i.threadId];
        if (override) {
          return rec("git.runStats", [input], override.slice());
        }
        const list = (checkpoints[i.threadId] ?? [])
          .slice()
          .sort((a, b) => a.turn - b.turn);
        const derived: RunStatInfo[] = list.map((c) => ({
          sha: c.sha,
          turn: c.turn,
          files: 1,
          additions: 1,
          deletions: 0,
        }));
        return rec("git.runStats", [input], derived);
      },
      turnDiff: (input: unknown) => {
        const i = input as { threadId: string; sha: string };
        const override = opts.turnDiff?.[i.sha];
        if (override) {
          return rec("git.turnDiff", [input], {
            files: override.files.slice(),
            patch: override.patch,
            truncated: override.truncated,
          });
        }
        const t = threads.find((x) => x.id === i.threadId);
        const list = checkpoints[i.threadId] ?? [];
        if (!t || !t.worktreePath || !list.some((c) => c.sha === i.sha)) {
          return rec("git.turnDiff", [input], {
            files: [],
            patch: "",
            truncated: false,
          } as DiffResult);
        }
        return rec("git.turnDiff", [input], {
          files: [{ path: "src/a.ts", status: "M", additions: 1, deletions: 0 }],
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
        } as DiffResult);
      },
    },
    mergeQueue: {
      claimLane: (input: unknown) =>
        rec("mergeQueue.claimLane", [input], {
          n: 1,
          port: 3001,
          path: "/tmp/lane-1",
          branch: "lane/1",
        }),
      listLanes: (input: unknown) =>
        rec("mergeQueue.listLanes", [input], []),
      previewLane: (input: unknown) =>
        rec("mergeQueue.previewLane", [input], {
          lane: 1,
          sha: "abc",
          files: [],
          path: "/tmp/project",
        }),
      restorePreview: (input: unknown) =>
        rec("mergeQueue.restorePreview", [input], { restored: false }),
      setSpotlight: (input: unknown) =>
        rec("mergeQueue.setSpotlight", [input], {
          spotlight: Boolean(
            input &&
              typeof input === "object" &&
              "enabled" in input &&
              (input as { enabled?: unknown }).enabled,
          ),
        }),
      spotlightLane: (input: unknown) =>
        rec("mergeQueue.spotlightLane", [input], {
          lane:
            input &&
            typeof input === "object" &&
            "lane" in input &&
            typeof (input as { lane?: unknown }).lane === "number"
              ? (input as { lane: number }).lane
              : 1,
          sha: "abc",
          files: [],
          path: "/tmp/project",
          spotlight: true,
        }),
      recycleWedgedLanes: (input: unknown) =>
        rec("mergeQueue.recycleWedgedLanes", [input], []),
      heartbeatLane: (input: unknown) =>
        rec("mergeQueue.heartbeatLane", [input], null),
    },
    speech: {
      status: () =>
        rec(
          "speech.status",
          [],
          opts.speechStatus ?? {
            state: "missing" as const,
            runtimeReady: false,
            modelReady: false,
          },
        ),
      download: (input) => rec("speech.download", input ? [input] : [], undefined),
      chooseModelFolder: (input) => rec("speech.chooseModelFolder", [input], null),
      resetModelLocation: (input) => rec("speech.resetModelLocation", [input], { state: "missing" as const, runtimeReady: false, modelReady: false, modelLocation: { source: "internal" as const } }),
      start: () => rec("speech.start", [], { sessionId: "speech-session" }),
      write: (input: unknown) => rec("speech.write", [input], undefined),
      stop: (input: unknown) => rec("speech.stop", [input], undefined),
      cancel: (input: unknown) => rec("speech.cancel", [input], undefined),
    },
    pairing: {
      list: () =>
        rec("pairing.list", [], {
          pairings: [] as PairingInfo[],
          server: {
            running: false,
            port: null,
            url: null,
            publicUrl: null,
            publicEnabled: false,
            funnel: { installed: false, loggedIn: false, host: null, serving: false, url: null },
          },
        } satisfies PairingList),
      create: (input: unknown) =>
        rec(
          "pairing.create",
          [input],
          {
            pairing: {
              id: "pair-1",
              name: "Claude Desktop",
              tokenPrefix: "abcd1234",
              capabilities: ["read", "launch"],
              projectIds: null,
              expiresAt: Date.now() + 86400000,
              createdAt: Date.now(),
              lastUsedAt: null,
              revokedAt: null,
              requireApproval: true,
              managedWorktree: true,
              launchesPerHour: 30,
              readsPerMinute: 120,
            },
            token: "a".repeat(64),
            url: "http://127.0.0.1:7422/mcp",
            claudeDesktopJson: "{}",
            pairingPrompt: "pair",
          } satisfies PairingCreated,
        ),
      revoke: (input: unknown) =>
        rec("pairing.revoke", [input], {
          id: "pair-1",
          name: "Claude Desktop",
          tokenPrefix: "abcd1234",
          capabilities: ["read", "launch"],
          projectIds: null,
          expiresAt: null,
          createdAt: 0,
          lastUsedAt: null,
          revokedAt: Date.now(),
          requireApproval: true,
          managedWorktree: true,
          launchesPerHour: 30,
          readsPerMinute: 120,
        } satisfies PairingInfo),
      approve: (input: unknown) => rec("pairing.approve", [input], { runId: "r1" }),
      reject: (input: unknown) =>
        rec("pairing.reject", [input], threads[0] ?? ({} as ThreadInfo)),
      setPublic: (input: unknown) =>
        rec("pairing.setPublic", [input], {
          pairings: [] as PairingInfo[],
          server: {
            running: true,
            port: 7422,
            url: "http://127.0.0.1:7422/mcp",
            publicUrl: "https://mac.tail1.ts.net:8443/mcp",
            publicEnabled: true,
            funnel: {
              installed: true,
              loggedIn: true,
              host: "mac.tail1.ts.net",
              serving: true,
              url: "https://mac.tail1.ts.net:8443",
            },
          },
        } satisfies PairingList),
      listConsents: () => rec("pairing.listConsents", [], []),
      approveConsent: (input: unknown) =>
        rec("pairing.approveConsent", [input], {
          pairing: {
            id: "pair-oauth",
            name: "ChatGPT",
            tokenPrefix: "abcd1234",
            capabilities: ["read", "launch"],
            projectIds: null,
            expiresAt: null,
            createdAt: 0,
            lastUsedAt: null,
            revokedAt: null,
            requireApproval: true,
            managedWorktree: true,
            launchesPerHour: 30,
            readsPerMinute: 120,
            kind: "oauth",
          },
          redirect: "https://chatgpt.com/connector/oauth/callback?code=x",
        }),
      denyConsent: (input: unknown) =>
        rec("pairing.denyConsent", [input], {
          redirect: "https://chatgpt.com/connector/oauth/callback?error=access_denied",
        }),
    },
    web: {
      enrollmentStatus: () => rec("web.enrollmentStatus", [], { computerId: "test-computer", devices: web.devices }),
      createEnrollment: (input: { name: string; scopes?: WebDeviceInfo["scopes"] }) => rec("web.createEnrollment", [input], { grant: "g".repeat(43), name: input.name, scopes: input.scopes ?? ["read"], expiresAt: Date.now() + 300000, sessionTtlMs: 2592000000, computerId: "test-computer" }),
      status: () => rec("web.status", [], { ...web }),
      setEnabled: (input: { enabled: boolean; lan?: boolean }) => {
        web = {
          ...web,
          running: input.enabled,
          lan: input.lan ?? web.lan,
          urls: input.enabled ? [{ kind: "local", url: `http://127.0.0.1:${web.port}` }] : [],
        };
        return rec("web.setEnabled", [input], { ...web });
      },
      addDevice: (input: { name: string; scopes?: WebDeviceInfo["scopes"] }) => {
        const device: WebDeviceInfo = {
          id: `web-dev-${web.devices.length + 1}`,
          name: input.name,
          createdAt: 0,
          lastSeenAt: null,
          legacy: false,
          scopes: input.scopes ?? ["read"],
        };
        web = { ...web, devices: web.devices.concat(device) };
        return rec("web.addDevice", [input], { device, token: "t".repeat(43) });
      },
      revokeDevice: (input: { id: string }) => {
        const hit = web.devices.find((d) => d.id === input.id);
        web = { ...web, devices: web.devices.filter((d) => d.id !== input.id) };
        return rec("web.revokeDevice", [input], hit as WebDeviceInfo);
      },
      setTailscale: (input: { on: boolean }) => {
        web = {
          ...web,
          tailscale: {
            ...web.tailscale,
            serving: input.on,
            url: input.on && web.tailscale.host ? `https://${web.tailscale.host}` : null,
          },
        };
        return rec("web.setTailscale", [input], web.tailscale);
      },
    },
    vibeKanban: {
      preview: (input?: unknown) =>
        rec("vibeKanban.preview", [input], {
          found: false,
          dataDir: null,
          dbPath: null,
          projects: [],
          taskCount: 0,
          worktreeCount: 0,
          alreadyImported: 0,
        }),
      import: (input?: unknown) =>
        rec("vibeKanban.import", [input], {
          dataDir: null,
          dbPath: null,
          projectsAdded: 0,
          projectsReused: 0,
          threadsCreated: 0,
          threadsSkipped: 0,
          worktreesMapped: 0,
          skipped: [],
        }),
      pickDataDir: () => rec("vibeKanban.pickDataDir", [], null),
      export: () => rec("vibeKanban.export", [], null),
    },
    issues: {
      fetch: (input: unknown) =>
        rec(
          "issues.fetch",
          [input],
          opts.issueFetch ??
            ({
              ok: true,
              issue: {
                number: 12,
                title: "Fix login",
                body: "Repro steps",
                url: "https://github.com/owner/repo/issues/12",
              },
            } as FetchIssueResult),
        ),
      create: (input: unknown) =>
        rec(
          "issues.create",
          [input],
          opts.issueCreate ?? {
            ok: true as const,
            number: 1234,
            url: "https://github.com/dev/fixture/issues/1234",
          },
        ),
      list: (projectPath: string) =>
        rec(
          "issues.list",
          [projectPath],
          opts.issueList ?? { ok: true as const, issues: [] },
        ),
      setPlanStatus: (input: unknown) =>
        rec(
          "issues.setPlanStatus",
          [input],
          opts.issueSetPlanStatus ?? { ok: true as const },
        ),
    },
    servers: {
      list: (input: unknown) => rec("servers.list", [input], [] as LocalServerInfo[]),
    },
    shell: {
      reveal: (input: unknown) => rec("shell.reveal", [input], undefined),
      openPath: (input: unknown) => rec("shell.openPath", [input], undefined),
      editors: () =>
        rec("shell.editors", [], [
          { id: "cursor", name: "Cursor" },
          { id: "zed", name: "Zed" },
          { id: "finder", name: "Finder" },
        ]),
      openIn: (input: unknown) => rec("shell.openIn", [input], undefined),
    },
    devserver: {
      scripts: (input: unknown) => rec("devserver.scripts", [input], ["dev"]),
      start: (input: unknown) => {
        const script = (input as { script?: string }).script ?? "dev";
        return rec("devserver.start", [input], {
          running: true,
          script,
          url: "http://localhost:5173/",
          startedAt: Date.now(),
          lastLines: ["  Local: http://localhost:5173/"],
        } as DevServerState);
      },
      stop: (input: unknown) =>
        rec("devserver.stop", [input], { running: false } as DevServerState),
      status: (input: unknown) =>
        rec("devserver.status", [input], { running: false } as DevServerState),
    },
    terminal: {
      open: (input: unknown) => rec("terminal.open", [input], fakeTerminal()),
      write: (input: unknown) => rec("terminal.write", [input], { ok: true }),
      resize: (input: unknown) => rec("terminal.resize", [input], { ok: true }),
      read: (input: unknown) => rec("terminal.read", [input], fakeTerminal()),
      list: (input: unknown) => rec("terminal.list", [input], [] as string[]),
      close: (input: unknown) => rec("terminal.close", [input], fakeTerminal()),
      isBusy: (input: unknown) =>
        rec("terminal.isBusy", [input], { running: true, busy: false, command: null }),
      signIn: (input: { provider: string; threadId?: string | null }) =>
        rec("terminal.signIn", [input], {
          threadId: input.threadId || "__signin__",
          termId: "signin",
        }),
    },
    mentions: {
      fetchUrl: (input: { url: string }) =>
        rec("mentions.fetchUrl", [input], { label: "example.com · 1.0 KB", text: `URL: ${input.url}\n\nPage text` }),
      terminalTail: (input: unknown) =>
        rec("mentions.terminalTail", [input], { label: "2 lines · 20 B", text: "$ npm test\nok" }),
      runProblems: (input: unknown) =>
        rec("mentions.runProblems", [input], { label: "passed · 2 B", text: "ok" }),
      cancelProblems: (input: unknown) => rec("mentions.cancelProblems", [input], { ok: true }),
      gitChanges: (input: unknown) =>
        rec("mentions.gitChanges", [input], { label: "1 file · 40 B", text: "diff --git a/x b/x" }),
      listCommits: (input: unknown) =>
        rec("mentions.listCommits", [input], [] as Array<{ sha: string; short: string; subject: string }>),
      showCommit: (input: { sha: string }) =>
        rec("mentions.showCommit", [input], { label: `${input.sha.slice(0, 7)} · 1.0 KB`, text: `commit ${input.sha}` }),
    },
    simulator: {
      capabilities: (input: unknown) =>
        rec(
          "simulator.capabilities",
          [input],
          simulatorMode === "attached" ? attachedCaps : unsupportedSimulatorCaps,
        ),
      selectDeveloperDir: (input: unknown) =>
        rec(
          "simulator.selectDeveloperDir",
          [input],
          simulatorMode === "attached" ? attachedCaps : unsupportedSimulatorCaps,
        ),
      listDevices: (input: unknown) =>
        rec(
          "simulator.listDevices",
          [input],
          simulatorMode === "attached" ? attachedDevices : [],
        ),
      status: (input: unknown) =>
        rec(
          "simulator.status",
          [input],
          simulatorMode === "attached" ? attachedStatus : detachedStatus,
        ),
      attach: (input: unknown) => simMutate("simulator.attach", [input], {
        generation: 1,
        deviceUdid: "UDID-1",
        bootedBySolenta: true,
      }),
      detach: (input: unknown) =>
        rec("simulator.detach", [input], { detached: true as const }),
      takeControl: (input: unknown) =>
        simMutate("simulator.takeControl", [input], {
          generation: 2,
          deviceUdid: "UDID-1",
          bootedBySolenta: true,
        }),
      streamInfo: (input: unknown) =>
        simMutate("simulator.streamInfo", [input], {
          url: "ws://127.0.0.1:9/sim",
          token: "viewer",
          generation: 1,
          protocolVersion: 1 as const,
          maxMessageBytes: 4194304 as const,
        }),
      retryStream: (input: unknown) =>
        simMutate("simulator.retryStream", [input], {
          url: "ws://127.0.0.1:9/sim",
          token: "viewer",
          generation: 1,
          protocolVersion: 1 as const,
          maxMessageBytes: 4194304 as const,
        }),
      sendInput: (input: unknown) =>
        simMutate("simulator.sendInput", [input], { ok: true as const }),
      accessibility: (input: unknown) =>
        simMutate("simulator.accessibility", [input], {
          tree: {
            role: "Application",
            label: "Fake",
            identifier: null,
            value: null,
            enabled: true,
            selected: false,
            frame: { x: 0, y: 0, width: 390, height: 844 },
            children: [],
          },
        }),
      scrollTo: (input: unknown) =>
        simMutate("simulator.scrollTo", [input], { ok: true as const }),
      install: (input: unknown) =>
        simMutate("simulator.install", [input], { bundleId: "com.example.app" }),
      launch: (input: unknown) =>
        simMutate("simulator.launch", [input], { pid: 1 }),
      openUrl: (input: unknown) =>
        simMutate("simulator.openUrl", [input], { opened: true as const }),
      screenshot: (input: unknown) =>
        simMutate("simulator.screenshot", [input], {
          id: "art-sim",
          threadId: "t1",
          runId: null,
          source: "simulator" as const,
          kind: "image" as const,
          mimeType: "image/png" as const,
          name: "simulator.png",
          size: 12,
          createdAt: new Date(0).toISOString(),
        }),
      startRecording: (input: unknown) =>
        simMutate("simulator.startRecording", [input], {
          recordingId: "rec-1",
          startedAt: 0,
        }),
      stopRecording: (input: unknown) =>
        simMutate("simulator.stopRecording", [input], {}),
    },
    preview: {
      webmcpTools: (input: unknown) => rec("preview.webmcpTools", [input], {
        available: false, tools: [], skipped: 0, untrusted: true as const,
      }),
      webmcpInvoke: async () => { throw new Error("WebMCP fixture unavailable"); },
      webmcpCancel: (input: unknown) => rec("preview.webmcpCancel", [input], { ok: true }),
      bind: (input: unknown) =>
        rec("preview.bind", [input], {
          url: "",
          title: "",
          canGoBack: false,
          canGoForward: false,
        } as PreviewSnapshot),
      unbind: (input: unknown) =>
        rec("preview.unbind", [input], { ok: true }),
      navigate: (input: unknown) => {
        const url = String((input as { url?: string }).url ?? "");
        return rec("preview.navigate", [input], {
          url,
          title: "",
          canGoBack: false,
          canGoForward: false,
        } as PreviewSnapshot);
      },
      reload: (input: unknown) =>
        rec("preview.reload", [input], {
          url: "",
          title: "",
          canGoBack: false,
          canGoForward: false,
        } as PreviewSnapshot),
      goBack: (input: unknown) =>
        rec("preview.goBack", [input], {
          url: "",
          title: "",
          canGoBack: false,
          canGoForward: false,
        } as PreviewSnapshot),
      goForward: (input: unknown) =>
        rec("preview.goForward", [input], {
          url: "",
          title: "",
          canGoBack: false,
          canGoForward: false,
        } as PreviewSnapshot),
      info: (input: unknown) =>
        rec("preview.info", [input], {
          url: "",
          title: "",
          canGoBack: false,
          canGoForward: false,
        } as PreviewSnapshot),
      screenshot: (input: unknown) =>
        rec("preview.screenshot", [input], {
          url: "http://localhost:5173/",
          title: "",
          canGoBack: false,
          canGoForward: false,
          dataUrl: "data:image/png;base64,aaa",
        }),
      originalScreenshot: (input: unknown) =>
        rec("preview.originalScreenshot", [input], {
          dataUrl: "data:image/png;base64,full",
          image: { width: 3200, height: 2000 },
        }),
      click: (input: unknown) =>
        rec("preview.click", [input], {
          url: "",
          title: "",
          canGoBack: false,
          canGoForward: false,
        } as PreviewSnapshot),
      type: (input: unknown) =>
        rec("preview.type", [input], {
          url: "",
          title: "",
          canGoBack: false,
          canGoForward: false,
        } as PreviewSnapshot),
      setAudioMuted: (input: unknown) =>
        rec("preview.setAudioMuted", [input], {
          ok: true,
          muted: Boolean((input as { muted?: boolean }).muted),
        }),
    },
    files: {
      list: (input: unknown) => {
        const q = ((input as { query?: string }).query ?? "").toLowerCase();
        const all = ["src/App.tsx", "src/main.tsx", "README.md", "package.json"];
        const cap = Math.min(
          Math.max(Number((input as { limit?: number }).limit) || 20, 1),
          80,
        );
        return rec("files.list", [input], {
          files: all
            .filter((f) => !q || f.toLowerCase().includes(q))
            .slice(0, cap),
        });
      },
      search: (input: unknown) => {
        const q = ((input as { query?: string }).query ?? "").toLowerCase();
        const hits = [
          { path: "src/App.tsx", line: 1, text: "export function App" },
          { path: "README.md", line: 1, text: "# demo" },
        ].filter(
          (h) =>
            !q ||
            h.path.toLowerCase().includes(q) ||
            h.text.toLowerCase().includes(q),
        );
        return rec("files.search", [input], { hits });
      },
      image: (input: unknown) =>
        rec("files.image", [input], { dataUrl: null }),
      resolve: (input: unknown) => {
        const paths = ((input as { paths?: string[] }).paths ?? []).map(String);
        const known = new Set([
          "src/App.tsx",
          "src/main.tsx",
          "README.md",
          "package.json",
        ]);
        return rec("files.resolve", [input], {
          resolved: paths.map((p) => ({
            path: p,
            abs: known.has(p) ? `/tmp/wt/${p}` : null,
          })),
        });
      },
      tree: (input: unknown) =>
        rec("files.tree", [input], { entries: [], truncated: false }),
      read: (input: unknown) =>
        rec("files.read", [input], { kind: "text", size: 0, text: "" }),
    },
    fs: {
      browse: (input: unknown) => {
        const fallback: FsBrowseResult = {
          parentPath: "/Users/demo/",
          existed: true,
          entries: [
            { name: "Code", fullPath: "/Users/demo/Code" },
            { name: "Projects", fullPath: "/Users/demo/Projects" },
          ],
        };
        return rec(
          "fs.browse",
          [input],
          opts.browse?.(input) ?? fallback,
        );
      },
    },
    attachments: {
      pick: (input?: unknown) =>
        rec(
          "attachments.pick",
          input == null ? [] : [input],
          { attachments: [] },
        ),
      fromPaths: (input: unknown) =>
        rec(
          "attachments.fromPaths",
          [input],
          opts.fromPaths?.(input) ?? { attachments: [] },
        ),
      saveImage: (input: unknown) =>
        rec(
          "attachments.saveImage",
          [input],
          opts.saveImage?.(input) ?? { attachment: null },
        ),
      saveFile: (input: unknown) =>
        rec(
          "attachments.saveFile",
          [input],
          opts.saveFile?.(input) ?? { attachment: null },
        ),
      saveFolder: (input: unknown) =>
        rec(
          "attachments.saveFolder",
          [input],
          opts.saveFolder?.(input) ?? { attachment: null },
        ),
      readImage: (input: unknown) =>
        rec("attachments.readImage", [input], { dataUrl: null }),
      listWindows: () =>
        rec("attachments.listWindows", [], {
          windows: opts.snapWindows ?? [],
        }),
      captureWindow: (input: unknown) =>
        rec(
          "attachments.captureWindow",
          [input],
          opts.captureWindow?.(input) ?? { attachment: null },
        ),
      captureWindowText: (input: unknown) =>
        rec(
          "attachments.captureWindowText",
          [input],
          opts.captureWindowText?.(input) ?? { attachment: null },
        ),
      ...(opts.droppedFilePath
        ? { droppedFilePath: opts.droppedFilePath }
        : {}),
    },
    on: (channel: string, cb: unknown) => {
      calls.push({ channel: `on:${channel}`, args: [] });
      if (channel === "threads:changed") {
        threadSubs.push(cb as (t: ThreadListPush) => void);
        return () => {
          const i = threadSubs.indexOf(cb as (t: ThreadListPush) => void);
          if (i >= 0) threadSubs.splice(i, 1);
        };
      }
      if (channel === "thread:select" || channel === "project:select") {
        const sub = { channel, cb: cb as (id: string) => void };
        selectSubs.push(sub);
        return () => {
          const i = selectSubs.indexOf(sub);
          if (i >= 0) selectSubs.splice(i, 1);
        };
      }
      if (channel === "boot:ready") {
        bootReadySubs.push(cb as () => void);
        return () => {
          const i = bootReadySubs.indexOf(cb as () => void);
          if (i >= 0) bootReadySubs.splice(i, 1);
        };
      }
      if (channel === "thread:newDraft") {
        const fn = cb as (payload: {
          prompt: string;
          projectId: string | null;
        }) => void;
        newDraftSubs.push(fn);
        return () => {
          const i = newDraftSubs.indexOf(fn);
          if (i >= 0) newDraftSubs.splice(i, 1);
        };
      }
      if (channel === "stayAwake:changed") {
        stayAwakeSubs.push(cb as (s: StayAwakeStatus) => void);
        return () => {
          const i = stayAwakeSubs.indexOf(cb as (s: StayAwakeStatus) => void);
          if (i >= 0) stayAwakeSubs.splice(i, 1);
        };
      }
      if (channel === "simulator:changed") {
        simulatorSubs.push(cb as (s: SimulatorStatus) => void);
        return () => {
          const i = simulatorSubs.indexOf(cb as (s: SimulatorStatus) => void);
          if (i >= 0) simulatorSubs.splice(i, 1);
        };
      }
      if (channel === "simulator:focus") {
        return () => {};
      }
      if (channel === "pairing:consent" || channel === "ssh:prompt") {
        return () => {};
      }
      if (channel === "speech:changed") {
        speechSubs.push(cb as (s: SpeechStatus) => void);
        return () => {
          const i = speechSubs.indexOf(cb as (s: SpeechStatus) => void);
          if (i >= 0) speechSubs.splice(i, 1);
        };
      }
      detailSubs.push(cb as (d: ThreadPatch) => void);
      return () => {
        const i = detailSubs.indexOf(cb as (d: ThreadPatch) => void);
        if (i >= 0) detailSubs.splice(i, 1);
      };
    },
  } as unknown as CoderApi;

  return {
    api,
    calls,
    channels: () => calls.map((c) => c.channel),
    of: (channel) => calls.filter((c) => c.channel === channel),
    only: (channel) => {
      const hits = calls.filter((c) => c.channel === channel);
      if (hits.length !== 1) {
        throw new Error(
          `expected exactly one ${channel} call, got ${hits.length}: ${JSON.stringify(
            hits.map((h) => h.args),
          )}`,
        );
      }
      return hits[0];
    },
    emitThreads: (next) => threadSubs.forEach((cb) => cb(next)),
    emitSelect: (channel, id) =>
      selectSubs.filter((s) => s.channel === channel).forEach((s) => s.cb(id)),
    emitNewDraft: (payload) => newDraftSubs.forEach((cb) => cb(payload)),
    emitThread: (d) => detailSubs.forEach((cb) => cb(d)),
    emitBootReady: () => bootReadySubs.forEach((cb) => cb()),
    emitStayAwake: (s) => stayAwakeSubs.forEach((cb) => cb(s)),
    emitSpeech: (s) => speechSubs.forEach((cb) => cb(s)),
    liveSubscriptions: () =>
      threadSubs.length +
      detailSubs.length +
      bootReadySubs.length +
      stayAwakeSubs.length +
      simulatorSubs.length +
      speechSubs.length +
      selectSubs.length +
      newDraftSubs.length,
  };
}

/** Install on window so useCoder's resolveApi() picks it up instead of devCoder. */
export function installFakeCoder(fake: FakeCoder): void {
  (globalThis as unknown as { window: { coder: CoderApi } }).window.coder =
    fake.api;
}
