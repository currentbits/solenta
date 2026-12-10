// Typed IPC contract between the Electron main process and the React renderer.
// The preload script exposes `window.coder` implementing CoderApi.
// Invoke channel names are `${namespace}:${method}` and live in
// src/shared/ipcChannels.ts — preload and wireClient iterate that table
// (issue #623). Push channels: "threads:changed", "thread:updated",
// "thread:select", "boot:ready", plus desktop-only "simulator:changed"
// and "simulator:focus".

/**
 * Retired (#568). The IPC type stays so old callers still typecheck;
 * list() is always [] and add/update reject.
 */
export interface SpaceInfo {
  id: string;
  name: string;
}

/** Thread details "Open in" targets (#1411). */
export type EditorId =
  | "cursor"
  | "vscode"
  | "zed"
  | "idea"
  | "webstorm"
  | "pycharm"
  | "goland"
  | "rubymine"
  | "rider"
  | "clion"
  | "phpstorm"
  | "rustrover"
  | "fleet"
  | "terminal"
  | "finder";
/** localStorage key for the editor last picked in "Open in". */
export const EDITOR_PREF_KEY = "solenta:openInEditor";
export interface EditorOption {
  id: EditorId;
  name: string;
}

/** One row of the Files pane tree; `path` is repo-relative with `/`. */
export interface FileTreeEntry {
  name: string;
  path: string;
  dir: boolean;
  /** Only set when listed with showIgnored. */
  ignored?: boolean;
}

export type FilePreview =
  | { kind: "text"; size: number; text: string }
  | { kind: "image"; size: number; dataUrl: string }
  | { kind: "binary"; size: number }
  /** Raw bytes as base64 for the renderer's pdf.js viewer (#1938). */
  | { kind: "pdf"; size: number; data: string }
  | { kind: "tooLarge"; size: number };

/**
 * The other Solenta host a project or thread lives on (#1819). Absent on
 * this machine's own rows. Calls naming such a row run on that host.
 */
/** Public identity of one data directory; contains no credentials or paths. */
export interface RemoteComputerDescriptor {
  kind: "solenta";
  computerId: string;
  protocol: { min: number; max: number };
  runtimeKind: "server" | "desktop";
  platform?: string;
  arch?: string;
  version?: string;
  releaseTag?: string;
  buildSha?: string;
  capabilities?: string[];
}

export interface HostTag {
  computerId?: string;
  /** host:remotePort of the saved Connection, or its address (#1824). */
  key: string;
  label: string;
  status: SidebarHostStatus["status"];
}

/** One saved Connection shown in the sidebar (#1819). */
export interface SidebarHostStatus {
  /** Current transport route; the key above remains the computer owner. */
  activeRouteKey?: string;
  computerId?: string;
  descriptor?: RemoteComputerDescriptor;
  /** Verified alternate routes, retaining their separate credentials. */
  routes?: Array<{ key: string; host: string; remotePort: number; url?: string }>;
  key: string;
  host: string;
  remotePort: number;
  /** Set for a direct route: the host's Solenta Web origin, no SSH (#1824). */
  url?: string;
  label: string;
  status: "connecting" | "online" | "offline";
  /** Why the last connect failed or the link dropped. */
  error: string | null;
}

/** A linked computer (#1832): address and name, never its token. */
export interface PeerLink {
  computerId?: string;
  key: string;
  url: string;
  label: string;
}

export interface ProjectInfo {
  id: string;
  /** Set when the project lives on another Solenta host (#1819). */
  host?: HostTag;
  /** e.g. "acme/rocket", derived from git remote or folder name */
  slug: string;
  name: string;
  path: string;
  /**
   * Multi-folder projects (#514): extra absolute folders, in order. `path`
   * stays the primary (git, worktrees, AGENTS.md / skills / memory); agents
   * may read and search these, and write only after a per-folder grant on
   * the permission card. Local projects only.
   */
  folders?: string[];
  /** When set, the project lives on this host (user@host) and agents run over ssh. */
  remoteHost?: string;
  /** Absolute path on the remote host. Required when remoteHost is set. */
  remotePath?: string;
  /**
   * The built-in Scratch workspace (#1411): threads with no real project
   * run in an empty folder under Solenta's data dir. Not a git repo, so
   * worktree / diff / PR flows are hidden.
   */
  scratch?: boolean;
  /** Retired (#568). Stripped on store load; never written. */
  spaceId?: string;
  /** When true, a background poller starts a thread for every issue that enters plan:todo (issue #165). Absent = off. */
  autoDispatch?: boolean;
  /**
   * When true, a worktree thread whose turn finishes with commits ahead of
   * base pushes its branch and opens (or updates) a ready-for-review PR.
   * Absent = off.
   */
  autoPr?: boolean;
  /**
   * Worktree retention (#316 / #559): how many SETTLED threads keep their
   * worktree on disk. Default 10. 0 = keep everything. Reclaiming only
   * ever removes the worktree directory — the branch always survives, so
   * no commit is ever lost to GC.
   */
  worktreeRetention?: number;
  /**
   * Per-project override of settings.defaultWorktree (#1775): true/false
   * pins this project's new threads into/out of a worktree regardless of
   * the global default; null/absent follows the global setting.
   */
  defaultWorktree?: boolean | null;
  /**
   * Per-project override of settings.defaultMergeMethod (#1781): one of
   * the three methods pins it; null/absent follows the app setting (which
   * itself may follow the repo's own default). resolveMergeMethod is the
   * single place that decides what actually runs, bounded by what the
   * repo allows.
   */
  defaultMergeMethod?: MergeMethod | null;
  /**
   * User override (#610): a path relative to the project checkout. Absent
   * means Automatic (detect from favicon / solenta.json / HTML). Never an
   * absolute path.
   */
  iconPath?: string;
  /**
   * Derived data URL for the resolved icon. Main process only; never
   * persisted. Absent when the repo has no icon.
   */
  iconUrl?: string;
  /**
   * Windows doctor (#435). Only on the add/create return value when the
   * host is win32. Never persisted. Failed checks do not reject the add.
   */
  windowsDoctor?: WindowsDoctorReport;
  /**
   * Derived at list time (#521). Never persisted. Absent on remotes, on
   * plain git checkouts (the assumed default), and when the path cannot
   * be probed. Present only for Jujutsu so the UI can badge unsupported.
   */
  scm?: ProjectScmInfo;
  /**
   * Shell command run once after a new worktree is created (issue #153).
   * Async, logged as `[setup]` transcript events. Absent/null = none.
   * Cap 500 chars, same as verifyCommand.
   */
  setupCommand?: string | null;
  /**
   * Named shell commands shown as buttons in the thread header (issue #153).
   * Absent/empty = none. Cap 8.
   */
  quickActions?: ProjectQuickAction[];
  /**
   * Env vars layered into agent runs, dev servers, terminals, verify and
   * quick actions in this project (#188). PATH is dropped. Absent = none.
   */
  env?: Record<string, string>;
  /** Checked-in solenta.json commands (#1506). Never persisted. */
  repoConfig?: ProjectRepoConfig;
  /**
   * First run in a new worktree waits for setup to finish (#1506).
   * Absent = the agent starts alongside setup.
   */
  waitForSetup?: boolean;
  /**
   * New worktrees skip cloning the main checkout's node_modules before
   * setup (#396). Absent = reuse it when the lockfile matches (macOS).
   */
  setupCacheOff?: boolean;
  /** Opt in to stop managed dev servers and quick actions when their thread settles. */
  stopOnSettle?: boolean;
  /** Worktree branch prefix (#1506). Absent = "coder/". */
  branchPrefix?: string;
  /** Defaults for new threads in this project (#1501). Absent = global defaults. */
  threadDefaults?: ProjectThreadDefaults;
  /** Model routing preferences (#246). Absent = no routing. */
  modelRouting?: ProjectModelRouting;
  /**
   * Conductor Spotlight (#250 stretch). When true, one heavy app instance
   * at the project checkout hot-swaps which claimed lane it serves.
   * Absent = off.
   */
  spotlight?: boolean;
  /**
   * Last sleep-time memory consolidation fire (issue #722). Absent = never run.
   * Host-stamped; not a user-editable project field.
   */
  memoryConsolidateAt?: number | null;
  /** Last consolidation error (startRun or the run itself), if any. Cleared on a successful fire. */
  memoryConsolidateError?: string | null;
  /** Provider the last consolidation pass ran on (#1384). */
  memoryConsolidateProvider?: string | null;
  /** When the last consolidation pass ended; null while one is running (#1384). */
  memoryConsolidateDoneAt?: number | null;
  /**
   * Derived at list time (#1590). Never persisted. Absent on remotes, on
   * pathless projects, and when solenta.json has no automations section.
   */
  automationsFile?: {
    hash: string;
    trusted: boolean;
    error?: string;
    count: number;
  };
}

/**
 * Per-project defaults for NEW threads (#1501). Never changes existing
 * threads. Precedence: explicit create input > agent profile / worker pool /
 * automation > these > Settings defaults. A provider that is unknown or not
 * installed falls back to the global default; `model` applies only on the
 * provider it was picked for.
 */
export interface ProjectThreadDefaults {
  /** ProviderInfo.id, or a `<provider>:<instance>` ref (#453). Kept even when that CLI is not installed. */
  provider?: string;
  /** Model id for `provider`; absent = provider default. */
  model?: string;
  reasoningEffort?: ReasoningEffort;
  ultracode?: boolean;
  permissionMode?: PermissionMode;
  /**
   * When true, the defaults follow the last pick the user made on a new
   * (not yet run) thread in this project. Absent = off.
   */
  lastUsed?: true;
}

/** One named per-project shell command (issue #153). */
export interface ProjectQuickAction {
  stopOnSettle?: boolean;
  id: string;
  name: string;
  command: string;
}

/**
 * Commands from a checked-in solenta.json (#1506), derived at list time.
 * Project settings win field by field. They only run once the user approved
 * this `hash` for the project; pass it as runCommand's trustRepoConfig.
 * `error` set = the file is invalid and contributes no commands.
 */
export interface ProjectRepoConfig {
  setupCommand?: string;
  /**
   * Ids are `repo:<id>`, or `repo:<index>` for rows without an id. Rows
   * from solenta.local.json carry `source` (#438).
   */
  quickActions?: (ProjectQuickAction & { source?: string })[];
  /**
   * Runs in a worktree thread when it settles (#1531): an explicit settle,
   * or its PR merging/closing. Also runnable as actionId "onSettle".
   */
  onSettleCommand?: string;
  devServerStopOnSettle?: boolean;
  /**
   * Where setupCommand came from when not solenta.json: "solenta.local.json"
   * (#438) or the repo's env spec (#396), e.g. ".devcontainer/devcontainer.json".
   */
  setupSource?: string;
  /** Env from the repo's env spec (#396); applied only once trusted. */
  env?: Record<string, string>;
  /** Checked-in files the approval covers. Absent = ["solenta.json"]. */
  sources?: string[];
  hash?: string;
  trusted: boolean;
  error?: string;
}

/** Source-control probe for a local project checkout (issue #521). */
export type ProjectScmKind = "git" | "jj";
export type ProjectScmSupport = "supported" | "unsupported";

export interface ProjectScmInfo {
  kind: ProjectScmKind;
  support: ProjectScmSupport;
  /** True when `.jj` and `.git` share the working copy. Only for kind === "jj". */
  colocated?: boolean;
  /** One-line reason when unsupported. */
  detail?: string;
}

/** One Windows doctor probe (#435). Advisory — never blocks add. */
export interface WindowsDoctorCheck {
  id: "longpaths" | "gitBash" | "node22" | "wslBoundary";
  ok: boolean;
  message: string;
  /** What to do. Only when !ok. */
  fix?: string;
}

/** Result of the win32 project-add doctor. Absent off win32 and on list(). */
export interface WindowsDoctorReport {
  checks: WindowsDoctorCheck[];
}

/** Anthropic six-axis bands (#412). */
export type AgentConfigGrade = "A" | "B" | "C" | "D" | "F";

export type AgentConfigAxisId =
  | "commands"
  | "architecture"
  | "patterns"
  | "conciseness"
  | "currency"
  | "actionability";

export interface AgentConfigAxisScore {
  id: AgentConfigAxisId;
  score: number;
  max: number;
  notes: string;
}

export interface AgentConfigIssue {
  severity: "error" | "warn" | "info";
  message: string;
}

export interface AgentConfigFileReport {
  path: string;
  bytes: number;
  score: number;
  grade: AgentConfigGrade;
  axes: AgentConfigAxisScore[];
  issues: AgentConfigIssue[];
  recommendations: string[];
}

export interface AgentConfigMemoryGap {
  id: string;
  type: MemoryEntryInfo["type"];
  title: string;
}

/** Lint of a repo's AGENTS.md / CLAUDE.md against the six-axis rubric + memory. */
export interface AgentConfigDoctorReport {
  projectId: string;
  files: AgentConfigFileReport[];
  score: number;
  grade: AgentConfigGrade;
  memory: {
    considered: number;
    covered: number;
    missing: AgentConfigMemoryGap[];
  };
  issues: AgentConfigIssue[];
  recommendations: string[];
}

export interface AgentConfigPreviewFile {
  path: string;
  content: string;
  exists: boolean;
}

export interface AgentConfigPreview {
  projectId: string;
  files: AgentConfigPreviewFile[];
  /** Home-directory path leaks in the generated markdown (issue #710). */
  warnings?: string[];
}

export interface AgentConfigWriteResult {
  projectId: string;
  written: string[];
}

/** Instruction-file Fusion (#1856). */
export type FusionFileKind =
  | "agents"
  | "claude"
  | "gemini"
  | "cursor"
  | "copilot"
  | "windsurf";

export type FusionFactKey =
  | "packageManager"
  | "install"
  | "test"
  | "build"
  | "lint"
  | "format";

export interface FusionSource {
  path: string;
  /** 1-based. */
  line: number;
}

export interface FusionOption {
  value: string;
  sources: FusionSource[];
}

export interface FusionConflict {
  /** Fact key, or `line:<hash>` for near-duplicate lines. */
  id: string;
  key: FusionFactKey | "line";
  label: string;
  options: FusionOption[];
  /** Effective pick: the caller's, else the last sync's, else most-cited. */
  pick: string;
}

export interface FusionStatus {
  synced: boolean;
  /** Newest mtime of a synced file; null when not synced. */
  syncedAt: number | null;
  /** Files whose blocks say different things (CLAUDE.md's @AGENTS.md counts as AGENTS.md's). */
  disagree?: string[];
}

export interface FusionPlan {
  projectId: string;
  files: Array<{
    path: string;
    kind: FusionFileKind;
    kindLabel: string;
    hasBlock: boolean;
  }>;
  /** `fused` is the value written to the block: commands under the picked package manager. */
  agreed: Array<{ key: FusionFactKey; label: string; fused: string } & FusionOption>;
  conflicts: FusionConflict[];
  /** One unified diff per file; empty when nothing would change. */
  diffs: Array<{ path: string; diff: string; changed: boolean }>;
  status: FusionStatus;
}

export interface FusionInput {
  projectId: string;
  picks?: Record<string, string>;
  /** CLAUDE.md gets `@AGENTS.md` instead of a copy when AGENTS.md is synced. */
  importInClaude?: boolean;
  /** Ticked files. The preview uses them for the CLAUDE.md import decision. */
  paths?: string[];
}

export interface FusionSyncResult {
  projectId: string;
  written: string[];
  status: FusionStatus;
}

/** Optional remotes for projects.add. Empty/absent = local project. */
export interface AddProjectOptions {
  /** Refuse missing/non-repository paths instead of creating them. */
  requireExistingRepo?: boolean;
  remoteHost?: string;
  remotePath?: string;
  /** Another Solenta host in the sidebar (#1819): run there, by host key. */
  onHost?: string;
}

/** One directory in an `fs:browse` listing (#609). */
export interface FsBrowseEntry {
  name: string;
  fullPath: string;
  recent?: boolean;
}

export interface FsBrowseInput {
  /** Directory or partial path. Empty / `~` / `~/` lists home + recent projects. */
  path: string;
  /** SSH `user@host`. Omit/empty = this machine. */
  environment?: string | null;
  /** Active project cwd; required to resolve `./` and `../`. */
  cwd?: string | null;
  /** Another Solenta host in the sidebar (#1819): run there, by host key. */
  onHost?: string;
}

export interface FsBrowseResult {
  parentPath: string;
  entries: FsBrowseEntry[];
  existed?: boolean;
}

/**
 * Input for projects.create: a plain folder name plus the absolute path of
 * an existing parent directory. The backend mkdirs name inside parentDir,
 * git-inits it, and adds it as a project.
 */
export interface CreateProjectInput {
  name: string;
  parentDir: string;
  /** Another Solenta host in the sidebar (#1819): run there, by host key. */
  onHost?: string;
}

/** projects.clone (#1506). `name` defaults to the repo name in the URL. */
export interface CloneProjectInput {
  url: string;
  parentDir: string;
  name?: string;
  /** Caller-minted id that tags "clone:progress" pushes and cancelClone. */
  cloneId?: string;
  /** Another Solenta host in the sidebar (#1819): run there, by host key. */
  onHost?: string;
}

/** One git progress line for an in-flight clone, pushed on "clone:progress". */
export interface CloneProgressPush {
  cloneId: string;
  line: string;
}

/**
 * Patch for projects.update. An empty remoteHost string clears the remote
 * config, turning the project local again; a non-empty host requires an
 * absolute remotePath.
 */
export interface ProjectUpdateInput {
  projectId: string;
  name?: string;
  remoteHost?: string;
  remotePath?: string;
  /** Retired (#568). Ignored; never persisted. */
  spaceId?: string;
  /** When true, a background poller starts a thread for every issue that enters plan:todo (issue #165). Absent = off. */
  autoDispatch?: boolean;
  /** Open a PR when a worktree thread's turn finishes. false clears it. */
  autoPr?: boolean;
  /** Worktree retention (#316 / #559): 0 keeps everything, N > 0 sets the keep count. Default 10. */
  worktreeRetention?: number;
  /** Per-project default-worktree override (#1775); null restores "use the global setting". */
  defaultWorktree?: boolean | null;
  /** Per-project default-merge-method override (#1781); null restores "use the app setting". */
  defaultMergeMethod?: MergeMethod | null;
  /** Secondary folders (#514), absolute paths. Empty / null clears them. */
  folders?: string[] | null;
  /**
   * Relative project file to use as the icon, or null to restore
   * Automatic detection (#610).
   */
  iconPath?: string | null;
  /**
   * Worktree setup command (issue #153). Empty / null clears it.
   */
  setupCommand?: string | null;
  /**
   * Named header actions (issue #153). Empty array clears them.
   */
  quickActions?: ProjectQuickAction[];
  /** Per-project env map (#188). Empty / null clears it. */
  env?: Record<string, string> | null;
  /** #1506. false / null clears it. */
  waitForSetup?: boolean | null;
  /** #396. false / null clears it. */
  setupCacheOff?: boolean | null;
  stopOnSettle?: boolean | null;
  /** #1506. Empty / null restores "coder/"; an invalid prefix rejects. */
  branchPrefix?: string | null;
  /** New-thread defaults (#1501). Replaces the whole object; null clears. */
  threadDefaults?: ProjectThreadDefaults | null;
  /** Model routing (#246). Replaces the whole object; null clears. */
  modelRouting?: ProjectModelRouting | null;
}

/** Routing tiers (#246): cost/intelligence buckets mapped to agent profiles. */
export type ModelTier = "fast" | "balanced" | "strong";
/** "auto" classifies the first prompt; a tier is declared up front. */
export type ModelRoute = "auto" | ModelTier;

/**
 * Per-project routing (#246). Each tier names an AgentProfile id; a tier
 * with no profile keeps the thread's model. `auto` stamps new threads
 * with route "auto". Permission mode is never routed.
 */
export interface ProjectModelRouting {
  auto?: boolean;
  fast?: string;
  balanced?: string;
  strong?: string;
}

/**
 * One reclaimable worktree directory in a GC scan (#316).
 *
 * `orphan`    - no thread references the directory (crashed/reset store).
 * `retention` - a settled thread's worktree past its project's limit.
 * `blocked` names why a candidate is NOT safe to reclaim (uncommitted
 * changes, git refused). Blocked rows are shown but never pre-selected,
 * and gcClean skips them.
 *
 * `corrupt` is the exception for `fatal: not a git repository` on an
 * orphan or transient (archived / fork) dir (#642): the row is reclaimable
 * via force-delete of the directory. The branch is untouched.
 */
export interface GcCandidate {
  path: string;
  bytes: number;
  reason: "orphan" | "retention";
  threadId: string | null;
  title: string | null;
  projectId: string | null;
  branch: string | null;
  /**
   * A worktree a fork created or one whose thread is archived (#624). It does
   * not occupy the project's keep-N retention buffer and `unmerged` does not
   * hold it back — the branch outlives the directory.
   */
  transient?: boolean;
  /**
   * Git cannot treat this directory as a worktree (`fatal: not a git
   * repository`). Set on orphans and transients so GC can `fs.rm` the
   * directory and prune; never set together with `blocked` (#642).
   */
  corrupt?: boolean;
  /**
   * Commits on this branch the project's branch does not have (#601). Absent
   * when there are none. NOT a `blocked` reason — GC removes directories and
   * never branches, so the commits survive — but work nobody landed must not
   * be reclaimed by accident, so these rows are never pre-selected and boot
   * retention skips them entirely (unless `transient`).
   */
  unmerged?: number;
  blocked?: string;
}

/** Worktree disk usage rolled up per project (#316). */
export interface ProjectDiskUsage {
  projectId: string;
  worktrees: number;
  bytes: number;
}

export interface GcScanResult {
  candidates: GcCandidate[];
  usage: ProjectDiskUsage[];
  /** Total bytes of every worktree under the worktree base. */
  totalBytes: number;
}

/** Batch cleanup: one dialog, one confirm, N directories (#316). */
export interface GcCleanInput {
  paths: string[];
}

export interface GcCleanResult {
  removed: string[];
  failed: Array<{ path: string; error: string }>;
  /** Bytes reclaimed, summed from the scan sizes of removed directories. */
  bytes: number;
}

/** One Vibe Kanban project as the importer sees it (#399). */
export interface VibeKanbanPreviewProject {
  name: string;
  path: string | null;
  exists: boolean;
  taskCount: number;
  worktreeCount: number;
}

/** Detect / dry-run of a Vibe Kanban data dir. */
export interface VibeKanbanPreview {
  found: boolean;
  dataDir: string | null;
  dbPath: string | null;
  projects: VibeKanbanPreviewProject[];
  taskCount: number;
  worktreeCount: number;
  alreadyImported: number;
}

export interface VibeKanbanImportResult {
  dataDir: string | null;
  dbPath: string | null;
  projectsAdded: number;
  projectsReused: number;
  threadsCreated: number;
  threadsSkipped: number;
  worktreesMapped: number;
  skipped: Array<{ title: string; reason: string }>;
}

/**
 * One CLI session on disk (#433 Codex, #972 Grok, #970 Claude, #975 Cursor,
 * #976 OpenCode). The scan stays on the main process; the renderer cannot
 * supply a home.
 * Codex: `CODEX_HOME/sessions/YYYY/MM/DD/rollout-*-<sessionId>.jsonl`.
 * Grok: `GROK_HOME/sessions/<encoded-cwd>/<sessionId>/chat_history.jsonl`.
 * Claude: `CLAUDE_CONFIG_DIR/projects/<group>/<sessionId>.jsonl`.
 * Cursor: `CURSOR_HOME/projects/<group>/agent-transcripts/<id>/<id>.jsonl`.
 * OpenCode: `OPENCODE_HOME/opencode.db`, or the pre-1.14 JSON tree at
 * `storage/session/<projectID>/<sessionID>.json` when the db is missing
 * or has no session table.
 */
export interface CliSessionCandidate {
  sessionId: string;
  mtimeMs: number;
}

export type ThreadStatus = "idle" | "working" | "done" | "failed" | "quota-wait";

export type PermissionMode = "default" | "acceptEdits" | "plan" | "auto" | "bypassPermissions";

/**
 * Granular auto-approve toggles (#1721), after Cline's. Each on toggle
 * compiles to a governance allow rule (deny still wins). A child toggle
 * (readAll, editAll, allCommands) only counts while its parent is on.
 * Twin of electron/autoApprove.js.
 */
export interface AutoApprove {
  readProject: boolean;
  readAll: boolean;
  editProject: boolean;
  editAll: boolean;
  safeCommands: boolean;
  allCommands: boolean;
  web: boolean;
  mcp: boolean;
  notify: boolean;
}

/**
 * Computed (never persisted): whether this thread's next run is actually
 * confined. Agent × repo-location; see electron/sandbox.js.
 */
export interface ThreadSandbox {
  sandboxed: boolean;
  /** Hover/title copy: yes/no why, including where the process runs. */
  reason: string;
}

/** One row in Recently deleted (#940). Not a live ThreadInfo. */
export interface TrashedThreadInfo {
  id: string;
  title: string;
  projectId: string;
  projectSlug: string | null;
  projectMissing: boolean;
  trashedAt: number;
  expiresAt: number;
}

/** One PR linked to a thread (#1527). `repo` is owner/name when not this project. */
export interface PrLink {
  number: number;
  repo?: string | null;
  url?: string | null;
  state?: "OPEN" | "CLOSED" | "MERGED" | null;
  title?: string | null;
}

export interface ThreadInfo {
  id: string;
  projectId: string;
  /** Set when the thread lives on another Solenta host (#1819). */
  host?: HostTag;
  title: string;
  /** Started from a chat channel (#1718); results go back to that chat. */
  channel?: { kind: ChannelKind; chatId: string } | null;
  branch: string | null;
  /**
   * Recorded merge/PR base (#187). Null/absent = repo default
   * (`origin/HEAD` → `main`). Set at thread create or via
   * `threads.setBaseBranch` so stacked threads (schema → API → UI)
   * land on that branch instead of main. Locked after the first PR.
   */
  baseBranch?: string | null;
  /**
   * Isolated start snapshot (#948 workers, #1223 Best of N). The source's
   * committed HEAD at fork time. Separate from `baseBranch` (merge/PR
   * destination). Uncommitted source edits are not copied.
   */
  leadSnapshotSha?: string | null;
  /** Branch name that owned `leadSnapshotSha` when the fork was created. */
  leadSnapshotBranch?: string | null;
  /**
   * Source worktree/checkout had uncommitted edits at fork. The candidate
   * inherits committed HEAD only; those edits are not copied.
   */
  leadSnapshotDirty?: boolean;
  prNumber: number | null;
  /** Set alongside prNumber so the badge can link out without calling gh. */
  prUrl: string | null;
  /**
   * Linked PRs for this thread (#1527). Includes the primary (`prNumber`)
   * and extras, including PRs in other repos. Absent on older rows;
   * readers treat `[prNumber]` as the list.
   */
  prLinks?: PrLink[];
  status: ThreadStatus;
  /** Short reason a run failed ("Run error: ..."), null otherwise. Set when status becomes "failed" or "quota-wait", cleared when a run starts. */
  lastError: string | null;
  /** Semantic kind for the current lastError; null for ordinary failures. */
  lastErrorKind: "context-overflow" | "cli-upgrade" | "writer-lock" | null;
  /**
   * Provider quota-wait (#462): epoch ms when the thread will auto-resume.
   * Only meaningful while status is "quota-wait". Distinct from snooze
   * (visibility only) and from Solenta's own budget cap (#286).
   */
  quotaWaitUntil?: number | null;
  /**
   * Waiting for a run slot under settings.maxConcurrentRuns (issue #166).
   * Queue order is `at` ascending across all threads; Stop leaves the queue.
   */
  runQueue?: { at: number } | null;
  /**
   * One-shot: this thread already woke from a quota-wait. The next quota
   * error fails the turn instead of parking again. Cleared on a human turn.
   */
  quotaWaitResumed?: boolean;
  /**
   * Per-thread auto-resume override. null/absent inherits the global
   * settings.quotaWaitAutoResume (default on). false is the opt-out.
   */
  quotaWaitAutoResume?: boolean | null;
  /**
   * Provider ids already tried during quota failover this turn (#711).
   * Cleared on a human turn. Absent on threads that have never failed over.
   */
  quotaFailoverTried?: string[];
  createdAt: number;
  /**
   * Last REAL activity: a message appended, a run status change, or a title
   * change. Internal mutations (permission mode, worktree bookkeeping, store
   * migration) must NOT bump this; the sidebar age label derives from it.
   */
  updatedAt: number;
  /** Set while a run is active on this thread; drives the Working elapsed label. */
  runStartedAt: number | null;
  /**
   * Stamp of a user stop mid-run (issue #183). Stays set while the thread
   * sits idle afterwards so a stopped worker is distinguishable from a fork
   * that never ran; cleared when a new run starts on the thread.
   */
  stoppedAt?: number | null;
  /**
   * Crew notices queued for this lead before a restart, held until the
   * user resumes the crew (#1426). Absent/null when nothing is held.
   */
  heldNotices?: number | null;
  /**
   * When the app gave this thread its one automatic turn after a restart
   * interrupted its run (issue #1512 I3). Cleared by the next human turn.
   */
  autoResumedAt?: number | null;
  /**
   * True while the active run is blocked on the user (a permission prompt or
   * an agent question). Only meaningful when status is "working" — the
   * sidebar renders Waiting instead of Working. Cleared when the prompt is
   * answered and defensively at the next run start (a killed CLI can leave
   * it stale, but the working guard keeps a stale flag invisible).
   */
  awaitingInput?: boolean;
  /**
   * An agent question awaiting an answer, PERSISTED (issue #647). Unlike
   * PendingPermissionInfo.questions — which is claude's blocking permission
   * prompt and dies with the run — this outlives the turn, because grok and
   * kimi finish their turn after asking. Answering it is just the next user
   * message: sending anything on the thread clears it, and Dismiss calls
   * threads.clearQuestion.
   */
  pendingQuestion?: PendingQuestionCard | null;
  /**
   * An agent secret request (issue #1531), PERSISTED like pendingQuestion.
   * Holds only the name and prompt: the value the user types goes to
   * threads.answerSecret and lives in main-process memory, never here.
   */
  pendingSecret?: PendingSecretCard | null;
  /**
   * A plan awaiting approval, PERSISTED (issue #707). Claude asks to leave
   * plan mode over the live permission channel (ExitPlanMode); other
   * providers finish the turn with the plan as assistant text, so the card
   * has to outlive the run. Approving stores ThreadInfo.plan and leaves
   * plan mode via threads.respondPermission; Keep planning dismisses it.
   * Cleared by startRun (a new message supersedes the card).
   */
  pendingPlan?: PendingPlanCard | null;
  /**
   * External MCP pairing that launched this thread (#157). Null/absent on
   * ordinary in-app threads. `pendingExternalApproval` means the run has
   * not started; Approve in the thread view calls pairing.approve.
   */
  pairingId?: string | null;
  pairingLabel?: string | null;
  pendingExternalApproval?: boolean;
  pendingExternalPrompt?: string | null;
  /**
   * Epoch ms of the last stream event the provider CLI produced on the active
   * run (issue #314). Absent/null until the run emits anything. Feeds the turn
   * watchdog; a run whose CLI hangs keeps runStartedAt but stops moving this.
   */
  lastEventAt?: number | null;
  /**
   * Epoch ms when the turn watchdog flagged the active run as quiet — no
   * stream event for the stall window, and not awaitingInput (issue #314).
   * Null/absent = healthy. ADVISORY ONLY: the run is not killed, so a
   * slow-but-alive CLI clears this by emitting anything. Only meaningful
   * while status is "working".
   */
  stalledAt?: number | null;
  /** Archived threads keep their history but are hidden from the default sidebar list. */
  archived: boolean;
  /** Set when this thread was imported from a Vibe Kanban card (#399). */
  vibeKanbanTaskId?: string | null;
  /**
   * Explicit settle lifecycle override. "settled" pins the thread
   * into the settled fold; "active" pins it OUT (suppresses auto-settle);
   * null means no override, resolution falls to PR state and inactivity.
   * The backend clears a "settled" override on real activity (a new run),
   * so an override never goes stale silently.
   */
  settledOverride: "settled" | "active" | null;
  /** Epoch ms when the current override was accepted; null without one. */
  settledAt: number | null;
  /**
   * Source thread id when this thread was created by fork/hand-off; null
   * otherwise. While set AND sessionId is null, the runner prefixes the
   * FIRST turn's prompt with one context block built from the source
   * thread's last assistant message (a hand-off summary, not a replay).
   * After that first turn the session carries its own context.
   */
  handoffFrom: string | null;
  /**
   * Multi-repo task (#263): threads sharing this id are one task, one thread
   * per repo. The id is the thread the task was first extended from. Each
   * thread still only writes in its own project. Absent = not grouped.
   */
  taskGroupId?: string;
  /**
   * Cached thread recap (#239), rebuilt after each successful turn. Detail
   * only: stripped from sidebar rows. Absent before the first finished turn.
   */
  recap?: ThreadRecap | null;
  /**
   * Ghost next-prompt suggestion (#1806, Labs opt-in): one short instruction
   * fm guessed the user might give next, cached after a successful turn on
   * this thread. Cleared on the next run start (electron/runner.js) so a
   * stale suggestion never survives into an unrelated turn. Null/absent
   * shows no ghost.
   */
  nextPromptSuggestion?: string | null;
  /**
   * Epoch ms when the user pinned this thread; null = unpinned. Pinned
   * threads render first and NEVER auto-settle. Pin and an
   * explicit settle are mutually exclusive: setPinned(true) clears a
   * "settled" override, setSettled("settled") clears the pin — conflicts
   * can then only arise from raced writes, not normal use.
   */
  pinnedAt: number | null;
  /**
   * Manual drag order within its section (#1769). Null/absent = unordered:
   * the thread sorts after every keyed thread in that section, in today's
   * order. Only read inside the pinned and active sections of the flat
   * sidebar (buildFlatSidebar) — settled/snoozed/archived ignore it.
   * Dragging (or Alt+Shift+ArrowUp/Down) assigns a fresh midpoint between
   * its new neighbors; the section renumbers itself when keys collapse too
   * close to divide further. See src/threadOrder.ts.
   */
  sortKey?: number | null;
  /**
   * Snooze: hidden from the attention list until this epoch ms passes.
   * Snooze is VISIBILITY ONLY — it never touches the agent, suspends a pin
   * without clearing it, and beats settle classification. A live snooze
   * also silences desktop notifications. A snoozed thread wakes early
   * ("raises its hand") when something outranks the snooze: a FRESH
   * failure, a run completion newer than snoozedAt, or awaitingInput.
   * Timer wakes are derived client-side — no event fires when
   * snoozedUntil passes. After wake, a Woke pill stays until visit.
   */
  snoozedUntil: number | null;
  /** Epoch ms when the snooze was set; the raised-hand comparisons anchor here. */
  snoozedAt: number | null;
  /**
   * Muted: this thread never posts a desktop notification, however loud its
   * run gets. Notification-only — it does not hide the thread, pause it, or
   * change settle classification. For fan-outs where every worker settling
   * would otherwise ping (issue #87).
   */
  muted: boolean;
  /**
   * Ejected: the raw CLI/Desktop owns this provider session. Solenta must
   * not `exec resume` the stored sessionId (issue #554). A user send may
   * start a fresh session. Absent/false on ordinary threads.
   */
  ejected: boolean;
  /**
   * Teleport (#1702): this thread now runs on another Solenta host. Runs
   * here are refused until Teleport back. `pending` while the send is in
   * flight; `threadId` is the copy on that host. Absent otherwise.
   */
  teleportedTo?: TeleportTarget & {
    threadId?: string;
    pending?: boolean;
    at?: number;
  } | null;
  /** Teleport (#1702): this thread arrived from another host. */
  teleportedFrom?: { threadId: string; at: number } | null;
  /**
   * Workers this lead forked onto other computers (#1821). They run and
   * live there; `out` while a finish notice is still owed.
   */
  remoteWorkers?: Array<{ threadId: string; hostKey: string; hostLabel: string; title: string | null; out?: boolean }> | null;
  /** This thread is a worker another computer's lead forked here (#1821). */
  crewRelay?: { leadId: string; leadTitle: string | null } | null;
  /**
   * Free-text user scratch pad (issue #194). Empty string when unset.
   * Never bumps updatedAt. Purely user-facing: the agent never reads it
   * (this is NOT agent memory).
   */
  notes: string;
  /**
   * User-selected transcript bookmarks (issue #1217). Stable message IDs
   * plus a bounded excerpt/optional label. Empty/absent when unset. Never
   * bumps updatedAt. Purely user-facing: the agent never reads them.
   * A pin whose messageId is gone (rewind, overflow, delete) stays listed
   * as unavailable — it must not retarget another message.
   */
  messagePins?: ThreadMessagePin[];
  /**
   * User-defined categorization labels (issue #789). Lowercase, trimmed,
   * deduped; empty array when unset. Never bumps updatedAt. Purely
   * user-facing: the agent never reads them. Sidebar groups/filters on these.
   */
  tags: string[];
  /**
   * One-tap estimate of time this thread saved the user (issue #401).
   * Null/absent = never asked or never answered; the transcript card asks
   * once a run completes. Never bumps updatedAt.
   */
  feltEstimate?: FeltEstimate | null;
  /**
   * Hard budget cap (#286). Harness state on the row, never the transcript,
   * so compaction cannot drop it. Absent = no cap. Set from an applied agent
   * profile, the firing automation, or threads.setBudget; forks inherit it.
   */
  budget?: ThreadBudget;
  /**
   * Follow-up typed while a run was active (issue #92/#137); flushed at the
   * next settle. Persisted on the thread so a reload cannot drop it and the
   * sidebar can show a queue pending on an unselected thread.
   */
  queued: {
    prompt: string;
    /**
     * One string per mid-run thought (issue #809). `prompt` stays the
     * joined drain text (`items.join("\\n\\n")`) so main's FIFO send is
     * unchanged. Absent on old rows — split `prompt` once to migrate.
     */
    items?: string[];
    /** All of the queue's files: the flattened itemAttachments. */
    attachments?: AttachmentInfo[];
    /**
     * The files each item was queued with, index for index (#1512), so a
     * drained item sends only its own. Absent on old rows: their files all
     * belong to the first item.
     */
    itemAttachments?: AttachmentInfo[][];
    /**
     * Why the last delivery attempt failed (issue #314). Set by the main
     * process when draining the queue at a run terminal throws; the prompt
     * STAYS queued so nothing is lost and the composer can offer a retry.
     * Cleared on the next attempt.
     */
    error?: string | null;
    /** Set when the queued blob came from another thread (issue #551). */
    fromThread?: { id: string; title: string };
    /** True when every line in the blob is inbound (no user follow-up mixed in). */
    inbound?: boolean;
    /** True when the inbound card is already in the transcript. */
    posted?: boolean;
  } | null;
  /**
   * What this thread does with messages from other threads (issue #551).
   * Absent / unset = accept. Consent is the receiver's.
   */
  crossThreadInbound?: CrossThreadInbound;
  /**
   * Epoch ms of the last time the user LOOKED at this thread. Stamped by the
   * main process inside threads.get — selecting a thread IS visiting it; no
   * separate markVisited channel. Unread = updatedAt > lastVisitedAt. Null on
   * legacy threads (renderer treats null as visited-at-creation so old
   * threads don't all light up on upgrade).
   */
  lastVisitedAt: number | null;
  /**
   * Last KNOWN PR state, persisted when prStatus/createPr succeed and by the
   * main-process background refresher (refreshPrStates). That refresher runs
   * async/serialized gh (never execFileSync) every ~5 min plus once shortly
   * after startup, skips archived + terminal MERGED/CLOSED, and stays silent
   * on non-GitHub origins / gh failures so it cannot reintroduce the old
   * prStatus main-process freeze or permanent non-GitHub error. Selecting a
   * thread still refreshes via prStatus. MERGED/CLOSED auto-settle the
   * thread; OPEN blocks inactivity auto-settle entirely.
   */
  prState: "OPEN" | "CLOSED" | "MERGED" | null;
  /**
   * Last known GitHub mergeability (issue #524). Set by prStatus when gh
   * returns `mergeable`. CONFLICTING flips the header next-action to
   * Update from main. Null when unknown or the PR is gone.
   */
  prMergeable?: "MERGEABLE" | "CONFLICTING" | "UNKNOWN" | null;
  /**
   * PR watch-and-wake switch (#1493 D). null/absent = on, except threads
   * made by checkoutPr (someone else's PR), which store false.
   */
  prWatch?: boolean | null;
  /** Watch bookkeeping for the current PR; null until first seen. */
  prWatchState?: PrWatchState | null;
  /**
   * Verification gate (issue #296): a shell command the thread must pass
   * before a run may land "done". Null/empty = unarmed, runs settle on the
   * agent's word alone. Run in the thread's worktree (project root when the
   * thread has none) at every successful run terminal, so "done" means
   * proven, not claimed.
   */
  verifyCommand: string | null;
  /** Evidence from the latest verification attempt; null before the first. */
  verify: VerifyResult | null;
  /**
   * GitHub issue this thread was started from (planboard / "Start task").
   * Absent/null when unknown; the first user prompt is also scanned for
   * `GitHub issue #N:` as a fallback (issue #420).
   */
  issueNumber?: number | null;
  /**
   * Delayed post-merge re-check (issue #420). Absent/null until a PR
   * merges on a thread that has a verify command. 'Merged' is not 'worked'.
   */
  postMergeVerify?: PostMergeVerify | null;
  /** Agent harness backing this thread: a ProviderInfo.id ("claude", "codex", "grok", "opencode", "cursor", "simulate"). */
  provider: string;
  /** Named instance of `provider` (#453); absent on the base provider. */
  providerInstance?: string | null;
  /**
   * AgentProfile the thread is running under (#262). Set by
   * threads.applyAgentProfile; cleared by a manual provider / effort /
   * permission pick. Its `policy` gates Claude tool calls. An id that no
   * longer matches a saved profile means "no profile".
   */
  agentProfileId?: string | null;
  /** Model override passed to the provider CLI when set (e.g. claude --model). */
  model: string | null;
  /** Provider session id, persisted after the first turn so follow-ups resume context. */
  sessionId: string | null;
  /** Last fresh-context divider; earlier visible history is excluded from provider context. */
  contextBoundaryId?: string | null;
  freshContextPending?: boolean;
  /**
   * One-shot context replay (issue #254). Set by `threads.rewind`, which
   * clears sessionId because a CLI session cannot be rewound: the next turn
   * therefore starts a FRESH session and the runner prefixes its prompt with
   * a digest of this thread's own RETAINED transcript tail (same builder as
   * the hand-off prefix, source = this thread). Cleared when that turn starts,
   * so it never leaks into turn two.
   */
  replayContext?: boolean;
  /** Passed to the provider CLI (claude --permission-mode). Sticky per thread. */
  permissionMode: PermissionMode;
  /**
   * Auto-approve toggles (#1721). Absent/null: none set, the menu shows
   * what permissionMode implies. Set via setPermissionMode's autoApprove.
   */
  autoApprove?: AutoApprove | null;
  /**
   * Computed at read time (#436). Whether the next run is actually confined
   * (agent × repo location). Absent on store rows and older fixtures.
   */
  sandbox?: ThreadSandbox;
  /**
   * Reasoning effort for this thread, or null to use the provider's default.
   * Ignored by providers whose `efforts` list is empty.
   */
  reasoningEffort: ReasoningEffort | null;
  /**
   * Model for plan-mode turns (#1716); absent/null = plan on `model`. Only
   * honoured when the provider has `supportsPlanModel`.
   */
  planModel?: string | null;
  /** Effort for plan-mode turns; absent/null keeps `reasoningEffort`. */
  planReasoningEffort?: ReasoningEffort | null;
  /**
   * Codex live web search (`codex exec --search`). False/absent on every
   * other provider and on older store rows. Ignored at spawn unless the
   * provider advertises `supportsSearch`.
   */
  webSearch?: boolean;
  /**
   * Fast / priority tier (#1529). Sent only for a model whose ModelInfo
   * lists `fast`; absent on older store rows.
   */
  fast?: boolean;
  /** Session mode: xhigh effort plus dynamic workflows on supported Claude models. */
  ultracode?: boolean;
  /**
   * Agent-facing browser access (issue #1797). Default true (absent on
   * older store rows reads as on). `false` turns off the Browser pane's
   * MCP/preview tool for this thread only — the user can still drive the
   * pane by hand either way.
   */
  browserAccess?: boolean;
  /**
   * Pending model route (#246), consumed by the first turn: "auto"
   * classifies the prompt, a tier is declared. Absent/null = manual pick.
   */
  route?: ModelRoute | null;
  /**
   * CLI custom agent the thread runs as (`--agent <name>`, issue #172), or
   * null/absent for the CLI default. Cleared on provider switch.
   */
  agent?: string | null;
  /** Absolute path of the thread's git worktree, when one was set up. */
  worktreePath: string | null;
  /** Numbered merge-queue lane (#346). Absent when the thread has no lane. */
  lane?: MergeLaneBeat | null;
  /**
   * Durable worker→lead integrate receipts on an orchestrator lead
   * (issue #954). Absent on ordinary threads. Survives worker cleanup.
   */
  integrationReceipts?: CrewIntegrationReceipt[];
  /**
   * Worktree requested but not yet created — it materializes at first run
   * (lazily), so a thread that never runs leaves nothing on disk.
   */
  pendingWorktree?: boolean;
  /**
   * Draft strip "Start from origin" (#1411): the lazy worktree starts from
   * the freshly fetched origin copy of the base, not the local branch.
   */
  worktreeFromOrigin?: boolean;
  /** How long creating the worktree took (ms), for the transcript line. */
  worktreeSetupMs?: number | null;
  /**
   * Orchestrator thread: the first prompt is forked to a worker that holds
   * the worktree and does the work, instead of running here (issue #202).
   * Cleared once that fork happens; later prompts run this thread's own LLM.
   */
  pendingFork?: boolean;
  /**
   * True on orchestration workers forked from a lead (issue #30 / #954).
   * Absent/false on ordinary threads. Header Merge must not silently
   * retarget these at the lead; the lead Integration view owns staging.
   */
  orchWorker?: boolean;
  /**
   * In-session subagents spawned via the Agent tool, tracked by the runner
   * from the CLI stream (issue #21). Newest-last, capped to 20 rows.
   */
  subagents?: SubagentInfo[];
  /**
   * The agent's live working plan, mirrored by the runner from its todo list
   * (claude TodoWrite) and shown on the Planboard next to the GitHub issues
   * (issue #76). Absent until the agent writes a todo list; the newest list
   * replaces the previous one and outlives the run.
   */
  planSteps?: PlanStep[];
  /**
   * The last plan the user APPROVED (ExitPlanMode), kept so the thread's plan
   * card outlives the approval prompt (issue #75). Truncated on write — this
   * rides every threads:changed push. Absent until a plan is approved; a
   * rejected plan never lands here and the newest approved plan replaces it.
   */
  plan?: string;
  /**
   * Hypothesis ledger (issue #303): approaches the agents on this thread tried
   * and how each turned out. Written only by the coder-threads MCP tool
   * `hypothesis_record` — never inferred from the transcript. Newest-last,
   * capped to HYPOTHESES_MAX. Absent until an agent records one.
   */
  hypotheses?: Hypothesis[];
  /**
   * Suggested-work chips (issue #550): out-of-scope findings the agent
   * offered as one-click follow-up work. Written only by the coder-threads
   * MCP tool `work_suggest`; resolved by threads.resolveSuggestion or the
   * agent's `work_dismiss` tool. Absent until an agent suggests something.
   */
  suggestions?: WorkSuggestion[];
  /** Inert connector changes awaiting review on the owning desktop. */
  mcpProposals?: McpProposal[];
  /**
   * Spec mode (issue #269): the thread writes three gated artifacts before it
   * writes code. Absent = normal thread. Set by threads.startSpec, advanced
   * one stage per approval in threads.reviewSpec, cleared by threads.stopSpec.
   */
  spec?: ThreadSpec;
  /**
   * Hunk hashes the user marked reviewed (issue #421). The itinerary skips
   * these until the hunk body changes. Absent → none accepted yet.
   */
  reviewAcceptedHunks?: string[];
  /**
   * Teach mode (issue #373): hints-not-solutions persona, TODO(human)
   * markers, and skill-gated autonomy. Absent/null = off. Set by
   * threads.startTeach or threads.create({ teach: true }); cleared by
   * threads.stopTeach. Copied onto forks so an orchestrator crew stays
   * in teach mode across providers.
   */
  teach?: ThreadTeach | null;
  /**
   * Standing goal (`/goal`, issue #1531). Set and cleared by
   * threads.setGoal. Codex syncs it to its native thread goal and reports
   * status back; other providers get it appended to each prompt and stay
   * "active". Absent = never set, null = cleared.
   */
  goal?: ThreadGoal | null;
  /**
   * Ask mode (issue #392): read-only repo Q&A from the code index and
   * memory. Never a worktree, never tools, never the daily budget.
   * Absent/false = off. Set by threads.startAsk or threads.create({ ask: true });
   * cleared by threads.stopAsk. Copied onto forks; a worker of an Ask
   * thread does not get a worktree.
   */
  ask?: boolean;
  /**
   * Sleep-time memory consolidation (issue #722): memory-tools-only pass.
   * Absent/false = ordinary thread. Host-minted; never a worktree.
   * Hidden from the sidebar / search / agent summaries.
   */
  memoryConsolidate?: boolean;
  /**
   * Side questions (issue #471): `/btw` cards on this thread. Not a new
   * thread, not the live turn, not the follow-up queue. Newest-last.
   * Absent → none. Dismiss removes a row; promote queues it as a follow-up.
   */
  btw?: BtwCard[];
}

/** threads.search input. threadIds scopes the scan before the cap (#1201). */
export interface ThreadSearchInput {
  query: string;
  threadIds?: string[];
}

/** threads.search reply: up to 50 hits; truncated when more matched. */
export interface ThreadSearchResult {
  threads: ThreadInfo[];
  truncated: boolean;
}

/** threads.searchMessages input (#1761): words ANDed, case-insensitive. */
export interface ThreadSearchMessagesInput {
  query: string;
  threadIds?: string[];
}

/** One message-search hit: snippet is ~120 chars around the first match. */
export interface ThreadSearchMessagesHit {
  threadId: string;
  messageId: string;
  snippet: string;
  createdAt: number;
}

/** threads.searchMessages reply: up to 30 hits, newest first, max 3/thread. */
export interface ThreadSearchMessagesResult {
  hits: ThreadSearchMessagesHit[];
  truncated: boolean;
}

/** One `/btw` side-question card (issue #471). */
export type BtwStatus = "running" | "done" | "error";
export type BtwSource = "fm" | "print" | "retrieval";
export interface BtwCard {
  id: string;
  question: string;
  status: BtwStatus;
  createdAt: number;
  answer?: string;
  error?: string;
  source?: BtwSource;
}

/** One code-index symbol for the review itinerary reuse scan. */
export interface ReviewSymbol {
  name: string;
  path: string;
}

/** Extras the Changes panel needs to build a review itinerary. */
export interface ReviewContext {
  annotation: unknown;
  symbols: ReviewSymbol[];
  acceptedHunks: string[];
}

/** Autonomy ladder while Teach mode is on (issue #373). */
export const TEACH_AUTONOMY_LEVELS = ["hint", "review", "pair"] as const;
export type TeachAutonomy = (typeof TEACH_AUTONOMY_LEVELS)[number];

/**
 * Passed teach_review counts that promote autonomy.
 * 0..2 hint, 3..7 review, 8+ pair.
 */
export const TEACH_REVIEW_THRESHOLDS = { review: 3, pair: 8 } as const;

/** Codex native goal statuses; other providers only ever use "active". */
export type ThreadGoalStatus =
  | "active"
  | "paused"
  | "blocked"
  | "usageLimited"
  | "budgetLimited"
  | "complete";

/** A thread's standing goal (issue #1531). */
export interface ThreadGoal {
  objective: string;
  status: ThreadGoalStatus;
  /** Tokens spent on the goal, when the provider reports it (Codex). */
  tokensUsed?: number;
  setAt: number;
}

/** A thread's teach-mode state (issue #373). */
export interface ThreadTeach {
  autonomy: TeachAutonomy;
  /** Human TODO(human) fills the agent has reviewed as correct. */
  reviewsPassed: number;
}

/** The three gated spec artifacts, in the order they are approved (issue #269). */
export const SPEC_ARTIFACTS = ["requirements", "design", "tasks"] as const;
export type SpecArtifact = (typeof SPEC_ARTIFACTS)[number];
/** "build" is the post-gate stage: all three approved, code may finally be written. */
export type SpecStage = SpecArtifact | "build";

/** Spec folder relative to the thread's worktree: artifacts diff like code. */
export const SPEC_DIR = ".solenta/specs";

/** A thread's spec-mode state (issue #269). The artifacts live on disk. */
export interface ThreadSpec {
  /** Folder name under SPEC_DIR holding this thread's artifacts. */
  slug: string;
  stage: SpecStage;
  /** The current stage's artifact is submitted and waiting on the user. */
  awaitingApproval: boolean;
}

/** Cap for ThreadInfo.notes / threads.setNotes (issue #194). */
export const THREAD_NOTES_MAX = 2000;

/**
 * Terminal "thread" for a Sign in with no thread open (#1501): a shell in
 * the home directory. Thread ids are UUIDs, so this cannot collide.
 * Mirrored in electron/ipc-devserver.js.
 */
export const SIGNIN_TERMINAL_ID = "__signin__";

/** Per-thread transcript bookmarks (issue #1217). Mirror electron/messagePins.js. */
export const THREAD_MESSAGE_PINS_MAX = 20;
export const THREAD_MESSAGE_PIN_EXCERPT_MAX = 120;
export const THREAD_MESSAGE_PIN_LABEL_MAX = 80;

/** One user-selected transcript bookmark. Identity is messageId, never position. */
export interface ThreadMessagePin {
  messageId: string;
  /** Bounded excerpt captured at pin time. Not the full body. */
  excerpt: string;
  /** Optional short user label. Absent/empty falls back to excerpt. */
  label?: string;
  /** Epoch ms when the pin was added. */
  pinnedAt: number;
}

/**
 * One-tap estimate of how much time a finished thread saved the user
 * (issue #401, the "felt" half of felt-vs-actual). Recorded once, from the
 * transcript card shown when a run completes; "declined" means the user
 * dismissed the prompt, so the card stays gone without inventing a number.
 * The "actual" half is never estimated — it comes from the fleet evidence
 * (wall clock, agent-active time) and the two meet in src/fleet.ts.
 */
export type FeltEstimate =
  | { kind: "saved"; savedMs: number; at: number }
  | { kind: "declined"; at: number };

/** One-tap buckets offered by the felt-estimate card (issue #401). */
export const FELT_ESTIMATE_BUCKETS_MS: readonly number[] = [
  15 * 60 * 1000,
  30 * 60 * 1000,
  60 * 60 * 1000,
  2 * 60 * 60 * 1000,
  4 * 60 * 60 * 1000,
];

/** Cap for a felt estimate so a corrupt/typed value cannot skew the rollup. */
export const FELT_ESTIMATE_MAX_MS = 7 * 24 * 60 * 60 * 1000;

/** Per-thread ledger caps: rows kept, chars per claim, chars per reason. */
export const HYPOTHESES_MAX = 50;
export const HYPOTHESIS_CLAIM_MAX = 200;
export const HYPOTHESIS_REASON_MAX = 500;

/**
 * What an agent tried, and how it turned out. "invalidated" is the point of
 * the feature: a ruled-out approach is what stops the next agent (or the next
 * best-of-N fork) from re-treading a dead end.
 */
export type HypothesisStatus = "validated" | "invalidated" | "inconclusive";

/** One entry of a thread's hypothesis ledger (issue #303). */
export interface Hypothesis {
  /** Stable id, unique within the thread (write timestamp + a counter). */
  id: string;
  /** The approach, one line, truncated to HYPOTHESIS_CLAIM_MAX. */
  claim: string;
  status: HypothesisStatus;
  /** The evidence behind the verdict, truncated to HYPOTHESIS_REASON_MAX. Empty when the agent gave none. */
  reason: string;
  at: number;
}

/* --------------------------------------------------- suggested work chips */

/** Per-thread suggested-work caps: rows kept, chars per title, chars per prompt. */
export const SUGGESTIONS_MAX = 20;
export const SUGGESTION_TITLE_MAX = 120;
export const SUGGESTION_PROMPT_MAX = 4000;

/**
 * Lifecycle of a suggested-work chip (issue #550). "open" renders as a chip;
 * every other status hides it. Dismissal is per-thread and permanent — a
 * dismissed chip never comes back, and nothing is ever auto-started.
 */
export type WorkSuggestionStatus = "open" | "started" | "filed" | "dismissed";

/**
 * Out-of-scope work the agent noticed mid-run (issue #550). Written only by
 * the coder-threads MCP tool `work_suggest` — never parsed out of the
 * transcript. Newest-last on the thread, capped to SUGGESTIONS_MAX.
 */
export interface WorkSuggestion {
  /** Stable id, unique within the thread (write timestamp + a counter). */
  id: string;
  /** Chip label, one line, truncated to SUGGESTION_TITLE_MAX. */
  title: string;
  /**
   * Self-contained prompt for the new thread (and issue body when filed),
   * truncated to SUGGESTION_PROMPT_MAX. Self-contained because the fork only
   * carries a digest, not the suggesting thread's context.
   */
  prompt: string;
  status: WorkSuggestionStatus;
  at: number;
  /** Thread started from this chip, set when status is "started". */
  startedThreadId?: string;
  /** Issue filed from this chip, set when status is "filed". */
  issueNumber?: number;
}

/* ------------------------------------------------------- crew task list */

/** Caps for the shared task list (issue #277). */
export const CREW_TASK_TITLE_MAX = 200;
export const CREW_TASK_NOTE_MAX = 2000;
export const CREW_TASKS_MAX = 100;
/**
 * Loop guardrail: a task may be claimed this many times before the crew has
 * to stop and escalate. Prevents a worker (or two workers in turn) grinding
 * the same failing task forever.
 */
export const CREW_TASK_ATTEMPT_CAP = 3;
/**
 * Loop guardrail: consecutive machine-delivered turns (worker notices, peer
 * messages, unblock wake-ups) on one thread with no human in between.
 * Reset by any user-sent prompt.
 */
export const CREW_AUTO_TURN_CAP = 25;

/**
 * "open" is claimable once every task in `needs` is done — blocked-ness is
 * derived from the graph, never stored, so completing a task unblocks its
 * dependents with no second write to go stale.
 */
export type CrewTaskStatus = "open" | "claimed" | "done";

/** One attempt at a task: who claimed it and when it was given back. */
export interface CrewTaskAttempt {
  /** Thread that claimed it. */
  threadId: string;
  at: number;
  /** Why the attempt ended, when it ended without completing. */
  outcome?: string;
}

/**
 * One entry of a crew's shared task list (issue #277). Tasks belong to the
 * crew ROOT thread (the orchestrator at the top of the handoffFrom chain);
 * every worker in that crew sees the same list and self-claims from it.
 */
export interface CrewTask {
  /** Short id, unique within the crew ("t1", "t2") — agents quote it. */
  id: string;
  title: string;
  /** Task ids that must be done before this one may be claimed. */
  needs: string[];
  status: CrewTaskStatus;
  /** Thread that holds the claim, null when open or done. */
  owner: string | null;
  /** Result of a done task: a summary, or a `branch:path` artifact ref. */
  note: string;
  /** Claim history, oldest first — drives the CREW_TASK_ATTEMPT_CAP guardrail. */
  attempts: CrewTaskAttempt[];
  createdAt: number;
  updatedAt: number;
}

/** A crew task plus the derived fields no store write can get stale. */
export interface CrewTaskView extends CrewTask {
  /** Some task in `needs` is not done yet. */
  blocked: boolean;
}

/** One step of an agent's working plan, in the agent's own order. */
export interface PlanStep {
  step: string;
  status: PlanStatus;
}

/** One in-session subagent (Agent tool call) surfaced in the Agents panel. */
export interface SubagentInfo {
  /** tool_use id of the spawning Agent call. */
  id: string;
  /** The Agent call's short description (falls back to the tool summary). */
  description: string;
  /** subagent_type from the tool input, e.g. "general-purpose"; null when absent. */
  agentType: string | null;
  status: "running" | "done" | "failed";
  /** Latest progress the CLI reported for a running agent (#1522). */
  activity?: { text: string; at: number };
  /** Row-creation timestamp (#1775), for the Background jobs list. Absent on rows written before this field existed. */
  startedAt?: number;
}

/** Scope for threads:summaries (#1398). Omitted = every thread. */
export type ThreadSummariesInput = { projectId?: string; threadIds?: string[] };

/**
 * Lightweight per-thread row for the Agents tab team view (threads:summaries).
 * Crew workers set orchWorker: true. handoffFrom alone is an ordinary fork,
 * not a Team worker. Absent orchWorker on a legacy row is unknown, not a
 * worker. A thread another true worker's handoffFrom points to is the lead.
 */
export interface ThreadSummaryInfo {
  id: string;
  title: string;
  provider: string;
  /** Named account of `provider` (#453); absent on the default account. */
  providerInstance?: string | null;
  status: ThreadStatus;
  handoffFrom: string | null;
  /**
   * True on orchestration workers (ThreadInfo.orchWorker). Optional so
   * older summaries stay valid; consumers must not treat missing as true.
   */
  orchWorker?: boolean;
  /** Mirrors ThreadInfo.projectId when the producer includes it. */
  projectId?: string;
  /** Mirrors ThreadInfo: drives the "waiting on N · elapsed" line (issue #42). */
  runStartedAt: number | null;
  /** Mirrors ThreadInfo: the run was stopped mid-flight and never restarted (issue #183). */
  stoppedAt?: number | null;
  /** Mirrors ThreadInfo: a worker stalled on a permission prompt. */
  awaitingInput?: boolean;
  /** Mirrors ThreadInfo: the turn watchdog flagged this run as quiet (issue #314). */
  stalledAt?: number | null;
  /**
   * First line of the thread's last assistant message and its timestamp;
   * null when the thread has no assistant message yet.
   */
  lastActivity: { text: string; at: number } | null;
}

/** A tool invocation surfaced from the agent's stream. */
export interface ToolCallInfo {
  /** Provider tool_use id, used to pair the result. */
  id: string;
  /** Tool name, e.g. "Bash", "Edit", "Read". */
  name: string;
  /** Pretty-printed JSON of the tool input (main truncates to ~2000 chars). */
  input: string;
  /** Result text once the tool finished (main truncates to ~4000 chars). */
  output: string | null;
  isError: boolean;
  done: boolean;
  /**
   * Filenames of images the tool returned (screenshots, Read of a PNG), kept
   * under userData/tool-images. Scoped names are `threadId/file.png`; older
   * builds stored a bare basename. Load one with files.image({ name }).
   */
  images?: string[];
  /**
   * HTML from an MCP `ui://` / text/html resource, extracted before output
   * truncate (#1525). Rendered in a sandboxed iframe.
   */
  html?: string;
}

/** App-owned evidence from simulator, verification, browser, or manual capture. */
export interface RunArtifactInfo {
  id: string;
  threadId: string;
  runId: string | null;
  toolCallId?: string;
  source: "simulator" | "verification" | "browser" | "manual";
  kind: "image" | "video";
  mimeType: "image/png" | "video/mp4";
  name: string;
  size: number;
  createdAt: string;
  width?: number;
  height?: number;
  durationMs?: number;
  posterArtifactId?: string;
}

/**
 * A file, image, or folder the user attached to a chat message (composer chips).
 * `path` is absolute: agents run on this machine and read it with their
 * normal file tools, so nothing is copied or embedded.
 */
export interface AttachmentInfo {
  kind: "image" | "folder" | "file";
  path: string;
  /** Display name (basename of path). */
  name: string;
  /** Source format when the host transcoded it, e.g. "HEIC" -> JPEG (#463). */
  convertedFrom?: string;
  /** Original pixel size when the host downscaled an oversize image (#1773). */
  resizedFrom?: { width: number; height: number };
}

/** Per-thread inbound policy for cross-thread messages (issue #551). */
export type CrossThreadInbound = "accept" | "queue-only" | "refuse";

/** Immutable dispatch settings for a run, or an explicit in-session model switch.
 * Null model/effort means the provider default, whose exact value is unknown.
 */
export interface RunConfiguration {
  provider: string;
  model: string | null;
  reasoningEffort: string | null;
}

export interface ChatMessage {
  /** Dispatch/switch boundary on events; immutable attribution on assistant output. */
  runConfiguration?: RunConfiguration;
  /** Persistent divider marking a new provider conversation. */
  sessionBoundary?: boolean;
  id: string;
  role: "user" | "assistant" | "event" | "tool";
  /** For role "tool" this is a one-line summary, e.g. "Bash: npm test". */
  text: string;
  createdAt: number;
  /** Set when the message belongs to a run (streamed agent output, run events). */
  runId?: string | null;
  /** Present exactly when role === "tool". */
  tool?: ToolCallInfo;
  /** Files/images/folders the user attached (role "user" only). */
  attachments?: AttachmentInfo[];
  /**
   * Cross-thread inbound (issue #551). Present when this user row was
   * delivered by another thread's thread_send, not typed here. The
   * transcript renders it as a from-thread card with a link back.
   */
  fromThread?: { id: string; title: string };
  /**
   * Streamed reasoning block (issue #751 / #752). Role stays "event" so
   * last-assistant / retry / provenance ignore it; the transcript paints a
   * Thinking card.
   */
  thinking?: boolean;
  /**
   * Machine-delivered orchestration notice (#951 / #955). Set on the user
   * row startRun appends for a fromNotice turn, and on the undeliverable
   * event when flushOrchNotices parks that notice. Retry reads this flag
   * rather than matching noticePrompt footer text. Verify-fix
   * "Not delivered" events stay unset so they remain human retries.
   */
  fromNotice?: boolean;
  /**
   * Mid-turn steering (issue #156). Set on the user row `runs.steer`
   * appends onto the current runId. Not a new turn and not a queued
   * follow-up; the transcript paints a Steered label.
   */
  steer?: boolean;
  /**
   * The provider could not read PDFs, so the runner sent their locally
   * extracted text (#466). PDF chips on this row say "text only".
   */
  pdfText?: boolean;
  /**
   * Setup / quick action outcome (#1216), on that invocation's end event.
   * The transcript shows its output with Copy and Add to prompt.
   */
  commandResult?: CommandRunResult;
}

export interface NotifyEvents {
  approval: boolean;
  turnFinished: boolean;
  turnFailed: boolean;
  automationFinished: boolean;
  ciFailed: boolean;
}

/** Claude's running compaction policy; absent when the CLI cannot report it. */
export type ContextCompaction =
  | { kind: "threshold"; tokens: number; source: "enforced" | "reported" }
  | { kind: "disabled" }
  | { kind: "reactive" };

/** Observed Claude message measurements, separate from process result totals. */
export interface ClaudeUsageSource {
  kind: "root" | "child" | "advisor";
  parentToolUseId: string | null;
  model: string | null;
  inputTokens?: number;
  cachedInputTokens?: number;
  cacheWriteTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
}

/** Cumulative session usage across turns of a thread. */
export interface SessionUsage {
  /** Measured subsets; absent when the provider never reported them. */
  cachedInputTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
  /** Last accounting batch. Missing fields are unavailable, not zero. */
  accounting?: {
    status: "partial" | "complete";
    unavailableFields: Array<"inputTokens" | "cachedInputTokens" | "cacheWriteTokens" | "outputTokens" | "reasoningTokens" | "costUsd">;
    sources: ClaudeUsageSource[];
  };
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  turns: number;
  /** costUsd split by model (#1725); absent on usage recorded before it. */
  costByModel?: Record<string, number>;
  /**
   * Last turn's FULL prompt size: input + cache-read + cache-creation + output.
   * The numerator for the context ring. Under prompt caching plain input_tokens
   * is near zero, so anything that omits the cache fields reads as ~0% and then
   * jumps (issue #317). Claude still requires the cache keys. Grok and cursor
   * sum the fields they do report (#704). Cursor live CLI uses camelCase
   * cacheReadTokens/cacheWriteTokens (#703). Absent when the provider reports
   * too little to measure it. Kimi usage.record four-bucket fills it (#696);
   * billable in/out alone still hides.
   */
  contextTokens?: number;
  /**
   * Context window the CLI itself reported for the running model (codex
   * token_count carries model_context_window; grok modelUsage carries
   * contextWindow). Beats the static provider catalog, which goes stale on
   * model change. Absent when unreported — the ring then uses modelInfo.
   */
  contextWindow?: number;
  /** Separate from the model ceiling; reported thresholds are CLI estimates. */
  contextCompaction?: ContextCompaction;
}

export interface FileChange {
  path: string;
  /** git status letter: M, A, D, R, ?? etc. */
  status: string;
  additions: number;
  deletions: number;
  /**
   * Set when this file's patch is not in `DiffResult.patch` (#1493):
   * `large` is over the per-file cap (offer "Show anyway"), `lazy` did not
   * fit the list budget (fetch it when the file is opened).
   */
  patchOmitted?: "large" | "lazy";
  /** Pre-rename path (uncommitted scope, staged renames). */
  oldPath?: string;
  /** Blob SHA when the host knows it (PR files API). */
  blobSha?: string;
  /** Review mark for the PR Code tab (#1527). */
  viewed?: "unseen" | "viewed" | "changed";
}

/** One side of an image review (#1192). */
export interface ImageDiffSide {
  /** Where the bytes came from, e.g. `HEAD 1a2b3c4` or `Working tree`. */
  label: string;
  /** False when this side has no such file (added / deleted). */
  exists: boolean;
  bytes?: number;
  width?: number;
  height?: number;
  /** `data:` URL; absent when over the caps or not a supported raster. */
  dataUrl?: string;
  /** Why there is no preview. */
  note?: string;
}

/** Which image `git.imageDiff` reads; the thread is bound by the caller. */
export interface ImageDiffInput {
  scope?: DiffScope;
  path: string;
  /** Before-side path for a rename. */
  oldPath?: string;
}

export interface ImageDiffResult {
  before: ImageDiffSide;
  after: ImageDiffSide;
}

/** Which changes the Git pane reviews (#1493). */
export type DiffScope = "uncommitted" | "branch" | "turn";

export interface DiffOptions {
  /** Default `uncommitted`: the working tree vs HEAD. */
  scope?: DiffScope;
  /** `git diff -w`. */
  ignoreWhitespace?: boolean;
  /** Only this file's patch (`files` comes back empty). */
  path?: string;
  /** With `path`: lift the per-file cap ("Show anyway"). */
  full?: boolean;
}

/** One mechanically-detected CI-workflow interpolation (issue #510). */
export interface WorkflowLintFinding {
  path: string;
  excerpt: string;
  reason: string;
}

/**
 * Privilege-escalation classification of a thread diff (issue #510).
 * Present when the working tree or the branch-vs-base range touches a
 * CI/workflow file. `findings` are optional Snowflake-pattern hits.
 */
export interface BlastRadiusInfo {
  kind: "ci-workflow";
  files: string[];
  findings: WorkflowLintFinding[];
}

/** One unmerged path plus a capped on-disk snippet (issue #163). */
export interface ConflictFileBody {
  path: string;
  content: string;
  truncated: boolean;
  binary: boolean;
}

/**
 * Worktree merge-conflict snapshot for the "Let the agent resolve" prompt.
 * Read-only; the merge is already replayed in the worktree.
 */
export interface ConflictContext {
  files: ConflictFileBody[];
  /** Conflicted paths beyond `files` that did not fit the snippet budget. */
  omitted: number;
  branch: string | null;
  baseBranch: string | null;
}

export interface DiffResult {
  files: FileChange[];
  /** Whole-file patches up to ~100k chars; see FileChange.patchOmitted. */
  patch: string;
  /** A single-file (`path`) patch was cut at its cap. */
  truncated: boolean;
  /** What the scope compared, e.g. `Turn 3` or `since main (abc1234)`. */
  scopeLabel?: string;
  /**
   * CI/workflow files in the working tree or the branch vs base (issue
   * #510). Null/absent when the change set does not touch a pipeline file.
   */
  blastRadius?: BlastRadiusInfo | null;
}

/**
 * One step of a run's work log. Exactly ONE item exists per step: it is
 * created with done: false when the step starts and the SAME item flips to
 * done: true when the step completes. Items carry the runId of the run they
 * belong to; the renderer groups items by runId into one Work Log card per
 * run, placed chronologically in the conversation by the group's earliest
 * timestamp.
 */
export interface WorkLogItem {
  id: string;
  runId: string;
  label: string;
  done: boolean;
  timestamp: number;
}

/** One row in the cross-thread activity feed. */
export type ActivityKind = "created" | "started" | "done" | "failed";

export interface ActivityItem {
  id: string;
  threadId: string;
  projectId: string;
  kind: ActivityKind;
  /** Epoch ms of the real event. Never invented. */
  at: number;
  threadTitle: string;
}

/**
 * One provider/model cell in the usage-by-day rollup.
 *
 * The token split matters: under prompt caching `inputTokens` is only the
 * uncached remainder, so it is the *billable* number and not the prompt size
 * (#556, sibling of #317). Providers that report no cache fields leave both
 * cache counters at 0, which is why an all-zero row is "unreported", not free.
 */
export interface UsageEntry {
  /** Only these tokens may receive a fallback estimate. Reported USD covers the rest. */
  unpricedTokens?: {
    inputTokens: number;
    cachedInputTokens: number;
    cacheWriteTokens: number;
    outputTokens: number;
  };
  costUsd: number;
  /** Uncached input, billable at the full rate; cached subsets are separate. */
  inputTokens: number;
  /** cache_read_input_tokens; 0 when the provider does not report it. */
  cachedInputTokens: number;
  /** cache_creation_input_tokens; 0 when the provider does not report it. */
  cacheWriteTokens: number;
  outputTokens: number;
  turns: number;
  /** Of costUsd, the share spent on runs that ended failed or stopped. */
  wastedUsd: number;
}

/**
 * Local calendar day "YYYY-MM-DD" -> provider -> model -> entry.
 * Days with no activity are simply absent. The store retains at most 90 days.
 */
export type UsageByDay = Record<
  string,
  Record<string, Record<string, UsageEntry>>
>;

/**
 * Per-thread usage cell. Project and title are the last seen values, copied in
 * at record time so a deleted thread still attributes its spend (#403, #339).
 */
export interface UsageThreadEntry extends UsageEntry {
  projectId: string;
  projectName: string;
  title: string;
  provider: string;
  model: string;
  /** Recorded provider -> model deltas, before thread/day aggregation. */
  byProviderModel?: Record<string, Record<string, UsageEntry>>;
  /** Pre-upgrade totals whose model split was never recorded. Never repriced. */
  unattributed?: UsageEntry;
}

/** Local calendar day -> thread id -> entry. Same 90-day retention. */
export type UsageThreadsByDay = Record<
  string,
  Record<string, UsageThreadEntry>
>;

/** Everything the usage view needs in one round trip. */
export interface UsageReport {
  byDay: UsageByDay;
  threadsByDay: UsageThreadsByDay;
  /** Read-only CLI scan provenance; never part of the spend ledger. */
  cli?: {
    files: number;
    skippedFiles: number;
    skippedRecords: number;
    partial: boolean;
    unpricedModels: string[];
    /** Logs read before that vanished, or vanished mid-scan: their history is gone. */
    missingFiles?: number;
    /** Files re-read from the start because they were truncated or rewritten. */
    rereadFiles?: number;
    scope?: "cli" | "external";
    /** "external": responses left out because a Solenta thread ran them. */
    solentaResponses?: number;
    /** Per-response CLI-reported USD (older Claude Code logs). Never a subscription charge. */
    reportedCostUsd?: number;
    /** API-rate estimate from the user's model prices. Never a subscription charge. */
    estimatedCostUsd?: number;
    /** Every local home that can be scanned; `selected` ones were. */
    homes?: Array<{ id: string; provider: string; label: string; selected: boolean }>;
  };
}

/**
 * "solenta": the spend ledger. "external": Claude/Codex session logs minus
 * responses Solenta ran (addable to "solenta"). "cli": every session log,
 * overlapping "solenta". `homes` picks local homes by id; omitted = all.
 */
export interface UsageReportInput { scope?: "solenta" | "cli" | "external"; homes?: string[] }

/**
 * One provider-reported quota window (5-hour, weekly, …).
 * usedPercent is a finite nonnegative number (overage may exceed 100).
 * The UI bar is clamped; this field is not. `resetsAt` is epoch milliseconds.
 * Missing windows are omitted; never synthesized as 0%.
 */
export interface ProviderUsageWindow {
  label: string;
  usedPercent: number;
  resetsAt: number | null;
  windowSeconds: number | null;
}

export type ProviderUsageStatus = "ok" | "unavailable" | "error";

/** Provider money, retained in the reported minor units rather than local spend. */
export interface ProviderUsageMoney {
  amountMinor: number;
  currency: string;
  exponent: number;
  unit: "minor";
}

/** A monetary budget, separate from rolling request/token quota and recovery. */
export interface ProviderUsageMonthlySpend {
  period: "monthly";
  enabled: boolean;
  used: ProviderUsageMoney | null;
  limit: ProviderUsageMoney | null;
  /** Null when disabled, amounts are missing/incomparable, or the limit is zero. */
  usedPercent: number | null;
  /** Only a provider-reported reset; never inferred from the calendar. */
  resetsAt: number | null;
}

export interface CliProxyUsageSettings {
  enabled: boolean;
  managementUrl: string;
  /** Omit to preserve; null clears. Never returned over renderer IPC. */
  managementKey?: string | null;
  hasManagementKey?: boolean;
}

/**
 * Account quotas for one provider CLI. Separate from the local byDay
 * ledger: this is what the vendor reports, or an honest unavailable/error.
 */
export interface ProviderUsage {
  provider: string;
  /** External source rows have their own identity and never select a native account. */
  source?: "cliproxy";
  label?: string;
  status: ProviderUsageStatus;
  windows: ProviderUsageWindow[];
  monthlySpend?: ProviderUsageMonthlySpend;
  fetchedAt: number | null;
  message?: string;
}

/**
 * One pull request seen by the fleet collector (issue #375), agent-authored
 * or not. `threadId` is the join to a Solenta thread by head branch: null
 * means a human opened it, which is what makes the review-tax comparison
 * possible.
 */
export interface FleetPr {
  projectId: string;
  number: number;
  url: string;
  title: string;
  headRefName: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  /** Epoch ms. */
  createdAt: number;
  mergedAt: number | null;
  closedAt: number | null;
  additions: number;
  deletions: number;
  /** Epoch ms of the earliest review submitted on this PR; null when none. */
  firstReviewAt: number | null;
  /** Owning thread, matched by head branch; null = human-authored. */
  threadId: string | null;
}

/**
 * One thread's ground truth for the fleet view. Line durability is measured
 * with git blame against the default branch: `linesAdded` is what the
 * thread's squash-merged commits added, `linesSurviving` is how much of that
 * is still there today. Both are null when git could not answer (no merge
 * commit found, remote project, blame budget exhausted).
 */
export interface FleetThread {
  threadId: string;
  projectId: string;
  title: string;
  provider: string;
  model: string | null;
  createdAt: number;
  /** Last real activity (ThreadInfo.updatedAt). */
  endedAt: number;
  /** Summed per-run spans, NOT wall clock: the agent's actual working time. */
  activeMs: number;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  turns: number;
  linesAdded: number | null;
  linesSurviving: number | null;
  /**
   * The user's one-tap estimate of time this thread saved them (issue #401),
   * from ThreadInfo.feltEstimate; null when never answered or declined.
   */
  feltSavedMs: number | null;
  /**
   * True when this thread's merged work is older than the durability window,
   * so surviving lines are a real durability signal rather than "nobody has
   * had time to touch it yet".
   */
  durabilityMeasurable: boolean;
}

/**
 * Raw fleet evidence (issue #375). Facts only — every rate, ratio and
 * comparison is pure and lives in `src/fleet.ts`, so the view can be
 * re-ranged without re-walking git or gh.
 */
export interface FleetEvidence {
  /** Epoch ms of collection. */
  collectedAt: number;
  /** Days a merged line must survive to count as durable (14). */
  durabilityWindowDays: number;
  threads: FleetThread[];
  prs: FleetPr[];
  /**
   * Per-project collection problems in plain words ("acme: gh missing",
   * "acme: blame budget reached, 12 commits unmeasured"). Never fatal, and
   * surfaced in the view so a partial number is never read as a full one.
   */
  notes: string[];
}

/**
 * Raw evidence for ONE thread that ran inside an unattended window (issue
 * #323). Main collects facts only — every judgement (merge-ready / needs-you
 * / discard, risk flags) is pure and lives in src/digest.ts, so the receipt
 * can be re-ranked without re-walking git.
 */
export interface DigestRun {
  threadId: string;
  projectId: string;
  /** Project slug, so a row reads without a projects lookup. */
  projectSlug: string;
  title: string;
  provider: string;
  status: ThreadStatus;
  /** The run stalled on a permission prompt / question nobody answered. */
  awaitingInput: boolean;
  lastError: string | null;
  /** Epoch ms of the thread's last real activity (ThreadInfo.updatedAt). */
  endedAt: number;
  /** Cumulative session cost and turns; 0 when the provider never billed. */
  costUsd: number;
  turns: number;
  /** Uncommitted working-tree changes in the thread's cwd. */
  filesChanged: number;
  additions: number;
  deletions: number;
  /** Commits on the thread's branch ahead of the project's default branch. */
  commits: number;
  prNumber: number | null;
  prState: "OPEN" | "CLOSED" | "MERGED" | null;
  /**
   * True when the thread's change set (working tree or branch vs base)
   * touches a CI/workflow file (issue #510). Digest ranks these as
   * needs-you; they are never merge-ready unattended.
   */
  ciWorkflow?: boolean;
  /**
   * Execution evidence scraped from the run's tool calls: did a test/build
   * command actually run in the window, did the last one fail, and its label
   * ("npm test"). This stands in for the verification stage of #296 until
   * that lands — a claim in prose is not evidence, a command that ran is.
   */
  checks: { ran: boolean; failed: boolean; label: string | null };
}

/** One unattended window's receipt: what ran since `sinceMs`. */
export interface DigestResult {
  /** Start of the window (the last time the digest was marked seen). */
  sinceMs: number;
  /** Epoch ms this receipt was collected. */
  generatedAt: number;
  runs: DigestRun[];
}

export type AgentStatus = "pending" | "running" | "settled" | "failed";

export interface AgentView {
  id: string;
  model: string;
  status: AgentStatus;
  tokensUsed: number;
  /**
   * CLI session for this workflow slot only (kimi `-S`, other providers'
   * resume flags). Never the parent thread.sessionId.
   */
  sessionId?: string | null;
}

export interface PhaseView {
  name: string;
  pipelined: boolean;
  agents: AgentView[];
}

export interface WorkflowView {
  id: string;
  name: string;
  phases: PhaseView[];
  settled: number;
  total: number;
  tokensTotal: number;
  complete: boolean;
}

/**
 * A live "may I use this tool?" prompt from the agent CLI, awaiting the
 * user's decision. Usually runner-ephemeral (dies with the run). Plan
 * approval for non-claude providers is the exception: getPendingPermission
 * synthesizes this shape from ThreadInfo.pendingPlan after the turn ends
 * (issue #707). Answering still routes through threads.respondPermission.
 */
export interface PendingPermissionInfo {
  /** Provider control-request id; pass back when responding. */
  requestId: string;
  /** Tool name, e.g. "Bash", "Edit". */
  toolName: string;
  /** One-line summary, e.g. "Bash: npm test". */
  summary: string;
  /** Pretty-printed JSON of the tool input (truncated like ToolCallInfo). */
  input: string;
  /**
   * Proposed shell command when the tool input has a command/cmd/script
   * string (#509). The permission card edits this; null/absent means the
   * JSON preview stays read-only (Edit/Write/etc).
   */
  command?: string | null;
  /**
   * False when the provider cannot honour an edited command (Codex
   * item/commandExecution/requestApproval: Accept runs the proposed
   * string). Default true when `command` is set.
   */
  commandEditable?: boolean;
  /**
   * False hides Accept all (Codex `availableDecisions` omitted
   * `acceptForSession`). Default true.
   */
  acceptAlways?: boolean;
  /**
   * Present when the agent is asking the user a question (AskUserQuestion):
   * render an option picker instead of the generic allow/deny prompt and
   * answer via respondPermission's `answers`.
   */
  questions?: PendingQuestion[] | null;
  /** Typed input for Codex questions and MCP elicitation. Ephemeral, never persisted. */
  inputRequest?: PendingInputRequest | null;
  /**
   * Codex item/fileChange/requestApproval (#1189): the correlated
   * fileChange item as a git-style patch, plus the ask's optional reason
   * and (unstable) grantRoot. The card shows the diff, not `input`.
   */
  fileChange?: { diff: string; reason: string | null; grantRoot: string | null } | null;
  /**
   * Present when the agent is asking to leave plan mode (ExitPlanMode): the
   * plan markdown, rendered in the prompt panel instead of the raw JSON.
   */
  plan?: string | null;
  /**
   * Present when the guardrail policy (#409) rated this call risky but not
   * deniable — show the reason so the user isn't approving blind. Denied
   * calls never reach here; they are answered without asking.
   * `layer` (#262) names who asked: "builtin", "profile.ask",
   * "profile.default". On "profile.ask" hide Allow always: a session grant
   * cannot mute an always-confirm rule.
   */
  guardrail?: { rule: string | null; reason: string; layer?: GovernanceLayer } | null;
  /**
   * Multi-folder projects (#514): the edit lands in this secondary folder,
   * which the thread may not write yet. "allowFolder" grants it for the
   * rest of the thread.
   */
  folderGrant?: string | null;
  /**
   * Claude's own allow rules for this ask (`npm test *`, `Read(//tmp/**)`):
   * one per subcommand of a compound command. Always allow on the unedited
   * command applies these instead of the first-token prefix.
   */
  alwaysRules?: string[] | null;
  /**
   * The CLI that asked died with the app (issue #349): the card was restored
   * from the thread. Allow resumes the session and the agent re-runs the call.
   */
  restored?: boolean;
}

/** One row of the approval inbox (#291): a pending prompt and its thread. */
export interface PendingApprovalInfo extends PendingPermissionInfo {
  threadId: string;
  threadTitle: string;
  projectId: string;
  provider: string;
  /** Epoch ms the blocked run started; the inbox sorts oldest first. */
  since: number | null;
}

/**
 * A persisted question card on a thread (issue #647): what grok's native
 * ask_user_question and the coder-threads `ask_user` tool put on screen.
 */
export interface PendingQuestionCard {
  /** Card identity; remounts the picker when the agent asks again. */
  id: string;
  questions: PendingQuestion[];
  /** Epoch ms the agent asked. */
  askedAt: number;
}

/** A persisted secret request card (issue #1531): the coder-threads secret_request tool. */
export interface PendingSecretCard {
  id: string;
  /** Env var name the value is exposed as, e.g. STRIPE_API_KEY. */
  name: string;
  /** Optional short heading, e.g. "Tailscale auth key for test VMs". */
  title?: string;
  prompt: string;
  askedAt: number;
}

/**
 * A persisted plan-approval card on a thread (issue #707): what cursor/grok
 * (and any CLI without ExitPlanMode) leave behind after a plan-mode turn.
 */
export interface PendingPlanCard {
  /** Card identity; remounts the prompt when the agent plans again. */
  id: string;
  /** Plan markdown shown in the approval card. */
  plan: string;
  /** Epoch ms the turn ended with this plan. */
  askedAt: number;
}

/** One question of an AskUserQuestion prompt. */
export interface PendingQuestion {
  question: string;
  /** Short chip label, e.g. "Auth method". */
  header: string;
  /** True: the user may pick several options (answer joins labels with ", "). */
  multiSelect: boolean;
  options: { label: string; description: string }[];
  /**
   * False hides Other and file attach (choice-only). Absent/true: custom
   * text is allowed, and file references ride as saved paths in the answer
   * string — not as a binary field on the permission response (#1219).
   */
  customAnswer?: boolean;
}

/**
 * User decision on a PendingPermissionInfo. "allowAlways" also allows matching
 * calls for the rest of the CLI session: for a command, the `alwaysRule` glob
 * (default: its prefix, e.g. `npm test:*`), not the whole tool (#479).
 */
export type PermissionDecision =
  | "allow"
  | "allowAlways"
  /** #514: allow, and grant writes to pending.folderGrant for this thread. */
  | "allowFolder"
  | "deny"
  | "cancel";
export type InputValues = Record<string, string | number | boolean | string[]>;
export interface PendingInputRequest {
  source: string;
  message: string;
  url?: string;
  fields: Array<{
    name: string;
    title: string;
    description?: string;
    type: "string" | "number" | "integer" | "boolean" | "array";
    required: boolean;
    secret?: boolean;
    custom?: boolean;
    default?: string | number | boolean | string[];
    options?: Array<{ value: string; label: string; description?: string }>;
    minimum?: number;
    maximum?: number;
    minLength?: number;
    maxLength?: number;
    format?: "email" | "uri" | "date" | "date-time";
  }>;
}

/** Short "asked / changed / now / open" summary of a thread (#239). */
export interface ThreadRecap {
  text: string;
  /** Epoch ms when it was built. */
  at: number;
}

export interface ThreadDetail {
  thread: ThreadInfo;
  /**
   * The loaded page (#1786): newest messages first fetch, or default to the
   * full history on fixtures/wire clients that predate paging. Older pages
   * come from threads.getOlderMessages. True history length and whether
   * more is available are in totalMessageCount / hasOlderMessages.
   */
  messages: ChatMessage[];
  /** True when messages omits older history; fetch it with threads.getOlderMessages. */
  hasOlderMessages?: boolean;
  /** True transcript length, independent of how much of `messages` is loaded. */
  totalMessageCount?: number;
  workLog: WorkLogItem[];
  /** Only populated by the simulate provider; null for real sessions. */
  workflow: WorkflowView | null;
  /** Cumulative provider usage for this thread; null before the first turn. */
  usage: SessionUsage | null;
  /** Oldest unanswered permission prompt of the active run; absent/null when none. */
  pendingPermission?: PendingPermissionInfo | null;
  /** Run-scoped evidence metadata; absent on old fixtures and wire clients. */
  artifacts?: RunArtifactInfo[];
  /**
   * Recap to show on this visit (#239): set by threads.get when the thread
   * sat idle 30+ min, or for a fresh fork (the source's recap). Background
   * pushes omit it; the view latches it until dismissed or switched away.
   */
  recap?: ThreadRecap | null;
}

/**
 * A streamed thread update ("thread:updated"). `messages` and `workLog` are
 * TAILS: everything from `messagesFrom` / `workLogFrom` onward, with the
 * untouched prefix left out (the biggest transcripts are megabytes and this
 * is pushed on every chunk). Merge with mergeThreadPatch; a missing index
 * means 0, so a plain full ThreadDetail is also a valid patch.
 */
export interface ThreadPatch extends ThreadDetail {
  messagesFrom?: number;
  workLogFrom?: number;
  /**
   * Push counter for this thread, 1-based. A gap means a push was dropped
   * (web socket reconnect), so the prefix we hold may be stale: refetch
   * instead of merging. Absent on full pushes.
   */
  seq?: number;
}

/**
 * A "threads:changed" push (#1475). Main sends row patches built by
 * electron/threadListPush.js; apply with applyThreadListPush. A plain array
 * is a full list with no seq (web reconnect resync, dev/test coders).
 */
export type ThreadListPush =
  | ThreadInfo[]
  /** Full list: first push, or a row was added / the order moved. */
  | { seq: number; threads: ThreadInfo[] }
  /** Replace rows by id and drop removedIds, on top of push `base` only. */
  | { seq: number; base: number; upserts: ThreadInfo[]; removedIds: string[] };

export interface GitStatus {
  isRepo: boolean;
  branch: string;
  dirty: boolean;
}

/**
 * Ahead/behind vs @{upstream}. No repo or no upstream is in-band, not thrown.
 */
export type GitSyncInfo = (
  | { hasUpstream: false }
  | { hasUpstream: true; ahead: number; behind: number }
) & {
  /**
   * Worktree threads (#1556): every commit on the branch is already on its
   * base (local or origin/), so there is nothing to merge; Merge just cleans up.
   */
  landed?: boolean;
};

/**
 * Origin owner/repo plus an https web URL for the thread root. In-band
 * failure: no repo, no origin, or an unparseable remote is `{ ok: false }`.
 */
export type GitRepoInfo =
  | {
      ok: true;
      owner: string;
      repo: string;
      webUrl: string;
      /** Credential-free origin hostname and full repository path. */
      originIdentity?: string | null;
      /** Forge that drives PRs for this origin (#456); null = none. */
      forge?: SourceControlProviderKind | null;
    }
  | {
      ok: false;
      /** A local repo with no `origin` remote: offer Publish (#456). */
      noOrigin?: boolean;
      /** With noOrigin: default repo name (the project checkout's folder). */
      suggestedName?: string;
    };

/** Create a repo on a forge for a checkout with no origin, add it, push (#456). */
export interface GitPublishInput {
  threadId: string;
  forge: "github" | "gitlab" | "bitbucket" | "azure-devops";
  /** Repo name; `owner/name` is allowed for GitHub and GitLab. */
  name: string;
  /** Ignored by Azure DevOps, where visibility is per project. */
  visibility: "private" | "public";
  /** Bitbucket workspace. */
  workspace?: string;
  /** Azure DevOps organization name or URL, and project. */
  org?: string;
  project?: string;
}

/**
 * `git pull --ff-only` outcome. Never rejects: dirty tree, no upstream,
 * diverged, and not-a-repo all come back as `{ ok: false, reason }`.
 */
export type GitPullResult =
  | { ok: true; summary: string }
  | { ok: false; reason: string };

/** A GitHub pull request opened from a thread's branch. */
/** One auto-committed turn checkpoint in a thread's worktree. */
export interface CheckpointInfo {
  sha: string;
  /** 1-based turn number parsed from the checkpoint message. */
  turn: number;
  message: string;
  /** Epoch ms of the commit. */
  at: number;
}

/**
 * Outcome of `threads.rewind` (issue #254). `droppedMessages` is how much
 * transcript the rewind removed (the edited message and everything after it);
 * `restoredSha` is the checkpoint the WORKTREE was hard-reset to, or null when
 * files were left alone (not requested, no worktree, or no matching checkpoint
 * — none of which is an error).
 */
export interface RewindResult {
  thread: ThreadInfo;
  droppedMessages: number;
  restoredSha: string | null;
}

/** Per-checkpoint-pair `git diff --shortstat` for a completed turn. */
export interface RunStatInfo {
  sha: string;
  turn: number;
  files: number;
  additions: number;
  deletions: number;
}

/**
 * One pair of active threads whose work overlaps (issue #249). `overlap` is
 * every file both threads changed vs the base branch; `conflicts` is the
 * subset `git merge-tree` says would actually collide when they merge, so
 * `conflicts` non-empty means "these two will conflict", while overlap-only
 * means "same files, still auto-mergeable".
 */
export interface ConflictPairInfo {
  threadA: string;
  threadB: string;
  overlap: string[];
  conflicts: string[];
}

/** Conflict forecast for one project. `pairs` is empty when nothing overlaps. */
export interface ConflictForecast {
  pairs: ConflictPairInfo[];
  computedAt: number;
}

/**
 * Evidence from one run of a thread's verification command (issue #296).
 * `ok` is the only thing that lets a run go green; everything else is what
 * the fixer gets handed when it doesn't.
 */
/** One @-mention source read (#1722): chip label and the text sent. */
export interface MentionSourceResult {
  label: string;
  text: string;
}

export interface MentionCommit {
  sha: string;
  short: string;
  subject: string;
}

export interface VerifyResult {
  /** Run whose terminal triggered this check; "manual" for threads.runVerify. */
  runId: string;
  command: string;
  ok: boolean;
  /** Process exit code; null when it was killed (timeout). */
  exitCode: number | null;
  /** True when the command was killed at VERIFY_TIMEOUT_MS. */
  timedOut: boolean;
  /** Tail of combined stdout+stderr, capped at VERIFY_LOG_MAX chars. */
  log: string;
  /** Checkpoint sha the evidence is pinned to; null outside a worktree. */
  sha: string | null;
  durationMs: number;
  at: number;
  /** 0 on the first check of a turn, +1 for each fix handed back. */
  attempt: number;
  /** Evidence artifact ids produced by this verification run. */
  artifactIds?: string[];
}

/** One thread's outcome from threads.regenerateTitle (issue #1774). */
export interface RegenerateTitleResult {
  threadId: string;
  /** New title, present on success. */
  title?: string;
  /** Failure reason; present on failure, with the old title left in place. */
  error?: string;
}

/**
 * Result of a per-project setup or named quick action (issue #153).
 * Failure is a result, not a throw, matching runVerify.
 */
export interface CommandRunResult {
  name: string;
  command: string;
  ok: boolean;
  exitCode: number | null;
  timedOut: boolean;
  /** Output tail, bounded by verify.js tailLog (marked when trimmed). */
  log: string;
  durationMs: number;
  at: number;
  /** Checkout the command ran in (#1216). */
  cwd?: string;
  /** Typed in the composer as `!command` (#470). */
  shell?: boolean;
  /** Still going: `log` is the output so far (`!` commands only). */
  running?: boolean;
}

/**
 * One-shot delayed re-check after a thread's PR merges (issue #420).
 * Scheduled on the MERGED flip; the scheduler re-runs `verifyCommand`
 * against the merged default branch hours later.
 */
export type PostMergeVerifyStatus =
  | "scheduled"
  | "running"
  | "passed"
  | "failed"
  | "skipped";

export interface PostMergeVerify {
  /** Epoch ms when the delayed check should run. */
  dueAt: number;
  status: PostMergeVerifyStatus;
  /** When the check last ran or was skipped; null while still scheduled. */
  at: number | null;
  /** Evidence from the delayed check; independent of thread.verify. */
  result: VerifyResult | null;
  /** Fix thread spawned on regression; null until then. */
  fixThreadId: string | null;
  /** Why it was skipped, when status is skipped. */
  skipReason?: string | null;
}

/* ------------------------------------------- lead integration (#954) */

/** Worker row on the lead Integration view. */
export type CrewIntegrationState =
  | "running"
  | "ready"
  | "conflicted"
  | "integrated"
  | "landed"
  | "missing";

/** Durable worker→lead receipt. Survives cleanupWorktree and worker archive. */
export interface CrewIntegrationReceipt {
  workerId: string;
  sourceSha: string;
  leadId: string;
  leadShaAfter: string;
  at: number;
  /** Stored thread.issueNumber at integrate time; not guessed from transcripts. */
  issueNumber?: number | null;
  /** This worker's issue plus nested included IDs. Closed only on final land. */
  includedIssueIds?: number[];
}

export interface CrewIntegrationWorkerRow {
  workerId: string;
  title: string;
  taskId: string | null;
  /** Worker HEAD, #948 snapshot when present, or receipt; null → "unknown". */
  sourceSha: string | null;
  /** Lead branch recorded with the start snapshot (#948). */
  sourceBranch?: string | null;
  /** Lead was dirty at fork; worker inherited committed work only. */
  sourceDirty?: boolean;
  changedFiles: string[];
  verify: VerifyResult | null;
  /** Lead branch, not the worker's own base. */
  destination: string;
  state: CrewIntegrationState;
  blocked: boolean;
  needs: string[];
  archived: boolean;
  worktreePath: string | null;
  missingReason: string | null;
}

/**
 * Lead Integration read model (threads.crewIntegration). Not a
 * ThreadSummaryInfo overload: summaries stay cheap and git-free.
 */
export interface CrewIntegration {
  leadThreadId: string;
  leadBranch: string | null;
  leadWorktreePath: string | null;
  missingLeadWorktree: boolean;
  finalTarget: string;
  finalAction: "merge" | "pr";
  combinedFiles: string[];
  leadHeadSha: string | null;
  leadVerify: VerifyResult | null;
  verifyStale: boolean;
  landed: boolean;
  workers: CrewIntegrationWorkerRow[];
  receipts: CrewIntegrationReceipt[];
}

/** A TCP listener whose process cwd is the thread worktree or project. */
export interface LocalServerInfo {
  pid: number;
  command: string;
  host: string;
  port: number;
  url: string;
}

/** Numbered merge-queue lane (#346). */
export interface MergeLaneInfo {
  n: number;
  threadId: string;
  port: number;
  path: string | null;
  branch: string | null;
  claimedAt: number;
  lastBeat: number;
}

export interface MergeLaneClaim {
  n: number;
  port: number;
  path: string;
  branch: string;
}

export interface MergeLanePreview {
  lane: number;
  sha: string;
  files: string[];
  path: string;
  /** Set when the mirror was applied through Spotlight (#250 stretch). */
  spotlight?: boolean;
}

export interface MergeSpotlight {
  spotlight: boolean;
}

export interface MergeLaneRestore {
  restored: boolean;
  sha?: string;
}

export interface MergeLaneRecycle {
  n: number;
  threadId: string;
}

/** Stamp returned by heartbeatLane. */
export interface MergeLaneBeat {
  n: number;
  port: number;
  claimedAt: number;
  lastBeat: number;
}

/** Per-thread `npm run` dev server started from the Environment tab. */
export interface DevServerState {
  running: boolean;
  script?: string;
  /** Withheld while a declared readiness probe has not passed (#282). */
  url?: string;
  startedAt?: number;
  lastLines?: string[];
  /** solenta.json `devServer.ready` (#282). Absent = none declared. */
  probe?: DevServerProbeState;
}

/** Readiness probe progress. kind/target are absent when the declaration is invalid. */
export interface DevServerProbeState {
  kind?: "tcp" | "http" | "exec";
  target?: string;
  status: "waiting" | "ready" | "failed";
  lastError?: string;
  readyAt?: number;
}

/**
 * One shell session behind the Terminal pane (#147, #1493). A thread can
 * have several (`termId`). `cursor` is an absolute character offset into
 * the session's raw (ANSI) scrollback; `text` is everything since the
 * caller's cursor. Live output is pushed on "terminal:data".
 */
export interface TerminalState {
  termId: string;
  running: boolean;
  /** Real PTY. False = pipe fallback: no curses apps, Ctrl-C cannot interrupt. */
  pty: boolean;
  /** Directory the shell started in (thread worktree, else project root). */
  cwd: string;
  /** Shell binary actually spawned, e.g. `/bin/zsh`. */
  shell: string;
  /** Absolute offset to pass back as `since` on the next read. */
  cursor: number;
  /** Output since the caller's cursor (whole scrollback when reset). */
  text: string;
  /** The caller's cursor was missing or scrolled out; `text` replaces all. */
  reset: boolean;
  /** ANSI parser state at the retained buffer's start; absent on older hosts. */
  sequenceState?: number;
  startedAt: number;
  /** The shell is still running in a checkout the thread has since left. */
  staleRoot: boolean;
}

/**
 * Result of `terminal.isBusy`: whether anything other than the login shell
 * is running right now (#1773), checked on demand before Close confirms.
 */
export interface TerminalBusyState {
  running: boolean;
  busy: boolean;
  /** Foreground process name, e.g. "npm", when busy is true. */
  command: string | null;
}

/** Batched live output for one terminal, pushed on "terminal:data". */
export interface TerminalDataPush {
  threadId: string;
  termId: string;
  /** Absolute offset of data[0]; a gap past the reader's cursor means re-read. */
  from: number;
  data: string;
  cursor: number;
  running: boolean;
}

/** Live state of the embedded Browser pane guest (issue #155). */
export interface PreviewSnapshot {
  url: string;
  title: string;
  canGoBack: boolean;
  canGoForward: boolean;
}

/**
 * Sidebar audio indicator (#1807): whether the thread's bound guest
 * webContents is currently playing audio, and whether the user muted it.
 * Pushed on "preview:audioChanged" whenever either changes.
 */
export interface PreviewAudioState {
  threadId: string;
  audible: boolean;
  muted: boolean;
}

export type PreviewViewportPreset = "fill" | "mobile" | "tablet" | "desktop";

/**
 * Viewport as the page measured it (CSS px). `displayScale` is set when a
 * preset larger than the pane is drawn shrunk to fit it (#1191).
 */
export interface PreviewViewport {
  preset: PreviewViewportPreset;
  width?: number;
  height?: number;
  devicePixelRatio?: number;
  displayScale?: number;
}

export interface PreviewScreenshot extends PreviewSnapshot {
  /** PNG data URL of the visible page. */
  dataUrl: string;
  viewport?: PreviewViewport;
  /** Pixel size of the PNG. */
  image?: { width: number; height: number };
}

export interface PreviewActionResult extends PreviewSnapshot {
  ok: boolean;
  /** "uncertain": the page never answered, so observe it before retrying a mutation. */
  completion: "done" | "uncertain";
  tag?: string;
  text?: string;
  message?: string;
}

/** Page-provided WebMCP metadata and results are always untrusted. */
export interface PreviewWebMcpTools {
  available: boolean;
  untrusted: true;
  skipped: number;
  tools: {
    ref: string;
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
    annotations: { readOnlyHint: boolean; consequentialHint: boolean; untrustedContentHint: true };
  }[];
}

export interface PreviewWebMcpResult {
  ok: boolean;
  completion: "done" | "uncertain";
  invocationId: string;
  untrusted: true;
  result?: unknown;
  message?: string;
}

/** One visible control or landmark in a semantic snapshot. */
export interface PreviewSnapshotNode {
  /** Valid only for this snapshot of this document, e.g. "s3e12". */
  ref: string;
  role: string;
  name: string;
  /** Nesting among snapshot nodes; omitted at the top level. */
  depth?: number;
  level?: number;
  value?: string;
  /** Password fields report only whether they are filled. */
  filled?: boolean;
  disabled?: boolean;
  checked?: boolean | "mixed";
  expanded?: boolean;
  selected?: boolean;
  required?: boolean;
  readonly?: boolean;
  invalid?: boolean;
  validationMessage?: string;
  focused?: boolean;
  offscreen?: boolean;
}

export interface PreviewPageSnapshot extends PreviewSnapshot {
  snapshotId: number;
  documentGeneration: number;
  viewport: PreviewViewport;
  nodes: PreviewSnapshotNode[];
  truncated: { nodes?: boolean; depth?: boolean; bytes?: boolean } | null;
  limits: { maxNodes: number; maxDepth: number; maxBytes: number };
}

export interface PreviewConsoleEntry {
  seq: number;
  at: number;
  /** Document generation the entry was recorded in. */
  doc: number;
  level: string;
  text: string;
  source: string;
}

/** Request outcome only: no headers or bodies, query values redacted. */
export interface PreviewNetworkEntry {
  seq: number;
  at: number;
  doc: number;
  method: string;
  url: string;
  type: string;
  status?: number;
  error?: string;
  durationMs: number | null;
  fromCache?: boolean;
}

export interface PreviewDiagnostics extends PreviewSnapshot {
  viewportPreset: PreviewViewportPreset;
  documentGeneration: number;
  console: PreviewConsoleEntry[];
  network: PreviewNetworkEntry[];
  /** Entries evicted from each bounded ring. */
  dropped: { console: number; network: number };
}

/** One element picked in the Browser pane (#1193). Guest-reported, capped. */
export interface PreviewInspectElement {
  tag: string;
  role: string;
  /** Accessible name; never a text field's value. */
  name: string;
  selectorHint: string;
  /** outerHTML with password/hidden values and secret-looking attributes redacted. */
  html: string;
  htmlTruncated: boolean;
  styles: Record<string, string>;
  /** CSS px, relative to the viewport at capture time. */
  rect: { x: number; y: number; width: number; height: number };
  viewport: { width: number; height: number };
  /** Source hint from data-* attributes; null when the page exposes none. */
  source: string | null;
  /** An iframe was picked; its contents are not inspected. */
  frame: boolean;
  password: boolean;
}

export type PreviewInspectResult =
  | (PreviewSnapshot & { cancelled: true })
  | (PreviewSnapshot & {
      cancelled: false;
      capturedAt: number;
      /** Identity supplied by the annotation session, never a page selector. */
      annotationId?: string;
      element: PreviewInspectElement;
      /** PNG data URL of the element crop, at most 800px per edge. */
      crop: string | null;
      cropRect: { x: number; y: number; width: number; height: number } | null;
      /** Why there is no crop. */
      cropNote?: string;
    });

export interface PrInfo {
  number: number;
  url: string;
  /** gh's state, uppercased: OPEN, CLOSED or MERGED. */
  state: "OPEN" | "CLOSED" | "MERGED";
  /** The head branch the PR was opened from. */
  branch: string;
  /** False when an existing PR was returned instead of a new one. */
  created: boolean;
  /** PR title from gh, when the interactive status fetch included it. */
  title?: string;
  /** Added line count from gh, when present. */
  additions?: number;
  /** Deleted line count from gh, when present. */
  deletions?: number;
  /** Changed file count from gh, when present. */
  changedFiles?: number;
  /** GitHub mergeability from `gh pr view --json mergeable`. */
  mergeable?: "MERGEABLE" | "CONFLICTING" | "UNKNOWN";
  /** PR base branch from `gh pr view --json baseRefName`. */
  baseRefName?: string;
}

/** createPr's pipeline steps, in order (issue #1803). */
export type PrStep = "commit" | "push" | "create" | "link";

/**
 * One progress event for an in-flight createPr, pushed on "pr:progress"
 * and tagged with the requestId the caller minted for that call.
 * "skipped" is normal for "commit": createPr never commits anything
 * itself, so that step reports skipped unless there was nothing to do.
 */
export interface PrProgressPush {
  requestId: string;
  step: PrStep;
  state: "start" | "done" | "error" | "skipped";
  /** Error message when state is "error". */
  detail?: string;
}

/** One CI check from `gh pr checks`. */
export type PrCheckBucket =
  | "pass"
  | "fail"
  | "pending"
  | "skipping"
  | "cancel";

export interface PrCheckInfo {
  name: string;
  bucket: PrCheckBucket;
  link?: string;
}

/**
 * PR watch-and-wake state for one PR (electron/prWatch.js). `wakes` counts
 * follow-up turns sent for this PR; at the cap the watch pauses until the
 * user turns it off and on again.
 */
export interface PrWatchState {
  pr: number;
  wakes: number;
  lastWakeAt: number | null;
  /** "checks failed, merge conflict" — what the last wake-up was about. */
  lastReason: string | null;
  checks?: string;
  review?: string;
  conflict?: boolean;
}

/** Most watch wake-ups per PR; mirrors WAKE_CAP in electron/prWatch.js. */
export const PR_WATCH_WAKE_CAP = 3;

export type MergeMethod = "squash" | "merge" | "rebase";

/** Merge methods the repo allows (`gh repo view`), in-band on failure. */
export type MergeOptionsResult =
  | { ok: true; methods: MergeMethod[]; defaultMethod: MergeMethod }
  | { ok: false; reason: string };

/** Per-thread prChecks result. Failures stay in-band so the UI can retry. */
export type PrChecksResult =
  | { ok: true; checks: PrCheckInfo[] }
  | { ok: false; reason: string };

/**
 * One row from `gh pr list`. Optional fields are absent when gh is too old
 * for the extra --json keys and listPrs fell back to the short field set.
 */
export interface PrListItem {
  number: number;
  title: string;
  url: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  headRefName: string;
  isDraft?: boolean;
  additions?: number;
  deletions?: number;
  /** ISO timestamp from gh when the extra JSON fields are available. */
  updatedAt?: string;
  /** Triage inbox (#260) fields; absent on GitLab rows and older gh. */
  changedFiles?: number;
  mergeable?: "MERGEABLE" | "CONFLICTING" | "UNKNOWN";
  reviewDecision?: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED";
  /** One verdict over all checks; cancelled counts as "fail". */
  checks?: "pass" | "fail" | "pending";
  /**
   * True when the signed-in GitHub user is directly named in this PR's
   * review requests (issue #1763). A team-only request never sets this:
   * the app caches no team-membership data to expand it. Absent when the
   * signed-in login could not be resolved (gh missing/signed out, or a
   * REST-token-only setup with no gh CLI at all).
   */
  reviewRequestedFromMe?: boolean;
  /** PR author login, for the `author:<login|@me>` list query qualifier (#1795). */
  author?: string;
  /** Label names, for the repeatable `label:<name>` list query qualifier (#1795). */
  labels?: string[];
}

/** Optional page for `git.listPrs`. Absent limit keeps the historic 50-row page. */
export interface ListPrsOptions {
  /** `gh pr list --limit`. Clamped to 1–200 by the main-process helper. */
  limit?: number;
}

/** Per-project listPrs result. Failures stay in-band so the UI can retry. */
export type ListPrsResult =
  | {
      ok: true;
      prs: PrListItem[];
      /**
       * False when this page filled the requested limit, so more open PRs
       * may exist. Absent on older callers / fixtures: treat as complete.
       */
      complete?: boolean;
      /** Requested `gh pr list --limit` for this page. */
      limit?: number;
    }
  | { ok: false; reason: string };

/**
 * Check out a teammate's PR into a worktree thread (issue #611).
 * Failures stay in-band so the PR row can show them.
 */
export type CheckoutPrResult =
  | {
      ok: true;
      thread: ThreadInfo;
      prompt: string;
      readOnly: boolean;
      created: boolean;
    }
  | { ok: false; reason: string };

/** One file from the repo's PULL_REQUEST_TEMPLATE search (issue #154). */
export interface PrTemplateFile {
  name: string;
  path: string;
  body: string;
}

/** Repo PR template load. Failures stay in-band. */
export type PrTemplateResult =
  | {
      ok: true;
      body: string;
      path: string | null;
      templates: PrTemplateFile[];
    }
  | { ok: false; reason: string };

/** GitHub's 8 comment reactions (issue #1795 feature 3). */
export type ReactionContent =
  | "THUMBS_UP"
  | "THUMBS_DOWN"
  | "LAUGH"
  | "HOORAY"
  | "CONFUSED"
  | "HEART"
  | "ROCKET"
  | "EYES";

/** Aggregate reaction count on a comment, from `reactionGroups`. */
export interface PrReaction {
  content: ReactionContent;
  count: number;
  /** True when the signed-in viewer is one of the reactors. */
  viewerHasReacted: boolean;
}

/** An ordinary comment, submitted review, or inline discussion comment on a PR. */
export interface PrComment {
  /** REST comment id (resolved from `databaseId` or the comment URL), for Edit/React. */
  id?: number;
  /** Submitted review bodies have a different REST family from inline comments. */
  type: "issue" | "review" | "review-summary";
  path?: string;
  line?: number;
  startLine?: number;
  side?: "LEFT" | "RIGHT";
  outdated?: boolean;
  diffHunk?: string;
  author: string;
  body: string;
  createdAt: string;
  url?: string;
  /** True when the signed-in viewer wrote this comment; drives the Edit button. */
  mine?: boolean;
  reactions?: PrReaction[];
}

export interface GitlabReview {
  reviewers: Array<{ id: string; login: string; state: "unreviewed" | "review_started" | "reviewed" | "approved" | "unapproved" | "requested_changes" | "unknown" }>;
  viewerId?: string;
  canRequestChanges: boolean;
  reason?: string;
}

export type PrRequestChangesResult =
  | { ok: true; review: GitlabReview }
  | { ok: false; reason: string };

/** Full PR for the in-app workspace (issue #154). */
export interface PrDetail {
  forge?: "github" | "gitlab";
  gitlabReview?: GitlabReview;
  number: number;
  title: string;
  body: string;
  url: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  isDraft: boolean;
  headRefName: string;
  baseRefName?: string;
  author?: string;
  additions?: number;
  deletions?: number;
  changedFiles?: number;
  mergeable?: "MERGEABLE" | "CONFLICTING" | "UNKNOWN";
  /** Drives "Update branch" (issue #1795 feature 1) when BEHIND. */
  mergeStateStatus?:
    | "BEHIND"
    | "BLOCKED"
    | "CLEAN"
    | "DIRTY"
    | "DRAFT"
    | "HAS_HOOKS"
    | "UNKNOWN"
    | "UNSTABLE";
  updatedAt?: string;
  reviewDecision?: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED";
  /** CI bucket counts, for the PR hover card (#1771). Absent when gh has none to report. */
  checks?: { passing: number; failing: number; pending: number };
  comments: PrComment[];
  /** Some comment sources failed; available comments remain usable. */
  commentsError?: string;
}

export type PrDetailResult =
  | { ok: true; pr: PrDetail }
  | { ok: false; reason: string };

export type PrCommentResult =
  | { ok: true; url?: string }
  | { ok: false; reason: string };

/** Add/remove a reaction (issue #1795 feature 3). Failures stay in-band. */
export type PrReactionResult =
  | { ok: true; reactionId?: number }
  | { ok: false; reason: string };

/** One commit on a PR, for the Code tab picker (#1527). */
export interface PrCommit {
  sha: string;
  title: string;
}

export type PrDiffResult =
  | {
      ok: true;
      headSha: string;
      commits: PrCommit[];
      files: FileChange[];
      patch: string;
      truncated: boolean;
    }
  | { ok: false; reason: string };

export interface PrViewedMark {
  blobSha?: string;
  headSha: string;
}

export type PrViewedResult =
  | { ok: true; marks: Record<string, PrViewedMark> }
  | { ok: false; reason: string };

export interface PrStackEntry {
  number: number;
  title?: string;
  headRefName: string;
  baseRefName: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  url?: string;
}

export type PrStackResult =
  | { ok: true; stack: PrStackEntry[]; defaultBase: string }
  | { ok: false; reason: string };

/** A GitHub or Linear issue fetched for thread start. */
export interface IssueInfo {
  number: number;
  title: string;
  body: string;
  url: string;
  /**
   * Ticket backend. Absent means GitHub, matching the original fetch shape
   * so existing callers keep working.
   */
  source?: "github" | "linear";
  /** Linear identifier (ENG-123). Absent for GitHub. */
  identifier?: string;
}

/** Per-project issue fetch. Failures stay in-band so the UI can show them. */
export type FetchIssueResult =
  | { ok: true; issue: IssueInfo }
  | { ok: false; reason: string };

/** One row from `gh issue list`, for the Planboard. */
export interface PlanIssue {
  number: number;
  title: string;
  url: string;
  state: "OPEN" | "CLOSED";
  /** Label names, e.g. ["plan:doing", "roadmap"]. */
  labels: string[];
  /** ISO timestamp from gh, when present. */
  updatedAt?: string;
  /** ISO creation timestamp from gh, when present. */
  createdAt?: string;
  /**
   * Open blocker issue numbers (GitHub blocked-by or `blocked-by:#N` labels).
   * listIssues drops blockers that already landed; absent when unblocked.
   * Auto-dispatch skips cards that carry it.
   */
  blockedBy?: number[];
}

/** Per-project listIssues result. Failures stay in-band so the UI can retry. */
export type ListIssuesResult =
  | { ok: true; issues: PlanIssue[] }
  | { ok: false; reason: string };

/** `gh issue create` result. Failures stay in-band so the UI can show them. */
export type CreateIssueResult =
  | { ok: true; number: number; url: string }
  | { ok: false; reason: string };

/** Planboard column an issue can be moved to, as a plan:* label. */
export type PlanStatus = "todo" | "doing" | "done";

/** Label-move result. Failures stay in-band (missing gh, auth, label). */
export type SetPlanStatusResult =
  | { ok: true }
  | { ok: false; reason: string };

/** One open issue or discussion row for the @-mention menu (#1805). */
export interface MentionIssueRow {
  number: number;
  title: string;
}

/** @-mention menu open-issues list. Failures stay in-band so the row can retry. */
export type ListMentionIssuesResult =
  | { ok: true; issues: MentionIssueRow[] }
  | { ok: false; reason: string };

/**
 * @-mention menu discussions list. Always `ok: true` — a repo without
 * Discussions enabled, or any failure, resolves to an empty list; this row
 * is a bonus beside the issue list, never a blocker.
 */
export type ListMentionDiscussionsResult = { ok: true; discussions: MentionIssueRow[] };

/** One issue/discussion's detail for the @-mention chip expansion (#1805). */
export interface MentionIssueDetail {
  number: number;
  title: string;
  state: string;
  labels: string[];
  body: string;
  comments: { author: string; body: string }[];
}

export type IssueDetailForMentionResult =
  | { ok: true; issue: MentionIssueDetail }
  | { ok: false; reason: string };

export type DiscussionDetailForMentionResult =
  | { ok: true; discussion: MentionIssueDetail }
  | { ok: false; reason: string };

/**
 * How hard a model should think. Persisted per thread, sent to the CLI.
 *
 * These are the levels the installed CLIs actually accept, verified against
 * them rather than copied from a design: `claude --effort` takes low, medium,
 * high, xhigh, max. Ultracode is a separate session mode; Codex coding
 * clients add `ultra` (parallel subagents) above `max`; grok takes low,
 * medium, high, xhigh. A provider advertises its own subset through
 * ProviderInfo.efforts, and a model may narrow that further via
 * ModelInfo.efforts.
 *
 * Getting this wrong is silent: claude answers an unknown value with
 * "Warning: Unknown --effort value ... ignoring it" and runs at its default,
 * so a typo here costs the user the setting without an error.
 */
export type ReasoningEffort =
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max"
  | "ultra"
  | "ultracode";

/** Union of every CLI token we persist. The picker renders ProviderInfo /
 * ModelInfo.efforts, not this full list. */
export const REASONING_EFFORTS: ReasoningEffort[] = [
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
  "ultracode",
];

/** A model the picker can offer, with the copy it needs to describe it. */
export interface ModelInfo {
  /** The id passed to the CLI, e.g. "claude-opus-5". */
  id: string;
  /** Short display name, e.g. "Opus (1M context)". */
  label: string;
  /** One line on what it is for, e.g. "Best for everyday, complex tasks". */
  description: string;
  /** Vendor line under the label, e.g. "Anthropic". */
  vendor: string;
  /** True for the provider's suggested default. */
  recommended?: boolean;
  /**
   * Context window size in tokens, only when the vendor documents it.
   * The context ring hides itself when this is absent; never guessed.
   */
  contextTokens?: number;
  /**
   * When present (including `[]`), the effort pill and setReasoningEffort
   * use this instead of ProviderInfo.efforts. Absent means "same as the
   * provider list". Empty means this model is not effort-capable.
   */
  efforts?: ReasoningEffort[];
  /**
   * Snapshot of the vendor catalog's input_modalities. Codex Spark is
   * `["text"]` only; Astra/Sol/Terra/Luna/5.5 are `["text","image"]`.
   * Absent means allow images (Default, custom ids, other providers).
   * Native refuses image attach but keeps the paperclip for files/folders.
   * Web pick is image-only, so the paperclip hides on text-only models.
   */
  inputModalities?: Array<"text" | "image">;
  /**
   * The installed CLI offers a priority/fast tier for this model (#1529):
   * Claude fast mode, Codex `service_tier=priority`. Shows the Fast toggle.
   */
  fast?: boolean;
  /** Oldest CLI version that serves this model. */
  minCli?: string;
  /**
   * Set when the installed CLI is older than `minCli`, e.g. "Update Codex
   * to use GPT-6.1-Sol". The picker shows it and disables the row.
   */
  updateHint?: string;
  /** Starred in Settings → Providers (#1714); sorts first there and in the composer picker's Favorites group (#1802). */
  favorite?: boolean;
}

/**
 * Forge provider id (issue #608), so
 * add-project (#459) and later GitLab/Bitbucket/Azure issues share one list.
 */
export type SourceControlProviderKind =
  | "github"
  | "gitlab"
  | "bitbucket"
  | "azure-devops";

/** Binary present and new enough / missing / too old to report auth. */
export type SourceControlProviderStatus = "available" | "missing" | "outdated";

export type SourceControlAuthStatus =
  | "authenticated"
  | "unauthenticated"
  | "unknown";

export interface SourceControlAuth {
  status: SourceControlAuthStatus;
  /** Login, email, or a one-line reason when not authenticated. */
  detail: string | null;
}

/**
 * One forge as Settings → Source Control renders it.
 * `installHint` is a copy-pasteable command (install, upgrade, or login).
 */
export interface SourceControlProvider {
  kind: SourceControlProviderKind;
  label: string;
  status: SourceControlProviderStatus;
  installHint: string;
  version: string | null;
  auth: SourceControlAuth;
  /** GitHub only: every gh login per host, when gh can report them (2.81+). */
  accounts?: GithubAccount[];
}

/**
 * One row of Settings › Source control › GitHub (issue #1528).
 * Saving: omit `token` to keep the saved one, null/"" clears it.
 */
export interface GithubHostSetting {
  host: string;
  /** gh login to use for this host; null = gh's active account. */
  account: string | null;
  /** Write-only: set to save a token that replaces gh for this host. */
  token?: string | null;
  /** Read-only: a token is saved for this host. */
  hasToken?: boolean;
}

/** One `gh` login, from `gh auth status --json hosts`. */
export interface GithubAccount {
  host: string;
  login: string;
  active: boolean;
}

/** Result of `sourceControl:discover` (cached until Rescan or an auth miss). */
export interface SourceControlDiscovery {
  sourceControlProviders: SourceControlProvider[];
  probedAt: number;
}

/** One agent CLI as the remote Solenta sees it (Connect, #1660). */
export type RemoteAgentInfo = Pick<ProviderInfo, "id" | "name" | "available" | "auth" | "account">;

/** What Connect learned about the other computer; null when it did not answer. */
export interface RemoteHostInfo {
  computerId?: string;
  runtimeKind?: "server" | "desktop";
  version: string;
  platform: string;
  /** Older than this app. */
  outdated: boolean;
  agents: RemoteAgentInfo[];
}

/** One thread in transit between hosts; built by electron/teleport.js. */
export type TeleportPayload = { version: number } & Record<string, unknown>;

/** A saved Remote Connection a thread can teleport to (#1702). */
export interface TeleportTarget {
  cloud?: CloudRouteRef;
  computerId?: string;
  allowLegacy?: boolean;
  host: string;
  remotePort: number;
  /** Direct route (#1824): reach the host at this origin instead of over SSH. */
  url?: string;
  label: string;
}

export interface CloudRouteRef {
  accountId: string;
  computerId: string;
  scopes?: WebDeviceScope[];
}
export interface CloudAccountStatus {
  configured: boolean;
  signedIn: boolean;
  brokerOrigin?: string | null;
  accountId?: string;
  storage?: "encrypted" | "plaintext" | "session";
  error?: string;
}
export interface CloudHostStatus {
  cleanupPending?: boolean;
  configured: boolean;
  supported: boolean;
  enabled: boolean;
  computerId: string;
  accountId?: string;
  origin?: string;
  state: "unlinked" | "offline" | "stopped" | "starting" | "running" | "retrying" | "failed";
  revocationPending: boolean;
  error?: string;
}
export interface CloudStatus {
  account: CloudAccountStatus;
  host: CloudHostStatus | null;
  error?: string;
}
export interface CloudComputer {
  cleanupPending?: boolean;
  hostRevocationPending?: boolean;
  computerId: string;
  label: string;
  status: "pending" | "connecting" | "online" | "offline" | "setup-error" | "revoked";
  lastSeen: number | null;
  descriptor?: RemoteComputerDescriptor | null;
}
export interface CloudUnlinkResult {
  revocationPending?: boolean;
  hostRevocationPending?: boolean;
  cleanupPending?: boolean;
}
export interface RemoteConnectionResult {
  cloud?: CloudRouteRef;
  computerId?: string;
  descriptor?: RemoteComputerDescriptor;
  /** Explicit compatibility connection to an older host without identity. */
  legacy?: true;
  host: string;
  remotePort: number;
  /** The normalized origin, for a direct route (#1824). */
  url?: string;
  tokenSaved: boolean;
  remote?: RemoteHostInfo | null;
  localVersion?: string;
}

export interface RemoteServerStatus {
  mode: "managed" | "external";
  manager: "systemd-user" | "launchd" | null;
  installed: boolean;
  running: boolean;
  sessionLimit: string;
  linger?: boolean;
  logs?: string;
  recoveryRequired?: boolean;
  cleanupWarning?: string;
}
export interface RemoteServerAction {
  host: string;
  serviceMode?: "managed" | "external";
  computerId?: string;
  remotePort?: number;
  action: "install" | "status" | "logs" | "start" | "stop" | "restart" | "recover" | "uninstall";
}

export interface RemoteInstallResult {
  /** Release tag that was installed. */
  tag: string;
  /** Shared libraries the binary cannot find on the host. */
  missingLibraries: string[];
  /** `sudo apt install …` covering the libraries above, when known. */
  aptCommand: string | null;
  /** A desktop copy of Solenta there still runs the old files. */
  restartNeeded: boolean;
  cleanupWarning?: string;
}

/** "ssh:prompt" push: ssh's own prompt text, relayed by askpass (#1818). */
export interface SshPromptInfo {
  id: string;
  host: string;
  prompt: string;
  /** hostkey: answer "yes" to trust; password covers key passphrases too. */
  kind: "password" | "hostkey" | "other";
}

export interface ProviderInfo {
  id: string;
  /** Display name, e.g. "Claude Code". */
  name: string;
  /** Whether the CLI binary was found on this machine. */
  available: boolean;
  /** Whether follow-up turns resume a persistent session. */
  supportsResume: boolean;
  /**
   * Suggested model ids for the picker. A snapshot of the CLI catalogue,
   * not an allowlist: setProvider accepts any non-empty id up to 100 chars
   * (Custom... in the picker). Empty still shows Default + Custom.
   */
  models: string[];
  /**
   * Describes each entry of `models`, in the same order. Empty when the
   * provider publishes no suggestions. Validation does not consult this list.
   */
  modelInfo: ModelInfo[];
  /** Alias -> canonical model id, without duplicate picker suggestions. */
  modelAliases?: Record<string, string>;
  /**
   * Effort levels this provider actually honours, lowest to highest. Empty
   * when the CLI has no such flag, and the picker then hides the control
   * rather than offering a setting that does nothing. A selected model's
   * ModelInfo.efforts, when present, replaces this list.
   */
  efforts: ReasoningEffort[];
  /**
   * True when the CLI accepts a live web-search flag (`codex exec --search`).
   * The composer hides the Search pill when this is missing or false.
   */
  supportsSearch?: boolean;
  /**
   * True when the CLI accepts `--agent <name>` (claude, opencode; #172).
   * The composer hides the Agent picker when this is missing or false.
   */
  supportsAgents?: boolean;
  /** Installed Claude CLI supports the session setting (2.1.219+). */
  supportsUltracode?: boolean;
  /**
   * True when plan-mode turns can run on a separate plan model and the same
   * session resumes on the act model afterwards (#1716: claude, codex).
   * The model picker hides "Plan with…" when this is missing or false.
   */
  supportsPlanModel?: boolean;
  /**
   * True when a live turn can take mid-run guidance on stdin (issue #156).
   * Claude stream-json does; one-shot `-p` / `exec --json` CLIs do not
   * (Codex: issue #1164). The composer hides Steer when this is missing
   * or false.
   */
  supportsSteer?: boolean;
  /**
   * Permission modes this adapter actually honours (issue #177). The composer
   * only offers these instead of silently ignoring a pick. Missing means the
   * full set (legacy fixtures); empty means none can be sent.
   */
  permissionModes?: PermissionMode[];
  /**
   * One-line warning when a local CLI catalog (cache file or `models`
   * command) lists different ids than this snapshot. Absent when there is
   * no cheap local catalog, or when the two match. Never rewritten into
   * `models` (issue #745).
   */
  catalogNote?: string;
  /**
   * Sign-in state from the CLI's own status command (#1501). "unknown" when
   * the CLI has no such command; absent before the first probe or when the
   * CLI is not installed. Probed after boot, re-probed (rate-limited) when
   * the picker or Settings › Providers opens.
   */
  auth?: "signedIn" | "signedOut" | "unknown";
  /** Who `auth: "signedIn"` is signed in as, when the CLI says (claude, codex via ChatGPT). */
  account?: { email?: string; plan?: string };
  /**
   * Set on a named instance row (#453): `id` is then the ref
   * `<baseProvider>:<instanceId>` and every capability is the base's.
   */
  baseProvider?: string;
  instanceId?: string;
  /** Base rows (#1859): name of the default account new threads of this CLI use. */
  defaultAccount?: string;
  /**
   * A custom CLI row (#458): raw stdout transcript, no work-log cards,
   * usage, resume or sign-in state. The UI labels it so.
   */
  bestEffort?: boolean;
}

/**
 * A named configuration of an installed CLI (#453), e.g. "Claude (work)".
 * Threads, profiles, defaults and the failover chain select it by the ref
 * `<provider>:<id>`.
 */
export interface ProviderInstance {
  /** Lowercase letters, digits, dashes; 1-40 chars. Never reused. */
  id: string;
  /** Short label shown as "Claude (<name>)". 1-40 chars. */
  name: string;
  /** Base provider: "claude", "codex", or "generic" for a custom CLI (#458). */
  provider: string;
  /** CLAUDE_CONFIG_DIR / CODEX_HOME. null = the CLI's default folder. */
  configDir: string | null;
  /**
   * Separate CLI home (#1808), claude/codex only: an exclusive home under
   * Solenta's userData instead of configDir, with no sharing back to the
   * CLI's real home. Turning it off reverts to the shared/default home;
   * the isolated folder is kept on disk, not deleted.
   */
  isolatedHome?: boolean;
  /** Extra env for this instance's spawns only. Stored like MCP secrets. */
  env: Record<string, string>;
  /**
   * Extra CLI flags appended to a normal run's argv (#1780), after the
   * app's own flags and before the trailing prompt where one exists.
   * Denylisted flags (claude: -p/--print/--output-format/--input-format/
   * --resume/--session-id; codex: the app-server subcommand itself) are
   * rejected on save.
   */
  extraArgs?: string[];
  /** generic only: argv, binary first. The prompt is appended last. */
  command?: string[];
  /** generic only: appended in Full access. Empty = the CLI decides. */
  fullAccessArgs?: string[];
  /** generic only: working folder; relative is inside the thread's worktree. */
  cwd?: string | null;
  /**
   * generic only: plain pipes, a pseudo-terminal for CLIs that need a TTY,
   * or an Agent Client Protocol agent over stdio (#272).
   */
  transcript?: "stdout" | "pty" | "acp";
  /**
   * opencode only (#1714): a custom OpenAI-compatible endpoint, run through
   * opencode's config. The key lives in `env` as SOLENTA_OPENAI_COMPAT_API_KEY.
   */
  openaiCompatible?: OpenAiCompatConfig;
}

/** A custom OpenAI-compatible provider (#1714). */
export interface OpenAiCompatConfig {
  baseUrl: string;
  /** Where Refresh lists models; null = `{baseUrl}/models`. */
  modelsUrl: string | null;
  models: string[];
  defaultModel: string | null;
  /** Sent with every request. Plain settings: put secrets in the API key. */
  headers: Record<string, string>;
}

/** Per-provider model list edits (#1714), keyed by provider ref. */
export interface ProviderModelPrefs {
  /** Starred ids, sorted first in Settings and the composer picker. */
  favorites: string[];
  /** Ids added by hand; listed and selectable like catalog models. */
  custom: string[];
}

/** One row of a live endpoint or installed CLI models listing. */
export interface FetchedModel {
  id: string;
  label: string;
  contextTokens?: number;
}

/** A local model server probed by providers.detectLocal (#1717). */
export interface LocalModelServer {
  kind: "ollama" | "lmstudio";
  /** Server root, e.g. http://127.0.0.1:11434. */
  url: string;
  /** OpenAI-compatible base opencode talks to: `${url}/v1`. */
  baseUrl: string;
  running: boolean;
  models: FetchedModel[];
}

/** A checkout found by first-run discovery (#1501). */
export interface RecentRepo {
  /** Main checkout; a linked worktree maps to it. */
  path: string;
  name: string;
  /** Newest session there, epoch ms. */
  lastActiveAt: number;
  /** Provider ids whose sessions ran there. */
  providers: string[];
  /** Newest checkout of a recently active group: ticked by default. */
  preselected: boolean;
}

/** A folder found in the CLIs' session history (#1858). */
export interface HistoryProject {
  /** Main checkout for a worktree, else the folder itself. */
  path: string;
  name: string;
  /** Newest session there, epoch ms. */
  lastActiveAt: number;
  /** Provider ids whose sessions ran there. */
  providers: string[];
  sessions: number;
  /** Newest few sessions, newest first, for threads.importCliSession. */
  recentSessions: Array<{ provider: string; sessionId: string }>;
}

/** Checkouts that share a git remote ("owner/repo"); null remote = one checkout. */
export interface RecentRepoGroup {
  remote: string | null;
  repos: RecentRepo[];
}

/** One phase of a user-defined workflow template. */
export interface WorkflowPhaseSpec {
  /** Display name, e.g. "analyze". */
  name: string;
  /** 1-4 agents fan out in parallel within the phase. */
  agentCount: number;
  /** Instruction appended to every agent prompt of this phase. */
  instruction: string;
  /** ProviderInfo.id executing this phase's agents. */
  provider: string;
  model: string | null;
}

export interface WorkflowTemplateInfo {
  id: string;
  name: string;
  /** Builtin templates cannot be removed; saving one creates a copy. */
  builtin: boolean;
  phases: WorkflowPhaseSpec[];
}

/**
 * Issue #285: a workflow template distilled from a finished thread. Shaped
 * like a save-ready template minus the ids so the user reviews and edits it
 * in the workflows editor before anything is stored.
 */
export interface DistilledWorkflow {
  name: string;
  phases: WorkflowPhaseSpec[];
}

/** Issue #247: a memory entry distilled from a finished thread, pre-review. */
export interface DistilledMemory {
  type: "knowledge" | "convention" | "strategy";
  title: string;
  body: string;
  citations: MemoryCitation[];
}

export type AutomationPreset = "hourly" | "daily" | "weekly" | "cron" | "once";

export type AutomationTriggerEvent =
  | "pr_opened"
  | "pr_merged"
  | "pr_labeled"
  | "review_submitted"
  | "push"
  | "ci_completed"
  | "issue_opened"
  | "linear_issue_created"
  | "linear_status_changed"
  | "sentry_issue";

export interface AutomationTrigger {
  type: "github" | "linear" | "sentry";
  event: AutomationTriggerEvent;
  branch?: string | null;
  label?: string | null;
  conclusion?: "success" | "failure" | "cancelled" | "timed_out" | null;
  team?: string | null;
  status?: string | null;
  org?: string | null;
  project?: string | null;
  environment?: string | null;
}

/**
 * Hard budget cap (#286). Every field optional, positive; absent = no limit
 * on that axis. usd / tokens / turns count the thread's lifetime usage
 * (ThreadDetail.usage); minutes is wall-clock per run. Crossing any one
 * stops the live run and refuses the next start until the cap is raised.
 * usd is provider-reported, so it moves when a turn reports (Claude: per
 * turn result); minutes is the in-turn hard stop.
 */
export interface ThreadBudget {
  usd?: number;
  /** Input + output tokens as the usage ledger records them. */
  tokens?: number;
  turns?: number;
  /** Per-run wall-clock limit. */
  minutes?: number;
}

/** Where an automation lives: this machine only, or the project's solenta.json. */
export type AutomationScope = "private" | "project";

/**
 * Calibration lifecycle (#388): observe runs are report-only, draft runs
 * leave outward actions to a human, act runs do the job.
 */
export type AutomationStage = "observe" | "draft" | "act";

/** A scheduled agent run (Synara-style automation). */
export interface AutomationInfo {
  sessionMode?: "new-thread" | "continue" | "fresh";
  destinationThreadId?: string | null;
  id: string;
  projectId: string;
  /** Private rows stay on this machine; project rows come from solenta.json. */
  scope: AutomationScope;
  name: string;
  prompt: string;
  provider: string;
  model: string | null;
  preset: AutomationPreset;
  /** 0-23 for daily/weekly; null for hourly and cron. */
  hour: number | null;
  /** 5-field local-time expression; set only when preset is "cron" (#1719). */
  cron?: string;
  /** Local-time instant (e.g. "2026-11-01T15:00"); set only when preset is "once" (#1812). */
  runAt?: string;
  enabled: boolean;
  lastRunAt: number | null;
  nextRunAt: number;
  lastError: string | null;
  /** Failed fires in a row; at 3 the scheduler sets enabled=false (#160). */
  consecutiveFailures?: number;
  /** Last fired thread whose outcome has not been counted yet. */
  pendingRunThreadId?: string | null;
  /** Set: fires on GitHub events, preset/hour are ignored. Null: schedule. */
  trigger?: AutomationTrigger | null;
  /** Highest event already handled; null until the first poll baselines. */
  triggerCursor?: number | string | null;
  /** Notes the automation keeps between runs (its <automation-memory> block). */
  memory?: string;
  /** Routing tier (#246); provider/model is the fallback. null = off. */
  tier?: ModelRoute | null;
  /** Hard cap stamped on every thread this automation fires (#286). */
  budget?: ThreadBudget | null;
  /** Lifecycle stage (#388). Absent reads as act. */
  stage?: AutomationStage;
  /** When the current stage began; graduation counts from here. */
  stageSince?: number | null;
  /** Move up a stage on its own after 7 days in one. */
  graduate?: boolean;
}

export interface AutomationWrite {
  sessionMode?: "new-thread" | "continue" | "fresh";
  destinationThreadId?: string | null;
  projectId: string;
  name: string;
  prompt: string;
  provider: string;
  model?: string | null;
  preset: AutomationPreset;
  hour?: number | null;
  /** Required when preset is "cron". */
  cron?: string;
  /** Required when preset is "once". */
  runAt?: string;
  enabled?: boolean;
  trigger?: AutomationTrigger | null;
  memory?: string;
  tier?: ModelRoute | null;
  /** Hard cap per fired thread (#286); null clears. */
  budget?: ThreadBudget | null;
  /** Defaults to observe on create. */
  stage?: AutomationStage;
  graduate?: boolean;
  /** Defaults to private. */
  scope?: AutomationScope;
  /** Slug, project-scope create only. */
  id?: string;
}

/**
 * One retained automation-run thread (issue #938). Linkage is the
 * typed `automationId` stamp on the thread, not the title.
 */
export interface AutomationRunInfo {
  /** Stable per-fire identity for fixed destinations. */
  id?: string;
  runId?: string | null;
  pending?: boolean;
  threadId: string;
  /** Thread create time; the fire that minted this run. */
  startedAt: number;
  /** Actual thread status. Quota-wait is paused in the UI, not completed. */
  status: ThreadStatus;
}

export interface AutomationRunsResult {
  automationId: string;
  /** Newest first, bounded by existing per-automation retention. */
  runs: AutomationRunInfo[];
  /**
   * True when retained runs fill the per-automation cap. Older fires may
   * no longer be retained. Does not prove deletion: the first N fires can
   * all still exist, and protected rows can keep the list at/over the cap.
   */
  retentionLimitReached: boolean;
}

/**
 * Stay-awake mode (issue #364, item 5). See AppSettings.stayAwake.
 */
export type StayAwakeMode = "agent" | "on" | "off";

/**
 * Derived stay-awake runtime state, pushed on "stayAwake:changed" and
 * returned by stayAwake.status(). `blocking` is the ground truth for "is
 * this Mac currently being kept awake"; `onBattery` explains why a mode
 * that would block is currently suspended.
 */
export interface StayAwakeStatus {
  mode: StayAwakeMode;
  /** powerSaveBlocker is held right now. */
  blocking: boolean;
  /** Machine is on battery power (blocker released regardless of mode). */
  onBattery: boolean;
  /** At least one thread status is "working" (drives "agent" mode). */
  anyWorking: boolean;
}

export interface AppSettings {
  /** Hard daily spend cap across all providers; null = no cap. */
  dailyBudgetUsd: number | null;
  /**
   * Per-orchestration spend ceiling (USD): an orchestrator thread's own
   * turns plus its orchWorker crew may not collectively exceed this. When
   * they do, the next orchestration wake-up is refused and the thread lands
   * failed with the reason (issue #67). null = no ceiling.
   */
  orchestrationBudgetUsd: number | null;
  /**
   * Days of silence before a quiet thread auto-settles.
   * null disables the inactivity path entirely — threads then settle only
   * via PR state or an explicit settle. Positive integer when set. The
   * renderer's default when this is absent/undefined stays
   * AUTO_SETTLE_AFTER_DAYS (7): the setting overrides the constant, it
   * does not replace it.
   */
  autoSettleAfterDays: number | null;
  /**
   * When true (the default), a MERGED PR auto-settles the thread. CLOSED
   * still always settles. Only an explicit false on disk turns it off, so
   * upgrades keep the previous "merge = done" behaviour.
   */
  autoSettleOnMerge: boolean;
  /**
   * Opt-in (default false): squash merges from the app drop
   * `Co-authored-by:` trailers naming an AI agent; human co-authors stay.
   */
  stripAgentCoauthors: boolean;
  /**
   * Opt-in (default false, #259): a PR opened from the app gets a
   * clean-context review by a different provider than the thread that wrote
   * it; findings come back to the author thread to filter.
   */
  prCrossReview: boolean;
  /**
   * When true (the default), the app deletes the GitHub head branch after
   * it merges or closes a PR (merge/close from a thread, the PR workspace
   * panel, the fleet/PR list, or the agent pr_merge tool). Never deletes
   * the default branch, a branch with other open PRs, or a fork PR's
   * branch. A deletion failure is logged and never fails the merge/close.
   */
  deleteBranchOnMergeOrClose: boolean;
  /**
   * Default merge method for every Solenta merge site (issue #1781): the
   * thread Merge button, the PR workspace panel, and the agent pr_merge
   * tool. null (the default) follows the repo's own default. A per-project
   * ProjectInfo.defaultMergeMethod overrides this; resolveMergeMethod picks
   * project ?? this setting ?? the repo default, bounded by what the repo
   * actually allows. The transient method picker on each merge action
   * still overrides both for that one merge.
   */
  defaultMergeMethod: MergeMethod | null;
  /**
   * User-registered MCP servers (Skills tab). Built-ins coder-memory and
   * coder-threads are app-owned and never appear here. Enabled entries are
   * folded into every provider's MCP injection on the next turn.
   */
  mcpServers: McpServerInfo[];
  /**
   * When true, plain "New thread" creates an isolated worktree thread by
   * default (local projects only; remote projects always get plain threads).
   * The caret's "New worktree thread" stays an explicit opt-in either way.
   */
  defaultWorktree: boolean;
  /**
   * When true, plain "New thread" creates an ORCHESTRATOR thread: its first
   * prompt is forked to a worker that holds the worktree (issue #202). Wins
   * over defaultWorktree — an orchestrator never holds one itself. Local
   * projects only; remote projects always get plain threads.
   */
  defaultOrchestrate: boolean;
  /**
   * Folder new local worktrees are created in (#1531). null/absent = the
   * default userData/worktrees. Must be an absolute, writable directory.
   * Existing worktrees stay where they were created.
   */
  worktreeRoot?: string | null;
  /**
   * Provider id for new threads that do not inherit from the selected
   * thread (issue #711). Autodispatch and issue-created threads use this.
   * null = Claude Code (the historical hardcoded default).
   */
  defaultProvider: string | null;
  /**
   * Model id paired with defaultProvider. null = that provider's default.
   */
  defaultModel: string | null;
  /**
   * Ordered provider ids to try after a quota-exhausted turn (issue #711).
   * Empty = no failover: park on a reset clock, otherwise fail the turn.
   */
  quotaFailover: string[];
  /**
   * First-run onboarding wizard has been finished or skipped (#628).
   * Absent/undefined/false means it has not been seen yet. Store-persisted
   * (not localStorage) so web mode and tests share the same flag.
   */
  onboardingSeen?: boolean;
  /**
   * Global desktop-notification switch. False silences every thread; true
   * (the default) leaves per-thread mute in charge. Only an explicit false
   * on disk turns it off, so upgrades keep notifying.
   */
  notifications: boolean;
  /**
   * Alert sound when a thread needs the user while the window is focused
   * (#1506), the case where no desktop notification is shown. Opt-in: only
   * an explicit true plays it. Never changes the notifications' own sound.
   */
  notificationSound: boolean;
  /**
   * Per-event switches under `notifications` (#1725); they gate the desktop
   * notification and the alert sound. Defaults: all on except ciFailed.
   * automationFinished covers done/failed on automation threads; ciFailed
   * fires when PR watch sees a new failing check.
   */
  notifyEvents: NotifyEvents;
  /**
   * Project ids whose threads notify (#1746): desktop notification and
   * alert sound. Empty = every project. Deleted ids are ignored.
   */
  notificationProjects: string[];
  /**
   * Ask "how much time did this save you?" when a run finishes (issue #401).
   * Opt-in: absent/false means the card never appears and the felt-vs-actual
   * section of the Fleet view stays empty.
   */
  feltEstimatePrompt: boolean;
  /**
   * Labs (issue #1806): after a turn finishes successfully on the open
   * thread, run one cheap completion over the fm-title path and offer the
   * result as a ghost suggestion in the empty composer. Opt-in: absent/false
   * means no extra model call ever runs. Never fires for automation or
   * notice-delivered turns (electron/fm-suggest.js maybeSuggestNextPrompt).
   */
  suggestNextPrompt: boolean;
  /**
   * Electron webContents zoom factor (issue #652). Default 1; clamped to
   * 0.8–1.6 in 0.1 steps. View-menu zoom and the Settings control share this.
   */
  uiScale: number;
  /**
   * Appearance (issue #651). "system" follows the OS via prefers-color-scheme;
   * "light" and "dark" stay put. Absent/junk on disk heals to "dark" so
   * upgrades of the previously-dark-only app do not flip overnight.
   */
  theme: "system" | "light" | "dark";
  /**
   * How the agents (right) sidebar starts (issue #767). "closed" hides it
   * to a rail; "open" shows Pulse/Memory. Absent/junk heals to "closed".
   * ⌘. still toggles for the session; this value is the next-launch default
   * unless agentsPanelRememberLast is on and a last toggle exists.
   */
  agentsPanelDefault: "closed" | "open";
  /**
   * Persist the last ⌘./rail agents-panel toggle across launches (issue
   * #769). Off by default so the Closed/Open default stays the launch
   * source. Absent/junk heals to false. When on and no last state exists,
   * agentsPanelDefault is the fallback.
   */
  agentsPanelRememberLast: boolean;
  /**
   * Stay-awake control (issue #364, item 5). "agent" (the default) holds a
   * powerSaveBlocker only while a thread is working; "on" holds it always;
   * "off" never blocks. On battery power the blocker is released regardless
   * of mode. Absent/junk on disk heals to "agent".
   */
  stayAwake: StayAwakeMode;
  /**
   * Continue automatically when a provider usage limit resets (#462).
   * Default on; only an explicit false opts out (Claude's /config row).
   * Per-thread quotaWaitAutoResume overrides this.
   */
  quotaWaitAutoResume: boolean;
  /**
   * Confirm before a user-initiated quit that would stop live agents,
   * questions/approvals, or managed terminal/server sessions (issue #1195).
   * Default on; only an explicit false opts out.
   */
  confirmQuitWithActiveWork: boolean;
  /**
   * Ask before a send resumes a Claude session idle past the prompt-cache
   * TTL with a large context (re-read uncached). Default on; only an
   * explicit false ("Don't ask again") opts out.
   */
  confirmColdClaudeResume: boolean;
  /**
   * Trackpad pinch magnifies the window like a browser, via
   * webContents.setVisualZoomLevelLimits (issue #1807). Default on; an
   * explicit false pins the limit at 1 (no visual zoom). Independent of
   * uiScale/Cmd+±, which set the layout zoom factor instead.
   */
  pinchZoomWindow: boolean;
  /**
   * Windows/Linux only (issue #1807): closing the window hides it behind a
   * tray icon instead of quitting. Default off. macOS is unaffected; it
   * already keeps the app in the dock on window close. The tray's own Quit,
   * the Quit menu, and an updater restart still go through the normal
   * confirm-quit-with-active-work flow.
   */
  closeToTray: boolean;
  /**
   * Subscription usage and the account picker in the menu bar (#1859): its
   * own menu bar item on macOS, extra rows in the close-to-tray menu on
   * Windows/Linux. Picking an account sets defaultProvider. Default off.
   */
  menuBarUsage: boolean;
  /**
   * Per-CLI default account (#1859): provider id -> instance id, e.g.
   * `{ claude: "work" }`. New threads on a bare provider and new terminals
   * use it; absent = the CLI's own login. Set from the menu bar.
   */
  defaultAccounts: Record<string, string>;
  /**
   * After a restart, give each thread whose run was interrupted one
   * automatic follow-up turn (issue #1512 I3). Default off.
   */
  resumeInterruptedRuns: boolean;
  /**
   * When a turn finishes, send every waiting queued follow-up as ONE turn
   * (#468). Default on; false runs them one per turn (#1501).
   */
  combineQueuedFollowUps: boolean;
  /**
   * Offer agents the coder-threads solenta_bug_report tool (#1703), which
   * files redacted Solenta defects through /feedback. Default on.
   */
  agentBugReports: boolean;
  /** Solenta tool, injection, and secret checks. Default on; false opts out. */
  guardrailsEnabled: boolean;
  /**
   * Opt-in (issue #1765, default false): a main-process scheduler compacts
   * an idle Claude thread (not working, 50-58 minutes since its last turn,
   * context at/above COLD_COMPACT_MIN_TOKENS) before the hour prompt-cache
   * TTL lapses, reusing the "Compact first" chip's own mechanism (a bare
   * `/compact` turn). Each compaction spends one turn.
   */
  idleCompactClaudeThreads: boolean;
  /**
   * Extra instructions appended to the auto-generated thread title prompt
   * (issue #1765, electron/fm-title.js buildTitlePrompt). Trimmed, capped
   * at TITLE_INSTRUCTIONS_MAX (~500) chars. Default "" = the plain "6
   * words" prompt.
   */
  titleInstructions: string;
  /**
   * Extra instructions appended to the generated commit message prompt
   * (issue #1774, electron/commitmsg.js buildPrompt), as a "Follow these
   * instructions from the user:" block that takes precedence over the
   * default conventional-commits style. Trimmed, capped at
   * COMMIT_MESSAGE_INSTRUCTIONS_MAX (~1000) chars. Default "".
   */
  commitMessageInstructions: string;
  /**
   * Extra instructions appended to the generated PR title/body prompt
   * (issue #1774, electron/commitmsg.js buildPrPrompt), same shape as
   * commitMessageInstructions. The repo's PR template still applies.
   * Trimmed, capped at PR_INSTRUCTIONS_MAX (~1000) chars. Default "".
   */
  prInstructions: string;
  /**
   * Provider/model used to generate commit messages and PR title/body
   * (#1780, electron/commitmsg.js). null (the default) means the thread's
   * own provider/model, as before. When set, that provider's CLI must be
   * installed or the thread's is used instead (console warning).
   */
  gitTextModel: { provider: string; model: string | null } | null;
  /**
   * PR size cap in changed lines (additions + deletions vs the base branch),
   * enforced when a PR is created from the app (issue #402, DORA small
   * batches as a product default). Default 400; null disables the cap.
   * Oversized PRs can still be created via createPr's allowOversize override.
   */
  prDiffCapLines: number | null;
  /**
   * Max simultaneous agent runs across all projects (issue #166). Starts
   * beyond it wait in a FIFO run queue (ThreadInfo.runQueue) and are admitted
   * as runs settle. Default 4; null disables the cap.
   */
  maxConcurrentRuns: number | null;
  /**
   * Update channel override; null follows the channel stamped at package
   * time. Has no effect in an unstamped dev tree (updates stay disabled).
   */
  updateChannel: "prod" | "nightly" | null;
  /**
   * Saved agent profiles, in user order. Applying one is exactly the three
   * per-thread calls the composer already makes (setProvider, then
   * setReasoningEffort, then setPermissionMode) — a profile stores the
   * combination, it does not introduce a fourth kind of thread state.
   */
  agentProfiles: AgentProfile[];
  /** Named provider instances (#453). */
  providerInstances: ProviderInstance[];
  /** Opt-in, read-only CLIProxy Claude quotas. The key is write-only in renderer IPC. */
  cliProxyUsage?: CliProxyUsageSettings;
  /** Model favourites and custom ids per provider ref (#1714). */
  providerModels?: Record<string, ProviderModelPrefs>;
  /**
   * Agent profile the Planboard's Orchestrator: Default option applies
   * (issue #725). null = inherit the currently selected thread, which is
   * what Default did before this field existed. Unknown ids heal to null.
   */
  defaultOrchestratorProfileId: string | null;
  /**
   * Reusable prompt text (issue #189). Typing `@name` in the composer offers
   * the snippet above file matches; accepting replaces the token with text.
   */
  promptSnippets: PromptSnippet[];
  /**
   * Described worker-model pool (issue #467). Orchestration workers default
   * to `defaultAlias` (or inherit the lead when the pool is empty). The lead
   * picks per spawn by alias from the one-line descriptions, not a raw
   * model id. `force` pins every worker to the default. Does not route the
   * user-facing thread (that is issue #246).
   */
  subagentPool: SubagentPool;
  /** OpenTelemetry export (issue #280). */
  otel: OtelSettings;
  /**
   * Linear personal API key for ticket ingestion (issue #169). Encrypted at
   * rest like MCP tokens. null/empty means unset; LINEAR_API_KEY in the
   * environment is the fallback. Never required for GitHub issues.
   */
  linearApiKey?: string | null;
  sentryAuthToken?: string | null;
  /**
   * Voice input provider (#1725). Keys go in on save and come back only as
   * hasOpenaiKey / hasElevenlabsKey; omit a key in a patch to keep it.
   */
  speech?: SpeechSettings;
  /**
   * GitHub account / saved token per host (issue #1528). Read back with
   * `hasToken` only; the token itself never reaches the renderer.
   */
  githubHosts?: GithubHostSetting[];
  /**
   * Telegram chat channel (issue #1718). Read back with `hasToken` only;
   * send `botToken` to replace it, null to clear, omit to keep.
   */
  telegram?: TelegramSettings;
  /** Slack chat channel (Socket Mode). Tokens read back as `hasAppToken` / `hasToken`. */
  slack?: SlackSettings;
  /** Discord chat channel (Gateway). Read back with `hasToken` only. */
  discord?: DiscordSettings;
  /**
   * Outbound webhook (issue #167). POSTs a small JSON payload when a thread
   * finishes or waits for permission. Independent of the desktop-notification
   * switch and of window focus. null URL (the default) sends nothing.
   */
  webhook: WebhookSettings;
  /**
   * User model prices, model id → USD per million tokens (#1531). Only
   * prices usage the provider reported tokens for but no cost; a provider's
   * own cost (Claude's total_cost_usd) always wins. Whole-map replace on set.
   */
  modelPrices?: Record<string, ModelPrice>;
  /**
   * Privacy gateway (#295): redaction applied to every prompt Solenta hands a
   * provider CLI. Per-provider level, falling back to `default`; absent or
   * junk heals to everything off. Merged on set.
   */
  privacyGateway?: PrivacyGatewaySettings;
  /**
   * At-rest encryption of stored secrets (#1715), read-only. "unavailable"
   * means a packaged build found no OS keychain and writes plaintext;
   * `locked` lists sealed values this machine cannot open, kept on disk
   * until replaced.
   */
  secretStorage?: {
    encryption: "on" | "off" | "unavailable";
    locked: string[];
  };
}

export type PrivacyLevel = "off" | "secrets" | "strict";

export interface PrivacyGatewaySettings {
  default: PrivacyLevel;
  /** Provider id → level. Missing ids use `default`. */
  providers: Record<string, PrivacyLevel>;
  /** Extra regexes (JavaScript syntax), redacted at the strict level. */
  patterns: string[];
}

/** USD per million tokens. Cache reads/writes fall back to `input`. */
export interface ModelPrice {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
}

/** One prompt snippet. `name` is one token: letters, digits, `.`, `-`, `_`. */
export interface PromptSnippet {
  name: string;
  text: string;
}

/**
 * Generic outbound webhook for Slack, Discord, ntfy, or any POST URL.
 * Event toggles default true so a pasted URL fires immediately.
 */
export interface WebhookSettings {
  /** http(s) POST URL. null (the default) sends nothing. */
  url: string | null;
  onDone: boolean;
  onFailed: boolean;
  onWaiting: boolean;
}

/** Telegram chat channel config (issue #1718). */
export interface TelegramSettings {
  /** Connected on the last Connect; reconnects at launch. Set by Connect/Disconnect only. */
  enabled?: boolean;
  /** Write-only: never sent to the renderer. */
  botToken?: string | null;
  /** Read-only: a token is saved. */
  hasToken?: boolean;
  /** Numeric Telegram user ids; nothing runs until one is set. */
  allowedSenderIds: string[];
  /** Project new chat threads start in. */
  projectId: string | null;
  /** Optional AgentProfile applied to new chat threads. */
  agentProfileId: string | null;
}

/** Chat channel kinds (issue #1718). */
export type ChannelKind = "telegram" | "slack" | "discord";

/**
 * Slack chat channel config (Socket Mode). `allowedSenderIds` are Slack
 * member ids (U…). Both tokens are write-only.
 */
export interface SlackSettings extends TelegramSettings {
  /** Write-only xapp- app-level token (opens the socket). */
  appToken?: string | null;
  /** Read-only: an app-level token is saved. */
  hasAppToken?: boolean;
}

/** Discord chat channel config: Telegram's shape, with Discord user ids. */
export type DiscordSettings = TelegramSettings;

export interface ChannelState {
  state: "off" | "connecting" | "connected" | "error";
  /** Bot username without the @, once the token check succeeded. */
  botUsername: string | null;
  error: string | null;
}

/** Live state of each chat channel (settings.channelStatus). */
export type ChannelStatus = Record<ChannelKind, ChannelState>;

/** Outcome of settings.testWebhook. `status` is absent on a transport error. */
export interface WebhookTestResult {
  ok: boolean;
  status?: number;
  error?: string;
}

/**
 * OTLP export config. Solenta is the only place a cross-provider trace tree
 * exists, so it emits GenAI spans itself rather than relying on any one CLI.
 */
export interface OtelSettings {
  /**
   * OTLP/HTTP base endpoint, e.g. "http://127.0.0.1:4318". Spans POST to
   * `<endpoint>/v1/traces`. null (the default) turns export off entirely —
   * nothing is buffered and no network call is ever made.
   */
  endpoint: string | null;
  /** Extra headers on every OTLP POST (auth). Values are never echoed back. */
  headers: Record<string, string>;
  /**
   * When true, Claude Code spawns also get CLAUDE_CODE_ENABLE_TELEMETRY=1 and
   * OTEL_EXPORTER_OTLP_ENDPOINT pointed at the same collector, so its native
   * metrics land beside our spans. No effect when endpoint is null.
   */
  claudeMetrics: boolean;
}

/** Why a thread counted as an offender in failure-mode clustering. */
export type FailureKind = "failed" | "stalled" | "retried";

/** One offending thread inside a FailureMode. */
export interface FailureOffender {
  threadId: string;
  threadTitle: string;
  projectId: string;
  provider: string;
  kind: FailureKind;
  /** Epoch ms of the failure. */
  at: number;
}

/**
 * A recurring failure mode: one normalized error signature seen across
 * threads. Derived from the event log on demand — no LLM, no stored state.
 */
export interface FailureMode {
  /** Stable id: hash of the signature. */
  id: string;
  /** Normalized signature — paths, ids, numbers and quotes redacted. */
  signature: string;
  /** First raw error text that produced this signature, for display. */
  sample: string;
  /** Offender count (>= 2; one-offs are not a recurring mode). */
  count: number;
  /** Newest first, capped at 20. */
  offenders: FailureOffender[];
  /** Epoch ms of the newest offender. */
  lastAt: number;
}

/**
 * A named (provider, model, effort, permission) combination — "cheap scout"
 * vs "deep worker" — selectable from the composer's model picker.
 *
 * Order matters when applying: setProvider resets reasoningEffort to null on a
 * provider switch, so effort must be set after it (see Composer.pickProfile).
 */
export interface AgentProfile {
  /** Stable id; generated at create time, never reused. */
  id: string;
  /** Display name, 1-40 chars after trim. */
  name: string;
  /** ProviderInfo.id, or a `<provider>:<instance>` ref (#453). Kept even when that CLI is not installed. */
  provider: string;
  /** Model override id; null = provider default. */
  model: string | null;
  /** null = provider default (no --effort flag). */
  reasoningEffort: ReasoningEffort | null;
  ultracode?: boolean;
  /** Plan-mode model (#1716); absent = plan on `model`. */
  planModel?: string | null;
  /** Plan-mode effort; absent/null keeps `reasoningEffort`. */
  planReasoningEffort?: ReasoningEffort | null;
  permissionMode: PermissionMode;
  /** Permission matrix (#262). Absent = no rules, default "ask". */
  policy?: GovernancePolicy;
  /** Auto-approve toggles (#1721), copied onto a thread when applied. */
  autoApprove?: AutoApprove;
  /**
   * Default hard cap (#286), copied onto a thread when the profile is
   * applied. Absent leaves the thread's own cap alone.
   */
  budget?: ThreadBudget;
}

/**
 * Governance matrix (#262). `block` and `deny` both auto-deny; `block` is the
 * floor ("never, not a prompt"), `deny` a visible rejection. Deny wins:
 * every matching rule is collected and the most severe action decides.
 */
export type GovernanceAction = "block" | "deny" | "ask" | "allow";

export interface GovernanceRule {
  /**
   * tool: glob vs tool name. bash: glob vs normalized command.
   * write: glob vs canonical absolute path of a write tool.
   * network: glob vs any hostname the call reaches.
   */
  kind: "tool" | "bash" | "write" | "network";
  /** Case-insensitive glob, `*` and `?` only. 1-200 chars after trim. */
  match: string;
  action: GovernanceAction;
}

export interface GovernancePolicy {
  /** What an unmatched call does. */
  defaultAction: "ask" | "allow";
  /** At most 40. */
  rules: GovernanceRule[];
}

/** Who decided a governed tool call. */
export type GovernanceLayer =
  | "builtin"
  | "normalize"
  | "profile.block"
  | "profile.deny"
  | "profile.ask"
  | "profile.allow"
  | "profile.default"
  | "session"
  | "seatbelt";

/** Canonical form of a tool call, as the matcher saw it. */
export interface GovernanceCall {
  tool: string;
  command: string | null;
  path: string | null;
  hosts: string[];
}

/** One HMAC-chained audit row, as listed to the renderer (no hmac / prev). */
export interface GovernanceAuditEntry {
  v: 1;
  /** 1-based position in the chain. */
  seq: number;
  /** Epoch ms. */
  ts: number;
  threadId: string;
  profileId: string | null;
  provider: string;
  toolName: string;
  /** SHA-256 of the canonical declared action. */
  actionHash: string;
  declared: GovernanceCall;
  /** What actually ran; null on ask / deny rows. */
  executed: GovernanceCall | null;
  decision: "allow" | "ask" | "deny";
  layer: GovernanceLayer;
  rule: string | null;
  reason: string;
}

export type GovernanceVerifyResult =
  | { ok: true; entries: number }
  | { ok: false; seq?: number; reason: string };

/** Lifecycle events a user hook can run on (#1724). */
export type UserHookEvent =
  | "PreToolUse"
  | "PostToolUse"
  | "UserPromptSubmit"
  | "Stop";

/** One hook's latest run (from a real event or the Test button). */
export interface UserHookRunResult {
  id: string;
  event: UserHookEvent;
  /** null when it timed out or failed to start. */
  exitCode: number | null;
  durationMs: number;
  timedOut: boolean;
  error: string | null;
  /** First lines of stderr (or stdout). */
  output: string;
  at: number;
}

export interface UserHookRow {
  /** `user:<index>` or `project:<index>`. */
  id: string;
  event: UserHookEvent;
  matcher: string | null;
  command: string[];
  timeoutMs: number;
  /**
   * Project hooks only: repo files the command runs (path relative to the
   * project, sha256 of the checkout copy). Approval pins them too (#1737).
   */
  scripts?: Array<{ path: string; sha256: string }>;
  lastRun: UserHookRunResult | null;
}

export interface UserHookSource {
  path: string;
  exists: boolean;
  /** sha256 of the file bytes plus any repo scripts it runs; what Approve pins. */
  hash: string | null;
  /** Validation error; an invalid file runs no hooks. */
  error: string | null;
  /** Project file only: approved for exactly this hash. */
  trusted?: boolean;
  hooks: UserHookRow[];
}

export interface UserHooksList {
  user: UserHookSource;
  /** null without a (local) project. */
  project: UserHookSource | null;
  /** Providers that run PreToolUse before the tool; the rest are best effort. */
  nativePreToolUse: string[];
}

/**
 * One described candidate in the worker-model pool. The lead picks by
 * `alias`; `description` is the one-liner it sees.
 */
export interface SubagentPoolEntry {
  /** Lowercase slug the lead passes as thread_fork `pool`. 1-32 chars. */
  alias: string;
  /** ProviderInfo.id. Kept even when that CLI is not installed. */
  provider: string;
  /** Model override id; null = provider default. */
  model: string | null;
  /** One-line scenario. 1-160 chars after trim. */
  description: string;
  /**
   * User-set: workers on this alias may run in a higher permission mode than
   * their lead (e.g. headless grok/kimi need bypass). Absent = never (#1425).
   */
  allowEscalation?: boolean;
}

/**
 * Settings-level menu of worker models. Empty `entries` means workers
 * inherit the lead's provider (today's behaviour).
 */
export interface SubagentPool {
  /** Alias workers use when the lead omits `pool`. null = inherit lead. */
  defaultAlias: string | null;
  /** When true, every worker uses `defaultAlias`; lead picks are ignored. */
  force: boolean;
  entries: SubagentPoolEntry[];
}

/** How an MCP server was added. Independent of transport. */
export type McpServerProvenance = "added" | "curated";

/** Stored remote MCP server (settings slice). Legacy rows omit transport. */
export interface McpServerRemoteInfo {
  name: string;
  transport?: "http" | "sse";
  url: string;
  headers?: Record<string, string>;
  token?: string;
  enabled: boolean;
  provenance?: McpServerProvenance;
  catalogId?: string;
  toolRules?: McpToolRules;
}

/** Stored local stdio MCP server (settings slice). */
export interface McpServerStdioInfo {
  name: string;
  transport: "stdio";
  command: string;
  args: string[];
  env?: Record<string, string>;
  cwd?: string;
  enabled: boolean;
  trusted: boolean;
  provenance?: McpServerProvenance;
  catalogId?: string;
  toolRules?: McpToolRules;
}

/**
 * A user-registered MCP server entry (settings slice). Built-ins
 * coder-memory and coder-threads are app-owned and never appear here.
 * Legacy `{name,url,token?,enabled}` is remote HTTP.
 */
export type McpServerInfo = McpServerRemoteInfo | McpServerStdioInfo;

/** Public remote MCP definition: header names only, never values or token. */
export interface McpServerRemoteDefinition {
  name: string;
  transport: "http" | "sse";
  url: string;
  headerNames: string[];
  hasToken: boolean;
  enabled: boolean;
  provenance?: McpServerProvenance;
  catalogId?: string;
  /** Present when signed in through MCP OAuth (#1720). Never the token. */
  oauth?: { refreshable: boolean; expiresAt?: number };
  toolRules?: McpToolRules;
}

/** Per-tool allow/ask/deny for one MCP server (#1720). */
export type McpToolAction = "allow" | "ask" | "deny";
export type McpToolRules = Record<string, McpToolAction>;

/** One tool from an MCP server's tools/list (#1720). */
export interface McpToolInfo {
  name: string;
  description: string;
}

/** Public stdio MCP definition: env names only, never values. */
export interface McpServerStdioDefinition {
  name: string;
  transport: "stdio";
  command: string;
  args: string[];
  envNames: string[];
  hasSecrets: boolean;
  cwd?: string;
  enabled: boolean;
  trusted: boolean;
  provenance?: McpServerProvenance;
  catalogId?: string;
  toolRules?: McpToolRules;
}

/** Redacted MCP definition returned by mcp.* methods. */
export type McpServerDefinition =
  | McpServerRemoteDefinition
  | McpServerStdioDefinition;

/** Capability a pairing token may grant (#157). `read` is always present. */
export type PairingCapability = "read" | "launch" | "steer" | "read_all";

/** Public pairing row. The raw token is never stored here. */
export interface PairingInfo {
  id: string;
  name: string;
  tokenPrefix: string;
  capabilities: PairingCapability[];
  /** Null means every current project. */
  projectIds: string[] | null;
  expiresAt: number | null;
  createdAt: number;
  lastUsedAt: number | null;
  revokedAt: number | null;
  requireApproval: boolean;
  managedWorktree: boolean;
  launchesPerHour: number;
  readsPerMinute: number;
  expired?: boolean;
  kind?: "token" | "oauth";
  clientId?: string | null;
}

export interface PairingFunnelStatus {
  installed: boolean;
  loggedIn: boolean;
  host: string | null;
  serving: boolean;
  url: string | null;
  error?: string;
}

export interface PairingServerInfo {
  running: boolean;
  port: number | null;
  url: string | null;
  publicUrl?: string | null;
  publicEnabled?: boolean;
  funnel?: PairingFunnelStatus;
}

export interface OauthConsentInfo {
  id: string;
  clientName: string;
  redirectUri: string;
  createdAt: number;
}

export interface OauthConsentApproveInput {
  id: string;
  capabilities?: PairingCapability[];
  projectIds?: string[] | null;
  ttlMs?: number | null;
  requireApproval?: boolean;
  managedWorktree?: boolean;
}

export interface PairingList {
  pairings: PairingInfo[];
  server: PairingServerInfo;
}

export interface PairingCreateInput {
  name: string;
  projectIds?: string[] | null;
  capabilities?: PairingCapability[];
  /** Lifetime in ms. null/0 = no expiry. Omit for the 30-day default. */
  ttlMs?: number | null;
  requireApproval?: boolean;
  managedWorktree?: boolean;
  launchesPerHour?: number;
  readsPerMinute?: number;
}

/** Returned once at mint. `token` is not persisted and is not listed later. */
export interface PairingCreated {
  pairing: PairingInfo;
  token: string;
  url: string | null;
  claudeDesktopJson: string | null;
  pairingPrompt: string | null;
  /** agent_servers entry that runs Solenta as an ACP agent in Zed/JetBrains (#272). */
  acpJson?: string | null;
}

/** A browser or phone allowed into Solenta Web (#1512 I2). Token never listed. */
/**
 * What a paired device may do, checked on the host per channel (#1530,
 * electron/webScopes.js). "full" covers everything; terminal:type implies
 * terminal:observe; read is always on.
 */
export type WebDeviceScope =
  | "read"
  | "steer"
  | "files"
  | "git"
  | "terminal:observe"
  | "terminal:type"
  | "preview"
  | "settings"
  | "full";

export interface WebDeviceInfo {
  /** Browser enrollment sessions expire; legacy direct devices omit this. */
  expiresAt?: number;
  id: string;
  name: string;
  createdAt: number;
  /** Last successful sign-in, minute precision. */
  lastSeenAt: number | null;
  /** The single pre-device token (userData/web-token). */
  legacy: boolean;
  /** Fixed at pairing; revoke and re-pair to change. */
  scopes: WebDeviceScope[];
}

/** Detected, never installed. `url` is set while Serve points at Solenta Web. */
export interface WebTailscaleStatus {
  installed: boolean;
  loggedIn: boolean;
  /** MagicDNS name, without the trailing dot. */
  host: string | null;
  serving: boolean;
  url: string | null;
  error?: string;
}

export interface WebAccessStatus {
  running: boolean;
  /** Listening beyond loopback (0.0.0.0). Off unless the user turns it on. */
  lan: boolean;
  port: number;
  urls: { kind: "local" | "lan"; url: string }[];
  devices: WebDeviceInfo[];
  tailscale: WebTailscaleStatus;
}

/** Returned once from addDevice. The token is stored only as a hash. */
export interface WebEnrollmentCreated {
  grant: string;
  name: string;
  scopes: WebDeviceScope[];
  expiresAt: number;
  sessionTtlMs: number;
  computerId: string;
}
export interface WebEnrollmentStatus {
  computerId: string | null;
  devices: WebDeviceInfo[];
}

export interface WebDeviceCreated {
  device: WebDeviceInfo;
  token: string;
}

/** Whole-definition upsert input. Omitted secrets preserve existing values. */
export type McpServerSaveInput =
  | {
      name: string;
      transport?: "http" | "sse";
      url?: string;
      headers?: Record<string, string>;
      token?: string;
      enabled: boolean;
      provenance?: McpServerProvenance;
      catalogId?: string;
    }
  | {
      name: string;
      transport: "stdio";
      command?: string;
      args?: string[];
      env?: Record<string, string>;
      cwd?: string;
      enabled: boolean;
      trusted?: boolean;
      provenance?: McpServerProvenance;
      catalogId?: string;
    };

/** A row from the main-process curated MCP catalog. */
export interface McpCatalogEntry {
  id: string;
  name: string;
  description: string;
  publisher: string;
  sourceUrl: string;
  homepage: string;
  transport?: "http" | "sse" | "stdio";
  risk?: string;
  requiredSecrets?: Array<{ id: string; label: string }>;
  installed: boolean;
  /** Marketplace filter group, e.g. "Developer tools". */
  category?: string;
  /** "oauth": sign in after install; "key": the install form asks for one. */
  auth?: "oauth" | "key" | "none";
  /** Name of the installed server row, for Uninstall. */
  installedName?: string;
  /** The URL or command line that will be registered. */
  summary?: string;
}

/** One-click Xcode MCP pairing (#488). */
export interface XcodeMcpStatus {
  project: { kind: "workspace" | "project" | "package"; name: string };
  /** `xcrun --find mcpbridge` succeeded (Xcode 26.3+). */
  bridge: boolean;
  /** MobileBuildMCP binary on PATH (`mobilebuildmcp` or legacy `xcodebuildmcp`). */
  buildMcp: string | null;
  /** Name of an MCP server that already drives Xcode. */
  paired: string | null;
  recommended: "mobilebuildmcp" | "xcode" | null;
}

export type McpImportKind = "local" | "github" | "catalog" | "json";

export type McpPreviewImportInput =
  | { kind: "github"; url: string }
  | { kind: "catalog"; id: string }
  | { kind: "json"; text: string };

export interface McpProviderSupport {
  id: string;
  supported: boolean;
  note?: string;
}

/** One server inside an MCP import preview. Never includes secret values. */
export interface McpPreviewServer {
  name: string;
  transport: "http" | "sse" | "stdio";
  command?: string;
  args?: string[];
  url?: string;
  cwd?: string;
  envNames: string[];
  headerNames: string[];
  hasToken: boolean;
  requiresTrust: boolean;
  collision: boolean;
  warnings: string[];
  providers: McpProviderSupport[];
}

export interface McpImportPreview {
  previewId: string;
  source: {
    label: string;
    kind: McpImportKind;
  };
  servers: McpPreviewServer[];
  warnings: string[];
}

export interface McpInstallRequest {
  previewId: string;
  selected: string[];
  replace: boolean;
  trustLocal?: boolean;
  trustLocalCommands?: boolean;
  secrets?: Record<string, string>;
}

export interface McpInstallResult {
  /** Redacted installed definitions (main), or bare names from older twins. */
  installed: Array<McpServerDefinition | string>;
}

/** Credential values are supplied only during desktop approval, never here. */
export interface McpProposal {
  id: string;
  reviewToken: string;
  action: "add" | "remove";
  status: "pending" | "approved" | "dismissed" | "stale";
  at: number;
  config: {
    name: string;
    transport?: "stdio" | "http" | "sse";
    command?: string;
    args?: string[];
    cwd?: string;
    url?: string;
    envNames?: string[];
    headerNames?: string[];
  };
}

export interface McpProposalResolution {
  threadId: string;
  proposalId: string;
  resolution: "approved" | "dismissed";
  trustLocal?: boolean;
  reviewToken?: string;
  secrets?: Record<string, string>;
}

/** A CLI custom agent a thread can run as (#172). */
export interface CliAgentInfo {
  name: string;
  description: string;
  source: "builtin" | "project" | "user";
}

/**
 * A writable skills directory we fan a skill out to: one per provider that
 * reads SKILL.md, plus the cross-agent ~/.agents/skills convention.
 */
export type SkillTarget =
  | "claude"
  | "agents"
  | "codex"
  | "grok"
  | "opencode"
  | "kimi"
  | "cursor"
  | "muse";

/** Where a skill was found on disk; "project" is the read-only project dir. */
export type SkillSource = SkillTarget | "project";

/**
 * How the skill arrived. Independent of `source` (which provider copy we
 * listed). Missing or untrusted on-disk markers are "added".
 */
export type SkillProvenance = "curated" | "added" | "project";

/** Optional origin written by a main-owned `.solenta-skill.json` marker. */
export interface SkillOrigin {
  catalogId?: string;
  sourceLabel?: string;
  sourceUrl?: string;
  packageId?: string;
  importedAt?: string;
}

/** A discovered skill (SKILL.md) as surfaced to the Skills tab. */
export interface SkillInfo {
  name: string;
  description: string;
  source: SkillSource;
  /** Targets that currently hold this skill; empty for project skills. */
  installedIn: SkillTarget[];
  /**
   * Active targets this skill is missing from — non-empty means drift, and
   * skills.sync() clears it. Only targets whose CLI dir exists are counted.
   */
  missingFrom: SkillTarget[];
  /** SKILL.md differs from source; sync deliberately preserves these variants. */
  differentIn?: SkillTarget[];
  /** SKILL.md size in bytes: the context this skill costs once invoked. */
  bytes: number;
  provenance: SkillProvenance;
  origin?: SkillOrigin;
}

/** A row from the main-process curated catalog. */
export interface SkillCatalogEntry {
  id: string;
  name: string;
  description: string;
  publisher: string;
  sourceUrl: string;
  homepage: string;
  installed: boolean;
}

export type SkillImportKind = "local" | "github" | "catalog";

export type SkillPreviewImportInput =
  | { kind: "github"; url: string }
  | { kind: "catalog"; id: string };

export interface SkillPreviewEntry {
  name: string;
  description: string;
  files: string[];
  bytes: number;
  warnings: string[];
  collision: boolean;
}

export type SkillPluginActivationKind =
  | "claude-plugin"
  | "codex-plugin"
  | "grok-plugin"
  | "plugin"
  | "hooks"
  | "commands";

export interface SkillPluginExtra {
  provider: string;
  label: string;
  executableFiles: string[];
  activation: {
    kind: SkillPluginActivationKind;
    status: "pending";
  };
}

export type SkillPluginResultStatus =
  | "activated"
  | "manual"
  | "failed"
  | "skipped"
  | "covered"
  | "unsupported";

export interface SkillPluginInstallResult {
  provider: string;
  label: string;
  status: SkillPluginResultStatus;
  error?: string;
  instructions?: string[];
}

/** Opaque staged import. Never includes absolute staging paths. */
export interface SkillImportPreview {
  previewId: string;
  source: {
    label: string;
    kind: SkillImportKind;
  };
  skills: SkillPreviewEntry[];
  plugins: SkillPluginExtra[];
}

export interface SkillInstallRequest {
  previewId: string;
  selected: string[];
  replace: boolean;
  trustPluginCode: boolean;
}

export interface SkillInstallResult {
  installed: Array<{ name: string; installedIn: SkillTarget[] }>;
  plugins: SkillPluginInstallResult[];
}

/** Claude Code, Cursor, or Codex home on disk. */
export type HarnessSourceId = "claude" | "cursor" | "codex";

export interface HarnessSourceInfo {
  id: HarnessSourceId;
  label: string;
  present: boolean;
}

export interface HarnessSkillRow {
  id: string;
  name: string;
  description: string;
  origin: string;
  bytes: number;
  alreadyImported: boolean;
  warnings: string[];
}

/** Custom slash command markdown (`/draft`, `/git:pr`, `/plugin:name`) from Claude or Codex. */
export interface HarnessCommandRow {
  id: string;
  name: string;
  description: string;
  origin: "user" | "project" | "plugin";
  bytes: number;
  alreadyImported: boolean;
}
export interface HarnessMcpRow {
  id: string;
  name: string;
  transport: "http" | "sse" | "stdio";
  command?: string;
  args?: string[];
  url?: string;
  cwd?: string;
  envNames: string[];
  headerNames: string[];
  hasToken: boolean;
  hasSecrets: boolean;
  requiredSecrets: Array<{ id: string; label: string }>;
  requiresTrust: boolean;
  collision: boolean;
  alreadyImported: boolean;
  warnings: string[];
}

export interface HarnessTextRow {
  id: string;
  title: string;
  excerpt: string;
  bytes: number;
  alreadyImported: boolean;
}

export interface HarnessSettingsRow {
  id: string;
  title: string;
  summary: string;
  alreadyImported: boolean;
}

/** Opaque staged harness import. Never includes secret values or staging paths. */
export interface HarnessImportPreview {
  previewId: string;
  source: { id: HarnessSourceId; label: string };
  skills: HarnessSkillRow[];
  commands: HarnessCommandRow[];
  mcp: HarnessMcpRow[];
  memories: HarnessTextRow[];
  instructions: HarnessTextRow[];
  settings: HarnessSettingsRow | null;
  plugins: SkillPluginExtra[];
  warnings: string[];
}

export interface HarnessInstallRequest {
  previewId: string;
  selected: string[];
  replace: boolean;
  trustLocal: boolean;
  trustPluginCode: boolean;
  projectPath?: string;
}

export type HarnessItemStatus = "installed" | "replaced" | "skipped" | "stored";

export interface HarnessInstallResult {
  skills: Array<{ name: string; status: HarnessItemStatus }>;
  commands: Array<{ name: string; status: HarnessItemStatus }>;
  mcp: Array<{ name: string; status: HarnessItemStatus }>;
  memories: Array<{ title: string; status: HarnessItemStatus }>;
  instructions: Array<{ title: string; status: HarnessItemStatus }>;
  settings: { status: HarnessItemStatus } | null;
  plugins: SkillPluginInstallResult[];
}

/** Payload for skills:add; the skill fans out to every active target. */
export interface SkillWrite {
  name: string;
  description: string;
  body: string;
}

/**
 * A CLI skill or custom command for the composer `/` palette (#606).
 * Insert-only: the runner expands `/name args` into SKILL.md / command body.
 */
export interface CliSlashCommand {
  name: string;
  hint: string;
  kind: "insert";
}

export interface AppStatus {
  computer?: RemoteComputerDescriptor;
  serverActivity?: { active: number };
  /** Aggregated cost of all runs that finished today (local time). */
  spendTodayUsd: number;
  memory: {
    running: boolean;
    adopted: boolean;
    port: number | null;
    /** Live counts from the server; null when it is not running. */
    entries: number | null;
    vectors: number | null;
    /** Last janitor step failure, or null when clean/unknown. */
    lastError: string | null;
    /** Repo roots sharing a folder name, each with its own memory scope (#179). */
    collisions?: { root: string; key: string }[];
  };
  /** Which build is running: a stale packaged bundle looks like a broken app. */
  build: {
    version: string;
    /** Short commit the bundle was packaged from; null in a dev tree. */
    sha: string | null;
    time: string | null;
    /** Update channel stamped at package time; null in a dev tree. */
    channel: "prod" | "nightly" | null;
    platform?: string;
    runtimeKind?: "server" | "desktop";
    releaseTag?: string;
    buildSha?: string;
  };
}

/** Result of an auto-update check (app.checkUpdate). */
export interface UpdateStatus {
  /**
   * disabled: build carries no channel/tag stamp (dev tree, local bundle).
   * none: already on the channel's latest release.
   * available: newer release exists and has not been installed — it never is
   *   without a user click, and on linux / no matching asset / a failed
   *   install it never is at all; `url` links the release page.
   * staged: new tree downloaded and verified. macOS has already swapped it
   *   in; win32 extracted it beside the live folder and Restart runs a
   *   helper after quit. Either way, restart to run it.
   */
  state: "disabled" | "none" | "available" | "staged" | "error";
  channel: "prod" | "nightly" | null;
  /** Tag of the newer release, when one exists. */
  tag: string | null;
  /** Release page URL for manual installs. */
  url: string | null;
  error: string | null;
  /**
   * Raw markdown body of the offered release (from the same GitHub API
   * response the update check already fetched), for the sidebar's "what's
   * new" popover. summarizeReleaseNotes (src/releaseNotes.ts) turns this
   * into display bullets. Null when there is no newer release, or GitHub
   * sent no body.
   */
  notesBody: string | null;
  /** Publish time (ISO 8601) of the offered release, for a relative-age label. */
  publishedAt: string | null;
}

/** Evidence a memory entry is pinned to (#395). */
export type MemoryCitation =
  | { kind: "file"; path: string; line?: number; endLine?: number; excerpt?: string }
  | { kind: "thread"; id: string }
  | { kind: "commit"; sha: string };

/** Hottest file inside a wiki module (issue #268). */
export interface ProjectCodeMapHotFile {
  path: string;
  symbols: string[];
  rank: number;
}

/** One top-level (or packages/*) module in the regenerated repo wiki. */
export interface ProjectCodeMapModule {
  name: string;
  fileCount: number;
  symbolCount: number;
  hot: ProjectCodeMapHotFile[];
}

/**
 * Regenerated per-project code wiki (issue #268). Describes the repo, not
 * agent learnings. Built from the shared code index + manifests.
 */
export interface ProjectCodeMap {
  projectId: string;
  updatedAt: number;
  fileCount: number;
  symbolCount: number;
  headSha: string;
  defaultBranch: string;
  modules: ProjectCodeMapModule[];
  dependencies: string[];
}

/** A shared-memory entry as surfaced to the UI (excerpt form unless fetched). */
export interface MemoryEntryInfo {
  id: string;
  type: "knowledge" | "task" | "convention" | "run" | "strategy";
  title: string;
  /** Excerpt in list/search results; full body from memory.get. */
  body: string;
  project: string | null;
  importance: number;
  createdAt: string;
  updatedAt: string;
  /** file:line / thread / commit evidence. Empty when the writer cited none. */
  citations?: MemoryCitation[];
  /** Writer provenance (mcp/rest/app). Shown on expand when present. */
  source?: string | null;
  /** Agent that wrote the entry ("claude", "codex"…), when recorded. */
  agent?: string | null;
}

export type MemoryReviewResolution = "update" | "invalidate" | "noop";

/** One open review_queue pair (near-dup or contradiction). */
export interface MemoryReviewItem {
  id: number;
  kind: string;
  detail: string | null;
  createdAt: string;
  a: { id: string; title: string };
  b: { id: string; title: string };
}

/** Last-7-day auto-resolution counts from review_queue rows with `auto:` details. */
export interface MemoryAutoResolved {
  last7Days: number;
  invalidated: number;
  kept: number;
  byRule: Record<string, number>;
}

/** Read-only consolidation report from GET /api/maintenance. */
export interface MemoryMaintenanceReport {
  queue: {
    open: number;
    oldestAgeDays: number;
    items: MemoryReviewItem[];
  };
  autoResolved: MemoryAutoResolved;
  nearDupes: unknown[];
  agingRuns: unknown[];
  fatConventions: unknown[];
  trust: { agents: unknown[]; suspect: unknown[] };
}

export type SimulatorHardwareButton =
  | "home"
  | "lock"
  | "volumeUp"
  | "volumeDown"
  | "action"
  | "shake";

export type SimulatorKey =
  | "enter"
  | "escape"
  | "backspace"
  | "tab"
  | "space"
  | "delete"
  | "arrowUp"
  | "arrowDown"
  | "arrowLeft"
  | "arrowRight"
  | "home"
  | "end"
  | "pageUp"
  | "pageDown";

export type SimulatorInput =
  | {
      kind: "touch";
      phase: "down" | "move" | "up";
      pointerId: number;
      x: number;
      y: number;
    }
  | { kind: "text"; text: string }
  | { kind: "key"; key: SimulatorKey; phase: "down" | "up" }
  | { kind: "button"; button: SimulatorHardwareButton };

export interface SimulatorStreamInfo {
  url: string;
  token: string;
  generation: number;
  protocolVersion: 1;
  maxMessageBytes: 4194304;
}

export interface SimulatorHelperCapabilities {
  stream: boolean;
  touch: boolean;
  keyboard: boolean;
  hardwareButtons: boolean;
  accessibility: boolean;
}

export interface SimulatorCapabilitySnapshot {
  platform: string;
  supported: boolean;
  developerDir: string;
  xcode: { version: string; build: string };
  licenseAccepted: boolean;
  runtimes: Array<{
    identifier: string;
    name: string;
    devices: Array<{ udid: string; name: string; state: string }>;
  }>;
  capabilities: {
    deviceLifecycle: boolean;
    screenshot: boolean;
    recording: boolean;
  } & SimulatorHelperCapabilities;
}

export interface SimulatorDeviceInfo {
  udid: string;
  name: string;
  state: string;
  runtimeIdentifier: string;
  runtimeName: string;
}

export interface SimulatorStatus {
  attached: boolean;
  state: "active" | "releasing" | null;
  isOwner: boolean;
  generation: number | null;
  deviceUdid: string | null;
  bootedBySolenta: boolean | null;
  stream: "connected" | "disconnected";
  input: "connected" | "disconnected";
  accessibility: "connected" | "disconnected";
}

export interface SimulatorLeaseSnapshot {
  generation: number;
  deviceUdid: string;
  bootedBySolenta: boolean;
}

export interface SimulatorAccessibilityNode {
  role: string | null;
  label: string | null;
  identifier: string | null;
  value: string | null;
  enabled: boolean;
  selected: boolean;
  frame: { x: number; y: number; width: number; height: number };
  children: SimulatorAccessibilityNode[];
}

export interface SimulatorRecordingStart {
  recordingId: string;
  startedAt: number;
}

/**
 * Desktop-only speech lifecycle (#845). Returned by speech.status() and
 * pushed on "speech:changed".
 *
 * NeMo realtime frames are incremental suffixes
 * (`conversation.item.input_audio_transcription.delta`). Composer
 * concatenates `delta` onto the provisional range and replaces the whole
 * range only when `transcript` arrives.
 */
export type SpeechState =
  | "missing"
  | "downloading"
  | "ready"
  | "recording"
  | "stopping"
  | "error";

export type SpeechProvider = "local" | "openai" | "elevenlabs";

export interface SpeechSettings {
  provider: SpeechProvider;
  /** Local model and locale; missing values preserve legacy English dictation. */
  localModel?: string;
  language?: string;
  /** Write-only; null clears it. */
  openaiApiKey?: string | null;
  elevenlabsApiKey?: string | null;
  hasOpenaiKey?: boolean;
  hasElevenlabsKey?: boolean;
}

export interface SpeechStatus {
  state: SpeechState;
  runtimeReady: boolean;
  modelReady: boolean;
  /** Authoritative selected local download, including its exact size. */
  model?: { id: string; label: string; bytes: number };
  language?: string;
  /** External paths remain private to the main process. */
  modelLocation?: { source: "internal" | "external"; filename?: string; verifying?: boolean };
  /** Blocks local capture/download; cloud remains independently available. */
  localError?: string;
  download?: { bytesReceived: number; bytesTotal: number };
  /** Incremental suffix. Concatenate; do not replace the provisional range. */
  delta?: string;
  /** Completed transcript. Replaces the whole provisional range. */
  transcript?: string;
  /** One user-facing error string. */
  error?: string;
  /** With a transcript: cloud failed and the local model was used (#1725). */
  note?: string;
  sessionId?: string;
}

/**
 * Options for `threads.fork` beyond the source threadId.
 *
 * Ordinary Fork / hand-off pass provider/model only. `worktree: true` is
 * the #550 chip path (silent no-op when the project cannot host one).
 * `isolate: true` is Best of N (#1223): required worktree + recorded start
 * snapshot, fail-closed. Snapshot fields reuse a SHA already captured for
 * the race so every candidate starts at the same committed revision.
 */
export type ThreadForkOpts = {
  provider?: string;
  /**
   * Message-level fork (#158): copy the transcript up to and including this
   * message. Claude resumes a forked CLI session cut there; other providers
   * get a fresh session seeded from the copied prefix.
   */
  messageId?: string;
  model?: string | null;
  worktree?: boolean;
  isolate?: boolean;
  leadSnapshotSha?: string | null;
  leadSnapshotBranch?: string | null;
  leadSnapshotDirty?: boolean;
  /** Start the fork out of plan mode ("Implement in a new thread", #1501). */
  leavePlan?: boolean;
  /**
   * Explicit title (issue #1781's Duplicate uses "<title> (copy)"); absent
   * gets the ordinary "Fork: <source title>" naming.
   */
  title?: string;
  /**
   * Fork from one of the source's turn checkpoints (#252): the new worktree
   * starts at that commit (recorded as leadSnapshotSha) and the transcript is
   * cut at the turn that made it. Rejects a sha that is not the source's.
   */
  checkpointSha?: string;
};

/**
 * Renderer-facing API. Invoke method names are locked to
 * `src/shared/ipcChannels.ts` (IPC_CHANNEL_LOCK); keep JSDoc here.
 */
export interface CoderApi {
  app: {
    status(): Promise<AppStatus>;
    claimStarPrompt(): Promise<boolean>;
    /** Check the release channel. Read-only: never installs anything. */
    checkUpdate(): Promise<UpdateStatus>;
    /** User-initiated install: download, verify the digest, stage the swap. */
    downloadUpdate(): Promise<UpdateStatus>;
    /** Relaunch into a staged update. */
    applyUpdate(): Promise<void>;
    /**
     * `/feedback` (issue #681): POST the text to the Solenta endpoint. Sent
     * from the main process so the renderer never makes a cross-origin call.
     * `threadId` only decides where the confirmation event message lands.
     * Rejects with a user-facing sentence when the endpoint refuses.
     */
    feedback(input: { text: string; threadId?: string }): Promise<void>;
    /** File names the diagnostics zip will hold (#1723). Desktop only. */
    diagnosticsPreview(): Promise<string[]>;
    /**
     * Save dialog, then write the redacted diagnostics zip (#1723). Resolves
     * the written path, or null when the dialog was cancelled. Desktop only.
     */
    exportDiagnostics(): Promise<string | null>;
    /**
     * Open another computer's Solenta Web in an isolated desktop window:
     * over SSH, or directly at `url` with a device token (#1824).
     */
    openRemoteConnection(input: {
      cloud?: CloudRouteRef;
      computerId?: string;
      /** Unbound older hosts only. Never bypasses a saved identity mismatch. */
      allowLegacy?: boolean;
      host: string;
      /**
       * Solenta Web address (https://, or http:// on a private network or
       * tailnet), or the pairing link from Add device, which carries the
       * token. Set it and `host` is ignored.
       */
      url?: string;
      label?: string;
      remotePort?: number;
      /** Blank reads userData/web-token on the host over SSH, then the saved token. */
      token: string;
      /** Save the verified token encrypted with the OS keychain (default true). */
      remember?: boolean;
    }): Promise<RemoteConnectionResult>;
    /** Delete the saved web token for host:port. */
    forgetRemoteConnection(input: { host: string; remotePort?: number; url?: string }): Promise<void>;
    /**
     * Install or update this build's Linux tarball in ~/solenta on an SSH
     * host, checked against the release's sha256. Linux x86_64 only.
     */
    installRemoteSolenta(input: { host: string; remotePort?: number; computerId?: string }): Promise<RemoteInstallResult>;
    manageRemoteServer(input: RemoteServerAction): Promise<RemoteServerStatus>;
    /**
     * Show these saved Connections' projects and threads in this window
     * (#1819). Replaces the previous set; resolves each host's state. Desktop only.
     */
    /**
     * Linked computers (#1832): other Solentas this one's agents can fork
     * workers onto (thread_fork host), on the desktop app or a headless
     * server. link takes the device link from "Let other devices in" on that
     * computer (Full access). Tokens are never returned.
     */
    listPeers(): Promise<PeerLink[]>;
    linkPeer(input: { link: string; label?: string; token?: string; allowLegacy?: boolean }): Promise<PeerLink[]>;
    unlinkPeer(input: { key: string }): Promise<PeerLink[]>;
    setSidebarHosts(
      hosts: Array<{ host: string; remotePort: number; url?: string; label?: string; computerId?: string; allowLegacy?: boolean; cloud?: CloudRouteRef }>,
    ): Promise<SidebarHostStatus[]>;
    /** Answer an "ssh:prompt" push; null cancels. Desktop only (#1818). */
    answerSshPrompt(input: { id: string; answer: string | null }): Promise<void>;
    cloudStatus(): Promise<CloudStatus>;
    cloudLogin(): Promise<CloudAccountStatus>;
    /** Sign out here; linked hosts and their running work remain. */
    cloudLogout(): Promise<{ revocationPending: boolean }>;
    cloudComputers(): Promise<CloudComputer[]>;
    cloudLink(): Promise<CloudHostStatus>;
    cloudUnlink(input: { computerId: string }): Promise<CloudUnlinkResult>;
    cloudConnect(input: { computerId: string; label?: string; scopes?: WebDeviceScope[] }): Promise<RemoteConnectionResult>;
  };
  /**
   * Proxied to the local shared-memory server by the main process (the
   * renderer never sees the bearer token). Every method rejects with
   * "Memory server is not running." when it is unavailable.
   */
  memory: {
    search(input: {
      query: string;
      project?: string;
      type?: MemoryEntryInfo["type"];
    }): Promise<MemoryEntryInfo[]>;
    recent(input?: {
      limit?: number;
      offset?: number;
      project?: string;
      type?: MemoryEntryInfo["type"];
    }): Promise<MemoryEntryInfo[]>;
    get(input: { id: string }): Promise<MemoryEntryInfo>;
    store(input: {
      type: MemoryEntryInfo["type"];
      title: string;
      body: string;
      project?: string;
      citations?: MemoryCitation[];
    }): Promise<{ id: string }>;
    /**
     * Corrects an entry by superseding it: the old row is retained and marked,
     * a new row carries the corrected content. Returns the successor id.
     */
    update(input: { id: string; title: string; body: string }): Promise<{ id: string }>;
    /** Permanently removes an entry and its dependents (vectors, mentions, queue rows). */
    remove(input: { id: string }): Promise<void>;
    /** Open review queue, near-dupes, aging runs, trust. */
    maintenance(input?: {
      project?: string;
      summary?: boolean;
    }): Promise<MemoryMaintenanceReport>;
    /** Adjudicate one review_queue row. */
    resolve(input: {
      id: number;
      resolution: MemoryReviewResolution;
    }): Promise<{ ok: boolean; id: number; resolution: string }>;
    /** Rename one repo root's memory scope, moving its rows (#179). */
    renameScope(input: {
      root: string;
      key: string;
    }): Promise<{ root: string; key: string; moved: number }>;
  };
  settings: {
    get(): Promise<AppSettings>;
    set(patch: Partial<AppSettings>): Promise<AppSettings>;
    /**
     * POST a synthetic "done" payload to the saved webhook URL and report
     * what came back (issue #167). Ignores mute, snooze and the per-event
     * toggles. Never rejects — a bad URL is an `ok: false` result.
     */
    testWebhook(): Promise<WebhookTestResult>;
    /** Chat channel connection state (issue #1718). */
    channelStatus(): Promise<ChannelStatus>;
    /** Check the saved token(s) and start listening; rejects on a bad token. */
    connectChannel(input: { channel: ChannelKind }): Promise<ChannelStatus>;
    disconnectChannel(input: { channel: ChannelKind }): Promise<ChannelStatus>;
  };
  /**
   * Stay-awake state (issue #364). The mode itself lives in settings
   * (settings.set patches `stayAwake`); this reports the derived runtime
   * state — whether the power blocker is actually held right now. On the
   * web bridge (no power APIs) blocking/onBattery are always false.
   */
  stayAwake: {
    status(): Promise<StayAwakeStatus>;
  };
  /**
   * Dedicated MCP CRUD. Results are public redacted definitions only —
   * never token, header values, or env values. settings.get/set still
   * accept the stored slice so the legacy Skills tab form keeps working.
   */
  mcp: {
    list(): Promise<McpServerDefinition[]>;
    save(input: McpServerSaveInput): Promise<McpServerDefinition>;
    remove(input: { name: string }): Promise<void>;
    setEnabled(input: {
      name: string;
      enabled: boolean;
    }): Promise<McpServerDefinition>;
    catalog(): Promise<McpCatalogEntry[]>;
    /** Xcode MCP doctor card (#488); null off macOS or with no Apple project. */
    xcodeStatus(input: { projectPath: string }): Promise<XcodeMcpStatus | null>;
    /** Add the recommended Xcode server; rejects if one is already paired. */
    pairXcode(input: { projectPath: string }): Promise<McpServerDefinition>;
    pickImport(): Promise<McpImportPreview | null>;
    previewImport(input: McpPreviewImportInput): Promise<McpImportPreview>;
    installImport(input: McpInstallRequest): Promise<McpInstallResult>;
    /** Only the owning desktop transport may approve/dismiss proposals. */
    resolveProposal(input: McpProposalResolution): Promise<McpProposal>;
    discardImport(input: { previewId: string }): Promise<void>;
    /**
     * MCP OAuth sign-in for a remote server (#1720): opens the browser and
     * resolves when it redirects back. Desktop only.
     */
    oauthConnect(input: { name: string }): Promise<McpServerDefinition>;
    /** Stop a sign-in that is waiting on the browser. */
    oauthCancel(input: { name: string }): Promise<{ cancelled: boolean }>;
    /** Forget the stored sign-in tokens. */
    oauthDisconnect(input: { name: string }): Promise<McpServerDefinition>;
    /** Connect to the server and list its tools (10 s limit). */
    listTools(input: { name: string }): Promise<{ tools: McpToolInfo[] }>;
    /** Set one tool's allow / ask / deny; null goes back to the default. */
    setToolRule(input: {
      name: string;
      tool: string;
      action: McpToolAction | null;
    }): Promise<McpServerDefinition>;
  };
  /**
   * External MCP pairing (#157). Mint a scoped, expiring token so Claude
   * Desktop (or another MCP client) can launch and track Solenta tasks
   * against the loopback orchestrator. The raw token is returned only from
   * `create`. Approve/reject gate runs that pairing launched with
   * requireApproval (the default).
   */
  pairing: {
    list(): Promise<PairingList>;
    create(input: PairingCreateInput): Promise<PairingCreated>;
    revoke(input: { id: string }): Promise<PairingInfo>;
    approve(input: { threadId: string }): Promise<unknown>;
    reject(input: { threadId: string }): Promise<ThreadInfo>;
    /** Opt-in Tailscale Funnel for /mcp (#1541). Desktop only. */
    setPublic(input: { on: boolean }): Promise<PairingList>;
    listConsents(): Promise<OauthConsentInfo[]>;
    approveConsent(input: OauthConsentApproveInput): Promise<{ pairing: PairingInfo; redirect: string }>;
    denyConsent(input: { id: string }): Promise<{ redirect: string }>;
  };
  /**
   * Solenta Web (#1512 I2): the in-app server switch, per-device tokens and
   * the optional Tailscale Serve helper. Server switches and reusable direct
   * tokens are desktop-only. Full web owners may enroll or revoke sessions.
   * Revocation and session expiry close live sockets at once.
   */
  web: {
    /** Full-access owner operations; also available to a headless host's web UI. */
    enrollmentStatus(): Promise<WebEnrollmentStatus>;
    createEnrollment(input: { name: string; scopes?: WebDeviceScope[] }): Promise<WebEnrollmentCreated>;
    status(): Promise<WebAccessStatus>;
    setEnabled(input: { enabled: boolean; lan?: boolean }): Promise<WebAccessStatus>;
    /** Omitted scopes mean read only. */
    addDevice(input: { name: string; scopes?: WebDeviceScope[] }): Promise<WebDeviceCreated>;
    revokeDevice(input: { id: string }): Promise<WebDeviceInfo>;
    setTailscale(input: { on: boolean }): Promise<WebTailscaleStatus>;
  };
  /**
   * Agent skills on disk (SKILL.md files). A skill is installed once and
   * mirrored into every active provider skills dir; list merges those into
   * one row per skill (plus read-only rows from <project>/.claude/skills).
   * add/remove/sync only ever touch the user dirs, never the project.
   */
  skills: {
    list(input?: { projectPath?: string }): Promise<SkillInfo[]>;
    add(input: SkillWrite): Promise<{ name: string; installedIn: SkillTarget[] }>;
    /** Removes the skill from every writable target it is installed in. */
    remove(input: { name: string }): Promise<void>;
    /** Copies every skill into the targets it is missing from. */
    sync(): Promise<{ copied: number; skills: string[] }>;
    /** CLI `/` extras: invocable skills and custom commands (#606). */
    commands(input?: { projectPath?: string; provider?: string }): Promise<CliSlashCommand[]>;
    /** Main-owned curated catalog; `installed` requires a matching marker. */
    catalog(): Promise<SkillCatalogEntry[]>;
    /** Native Markdown/ZIP picker. Cancel returns null; no renderer path. */
    pickImport(): Promise<SkillImportPreview | null>;
    previewImport(input: SkillPreviewImportInput): Promise<SkillImportPreview>;
    installImport(input: SkillInstallRequest): Promise<SkillInstallResult>;
    discardImport(input: { previewId: string }): Promise<void>;
  };
  /**
   * One-way import from a Claude / Cursor / Codex home. Preview never
   * executes imported files. Re-run skips items Solenta already has.
   * Does not import CLI sessions (#433).
   */
  harness: {
    detectSources(): Promise<HarnessSourceInfo[]>;
    previewImport(input: {
      source: HarnessSourceId;
      projectPath?: string;
    }): Promise<HarnessImportPreview>;
    installImport(input: HarnessInstallRequest): Promise<HarnessInstallResult>;
    discardImport(input: { previewId: string }): Promise<void>;
  };
  providers: {
    /** A thread on a sidebar computer routes discovery to that backend. Omitted = this computer. */
    list(input?: { threadId?: string }): Promise<ProviderInfo[]>;
    /**
     * List models through the installed Claude CLI, or the provider's API
     * with its saved key and base URL. Never sends a generation prompt.
     */
    fetchModels(input: { provider: string }): Promise<FetchedModel[]>;
    /**
     * Probe Ollama and LM Studio (#1717). Never throws for a server that is
     * not running; it comes back `running: false`. URLs override the
     * default loopback hosts (a LAN Ollama).
     */
    detectLocal(input?: { ollamaUrl?: string | null; lmstudioUrl?: string | null }): Promise<LocalModelServer[]>;
  };
  /**
   * Forge CLI probe (issue #608). Cached until `{ rescan: true }` or a
   * mid-session auth failure (the gh stderr regex) invalidates it.
   */
  sourceControl: {
    discover(input?: { rescan?: boolean }): Promise<SourceControlDiscovery>;
  };
  workflows: {
    list(): Promise<WorkflowTemplateInfo[]>;
    /** Saves a template; omit id to create. Saving a builtin creates a copy. */
    save(template: Omit<WorkflowTemplateInfo, "id" | "builtin"> & { id?: string }): Promise<WorkflowTemplateInfo>;
    /** Removes a non-builtin template. */
    remove(input: { id: string }): Promise<void>;
    /**
     * Writes a saved template into the thread's checkout as WORKFLOW.md
     * (#164). An existing file is left alone (written:false) unless overwrite.
     */
    exportToRepo(input: { id: string; threadId: string; overwrite?: boolean }): Promise<{ written: boolean; path: string }>;
  };
  automations: {
    list(): Promise<AutomationInfo[]>;
    add(input: AutomationWrite): Promise<AutomationInfo>;
    update(input: Partial<AutomationWrite> & { id: string }): Promise<AutomationInfo>;
    remove(input: { id: string }): Promise<void>;
    /** Fire one immediately and recompute nextRunAt. hash is approve-and-run. */
    runNow(input: { id: string; hash?: string }): Promise<AutomationInfo>;
    /**
     * Persist automationsTrust for a project's solenta.json (#1590).
     * Rejects an unknown project, a stale hash, or a project with no
     * automations section.
     */
    trustFile(input: { projectId: string; hash: string }): Promise<void>;
    /**
     * Retained run threads for one automation, newest first (issue #938).
     * Does not start a run. Unknown id rejects.
     */
    listRuns(input: { id: string }): Promise<AutomationRunsResult>;
  };
  projects: {
    list(): Promise<ProjectInfo[]>;
    /** Validates the path is a git repo; rejects otherwise. Optional remotes skip the local checkout. */
    add(path: string, opts?: AddProjectOptions): Promise<ProjectInfo>;
    /**
     * First-run discovery (#1501): repos the user worked in recently with a
     * provider CLI, grouped by git remote, newest first. Read-only scan of
     * the CLIs' session stores; already-added projects are left out.
     */
    discoverRecent(): Promise<RecentRepoGroup[]>;
    /**
     * Every folder a provider CLI ran in that is not a project yet, newest
     * first, at most ~200 (#1858). Worktrees map to their main checkout.
     */
    discoverHistory(): Promise<HistoryProject[]>;
    /** Create a new folder + git repo at parentDir/name, then add it as a project. */
    create(input: CreateProjectInput): Promise<ProjectInfo>;
    /**
     * `git clone` an https:// or ssh URL into parentDir/name, then add it
     * (#1506). Rejects an existing non-empty target, other URL schemes, and
     * on cancel ("Clone cancelled"); a failed clone leaves nothing behind.
     */
    clone(input: CloneProjectInput): Promise<ProjectInfo>;
    /** Stop the clone tagged `cloneId`. Unknown ids are a no-op. */
    cancelClone(input: { cloneId: string; onHost?: string }): Promise<void>;
    /**
     * The built-in Scratch workspace ("start without a project", #1411):
     * created on first call under Solenta's data dir, no git. Idempotent.
     */
    ensureScratch(): Promise<ProjectInfo>;
    /** Patch name and/or SSH remote fields of an existing project. */
    update(input: ProjectUpdateInput): Promise<ProjectInfo>;
    /**
     * Native file picker constrained to the project checkout. Resolves
     * `{ iconPath, iconUrl }` or null on cancel. Does not save — pass
     * iconPath to update() on submit. Rejects a file outside the project.
     */
    pickIcon(input: { projectId: string }): Promise<{
      iconPath: string;
      iconUrl: string | null;
    } | null>;
    /**
     * Preview a resolved icon without saving. `iconPath: null` is
     * Automatic (ignore a stored override). Omit iconPath to use the
     * stored override or auto-detect.
     */
    resolveIcon(input: {
      projectId: string;
      iconPath?: string | null;
    }): Promise<{ iconUrl: string | null }>;
    /** Opens a native folder picker; resolves null if the user cancels. */
    addViaDialog(): Promise<ProjectInfo | null>;
    /**
     * Native directory picker without the add: resolves the chosen absolute
     * path, or null on cancel. Rejects where no native dialog exists (web).
     */
    pickDirectory(): Promise<string | null>;
    /**
     * Remove the project ENTRY and delete its threads' conversation history
     * ("Remove project"). The repository on disk is never touched.
     * Rejects while any of its threads has an active run, or still has a
     * worktree (merge or delete those in the Git tab first) — the same
     * guards as threads.delete, because this is that action fanned out.
     * The renderer confirms destructively BEFORE calling (thread count,
     * path, "permanently clears conversation history"); this call does not
     * prompt.
     */
    remove(input: { projectId: string }): Promise<void>;
    /** Regenerated repo wiki for the Memory-tab map (issue #268). */
    codeMap(input: { projectId: string }): Promise<ProjectCodeMap>;
    /** Six-axis lint of AGENTS.md / CLAUDE.md vs shared memory (#412). */
    lintAgentConfig(input: { projectId: string }): Promise<AgentConfigDoctorReport>;
    /** Preview generated agent-instruction files (does not write). */
    previewAgentConfig(input: {
      projectId: string;
      targets?: string[];
    }): Promise<AgentConfigPreview>;
    /** Write the previewed files into the project checkout. */
    writeAgentConfig(input: {
      projectId: string;
      targets?: string[];
    }): Promise<AgentConfigWriteResult>;
    /** Instruction-file Fusion plan: conflicts, picks and per-file diffs (#1856). */
    fusionPlan(input: FusionInput): Promise<FusionPlan>;
    /** Write the fusion block into the ticked files only. */
    fusionSync(input: FusionInput & { paths: string[] }): Promise<FusionSyncResult>;
    /**
     * #438: open a PR (from a new worktree thread) that moves the stored
     * setup command and quick actions into solenta.json.
     */
    moveConfigToRepo(input: {
      projectId: string;
    }): Promise<{ threadId: string; prUrl: string; prNumber: number }>;
  };
  /**
   * Retired (#568). list() is always []; add/update throw;
   * remove is a no-op. Kept so an older renderer does not crash on boot.
   */
  spaces: {
    list(): Promise<SpaceInfo[]>;
    add(input: { name: string }): Promise<SpaceInfo>;
    update(input: { id: string; name: string }): Promise<SpaceInfo>;
    remove(input: { id: string }): Promise<void>;
  };
  threads: {
    list(): Promise<ThreadInfo[]>;
    /**
     * Per-thread summaries for the Agents tab team view: handoffFrom,
     * orchWorker, projectId, plus the first line of the last assistant
     * message. Cheap: no git or provider calls. Crew roles use orchWorker;
     * handoffFrom alone is an ordinary fork.
     */
    summaries(input?: ThreadSummariesInput): Promise<ThreadSummaryInfo[]>;
    /**
     * Shared crew task list for the selected thread (issue #277). Read-only
     * from the renderer — agents claim and complete via MCP. Tasks belong
     * to the crew root (orchestrator at the top of the handoffFrom chain);
     * any thread in that crew resolves to the same list.
     */
    crewTasks(input: { threadId: string }): Promise<{
      rootThreadId: string;
      tasks: CrewTaskView[];
    }>;
    /**
     * Lead Integration view (#954 / #982): destinations, per-worker rows,
     * receipts. Includes archived workers that still belong to this lead.
     * Do not overload summaries.
     */
    crewIntegration(input: { threadId: string }): Promise<CrewIntegration>;
    /**
     * Full-content search: matches thread titles, notes, AND message text
     * (case-insensitive substring), newest activity first, max 50. Includes
     * archived threads; the renderer styles them as usual. threadIds limits
     * the scan to those ids before the cap.
     */
    search(input: ThreadSearchInput): Promise<ThreadSearchResult>;
    /**
     * Message-level search for the command palette (#1761): user +
     * assistant text only (tool/event skipped), words ANDed,
     * case-insensitive. Up to 30 hits newest first, max 3 per thread.
     * Same shard/worker scan as search() so a 190MB+ store never blocks
     * the main process. Queries under 3 chars match nothing.
     */
    searchMessages(
      input: ThreadSearchMessagesInput,
    ): Promise<ThreadSearchMessagesResult>;
    /**
     * Create a thread. With `worktree: true` the thread immediately gets its
     * own git worktree + `coder/<slug>-<id>` branch (local projects only);
     * creation fails atomically when the worktree cannot be created.
     *
     * With `orchestrate: true` the thread is an ORCHESTRATOR: its first
     * prompt is forked to a worker thread which holds the worktree and does
     * the work. Wins over `worktree` — an orchestrator never holds one
     * itself — and rejects on remote projects. Also fails atomically.
     */
    create(input: {
      projectId: string;
      title: string;
      worktree?: boolean;
      orchestrate?: boolean;
      /** Turn Teach mode on at create (issue #373). */
      teach?: boolean;
      /**
       * Ask mode (issue #392): read-only Q&A, no worktree. Wins over
       * `worktree` and `orchestrate`.
       */
      ask?: boolean;
      /** Planboard issue this thread was started from (issue #420). */
      issueNumber?: number | null;
      /**
       * Optional merge/PR base (#187). Omitted/empty = repo default.
       * Honoured by setupWorktree, mergeWorktree (no intoPath), and createPr.
       */
      baseBranch?: string | null;
      /**
       * Multi-repo task (#263): join this thread's task group (starting one
       * if it has none). Rejected for the Scratch workspace.
       */
      taskGroupFrom?: string;
    }): Promise<ThreadInfo>;
    /**
     * List CLI sessions on disk (#433 Codex, #972 Grok, #970 Claude,
     * #975 Cursor, #976 OpenCode, #1002 Kimi, #1003 Muse).
     * The scan stays on the main process; the renderer cannot supply a home.
     * `provider: "grok"` walks GROK_HOME/sessions. `provider: "claude"`
     * walks CLAUDE_CONFIG_DIR/projects. `provider: "cursor"` walks
     * CURSOR_HOME/projects. `provider: "opencode"` reads
     * OPENCODE_HOME/opencode.db, falling back to the pre-1.14 JSON tree
     * when the db is missing or has no session table.
     * `provider: "kimi"` walks KIMI_CODE_HOME/sessions.
     * `provider: "muse"` walks XDG_DATA_HOME/muse/sessions.
     * Omitted/codex walks CODEX_HOME/sessions.
     */
    listCliSessions(input?: {
      provider?: "codex" | "grok" | "claude" | "cursor" | "opencode" | "kimi" | "muse";
    }): Promise<CliSessionCandidate[]>;
    /**
     * Create a Solenta thread from one listed CLI session.
     * Transcript comes from that sessionId only. Re-import returns the
     * existing thread and appends turns added on disk since last import
     * (dedup sync). Renderer-supplied home paths are ignored.
     */
    importCliSession(input: {
      sessionId: string;
      projectId: string;
      provider?: "codex" | "grok" | "claude" | "cursor" | "opencode" | "kimi" | "muse";
    }): Promise<ThreadInfo>;
    /**
     * `opts` (#1786) pages the transcript: by default (opts omitted) this
     * returns only the newest page, with hasOlderMessages/totalMessageCount
     * set; pass `{ limit: Infinity }` for the whole history (export, etc.),
     * or `{ before: messageId }` to anchor the page just before a message
     * (used by reload-after-reconnect, never by the "load older" control —
     * that is threads.getOlderMessages).
     */
    get(id: string, opts?: { limit?: number; before?: string }): Promise<ThreadDetail>;
    /**
     * Same payload as get, but never stamps lastVisitedAt (issue #393).
     * Used to load a sibling run for the divergence compare so opening
     * the picker does not mark that thread read.
     */
    peek(id: string, opts?: { limit?: number; before?: string }): Promise<ThreadDetail>;
    /**
     * Previous page of messages (#1786), for ThreadView's "load older"
     * control: the page ending just before `before` (a loaded message id),
     * newest-first within the page. Default limit matches threads.get.
     */
    getOlderMessages(input: {
      threadId: string;
      before: string;
      limit?: number;
    }): Promise<{
      messages: ChatMessage[];
      hasOlderMessages: boolean;
      totalMessageCount: number;
    }>;
    /**
     * Sticky permission mode for future turns of this thread. Rejects when
     * the provider cannot honour the mode, rather than storing a setting
     * that would never reach the CLI (issue #177). With `autoApprove`
     * (#1721) the toggles are stored alongside the mode they snap to; null
     * clears them. Without it, any mode but plan clears them.
     */
    setPermissionMode(input: {
      threadId: string;
      mode: PermissionMode;
      autoApprove?: AutoApprove | null;
    }): Promise<ThreadInfo>;
    /**
     * Apply a saved AgentProfile (#262): provider, model, effort, permission
     * mode (snapped to what the provider honours) and `agentProfileId`.
     * Rejects "Unknown agent profile" before touching the thread. The manual
     * setProvider / setReasoningEffort / setPermissionMode clear the id.
     */
    applyAgentProfile(input: { threadId: string; profileId: string }): Promise<ThreadInfo>;
    /**
     * Answer the pending permission prompt (ThreadDetail.pendingPermission).
     * For claude this is the live control_request. For Codex it is an
     * app-server JSON-RPC ServerRequest (issue #1171); `updatedCommand` is
     * ignored. For other providers in plan mode it is the persisted
     * pendingPlan card (issue #707). Rejects when nothing is pending; the
     * updated detail arrives via thread:updated.
     */
    /**
     * Approval inbox (#291): every pending prompt across all non-archived
     * threads, oldest run first. A worker scope (#1931) reads only that
     * child's requests and routes to its computer. Answer via respondPermission.
     */
    pendingApprovals(input?: { threadId: string; onHost?: string }): Promise<PendingApprovalInfo[]>;
    respondPermission(input: {
      threadId: string;
      /** Explicit computer for a worker approval shown on its parent's thread. */
      onHost?: string;
      requestId: string;
      decision: PermissionDecision;
      /**
       * For question prompts (pendingPermission.questions): the chosen answer
       * per question text; sent to the agent as updatedInput.answers.
       * File references are path lines inside these strings, not a separate
       * attachments field (issue #1219).
       */
      answers?: Record<string, string>;
      /**
       * Edited shell command (#509). Approving runs this instead of the
       * original; the inbox (#291) uses the same field. Ignored when the
       * pending tool has no command field.
       */
      updatedCommand?: string;
      /**
       * allowAlways on a command (#479): the session-rule glob the user
       * confirmed, e.g. `npm test:*`; "*" allows the whole tool. Absent:
       * the prefix of the command that runs. Ignored by Codex.
       */
      alwaysRule?: string;
      inputValues?: InputValues;
      /**
       * "Keep planning" notes (#1501). Deny on a plan prompt only: a live
       * CLI gets them in the rejection; a persisted plan card sends them
       * as the next planning turn.
       */
      feedback?: string;
      /**
       * Composer redirect (#1762): sending a normal message while a plain
       * permission card is open. Deny on a plain tool card only — Claude
       * reads this as the tool-denial reason and keeps going in the same
       * turn; providers whose deny can't carry text queue it as the next
       * prompt instead.
       */
      redirect?: string;
      /** Attachments that rode along with `redirect`. */
      attachments?: AttachmentInfo[];
    }): Promise<void>;
    /**
     * ⌘K "Restart agent session" (#1762): kill this thread's warm/idle
     * provider process so the next turn spawns fresh and reloads newly
     * installed skills, plugins and MCP servers. The thread's sessionId is
     * untouched — the conversation resumes, it does not start over. Rejects
     * while a run is active. The updated detail (with the confirmation
     * event message) arrives via thread:updated.
     */
    restartAgentSession(input: { threadId: string }): Promise<void>;
    /** New provider conversation in this thread; retains transcript, worktree and historical spend. */
    freshAgentContext(input: { threadId: string }): Promise<void>;
    /**
     * "Save plan to file" (#1501): write plan markdown to
     * docs/plans/<date>-<slug>.md in the thread's checkout. Never
     * overwrites. Resolves the repo-relative path written.
     */
    savePlan(input: { threadId: string; plan: string }): Promise<{ path: string }>;
    /**
     * Drop the persisted question card (ThreadInfo.pendingQuestion) without
     * answering it — the Dismiss button (issue #647). ANSWERING does not come
     * through here: it is an ordinary runs.start / threads.setQueued, which
     * clear the card themselves. No-op when nothing is pending.
     */
    clearQuestion(input: { threadId: string }): Promise<void>;
    /**
     * Answer the secret card (ThreadInfo.pendingSecret), or dismiss it with
     * value null (issue #1531). The value is set in the env of the thread's
     * next runs only; it never reaches the store, transcript or agent text.
     */
    answerSecret(input: {
      threadId: string;
      requestId: string;
      value: string | null;
    }): Promise<void>;
    /** Archive or unarchive; archived threads are hidden by default but fully intact. */
    setArchived(input: { threadId: string; archived: boolean }): Promise<ThreadInfo>;
    /**
     * Set or clear the settle override. Rejects override "settled" while a
     * run is active: settling live work would hide it (anything
     * the resolution refuses to classify as settled is refused as a settle
     * target). An explicit "settled" also clears a live snooze so the row
     * leaves the snoozed shelf immediately. Does not bump updatedAt:
     * settling is bookkeeping, and bumping would push the thread to the top
     * of a list it is leaving.
     */
    setSettled(input: {
      threadId: string;
      override: "settled" | "active" | null;
    }): Promise<ThreadInfo>;
    /**
     * Pin or unpin. Pinning clears a "settled" override (mutual exclusion,
     * see pinnedAt doc); settling clears the pin. Never bumps updatedAt.
     */
    setPinned(input: { threadId: string; pinned: boolean }): Promise<ThreadInfo>;
    /**
     * Persist a manual drag/keyboard reorder position within the pinned or
     * active section (#1769), or clear it with null. The caller computes the
     * new key (src/threadOrder.ts); this is a plain field write, same as
     * setPinned. Never bumps updatedAt.
     */
    setSortKey(input: {
      threadId: string;
      sortKey: number | null;
    }): Promise<ThreadInfo>;
    /**
     * Persist or clear the type-ahead queue (issue #137). prompt === null
     * clears; a non-null prompt APPENDS to any existing queue so two mid-run
     * sends cannot race-replace each other across the async hop — unless
     * `replace` is true, which overwrites the whole blob (editing the queued
     * message in place, issue #364). `items` is the per-thought list (#809);
     * `prompt` is always the joined drain text. Never bumps updatedAt:
     * queueing is not activity, same rule as setPinned.
     */
    setQueued(input: {
      threadId: string;
      prompt: string | null;
      attachments?: AttachmentInfo[];
      replace?: boolean;
      /** Source of truth for per-thought edit/remove/reorder (#809). */
      items?: string[];
      /** With replace: each item's files, aligned with items (#1512). */
      itemAttachments?: AttachmentInfo[][];
    }): Promise<ThreadInfo>;
    /**
     * Snooze until an epoch ms, or clear with null. Rejects a non-null
     * `until` that is not strictly in the future, naming the value. Stamps
     * snoozedAt = now alongside. Never bumps updatedAt; never touches the
     * agent or the run lifecycle.
     */
    setSnoozed(input: { threadId: string; until: number | null }): Promise<ThreadInfo>;
    /**
     * Replace a thread's user-defined tags (issue #789). Tags are trimmed,
     * lowercased, deduped, capped (see services.setTags). Never bumps
     * updatedAt; categorization is bookkeeping.
     */
    setTags(input: { threadId: string; tags: string[] }): Promise<ThreadInfo>;
    /**
     * Recategorize a thread onto another project (issue #737). Rejects an
     * unknown thread or project, a worktree-backed thread (the checkout
     * stays put), a crew worker (leadSnapshotSha is exclusive to the
     * source repo), and an active run. Same-project is a no-op. Never
     * bumps updatedAt. A permitted move drops sessionId (and sets
     * replayContext so the next turn digests the retained tail) plus
     * git/GitHub bindings that would still name the source repo.
     */
    setThreadProject(input: {
      threadId: string;
      projectId: string;
    }): Promise<ThreadInfo>;
    /** Mute/unmute desktop notifications for one thread. Never bumps updatedAt. */
    setMuted(input: { threadId: string; muted: boolean }): Promise<ThreadInfo>;
    /**
     * Eject or reclaim a thread's provider session (issue #554). Eject
     * keeps sessionId but Solenta will not resume it, copies the raw-CLI
     * resume command, and runs it in $TERMINAL when that env is set.
     * A running Solenta child is stopped so the writer is released (#960).
     * Reclaim re-reads the known provider session for that sessionId
     * (Codex rollout, Claude projects jsonl, Grok chat_history, Cursor
     * agent-transcripts jsonl, OpenCode opencode.db / JSON fallback,
     * Kimi wire.jsonl, Muse session.jsonl) and appends turns that
     * happened outside Solenta (same absorbTurns role+text occurrence
     * matching as #433). The flag write itself never
     * bumps updatedAt; appended turns do.
     */
    setEjected(input: { threadId: string; ejected: boolean }): Promise<ThreadInfo>;
    /**
     * Teleport (#1702): move an idle worktree thread (branch, uncommitted
     * diff, transcript, queued prompts; Claude also its session) to a
     * saved remote host. `stop` ends a running turn first (#1817).
     * Desktop only. The thread stays here, locked, until teleportBack.
     */
    teleport(input: { threadId: string; stop?: boolean } & TeleportTarget): Promise<ThreadInfo>;
    /** Bring a teleported thread home and archive the remote copy. */
    teleportBack(input: { threadId: string }): Promise<ThreadInfo>;
    /**
     * Host side of Teleport, called by the other Solenta over this host's
     * web API, never by the renderer. The payload is opaque here
     * (electron/teleport.js owns its shape).
     */
    teleportIn(payload: TeleportPayload): Promise<{ threadId: string; title: string }>;
    teleportOut(input: { threadId: string }): Promise<TeleportPayload>;
    /**
     * Crew relay (#1821), called by the lead's computer over this host's web
     * API, never by the renderer: setCrewRelay marks a worker it forked here,
     * crewReply answers a `crew:call` push for that worker's task and peer tools.
     */
    setCrewRelay(input: { threadId: string; leadId: string; leadTitle?: string | null }): Promise<{ ok: true }>;
    crewReply(input: { callId: string; result?: unknown; error?: string }): Promise<{ ok: boolean }>;
    /**
     * Per-thread inbound policy for messages from other threads (issue #551).
     * accept / queue-only / refuse. Never bumps updatedAt.
     */
    setCrossThreadInbound(input: {
      threadId: string;
      policy: CrossThreadInbound;
    }): Promise<ThreadInfo>;
    /**
     * Turn the agent's browser access on or off for this thread (#1797).
     * Default true. Off makes the preview MCP tool refuse every action for
     * this thread; the Browser pane itself still works for the user.
     */
    setBrowserAccess(input: {
      threadId: string;
      browserAccess: boolean;
    }): Promise<ThreadInfo>;
    /**
     * Per-thread quota-wait auto-resume override (#462). true/false pins
     * the thread; null inherits the global settings.quotaWaitAutoResume.
     * Turning it off while parked cancels the wake timer but leaves the
     * card parked so Resume now still works.
     */
    setQuotaWaitAutoResume(input: {
      threadId: string;
      enabled: boolean | null;
    }): Promise<ThreadInfo>;
    /**
     * Turn PR watch-and-wake on or off for a thread (#1493 D). Either way
     * the wake count resets, so turning it back on re-arms a paused watch.
     */
    setPrWatch(input: { threadId: string; enabled: boolean }): Promise<ThreadInfo>;
    /**
     * Link a pull request to this thread (#1527), including PRs in
     * another repo. First link (or `primary: true`) becomes `prNumber`.
     * Never bumps updatedAt.
     */
    linkPullRequest(input: {
      threadId: string;
      number: number;
      repo?: string;
      url?: string;
      primary?: boolean;
    }): Promise<ThreadInfo>;
    /**
     * Set or clear the per-thread scratch pad. Trims, caps at
     * THREAD_NOTES_MAX, empty string clears. Never bumps updatedAt.
     */
    setNotes(input: { threadId: string; notes: string }): Promise<ThreadInfo>;
    /**
     * Replace the per-thread transcript bookmark list (issue #1217).
     * Deduped by messageId, capped, excerpts/labels truncated. Never
     * bumps updatedAt. Does not copy message bodies.
     */
    setMessagePins(input: {
      threadId: string;
      pins: ThreadMessagePin[];
    }): Promise<ThreadInfo>;
    /**
     * Change the recorded merge/PR base after create (#187). Empty/null
     * clears to the repo default. Must be a local branch. Refused after
     * the first pull request. Never bumps updatedAt.
     */
    setBaseBranch(input: {
      threadId: string;
      baseBranch?: string | null;
    }): Promise<ThreadInfo>;
    /**
     * Draft workspace choice: arm (`worktree: true`) or drop the lazy
     * worktree before the first send. Refused once the thread has a
     * worktree or a user message, and when arming on a project that can't
     * host one. Never bumps updatedAt.
     */
    setPendingWorktree(input: {
      threadId: string;
      worktree: boolean;
      /** Start from origin's copy of the base (fetched at creation). */
      fromOrigin?: boolean;
    }): Promise<ThreadInfo>;
    /**
     * Retarget an idle orchestration worker onto the lead's current
     * committed HEAD. Updates `leadSnapshotSha` only — never `baseBranch`.
     */
    refreshWorkerSnapshot(input: { threadId: string }): Promise<ThreadInfo>;
    /**
     * Record the one-tap felt estimate for a finished thread (issue #401).
     * savedMs is a non-negative duration (clamped to FELT_ESTIMATE_MAX_MS);
     * null records a decline so the card never asks again. Never bumps
     * updatedAt.
     */
    setFeltEstimate(input: {
      threadId: string;
      savedMs: number | null;
    }): Promise<ThreadInfo>;
    /**
     * Set or clear (null) the thread's hard budget cap (#286). Raising it is
     * how the user answers a budget stop. Never bumps updatedAt.
     */
    setBudget(input: {
      threadId: string;
      budget: ThreadBudget | null;
    }): Promise<ThreadInfo>;
    /**
     * Turn spec mode on (issue #269): the thread starts at the requirements
     * stage and the runner tells the agent to write the artifact and stop.
     * Idempotent — calling it on a spec thread returns it unchanged.
     */
    startSpec(input: { threadId: string }): Promise<ThreadInfo>;
    /**
     * Turn spec mode off (issue #500): drops thread.spec. Idempotent —
     * a non-spec thread is returned unchanged. Does not start a run and
     * does not delete artifacts on disk.
     */
    stopSpec(input: { threadId: string }): Promise<ThreadInfo>;
    /**
     * Answer the stage gate. "approve" advances to the next stage
     * (requirements → design → tasks → build); "revise" keeps the stage and
     * passes `feedback` back to the agent. Either way a run starts with the
     * stage's prompt. Rejects a thread that is not awaiting approval.
     */
    reviewSpec(input: {
      threadId: string;
      decision: "approve" | "revise";
      feedback?: string;
    }): Promise<ThreadInfo>;
    /**
     * Read one artifact off disk. `text` is null when the agent has not
     * written the file yet; `path` is absolute and always returned.
     */
    specArtifact(input: {
      threadId: string;
      stage: SpecArtifact;
    }): Promise<{ path: string; text: string | null }>;
    /**
     * Parse tasks.md, load it into the crew-task list, and fork one worker
     * per current-wave task (issue #537). Available at the build stage.
     * An empty wave is not an error — `reason` explains why nothing forked.
     */
    dispatchSpec(input: { threadId: string }): Promise<{
      thread: ThreadInfo;
      dispatched: Array<{ threadId: string; taskId: string; title: string }>;
      reason?: string;
    }>;
    /**
     * Start a converge run on the spec thread: compare the repo to the
     * approved artifacts and append missing checkboxes to tasks.md.
     */
    convergeSpec(input: { threadId: string }): Promise<ThreadInfo>;
    /**
     * Turn Teach mode on (issue #373): the runner prefixes every provider
     * turn with the hints-not-solutions persona and caps permission mode
     * to the current autonomy rung. Idempotent. Never bumps updatedAt.
     */
    startTeach(input: { threadId: string }): Promise<ThreadInfo>;
    /**
     * Turn Teach mode off. Leaves permission mode where it is. Idempotent.
     * Never bumps updatedAt.
     */
    stopTeach(input: { threadId: string }): Promise<ThreadInfo>;
    /**
     * Set the thread goal (issue #1531); null or blank clears it. A new
     * objective starts active. Never bumps updatedAt.
     */
    setGoal(input: { threadId: string; goal: string | null }): Promise<ThreadInfo>;
    /**
     * Ask the agent to review the human's TODO(human) fills. Starts a run
     * with the review prompt. Rejects a thread that is not in teach mode.
     */
    requestTeachReview(input: { threadId: string }): Promise<ThreadInfo>;
    /**
     * Turn Ask mode on (issue #392): read-only Q&A from the index and
     * memory. Drops a pending worktree. Idempotent. Never bumps updatedAt.
     */
    startAsk(input: { threadId: string }): Promise<ThreadInfo>;
    /**
     * Turn Ask mode off. With `worktree: true` (Start work) the thread
     * becomes a regular isolated thread when the project can host one.
     * Idempotent. Never bumps updatedAt.
     */
    stopAsk(input: { threadId: string; worktree?: boolean }): Promise<ThreadInfo>;
    /**
     * Side question (issue #471): cheap read-only answer on a card, not a
     * new thread and not the live turn. Does not pause, steer, or queue
     * behind the current run. Never bumps updatedAt.
     */
    btw(input: { threadId: string; question: string }): Promise<ThreadInfo>;
    /** Drop a side-question card (cancels it if still running). */
    dismissBtw(input: { threadId: string; id: string }): Promise<ThreadInfo>;
    /**
     * Queue the side question as a follow-up (#468) and drop the card.
     * Uses threads.setQueued, so an existing queue is appended to.
     */
    promoteBtw(input: { threadId: string; id: string }): Promise<ThreadInfo>;
    /**
     * Rename a thread. Trims, truncates to THREAD_TITLE_MAX, rejects an
     * empty title. Never bumps updatedAt.
     */
    rename(input: { threadId: string; title: string }): Promise<ThreadInfo>;
    /**
     * Regenerate one or more thread titles from each thread's first user
     * message plus a digest of its latest messages (issue #1774), so a
     * thread that drifted gets retitled for what it is about now. Always
     * an explicit user action (menu item, bulk action): unlike the
     * automatic one-shot title, it overwrites any existing title,
     * including one the user set by hand. Runs at most 2 threads
     * concurrently; trashed threads are skipped. One thread's failure
     * leaves its old title and does not stop the others.
     */
    regenerateTitle(input: {
      threadIds: string[];
    }): Promise<RegenerateTitleResult[]>;
    /**
     * Fork / hand off a thread: creates a NEW thread in the same project,
     * copying provider/model/permissionMode unless overridden (a provider
     * override is the hand-off case). The new thread starts with sessionId
     * null and handoffFrom = the source id; the runner injects the one-time
     * context prefix on its first turn (see handoffFrom). Title defaults to
     * "Fork: <source title>" truncated like createThread titles. Rejects an
     * unknown source thread, and an override provider/model invalid by the
     * same rules as setProvider. The SOURCE thread is never modified.
     *
     * `worktree: true` (#550 chips) marks pendingWorktree when the project
     * can host one. `isolate: true` (#1223 Best of N) requires a worktree
     * and records a start snapshot; it fails closed instead of sharing the
     * checkout. Ordinary Fork / hand-off omit both.
     */
    fork(input: { threadId: string } & ThreadForkOpts): Promise<ThreadInfo>;
    /**
     * Resolve a suggested-work chip (issue #550): flip its status to
     * "started" / "filed" / "dismissed" and stamp startedThreadId /
     * issueNumber. Rejects an unknown thread or suggestion id, and a
     * status of "open" (chips never reopen). Returns the updated thread.
     */
    resolveSuggestion(input: {
      threadId: string;
      suggestionId: string;
      status: Exclude<WorkSuggestionStatus, "open">;
      startedThreadId?: string;
      issueNumber?: number;
    }): Promise<ThreadInfo>;
    /**
     * Edit-and-resubmit (issue #254): rewind the thread to just before one of
     * its own past USER messages so an edited version can be re-sent from
     * there — a cheaper course correction than checkpoint archaeology.
     *
     * Rewind only truncates; it starts nothing. The renderer follows with the
     * usual `runs.start({ prompt })`, which appends the edited text as a new
     * user message (rewind must NOT append it, or it lands twice). A rejected
     * start must `rewind({ threadId, undo: true })` so the dropped tail is
     * not left committed without a run (#1202).
     *
     * What it does:
     *  - drops `messageId` and every message after it from the transcript,
     *    plus work-log items belonging to the dropped runs;
     *  - clears `sessionId` and sets `replayContext` (see that field): CLI
     *    sessions cannot be rewound, so the next turn is a fresh session
     *    seeded with a digest of the retained tail;
     *  - with `restoreFiles`, hard-resets the WORKTREE to the checkpoint of
     *    the last RETAINED turn (turn N = the Nth user message that survives),
     *    via the same guarded path as `git.restoreCheckpoint` but with
     *    conversation rewind skipped (this method already truncated).
     *
     * Usage history (`usageByThread`, spend) is NEVER rewritten: that money
     * was really spent.
     *
     * Rejects while a run is active, on an unknown thread, on a messageId
     * that is not a role "user" message of this thread, and on an empty
     * prompt. Missing worktree / missing checkpoint is NOT an error: the
     * transcript still rewinds and `restoredSha` comes back null.
     */
    rewind(input: {
      threadId: string;
      messageId?: string;
      prompt?: string;
      restoreFiles?: boolean;
      /** Roll back a rewind whose following start was rejected (#1202). */
      undo?: boolean;
    }): Promise<RewindResult>;
    /**
     * Sets the thread's provider and/or model. A provider change on a
     * session-bearing thread is allowed and clears sessionId (CLI sessions
     * are not portable; the next send starts fresh); it is rejected only
     * while a run is active. (Round 34 replaced the old hard lock.)
     * Model validation: the provider's models list is a picker snapshot, not
     * an allowlist. Any non-empty string of at most 100 characters is accepted
     * and passed to the CLI as-is (Custom... in the picker). A bad id fails
     * at the CLI. Model alone may still be changed between turns for
     * providers whose sessions tolerate it. Codex pins the model on the
     * session: a model-only change drops sessionId so the next send is a
     * fresh exec (resume would keep Sol after picking Astra).
     */
    setProvider(input: { threadId: string; provider?: string; model?: string | null }): Promise<ThreadInfo>;
    /**
     * Sets reasoning effort for the thread. Rejects when the provider does not
     * support the level, rather than silently accepting a setting that would
     * never reach the CLI.
     */
    setReasoningEffort(input: {
      threadId: string;
      effort: ReasoningEffort | null;
    }): Promise<ThreadInfo>;
    /**
     * Enables or disables Codex live web search for the thread. Rejects
     * `webSearch: true` when the provider does not advertise supportsSearch,
     * rather than storing a flag that would never reach the CLI.
     */
    setWebSearch(input: {
      threadId: string;
      webSearch: boolean;
    }): Promise<ThreadInfo>;
    /**
     * Fast / priority tier toggle (#1529). Rejects `fast: true` when no
     * model of the thread's provider has a fast tier.
     */
    setFast(input: { threadId: string; fast: boolean }): Promise<ThreadInfo>;
    setUltracode(input: { threadId: string; ultracode: boolean }): Promise<ThreadInfo>;
    /**
     * Plan-mode model + effort (#1716). Plan-mode turns run on it; leaving
     * plan mode resumes the same session on `model`. null clears both.
     * Rejects providers without `supportsPlanModel`.
     */
    setPlanModel(input: {
      threadId: string;
      model: string | null;
      effort?: ReasoningEffort | null;
    }): Promise<ThreadInfo>;
    /**
     * Pending first-turn route (#246); null = manual. Rejects once the
     * thread has a session. threads.setProvider clears it.
     */
    setRoute(input: {
      threadId: string;
      route: ModelRoute | null;
    }): Promise<ThreadInfo>;
    /**
     * Runs the thread as a CLI custom agent (#172); null for the CLI
     * default. Rejects when the provider does not advertise supportsAgents.
     */
    setAgent(input: { threadId: string; agent: string | null }): Promise<ThreadInfo>;
    /**
     * Custom agents the provider CLI would find for this project
     * (.claude/agents, .opencode/agent, user dirs). Empty for other CLIs.
     */
    listAgents(input: {
      provider: string;
      projectPath?: string | null;
    }): Promise<CliAgentInfo[]>;
    /**
     * Sets the thread's verification command (issue #296). A non-empty
     * command arms the gate: from the next turn on, a run that would land
     * "done" instead runs this command and only goes green when it exits 0.
     * Empty / null disarms it. Trimmed, capped at 500 chars.
     */
    setVerifyCommand(input: {
      threadId: string;
      command: string | null;
    }): Promise<ThreadInfo>;
    /**
     * Runs the thread's verification command now and stores the result as
     * the thread's latest evidence. Rejects when no command is set or a run
     * is active. Manual counterpart to the automatic gate.
     */
    runVerify(input: { threadId: string }): Promise<VerifyResult>;
    /**
     * Save the thread as one redacted, self-contained HTML bug report
     * (#394). Resolves the written path, or null when the save dialog was
     * cancelled. Desktop only: web mode has no save dialog.
     */
    exportReport(input: { threadId: string }): Promise<string | null>;
    /**
     * Save the thread as a plain, redacted Markdown transcript (#1783):
     * title, project, provider/model, date, then each message as a
     * "## You" / "## Agent" section. Resolves the written path, or null
     * when the save dialog was cancelled. Desktop only: web mode has no
     * save dialog.
     */
    exportReportMarkdown(input: { threadId: string }): Promise<string | null>;
    /**
     * Run the project's setupCommand (`actionId: "setup"` or omitted) or a
     * named quick action (issue #153). Rejects when no command is set, the
     * action is unknown, a run is active, or another command is in flight.
     * Command failure is a result, not a throw. Logged as transcript events.
     * A solenta.json command rejects with REPO_CONFIG_UNTRUSTED until
     * `trustRepoConfig` carries the ProjectRepoConfig.hash the user approved
     * (#1506); that approval is stored on the project.
     * `command` instead runs a typed composer `!` line (#470) in the
     * thread's checkout: 60s cap, one transcript card that fills in live.
     */
    runCommand(input: {
      threadId: string;
      actionId?: string;
      trustRepoConfig?: string;
      command?: string;
    }): Promise<CommandRunResult>;
    /**
     * Move an eligible thread to Recently deleted for seven days (#940).
     * Keeps transcript, notes, and attachment/artifact references. Rejects
     * while a run is active, and rejects when the thread still has a
     * worktree (merge or delete the worktree in the Git tab first).
     */
    delete(input: { threadId: string }): Promise<void>;
    /**
     * Restore a Recently deleted thread to the same identity. Does not
     * start a run or drain queued work. Rejects when the parent project
     * is gone (never silently attaches to another project) or the window
     * has expired.
     */
    restore(input: { threadId: string }): Promise<ThreadInfo>;
    /**
     * Permanently delete a thread (live or trashed) with its messages and
     * work log. Same active-run / worktree guards as the old hard delete.
     */
    purge(input: { threadId: string }): Promise<void>;
    /** Unexpired Recently deleted threads, newest first, with expiry. */
    listTrashed(): Promise<TrashedThreadInfo[]>;
  };
  activity: {
    /** Cross-thread newest-first feed of created/started/done/failed. */
    list(): Promise<ActivityItem[]>;
  };
  governance: {
    /** Newest-first audit rows (#262). Default and max limit 50. */
    listAudit(input?: { threadId?: string; limit?: number }): Promise<GovernanceAuditEntry[]>;
    /** Walk the whole HMAC chain; the first bad link fails it. */
    verifyAudit(): Promise<GovernanceVerifyResult>;
  };
  hooks: {
    /** User + project lifecycle hooks with trust state and last runs (#1724). */
    list(input?: { projectId?: string | null }): Promise<UserHooksList>;
    /** Trust the project's .solenta/hooks.json at this exact hash. Desktop only. */
    approve(input: { projectId: string; hash: string }): Promise<{ hash: string }>;
    /** Run one hook with a sample payload. Desktop only. */
    test(input: { projectId?: string | null; id: string }): Promise<UserHookRunResult>;
  };
  usage: {
    /** Per-day usage ledger, by provider/model and by thread (90 days). */
    byDay(input?: UsageReportInput): Promise<UsageReport>;
    /**
     * Provider-reported account quotas (5-hour / weekly when the vendor
     * exposes them). Separate from byDay; never inferred from local spend.
     */
    providerLimits(): Promise<ProviderUsage[]>;
  };
  insights: {
    /**
     * Recurring failure modes across every thread, ranked most-severe first
     * (count, then recency). Grouped by NORMALIZED error signature, so the
     * same failure in six threads is one mode with six offenders. Computed
     * from the stored transcripts on each call; cheap enough that the view
     * just re-reads it.
     */
    failureModes(): Promise<FailureMode[]>;
  };
  fleet: {
    /**
     * Ground truth for the agent-fleet analytics view (issue #375): every
     * thread's cost / time / line durability plus every PR of every local
     * project, agent-authored or human. Walks git and gh, so it is slower
     * than the other read endpoints — the view loads it on demand and
     * caches. Never rejects: per-project failures come back in `notes`.
     */
    evidence(input?: { days?: number }): Promise<FleetEvidence>;
  };
  digest: {
    /**
     * Receipt for the unattended window (issue #323): every non-archived
     * thread whose last activity falls after `sinceMs`, with cost, change
     * stats and check evidence. `sinceMs` defaults to the last markSeen
     * (12 hours ago when the digest has never been read).
     */
    list(input?: { sinceMs?: number }): Promise<DigestResult>;
    /** Closes the window: the next digest starts at `atMs` (default now). */
    markSeen(input?: { atMs?: number }): Promise<{ seenAt: number }>;
  };
  runs: {
    /**
     * Sends one turn to the thread's provider session (resuming the stored
     * sessionId when present). Streams tool/text events via thread:updated.
     * If the thread title is still the default "New Thread", main renames it
     * from the first line of the prompt.
     *
     * A prompt whose first token is an orchestration command (`/handoff`,
     * `/advisor`, `/committee` — issue #338) never reaches a provider: main
     * forks a worker per command instead and this thread is woken by their
     * results. The renderer sends the text unchanged either way.
     */
    start(input: {
      threadId: string;
      prompt: string;
      attachments?: AttachmentInfo[];
      /**
       * Machine-delivered orchestration notice (#951 / #955). Retry of a
       * failed or undeliverable fromNotice turn must pass this so the run
       * does not reset the auto-turn cap or look like a new human prompt.
       */
      fromNotice?: boolean;
      /**
       * Skip folding a leftover queued follow-up into this prompt
       * (issue #1203). Retry turn must pass this so the failed prompt
       * is the only text sent; Send now of the leftover stays separate.
       */
      fromQueue?: boolean;
    }): Promise<{ runId: string }>;
    /**
     * Inject guidance into a live turn (issue #156). The provider must
     * advertise `supportsSteer` (Claude stream-json stdin). Appends a
     * user row on the current runId with `steer: true` — not a second
     * run, not a queued follow-up. Rejects when no live run, the
     * process is stopping, or the CLI cannot take stdin.
     */
    steer(input: {
      threadId: string;
      prompt: string;
      attachments?: AttachmentInfo[];
    }): Promise<{ runId: string }>;
    /**
     * "Send now" on a parked queue (#1501): start the next queued item as
     * its own turn; the rest drain after it, combined into one turn unless
     * combineQueuedFollowUps is off (#468).
     * Rejects while a run is active; a failed start puts the item back.
     */
    sendQueued(input: { threadId: string }): Promise<void>;
    /**
     * Starts an orchestrated multi-phase workflow run (the Build action)
     * from a template (default template when templateId omitted). Each phase
     * runs its agents as REAL one-shot calls on the phase's provider/model;
     * outputs chain phase to phase, every agent's full output is appended as
     * a role "tool" dossier message, and the last phase's output becomes the
     * assistant answer. Live state streams through ThreadDetail.workflow.
     * Rejects while any run is active, and at start when a phase's provider
     * binary is unavailable (naming it).
     */
    startWorkflow(input: { threadId: string; prompt: string; templateId?: string }): Promise<{ runId: string }>;
    /**
     * Re-spawn one failed workflow phase agent after the run has ended
     * (#825). Same slot / overlay; no persist/resume. Rejects while a run
     * is active or when the agent is not failed.
     */
    retryWorkflowAgent(input: { threadId: string; agentId: string }): Promise<{ runId: string }>;
    /**
     * #285: reads a finished thread's transcript and distills it into a
     * reusable workflow template draft. Nothing is saved — the caller shows
     * the draft for review and saves it through workflows.save.
     */
    distill(input: { threadId: string }): Promise<DistilledWorkflow>;
    /**
     * #247: distills a finished thread into a shared-memory entry draft.
     * Nothing is stored — the Memory tab opens it for review first.
     */
    distillMemory(input: { threadId: string }): Promise<DistilledMemory>;
    stop(input: { threadId: string }): Promise<void>;
    /**
     * "Stop all running threads" (⌘K palette action + sidebar control,
     * issue #1778): stops every thread with a live run in one round trip.
     * Equivalent to calling stop() on each of listActiveThreadIds(); an
     * orchestrator's crew is cascaded same as a single stop.
     */
    stopAll(): Promise<{ stopped: number }>;
    /**
     * Resume a parked quota-wait thread now (#462). Resends the last user
     * prompt without appending it again. Rejects if the thread is not
     * parked. Counts as the one-shot wake.
     */
    resumeQuotaWait(input: { threadId: string }): Promise<{ runId: string }>;
    /**
     * Deliver crew notices held since a restart (#1426) under the usual
     * budget and auto-turn gates. Clears ThreadInfo.heldNotices.
     */
    resumeCrew(input: { threadId: string }): Promise<void>;
  };
  git: {
    status(projectId: string): Promise<GitStatus>;
    /**
     * Local branch names for the base-branch picker (#187), repo default first.
     */
    listBranches(input: { projectId: string }): Promise<{
      defaultBranch: string;
      branches: string[];
    }>;
    // See PrInfo below for the shape createPr/prStatus return.
    /** Creates a git worktree + branch for the thread; later runs execute in it. */
    setupWorktree(input: { threadId: string }): Promise<ThreadInfo>;
    /** Changes in the thread's cwd (worktree if set, else project), by scope. */
    diff(input: { threadId: string } & DiffOptions): Promise<DiffResult>;
    /** Before/after bytes of one changed image, from the scope's exact refs (#1192). */
    imageDiff(input: { threadId: string } & ImageDiffInput): Promise<ImageDiffResult>;
    /**
     * Review itinerary extras (issue #421): author annotation file, code-index
     * symbols for the reuse scan, and hunk hashes already marked reviewed.
     */
    reviewContext(input: { threadId: string }): Promise<ReviewContext>;
    /** Persist hunk hashes the user marked reviewed on this thread. */
    setReviewAccepted(input: {
      threadId: string;
      hashes: string[];
    }): Promise<ThreadInfo>;
    /**
     * Commits changes in the thread's cwd. Omit `paths` to stage everything
     * (`git add -A`); pass a list to stage and commit only those files.
     * Rejects on an empty message, an empty `paths` list, or when there is
     * nothing to commit. `patches` (hunk-level staging, #191) commits only
     * the given subset of a file's `git diff HEAD` hunks; each path must
     * also be in `paths`.
     */
    commit(input: {
      threadId: string;
      message: string;
      paths?: string[];
      patches?: Array<{ path: string; patch: string }>;
    }): Promise<{ subject: string }>;
    /**
     * Discards one hunk: reverse-applies `patch` (file header + one hunk
     * from the diff) to the worktree. Other hunks in the file stay.
     */
    revertHunk(input: {
      threadId: string;
      path: string;
      patch: string;
    }): Promise<{ path: string }>;
    /**
     * Discards one file's changes: untracked files are deleted, staged-new
     * files are removed from index and disk, tracked files are restored from
     * HEAD. `path`/`status` come from the diff file list.
     */
    revertFile(input: {
      threadId: string;
      path: string;
      status: string;
    }): Promise<{ path: string }>;
    /**
     * Drafts a commit message for the thread's uncommitted changes with the
     * thread's provider CLI in print mode. Never commits. Rejects when there
     * are no changes or the provider CLI is unavailable.
     */
    suggestCommitMessage(input: { threadId: string }): Promise<{ message: string }>;
    /**
     * Drafts a PR title and body from the branch's commits, diffstat vs
     * base and the repo PR template, with the thread's provider in print
     * mode. The result has passed the outbound secret scan. Never opens a PR.
     */
    suggestPrText(input: { threadId: string }): Promise<{ title: string; body: string }>;
    /**
     * Squash-merges the thread's worktree branch into the recorded base
     * (`ThreadInfo.baseBranch`) or the repo default (`origin/HEAD` → `main`)
     * when unset. Commits any uncommitted worktree changes first, then
     * removes the worktree and branch. Rejects with a descriptive Error on
     * conflicts or a dirty project checkout; nothing is force-removed on
     * failure.
     * Pass `paths` to auto-commit only those files; leftover dirty files
     * refuse the merge so the worktree is not deleted with uncommitted work.
     */
    mergeWorktree(input: {
      threadId: string;
      /**
       * Explicit human sign-off for a CI/workflow diff (issue #510).
       * Absent/false: merge refuses when the change set touches a
       * pipeline file. Not a permission preset.
       */
      ciWorkflowApproved?: boolean;
      /** Stage only these paths for the session commit. Omitted = add -A. */
      paths?: string[];
    }): Promise<ThreadInfo>;
    /**
     * Squash a crew worker onto the lead's isolated worktree (#954 / #982).
     * Refuses without a lead worktree (never falls through to main).
     * Records a receipt before cleanup. Same source SHA is a no-op.
     * Does not land on the final target and does not close issues.
     */
    integrateWorker(input: {
      leadThreadId: string;
      workerThreadId: string;
      ciWorkflowApproved?: boolean;
    }): Promise<{
      noop: boolean;
      merged: boolean;
      receipt: CrewIntegrationReceipt;
    }>;
    /**
     * Unmerged files in the thread worktree plus capped conflict-marker
     * snippets (issue #163). The merge is already replayed there.
     */
    conflictContext(input: { threadId: string }): Promise<ConflictContext>;
    /**
     * Deletes the thread's worktree and branch WITHOUT merging. Rejects when
     * the worktree has uncommitted changes or unmerged commits unless force
     * is true; the rejection message lists what would be lost.
     */
    removeWorktree(input: { threadId: string; force?: boolean }): Promise<ThreadInfo>;
    /**
     * Pushes the thread's current branch (worktree branch if set, else the
     * project's checked-out branch) to origin with -u. Rejects with a clear
     * message when no remote is configured or the push fails.
     */
    push(input: { threadId: string }): Promise<{ remote: string; branch: string }>;
    /**
     * Pushes the thread's branch, then opens a GitHub PR against the
     * recorded base (`ThreadInfo.baseBranch`) or the repo default via the
     * gh CLI, and records prNumber/prUrl on the thread.
     *
     * Idempotent: when a PR already exists for the branch it is returned as-is
     * (created: false) rather than erroring. Rejects with a plain-language
     * message when gh is missing, gh is not authenticated, the remote is not
     * GitHub, or the branch has no commits to propose.
     */
    createPr(input: {
      threadId: string;
      title: string;
      body?: string;
      draft?: boolean;
      /**
       * Explicit override for the prDiffCapLines guard (issue #402): create
       * the PR even though the diff exceeds the configured size cap.
       */
      allowOversize?: boolean;
      /**
       * Caller-minted id that tags this call's "pr:progress" pushes
       * (issue #1803). Omit to skip the progress stream.
       */
      requestId?: string;
    }): Promise<PrInfo>;
    /**
     * Current PR for the thread's branch, or null when there is none. Reads
     * live state from gh so a PR merged or closed outside the app is reflected.
     * Rejects only on the same environment failures as createPr.
     */
    prStatus(input: { threadId: string }): Promise<PrInfo | null>;
    /**
     * CI checks for the thread's current PR via `gh pr checks`. Failures
     * stay in-band (`{ ok: false, reason }`) so the card can retry.
     */
    prChecks(input: { threadId: string }): Promise<PrChecksResult>;
    /**
     * Update the PR branch from its base (fetch + merge), push if HEAD
     * moved, then squash-merge via `gh pr merge --squash`. Conflicts
     * throw MERGE_CONFLICT: and leave the worktree conflicted. An empty
     * unique tree vs base tells the caller to close the PR.
     */
    prMerge(input: {
      threadId: string;
      /**
       * Explicit human sign-off for a CI/workflow diff (issue #510).
       * Absent/false: squash-merge refuses when the PR touches a
       * pipeline file. Automations and the merge queue must not pass this.
       */
      ciWorkflowApproved?: boolean;
      /** Default squash. */
      method?: MergeMethod;
      /** `gh pr merge --auto`: GitHub merges once required checks pass. */
      auto?: boolean;
    }): Promise<PrInfo>;
    /**
     * Merge methods the repo allows and the one to preselect, for a
     * thread's checkout or a project checkout (PR list view). Cached ~10
     * minutes per checkout. Never rejects.
     */
    mergeOptions(
      input: { threadId: string } | { projectPath: string },
    ): Promise<MergeOptionsResult>;
    /**
     * Open PRs for a project checkout via `gh pr list`. Never rejects for
     * missing gh / non-GitHub remotes / auth: those come back as
     * `{ ok: false, reason }`.
     */
    listPrs(projectPath: string, opts?: ListPrsOptions): Promise<ListPrsResult>;
    /**
     * Check out a GitHub PR into a new worktree thread, or return the
     * existing one when this project already has that PR bound. Never
     * rejects for missing gh / auth / non-GitHub remotes: those come back
     * as `{ ok: false, reason }`.
     */
    checkoutPr(input: {
      projectId: string;
      prNumber: number;
    }): Promise<CheckoutPrResult>;
    /**
     * Repo PULL_REQUEST_TEMPLATE files for the create-PR composer.
     * Local files only; never needs gh. Failures stay in-band.
     */
    prTemplate(input: { projectPath: string }): Promise<PrTemplateResult>;
    /**
     * Full PR (title, body, comments, draft) for the in-app workspace.
     * Failures stay in-band like listPrs.
     */
    prCompletions(input: { projectPath: string; repo?: string; kind: "@" | "#" | "!"; query: string; page?: number }): Promise<{ ok: true; items: Array<{ value: string; label: string }>; hasMore: boolean } | { ok: false; reason: string }>;
    prDetail(input: {
      projectPath: string;
      prNumber: number;
      repo?: string;
    }): Promise<PrDetailResult>;
    /**
     * Rewrite a PR title and/or body via `gh pr edit`. Failures in-band.
     */
    prEdit(input: {
      projectPath: string;
      prNumber: number;
      title?: string;
      body?: string;
    }): Promise<PrDetailResult>;
    /** Records a GitLab reviewer verdict after checking current host capability. */
    prRequestChanges(input: {
      projectPath: string;
      prNumber: number;
      repo?: string;
      viewerId: string;
    }): Promise<PrRequestChangesResult>;
    /** Post a comment on a PR. Failures stay in-band. */
    prComment(input: {
      projectPath: string;
      prNumber: number;
      body: string;
    }): Promise<PrCommentResult>;
    /**
     * Close a PR via `gh pr close`. Failures in-band.
     */
    prClose(input: {
      projectPath: string;
      prNumber: number;
    }): Promise<PrDetailResult>;
    /**
     * Mark a draft ready (`gh pr ready`) or convert back to draft (`--undo`).
     */
    prReady(input: {
      projectPath: string;
      prNumber: number;
      undo?: boolean;
    }): Promise<PrDetailResult>;
    /**
     * Squash-merge a listed PR by number (`gh pr merge --squash`). Unlike
     * prMerge this does not require a bound thread.
     */
    prMergeAt(input: {
      projectPath: string;
      prNumber: number;
      method?: MergeMethod;
      auto?: boolean;
    }): Promise<PrDetailResult>;
    /**
     * Update a PR's head branch from its base (`gh pr update-branch`), shown
     * when mergeStateStatus is BEHIND (issue #1795 feature 1).
     */
    prUpdateBranch(input: {
      projectPath: string;
      prNumber: number;
      repo?: string;
    }): Promise<PrDetailResult>;
    /**
     * Edit an issue comment or PR review comment in place (issue #1795
     * feature 2). `type` routes to `/issues/comments/{id}` (default) or
     * `/pulls/comments/{id}`.
     */
    prCommentEdit(input: {
      projectPath: string;
      prNumber: number;
      repo?: string;
      commentId: number;
      type?: "issue" | "review";
      body: string;
    }): Promise<PrDetailResult>;
    /**
     * Add or remove the viewer's reaction on a comment (issue #1795 feature
     * 3). `reactionId` (from a prior add in this session) skips the list
     * round-trip when removing; omit it to look the viewer's reaction up by
     * login instead.
     */
    prReaction(input: {
      projectPath: string;
      prNumber: number;
      repo?: string;
      commentId: number;
      content: string;
      remove?: boolean;
      reactionId?: number;
    }): Promise<PrReactionResult>;
    /**
     * PR file list + lazy/capped patch for the Code tab (#1527).
     * `commit` scopes to one SHA; `path` fetches that file only.
     */
    prDiff(input: {
      projectPath: string;
      prNumber: number;
      repo?: string;
      commit?: string;
      path?: string;
      full?: boolean;
    }): Promise<PrDiffResult>;
    prViewed(input: {
      projectPath: string;
      prNumber: number;
      repo?: string;
    }): Promise<PrViewedResult>;
    prMarkViewed(input: {
      projectPath: string;
      prNumber: number;
      repo?: string;
      path: string;
      headSha: string;
      blobSha?: string;
      viewed?: boolean;
    }): Promise<PrViewedResult>;
    prStack(input: {
      projectPath: string;
      prNumber: number;
      repo?: string;
    }): Promise<PrStackResult>;
    prRebaseStack(input: {
      projectPath: string;
      prNumber: number;
      repo?: string;
    }): Promise<PrStackResult>;
    prMergeStack(input: {
      projectPath: string;
      prNumber: number;
      repo?: string;
      method?: MergeMethod;
    }): Promise<PrStackResult | PrDetailResult>;
    /**
     * Revert a thread's MERGED PR (#1531): branch off the latest base in a
     * temp worktree, revert the merge commit, push, and `gh pr create`
     * `Revert "<title>"`. Nothing is left behind on failure. In-band.
     */
    prRevert(input: {
      threadId: string;
    }): Promise<{ ok: true; url: string; branch: string } | { ok: false; reason: string }>;
    /**
     * Checkpoints: after each successful turn that changed files, the runner
     * auto-commits in the thread's WORKTREE ("coder-checkpoint: turn N").
     * Never fires on the main repo, never when the worktree is clean.
     * listCheckpoints returns newest-first; empty for threads without a
     * worktree. restoreCheckpoint hard-resets the WORKTREE to the given sha
     * and truncates the transcript to that turn (issue #149): later messages
     * and their work-log items are dropped, sessionId is cleared, and
     * replayContext is set so the next turn starts a fresh CLI session seeded
     * with the surviving tail. Rejects while a run is active, when the
     * worktree is missing, or when the sha is not one of this thread's
     * checkpoints (never an arbitrary reset target). The renderer confirms
     * destructively BEFORE calling.
     */
    listCheckpoints(input: { threadId: string }): Promise<CheckpointInfo[]>;
    restoreCheckpoint(input: { threadId: string; sha: string }): Promise<void>;
    /**
     * Ahead/behind vs the thread root's upstream. Never rejects: not a repo
     * or no upstream returns `{ hasUpstream: false }`.
     */
    syncInfo(input: { threadId: string }): Promise<GitSyncInfo>;
    /** `git fetch` in the thread root. */
    fetch(input: { threadId: string }): Promise<void>;
    /**
     * Origin owner/repo + https web URL for the thread root. Never rejects:
     * `{ ok: false }` when there is no repo, no origin, or a remote project.
     */
    repoInfo(input: { threadId: string } | { projectId: string }): Promise<GitRepoInfo>;
    /**
     * `git pull --ff-only` in the thread root. Never rejects: dirty tree, no
     * upstream, diverged, and not-a-repo come back as `{ ok: false, reason }`.
     */
    pull(input: { threadId: string }): Promise<GitPullResult>;
    /**
     * Publish a checkout that has no origin (#456): create the repo on the
     * forge, add it as origin, push the current branch. The whole history
     * is secret-scanned first. Rejects with a readable message.
     */
    publish(
      input: GitPublishInput,
    ): Promise<{ forge: string; webUrl: string; branch: string }>;
    /**
     * Per-checkpoint-pair shortstat for a thread. Checkpoint N diffs against
     * N-1 (first checkpoint diffs against its parent). Empty when the thread
     * has no worktree or checkpoints. Never rejects.
     */
    runStats(input: { threadId: string }): Promise<RunStatInfo[]>;
    /**
     * Checkpoint-to-checkpoint patch for one turn (#148). Same pairing as
     * runStats: N vs N-1 (first vs its parent). `sha` must be one of this
     * thread's checkpoints. Never rejects: missing worktree / unknown sha /
     * git failure return an empty DiffResult. `from` (another of this
     * thread's checkpoints) replaces N-1 to compare any two (#252).
     */
    turnDiff(input: {
      threadId: string;
      sha: string;
      from?: string;
    }): Promise<DiffResult>;
    /**
     * Predicted merge conflicts between the project's active worktree threads
     * (#249), computed with `git merge-tree` before anyone merges. Read-only
     * and never rejects: a project without a repo returns no pairs.
     */
    conflictForecast(input: {
      projectId: string;
    }): Promise<ConflictForecast>;
    /**
     * Worktree GC scan (#316): every reclaimable worktree with its size, plus
     * per-project disk usage. Read-only and never rejects — a directory git
     * cannot read comes back `blocked`, unless it is an orphan/transient
     * whose gitdir is gone (`corrupt`, #642).
     */
    gcScan(): Promise<GcScanResult>;
    /**
     * Batch cleanup: remove the given worktree directories in one shot (one
     * dialog, one confirm). Only ever removes directories a fresh scan still
     * reports as unblocked candidates; branches are never deleted.
     */
    gcClean(input: GcCleanInput): Promise<GcCleanResult>;
  };
  /**
   * Local merge-queue lanes (#346 / #1114 / #250). Claim a numbered
   * worktree, preview it onto the project checkout, restore, recycle a
   * wedged lane, heartbeat, or opt into Spotlight. Promote stays
   * `git.mergeWorktree` (human-only). These methods do not close issues.
   */
  mergeQueue: {
    claimLane(input: { threadId: string }): Promise<MergeLaneClaim>;
    listLanes(input: { projectId: string }): Promise<MergeLaneInfo[]>;
    previewLane(input: {
      projectId: string;
      lane: number;
    }): Promise<MergeLanePreview>;
    restorePreview(input: { projectId: string }): Promise<MergeLaneRestore>;
    recycleWedgedLanes(input: {
      projectId: string;
    }): Promise<MergeLaneRecycle[]>;
    heartbeatLane(input: {
      threadId: string;
      now?: number;
    }): Promise<MergeLaneBeat | null>;
    /** Per-repo Spotlight opt-in. false deletes the key. */
    setSpotlight(input: {
      projectId: string;
      enabled: boolean;
    }): Promise<MergeSpotlight>;
    /**
     * Hot-swap a claimed lane onto the project checkout. Composes
     * restorePreview + previewLane. Does not close issues.
     */
    spotlightLane(input: {
      projectId: string;
      lane: number;
    }): Promise<MergeLanePreview>;
  };
  issues: {
    /**
     * Fetch a GitHub (`gh issue view`) or Linear (GraphQL) issue for a
     * project checkout. Never rejects for missing gh / non-GitHub remotes /
     * auth / missing issue / missing Linear key: those come back as
     * `{ ok: false, reason }`.
     */
    fetch(input: { projectPath: string; ref: string }): Promise<FetchIssueResult>;
    /**
     * Issues for a project checkout via `gh issue list --state all`, for the
     * Planboard. Never rejects for missing gh / non-GitHub remotes / auth:
     * those come back as `{ ok: false, reason }`.
     */
    list(projectPath: string): Promise<ListIssuesResult>;
    /**
     * Swap an issue's plan:* label via `gh issue edit`, so starting work from
     * the Planboard moves the card. Never rejects: failures come back as
     * `{ ok: false, reason }`.
     */
    setPlanStatus(input: {
      projectPath: string;
      number: number;
      status: PlanStatus;
    }): Promise<SetPlanStatusResult>;
    /**
     * File an issue via `gh issue create` and label it plan:todo (issue
     * #550 "File on planboard" chip). The label ride-along is best-effort,
     * same degradation rules as setPlanStatus. Never rejects for missing
     * gh / non-GitHub remotes / auth: those come back as
     * `{ ok: false, reason }`.
     */
    create(input: {
      projectPath: string;
      title: string;
      body: string;
    }): Promise<CreateIssueResult>;
    /**
     * Open issues for the composer's @-mention menu: number + title only,
     * cached ~60s per project on the main process (#1805). REST GET
     * …/issues?state=open mixes PRs in; the main process drops them. Never
     * rejects: failures come back as `{ ok: false, reason }`.
     */
    listOpenForMention(projectPath: string): Promise<ListMentionIssuesResult>;
    /**
     * Recent discussions for the @-mention menu, when the repo has
     * Discussions enabled. Never rejects; an empty list (not an error)
     * covers both "disabled" and any fetch failure.
     */
    listDiscussionsForMention(
      projectPath: string,
    ): Promise<ListMentionDiscussionsResult>;
    /**
     * One issue's title/state/labels/body/last comments, for the @-mention
     * chip expansion (#1805). Never rejects: failures come back as
     * `{ ok: false, reason }`.
     */
    detailForMention(input: {
      projectPath: string;
      number: number;
    }): Promise<IssueDetailForMentionResult>;
    /** Same shape as detailForMention, for a discussion chip. */
    discussionDetailForMention(input: {
      projectPath: string;
      number: number;
    }): Promise<DiscussionDetailForMentionResult>;
  };
  files: {
    /**
     * Repo-relative paths for the composer's @-mention popup and the file
     * palette: tracked plus untracked (gitignored excluded), plus directory
     * prefixes (trailing slash), substring-filtered. Default cap 20 (mentions);
     * pass `limit` for the palette. Uses the thread's worktree when bound,
     * else the project checkout.
     */
    list(input: {
      threadId: string;
      query?: string;
      /** Cap (default 20, max 80). Palette file search asks for more. */
      limit?: number;
    }): Promise<{
      files: string[];
      /** The repo exceeded the 20,000-path index cap; some files are unlisted. */
      truncated?: true;
    }>;
    /**
     * Fixed-string content search (`git grep`) in the thread worktree or
     * project checkout. Empty query → no hits. Unknown thread rejects.
     */
    search(input: {
      threadId: string;
      query: string;
    }): Promise<{
      hits: Array<{ path: string; line: number; text: string }>;
    }>;
    /**
     * One image a tool produced. Desktop replies with a solenta-media:// URL
     * (no base64 on the main thread); web replies with a data URL. null when
     * the file is gone or the name is not an image.
     */
    image(input: { name: string }): Promise<{ dataUrl: string | null }>;
    /**
     * Resolve transcript path tokens against the thread worktree (or the
     * project checkout when no worktree is bound). Missing files, URLs, and
     * paths outside the workspace come back as `abs: null`.
     */
    resolve(input: {
      threadId: string;
      paths: string[];
    }): Promise<{ resolved: Array<{ path: string; abs: string | null }> }>;
    /**
     * Files pane (#1506). One directory of the thread checkout (`dir`
     * repo-relative, root when omitted), dirs first. Gitignored entries are
     * dropped unless `showIgnored`. `all` returns every non-ignored file
     * instead, for the filter. Rejects paths outside the root and remote
     * projects.
     */
    tree(input: {
      threadId: string;
      dir?: string;
      showIgnored?: boolean;
      all?: boolean;
    }): Promise<{ entries: FileTreeEntry[]; truncated: boolean }>;
    /** Read-only preview of one file in the thread checkout (1 MB cap, 32 MB for PDFs). */
    read(input: { threadId: string; path: string }): Promise<FilePreview>;
  };
  /**
   * Environment-scoped directory listing for add-project (#609) and the
   * clone destination step (#459). Local readdir, or ls over SSH when
   * `environment` is set. Empty query includes a bounded recent-project list.
   */
  fs: {
    browse(input: FsBrowseInput): Promise<FsBrowseResult>;
  };
  /**
   * Composer attachments: files, images, and folders the user pins to a
   * message. Only absolute paths travel; the agent reads them with its
   * file tools. Native pick uses a dialog (files + folders). Web pick uses
   * `<input type=file>` for files and showDirectoryPicker for folders,
   * persisted via saveImage / saveFile / saveFolder because the browser
   * File is ephemeral.
   */
  attachments: {
    /**
     * Native picker for files, images, and folders (multi-select).
     * Pass `includeImages: false` on text-only models so the dialog
     * omits the Images filter (files/folders still pick).
     */
    pick(input?: {
      includeImages?: boolean;
      /** Where HEIC/HEIF picks get their JPEG copy; without it they stay kind=file. */
      threadId?: string;
    }): Promise<{ attachments: AttachmentInfo[] }>;
    /**
     * Classify absolute paths (e.g. resolved from a drag-drop) as image,
     * file, or folder via statSync; missing / relative / non-file paths skip.
     */
    fromPaths(input: {
      paths: string[];
      threadId?: string;
    }): Promise<{ attachments: AttachmentInfo[] }>;
    /**
     * Persist a pasted image (data URL) under userData/attachments/<threadId>
     * and return its AttachmentInfo. null when the payload is not an image.
     */
    saveImage(input: {
      threadId: string;
      dataUrl: string;
    }): Promise<{ attachment: AttachmentInfo | null }>;
    /**
     * Persist a non-image file under userData/attachments/<threadId>.
     * null when the payload is empty, too large, or the thread id is invalid.
     * saveImage still refuses these payloads.
     */
    saveFile(input: {
      threadId: string;
      name: string;
      dataUrl: string;
    }): Promise<{ attachment: AttachmentInfo | null }>;
    /**
     * Persist a directory tree under userData/attachments/<threadId> and
     * return a kind=folder chip. Web File System Access picks and
     * directory-entry drops use this because the browser has no absolute
     * path for the live folder.
     */
    saveFolder(input: {
      threadId: string;
      name: string;
      files: Array<{ relativePath: string; dataUrl: string }>;
    }): Promise<{ attachment: AttachmentInfo | null }>;
    /**
     * One attached image as an img src. Desktop replies with a solenta-media://
     * URL; web replies with a data URL. null when the path is missing, not an
     * image, or too large.
     */
    readImage(input: { path: string }): Promise<{ dataUrl: string | null }>;
    /**
     * On-screen windows AppSnap can capture (issue #381). Empty when the
     * host cannot list sources (web, missing screen-recording permission).
     */
    listWindows(): Promise<{ windows: Array<{ id: string; name: string }> }>;
    /**
     * Capture one window into userData/attachments/<threadId> and return
     * the image chip. null when the window disappeared or write failed.
     */
    captureWindow(input: {
      threadId: string;
      sourceId: string;
    }): Promise<{ attachment: AttachmentInfo | null }>;
    /**
     * macOS: the same window's flattened accessibility tree as a
     * window-text.txt chip (#1531). Called after captureWindow so the PNG
     * never waits on it. null attachment off macOS; `skipped` says why it is
     * missing (most often no Accessibility permission).
     */
    captureWindowText(input: {
      threadId: string;
      sourceId: string;
    }): Promise<{ attachment: AttachmentInfo | null; skipped?: string }>;
    /**
     * Electron-only (preload, webUtils.getPathForFile): absolute path of a
     * drag-dropped File, including Finder directories. Absent on web/dev
     * bridges, which persist bytes via saveImage / saveFile / saveFolder.
     */
    droppedFilePath?(file: File): string;
  };
  servers: {
    /**
     * Listening TCP processes whose cwd is the thread's worktree (or the
     * project path when no worktree is bound). Empty on any lsof failure.
     */
    list(input: { threadId: string }): Promise<LocalServerInfo[]>;
  };
  /**
   * Reveal a path in Finder (`shell.showItemInFolder`) or open it with the
   * default app (`shell.openPath`). `path` must exist and be the thread
   * worktree / project root or inside them.
   */
  shell: {
    reveal(input: { threadId: string; path: string }): Promise<void>;
    openPath(input: { threadId: string; path: string }): Promise<void>;
    /** Installed editors for Thread details' "Open in" (#1411). */
    editors(): Promise<EditorOption[]>;
    /**
     * Open a thread path with one of `editors()`. Ids only, never commands.
     * `line`/`column` (1-based) jump there in editors that support it.
     */
    openIn(input: {
      threadId: string;
      path: string;
      editor: EditorId;
      line?: number;
      column?: number;
    }): Promise<void>;
  };
  devserver: {
    /** Runnable scripts (dev, start, serve) present in the thread root. */
    scripts(input: { threadId: string }): Promise<string[]>;
    /** Start `npm run <script>` for the thread. Already-running is a no-op. */
    start(input: { threadId: string; script: string }): Promise<DevServerState>;
    /** Stop the thread's spawned server (process group). */
    stop(input: { threadId: string }): Promise<DevServerState>;
    /** Live status, including a captured URL and recent log tail. */
    status(input: { threadId: string }): Promise<DevServerState>;
  };
  /**
   * Terminal pane (#147). One long-lived shell per thread, cwd'd at the
   * worktree, so `cd` and exports persist across commands. Pipes, not a
   * PTY: interactive prompts and curses apps are out of scope, and `close`
   * (kill + respawn) is how the pane spells Ctrl-C.
   */
  terminal: {
    /** Start one of the thread's shells, or re-attach to a live one. */
    open(input: {
      threadId: string;
      termId?: string;
      cols?: number;
      rows?: number;
      /** Restart a shell the thread left (staleRoot) in its worktree, keeping scrollback. */
      move?: boolean;
    }): Promise<TerminalState>;
    /** Raw keystrokes / paste for the shell. */
    write(input: { threadId: string; termId?: string; data: string }): Promise<{ ok: boolean }>;
    resize(input: {
      threadId: string;
      termId?: string;
      cols: number;
      rows: number;
    }): Promise<{ ok: boolean }>;
    /** Output since `since` (whole scrollback without one). */
    read(input: { threadId: string; termId?: string; since?: number }): Promise<TerminalState>;
    /** Terminal ids for this thread: live ones plus scrollback kept on disk. */
    list(input: { threadId: string }): Promise<string[]>;
    /** Kill the shell and drop its scrollback; `keep` ends it but keeps the scrollback. */
    close(input: { threadId: string; termId?: string; keep?: boolean }): Promise<TerminalState>;
    /** Whether a foreground command (not just the login shell) is running, so Close can confirm (#1773). */
    isBusy(input: { threadId: string; termId?: string }): Promise<TerminalBusyState>;
    /**
     * Type a provider's login command into a fresh "signin" shell (#1501):
     * the thread's when one is given, else a dedicated one in the home
     * directory (threadId SIGNIN_TERMINAL_ID). Returns where it runs.
     * `install` types the CLI's install command instead, without Enter.
     */
    signIn(input: {
      provider: string;
      threadId?: string | null;
      install?: boolean;
      /** Type the CLI's logout command (no Enter) instead (#1714). */
      logout?: boolean;
    }): Promise<{ threadId: string; termId: string }>;
  };
  /**
   * Composer @-mention context sources (#1722). Each read resolves to a
   * chip label (host/size) and the labelled text inlined at send. All are
   * thread-scoped: cwd is the thread's worktree, else the project checkout.
   */
  mentions: {
    /** http/https only (redirects re-checked), 10s, 2 MB, ~50k chars of text. */
    fetchUrl(input: { threadId: string; url: string }): Promise<MentionSourceResult>;
    /** Last ~200 lines of the thread's terminal pane, ANSI stripped. */
    terminalTail(input: { threadId: string }): Promise<MentionSourceResult>;
    /** Run the thread's verify command; `cancelled` when cancelProblems hit it. */
    runProblems(input: {
      threadId: string;
      requestId: string;
    }): Promise<MentionSourceResult & { cancelled?: boolean }>;
    cancelProblems(input: { requestId: string }): Promise<{ ok: boolean }>;
    /** Staged + unstaged diff of the worktree, size-capped. */
    gitChanges(input: { threadId: string }): Promise<MentionSourceResult>;
    /** Last 30 commits on HEAD. */
    listCommits(input: { threadId: string }): Promise<MentionCommit[]>;
    /** `git show --stat --patch`; sha must match ^[0-9a-f]{4,40}$. */
    showCommit(input: { threadId: string; sha: string }): Promise<MentionSourceResult>;
  };
  /**
   * Embedded Browser pane (issue #155). Desktop-only: the renderer hosts a
   * <webview> and bind() maps it so screenshot/navigate/click share the
   * visible page. Loopback URLs only; the app-window policy in links.js is
   * unchanged.
   */
  preview: {
    bind(input: { threadId: string; webContentsId: number }): Promise<PreviewSnapshot>;
    unbind(input: { threadId: string; webContentsId?: number }): Promise<{ ok: boolean }>;
    navigate(input: { threadId: string; url: string }): Promise<PreviewSnapshot>;
    reload(input: { threadId: string }): Promise<PreviewSnapshot>;
    goBack(input: { threadId: string }): Promise<PreviewSnapshot>;
    goForward(input: { threadId: string }): Promise<PreviewSnapshot>;
    info(
      input: { threadId: string },
    ): Promise<PreviewSnapshot & { viewportPreset: PreviewViewportPreset }>;
    screenshot(input: { threadId: string }): Promise<PreviewScreenshot>;
    /** Un-resized PNG behind the latest screenshot, for user save only (#1940). */
    originalScreenshot(input: {
      threadId: string;
    }): Promise<{ dataUrl: string; image?: { width: number; height: number } }>;
    /** Pass a CSS selector, or a ref from the latest snapshot (#1191). */
    click(input: { threadId: string; selector?: string; ref?: string }): Promise<PreviewActionResult>;
    type(input: {
      threadId: string;
      selector?: string;
      ref?: string;
      text: string;
    }): Promise<PreviewActionResult>;
    /** Bounded semantic snapshot of visible roles, names and states (#1191). */
    snapshot(input: { threadId: string }): Promise<PreviewPageSnapshot>;
    /** Bounded console and request-outcome rings since the pane bound. */
    diagnostics(input: { threadId: string }): Promise<PreviewDiagnostics>;
    webmcpTools(input: { threadId: string }): Promise<PreviewWebMcpTools>;
    webmcpInvoke(input: {
      threadId: string;
      ref: string;
      arguments?: Record<string, unknown>;
      invocationId?: string;
    }): Promise<PreviewWebMcpResult>;
    webmcpCancel(input: { threadId: string; invocationId: string }): Promise<{ ok: boolean }>;
    viewport(input: {
      threadId: string;
      preset: PreviewViewportPreset;
    }): Promise<PreviewSnapshot & { viewport: PreviewViewport }>;
    /**
     * Pick one element on the visible page (#1193). Settles when the user
     * selects or cancels (Escape, cancelInspect, navigation, pane closed).
     */
    inspect(input: { threadId: string; sessionId?: string; annotationId?: string }): Promise<PreviewInspectResult>;
    cancelInspect(input: { threadId: string; sessionId?: string }): Promise<{ ok: boolean }>;
    annotations(input: {
      threadId: string;
      sessionId: string;
      markers: { id: string; number: number }[];
    }): Promise<{ ok: boolean }>;
    /** Mute/unmute the bound guest's audio from the sidebar indicator (#1807). */
    setAudioMuted(input: { threadId: string; muted: boolean }): Promise<{ ok: boolean; muted: boolean }>;
  };
  /**
   * Desktop-only iOS Simulator pane (#248). Web invokes are denied before
   * handler dispatch. `sendInput` is the renderer input path; tap/swipe/
   * typeText/pressButton live on the main-process service for later MCP.
   */
  simulator: {
    capabilities(input: { threadId: string }): Promise<SimulatorCapabilitySnapshot>;
    selectDeveloperDir(input: {
      threadId: string;
      developerDir: string;
    }): Promise<SimulatorCapabilitySnapshot>;
    listDevices(input: { threadId: string }): Promise<SimulatorDeviceInfo[]>;
    status(input: { threadId: string }): Promise<SimulatorStatus>;
    attach(input: {
      threadId: string;
      deviceUdid: string;
    }): Promise<SimulatorLeaseSnapshot>;
    detach(input: {
      threadId: string;
      generation: number;
    }): Promise<{ detached: true }>;
    takeControl(input: {
      threadId: string;
      deviceUdid?: string;
      confirmed: boolean;
    }): Promise<SimulatorLeaseSnapshot>;
    streamInfo(input: {
      threadId: string;
      generation: number;
    }): Promise<SimulatorStreamInfo>;
    retryStream(input: {
      threadId: string;
      generation: number;
    }): Promise<SimulatorStreamInfo>;
    sendInput(input: {
      threadId: string;
      generation: number;
      input: SimulatorInput;
    }): Promise<{ ok: true }>;
    accessibility(input: {
      threadId: string;
      generation: number;
      maxDepth?: number;
    }): Promise<{ tree: SimulatorAccessibilityNode }>;
    scrollTo(input: {
      threadId: string;
      generation: number;
      x: number;
      y: number;
      dx?: number;
      dy?: number;
    }): Promise<{ ok: true }>;
    install(input: {
      threadId: string;
      generation: number;
      relativeAppPath: string;
    }): Promise<{ bundleId: string }>;
    launch(input: {
      threadId: string;
      generation: number;
      bundleId: string;
    }): Promise<{ pid: number | null }>;
    openUrl(input: {
      threadId: string;
      generation: number;
      url: string;
    }): Promise<{ opened: true }>;
    screenshot(input: {
      threadId: string;
      generation: number;
    }): Promise<RunArtifactInfo>;
    startRecording(input: {
      threadId: string;
      generation: number;
    }): Promise<SimulatorRecordingStart>;
    stopRecording(input: {
      threadId: string;
      generation: number;
      recordingId?: string;
    }): Promise<unknown>;
  };
  /**
   * Desktop-only live dictation (#845). The main-process manager lives in
   * electron/speech.js; Composer owns capture and the provisional draft range.
   */
  speech: {
    /** Runtime/model availability and lifecycle. */
    status(): Promise<SpeechStatus>;
    /** User-approved model download; progress arrives on speech:changed. */
    download(input?: { modelId: string }): Promise<void>;
    /** Desktop picker; verify and reuse the exact catalog model read-only. */
    chooseModelFolder(input: { modelId: string }): Promise<SpeechStatus | null>;
    /** Forget the external reference; never delete the external model. */
    resetModelLocation(input: { modelId: string }): Promise<SpeechStatus>;
    /** One app-wide realtime session. Returns an opaque session id. */
    start(): Promise<{ sessionId: string }>;
    /**
     * Bounded little-endian PCM16 for the active session (100 ms at 16 kHz
     * mono = 3200 bytes). Rejects oversized, malformed, stale, out-of-order,
     * or wrong-session writes.
     */
    write(input: {
      sessionId: string;
      pcm: ArrayBuffer | ArrayBufferView;
      seq?: number;
    }): Promise<void>;
    /** Request the final transcript. Unknown or stale session ids reject. */
    stop(input: { sessionId: string }): Promise<void>;
    /** Discard the active transcript. Unknown or stale session ids reject. */
    cancel(input: { sessionId: string }): Promise<void>;
  };
  /**
   * Vibe Kanban import (#399). Preview/import read the local VK SQLite;
   * export writes a versioned JSON dump of projects, threads, and messages
   * (settings and tokens stay out). pickDataDir / export cancel as null.
   */
  vibeKanban: {
    preview(input?: { dataDir?: string }): Promise<VibeKanbanPreview>;
    import(input?: { dataDir?: string }): Promise<VibeKanbanImportResult>;
    pickDataDir(): Promise<string | null>;
    export(): Promise<string | null>;
  };
  /**
   * Native OS context menu. Resolves the clicked
   * leaf id, or null if the user dismisses. Absent on web/dev — the renderer
   * falls back to a position:fixed portal on document.body.
   */
  contextMenu?: {
    show(
      items: {
        id: string;
        label: string;
        disabled?: boolean;
        separatorBefore?: boolean;
        children?: unknown[];
      }[],
      position?: { x: number; y: number },
    ): Promise<string | null>;
  };
  /**
   * Desktop only (#519): open the thread in its own window, or focus the one
   * already open. Absent on web/dev.
   */
  windows?: {
    detachThread(threadId: string): Promise<void>;
  };
  /** Returns an unsubscribe function. */
  on(channel: "threads:changed", cb: (push: ThreadListPush) => void): () => void;
  on(channel: "thread:updated", cb: (patch: ThreadPatch) => void): () => void;
  /** Notification click or solenta://thread/<id> link: open this thread. */
  on(channel: "thread:select", cb: (threadId: string) => void): () => void;
  /** solenta://project/<id> deep link: scope the sidebar to it (#186). */
  on(channel: "project:select", cb: (projectId: string) => void): () => void;
  /**
   * solenta://new?prompt=...&project=... deep link (#1766): open a fresh
   * draft thread with `prompt` pre-filled in the composer, focused, never
   * sent. `projectId` is null when the link named no project or an unknown
   * one; the renderer falls back to the currently selected project.
   */
  on(
    channel: "thread:newDraft",
    cb: (payload: { prompt: string; projectId: string | null }) => void,
  ): () => void;
  /** Main-process store + IPC handlers are up; refetch boot lists (#618). */
  on(channel: "boot:ready", cb: () => void): () => void;
  /** Stay-awake derived state flipped (mode, blocking, battery) (#364). */
  on(channel: "stayAwake:changed", cb: (state: StayAwakeStatus) => void): () => void;
  /** Desktop-only simulator lease/stream status. */
  on(channel: "simulator:changed", cb: (status: SimulatorStatus) => void): () => void;
  /** Desktop-only request to focus the Simulator pane. */
  on(channel: "simulator:focus", cb: (payload: { threadId: string }) => void): () => void;
  /**
   * Desktop-only speech lifecycle. `delta` is an incremental suffix
   * (concatenate); `transcript` replaces the provisional range.
   */
  on(channel: "speech:changed", cb: (status: SpeechStatus) => void): () => void;
  /** Batched Terminal pane output (#1493). */
  on(channel: "terminal:data", cb: (push: TerminalDataPush) => void): () => void;
  /** Add project from URL: git clone progress (#1506). */
  on(channel: "clone:progress", cb: (push: CloneProgressPush) => void): () => void;
  /** Desktop: a hosted agent is waiting on the in-app OAuth consent screen (#1541). */
  on(channel: "pairing:consent", cb: (pending: OauthConsentInfo) => void): () => void;
  /** Desktop: an ssh child of Remote Connections is asking something (#1818). */
  on(channel: "ssh:prompt", cb: (prompt: SshPromptInfo) => void): () => void;
  /** createPr step progress: commit/push/create/link (#1803). */
  on(channel: "pr:progress", cb: (push: PrProgressPush) => void): () => void;
  /** Desktop-only: a bound Browser pane's audio started/stopped, or its mute changed (#1807). */
  on(channel: "preview:audioChanged", cb: (state: PreviewAudioState) => void): () => void;
  /** Desktop-only: a sidebar host connected, dropped or was removed (#1819). */
  on(channel: "hosts:changed", cb: (hosts: SidebarHostStatus[]) => void): () => void;
}

declare global {
  interface Window {
    coder: CoderApi;
  }
}
