import { RemoteThreadStatus, type ThreadComputer } from "./RemoteThreadStatus";
import { ConversationAnnouncer } from "./ConversationAnnouncer";
import { conversationMarkdown } from "../conversationMarkdown";
import type { FarLink, FarLinks } from "../app/useThreadRoster";
import type { MachineOption } from "./WorkspaceStrip";
import {
  Fragment,
  memo,
  startTransition,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  PanePlaceholder,
  PaneWorkspace,
  ViewsMenu,
} from "./PaneWorkspace";
import type { TerminalApi } from "./TerminalPane";
import type { FixHandler } from "../fixSuggest";
import type { FilesPaneApi } from "./FilesPane";
import { useWorktreeChrome } from "./WorktreeControl";
import { resolveDefaultWorktree } from "../projectDefaults";
import { deriveBackgroundJobs } from "../backgroundJobs";
import { WorkspaceStrip } from "./WorkspaceStrip";
import { WorkerApprovals, type WorkerApprovalsProps } from "./WorkerApprovals";
import { ProjectIcon } from "./ProjectIcon";
import { McpProposalCard } from "./McpProposalCard";
import {
  hasPaneType,
  hydratePaneLayout,
  leaves,
  type LayoutNode,
} from "../paneLayout";
import type {
  AttachmentInfo,
  AutoApprove,
  DevServerState,
  LocalServerInfo,
  ChatMessage,
  CoderApi,
  ConflictContext,
  DiffResult,
  DiscussionDetailForMentionResult,
  IssueDetailForMentionResult,
  ImageDiffInput,
  ImageDiffResult,
  GitSyncInfo,
  ListMentionDiscussionsResult,
  ListMentionIssuesResult,
  PrChecksResult,
  MergeMethod,
  PrInfo,
  PrProgressPush,
  PrTemplateResult,
  PermissionDecision,
  InputValues,
  PermissionMode,
  CliAgentInfo,
  CliSlashCommand,
  ProjectInfo,
  SimulatorStatus,
  AgentProfile,
  ProviderInfo,
  ReasoningEffort,
  RunStatInfo,
  SpecArtifact,
  ThreadBudget,
  ThreadDetail,
  ThreadInfo,
  ThreadRecap,
  ThreadMessagePin,
  WorkSuggestion,
  WorkflowTemplateInfo,
  EditorId,
  EditorOption,
  PromptSnippet,
  ModelRoute,
} from "../shared/ipc";
import {
  THREAD_NOTES_MAX,
  THREAD_MESSAGE_PINS_MAX,
  THREAD_MESSAGE_PIN_LABEL_MAX,
} from "../shared/ipc";
import {
  isPinAvailable,
  labelMessagePin,
  pinDisplayText,
  pinMessage,
  pinsOf,
  unpinMessage,
} from "../messagePins";
import type { WorkflowSaveInput } from "../useCoder";
import type { ReturnableView } from "../viewReturn";
import { contextBreakdown } from "../contextBreakdown";
import {
  coldCompactTokens,
  contextRing,
  formatWindowSize,
  threadContextWindow,
} from "../contextRing";
import { buildTimeline, type TimelineEntry } from "../timeline";
import {
  transcriptConfigurations,
  runConfigurationLabel,
} from "../runConfiguration";
import {
  applyPrStep,
  initialPrSteps,
  newPrRequestId,
  type PrSteps,
} from "../prProgress";
import { collapseTimeline, type DisplayEntry } from "../toolGroups";
import type { ShowUserAction } from "../showUser";
import { RunArtifacts } from "./RunArtifacts";
import { QuestionPrompt } from "./QuestionPrompt";
import { InputPrompt } from "./InputPrompt";
import { SecretPrompt } from "./SecretPrompt";
import { threadProviderRef } from "../format";
import { formatQuestionAnswer } from "../questionAnswer";
import { supportsImagesForModel } from "../modelPicker";
import type { DiffViewMode } from "./TurnDiffPanel";
import {
  FIRST_PAINT_CHAR_BUDGET,
  TRANSCRIPT_WINDOW,
  clampWindowStart,
  ensureVisibleStart,
  tailWindowStart,
} from "../transcriptWindow";
import {
  revealTranscriptHit,
  useScrollFindHit,
  useTranscriptFind,
} from "./thread/useTranscriptFind";
import { lastUserMessage } from "../retryTurn";
import { isParsed, preparseMarkdown } from "./Markdown";
import {
  isEditableUserMessage,
  rewindConfirmText,
  rewindDroppedCount,
} from "../editResubmit";
import { mapReviewBars, type ReviewBar } from "../reviewBar";
import { isRunCollapsed, toggleRunCollapsed } from "../runHeader";
import type { SlashAction } from "../slashCommands";
import { NATIVE_COMPACT_PROVIDERS } from "../slashCommands";
import { parseBtwCommand } from "../btw";
import { ProviderQuotaDialog } from "./ProviderQuota";
import type { ProviderLimitsLoader } from "../providerUsage";
import { buildBestOfNEntries, providerCanPlan } from "../bestOfN";
import { formatQuotaWaitLabel } from "../quotaWait";
import type { ReviewSymbol } from "../reviewItinerary";
import { useEscapeClose } from "../useEscapeClose";
import { useModalFocus } from "../useModalFocus";
import type { ComparePeer } from "../divergence";
import {
  TRANSCRIPT_VIEW_HINTS,
  TRANSCRIPT_VIEW_LABELS,
  TRANSCRIPT_VIEW_MODES,
} from "../focusView";
import {
  setDiffSplit,
  setTranscriptViewMode,
  useChatWidth,
  useDiffSplit,
  useTranscriptViewMode,
  useUsageLimitsStripEnabled,
} from "../uiPrefs";
import { DROP_OVERLAY_MESSAGE, type DroppedFolder } from "../dropFiles";
import { Composer, type ComposerProps } from "./Composer";
import { AttachmentChip, pdfAsTextFor } from "./composer/AttachmentChip";
import { repoRelativeDir } from "../mention";
import {
  makeReplyTarget,
  replySourceUnavailable,
  type ReplyTarget,
} from "../replyContext";
import {
  elementChip,
  quoteChipAsReply,
  type ContextChipLoader,
  type InspectPick,
  type MentionIssueApi,
  type MentionSourceApi,
  type TerminalChip,
} from "../contextChips";
import { waitWhatPrompt } from "../waitWhat";
import { sessionImagePathsFromMessages } from "../sessionImages";
import { PathLinkProvider, ThreadLinkContext } from "./PathLinks";
import {
  SandboxBadge,
  GoalChip,
  ContextRingBadge,
  CostBadge,
  SyncPill,
  ElapsedClock,
  MemoryPill,
  DraftProjectChooser,
  HeaderForkControl,
  ReturnToViewButton,
  UsageLimitsStrip,
  returnToHeader,
} from "./thread/headerBits";
import {
  ImageLightbox,
  ToolGroupRow,
  MessageBlock,
  ReviewBarStrip,
  SuggestedWorkStrip,
  FocusTurnRow,
  RunHeaderRow,
  userMessageBursts,
} from "./thread/messages";
import { NextGitActionButton, coderGit } from "./thread/NextGitActionButton";
import {
  PlanPrompt,
  PermissionPrompt,
  ExternalApprovalCard,
  PlanCard,
  SpecCard,
  BtwSideCard,
  AskCard,
  TeachCard,
  FeltEstimateCard,
  BudgetCard,
  DivergenceCard,
} from "./thread/cards";
import { setContextChips, setReviewComments } from "../composerSession";
import type { ReviewComment } from "../diffView";
import { useRetryAnchors } from "./thread/useRetryAnchors";
import { useTranscriptAnnotations } from "./thread/useTranscriptAnnotations";
import { useCliCommands } from "./thread/useCliCommands";
import { useCiteShortcut } from "./thread/useCiteShortcut";
import { useHeaderGitStatus } from "./thread/useHeaderGitStatus";
import { useQueuedEdit } from "./thread/useQueuedEdit";
import { usePaneLayoutActions } from "./thread/usePaneLayoutActions";
import { useAppSnap } from "./thread/useAppSnap";
import { useStickToBottom } from "./thread/useStickToBottom";
import { TurnRail, turnLabel, type RailTurn } from "./thread/TurnRail";
import { useTurnNavigation } from "./thread/useTurnNavigation";
import { offsetTopWithin } from "../scrollNearest";
import { bindingLabel } from "../keybindings";
import { imageContextMenu } from "../contextMenu";
import styles from "./ThreadView.module.css";
import type { TaskGroupRollup } from "../taskGroup";
import { lazyNamed } from "../lazyNamed";

// Panes that are closed by default load on first use, keeping their code out
// of the cold-start chunk (#1501 G4). Each is warmed on idle after the thread
// view mounts, so the first open renders without a blank frame.
const ChangesPanel = lazyNamed(() =>
  import("./thread/ChangesPanel").then((m) => m.ChangesPanel),
);
const TurnDiffPanel = lazyNamed(() =>
  import("./TurnDiffPanel").then((m) => m.TurnDiffPanel),
);
const TerminalPane = lazyNamed(() =>
  import("./TerminalPane").then((m) => m.TerminalPane),
);
const BrowserPane = lazyNamed(() =>
  import("./BrowserPane").then((m) => m.BrowserPane),
);
const SimulatorPane = lazyNamed(() =>
  import("./SimulatorPane").then((m) => m.SimulatorPane),
);
const FilesPane = lazyNamed(() =>
  import("./FilesPane").then((m) => m.FilesPane),
);
const LAZY_PANES = [
  ChangesPanel,
  TurnDiffPanel,
  TerminalPane,
  BrowserPane,
  SimulatorPane,
  FilesPane,
];

function preloadPanesWhenIdle(): () => void {
  const preload = () => {
    for (const pane of LAZY_PANES) void pane.preload().catch(() => {});
  };
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(preload, { timeout: 3000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(preload, 500);
  return () => window.clearTimeout(id);
}

const EMPTY_COMPARE_PEERS: ComparePeer[] = [];
const EMPTY_TASK_TARGETS: { id: string; name: string }[] = [];

const COPY_FLASH_MS = 1500;

/**
 * Question/approval cards grabbing the composer mid-type (#1789): a new
 * card held back no longer than this after the last keystroke.
 */
const COMPOSER_TYPING_IDLE_MS = 1500;

function shortSha(sha: string): string {
  return sha.length > 7 ? sha.slice(0, 7) : sha;
}

function swapQueuedItem<T>(items: T[], index: number, delta: number): T[] {
  const dest = index + delta;
  if (dest < 0 || dest >= items.length) return items;
  const next = items.slice();
  const [item] = next.splice(index, 1);
  next.splice(dest, 0, item!);
  return next;
}

/**
 * A thread on another computer (#1831). Opens it here, live, when that
 * computer is connected; otherwise explains how to connect.
 */
function FarLinkButton({ link, label, onOpen, attr }: { link: FarLink; label: string; onOpen?: (id: string) => void; attr: string }) {
  const where = link.host ?? "that computer";
  return (
    <button
      type="button"
      className={styles.handoffLink}
      {...{ [attr]: link.id }}
      disabled={!link.reachable || !onOpen}
      title={link.reachable ? `Open it here (runs on ${where})` : `Runs on ${where}. Turn on Show in sidebar for ${where} in Settings → Connections to watch it here.`}
      onClick={() => onOpen?.(link.id)}
    >
      {label}
    </button>
  );
}

interface ThreadViewProps {
  detail: ThreadDetail | null;
  /**
   * Expand the transcript window to include this message (jump-to-turn
   * #487, find #486, deep links). No-op when missing or already visible.
   */
  revealMessageId?: string | null;
  /** threads.get failure for the selected thread; shown with a retry. */
  detailError?: string | null;
  computer?: ThreadComputer | null;
  onReconnectComputer?: () => Promise<void>;
  onComputerConnections?: () => void;
  /** Re-fetch the selected thread's detail after a load failure. */
  onRetryDetail?: () => void;
  /**
   * "Load older messages" (#1786): detail.messages is a page, not the whole
   * transcript. Fetches and prepends the page before what's loaded; the
   * button only renders when detail.hasOlderMessages and the local tail
   * window (TRANSCRIPT_WINDOW) is already fully shown.
   */
  onLoadOlderMessages?: (threadId: string) => void;
  /**
   * Fetch the whole transcript once (#1786), for a feature that needs a
   * message outside the loaded page: a reveal target (⌘K hit) not found in
   * the current timeline.
   */
  onEnsureFullHistory?: (threadId: string) => void;
  project: ProjectInfo | null;
  providers: ProviderInfo[];
  /** Saved agent profiles from settings; passed through to Composer. */
  agentProfiles?: AgentProfile[];
  /** Settings confirmColdClaudeResume: ask before a cold Claude resume send. */
  confirmColdResume?: boolean;
  /** Persist "Don't ask again" for the cold Claude resume confirm. */
  onDontAskColdResume?: () => void;
  workflows: WorkflowTemplateInfo[];
  hasProjects: boolean;
  onAddProject: () => void;
  onStartRun: (
    prompt: string,
    threadId?: string,
    attachments?: AttachmentInfo[],
    opts?: { fromNotice?: boolean; steer?: boolean; fromQueue?: boolean },
  ) => void | Promise<void>;
  /**
   * "Send in background" (issue #1778, mod+alt+enter): creates a NEW thread
   * with the typed prompt, starts it, and leaves this draft's composer and
   * selection untouched. Only wired up while this thread is itself a fresh,
   * never-run draft (see isDraftThread below) — an existing conversation
   * sends into itself, not into a side thread.
   */
  onSendInBackground?: (
    prompt: string,
    attachments?: AttachmentInfo[],
  ) => void | Promise<void>;
  /**
   * Edit-and-resubmit (#254): rewind to just before messageId, then start
   * a run with the edited prompt. Same start-run path as Composer.
   */
  onRewindAndResubmit?: (
    messageId: string,
    prompt: string,
    restoreFiles?: boolean,
    attachments?: AttachmentInfo[],
  ) => void | Promise<void>;
  /** Multi-phase Build workflow (Build pill) with selected template id. */
  onStartWorkflow: (
    prompt: string,
    templateId: string,
  ) => void | Promise<void>;
  /** Re-spawn a failed workflow phase agent (#825 / #830). */
  onRetryWorkflowAgent?: (agentId: string) => void | Promise<void>;
  onSaveWorkflow: (template: WorkflowSaveInput) => Promise<WorkflowTemplateInfo>;
  onRemoveWorkflow: (id: string) => Promise<void>;
  onExportWorkflow?: (
    id: string,
    overwrite: boolean,
  ) => Promise<{ written: boolean; path: string }>;
  workflowListError?: string | null;
  onRetryWorkflows?: () => void | Promise<void>;
  onStopRun: () => void | Promise<void>;
  /** Resume a parked quota-wait now (#462). */
  onResumeQuotaWait?: () => void | Promise<void>;
  /** Deliver crew notices held since a restart (#1426). */
  onResumeCrew?: () => void | Promise<void>;
  /** Bring a teleported thread home (#1702). */
  onTeleportBack?: () => void | Promise<void>;
  /** Per-thread auto-resume override. null inherits the global setting. */
  onSetQuotaWaitAutoResume?: (
    enabled: boolean | null,
  ) => void | Promise<void>;
  /** Follow-up typed during the run, waiting for it to land (issue #92). */
  queuedPrompt?: string | null;
  /** Per-thought list when persisted (#809); else the strip splits prompt once. */
  queuedItems?: string[] | null;
  /** The queue row's files: per item when persisted (#1512). */
  queuedFiles?: {
    itemAttachments?: AttachmentInfo[][];
    attachments?: AttachmentInfo[];
  } | null;
  /** Last delivery failure; the prompt is still queued (issue #314). */
  queuedError?: string | null;
  /** Drop the queued follow-up. */
  onCancelQueued?: () => void;
  /** Re-send a queued prompt after a delivery failure. */
  onRetryQueued?: () => void;
  /** Steer queued item `index` into the live turn (#1501). */
  onSteerQueued?: (index: number) => void;
  /** Replace the queued follow-up's text (edit in the strip, issue #364 / #809). */
  onEditQueued?: (
    prompt: string,
    items?: string[],
    itemAttachments?: AttachmentInfo[][],
  ) => void | Promise<void>;
  /**
   * Text and files a cancelled queue pushed back toward the composer
   * (issue #364, #1212). Passed through to Composer.
   */
  restoreDraft?: ComposerProps["restoreDraft"];
  onRestoreDraftConsumed?: () => void;
  onSetPermissionMode: (
    mode: PermissionMode,
    threadId?: string,
    autoApprove?: AutoApprove | null,
  ) => void | Promise<void>;
  /** Answer the pending permission prompt (detail.pendingPermission). */
  onRespondPermission: (
    requestId: string,
    decision: PermissionDecision,
    answers?: Record<string, string>,
    updatedCommand?: string,
    inputValues?: InputValues,
    feedback?: string,
    alwaysRule?: string,
  ) => void | Promise<void>;
  workerApprovals?: Omit<WorkerApprovalsProps, "parent">;
  /**
   * Sending a normal message while a plain permission card is open (#1762):
   * decline it and hand the typed text to the agent as the new direction.
   * handleComposerSend calls this instead of onStartRun for that one case.
   * Optional so existing fixtures that never open a permission card need
   * not pass it; without it, that send just falls back to onStartRun.
   */
  onRedirectPermission?: (
    requestId: string,
    prompt: string,
    attachments?: AttachmentInfo[],
  ) => void | Promise<void>;
  /** "Implement in a new thread" from the plan prompt (#1501). */
  onImplementPlan?: (plan: string, provider?: string) => void | Promise<void>;
  /** "Save plan to file" from the plan prompt; resolves the path (#1501). */
  onSavePlan?: (plan: string) => Promise<string>;
  /**
   * Dismiss the persisted question card (thread.pendingQuestion) without
   * answering (issue #647). Answering goes through onStartRun instead.
   */
  onClearQuestion: () => void | Promise<void>;
  /** Answer (value) or dismiss (null) thread.pendingSecret (issue #1531). */
  onAnswerSecret?: (requestId: string, value: string | null) => void | Promise<void>;
  onSetProvider: (input: {
    provider?: string;
    model?: string | null;
  }) => void | Promise<void>;
  /** Composer picker star writes to Settings → Providers favourites (#1802). */
  onToggleModelFavorite?: (providerId: string, modelId: string) => void | Promise<void>;
  onSetReasoningEffort: (
    effort: ReasoningEffort | null,
    threadId?: string,
  ) => void | Promise<void>;
  /** Apply a saved AgentProfile in one write (#262). */
  onApplyAgentProfile: (profileId: string, threadId?: string) => void | Promise<void>;
  onSetWebSearch?: (webSearch: boolean, threadId?: string) => void | Promise<void>;
  onSetFast?: (fast: boolean, threadId?: string) => void | Promise<void>;
  onSetUltracode?: (ultracode: boolean, threadId?: string) => void | Promise<void>;
  onSetPlanModel?: (model: string | null, threadId?: string) => void | Promise<void>;
  onSetRoute?: (route: ModelRoute | null, threadId?: string) => void | Promise<void>;
  /** Run the thread as a CLI custom agent (#172); null = CLI default. */
  onSetAgent?: (agent: string | null) => void | Promise<void>;
  onListAgents?: (input: {
    provider: string;
    projectPath?: string | null;
  }) => Promise<CliAgentInfo[]>;
  /** Archive or unarchive the open thread. */
  onSetArchived: (archived: boolean) => void | Promise<void>;
  /** Per-thread inbound policy for messages from other threads (issue #551). */
  onSetCrossThreadInbound?: (
    policy: "accept" | "queue-only" | "refuse",
  ) => void | Promise<void>;
  /**
   * Agent-facing browser access for the open thread (#1797); default true.
   * Shown from the Browser pane header and the thread overflow menu.
   */
  onSetBrowserAccess?: (enabled: boolean) => void | Promise<void>;
  /** Rename the open thread (header overflow). */
  onRenameThread?: (title: string) => void | Promise<void>;
  /** Regenerate the open thread's title from current activity (#1774). */
  onRegenerateTitle?: () => void | Promise<void>;
  /**
   * Duplicate the open thread (issue #1781, header overflow): same
   * project/provider/model/mode/worktree-or-not, titled "<title> (copy)",
   * no transcript, started on the source's first prompt. Selects the new
   * thread.
   */
  onDuplicateThread?: () => void | Promise<void>;
  /** Save a redacted HTML bug report (#394); null = dialog cancelled. */
  onExportReport?: (input: { threadId: string }) => Promise<string | null>;
  /** Save a redacted Markdown transcript (#1783); null = dialog cancelled. */
  onExportReportMarkdown?: (input: { threadId: string }) => Promise<string | null>;
  /**
   * New thread in this project, same default as the sidebar "New thread"
   * button (Settings defaultWorktree / orchestrator; remotes stay plain).
   */
  onCreateThread?: (
    projectId?: string,
    opts?: { worktree?: boolean; orchestrate?: boolean; teach?: boolean; ask?: boolean; issueNumber?: number | null },
  ) => void;
  /** Seed an automation from this thread's first prompt (#285). */
  onRepeatSchedule?: () => void;
  /** Distill this thread into a workflow draft for review (#285). */
  onDistillWorkflow?: () => void;
  /** Distill this thread into a shared-memory draft for review (#247). */
  onDistillMemory?: () => void;
  /** Save scratch notes for a thread (header notes editor, issues #194 / #935). */
  onSetNotes?: (threadId: string, notes: string) => void | Promise<void>;
  /** Replace the per-thread transcript bookmark list (issue #1217). */
  onSetMessagePins?: (
    threadId: string,
    pins: ThreadMessagePin[],
  ) => void | Promise<void>;
  /** Turn spec mode on for a thread that has no spec yet (issue #269). */
  onStartSpec?: (threadId: string) => void | Promise<void>;
  /** Leave spec mode without approving remaining stages (issue #500). */
  onStopSpec?: (threadId: string) => void | Promise<void>;
  /** Answer the spec stage gate. */
  onReviewSpec?: (
    threadId: string,
    decision: "approve" | "revise",
    feedback?: string,
  ) => void | Promise<void>;
  /** Dispatch the current tasks.md wave as parallel workers (issue #537). */
  onDispatchSpec?: (threadId: string) => void | Promise<void>;
  /** Start a converge run that appends missing tasks.md checkboxes. */
  onConvergeSpec?: (threadId: string) => void | Promise<void>;
  /** Read the current spec artifact off disk. */
  onSpecArtifact?: (
    threadId: string,
    stage: SpecArtifact,
  ) => Promise<{ path: string; text: string | null }>;
  /** Turn Teach mode on (issue #373). */
  onStartTeach?: (threadId: string) => void | Promise<void>;
  /** Turn Teach mode off. */
  onStopTeach?: (threadId: string) => void | Promise<void>;
  /** Ask the agent to review the human's TODO(human) fills. */
  onRequestTeachReview?: (threadId: string) => void | Promise<void>;
  /** Turn Ask mode on (issue #392). */
  onStartAsk?: (threadId: string) => void | Promise<void>;
  /** Turn Ask mode off. worktree: true is Start work. */
  onStopAsk?: (
    threadId: string,
    opts?: { worktree?: boolean },
  ) => void | Promise<void>;
  /** Drop a `/btw` side-question card (issue #471). */
  onDismissBtw?: (threadId: string, id: string) => void | Promise<void>;
  /** Queue a side question as a follow-up and drop the card. */
  onPromoteBtw?: (threadId: string, id: string) => void | Promise<void>;
  /**
   * Record the one-tap felt estimate for a finished thread (issue #401).
   * savedMs null = the user declined.
   */
  onSetFeltEstimate?: (
    threadId: string,
    savedMs: number | null,
  ) => void | Promise<void>;
  /** Set or clear (null) the thread's hard budget cap (#286). Throws on rejection. */
  onSetBudget?: (threadId: string, budget: ThreadBudget | null) => Promise<void>;
  /**
   * Settings.defaultWorktree — Start work arms a pending worktree when set.
   * The open thread's project.defaultWorktree (#1775) wins over this.
   */
  defaultWorktree?: boolean;
  /** Permanently delete the open thread (caller already confirmed in UI). */
  onDeleteThread: () => void | Promise<void>;
  /** Git pane open (lifted so Environment / next-git / /review can open it). */
  changesOpen: boolean;
  /** Bumps on each open request so a re-open reloads the diff. */
  changesNonce: number;
  onCloseChanges: () => void;
  /** Opens the Git pane (same path as the Environment tab). */
  onViewChanges?: () => void;
  /** Shell session for the Terminal pane (#147). */
  terminalApi?: TerminalApi;
  /** Offer fixes for failures in the terminal output (#253). */
  onFixSuggestion?: FixHandler;
  /** Show the Terminal pane on this shell (Sign in, #1501). */
  terminalReveal?: { nonce: number; termId: string; threadId: string } | null;
  /** Tree, preview and open-in for the Files pane (#1506). */
  filesApi?: FilesPaneApi;
  /**
   * Fires whenever the workspace holds more than one pane. App collapses
   * the agents rail so the panes get the width.
   */
  onPanesNeedRoom?: () => void;
  /** Per-checkpoint-pair shortstat for review bars. */
  runStats?: (threadId: string) => Promise<RunStatInfo[]>;
  /** Checkpoint-to-checkpoint patch for a turn's Review panel (#148). */
  onFetchTurnDiff?: (threadId: string, sha: string) => Promise<DiffResult>;
  /** Hard-reset the worktree to a checkpoint (Undo confirm). */
  restoreCheckpoint?: (threadId: string, sha: string) => Promise<void>;
  onFetchDiff: () => Promise<DiffResult>;
  /** Code-index symbols + author annotation + accepted hunks (issue #421). */
  onFetchReviewContext?: () => Promise<{
    annotation: unknown;
    symbols: ReviewSymbol[];
    acceptedHunks: string[];
  }>;
  /** Persist hunk hashes the user marked as reviewed. */
  onSetReviewAccepted?: (hashes: string[]) => Promise<void>;
  /** Before/after of one changed image (#1192). */
  onFetchImageDiff?: (input: ImageDiffInput) => Promise<ImageDiffResult>;
  /** Commit the staged paths (or all files when `paths` is omitted). */
  onCommitChanges: (
    message: string,
    paths?: string[],
    patches?: Array<{ path: string; patch: string }>,
  ) => Promise<{ subject: string }>;
  /** Keep the Git-tab merge in sync with the pane's staged path list. */
  onStagedPathsChange?: (paths: string[] | null) => void;
  /** Discard one changed file (untracked deletes the file). */
  onRevertFile: (path: string, status: string) => Promise<{ path: string }>;
  /** Discard one hunk; `patch` is the file header plus that hunk. */
  onRevertHunk?: (path: string, patch: string) => Promise<{ path: string }>;
  /** Draft a commit message with the thread's provider. */
  onSuggestCommitMessage: () => Promise<{ message: string }>;
  /** File lookup for the composer @-mention popup. */
  onListFiles?: (query: string) => Promise<string[]>;
  /** Saved snippets offered in the @-mention popup (issue #189). */
  promptSnippets?: readonly PromptSnippet[];
  /** Other threads for the mixed @ menu (#1526). */
  mentionThreads?: ReadonlyArray<{ id: string; title: string }>;
  /** Native folder picker; returns an absolute path or null. */
  onPickDirectory?: () => Promise<string | null>;
  /** AppSnap: on-screen windows the user can capture. */
  onListSnapWindows?: () => Promise<Array<{ id: string; name: string }>>;
  /** AppSnap: capture one window into an attachment for this thread. */
  onCaptureSnapWindow?: (
    sourceId: string,
  ) => Promise<AttachmentInfo | null>;
  /** AppSnap: the same window's accessibility text, after the PNG (#1531). */
  onCaptureSnapWindowText?: (
    sourceId: string,
  ) => Promise<{ attachment: AttachmentInfo | null; skipped?: string }>;
  /** CLI skills and custom commands for the composer `/` palette (#606). */
  onListCliCommands?: (input?: {
    provider?: string;
    projectPath?: string;
  }) => Promise<CliSlashCommand[]>;
  /** Resolve transcript path tokens against the thread worktree. */
  onResolvePaths?: (
    paths: string[],
  ) => Promise<Array<{ path: string; abs: string | null }>>;
  /** Open or reveal a resolved worktree path. */
  onOpenWorkspacePath?: (
    abs: string,
    opts?: { reveal?: boolean; line?: number; col?: number },
  ) => void | Promise<void>;
  /** Loads an image a tool returned (ToolCallInfo.images) as a data URL. */
  onLoadImage?: (name: string) => Promise<string | null>;
  /** Native file/image/folder picker for composer attachments (Electron only). */
  onPickAttachments?: (opts?: {
    includeImages?: boolean;
  }) => Promise<AttachmentInfo[]>;
  /** Web folder pick (showDirectoryPicker → saveFolder). */
  onPickFolderAttachments?: () => Promise<AttachmentInfo[]>;
  /** Persist a pasted image; returns its attachment or null when rejected. */
  onSaveAttachmentImage?: (dataUrl: string) => Promise<AttachmentInfo | null>;
  /** Loads one attached image (absolute path) as a data URL. */
  onLoadAttachmentImage?: (path: string) => Promise<string | null>;
  /** Classify drag-dropped files into attachments. */
  onDropAttachmentFiles?: (
    files: File[],
    folders?: DroppedFolder[],
  ) => Promise<AttachmentInfo[]>;
  /** Embedded Browser pane (issue #155). Absent hides screenshot-to-composer. */
  preview?: CoderApi["preview"] | null;
  /** Composer @url/@terminal/@problems/@git-changes/@<commit> (#1722). */
  mentions?: CoderApi["mentions"] | null;
  /** Where the @problems row sends a thread with no verify command. */
  onRevealVerifySettings?: () => void;
  /** Composer @issue row (#1805): open issues, ~60s cache, number + title only. */
  onListOpenIssuesForMention?: (
    projectPath: string,
  ) => Promise<ListMentionIssuesResult>;
  /** Composer @discussion row (#1805). Absent hides the row. */
  onListDiscussionsForMention?: (
    projectPath: string,
  ) => Promise<ListMentionDiscussionsResult>;
  /** Issue chip expansion at send (#1805). */
  onIssueDetailForMention?: (input: {
    projectPath: string;
    number: number;
  }) => Promise<IssueDetailForMentionResult>;
  /** Discussion chip expansion at send (#1805). */
  onDiscussionDetailForMention?: (input: {
    projectPath: string;
    number: number;
  }) => Promise<DiscussionDetailForMentionResult>;
  onResolveMcpProposal?: CoderApi["mcp"]["resolveProposal"];
  /** Desktop-only iOS Simulator pane (#248). */
  simulator?: CoderApi["simulator"] | null;
  simulatorStatus?: SimulatorStatus | null;
  devServerStatus?: (threadId: string) => Promise<DevServerState>;
  listLocalServers?: (threadId: string) => Promise<LocalServerInfo[]>;
  /** Push the thread's current branch to origin. */
  onPush: () => Promise<{ remote: string; branch: string }>;
  /**
   * Open (or re-return) a GitHub PR for this thread. When omitted, Create PR
   * falls back to asking the agent via createPrPrompt.
   */
  onCreatePr?: (input: {
    title: string;
    body?: string;
    draft?: boolean;
    /** Override the PR-size cap for this creation (issue #402). */
    allowOversize?: boolean;
    /** Tags this call's "pr:progress" pushes (issue #1803). */
    requestId?: string;
  }) => Promise<PrInfo>;
  /** Subscribe to "pr:progress"; returns the unsubscribe (issue #1803). */
  onPrProgress?: (cb: (push: PrProgressPush) => void) => () => void;
  /** Repo PULL_REQUEST_TEMPLATE for the create-PR composer. */
  onPrTemplate?: (projectPath: string) => Promise<PrTemplateResult>;
  /** CI checks for the current PR. Failures stay in-band. */
  onPrChecks?: () => Promise<PrChecksResult>;
  /** Look up the branch's PR on GitHub and record it on the thread. */
  onPrStatus?: () => Promise<PrInfo | null>;
  /** Squash-merge the current OPEN PR. Pass ciWorkflowApproved after sign-off. */
  onPrMerge?: (opts?: {
    ciWorkflowApproved?: boolean;
    method?: MergeMethod;
    auto?: boolean;
  }) => Promise<PrInfo>;
  /** Upstream state for the header sync pill; absent hides the pill. */
  gitSyncInfo?: (threadId: string) => Promise<GitSyncInfo>;
  /** Fetch remotes before the sync pill re-reads state. */
  gitFetch?: (threadId: string) => Promise<void>;
  /** Isolated worktree setup (header control, #680). */
  onSetupWorktree?: () => Promise<unknown>;
  onMergeWorktree?: (opts?: {
    ciWorkflowApproved?: boolean;
  }) => Promise<unknown>;
  /** Crew worker: open the lead Integration view instead of merging here. */
  onOpenCrewLead?: (leadId: string) => void;
  onRemoveWorktree?: (force?: boolean) => Promise<unknown>;
  /** Local branches for the post-create stacked-base picker (#187). */
  listBaseBranches?: (
    projectId: string,
  ) => Promise<{ defaultBranch: string; branches: string[] }>;
  /** Change the recorded merge/PR base after create (#187). */
  onSetBaseBranch?: (
    threadId: string,
    baseBranch: string | null,
  ) => void | Promise<void>;
  /** Right (agents) panel state + toggle for the header button (⌘.). */
  agentsPanelOpen?: boolean;
  onToggleAgentsPanel?: () => void;
  /** Draft workspace strip: arm or drop the lazy worktree before first send. */
  onSetPendingWorktree?: (
    threadId: string,
    worktree: boolean,
    fromOrigin?: boolean,
  ) => Promise<void>;
  /** New-thread hero: projects for the "What should we build in …?" chooser. */
  heroProjects?: readonly ProjectInfo[];
  /** Move a draft to another project from the hero chooser. */
  onMoveDraftToProject?: (threadId: string, projectId: string) => void;
  /** "or start without a project": move the draft into Scratch (#1411). */
  onStartWithoutProject?: (threadId: string) => void;
  /** Draft strip "Previous worktree" source (latest other worktree thread). */
  previousWorktree?: { branch: string; title: string } | null;
  /** Draft strip machine picker (#1835): where this draft can run. */
  draftMachines?: MachineOption[];
  onMoveDraftToMachine?: (threadId: string, projectId: string) => Promise<void>;
  onSetupDraftMachine?: (threadId: string, machine: MachineOption) => Promise<void>;
  onConnectComputer?: () => void;
  /** Unmerged worktree files plus capped conflict-marker snippets. */
  conflictContext?: (threadId: string) => Promise<ConflictContext>;
  /** Open the thread worktree in the configured editor. */
  onOpenWorktree?: () => void | Promise<void>;
  /** Thread details "Open in ‹editor› ▾" (#1411). */
  listEditors?: () => Promise<EditorOption[]>;
  onOpenWorktreeIn?: (editor: EditorId) => void | Promise<void>;
  /** orchWorker: jump to the lead Integration section (issue #982). */
  onOpenCrewIntegration?: (leadThreadId: string) => void;
  /**
   * Direct orchWorker children of this thread. 0/absent hides the header
   * Workers control. Count is resolved in App so this pane is not passed
   * the full list (issue #91).
   */
  workerCount?: number;
  /** Open the Agents Team / Integration surface for this orchestrator. */
  onOpenWorkers?: () => void;
  /** Retarget this idle worker onto the lead's current committed HEAD. */
  onRefreshWorkerSnapshot?: (
    threadId: string,
  ) => void | Promise<void>;
  /**
   * Run the project's setup command or a named quick action (issue #153).
   * trustRepoConfig approves the project's solenta.json commands (#1506).
   */
  onRunCommand?: (
    threadId: string,
    actionId?: string,
    trustRepoConfig?: string,
  ) => Promise<unknown>;
  /** Run a composer `!` line in this thread's checkout (#470). */
  onRunShell?: (threadId: string, command: string) => Promise<unknown>;
  runError?: string | null;
  onDismissRunError?: () => void;
  /**
   * Fork / hand off the open thread (round 49). Plain call = same harness;
   * pass provider for hand-off.
   */
  onFork?: (
    opts?: { provider?: string; model?: string | null; messageId?: string },
  ) => void | Promise<void | ThreadInfo | null>;
  /**
   * Start a suggested-work chip as a new thread (issue #550). Caller forks
   * with its own worktree and starts the suggestion prompt there.
   */
  onStartSuggestion?: (s: WorkSuggestion) => void | Promise<void>;
  /**
   * File a suggested-work chip on the planboard (`gh issue create`).
   */
  onFileSuggestion?: (s: WorkSuggestion) => void | Promise<void>;
  /** Dismiss a suggested-work chip for this thread. Permanent. */
  onDismissSuggestion?: (s: WorkSuggestion) => void | Promise<void>;
  /** Open Automations, optionally focusing a created row (#1599). */
  onOpenAutomations?: (automationId?: string) => void;
  /** Worker-result card button (#1427): integrate a worker into this lead. */
  onIntegrateWorker?: (workerThreadId: string) => Promise<void>;
  /**
   * The thread this one was handed off from (handoffFrom), already resolved.
   * Resolved by App rather than passing the whole list: the list gets a new
   * identity on every stream tick, which would defeat the memo (issue #91).
   */
  handoffSource?: ThreadInfo | null;
  /** Threads on other computers this one links to (#1831); resolved in App. */
  farLinks?: FarLinks | null;
  /** Multi-repo task (#263) roll-up across repos; resolved in App like handoffSource. */
  taskGroup?: TaskGroupRollup | null;
  /** Projects this thread's task can add a repo thread in. */
  taskTargets?: { id: string; name: string }[];
  /** Start a sibling thread for this task in another project. */
  onAddTaskRepo?: (projectId: string) => void;
  /** Select another thread (provenance chip → source). */
  onSelectThread?: (id: string) => void;
  /** Same-project thread id → title; those ids link in replies (#1531). */
  threadTitles?: Record<string, string>;
  /**
   * Report/board the user left to open this thread (#942). Back restores
   * that view; omitted when the thread was opened from the sidebar.
   */
  returnToView?: ReturnableView | null;
  onReturnToView?: () => void;
  /**
   * Same-task siblings (best-of-N / forks) for the divergence compare
   * (issue #393). Resolved in App so this pane is not passed the full list.
   */
  comparePeers?: ComparePeer[];
  /** Keep thread-local drafts while hiding the selected transcript. */
  presentationHidden?: boolean;
  /** Invalidate cached sibling previews when recording visibility changes. */
  presentationKey?: string;
  /** Load a sibling transcript without marking it visited. */
  onPeekThread?: (id: string) => Promise<ThreadDetail>;
  /** Fired when the composer model picker opens (provider list refresh). */
  onModelPickerOpen?: (providerId?: string) => void;
  /** Sign in a signed-out provider from the picker (#1501). */
  onProviderSignIn?: (providerId: string) => Promise<void>;
  loadProviderLimits?: ProviderLimitsLoader;
  /** Seeded demo quotas for browser preview. */
  quotaDemo?: boolean;
  /** Create a new thread in the current project (`/new`, `/clear`). */
  onNewThread?: () => void;
  /** Settle the open thread (`/clear`). Does not delete. */
  onSettleThread?: () => void | Promise<void>;
}

export { formatQuestionAnswer } from "../questionAnswer";
export { diffLineTotals } from "./thread/NextGitActionButton";

function planTextOf(detail: ThreadDetail | null | undefined): string {
  if (!detail) return "";
  const t = detail.thread;
  const parts: string[] = [];
  if (t.plan) parts.push(t.plan);
  if (t.planSteps && t.planSteps.length > 0) {
    parts.push(t.planSteps.map((s) => s.step).join("\n"));
  }
  const firstUser = detail.messages.find((m) => m.role === "user");
  if (firstUser?.text) parts.push(firstUser.text);
  return parts.join("\n\n");
}

/**
 * memo'd: only the OPEN thread's stream should re-render this pane. Four other
 * threads streaming in the sidebar used to re-render it every 700ms each
 * (issue #91) — hence `handoffSource` rather than the whole thread list.
 */
export const ThreadView = memo(function ThreadView({
  detail,
  revealMessageId = null,
  detailError = null,
  computer = null,
  onReconnectComputer,
  onComputerConnections,
  onRetryDetail,
  onLoadOlderMessages,
  onEnsureFullHistory,
  project,
  providers,
  agentProfiles = [],
  confirmColdResume = true,
  onDontAskColdResume,
  workflows,
  hasProjects,
  onAddProject,
  onStartRun,
  onSendInBackground,
  onRewindAndResubmit,
  onStartWorkflow,
  onRetryWorkflowAgent,
  onSaveWorkflow,
  onRemoveWorkflow,
  onExportWorkflow,
  workflowListError = null,
  onRetryWorkflows,
  onStopRun,
  onResumeQuotaWait,
  onTeleportBack,
  onResumeCrew,
  onSetQuotaWaitAutoResume,
  queuedPrompt = null,
  queuedItems: queuedItemsProp = null,
  queuedFiles: queuedFilesProp = null,
  queuedError = null,
  onCancelQueued,
  onRetryQueued,
  onSteerQueued,
  onEditQueued,
  restoreDraft = null,
  onRestoreDraftConsumed,
  onSetPermissionMode,
  onRespondPermission,
  workerApprovals,
  onRedirectPermission,
  onImplementPlan,
  onSavePlan,
  onClearQuestion,
  onAnswerSecret,
  onSetProvider,
  onToggleModelFavorite,
  onSetReasoningEffort,
  onApplyAgentProfile,
  onSetWebSearch,
  onSetFast,
  onSetUltracode,
  onSetPlanModel,
  onSetRoute,
  onSetAgent,
  onListAgents,
  onSetArchived,
  onSetCrossThreadInbound,
  onSetBrowserAccess,
  onRenameThread,
  onRegenerateTitle,
  onDuplicateThread,
  onExportReport,
  onExportReportMarkdown,
  onCreateThread,
  onRepeatSchedule,
  onDistillWorkflow,
  onDistillMemory,
  onSetNotes,
  onSetMessagePins,
  onStartSpec,
  onStopSpec,
  onReviewSpec,
  onDispatchSpec,
  onConvergeSpec,
  onSpecArtifact,
  onStartTeach,
  onStopTeach,
  onRequestTeachReview,
  onStartAsk,
  onStopAsk,
  onDismissBtw,
  onPromoteBtw,
  onSetFeltEstimate,
  onSetBudget,
  defaultWorktree = false,
  onDeleteThread,
  changesOpen,
  changesNonce,
  onCloseChanges,
  onViewChanges,
  terminalApi,
  onFixSuggestion,
  terminalReveal = null,
  filesApi,
  onPanesNeedRoom,
  runStats,
  onFetchTurnDiff,
  restoreCheckpoint,
  onFetchDiff,
  onFetchReviewContext,
  onFetchImageDiff,
  onSetReviewAccepted,
  onCommitChanges,
  onStagedPathsChange,
  onRevertFile,
  onRevertHunk,
  onSuggestCommitMessage,
  onListFiles,
  promptSnippets,
  mentionThreads,
  onPickDirectory,
  onListSnapWindows,
  onCaptureSnapWindow,
  onCaptureSnapWindowText,
  onListCliCommands,
  onResolvePaths,
  onOpenWorkspacePath,
  onLoadImage,
  onPickAttachments,
  onPickFolderAttachments,
  onSaveAttachmentImage,
  onLoadAttachmentImage,
  onDropAttachmentFiles,
  preview,
  mentions,
  onRevealVerifySettings,
  onListOpenIssuesForMention,
  onListDiscussionsForMention,
  onIssueDetailForMention,
  onDiscussionDetailForMention,
  simulator,
  simulatorStatus,
  devServerStatus,
  listLocalServers,
  onPush,
  onCreatePr,
  onPrProgress,
  onPrTemplate,
  onPrChecks,
  onPrStatus,
  onPrMerge,
  gitSyncInfo,
  gitFetch,
  onSetupWorktree,
  onMergeWorktree,
  onOpenCrewLead,
  onRemoveWorktree,
  listBaseBranches,
  onSetBaseBranch,
  onSetPendingWorktree,
  draftMachines,
  onMoveDraftToMachine,
  onSetupDraftMachine,
  onConnectComputer,
  previousWorktree,
  heroProjects,
  onMoveDraftToProject,
  onStartWithoutProject,
  agentsPanelOpen,
  onToggleAgentsPanel,
  conflictContext,
  onOpenWorktree,
  listEditors,
  onOpenWorktreeIn,
  onOpenCrewIntegration,
  workerCount = 0,
  onOpenWorkers,
  onRefreshWorkerSnapshot,
  onRunCommand,
  onRunShell,
  runError = null,
  onDismissRunError,
  onNewThread,
  onSettleThread,
  onFork,
  onStartSuggestion,
  onFileSuggestion,
  onDismissSuggestion,
  onResolveMcpProposal,
  onOpenAutomations,
  onIntegrateWorker,
  handoffSource = null,
  farLinks = null,
  taskGroup = null,
  taskTargets = EMPTY_TASK_TARGETS,
  onAddTaskRepo,
  onSelectThread,
  threadTitles,
  returnToView = null,
  onReturnToView,
  comparePeers = EMPTY_COMPARE_PEERS,
  onPeekThread,
  presentationHidden = false,
  presentationKey = "",
  onModelPickerOpen,
  onProviderSignIn,
  loadProviderLimits,
  quotaDemo = false,
}: ThreadViewProps) {
  useEffect(preloadPanesWhenIdle, []);
  const presentationHiddenRef = useRef(presentationHidden);
  presentationHiddenRef.current = presentationHidden;
  const bodyRef = useRef<HTMLDivElement>(null);
  const dropHostRef = useRef<HTMLElement>(null);
  const [fileDrag, setFileDrag] = useState(false);
  const stickToBottom = useRef(true);
  /**
   * Thread switch (#83 loading gap) and a new permission card both remount
   * or grow the transcript, then Chrome fires a delayed scroll that is not
   * a user scroll-up. Keep pinning until a pin actually moves scrollTop
   * onto the bottom; a leftover scroll must not clear stickToBottom (#607).
   */
  const forceStick = useRef(false);
  const prevThreadId = useRef<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [budgetOpen, setBudgetOpen] = useState(false);
  useEffect(() => setBudgetOpen(false), [detail?.thread.id]);
  const detailsRef = useRef<HTMLDivElement>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");
  const renamingRef = useRef(false);
  const {
    editingQueued,
    setEditingQueued,
    queuedEditDraft,
    setQueuedEditDraft,
    queuedEditSaving,
    queuedEditError,
    setQueuedEditError,
    queuedWritePending,
    queuedWriteError,
    queuedItems,
    queuedFiles,
    writeQueuedItems,
    closeQueuedEdit,
    saveQueuedEdit,
  } = useQueuedEdit({
    detail,
    queuedPrompt,
    queuedItemsProp,
    queuedFilesProp,
    onEditQueued,
    onCancelQueued,
  });
  // Reorder/remove write index orders so files move with their item (#1512).
  const queuedOrder = queuedItems.map((_, j) => j);
  // Alt+↑ from the composer (#1762): same editor the queued strip's own
  // Edit button opens, on the LAST item.
  const handleEditLastQueued = useCallback(() => {
    if (!onEditQueued || queuedItems.length === 0) return;
    const i = queuedItems.length - 1;
    setQueuedEditDraft(queuedItems[i]!);
    setEditingQueued(i);
  }, [onEditQueued, queuedItems, setQueuedEditDraft, setEditingQueued]);
  const [notesOpen, setNotesOpen] = useState(false);
  const [notesDraft, setNotesDraft] = useState("");
  const [notesError, setNotesError] = useState<string | null>(null);
  const [notesSaving, setNotesSaving] = useState(false);
  const notesOpenRef = useRef(false);
  const notesDraftRef = useRef("");
  notesDraftRef.current = notesDraft;
  /** Thread ids with an in-flight setNotes write. */
  const notesSavingIdsRef = useRef(new Set<string>());
  /** Thread the open panel belongs to, plus the last confirmed saved value. */
  const notesSourceRef = useRef<{ id: string; saved: string } | null>(null);
  /** Failed (or in-flight outgoing) drafts keyed by thread id (#935). */
  const notesFailedRef = useRef<Record<string, { draft: string; error: string }>>(
    {},
  );
  const [pinDraft, setPinDraft] = useState<ThreadMessagePin[] | null>(null);
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinSaving, setPinSaving] = useState(false);
  const [pinLabelId, setPinLabelId] = useState<string | null>(null);
  const [pinLabelDraft, setPinLabelDraft] = useState("");
  // Shared reveal target for pinned messages and reply-source navigation.
  const [jumpMessageId, setJumpMessageId] = useState<string | null>(null);
  /** `/jump` filter text; null while the prompt outline is closed (#487). */
  const [jumpQuery, setJumpQuery] = useState<string | null>(null);
  /** Rail jump still waiting for its prompt to mount and land on top. */
  const [topJump, setTopJump] = useState<{ id: string } | null>(null);
  const pinDraftRef = useRef<ThreadMessagePin[] | null>(null);
  pinDraftRef.current = pinDraft;
  const pinWriteGenRef = useRef<Record<string, number>>({});
  const pinInFlightRef = useRef<Record<string, number>>({});
  const pinFailedRef = useRef<
    Record<string, { pins: ThreadMessagePin[]; error: string }>
  >({});
  const pinPendingRef = useRef<Record<string, ThreadMessagePin[]>>({});
  const currentThreadIdRef = useRef<string | null>(detail?.thread.id ?? null);
  currentThreadIdRef.current = detail?.thread.id ?? null;
  /**
   * Provenance chip dismissed for this open (not persisted). Reset when the
   * open thread changes.
   */
  const [handoffBannerDismissed, setHandoffBannerDismissed] = useState(false);
  /** Recap latched from threads.get (#239); pushes drop detail.recap. */
  const [shownRecap, setShownRecap] = useState<ThreadRecap | null>(null);
  const [runStatList, setRunStatList] = useState<RunStatInfo[]>([]);
  const [openTurnSha, setOpenTurnSha] = useState<string | null>(null);
  // One split/unified choice for the turn panel and the Git pane (#1493).
  const turnDiffMode: DiffViewMode = useDiffSplit() ? "split" : "unified";
  // Stable prop for TurnDiffPanel (memoized, #1787): setDiffSplit is already
  // a module-level function, so this closure never needs to change.
  const handleTurnDiffModeChange = useCallback(
    (m: DiffViewMode) => setDiffSplit(m === "split"),
    [],
  );
  const openThreadId = detail?.thread.id ?? null;
  useEffect(() => {
    setOpenTurnSha(null);
  }, [openThreadId]);
  const [restoreConfirm, setRestoreConfirm] = useState<ReviewBar | null>(null);
  const [restorePending, setRestorePending] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const reviewUndoDialogRef = useRef<HTMLDivElement>(null);
  const [rewindConfirm, setRewindConfirm] = useState<{
    messageId: string;
    prompt: string;
  } | null>(null);
  const rewindDialogRef = useRef<HTMLDivElement>(null);
  const [rewindRestoreFiles, setRewindRestoreFiles] = useState(false);
  const [rewindPending, setRewindPending] = useState(false);
  /** Header context breakdown; `/context` pins this open. */
  const [contextOpen, setContextOpen] = useState(false);
  /** Provider account quotas; `/usage` opens this even with no ring. */
  const [quotaOpen, setQuotaOpen] = useState(false);
  /** Runs collapsed by the user; everything else stays open. */
  const [collapsedRuns, setCollapsedRuns] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  /** Settled Focus turns the user opened; live turns stay open without this. */
  const [expandedFocusTurns, setExpandedFocusTurns] = useState<
    ReadonlySet<string>
  >(() => new Set<string>());
  const [focusThreadId, setFocusThreadId] = useState<string | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  /** Bumps after a successful push so the sync pill refetches. */
  const [syncRefreshNonce, setSyncRefreshNonce] = useState(0);
  /** Brief inline confirmation after copying the thread id, `/copy`, or exporting a report. */
  const [copied, setCopied] = useState<
    | "id"
    | "link"
    | "path"
    | "conversation"
    | "branch"
    | "copy-failed"
    | "reply"
    | "report"
    | "report-failed"
    | "report-md"
    | "report-md-failed"
    | null
  >(null);
  /** Header quick action currently in flight (issue #153). */
  const [commandRunningId, setCommandRunningId] = useState<string | null>(null);
  const [commandError, setCommandError] = useState<string | null>(null);
  /** solenta.json command waiting on the approval card (#1506). */
  const [approveCommandId, setApproveCommandId] = useState<string | null>(null);
  /** Image opened in the lightbox; null when closed. */
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(
    null,
  );
  const [cliAgents, setCliAgents] = useState<CliAgentInfo[]>([]);
  const copyFlashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const threadId = detail?.thread.id ?? null;
  const find = useTranscriptFind(detail, threadId, onEnsureFullHistory);
  const [revealPlan, setRevealPlan] = useState(false);
  if (threadId !== focusThreadId) {
    setFocusThreadId(threadId);
    setExpandedFocusTurns(new Set());
    setRevealPlan(false);
  }

  useEffect(() => {
    setCommandRunningId(null);
    setCommandError(null);
    setExpandedGroups(new Set());
    setQuotaOpen(false);
    setContextOpen(false);
  }, [threadId]);

  const cliCommands = useCliCommands({
    onListCliCommands,
    project,
    threadId,
    detail,
  });

  const agentProvider = detail?.thread.provider;
  const agentCwd = detail?.thread.worktreePath || project?.path || null;
  useEffect(() => {
    if (!onListAgents || !agentProvider) {
      setCliAgents([]);
      return;
    }
    let cancelled = false;
    onListAgents({ provider: agentProvider, projectPath: agentCwd })
      .then((rows) => {
        if (!cancelled) setCliAgents(rows);
      })
      .catch(() => {
        if (!cancelled) setCliAgents([]);
      });
    return () => {
      cancelled = true;
    };
  }, [onListAgents, agentProvider, agentCwd, threadId]);
  const [incomingHandoff, setIncomingHandoff] = useState<{
    threadId: string;
    items: AttachmentInfo[];
  } | null>(null);
  // #1206: bump during render so A→B→A cannot revive a save that
  // resolves between the new render and the reset effect.
  const screenshotHandoffGen = useRef(0);
  const screenshotHandoffThreadId = useRef(threadId);
  if (screenshotHandoffThreadId.current !== threadId) {
    screenshotHandoffThreadId.current = threadId;
    screenshotHandoffGen.current += 1;
  }
  const [replyByThread, setReplyByThread] = useState<
    Record<string, ReplyTarget>
  >({});
  const replyTo = threadId ? (replyByThread[threadId] ?? null) : null;
  const replySourceGone = replyTo
    ? replySourceUnavailable(
        replyTo,
        detail?.messages.find((m) => m.id === replyTo.messageId),
      )
    : false;
  const [snapOpen, setSnapOpen] = useState(false);
  const snapDialogRef = useRef<HTMLDivElement>(null);
  const [snapWindows, setSnapWindows] = useState<
    Array<{ id: string; name: string }>
  >([]);
  const [snapError, setSnapError] = useState<string | null>(null);
  /** Why the last capture came without window text (#1531); shown in the picker. */
  const [snapNote, setSnapNote] = useState<string | null>(null);
  const [snapBusy, setSnapBusy] = useState(false);
  const [layoutThreadId, setLayoutThreadId] = useState<string | null>(threadId);
  const [layout, setLayout] = useState<LayoutNode>(() =>
    hydratePaneLayout(threadId, { openDiff: changesOpen }).layout,
  );
  const [focusedId, setFocusedId] = useState(
    () => hydratePaneLayout(threadId, { openDiff: changesOpen }).focusId,
  );
  if (threadId !== layoutThreadId) {
    const hydrated = hydratePaneLayout(threadId);
    setLayoutThreadId(threadId);
    setLayout(hydrated.layout);
    setFocusedId(hydrated.focusId);
  }
  const browserPaneOpen = hasPaneType(layout, "browser");
  const wasBrowserPaneOpen = useRef(browserPaneOpen);
  if (wasBrowserPaneOpen.current && !browserPaneOpen) {
    screenshotHandoffGen.current += 1;
  }
  wasBrowserPaneOpen.current = browserPaneOpen;

  const sessionImages = useMemo(
    () => sessionImagePathsFromMessages(detail?.messages ?? []),
    [detail?.messages],
  );

  const resolvePathMap = useCallback(
    async (paths: string[]) => {
      const rows = onResolvePaths
        ? await onResolvePaths(paths)
        : paths.map((p) => ({ path: p, abs: null as string | null }));
      const map: Record<string, string | null> = {};
      for (const r of rows) map[r.path] = r.abs;
      for (const p of paths) {
        if (!map[p] && sessionImages[p]) map[p] = sessionImages[p];
      }
      return map;
    },
    [onResolvePaths, sessionImages],
  );

  const threadLinks = useMemo(() => {
    // project.slug is "owner/repo" when derived from a git remote, a plain
    // folder name otherwise (#1771) — the "/" is how a GitHub ref knows it
    // has a real repo to resolve bare `#123` against.
    const repoSlug = project?.slug && project.slug.includes("/") ? project.slug : null;
    const projectPath = project?.path ?? null;
    if (!threadTitles && !onSelectThread && !repoSlug && !projectPath) return null;
    return {
      titles: threadTitles ?? {},
      open: onSelectThread ?? (() => {}),
      repoSlug,
      projectPath,
    };
  }, [threadTitles, onSelectThread, project]);

  const handleOpenWorkspacePath = useCallback(
    (abs: string, opts?: { reveal?: boolean; line?: number; col?: number }) => {
      void onOpenWorkspacePath?.(abs, opts);
    },
    [onOpenWorkspacePath],
  );

  const runningAgents = useMemo(() => {
    if (!detail?.workflow) return 0;
    return detail.workflow.phases.reduce(
      (n, phase) =>
        n + phase.agents.filter((a) => a.status === "running").length,
      0,
    );
  }, [detail]);

  const configurations = useMemo(
    () => transcriptConfigurations(detail?.messages ?? []),
    [detail?.messages],
  );

  const timeline = useMemo(() => {
    if (!detail) return [];
    return buildTimeline(
      detail.messages,
      detail.workLog,
      detail.artifacts ?? [],
    );
  }, [detail]);

  /**
   * One integer: index of the first mounted timeline entry. Thread switches
   * reset to the tail window. Appends while stuck to the bottom advance it so
   * the mounted tail stays bounded (#1475); scrolled up, it stays put so the
   * content being read does not move. Show earlier / revealMessageId only
   * move it down.
   */
  const [windowThreadId, setWindowThreadId] = useState(threadId);
  const [windowStart, setWindowStart] = useState(() =>
    tailWindowStart(timeline),
  );
  const revealTargetId = revealMessageId ?? jumpMessageId;
  const revealIndex = useMemo(() => {
    if (!revealTargetId) return -1;
    return timeline.findIndex(
      (entry) =>
        entry.kind === "message" && entry.message.id === revealTargetId,
    );
  }, [timeline, revealTargetId]);

  /**
   * A reveal target (⌘K hit, pinned jump) can name a message older than the
   * loaded page (#1786): fetch the whole transcript once rather than
   * silently failing to scroll there.
   */
  useEffect(() => {
    if (!revealTargetId || revealIndex >= 0) return;
    if (!detail || detail.thread.id !== threadId || !detail.hasOlderMessages) {
      return;
    }
    onEnsureFullHistory?.(threadId);
  }, [revealTargetId, revealIndex, detail, threadId, onEnsureFullHistory]);

  const windowAt = clampWindowStart(
    ensureVisibleStart(
      threadId !== windowThreadId
        ? tailWindowStart(timeline)
        : stickToBottom.current
          ? Math.max(windowStart, tailWindowStart(timeline))
          : windowStart,
      revealIndex,
    ),
    timeline,
  );
  if (threadId !== windowThreadId) {
    setWindowThreadId(threadId);
    setWindowStart(windowAt);
    setJumpMessageId(null);
    setJumpQuery(null);
    setTopJump(null);
  } else if (windowAt !== windowStart) {
    setWindowStart(windowAt);
  }

  /**
   * Tail first (#1475): the first render of a thread mounts only the last
   * FIRST_PAINT_CHAR_BUDGET of message text, so the switch frame parses what
   * is on screen, not long answers far above it. The rest of the window
   * mounts in a transition after paint; useStickToBottom keeps it pinned
   * (#607). `start` is what is mounted, `windowAt` the window itself.
   */
  const fullWindowThread = useRef<string | null>(null);
  const [, setFullWindowTick] = useState(0);
  let start = windowAt;
  if (
    fullWindowThread.current !== threadId &&
    detail?.thread.id === threadId
  ) {
    const tail =
      revealIndex >= 0
        ? windowAt
        : Math.max(
            windowAt,
            tailWindowStart(timeline, TRANSCRIPT_WINDOW, FIRST_PAINT_CHAR_BUDGET),
          );
    if (tail === windowAt) fullWindowThread.current = threadId;
    else start = tail;
  }
  const tailOnly = start !== windowAt;
  const deferred = useRef({ timeline, from: windowAt, to: start });
  deferred.current = { timeline, from: windowAt, to: start };
  // Once per tail-only phase: streaming pushes re-render this view ~5/s, and
  // re-running would force a layout read per push (#1482) and restart the
  // idle chain.
  useLayoutEffect(() => {
    if (!tailOnly) return;
    const showAll = () => {
      fullWindowThread.current = threadId;
      setFullWindowTick((n) => n + 1);
    };
    const el = bodyRef.current;
    // A tail that doesn't fill the pane would grow visibly: mount it all now,
    // before paint.
    if (!el || el.scrollHeight <= el.clientHeight) {
      showAll();
      return;
    }
    // Parse the deferred answers one per idle slot, so a 35 KB answer's
    // ~20 ms parse never shares a frame with the mount, then mount them all
    // from the cache.
    const { timeline: entries, from, to } = deferred.current;
    const texts: string[] = [];
    for (let i = from; i < to; i++) {
      const entry = entries[i];
      if (entry?.kind === "message" && entry.message.role === "assistant") {
        texts.push(entry.message.text);
      }
    }
    // The timeout keeps a busy renderer (a stream elsewhere) from starving it.
    const idle = (cb: () => void) =>
      window.requestIdleCallback
        ? window.requestIdleCallback(cb, { timeout: 100 })
        : setTimeout(cb, 0);
    let live = true;
    const step = () => {
      if (!live) return;
      let text = texts.pop();
      while (text !== undefined && isParsed(text)) text = texts.pop();
      if (text === undefined) {
        startTransition(showAll);
        return;
      }
      preparseMarkdown(text);
      idle(step);
    };
    idle(step);
    return () => {
      live = false;
    };
  }, [tailOnly, threadId]);

  const visibleTimeline = start === 0 ? timeline : timeline.slice(start);
  const hiddenCount = start;
  /** "Load older messages" button in flight (#1786); resets on thread switch. */
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);
  useEffect(() => {
    setLoadingOlderMessages(false);
  }, [threadId]);
  const transcriptView = useTranscriptViewMode();
  const verboseTools = transcriptView === "verbose";
  const chatWidth = useChatWidth();
  const summaryMode = transcriptView === "summary";
  const isWorking = detail?.thread.status === "working";
  // Named background jobs (#1775): only while the turn is live, so a run
  // that ends never leaves a stale "still running" row behind.
  const backgroundJobs = useMemo(() => {
    if (!isWorking || !detail) return [];
    return deriveBackgroundJobs(
      detail.messages,
      detail.thread.subagents,
      detail.workflow,
      detail.thread.runStartedAt,
    );
  }, [isWorking, detail]);
  const [bgJobsExpanded, setBgJobsExpanded] = useState(false);
  /** Queued items can be steered into the live turn only where the CLI takes stdin. */
  const canSteerQueued = Boolean(
    onSteerQueued &&
      isWorking &&
      providers.find((p) => p.id === detail?.thread.provider)?.supportsSteer,
  );
  /** Queued item being dragged to a new slot (#1501). */
  const [queuedDrag, setQueuedDrag] = useState<number | null>(null);
  const displayTimeline = useMemo(() => {
    if (summaryMode) {
      // Focus folds replace tool groups: keep groupable messages as plain
      // message entries so the per-turn fold in the message branch can hide
      // and re-expand them (#461). collapseTimeline would swallow them into
      // ToolGroupRow, which has no focus handling.
      const entries: DisplayEntry[] = [];
      for (const entry of visibleTimeline) {
        if (entry.kind === "worklog") continue;
        entries.push(
          entry.kind === "message"
            ? {
                kind: "message",
                message: entry.message,
                timestamp: entry.timestamp,
              }
            : entry,
        );
      }
      return entries;
    }
    return collapseTimeline(visibleTimeline, {
      working: detail?.thread.status === "working",
    });
  }, [visibleTimeline, detail?.thread.status, summaryMode]);

  // Back-to-back user messages (#1789): burst position per message id, over
  // the same row list just built above.
  const userBursts = useMemo(
    () => userMessageBursts(displayTimeline),
    [displayTimeline],
  );

  /**
   * Stream-in gating: an entry plays its entrance animation only when it is
   * a genuinely new tail append. Thread switches seed the whole visible
   * timeline; prepends (Show earlier / revealMessageId) seed the newly
   * included slice — both before children mount, so neither animates.
   * Run-collapse remounts are covered because keys stay in the set.
   */
  const seenEntryKeys = useRef<Set<string>>(new Set());
  const seenEntryThread = useRef<string | null>(null);
  const prevTimelineStart = useRef(start);
  const timelineKey = (entry: TimelineEntry) => {
    if (entry.kind === "message") return entry.message.id;
    if (entry.kind === "artifacts") return `artifacts:${entry.key}`;
    return `worklog-${entry.runId}`;
  };
  if (threadId !== seenEntryThread.current) {
    seenEntryThread.current = threadId;
    seenEntryKeys.current = new Set([
      ...visibleTimeline.map(timelineKey),
      ...displayTimeline
        .filter((entry) => entry.kind === "group")
        .map((entry) => `group:${entry.group.id}`),
    ]);
  } else if (start < prevTimelineStart.current) {
    for (let i = start; i < prevTimelineStart.current; i++) {
      const entry = timeline[i];
      if (entry) seenEntryKeys.current.add(timelineKey(entry));
    }
    // A tool run cut by the old start re-keys once its head mounts.
    for (const entry of displayTimeline) {
      if (entry.kind === "group") {
        seenEntryKeys.current.add(`group:${entry.group.id}`);
      }
    }
  }
  prevTimelineStart.current = start;
  useLayoutEffect(() => {
    for (const entry of visibleTimeline) {
      seenEntryKeys.current.add(timelineKey(entry));
    }
    for (const entry of displayTimeline) {
      if (entry.kind === "group") {
        seenEntryKeys.current.add(`group:${entry.group.id}`);
      }
    }
  });

  useLayoutEffect(() => {
    if (!revealTargetId) return;
    const root = bodyRef.current;
    if (!root) return;
    const el = Array.from(root.querySelectorAll("[data-msg]")).find(
      (node) => node.getAttribute("data-msg") === revealTargetId,
    );
    el?.scrollIntoView({ block: "nearest" });
  }, [revealTargetId, start]);

  const {
    hiddenFocusActivity,
    focusTurnByFirstId,
    durationByRunId,
    headerByMessageId,
    provenanceById,
    latestRunningToolId,
    latestThinkingId,
    streamingMessageId,
    stalledAt,
    workingLabel,
  } = useTranscriptAnnotations({
    detail,
    timeline,
    summaryMode,
    isWorking,
    expandedFocusTurns,
    runningAgents,
  });
  useEffect(() => {
    if (!find.open || !find.current) return;
    stickToBottom.current = false;
    forceStick.current = false;
    revealTranscriptHit(find.current, detail, displayTimeline, {
      setJumpMessageId,
      setRevealPlan,
      setCollapsedRuns,
      setExpandedGroups,
      expandFocusFor: (messageId) => {
        for (const turn of focusTurnByFirstId.values()) {
          if (
            turn.firstActivityId !== messageId &&
            !turn.activityIds.includes(messageId)
          ) {
            continue;
          }
          setExpandedFocusTurns((prev) => {
            if (prev.has(turn.key)) return prev;
            const next = new Set(prev);
            next.add(turn.key);
            return next;
          });
        }
      },
    });
  }, [find.open, find.current, detail, displayTimeline, focusTurnByFirstId]);

  useScrollFindHit(bodyRef, find.open, find.current, [
    start,
    displayTimeline,
    expandedGroups,
    collapsedRuns,
    expandedFocusTurns,
    revealPlan,
  ]);

  const isArchived = Boolean(detail?.thread.archived);
  const emptyMessages = detail != null && detail.messages.length === 0;

  // Stable references for ChangesPanel (memoized, #1787): these used to be
  // recreated as inline closures on every ThreadView render, which defeated
  // the memo on every streamed token even though neither actually depends
  // on anything that changes mid-stream.
  const canCommitAndPr =
    Boolean(onCreatePr) &&
    Boolean(detail?.thread.worktreePath) &&
    !project?.remoteHost &&
    !isArchived;
  // Committing/Pushing/Creating PR/Linking progress for the Changes panel's
  // Commit & PR button (issue #1803): one in-flight request at a time, kept
  // around after it settles so a failed step stays visible for retry.
  const [commitAndPrSteps, setCommitAndPrSteps] = useState<PrSteps | null>(null);
  const commitAndPrRequestId = useRef<string | null>(null);
  useEffect(() => {
    if (!onPrProgress) return;
    return onPrProgress((push) => {
      if (push.requestId !== commitAndPrRequestId.current) return;
      setCommitAndPrSteps((prev) => applyPrStep(prev ?? initialPrSteps(), push));
    });
  }, [onPrProgress]);
  const handleCommitAndPr = useCallback(async () => {
    if (!detail || !onCreatePr) return;
    const text = await coderGit()
      ?.suggestPrText({ threadId: detail.thread.id })
      .catch(() => null);
    const requestId = newPrRequestId();
    commitAndPrRequestId.current = requestId;
    setCommitAndPrSteps(initialPrSteps());
    return onCreatePr({
      title: text?.title || detail.thread.title,
      body: text?.body,
      requestId,
    });
  }, [onCreatePr, detail?.thread.id, detail?.thread.title]);
  const handleDiffComment = useCallback(
    (comment: ReviewComment) => {
      if (!detail) return;
      setReviewComments(detail.thread.id, (prev) => [...prev, comment]);
    },
    [detail?.thread.id],
  );

  /** Header context ring; null hides it (unknown window or no measured turn). */
  const ring = useMemo(() => {
    if (!detail) return null;
    const modelId = detail.usage?.model ?? detail.thread.model;
    const used = detail.usage?.contextTokens ?? null;
    const view = contextRing({
      used,
      claude: detail.thread.provider === "claude",
      compaction: detail.thread.provider === "claude"
        ? detail.usage?.contextCompaction
        : undefined,
      window: threadContextWindow(
        detail.usage?.contextWindow,
        providers,
        detail.thread.provider,
        modelId,
      ),
    });
    if (!view || used == null) return null;
    return {
      view,
      used,
      segments: contextBreakdown({
        messages: detail.messages,
        measured: used,
      }),
    };
  }, [detail, providers]);
  /**
   * Window for the oversized-send guard (#1797): same lookup as `ring`, but
   * kept even when there is no measured usage yet (a fresh thread still has
   * a documented window and 0 used, which `ring` would hide as a dead zero).
   */
  const composerContextWindow = useMemo(() => {
    if (!detail) return null;
    const modelId = detail.usage?.model ?? detail.thread.model;
    return threadContextWindow(
      detail.usage?.contextWindow,
      providers,
      detail.thread.provider,
      modelId,
    );
  }, [detail, providers]);
  const showUsageLimitsStrip = useUsageLimitsStripEnabled();
  const handleForkFresh = useCallback(() => {
    if (isWorking || !onFork) return;
    void onFork();
  }, [isWorking, onFork]);
  const handleForkFrom = useMemo(
    () =>
      onFork
        ? (messageId: string) => {
            void onFork({ messageId });
          }
        : undefined,
    [onFork],
  );
  // Provider-native compaction needs a live session; otherwise /compact
  // falls back to the fresh-context fork.
  const nativeCompact =
    Boolean(detail?.thread.sessionId) &&
    NATIVE_COMPACT_PROVIDERS.includes(detail?.thread.provider ?? "");
  const handleCompact = useCallback(() => {
    if (isWorking) return;
    if (nativeCompact) void onStartRun("/compact");
    else handleForkFresh();
  }, [isWorking, nativeCompact, onStartRun, handleForkFresh]);
  const hasTimeline = timeline.length > 0;
  const hasWorktree = Boolean(detail?.thread.worktreePath);
  const { headerBehind, detailsGit, landed } = useHeaderGitStatus({
    detail,
    detailsOpen,
    gitSyncInfo,
    onFetchDiff,
    syncRefreshNonce,
  });
  const worktree = useWorktreeChrome({
    landed,
    thread:
      onSetupWorktree && onMergeWorktree && onRemoveWorktree
        ? (detail?.thread ?? null)
        : null,
    project,
    isWorking,
    onSetupWorktree: onSetupWorktree ?? (async () => {}),
    onMergeWorktree: onMergeWorktree ?? (async () => {}),
    onOpenCrewLead,
    onRemoveWorktree: onRemoveWorktree ?? (async () => {}),
    onStartRun,
    conflictContext,
    onOpenWorktree: onOpenWorktree
      ? () => {
          void onOpenWorktree();
        }
      : null,
    listBaseBranches:
      listBaseBranches && project
        ? () => listBaseBranches(project.id)
        : undefined,
    onSetBaseBranch:
      onSetBaseBranch && detail?.thread
        ? (baseBranch) =>
            Promise.resolve(onSetBaseBranch(detail.thread.id, baseBranch))
        : undefined,
    onOpenCrewIntegration,
    listEditors,
    onOpenWorktreeIn: onOpenWorktreeIn
      ? (editor) => {
          void onOpenWorktreeIn(editor);
        }
      : undefined,
    onRefreshWorkerSnapshot:
      onRefreshWorkerSnapshot && detail?.thread
        ? () =>
            Promise.resolve(onRefreshWorkerSnapshot(detail.thread.id))
        : undefined,
  });

  const {
    retrySend,
    retryEventId,
    workflowRetryAgentId,
    overflowEventId,
    upgradeEventId,
    writerLockEventId,
    retryTitle,
  } = useRetryAnchors(detail);
  const handleRetry = useCallback(() => {
    if (isWorking) return;
    if (workflowRetryAgentId) {
      if (onRetryWorkflowAgent) void onRetryWorkflowAgent(workflowRetryAgentId);
      return;
    }
    if (!retrySend) return;
    void onStartRun(
      retrySend.text,
      undefined,
      retrySend.attachments,
      {
        fromQueue: true,
        ...(retrySend.fromNotice ? { fromNotice: true } : {}),
      },
    );
  }, [
    retrySend,
    isWorking,
    onStartRun,
    workflowRetryAgentId,
    onRetryWorkflowAgent,
  ]);

  const handleUpgradeCli = useCallback(() => {
    void navigator.clipboard?.writeText("codex update");
  }, []);

  const handleRequestResubmit = useCallback(
    (messageId: string, prompt: string) => {
      if (!onRewindAndResubmit || isWorking || rewindPending) return;
      setRewindRestoreFiles(false);
      setRewindConfirm({ messageId, prompt });
    },
    [onRewindAndResubmit, isWorking, rewindPending],
  );

  const handleRewindConfirm = useCallback(async () => {
    const pending = rewindConfirm;
    if (!pending || !onRewindAndResubmit || rewindPending || isWorking) return;
    setRewindPending(true);
    try {
      // Carry the original attachments, like Retry turn does: editing the
      // words of a message must not silently drop the images it came with.
      const source = detail?.messages.find((m) => m.id === pending.messageId);
      await onRewindAndResubmit(
        pending.messageId,
        pending.prompt,
        rewindRestoreFiles || undefined,
        source?.attachments,
      );
      setRewindConfirm(null);
    } catch {
      // Parent surfaces rejections via the runError banner. Keep the
      // editor and confirm so a rejected start is not a committed rewind
      // (#1202): retry or cancel from here.
    } finally {
      setRewindPending(false);
    }
  }, [
    rewindConfirm,
    onRewindAndResubmit,
    rewindPending,
    isWorking,
    rewindRestoreFiles,
    detail,
  ]);

  const handleRewindCancel = useCallback(() => {
    if (rewindPending) return;
    setRewindConfirm(null);
    setRewindRestoreFiles(false);
  }, [rewindPending]);

  useEscapeClose(Boolean(rewindConfirm) && !rewindPending, handleRewindCancel);
  useModalFocus(Boolean(rewindConfirm), rewindDialogRef);

  const handleSlashRewind = useCallback(() => {
    if (isWorking || rewindPending) return;
    const bars = detail
      ? mapReviewBars({
          messages: detail.messages,
          stats: runStatList,
          threadStatus: detail.thread.status,
        })
      : [];
    for (let i = bars.length - 1; i >= 0; i--) {
      const bar = bars[i];
      if (bar?.undoSha && restoreCheckpoint) {
        setRestoreError(null);
        setRestoreConfirm(bar);
        return;
      }
    }
    const lastUser = detail ? lastUserMessage(detail.messages) : null;
    if (lastUser && onRewindAndResubmit) {
      handleRequestResubmit(lastUser.id, lastUser.text);
    }
  }, [
    isWorking,
    rewindPending,
    detail,
    runStatList,
    restoreCheckpoint,
    onRewindAndResubmit,
    handleRequestResubmit,
  ]);

  const handleSlashClear = useCallback(async () => {
    if (isWorking) return;
    await onSettleThread?.();
    onNewThread?.();
  }, [isWorking, onSettleThread, onNewThread]);

  const flashCopied = useCallback((what: NonNullable<typeof copied>) => {
    setCopied(what);
    if (copyFlashTimer.current != null) {
      clearTimeout(copyFlashTimer.current);
    }
    copyFlashTimer.current = setTimeout(() => {
      setCopied(null);
      copyFlashTimer.current = null;
    }, COPY_FLASH_MS);
  }, []);

  // `/copy` (#493): the latest finished assistant reply, as Markdown source.
  // A still-streaming reply is skipped; no reply at all is a no-op.
  const handleCopyLastReply = useCallback(() => {
    const reply = [...(detail?.messages ?? [])].reverse().find(
      (m) =>
        m.role === "assistant" &&
        !m.thinking &&
        m.id !== streamingMessageId &&
        m.text.trim() !== "",
    );
    if (!reply) return;
    void navigator.clipboard
      ?.writeText(reply.text)
      .then(() => flashCopied("reply"), () => {});
  }, [detail?.messages, streamingMessageId, flashCopied]);

  const handleSlashAction = useCallback(
    (action: SlashAction) => {
      if (action === "copy") {
        handleCopyLastReply();
        return;
      }
      if (action === "usage") {
        setContextOpen(false);
        setQuotaOpen(true);
        return;
      }
      if (action === "context") {
        setQuotaOpen(false);
        if (ring) setContextOpen(true);
        return;
      }
      if (action === "compact") {
        handleCompact();
        return;
      }
      if (action === "fork") {
        handleForkFresh();
        return;
      }
      if (action === "rewind") {
        handleSlashRewind();
        return;
      }
      if (action === "new") {
        onNewThread?.();
        return;
      }
      if (action === "review") {
        onViewChanges?.();
        return;
      }
      if (action === "clear") {
        void handleSlashClear();
      }
    },
    [
      handleCopyLastReply,
      ring,
      handleCompact,
      handleForkFresh,
      handleSlashRewind,
      onNewThread,
      handleSlashClear,
      onViewChanges,
    ],
  );

  // A plain tool-permission card (not a question, not a plan approval) open
  // while the composer is used to type a normal message (#1762): sending
  // redirects the agent instead of queuing behind, or steering past, the
  // card it is blocked on.
  const pendingPlainPermission =
    detail?.pendingPermission &&
    !detail.pendingPermission.inputRequest &&
    !detail.pendingPermission.questions?.length &&
    !detail.pendingPermission.plan
      ? detail.pendingPermission
      : null;

  const handleComposerSend = useCallback(
    (
      prompt: string,
      messageAttachments?: AttachmentInfo[],
      opts?: { steer?: boolean },
    ) => {
      if (
        pendingPlainPermission &&
        onRedirectPermission &&
        !parseBtwCommand(prompt)
      ) {
        return onRedirectPermission(
          pendingPlainPermission.requestId,
          prompt,
          messageAttachments,
        );
      }
      return onStartRun(prompt, undefined, messageAttachments, opts);
    },
    [onStartRun, onRedirectPermission, pendingPlainPermission],
  );

  // Question/approval cards grabbing the view mid-type (#1789): whichever
  // card the render below would show right now (same precedence: a live
  // permission prompt wins over a persisted question). `pendingPlainPermission`
  // above is untouched by this — it reads the raw data, so a card held back
  // here still counts as "open" for the #1762 redirect.
  const activeCard = detail?.pendingPermission
    ? {
        key: detail.pendingPermission.requestId,
        kind: detail.pendingPermission.plan
          ? ("plan" as const)
          : detail.pendingPermission.inputRequest ||
              detail.pendingPermission.questions?.length
            ? ("question" as const)
            : ("permission" as const),
      }
    : detail?.thread.pendingQuestion
      ? { key: detail.thread.pendingQuestion.id, kind: "question" as const }
      : null;

  /** Last keystroke / focus / emptiness, kept fresh by Composer (issue #1789). */
  const composerActivityRef = useRef({ focused: false, empty: true, typedAt: 0 });
  const lastCardKeyRef = useRef<string | null>(null);
  const deferTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Mirrors deferredCardKey so handleComposerActivity (a native focus/blur
  // listener, outside React's event system) can check "is anything even
  // deferred right now" WITHOUT calling setState — a no-op setState still
  // trips the act() warning. Every write below updates both together.
  const deferredKeyRef = useRef<string | null>(null);
  const [deferredCardKey, setDeferredCardKeyState] = useState<string | null>(
    null,
  );
  const setDeferredCardKey = useCallback((key: string | null) => {
    if (deferredKeyRef.current === key) return;
    deferredKeyRef.current = key;
    setDeferredCardKeyState(key);
  }, []);

  const armDeferTimer = useCallback(() => {
    if (deferTimerRef.current) clearTimeout(deferTimerRef.current);
    const elapsed = Date.now() - composerActivityRef.current.typedAt;
    const wait = Math.max(0, COMPOSER_TYPING_IDLE_MS - elapsed);
    deferTimerRef.current = setTimeout(() => {
      deferTimerRef.current = null;
      setDeferredCardKey(null);
    }, wait);
  }, [setDeferredCardKey]);

  /** Click on the compact notice (or losing the conditions that earned the
   * deferral): show the real card right away. */
  const revealDeferredCard = useCallback(() => {
    if (deferTimerRef.current) {
      clearTimeout(deferTimerRef.current);
      deferTimerRef.current = null;
    }
    setDeferredCardKey(null);
  }, [setDeferredCardKey]);

  const handleComposerActivity = useCallback(
    (info: { typed: boolean; focused: boolean; empty: boolean }) => {
      composerActivityRef.current.focused = info.focused;
      composerActivityRef.current.empty = info.empty;
      if (info.typed) composerActivityRef.current.typedAt = Date.now();
      // Nothing is deferred: every keystroke/focus/blur in the whole app
      // would otherwise reach here for nothing.
      if (!deferredKeyRef.current) return;
      // Blurred or cleared mid-defer: never hold back an unfocused or empty
      // composer's card.
      if (!info.focused || info.empty) {
        if (deferTimerRef.current) {
          clearTimeout(deferTimerRef.current);
          deferTimerRef.current = null;
        }
        setDeferredCardKey(null);
      } else if (info.typed) {
        armDeferTimer();
      }
    },
    [armDeferTimer, setDeferredCardKey],
  );

  // A genuinely NEW card (different id) decides whether to defer, once, at
  // the moment it arrives; it does not re-arm on every render.
  useEffect(() => {
    const key = activeCard?.key ?? null;
    if (key === lastCardKeyRef.current) return;
    lastCardKeyRef.current = key;
    if (deferTimerRef.current) {
      clearTimeout(deferTimerRef.current);
      deferTimerRef.current = null;
    }
    if (key == null) {
      setDeferredCardKey(null);
      return;
    }
    const { focused, empty, typedAt } = composerActivityRef.current;
    if (focused && !empty && Date.now() - typedAt < COMPOSER_TYPING_IDLE_MS) {
      setDeferredCardKey(key);
      armDeferTimer();
    } else {
      setDeferredCardKey(null);
    }
  }, [activeCard?.key, armDeferTimer, setDeferredCardKey]);

  useEffect(
    () => () => {
      if (deferTimerRef.current) clearTimeout(deferTimerRef.current);
    },
    [],
  );

  const cardDeferred =
    deferredCardKey != null && deferredCardKey === activeCard?.key;

  // "Send in background" (#1778) only makes sense before this thread has
  // ever run: once there is a conversation (or a live run), the composer
  // belongs to THIS thread, not to spinning up a new one beside it.
  const isDraftThread = emptyMessages && detail?.thread.status !== "working";

  const storeReply = useCallback((target: ReplyTarget) => {
    const tid = target.threadId;
    if (!tid) return;
    const id =
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `quote-${Date.now()}`;
    setContextChips(tid, (prev) => [
      ...prev,
      {
        id,
        kind: "quote",
        messageId: target.messageId,
        threadId: tid,
        text: target.text,
        comment: "",
        truncated: target.truncated,
        sourceText: target.sourceText,
        quoteKind: target.kind,
      },
    ]);
  }, []);

  // Bound to the thread whose transcript holds the output (#1216).
  const addCommandOutput = useCallback(
    (chip: TerminalChip) => {
      if (threadId) setContextChips(threadId, (prev) => [...prev, chip]);
    },
    [threadId],
  );

  const handleReply = useCallback(
    (message: ChatMessage) => {
      if (!threadId) return;
      const target = makeReplyTarget({
        messageId: message.id,
        threadId,
        text: message.text,
        kind: "message",
        sourceText: message.text,
      });
      if (target) storeReply(target);
    },
    [threadId, storeReply],
  );

  const handleCiteSelection = useCallback(
    (target: ReplyTarget) => {
      storeReply(target);
    },
    [storeReply],
  );

  const handleWaitWhat = useCallback(
    (message: ChatMessage) => {
      void onStartRun(waitWhatPrompt(message.text));
    },
    [onStartRun],
  );

  useCiteShortcut(detail, storeReply);

  const mentionThreadId = detail?.thread.id;
  const verifyCommand = detail?.thread.verifyCommand ?? null;
  const mentionSources = useMemo((): MentionSourceApi | undefined => {
    if (!mentions || !mentionThreadId) return undefined;
    const threadId = mentionThreadId;
    return {
      verifyCommand,
      onOpenVerifySettings: onRevealVerifySettings,
      fetchUrl: (url) => mentions.fetchUrl({ threadId, url }),
      terminalTail: () => mentions.terminalTail({ threadId }),
      runProblems: (requestId) => mentions.runProblems({ threadId, requestId }),
      cancelProblems: (requestId) => void mentions.cancelProblems({ requestId }).catch(() => {}),
      gitChanges: () => mentions.gitChanges({ threadId }),
      listCommits: () => mentions.listCommits({ threadId }),
      showCommit: (sha) => mentions.showCommit({ threadId, sha }),
    };
  }, [mentions, mentionThreadId, verifyCommand, onRevealVerifySettings]);

  const mentionProjectPath = project?.path;
  const mentionIssueApi = useMemo((): MentionIssueApi | undefined => {
    if (!onListOpenIssuesForMention || !mentionProjectPath) return undefined;
    const projectPath = mentionProjectPath;
    return {
      listOpenIssues: () =>
        onListOpenIssuesForMention(projectPath).then((r) =>
          r.ok ? r.issues : [],
        ),
      listDiscussions: onListDiscussionsForMention
        ? () =>
            onListDiscussionsForMention(projectPath).then((r) =>
              r.ok ? r.discussions : [],
            )
        : undefined,
    };
  }, [onListOpenIssuesForMention, onListDiscussionsForMention, mentionProjectPath]);

  const mentionContextChipLoader = useMemo((): ContextChipLoader | undefined => {
    if (
      (!onIssueDetailForMention && !onDiscussionDetailForMention) ||
      !mentionProjectPath
    ) {
      return undefined;
    }
    const projectPath = mentionProjectPath;
    return {
      issueDetail: onIssueDetailForMention
        ? (number: number) =>
            onIssueDetailForMention({ projectPath, number }).then((r) =>
              r.ok ? r.issue : { error: r.reason },
            )
        : undefined,
      discussionDetail: onDiscussionDetailForMention
        ? (number: number) =>
            onDiscussionDetailForMention({ projectPath, number }).then((r) =>
              r.ok ? r.discussion : { error: r.reason },
            )
        : undefined,
    };
  }, [onIssueDetailForMention, onDiscussionDetailForMention, mentionProjectPath]);

  const pickMentionFolder = useCallback(async () => {
    if (!onPickDirectory) return null;
    const dir = await onPickDirectory();
    if (!dir) return null;
    return repoRelativeDir(project?.path ?? "", dir);
  }, [onPickDirectory, project?.path]);

  const { attachBrowserScreenshot, captureAppSnap } = useAppSnap({
    onListSnapWindows,
    onCaptureSnapWindow,
    onCaptureSnapWindowText,
    onSaveAttachmentImage,
    isArchived,
    snapOpen,
    setSnapOpen,
    setSnapWindows,
    setSnapError,
    setSnapNote,
    snapBusy,
    setSnapBusy,
    snapDialogRef,
    setIncomingHandoff,
    screenshotHandoffGen,
    screenshotHandoffThreadId,
  });

  // Bound to the thread whose Browser pane captured it (#1193).
  const attachBrowserElement = useCallback(
    async (
      pick: InspectPick,
      comment: string,
      originThreadId: string,
    ) => {
      const cropAttached = pick.crop
        ? await attachBrowserScreenshot(pick.crop, originThreadId)
        : false;
      const id = pick.annotationId ?? (
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `element-${Date.now()}`
      );
      setContextChips(originThreadId, (prev) => [
        ...prev,
        elementChip(id, originThreadId, pick, cropAttached, comment),
      ]);
    },
    [attachBrowserScreenshot],
  );

  /**
   * Fork one thread per selected provider or profile, then start the same
   * prompt on each new fork. Sequential: a run cannot start until its fork
   * exists. Failures throw so Composer and the run-error banner both surface
   * them. Profile forks apply the profile to the new thread before the run
   * (#262: stamps agentProfileId so its policy gates the fork). planOnly (#241) starts every fork in
   * plan mode and drops providers that cannot plan; the user then builds the
   * winning plan from its card ("Implement in a new thread").
   */
  const runBestOfN = useCallback(
    async (selectedIds: string[], prompt: string, planOnly = false) => {
      const current = detail?.thread;
      if (!current || !onFork) {
        throw new Error("Failed to start Best of N");
      }
      const availableIds = providers
        .filter((p) => p.available && (!planOnly || providerCanPlan(p)))
        .map((p) => p.id);
      const plan = buildBestOfNEntries(availableIds, selectedIds, agentProfiles);
      if (typeof plan === "string") throw new Error(plan);
      const created: string[] = [];
      for (const entry of plan) {
        const forked =
          entry.kind === "profile"
            ? await onFork({
                provider: entry.provider,
                model: entry.model,
              })
            : await onFork({ provider: entry.provider });
        if (!forked || typeof forked !== "object" || !forked.id) {
          throw new Error("Failed to fork thread");
        }
        created.push(forked.id);
        if (entry.kind === "profile") {
          await onApplyAgentProfile(entry.id, forked.id);
        }
        if (planOnly) await onSetPermissionMode("plan", forked.id);
        await onStartRun(prompt, forked.id);
      }
      if (created[0]) onSelectThread?.(created[0]);
    },
    [
      agentProfiles,
      detail,
      onFork,
      onSelectThread,
      onSetPermissionMode,
      onApplyAgentProfile,
      onStartRun,
      providers,
    ],
  );

  /**
   * Delegation command ("@provider task" in the composer): fork the open
   * thread onto the named provider, start the task on the fork, then select
   * it so the user watches it run. Same fork-then-run sequence as Best of N.
   */
  const runDelegate = useCallback(
    async (providerId: string, task: string) => {
      if (!detail?.thread || !onFork) {
        throw new Error("Failed to delegate");
      }
      const forked = await onFork({ provider: providerId });
      if (!forked || typeof forked !== "object" || !forked.id) {
        throw new Error("Failed to fork thread");
      }
      await onStartRun(task, forked.id);
      onSelectThread?.(forked.id);
    },
    [detail, onFork, onSelectThread, onStartRun],
  );

  const rememberFailedNotes = (threadId: string, draft: string, error: string) => {
    notesFailedRef.current = {
      ...notesFailedRef.current,
      [threadId]: { draft, error },
    };
  };

  const forgetFailedNotes = (threadId: string) => {
    if (!(threadId in notesFailedRef.current)) return;
    const next = { ...notesFailedRef.current };
    delete next[threadId];
    notesFailedRef.current = next;
  };

  const persistNotes = async (
    threadId: string,
    notes: string,
    closeOnSuccess: boolean,
  ) => {
    const session = notesSourceRef.current;
    const applySuccess = () => {
      const held = notesFailedRef.current[threadId];
      if (!held || held.draft === notes) forgetFailedNotes(threadId);
      const open = notesSourceRef.current;
      if (open?.id !== threadId || notesDraftRef.current.trim() !== notes) {
        return;
      }
      // Same text is now confirmed; an unchanged close must not rewrite.
      notesSourceRef.current = { id: threadId, saved: notes };
      if (closeOnSuccess && open === session) {
        notesOpenRef.current = false;
        notesSourceRef.current = null;
        setNotesOpen(false);
        setNotesError(null);
      }
    };
    if (!onSetNotes) {
      applySuccess();
      return;
    }
    if (notesSavingIdsRef.current.has(threadId)) return;
    notesSavingIdsRef.current.add(threadId);
    if (notesSourceRef.current?.id === threadId) {
      setNotesSaving(true);
      setNotesError(null);
    }
    try {
      await onSetNotes(threadId, notes);
      applySuccess();
    } catch (err) {
      const message =
        err instanceof Error && err.message ? err.message : String(err);
      const held = notesFailedRef.current[threadId];
      if (!held || held.draft === notes) {
        rememberFailedNotes(threadId, notes, message);
      }
      if (
        notesSourceRef.current?.id === threadId &&
        notesOpenRef.current &&
        notesDraftRef.current.trim() === notes
      ) {
        setNotesError(message);
      }
    } finally {
      notesSavingIdsRef.current.delete(threadId);
      if (notesSourceRef.current?.id === threadId) {
        setNotesSaving(false);
      }
    }
  };

  const rememberFailedPins = (
    threadId: string,
    pins: ThreadMessagePin[],
    error: string,
  ) => {
    pinFailedRef.current = {
      ...pinFailedRef.current,
      [threadId]: { pins, error },
    };
  };

  const forgetFailedPins = (threadId: string) => {
    if (!(threadId in pinFailedRef.current)) return;
    const next = { ...pinFailedRef.current };
    delete next[threadId];
    pinFailedRef.current = next;
  };

  const persistPins = async (threadId: string, pins: ThreadMessagePin[]) => {
    const gen = (pinWriteGenRef.current[threadId] ?? 0) + 1;
    pinWriteGenRef.current[threadId] = gen;
    pinPendingRef.current[threadId] = pins;
    pinInFlightRef.current[threadId] =
      (pinInFlightRef.current[threadId] ?? 0) + 1;
    if (currentThreadIdRef.current === threadId) {
      setPinSaving(true);
      setPinError(null);
    }
    try {
      if (!onSetMessagePins) return;
      await onSetMessagePins(threadId, pins);
      if (pinWriteGenRef.current[threadId] !== gen) return;
      forgetFailedPins(threadId);
      delete pinPendingRef.current[threadId];
      if (currentThreadIdRef.current === threadId) {
        const held = pinDraftRef.current;
        if (!held || JSON.stringify(held) === JSON.stringify(pins)) {
          pinDraftRef.current = null;
          setPinDraft(null);
        }
        setPinError(null);
      }
    } catch (err) {
      if (pinWriteGenRef.current[threadId] !== gen) return;
      const message =
        err instanceof Error && err.message ? err.message : String(err);
      rememberFailedPins(threadId, pins, message);
      if (currentThreadIdRef.current === threadId) {
        setPinError(message);
      }
    } finally {
      pinInFlightRef.current[threadId] = Math.max(
        0,
        (pinInFlightRef.current[threadId] ?? 1) - 1,
      );
      if (
        currentThreadIdRef.current === threadId &&
        (pinInFlightRef.current[threadId] ?? 0) === 0
      ) {
        setPinSaving(false);
      }
    }
  };

  useEffect(() => {
    const id = detail?.thread.id ?? null;
    if (id !== prevThreadId.current) {
      const source = notesSourceRef.current;
      const outgoingDraft = notesDraft.trim();
      const wasOpen = notesOpenRef.current;
      const alreadySaving = source
        ? notesSavingIdsRef.current.has(source.id)
        : false;
      prevThreadId.current = id;
      stickToBottom.current = true;
      setMenuOpen(false);
      setDetailsOpen(false);
      setDeleteConfirm(false);
      setContextOpen(false);
      setRenaming(false);
      renamingRef.current = false;
      // Flush the outgoing thread's dirty draft (⌘J/K and any other
      // programmatic select skip the textarea blur). Write to the thread
      // we were editing, not the newly selected one. Keep a failed draft
      // keyed by that source id so reopen-after-navigate can retry (#935).
      if (wasOpen && source && outgoingDraft !== source.saved) {
        rememberFailedNotes(source.id, outgoingDraft, "");
        if (!alreadySaving) {
          void persistNotes(source.id, outgoingDraft, false);
        }
      }
      notesOpenRef.current = false;
      notesSourceRef.current = null;
      setNotesOpen(false);
      setNotesSaving(false);
      setNotesError(null);
      const incoming = detail?.thread.notes ?? "";
      notesDraftRef.current = incoming;
      setNotesDraft(incoming);
      const incomingId = id ?? "";
      const incomingPins =
        pinPendingRef.current[incomingId] ??
        pinFailedRef.current[incomingId]?.pins ??
        null;
      pinDraftRef.current = incomingPins;
      setPinDraft(incomingPins);
      setPinError(pinFailedRef.current[incomingId]?.error ?? null);
      setPinSaving(
        incomingId ? (pinInFlightRef.current[incomingId] ?? 0) > 0 : false,
      );
      setPinLabelId(null);
      setPinLabelDraft("");
      setJumpMessageId(null);
      setHandoffBannerDismissed(false);
      setShownRecap(null);
      setRestoreConfirm(null);
      setRestorePending(false);
      setRestoreError(null);
      setRewindConfirm(null);
      setRewindRestoreFiles(false);
      setRewindPending(false);
      setRunStatList([]);
      setCollapsedRuns(new Set<string>());
      setSyncRefreshNonce(0);
      setCopied(null);
      setLightbox(null);
      setIncomingHandoff(null);
      setSnapOpen(false);
      setSnapBusy(false);
      setSnapError(null);
      setSnapNote(null);
      if (copyFlashTimer.current != null) {
        clearTimeout(copyFlashTimer.current);
        copyFlashTimer.current = null;
      }
    }
  }, [detail?.thread.id]);
  // After the switch reset above, so a thread change clears then re-latches.
  const dueRecap = detail?.recap ?? null;
  useEffect(() => {
    if (dueRecap) setShownRecap(dueRecap);
  }, [dueRecap]);

  const {
    handlePaneChange,
    handleOpenPane,
    terminalLeaf,
    handleToggleTerminal,
    handleResetLayout,
  } = usePaneLayoutActions({
    threadId,
    layoutThreadId,
    layout,
    setLayout,
    focusedId,
    setFocusedId,
    changesOpen,
    changesNonce,
    terminalNonce:
      terminalReveal && terminalReveal.threadId === threadId ? terminalReveal.nonce : 0,
    onPanesNeedRoom,
    onCloseChanges,
    onViewChanges,
  });

  // show_user (#293): fresh objects so the same target twice re-applies.
  const [diffFocus, setDiffFocus] = useState<{ path: string } | null>(null);
  const [filesReveal, setFilesReveal] = useState<{
    path: string;
    line: number | null;
  } | null>(null);
  const handleShowUser = useCallback(
    (action: ShowUserAction) => {
      if (action.target === "diff" && action.path) {
        setDiffFocus({ path: action.path });
      }
      if (action.target === "file" && action.path) {
        setFilesReveal({ path: action.path, line: action.line });
      }
      handleOpenPane(action.target === "file" ? "files" : action.target);
    },
    [handleOpenPane],
  );

  const refreshRunStats = useCallback(async () => {
    const threadId = detail?.thread.id;
    const wt = detail?.thread.worktreePath;
    if (!threadId || !wt || !runStats) {
      setRunStatList([]);
      return;
    }
    try {
      const list = await runStats(threadId);
      setRunStatList(list);
    } catch {
      setRunStatList([]);
    }
  }, [detail?.thread.id, detail?.thread.worktreePath, runStats]);

  useEffect(() => {
    let cancelled = false;
    const threadId = detail?.thread.id;
    const wt = detail?.thread.worktreePath;
    if (!threadId || !wt || !runStats) {
      setRunStatList([]);
      return;
    }
    void runStats(threadId)
      .then((list) => {
        if (!cancelled) setRunStatList(list);
      })
      .catch(() => {
        if (!cancelled) setRunStatList([]);
      });
    return () => {
      cancelled = true;
    };
  }, [
    detail?.thread.id,
    detail?.thread.worktreePath,
    detail?.thread.status,
    detail?.messages.length,
    runStats,
  ]);

  const barByMessageId = useMemo(() => {
    const map = new Map<string, ReviewBar>();
    if (!detail) return map;
    for (const bar of mapReviewBars({
      messages: detail.messages,
      stats: runStatList,
      threadStatus: detail.thread.status,
    })) {
      map.set(bar.messageId, bar);
    }
    return map;
  }, [detail, runStatList]);

  const handleRestoreConfirm = async () => {
    const threadId = detail?.thread.id;
    const bar = restoreConfirm;
    if (
      !threadId ||
      !bar?.undoSha ||
      !restoreCheckpoint ||
      restorePending ||
      isWorking
    ) {
      return;
    }
    setRestorePending(true);
    setRestoreError(null);
    try {
      await restoreCheckpoint(threadId, bar.undoSha);
      setRestoreConfirm(null);
      await refreshRunStats();
      onViewChanges?.();
    } catch (err) {
      const msg =
        err instanceof Error && err.message ? err.message : "Restore failed";
      setRestoreError(msg);
      setRestoreConfirm(null);
    } finally {
      setRestorePending(false);
    }
  };

  useEffect(() => {
    return () => {
      if (copyFlashTimer.current != null) {
        clearTimeout(copyFlashTimer.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) {
        setMenuOpen(false);
        setDeleteConfirm(false);
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => {
      document.removeEventListener("mousedown", onDoc);
    };
  }, [menuOpen]);

  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    setDeleteConfirm(false);
  }, []);
  useEscapeClose(menuOpen, closeMenu);

  useEffect(() => {
    if (!detailsOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (!detailsRef.current?.contains(e.target as Node)) setDetailsOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [detailsOpen]);
  const closeDetails = useCallback(() => setDetailsOpen(false), []);
  const [prRequest, setPrRequest] = useState(0);
  const ringWarn = ring?.view.warn === true;
  useEffect(() => {
    if (contextOpen && !ringWarn) setDetailsOpen(true);
  }, [contextOpen, ringWarn]);
  useEscapeClose(detailsOpen, closeDetails);
  useEscapeClose(restoreConfirm != null && !restorePending, () => {
    setRestoreConfirm(null);
  });
  useModalFocus(
    restoreConfirm != null && Boolean(restoreConfirm.undoSha),
    reviewUndoDialogRef,
  );

  const { setBodyRef, showEarlier, onBodyScroll, jumpToLatest, pillVisible, pillNew } =
    useStickToBottom({
      bodyVisible: !presentationHidden,
      bodyRef,
      stickToBottom,
      forceStick,
      detail,
      timeline,
      isWorking,
      start,
      revealTargetId,
      setWindowStart,
    });

  /** One rail mark per user prompt (#487); a pin label (#342) wins. */
  const railTurns = useMemo(() => {
    const labels = new Map(
      (pinDraft ?? pinsOf(detail?.thread)).map((p) => [p.messageId, p.label]),
    );
    const turns: RailTurn[] = [];
    timeline.forEach((entry, index) => {
      if (entry.kind !== "message" || entry.message.role !== "user") return;
      const { id, text } = entry.message;
      turns.push({ id, index, label: labels.get(id) || turnLabel(text) });
    });
    return turns;
  }, [timeline, pinDraft, detail?.thread]);
  const flashTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(flashTimer.current), []);
  /** Mount the prompt through the shared reveal, then flash it briefly. */
  const handleTurnJump = useCallback((id: string) => {
    stickToBottom.current = false;
    forceStick.current = false;
    setJumpQuery(null);
    setJumpMessageId(id);
    setTopJump({ id });
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(
      () => setJumpMessageId((cur) => (cur === id ? null : cur)),
      1600,
    );
  }, []);
  useTurnNavigation({ turns: railTurns, bodyRef, start, onJump: handleTurnJump });
  // Declared after useStickToBottom so its nearest-reveal cannot pull a tall
  // prompt back down to its bottom edge.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!topJump || !body) return;
    const el = Array.from(
      body.querySelectorAll<HTMLElement>("[data-message-id]"),
    ).find((node) => node.dataset.messageId === topJump.id);
    if (!el) return;
    body.scrollTop = Math.max(0, offsetTopWithin(body, el) - 8);
    setTopJump(null);
  }, [topJump, start]);

  /**
   * Delegated: any image in the timeline (tool output, attachment thumb,
   * markdown) opens the lightbox, so new image sources need no extra wiring.
   */
  const openClickedImage = (target: EventTarget | null) => {
    const img = target as HTMLImageElement | null;
    if (!img || img.tagName !== "IMG") return false;
    setLightbox({ src: img.src, alt: img.alt });
    return true;
  };

  /**
   * Same delegation as openClickedImage, for right-click (issue #1801): any
   * image anywhere in the timeline offers Copy Image, with no per-site
   * wiring. The lightbox's own full-size image is a sibling of this body,
   * not inside it, so it gets the same handler directly (see ImageLightbox).
   */
  const onBodyContextMenu = (e: {
    target: EventTarget | null;
    preventDefault(): void;
    clientX: number;
    clientY: number;
  }) => {
    const img = e.target as HTMLImageElement | null;
    if (!img || img.tagName !== "IMG") return;
    imageContextMenu(e, img.src);
  };

  if (presentationHidden) {
    return (
      <main className={styles.main} data-recording-hidden="">
        <div className={styles.empty}>
          <p className={styles.emptyTitle}>This thread is hidden in recording mode.</p>
        </div>
      </main>
    );
  }

  if (!hasProjects) {
    return (
      <main className={styles.main}>
        <div className={styles.empty}>
          <div className={styles.emptyGlyph} aria-hidden="true">
            <svg
              width="22"
              height="22"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M2.5 4A1.5 1.5 0 0 1 4 2.5h2.2a1.5 1.5 0 0 1 1.1.5l.8 1a1.5 1.5 0 0 0 1.1.5H12A1.5 1.5 0 0 1 13.5 6v5A1.5 1.5 0 0 1 12 12.5H4A1.5 1.5 0 0 1 2.5 11V4Z" />
            </svg>
          </div>
          <p className={styles.emptyTitle}>Add a project to get started</p>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            onClick={onAddProject}
          >
            Add project
          </button>
        </div>
      </main>
    );
  }

  if (!detail) {
    if (detailError || (computer && computer.status !== "online")) {
      return (
        <main className={styles.main}>
          {returnToHeader(returnToView, onReturnToView)}
          {computer && <RemoteThreadStatus key={computer.key} computer={computer} stale
            onReconnect={onReconnectComputer} onConnections={onComputerConnections} />}
          <div className={styles.empty}>
            <div className={styles.emptyGlyph} aria-hidden="true">
              <svg
                width="22"
                height="22"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M8 4.5v4" />
                <path d="M8 11h.01" />
                <path d="M6.9 2.3 1.6 11.6A1.5 1.5 0 0 0 2.9 13.9h10.2a1.5 1.5 0 0 0 1.3-2.3L9.1 2.3a1.5 1.5 0 0 0-2.2 0Z" />
              </svg>
            </div>
            <p className={styles.emptyTitle}>{computer && computer.status !== "online" ? `Waiting for ${computer.label}` : "Couldn’t load this thread"}</p>
            <p className={styles.emptyHint}>{detailError}</p>
            {onRetryDetail && !computer && (
              <button
                type="button"
                className={`${styles.btn} ${styles.btnPrimary}`}
                onClick={onRetryDetail}
              >
                Retry
              </button>
            )}
          </div>
        </main>
      );
    }
    return (
      <main className={styles.main}>
        {returnToHeader(returnToView, onReturnToView)}
        <div className={styles.empty}>
          <div className={styles.emptyGlyph} aria-hidden="true">
            <svg
              width="22"
              height="22"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M3 2.5h10A1.5 1.5 0 0 1 14.5 4v6A1.5 1.5 0 0 1 13 11.5H8l-3.5 2.8v-2.8H3A1.5 1.5 0 0 1 1.5 10V4A1.5 1.5 0 0 1 3 2.5Z" />
            </svg>
          </div>
          <p className={styles.emptyTitle}>Select a thread</p>
          <p className={styles.emptyHint}>
            Choose a thread from the sidebar, or create a new one.
          </p>
          <div className={styles.emptyStarters} data-empty-starters="">
            <p className={styles.emptyStartersLabel}>Try asking</p>
            <ul className={styles.emptyStarterList}>
              <li className={styles.emptyStarterChip}>
                Fix the failing test
              </li>
              <li className={styles.emptyStarterChip}>
                Add dark mode to the settings page
              </li>
              <li className={styles.emptyStarterChip}>
                Explain how auth works in this repo
              </li>
            </ul>
          </div>
        </div>
      </main>
    );
  }

  const { thread } = detail;
  const remoteQuestionFiles = Boolean(project?.remoteHost);
  const questionAttach = {
    threadId: thread.id,
    allowAttachments: Boolean(onPickAttachments) && !remoteQuestionFiles,
    remoteUnsupported: remoteQuestionFiles,
    includeImages: supportsImagesForModel(
      providers.find((p) => p.id === thread.provider),
      thread.model,
    ),
    onPickAttachments,
    onSaveAttachmentImage,
    onLoadAttachmentImage,
    onDropAttachmentFiles,
  };
  const savedPins = pinsOf(thread);
  const displayPins = pinDraft ?? pinFailedRef.current[thread.id]?.pins ?? savedPins;
  const pinnedIds = new Set(displayPins.map((p) => p.messageId));
  const messageIds = new Set(detail.messages.map((m) => m.id));
  const applyPins = (next: ThreadMessagePin[]) => {
    pinDraftRef.current = next;
    pinPendingRef.current[thread.id] = next;
    setPinDraft(next);
    setPinError(null);
    void persistPins(thread.id, next);
  };
  const handleTogglePin = (message: ChatMessage) => {
    if (!onSetMessagePins) return;
    if (pinnedIds.has(message.id)) {
      applyPins(unpinMessage(displayPins, message.id));
      return;
    }
    if (displayPins.length >= THREAD_MESSAGE_PINS_MAX) {
      setPinError(`Pin limit reached (${THREAD_MESSAGE_PINS_MAX})`);
      return;
    }
    applyPins(pinMessage(displayPins, { messageId: message.id, text: message.text }));
  };
  const handleJumpPin = (pin: ThreadMessagePin) => {
    if (!isPinAvailable(pin, messageIds)) return;
    stickToBottom.current = false;
    forceStick.current = false;
    setJumpMessageId(pin.messageId);
  };
  const commitPinLabel = (messageId: string, raw: string) => {
    applyPins(labelMessagePin(displayPins, messageId, raw));
    setPinLabelId(null);
    setPinLabelDraft("");
  };
  const projectSlug = project?.slug ?? "project";
  const newThreadLabel = `New thread in ${projectSlug}`;
  // Project settings win over solenta.json field by field (#1506).
  const repoConfig = project?.repoConfig;
  const headerCommands: Array<{
    id: string;
    name: string;
    command: string;
    fromRepo?: boolean;
  }> = [];
  if (onRunCommand) {
    const setup = project?.setupCommand || repoConfig?.setupCommand;
    if (setup) {
      headerCommands.push({
        id: "setup",
        name: "Setup",
        command: setup,
        fromRepo: !project?.setupCommand,
      });
    }
    const ownActions = project?.quickActions ?? [];
    for (const action of ownActions.length
      ? ownActions
      : (repoConfig?.quickActions ?? []).map((a) => ({ ...a, fromRepo: true }))) {
      if (action && action.id && action.name) headerCommands.push(action);
    }
    // Manual teardown, and the way to approve a file whose only command
    // is onSettle (#1531).
    if (repoConfig?.onSettleCommand && thread.worktreePath) {
      headerCommands.push({
        id: "onSettle",
        name: "On settle",
        command: repoConfig.onSettleCommand,
        fromRepo: true,
      });
    }
  }
  // The approval covers every command in the file (its hash), so list them
  // all, including any a project setting currently overrides.
  const repoCommandsShown = [
    ...(repoConfig?.setupCommand
      ? [{ id: "setup", name: "Setup", command: repoConfig.setupCommand }]
      : []),
    ...Object.entries(repoConfig?.env ?? {}).map(([k, v]) => ({
      id: `env:${k}`,
      name: k,
      command: v,
    })),
    ...(repoConfig?.quickActions ?? []),
    ...(repoConfig?.onSettleCommand
      ? [{ id: "onSettle", name: "On settle", command: repoConfig.onSettleCommand }]
      : []),
  ];

  const runHeaderCommand = (actionId: string, trust?: string) => {
    if (!onRunCommand || commandRunningId) return;
    const row = headerCommands.find((a) => a.id === actionId);
    if (row?.fromRepo && !repoConfig?.trusted && !trust) {
      setApproveCommandId(actionId);
      return;
    }
    setApproveCommandId(null);
    setCommandRunningId(actionId);
    setCommandError(null);
    void onRunCommand(
      thread.id,
      actionId === "setup" ? "setup" : actionId,
      trust,
    )
      .then(() => {
        setCommandRunningId(null);
      })
      .catch((err: unknown) => {
        setCommandRunningId(null);
        const message =
          err instanceof Error && err.message ? err.message : String(err);
        // solenta.json changed since it was approved: ask again.
        if (message.includes("REPO_CONFIG_UNTRUSTED")) {
          setApproveCommandId(actionId);
          return;
        }
        setCommandError(message);
      });
  };

  const startRename = () => {
    setMenuOpen(false);
    setDeleteConfirm(false);
    setRenameDraft(thread.title);
    renamingRef.current = true;
    setRenaming(true);
  };

  const finishRename = (cancel: boolean) => {
    if (!renamingRef.current) return;
    renamingRef.current = false;
    const next = renameDraft.trim();
    setRenaming(false);
    if (cancel || !next || next === thread.title) return;
    void onRenameThread?.(next);
  };

  // Close/discard only after a confirmed write or Escape (#935). A rejected
  // persist keeps the editor open with the typed draft and a retry.
  const closeNotes = (save: boolean) => {
    if (!notesOpenRef.current) return;
    const sourceId = notesSourceRef.current?.id ?? thread.id;
    if (notesSavingIdsRef.current.has(sourceId)) return;
    if (!save) {
      notesOpenRef.current = false;
      notesSourceRef.current = null;
      setNotesOpen(false);
      setNotesDraft(thread.notes);
      setNotesError(null);
      forgetFailedNotes(sourceId);
      return;
    }
    const next = notesDraft.trim();
    const confirmed = notesSourceRef.current?.saved ?? thread.notes;
    if (next === confirmed) {
      notesOpenRef.current = false;
      notesSourceRef.current = null;
      setNotesOpen(false);
      setNotesError(null);
      forgetFailedNotes(sourceId);
      return;
    }
    void persistNotes(sourceId, next, true);
  };

  const toggleNotes = () => {
    if (notesOpenRef.current) {
      closeNotes(true);
      return;
    }
    const held = notesFailedRef.current[thread.id];
    const nextDraft = held?.draft ?? thread.notes;
    notesDraftRef.current = nextDraft;
    setNotesDraft(nextDraft);
    setNotesError(held?.error ? held.error : null);
    const pending = notesSavingIdsRef.current.has(thread.id);
    setNotesSaving(pending);
    notesOpenRef.current = true;
    notesSourceRef.current = { id: thread.id, saved: thread.notes };
    setNotesOpen(true);
  };

  const handoffSourceId = thread.handoffFrom;
  const isCrewWorker = Boolean(thread.orchWorker);
  const showWorkerNav = isCrewWorker;
  const showHandoffBanner =
    !isCrewWorker && handoffSourceId != null && !handoffBannerDismissed;
  const workerNavLabel = handoffSource?.orchWorker ? "Parent worker" : "Task";
  const workersLabel = `Workers (${workerCount})`;

  // Copy worktree path (#1800): falls back to the project's checkout path
  // for threads with no worktree of their own.
  const copyPath = thread.worktreePath || project?.path || null;

  const handleCopy = async (what: "id" | "link" | "path" | "conversation" | "branch") => {
    let text = `solenta://thread/${thread.id}`;
    if (what === "conversation") {
      if (detail.hasOlderMessages) { onEnsureFullHistory?.(thread.id); return; }
      text = conversationMarkdown(detail);
    } else if (what === "branch") {
      if (!thread.branch) return;
      text = thread.branch;
    } else if (what === "id") text = thread.id;
    else if (what === "path") {
      if (!copyPath) return;
      text = copyPath;
    }
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      if (currentThreadIdRef.current === thread.id) flashCopied("copy-failed");
      return;
    }
    if (currentThreadIdRef.current === thread.id) flashCopied(what);
  };

  const handleExportReport = async () => {
    if (!onExportReport) return;
    try {
      if (await onExportReport({ threadId: thread.id })) flashCopied("report");
    } catch {
      flashCopied("report-failed");
    }
  };

  const handleExportReportMarkdown = async () => {
    if (!onExportReportMarkdown) return;
    try {
      if (await onExportReportMarkdown({ threadId: thread.id })) flashCopied("report-md");
    } catch {
      flashCopied("report-md-failed");
    }
  };

  const hasVersionControl =
    Boolean(gitSyncInfo && gitFetch) || headerCommands.length > 0;
  // A brand-new draft's header is just terminal + right panel (#1411): no
  // git step or details card until there is a conversation (or notes).
  const isDraftHeader =
    emptyMessages && !hasTimeline && !thread.notes && displayPins.length === 0;
  const hasDetails =
    !isDraftHeader &&
    (Boolean(onSetNotes) ||
    Boolean(worktree.toolbar) ||
    Boolean(thread.sandbox) ||
    Boolean(ring && !ring.view.warn) ||
    hasVersionControl);
  // Worktree lifecycle as one transcript line instead of header
  // churn. Derived from thread state, so no message is stored.
  const worktreeBase =
    thread.orchWorker && thread.leadSnapshotBranch
      ? thread.leadSnapshotBranch
      : thread.baseBranch || "repo default";
  const worktreeLine = thread.worktreePath ? (
    <div className={styles.worktreeLine} data-worktree-line="ready">
      <svg
        width="13"
        height="13"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="m3.5 8.5 3 3 6-7" />
      </svg>
      <b>Worktree ready</b>
      {thread.branch ? (
        <>
          <span aria-hidden>·</span>
          <span className={styles.worktreeLineBranch}>{thread.branch}</span>
        </>
      ) : null}
      <span>from {worktreeBase}</span>
      {typeof thread.worktreeSetupMs === "number" ? (
        <span data-worktree-setup-ms="">
          · {(thread.worktreeSetupMs / 1000).toFixed(1)}s
        </span>
      ) : null}
    </div>
  ) : thread.pendingWorktree &&
    thread.status !== "failed" &&
    detail.messages.some((m) => m.role === "user") ? (
    <div className={styles.worktreeLine} data-worktree-line="setup" role="status">
      <span className={styles.worktreeLineSpinner} aria-hidden />
      <b>Setting up worktree…</b>
      <span>from {worktreeBase}</span>
    </div>
  ) : null;

  // A warning ring stays in the header (compaction is close); otherwise the
  // ring lives in Thread details.
  const ringBadge = ring ? (
    <ContextRingBadge
      ring={ring.view}
      segments={ring.segments}
      used={ring.used}
      open={contextOpen}
      onOpenChange={setContextOpen}
      onFork={onFork && !isWorking ? handleForkFresh : undefined}
      onCompact={nativeCompact && !isWorking ? handleCompact : undefined}
    />
  ) : null;

  // ponytail: evaluated on render, so a thread left open across the TTL shows
  // the chip on its next re-render, not the minute it goes cold.
  const coldCompact = coldCompactTokens({
    provider: detail.thread.provider,
    contextTokens: detail.usage?.contextTokens,
    lastActivityAt: detail.thread.updatedAt,
    now: Date.now(),
  });
  // Run status rides on the composer's top edge (#1429), not the transcript.
  const composerStatus =
    cardDeferred && activeCard ? (
      // Question/approval card held back while the user is mid-type (#1789):
      // compact notice here instead of the card itself, which otherwise
      // mounts straight into the scrolled transcript the instant it arrives.
      <div
        className={styles.statusStrip}
        data-deferred-card-notice=""
        role="status"
      >
        <span className={styles.statusDiamond} aria-hidden />
        <span className={styles.statusText}>
          {activeCard.kind === "plan"
            ? "Plan ready for review"
            : activeCard.kind === "question"
              ? "Agent is asking a question"
              : "Approval needed"}
        </span>
        {activeCard.kind === "permission" ? (
          <span
            className={styles.permissionGuardrail}
            data-deferred-card-redirect-hint=""
          >
            Sending will decline and redirect.
          </span>
        ) : null}
        <button
          type="button"
          className={styles.statusAction}
          onClick={revealDeferredCard}
          data-deferred-card-open=""
        >
          Open now
        </button>
      </div>
    ) : copied === "reply" ? (
      <div className={styles.statusStrip} data-copied-reply="" role="status">
        <span className={styles.statusText}>Copied last reply</span>
      </div>
    ) : detail.thread.teleportedTo ? (
      <div className={styles.statusStrip} data-teleported-strip="" role="status">
        <span className={styles.statusDiamond} aria-hidden />
        <span className={styles.statusText}>
          {detail.thread.teleportedTo.pending
            ? `Teleporting to ${detail.thread.teleportedTo.label}…`
            : `Running on ${detail.thread.teleportedTo.label}. Sends here are paused until it comes back.`}
        </span>
        {farLinks?.to ? (
          <FarLinkButton link={farLinks.to} label={`Open on ${farLinks.to.host ?? "that computer"}`} onOpen={onSelectThread} attr="data-teleport-open" />
        ) : null}
        {onTeleportBack && !detail.thread.teleportedTo.pending ? (
          <button
            type="button"
            className={styles.statusAction}
            onClick={() => void onTeleportBack()}
            data-teleport-back=""
          >
            Teleport back
          </button>
        ) : null}
      </div>
    ) : detail.thread.status === "quota-wait" ? (
      <div
        className={`${styles.statusStrip} ${styles.statusStripQuotaWait}`}
        data-quota-wait-strip=""
      >
        <span className={styles.statusDiamond} aria-hidden />
        <span className={styles.statusText}>
          Usage limit reached. Resuming at{" "}
          {detail.thread.quotaWaitUntil != null
            ? formatQuotaWaitLabel(detail.thread.quotaWaitUntil, Date.now())
            : "the reset"}
          .
        </span>
        {onResumeQuotaWait ? (
          <button
            type="button"
            className={styles.statusAction}
            onClick={() => void onResumeQuotaWait()}
            data-resume-quota-wait=""
          >
            Resume now
          </button>
        ) : null}
        {onSetQuotaWaitAutoResume &&
        detail.thread.quotaWaitAutoResume !== false ? (
          <button
            type="button"
            className={styles.stopBtn}
            onClick={() => void onSetQuotaWaitAutoResume(false)}
            data-quota-wait-opt-out=""
          >
            Don&apos;t auto-resume
          </button>
        ) : null}
      </div>
    ) : isWorking ? (
      <>
        <div
          className={`${styles.statusStrip}${stalledAt != null ? ` ${styles.statusStripStalled}` : ""}`}
          data-stalled={stalledAt != null ? "" : undefined}
        >
          <span className={styles.statusDiamond} aria-hidden />
          <span className={styles.statusText}>{workingLabel}</span>
          {detail.thread.runStartedAt != null ? (
            <ElapsedClock since={detail.thread.runStartedAt} />
          ) : null}
          <button
            type="button"
            className={styles.stopBtn}
            title="Stop (Esc · Ctrl+C)"
            aria-keyshortcuts="Escape Control+C"
            onClick={() => void onStopRun()}
          >
            Stop
          </button>
        </div>
        {backgroundJobs.length > 0 ? (
          <div className={styles.bgJobs} data-bg-jobs="">
            <button
              type="button"
              className={styles.bgJobsToggle}
              data-bg-jobs-toggle=""
              aria-expanded={bgJobsExpanded}
              onClick={() => setBgJobsExpanded((v) => !v)}
            >
              <span
                className={styles.bgJobsChevron}
                data-open={bgJobsExpanded ? "true" : undefined}
                aria-hidden
              >
                ▸
              </span>
              Background: {backgroundJobs.length} running
            </button>
            {bgJobsExpanded ? (
              <ul className={styles.bgJobsList} data-bg-jobs-list="">
                {backgroundJobs.map((job) => (
                  <li key={job.id} className={styles.bgJobsItem} data-bg-job={job.kind}>
                    <span className={styles.bgJobsLabel}>{job.label}</span>
                    {job.startedAt != null ? (
                      <ElapsedClock since={job.startedAt} />
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </>
    ) : detail.thread.heldNotices && onResumeCrew ? (
      <div className={styles.statusStrip} data-held-notices="">
        <span className={styles.statusText}>
          The app restarted. Your crew&apos;s updates are on hold.
        </span>
        <button
          type="button"
          className={styles.statusAction}
          onClick={() => void onResumeCrew()}
          data-resume-crew=""
        >
          Resume crew ({detail.thread.heldNotices}{" "}
          {detail.thread.heldNotices === 1 ? "update" : "updates"})
        </button>
      </div>
    ) : coldCompact != null && nativeCompact && !isArchived ? (
      <div className={styles.statusStrip} data-cold-compact="">
        <span className={styles.statusText}>
          Prompt cache expired; the next send re-reads the whole context.
        </span>
        <button
          type="button"
          className={styles.statusAction}
          onClick={handleCompact}
        >
          Compact first (≈{formatWindowSize(coldCompact)} tokens)
        </button>
      </div>
    ) : null;

  return (
    <PathLinkProvider
      threadId={detail.thread.id}
      resolvePaths={resolvePathMap}
      openPath={handleOpenWorkspacePath}
      loadImage={onLoadAttachmentImage}
      sessionImages={sessionImages}
    >
    <ThreadLinkContext.Provider value={threadLinks}>
    <main
      className={styles.main}
      ref={dropHostRef}
      data-thread-drop=""
      data-chat-width={chatWidth}
    >
      <ConversationAnnouncer detail={detail} scopeId={`${thread.host?.key ?? "local"}:${thread.id}`} />
      {fileDrag && onDropAttachmentFiles ? (
        <div className={styles.dropOverlay} data-drop-overlay="" aria-hidden>
          {DROP_OVERLAY_MESSAGE}
        </div>
      ) : null}
      <header className={styles.header} data-thread-header="">
        <div className={styles.headerLead}>
          {returnToView && onReturnToView ? (
            <ReturnToViewButton
              view={returnToView}
              onClick={onReturnToView}
            />
          ) : null}
          <div className={styles.breadcrumb}>
          {onCreateThread ? (
            <button
              type="button"
              className={styles.project}
              data-new-thread-in=""
              title={newThreadLabel}
              aria-label={newThreadLabel}
              onClick={() => onCreateThread(thread.projectId)}
            >
              {project ? (
                <ProjectIcon
                  url={project.iconUrl}
                  name={projectSlug}
                  seed={project.id}
                  size={16}
                />
              ) : null}
              <span className={styles.projectName}>{projectSlug}</span>
            </button>
          ) : (
            <span className={styles.project}>
              {project ? (
                <ProjectIcon
                  url={project.iconUrl}
                  name={projectSlug}
                  seed={project.id}
                  size={16}
                />
              ) : null}
              <span className={styles.projectName}>{projectSlug}</span>
            </span>
          )}
          <span className={styles.sep} aria-hidden>
            /
          </span>
          {renaming ? (
            <input
              className={`${styles.threadTitle} ${styles.titleInput}`}
              data-thread-title-input=""
              value={renameDraft}
              maxLength={60}
              aria-label="Thread title"
              autoFocus
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => setRenameDraft(e.target.value)}
              onBlur={() => finishRename(false)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.currentTarget.blur();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  finishRename(true);
                }
              }}
            />
          ) : (
          <div className={styles.menuWrap} ref={menuRef}>
              <button
                type="button"
                className={styles.titleMenuBtn}
                aria-label="Thread actions"
                title={thread.title}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                data-thread-title-menu=""
                onClick={() => {
                  setMenuOpen((v) => !v);
                  setDeleteConfirm(false);
                }}
                onDoubleClick={(e) => {
                  if (!onRenameThread) return;
                  // A real dblclick fires two clicks first (toggle cancels
                  // itself out), then this handler: force-close the menu the
                  // clicks may have left open and start the rename instead
                  // of leaving the menu toggled (#1783, mirrors ThreadCard).
                  e.preventDefault();
                  startRename();
                }}
              >
                <span className={styles.threadTitle}>{thread.title}</span>
                <svg
                  className={styles.titleChevron}
                  width="12"
                  height="12"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="m4 6 4 4 4-4" />
                </svg>
              </button>
              {menuOpen && (
                <div className={`${styles.menu} ${styles.titleMenu}`} role="menu">
                  {deleteConfirm ? (
                    <div className={styles.menuConfirm}>
                      <p className={styles.menuConfirmText}>
                        Move to Recently deleted? You can restore for 7 days.
                      </p>
                      <div className={styles.menuConfirmActions}>
                        <button
                          type="button"
                          className={`${styles.menuItem} ${styles.menuItemDanger}`}
                          role="menuitem"
                          onClick={() => {
                            setMenuOpen(false);
                            setDeleteConfirm(false);
                            void onDeleteThread();
                          }}
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          className={styles.menuItem}
                          role="menuitem"
                          onClick={() => setDeleteConfirm(false)}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {onStartSpec && !thread.spec && !thread.ask && (
                        <button
                          type="button"
                          className={styles.menuItem}
                          role="menuitem"
                          data-spec-mode-btn=""
                          onClick={() => {
                            setMenuOpen(false);
                            void onStartSpec(thread.id);
                          }}
                        >
                          Spec mode
                        </button>
                      )}
                      {onStartTeach && !thread.teach && !thread.ask && (
                        <button
                          type="button"
                          className={styles.menuItem}
                          role="menuitem"
                          data-teach-mode-btn=""
                          onClick={() => {
                            setMenuOpen(false);
                            void onStartTeach(thread.id);
                          }}
                        >
                          Teach mode
                        </button>
                      )}
                      {onStartAsk && !thread.ask && (
                        <button
                          type="button"
                          className={styles.menuItem}
                          role="menuitem"
                          data-ask-mode-btn=""
                          onClick={() => {
                            setMenuOpen(false);
                            void onStartAsk(thread.id);
                          }}
                        >
                          Ask mode
                        </button>
                      )}
                      <button
                        type="button"
                        className={styles.menuItem}
                        role="menuitem"
                        data-copy-thread-id=""
                        onClick={() => void handleCopy("id")}
                      >
                        {copied === "id" ? "Copied" : "Copy thread ID"}
                      </button>
                      <button
                        type="button"
                        className={styles.menuItem}
                        role="menuitem"
                        data-copy-thread-link=""
                        onClick={() => void handleCopy("link")}
                      >
                        {copied === "link" ? "Copied" : "Copy link"}
                      </button>
                      <button type="button" className={styles.menuItem} role="menuitem" data-copy-conversation=""
                        disabled={Boolean(detail.hasOlderMessages && !onEnsureFullHistory)}
                        onClick={() => void handleCopy("conversation")}>
                        {copied === "conversation" ? "Copied" : detail.hasOlderMessages ? "Load full conversation to copy" : "Copy conversation"}
                      </button>
                      {thread.branch && <button type="button" className={styles.menuItem} role="menuitem" data-copy-branch=""
                        onClick={() => void handleCopy("branch")}>
                        {copied === "branch" ? "Copied" : "Copy branch name"}
                      </button>}
                      {copied === "copy-failed" && <span role="status" className={styles.menuItem}>Could not copy. Try again.</span>}
                      {copyPath && (
                        <button
                          type="button"
                          className={styles.menuItem}
                          role="menuitem"
                          data-copy-worktree-path=""
                          onClick={() => void handleCopy("path")}
                        >
                          {copied === "path"
                            ? "Copied"
                            : thread.worktreePath
                              ? "Copy worktree path"
                              : "Copy folder path"}
                        </button>
                      )}
                      {onExportReport && (
                        <button
                          type="button"
                          className={styles.menuItem}
                          role="menuitem"
                          data-export-report=""
                          title="Transcript, tool calls, diffs and versions as one HTML file, with secrets redacted"
                          onClick={() => void handleExportReport()}
                        >
                          {copied === "report"
                            ? "Saved"
                            : copied === "report-failed"
                              ? "Export failed"
                              : "Export bug report…"}
                        </button>
                      )}
                      {onExportReportMarkdown && (
                        <button
                          type="button"
                          className={styles.menuItem}
                          role="menuitem"
                          data-export-report-markdown=""
                          title="Transcript as plain Markdown, with secrets redacted"
                          onClick={() => void handleExportReportMarkdown()}
                        >
                          {copied === "report-md"
                            ? "Saved"
                            : copied === "report-md-failed"
                              ? "Export failed"
                              : "Export as Markdown…"}
                        </button>
                      )}
                      {onRenameThread && !isWorking && (
                        <button
                          type="button"
                          className={styles.menuItem}
                          role="menuitem"
                          data-rename-thread=""
                          onClick={startRename}
                        >
                          Rename thread
                        </button>
                      )}
                      {onRegenerateTitle && !isWorking && (
                        <button
                          type="button"
                          className={styles.menuItem}
                          role="menuitem"
                          data-regenerate-title=""
                          onClick={() => {
                            setMenuOpen(false);
                            void onRegenerateTitle();
                          }}
                        >
                          Regenerate title
                        </button>
                      )}
                      {onDuplicateThread && (
                        <button
                          type="button"
                          className={styles.menuItem}
                          role="menuitem"
                          data-duplicate-thread=""
                          onClick={() => {
                            setMenuOpen(false);
                            void onDuplicateThread();
                          }}
                        >
                          Duplicate
                        </button>
                      )}
                    <div className={styles.menuInbound} data-transcript-view-menu="">
                      <div className={styles.menuInboundLabel}>
                        Transcript view <span className={styles.menuKbd}>⌃O</span>
                      </div>
                      {TRANSCRIPT_VIEW_MODES.map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          className={styles.menuItem}
                          role="menuitemradio"
                          aria-checked={transcriptView === mode}
                          data-transcript-view-option={mode}
                          data-active={transcriptView === mode ? "true" : undefined}
                          title={TRANSCRIPT_VIEW_HINTS[mode]}
                          onClick={() => {
                            setMenuOpen(false);
                            setTranscriptViewMode(mode);
                          }}
                        >
                          {TRANSCRIPT_VIEW_LABELS[mode]}
                        </button>
                      ))}
                    </div>
                      {onSetBrowserAccess && !thread.ask && (
                        <button
                          type="button"
                          className={styles.menuItem}
                          role="menuitemcheckbox"
                          aria-checked={thread.browserAccess !== false}
                          data-browser-access-menu=""
                          title="Let the agent use this browser"
                          onClick={() => {
                            setMenuOpen(false);
                            void onSetBrowserAccess(
                              !(thread.browserAccess !== false),
                            );
                          }}
                        >
                          Let the agent use this browser
                          {thread.browserAccess === false ? "" : " ✓"}
                        </button>
                      )}
                      {onSetBudget && !thread.ask && (
                        <button
                          type="button"
                          className={styles.menuItem}
                          role="menuitem"
                          data-budget-menu=""
                          title="Hard cap on spend, tokens, turns or minutes per run"
                          onClick={() => {
                            setMenuOpen(false);
                            setBudgetOpen(true);
                          }}
                        >
                          {thread.budget ? "Edit budget cap…" : "Set budget cap…"}
                        </button>
                      )}
                      {onSetCrossThreadInbound && (
                        <div
                          className={styles.menuInbound}
                          data-inbound-policy-menu=""
                        >
                          <div className={styles.menuInboundLabel}>
                            Messages from other threads
                          </div>
                          {(
                            [
                              ["accept", "Accept"],
                              ["queue-only", "Queue only"],
                              ["refuse", "Refuse"],
                            ] as const
                          ).map(([value, label]) => {
                            const current =
                              thread.crossThreadInbound === "queue-only" ||
                              thread.crossThreadInbound === "refuse"
                                ? thread.crossThreadInbound
                                : "accept";
                            return (
                              <button
                                key={value}
                                type="button"
                                className={styles.menuItem}
                                role="menuitemradio"
                                aria-checked={current === value}
                                data-inbound-policy={value}
                                data-active={current === value ? "true" : undefined}
                                onClick={() => {
                                  setMenuOpen(false);
                                  void onSetCrossThreadInbound(value);
                                }}
                              >
                                {label}
                              </button>
                            );
                          })}
                        </div>
                      )}
                      {onAddTaskRepo && taskTargets.length > 0 && !thread.ask && (
                        <div
                          className={`${styles.menuInbound} ${styles.taskAddRepo}`}
                          data-task-add-repo-menu=""
                        >
                          <div className={styles.menuInboundLabel}>
                            {taskGroup ? "Add repo to task" : "Continue task in another repo"}
                          </div>
                          {taskTargets.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              className={styles.menuItem}
                              role="menuitem"
                              data-task-add-repo={p.id}
                              onClick={() => {
                                setMenuOpen(false);
                                onAddTaskRepo(p.id);
                              }}
                            >
                              {p.name}
                            </button>
                          ))}
                        </div>
                      )}
                      {!isWorking && onRepeatSchedule && (
                        <button
                          type="button"
                          className={styles.menuItem}
                          role="menuitem"
                          data-repeat-schedule=""
                          onClick={() => {
                            setMenuOpen(false);
                            onRepeatSchedule();
                          }}
                        >
                          Schedule this prompt…
                        </button>
                      )}
                      {!isWorking && onDistillWorkflow && (
                        <button
                          type="button"
                          className={styles.menuItem}
                          role="menuitem"
                          data-distill-workflow=""
                          onClick={() => {
                            setMenuOpen(false);
                            onDistillWorkflow();
                          }}
                        >
                          Distill into workflow…
                        </button>
                      )}
                      {!isWorking && onDistillMemory && (
                        <button
                          type="button"
                          className={styles.menuItem}
                          role="menuitem"
                          data-distill-memory=""
                          onClick={() => {
                            setMenuOpen(false);
                            onDistillMemory();
                          }}
                        >
                          Save as memory…
                        </button>
                      )}
                      {!isWorking && (
                        <button
                          type="button"
                          className={styles.menuItem}
                          role="menuitem"
                          onClick={() => {
                            setMenuOpen(false);
                            void onSetArchived(!isArchived);
                          }}
                        >
                          {isArchived ? "Unarchive thread" : "Archive thread"}
                        </button>
                      )}
                      {!isWorking && (
                        <button
                          type="button"
                          className={`${styles.menuItem} ${styles.menuItemDanger}`}
                          role="menuitem"
                          onClick={() => setDeleteConfirm(true)}
                        >
                          Delete thread
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          )}
          </div>
          {workerCount > 0 && onOpenWorkers ? (
            <button
              type="button"
              className={`${styles.btn} ${styles.workersBtn}`}
              data-open-workers=""
              aria-label={workersLabel}
              title={workersLabel}
              onClick={onOpenWorkers}
            >
              {workersLabel}
            </button>
          ) : null}
          {thread.goal ? (
            <GoalChip
              goal={thread.goal}
              onClear={() => void onStartRun("/goal clear")}
            />
          ) : null}
        </div>
        <div className={styles.headerTrail}>
          <div className={styles.actions}>
          {/* Cost leads the cluster: when it appears, the actions to its
              right stay put. */}
          <CostBadge usage={detail.usage} />
          {!thread.ask && !isDraftHeader && (
          <NextGitActionButton
            thread={thread}
            isWorking={isWorking}
            remoteProject={Boolean(project?.remoteHost)}
            changesOpen={changesOpen}
            changesNonce={changesNonce}
            syncRefreshNonce={syncRefreshNonce}
            onFetchDiff={onFetchDiff}
            gitSyncInfo={gitSyncInfo}
            onViewChanges={onViewChanges}
            onPush={onPush}
            onCreatePr={onCreatePr}
            onPrProgress={onPrProgress}
            loadPrTemplate={
              project && onPrTemplate
                ? () => onPrTemplate(project.path)
                : undefined
            }
            onPrChecks={onPrChecks}
            onPrStatus={onPrStatus}
            onPrMerge={onPrMerge}
            onStartRun={onStartRun}
            providerName={
              providers.find((p) => p.id === threadProviderRef(thread))?.name ??
              thread.provider
            }
            onPushed={() => setSyncRefreshNonce((n) => n + 1)}
            onMore={hasDetails ? () => setDetailsOpen(true) : undefined}
            prRequest={prRequest}
          />
          )}
          {onStopSpec && thread.spec && !thread.ask && (
            <button
              type="button"
              className={styles.btn}
              data-spec-exit-btn=""
              onClick={() => void onStopSpec(thread.id)}
            >
              Exit spec mode
            </button>
          )}
          {onFork && !isWorking && !isDraftHeader ? (
            <HeaderForkControl
              thread={thread}
              providers={providers}
              onFork={onFork}
            />
          ) : null}
          {ring?.view.warn ? ringBadge : null}
          {hasDetails ? (
          <div className={styles.detailsWrap} ref={detailsRef}>
            <button
              type="button"
              className={styles.iconBtn}
              data-thread-details-btn=""
              data-active={detailsOpen ? "true" : undefined}
              aria-haspopup="dialog"
              aria-expanded={detailsOpen}
              aria-label={
                headerBehind > 0
                  ? `Thread details: ${headerBehind} behind upstream`
                  : "Thread details"
              }
              title={
                headerBehind > 0
                  ? `Thread details · ${headerBehind} behind upstream`
                  : "Thread details"
              }
              data-attention={headerBehind > 0 ? "" : undefined}
              onClick={() => setDetailsOpen((v) => !v)}
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="8" cy="8" r="5.75" />
                <path d="M8 7.25v3.5M8 5.25h.01" />
              </svg>
              {headerBehind > 0 ? (
                <span className={styles.attentionDot} data-attention-dot="" aria-hidden />
              ) : thread.notes ? (
                <span className={styles.notesDot} data-notes-dot="" aria-hidden />
              ) : null}
            </button>
            {detailsOpen && (
              <div
                className={styles.detailsCard}
                role="dialog"
                aria-label="Thread details"
                data-thread-details=""
              >
                <section className={styles.detailsSection}>
                  <div className={styles.detailsHeading}>Workspace</div>
                  {worktree.rows ? (
                    <div className={styles.detailsRow}>{worktree.rows.workspace}</div>
                  ) : worktree.toolbar ? (
                    <div className={styles.detailsRow}>{worktree.toolbar}</div>
                  ) : null}
                  {thread.sandbox || (ring && !ring.view.warn) ? (
                    <div className={styles.detailsKv}>
                      <span className={styles.detailsKey}>
                        {thread.sandbox ? "Sandbox" : "Context"}
                      </span>
                      {thread.sandbox && <SandboxBadge sandbox={thread.sandbox} />}
                      <span className={styles.detailsKvEnd}>
                        {ring && !ring.view.warn ? ringBadge : null}
                      </span>
                    </div>
                  ) : null}
                </section>
                <section className={styles.detailsSection}>
                  <div className={styles.detailsHeading}>Version control</div>
                  {worktree.rows ? (
                    <div className={styles.detailsRow}>{worktree.rows.versionControl}</div>
                  ) : null}
                  {gitSyncInfo && gitFetch ? (
                    <div className={styles.detailsKv}>
                      <span className={styles.detailsKey}>Status</span>
                      <span className={styles.detailsStatus} data-details-status="">
                        {detailsGit
                          ? `${detailsGit.changed} changed${
                              detailsGit.sync?.hasUpstream ? " · " : ""
                            }`
                          : ""}
                      </span>
                      <SyncPill
                        threadId={thread.id}
                        gitSyncInfo={gitSyncInfo}
                        gitFetch={gitFetch}
                        refreshNonce={syncRefreshNonce}
                      />
                    </div>
                  ) : null}
                  {!thread.ask && !project?.remoteHost && detailsGit ? (
                    <div className={styles.detailsActions}>
                      {detailsGit.changed > 0 && onViewChanges ? (
                        <button
                          type="button"
                          className={`${styles.btn} ${styles.btnPrimary}`}
                          data-details-commit=""
                          disabled={isWorking}
                          onClick={() => {
                            setDetailsOpen(false);
                            onViewChanges();
                          }}
                        >
                          Commit {detailsGit.changed}{" "}
                          {detailsGit.changed === 1 ? "file" : "files"}
                        </button>
                      ) : null}
                      {thread.branch &&
                      (!detailsGit.sync?.hasUpstream ||
                        (detailsGit.sync.ahead ?? 0) > 0) ? (
                        <button
                          type="button"
                          className={styles.btn}
                          data-details-push=""
                          disabled={isWorking}
                          onClick={() => {
                            void onPush().then(
                              () => setSyncRefreshNonce((n) => n + 1),
                              () => {},
                            );
                          }}
                        >
                          Push
                        </button>
                      ) : null}
                      {thread.worktreePath && thread.prNumber == null ? (
                        <button
                          type="button"
                          className={styles.btn}
                          data-details-create-pr=""
                          disabled={isWorking}
                          onClick={() => {
                            setDetailsOpen(false);
                            setPrRequest((n) => n + 1);
                          }}
                        >
                          Create PR
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  {headerCommands.length > 0 ? (
                    <div className={styles.detailsRow}>
                      <div className={styles.quickActions} data-thread-commands="">
                        {headerCommands.map((action) => {
                          const running = commandRunningId === action.id;
                          return (
                            <button
                              key={action.id}
                              type="button"
                              className={styles.btn}
                              data-thread-command={action.id}
                              title={action.command}
                              disabled={isWorking || Boolean(commandRunningId)}
                              onClick={() => runHeaderCommand(action.id)}
                            >
                              {running ? `${action.name}…` : action.name}
                            </button>
                          );
                        })}
                        {commandError ? (
                          <span
                            className={styles.commandError}
                            data-thread-command-error=""
                            role="alert"
                          >
                            {commandError}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                  {approveCommandId && repoConfig?.hash ? (
                    <div
                      className={styles.permissionCard}
                      role="alertdialog"
                      aria-label="Approve repo commands"
                      data-repo-config-approve=""
                    >
                      <div className={styles.permissionHead}>
                        Run commands from this repo&apos;s{" "}
                        {(repoConfig.sources ?? ["solenta.json"]).join(" and ")}?
                      </div>
                      <p className={styles.repoApproveNote}>
                        These come from a checked-in file, so anyone who
                        can push to the repo can change them. You will be
                        asked again if they change.
                      </p>
                      <ul className={styles.repoApproveList}>
                        {repoCommandsShown.map((a) => (
                          <li key={a.id}>
                            <span>{a.name}</span>
                            <code>{a.command}</code>
                          </li>
                        ))}
                      </ul>
                      <div className={styles.permissionActions}>
                        <button
                          type="button"
                          className={styles.permissionAllow}
                          data-repo-config-approve-run=""
                          onClick={() =>
                            runHeaderCommand(approveCommandId, repoConfig.hash)
                          }
                        >
                          Approve and run
                        </button>
                        <button
                          type="button"
                          className={styles.permissionDeny}
                          onClick={() => setApproveCommandId(null)}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : null}
                </section>
                      {onSetNotes && (
                        <button
                          type="button"
                          className={styles.detailsNotesBtn}
                          data-thread-notes-btn=""
                          data-has-notes={thread.notes ? "true" : undefined}
                          data-has-pins={displayPins.length ? String(displayPins.length) : undefined}
                          data-active={notesOpen ? "true" : undefined}
                          aria-expanded={notesOpen}
                          aria-label="Thread notes"
                          title="Thread notes"
                          onMouseDown={(e) => {
                            // Keep the textarea from blurring before this click, so
                            // toggle-close does not immediately re-open.
                            if (notesOpenRef.current) e.preventDefault();
                          }}
                          onClick={toggleNotes}
                        >
                          <svg
                            width="14"
                            height="14"
                            viewBox="0 0 16 16"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d="M4 2.5h8A1.5 1.5 0 0 1 13.5 4v9A1.5 1.5 0 0 1 12 14.5H4A1.5 1.5 0 0 1 2.5 13V4A1.5 1.5 0 0 1 4 2.5Z" />
                            <path d="M5.5 6h5M5.5 8.5h5M5.5 11h3" />
                          </svg>
                          <span>Notes</span>
                          <span className={styles.detailsNotesMeta}>
                            {thread.notes
                              ? "1 note"
                              : displayPins.length
                                ? `${displayPins.length} pinned`
                                : "Add a note"}
                          </span>
                        </button>
                      )}
                {worktree.rows ? (
                  <div className={styles.detailsDanger}>{worktree.rows.danger}</div>
                ) : null}
              </div>
            )}
          </div>
          ) : null}
          </div>
          <div className={styles.headerDivider} aria-hidden />
          <button
            type="button"
            className={styles.toggleBtn}
            data-terminal-toggle=""
            data-active={terminalLeaf ? "true" : undefined}
            aria-pressed={Boolean(terminalLeaf)}
            aria-label="Terminal"
            title={terminalLeaf ? "Close terminal" : "Open terminal"}
            onClick={handleToggleTerminal}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
              <path d="M5 6.5 7 8.25 5 10M8.5 10.5H11" />
            </svg>
          </button>
          {onToggleAgentsPanel ? null : (
            <ViewsMenu
              layout={layout}
              onOpen={handleOpenPane}
              onReset={handleResetLayout}
            />
          )}
          {onToggleAgentsPanel ? (
            <div className={styles.panelSplit} data-panel-split="">
            <button
              type="button"
              className={styles.toggleBtn}
              data-agents-panel-toggle=""
              data-active={agentsPanelOpen ? "true" : undefined}
              aria-pressed={Boolean(agentsPanelOpen)}
              aria-label="Right panel"
              title={`${agentsPanelOpen ? "Hide" : "Show"} right panel (${bindingLabel("agents.toggle", true)})`}
              onClick={onToggleAgentsPanel}
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="2.5" y="2.5" width="11" height="11" rx="2" />
                <path d="M10 2.5v11" />
              </svg>
            </button>
            <ViewsMenu
              compact
              layout={layout}
              onOpen={handleOpenPane}
              onReset={handleResetLayout}
            />
            </div>
          ) : null}
        </div>
      </header>
      {computer && <RemoteThreadStatus key={computer.key} computer={computer} stale={Boolean(detailError)}
        onReconnect={onReconnectComputer} onConnections={onComputerConnections} />}
      {worktree.banner}

      {(displayPins.length > 0 || pinError) && (
        <div className={styles.notesPanel} data-thread-pins="">
          <div className={styles.pinsHeader}>Pins</div>
          {displayPins.length > 0 ? (
            <ul className={styles.pinsList}>
              {displayPins.map((pin) => {
                const available = isPinAvailable(pin, messageIds);
                const labeling = pinLabelId === pin.messageId;
                return (
                  <li
                    key={pin.messageId}
                    className={styles.pinRow}
                    data-thread-pin={pin.messageId}
                    data-pin-stale={available ? undefined : ""}
                  >
                    {labeling ? (
                      <input
                        className={styles.pinLabelInput}
                        data-thread-pin-label-input=""
                        aria-label="Pin label"
                        value={pinLabelDraft}
                        autoFocus
                        maxLength={THREAD_MESSAGE_PIN_LABEL_MAX}
                        onChange={(e) => setPinLabelDraft(e.target.value)}
                        onBlur={() => commitPinLabel(pin.messageId, pinLabelDraft)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            commitPinLabel(pin.messageId, pinLabelDraft);
                          } else if (e.key === "Escape") {
                            e.preventDefault();
                            setPinLabelId(null);
                            setPinLabelDraft("");
                          }
                        }}
                      />
                    ) : (
                      <button
                        type="button"
                        className={styles.pinJump}
                        data-thread-pin-jump=""
                        disabled={!available}
                        title={
                          available
                            ? "Jump to this message"
                            : "This message is no longer in the transcript"
                        }
                        onClick={() => handleJumpPin(pin)}
                      >
                        {pinDisplayText(pin)}
                        {available ? "" : " (unavailable)"}
                      </button>
                    )}
                    <button
                      type="button"
                      className={styles.msgAction}
                      data-thread-pin-label=""
                      aria-label="Label pin"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setPinLabelId(pin.messageId);
                        setPinLabelDraft(pin.label ?? "");
                      }}
                    >
                      Label
                    </button>
                    <button
                      type="button"
                      className={styles.msgAction}
                      data-thread-pin-unpin=""
                      aria-label="Unpin message"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() =>
                        applyPins(unpinMessage(displayPins, pin.messageId))
                      }
                    >
                      Unpin
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {pinError ? (
            <div className={styles.notesSaveError}>
              <span
                className={styles.permissionGuardrail}
                data-thread-pins-error=""
              >
                {pinError}
              </span>
              <button
                type="button"
                className={styles.retryBtn}
                data-thread-pins-retry=""
                disabled={pinSaving}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  const retryPins =
                    pinDraft ??
                    pinFailedRef.current[thread.id]?.pins ??
                    displayPins;
                  void persistPins(thread.id, retryPins);
                }}
              >
                Retry
              </button>
            </div>
          ) : null}
        </div>
      )}

      {notesOpen && onSetNotes && (
        <div className={styles.notesPanel} data-thread-notes-panel="">
          <textarea
            className={styles.notesInput}
            data-thread-notes-input=""
            maxLength={THREAD_NOTES_MAX}
            aria-label="Thread notes"
            autoFocus
            placeholder="Scratch notes - why this is snoozed, what to do next…"
            value={notesDraft}
            disabled={notesSaving}
            onChange={(e) => {
              setNotesDraft(e.target.value);
              if (notesError) setNotesError(null);
            }}
            onBlur={(event) => {
              if (!presentationHiddenRef.current && event.currentTarget.isConnected) {
                closeNotes(true);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                closeNotes(false);
              }
            }}
          />
          {notesError ? (
            <div className={styles.notesSaveError}>
              <span
                className={styles.permissionGuardrail}
                data-thread-notes-error=""
              >
                {notesError}
              </span>
              <button
                type="button"
                className={styles.retryBtn}
                data-thread-notes-retry=""
                disabled={notesSaving}
                onMouseDown={(e) => {
                  // Keep blur from starting a second persist before this click.
                  e.preventDefault();
                }}
                onClick={() => closeNotes(true)}
              >
                Retry
              </button>
            </div>
          ) : null}
        </div>
      )}

      <PaneWorkspace
        layout={layout}
        focusedId={focusedId}
        onChange={handlePaneChange}
        onFocus={setFocusedId}
        renderPane={(leaf) => {
          if (leaf.type === "browser") {
            return (
              <BrowserPane
                threadId={detail?.thread.id ?? ""}
                preview={preview}
                devServerStatus={devServerStatus}
                listLocalServers={listLocalServers}
                onAttachScreenshot={
                  onSaveAttachmentImage ? attachBrowserScreenshot : undefined
                }
                onAttachElement={attachBrowserElement}
                browserAccess={thread.browserAccess !== false}
                onSetBrowserAccess={onSetBrowserAccess}
              />
            );
          }
          if (leaf.type === "simulator") {
            if (!simulator) return <PanePlaceholder type="simulator" />;
            return (
              <SimulatorPane
                threadId={detail?.thread.id ?? ""}
                api={simulator}
                status={simulatorStatus}
              />
            );
          }
          if (leaf.type === "diff") {
            return (
              <ChangesPanel
                open
                embedded={leaves(layout).length > 1}
                threadId={detail?.thread.id ?? null}
                threadTitle={detail?.thread.title ?? ""}
                threadBranch={detail?.thread.branch ?? null}
                threadBaseBranch={detail?.thread.baseBranch ?? null}
                threadWorktreePath={detail?.thread.worktreePath ?? null}
                planText={planTextOf(detail)}
                openNonce={changesNonce}
                focus={diffFocus}
                onFetchDiff={onFetchDiff}
                onFetchReviewContext={onFetchReviewContext}
                onFetchImageDiff={onFetchImageDiff}
                onSetReviewAccepted={onSetReviewAccepted}
                onCommit={onCommitChanges}
                onStagedPathsChange={onStagedPathsChange}
                onRevert={onRevertFile}
                onRevertHunk={onRevertHunk}
                onSuggest={onSuggestCommitMessage}
                onCommitAndPr={canCommitAndPr ? handleCommitAndPr : undefined}
                prSteps={canCommitAndPr ? commitAndPrSteps : null}
                onComment={
                  isArchived || !detail ? undefined : handleDiffComment
                }
              />
            );
          }
          if (leaf.type === "files" && filesApi && detail) {
            return (
              <FilesPane
                key={detail.thread.id}
                threadId={detail.thread.id}
                api={filesApi}
                remote={Boolean(project?.remoteHost)}
                reveal={filesReveal}
                onAddToPrompt={
                  isArchived
                    ? undefined
                    : (comment) =>
                        setReviewComments(detail.thread.id, (prev) => [
                          ...prev,
                          comment,
                        ])
                }
              />
            );
          }
          if (leaf.type === "terminal" && terminalApi) {
            return (
              <TerminalPane
                threadId={detail?.thread.id ?? null}
                api={terminalApi}
                reveal={terminalReveal}
                onFix={onFixSuggestion}
                onAddToPrompt={
                  isArchived
                    ? undefined
                    : (tid, text) =>
                        setContextChips(tid, (prev) => [
                          ...prev,
                          {
                            id:
                              typeof crypto !== "undefined" && crypto.randomUUID
                                ? crypto.randomUUID()
                                : `term-${Date.now()}`,
                            kind: "terminal",
                            text,
                          },
                        ])
                }
              />
            );
          }
          if (leaf.type !== "chat") {
            return <PanePlaceholder type={leaf.type} />;
          }
          return (
            <div
              className={styles.chatSlot}
              data-pane-chat=""
              data-draft-hero={emptyMessages && !hasTimeline && !activeCard ? "" : undefined}
            >
      {showWorkerNav && (
        <div className={styles.handoffBanner} data-worker-nav="">
          <span className={styles.handoffBannerText}>
            {handoffSource ? (
              <>
                {workerNavLabel}{" "}
                <button
                  type="button"
                  className={styles.handoffLink}
                  data-task-source={handoffSource.id}
                  onClick={() => onSelectThread?.(handoffSource.id)}
                >
                  {handoffSource.title}
                </button>
              </>
            ) : (
              <span data-worker-nav-missing="">
                Task is no longer available
              </span>
            )}
          </span>
        </div>
      )}
      {farLinks && (farLinks.workers.length > 0 || farLinks.lead || farLinks.from) ? (
        <div className={styles.handoffBanner} data-far-links="">
          <span className={styles.handoffBannerText}>
            {farLinks.lead ? (
              <span data-far-lead="">
                From{" "}
                <FarLinkButton link={farLinks.lead} label={farLinks.lead.title} onOpen={onSelectThread} attr="data-far-lead-open" />
              </span>
            ) : null}
            {farLinks.from ? (
              <span data-far-from="">
                Teleported here from{" "}
                <FarLinkButton link={farLinks.from} label="the original" onOpen={onSelectThread} attr="data-far-from-open" />
              </span>
            ) : null}
            {farLinks.workers.length > 0 ? (
              <span data-far-workers="">
                {farLinks.workers.length === 1 ? "Worker on another computer: " : "Workers on other computers: "}
                {farLinks.workers.map((w, i) => (
                  <span key={w.id}>
                    {i > 0 ? ", " : null}
                    <FarLinkButton
                      link={w}
                      label={`${w.title} on ${w.host ?? "another computer"}${w.status ? ` · ${w.status}` : ""}`}
                      onOpen={onSelectThread}
                      attr="data-far-worker"
                    />
                  </span>
                ))}
              </span>
            ) : null}
          </span>
        </div>
      ) : null}
      {taskGroup && (
        <div className={styles.handoffBanner} data-task-group="">
          <div className={styles.handoffBannerText}>
            <strong>Multi-repo task</strong> · {taskGroup.members.length} repos
            {taskGroup.prsTotal > 0
              ? ` · ${taskGroup.prsMerged} of ${taskGroup.prsTotal} PRs merged`
              : " · no PRs yet"}
            <ul className={styles.taskMembers}>
              {taskGroup.members.map((m) => (
                <li key={m.id} data-task-member={m.id}>
                  {m.current ? (
                    <strong>{m.projectName}</strong>
                  ) : (
                    <button
                      type="button"
                      className={styles.handoffLink}
                      title={m.title}
                      onClick={() => onSelectThread?.(m.id)}
                    >
                      {m.projectName}
                    </button>
                  )}{" "}
                  {m.status}
                  {m.prs.map((pr) => (
                    <span key={`${pr.repo ?? ""}#${pr.number}`}>
                      {" · "}
                      {pr.url ? (
                        <a
                          className={styles.handoffLink}
                          href={pr.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          #{pr.number}
                        </a>
                      ) : (
                        `#${pr.number}`
                      )}
                      {pr.state ? ` ${pr.state.toLowerCase()}` : ""}
                    </span>
                  ))}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {showHandoffBanner && (
        <div className={styles.handoffBanner} data-handoff-banner="">
          <span className={styles.handoffBannerText}>
            {handoffSource ? (
              <>
                Forked from{" "}
                <button
                  type="button"
                  className={styles.handoffLink}
                  data-handoff-source={handoffSource.id}
                  onClick={() => onSelectThread?.(handoffSource.id)}
                >
                  {handoffSource.title}
                </button>
              </>
            ) : (
              <span data-handoff-missing="">
                Forked from a deleted thread
              </span>
            )}
          </span>
          <button
            type="button"
            className={styles.handoffDismiss}
            aria-label="Dismiss handoff banner"
            title="Dismiss handoff banner"
            onClick={() => setHandoffBannerDismissed(true)}
          >
            ×
          </button>
        </div>
      )}

      {shownRecap && (
        <div className={styles.handoffBanner} data-thread-recap="">
          <div className={styles.handoffBannerText}>
            <strong>Recap</strong>
            <div className={styles.recapText}>{shownRecap.text}</div>
          </div>
          <button
            type="button"
            className={styles.handoffDismiss}
            aria-label="Dismiss recap"
            title="Dismiss recap"
            onClick={() => setShownRecap(null)}
          >
            ×
          </button>
        </div>
      )}

      {find.bar}
      {detail && (
        <TurnRail
          turns={railTurns}
          bodyRef={bodyRef}
          start={start}
          query={jumpQuery}
          onQueryChange={setJumpQuery}
          onJump={handleTurnJump}
        />
      )}

      {detail && (
        <DivergenceCard
          key={`${detail.thread.id}:${presentationKey}`}
          detail={detail}
          peers={comparePeers}
          providers={providers}
          onPeekThread={onPeekThread}
        />
      )}

      <div
        className={styles.body}
        data-thread-body=""
        ref={setBodyRef}
        onScroll={onBodyScroll}
        onClick={(e) => openClickedImage(e.target)}
        onContextMenu={(e) => onBodyContextMenu(e)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          if (openClickedImage(e.target)) e.preventDefault();
        }}
      >
        {emptyMessages && !hasTimeline && !activeCard && (
          <div className={styles.heroDraft} data-draft-hero-title="">
            {project?.scratch ? (
              <>
                <h1 className={styles.heroTitle}>What should we build?</h1>
                <p className={styles.heroHint} data-hero-scratch="">
                  No project: this thread runs in an empty scratch folder.{" "}
                  <DraftProjectChooser
                    current={null}
                    label="Pick a project"
                    projects={heroProjects ?? []}
                    onPick={
                      onMoveDraftToProject
                        ? (id) => onMoveDraftToProject(thread.id, id)
                        : undefined
                    }
                  />
                </p>
              </>
            ) : (
              <>
                {project ? (
                  <MemoryPill projectPath={project.path} label={projectSlug} />
                ) : null}
                <h1 className={styles.heroTitle}>
                  What should we build in{" "}
                  <DraftProjectChooser
                    current={project}
                    projects={heroProjects ?? []}
                    onPick={
                      onMoveDraftToProject
                        ? (id) => onMoveDraftToProject(thread.id, id)
                        : undefined
                    }
                    onStartWithoutProject={
                      onStartWithoutProject
                        ? () => onStartWithoutProject(thread.id)
                        : undefined
                    }
                  />
                  ?
                </h1>
                <p className={styles.heroHint}>
                  Every agent here starts where the last one stopped.
                </p>
              </>
            )}
          </div>
        )}

        {hiddenCount > 0 && (
          <div className={styles.showEarlier}>
            <button
              type="button"
              className={styles.showEarlierBtn}
              data-show-earlier=""
              data-hidden-count={hiddenCount}
              onClick={() => {
                fullWindowThread.current = threadId;
                showEarlier();
              }}
            >
              {`Show ${hiddenCount} earlier ${hiddenCount === 1 ? "message" : "messages"}`}
            </button>
          </div>
        )}

        {/*
         * The local tail window (hiddenCount) is exhausted, but the server
         * holds more (#1786): offer to fetch the previous page over IPC
         * instead of silently having nothing further to show.
         */}
        {hiddenCount === 0 && detail?.hasOlderMessages && (
          <div className={styles.showEarlier}>
            <button
              type="button"
              className={styles.showEarlierBtn}
              data-load-older=""
              disabled={loadingOlderMessages}
              onClick={() => {
                if (!threadId || !onLoadOlderMessages || loadingOlderMessages) {
                  return;
                }
                setLoadingOlderMessages(true);
                Promise.resolve(onLoadOlderMessages(threadId)).finally(() =>
                  setLoadingOlderMessages(false),
                );
              }}
            >
              {loadingOlderMessages ? "Loading…" : "Load older messages"}
            </button>
          </div>
        )}

        {hiddenCount === 0 && !detail?.hasOlderMessages && worktreeLine}

        {displayTimeline.map((entry) => {
          if (entry.kind === "group") {
            const runId = entry.group.runId;
            const runCollapsed =
              runId != null && isRunCollapsed(collapsedRuns, runId);
            const runHeader = headerByMessageId.get(entry.group.messages[0]!.id);
            if (runCollapsed && !runHeader) return null;
            const groupKey = `group:${entry.group.id}`;
            return (
              <Fragment key={groupKey}>
                {runHeader && (
                  <RunHeaderRow
                    header={runHeader}
                    collapsed={runCollapsed}
                    onToggle={() =>
                      setCollapsedRuns((prev) =>
                        toggleRunCollapsed(prev, runHeader.runId),
                      )
                    }
                  />
                )}
                {!runCollapsed && (
                  <ToolGroupRow
                    group={entry.group}
                    working={isWorking}
                    expanded={expandedGroups.has(entry.group.id)}
                    verbose={verboseTools}
                    animateIn={!seenEntryKeys.current.has(groupKey)}
                    onToggle={() =>
                      setExpandedGroups((prev) => {
                        const next = new Set(prev);
                        if (next.has(entry.group.id)) next.delete(entry.group.id);
                        else next.add(entry.group.id);
                        return next;
                      })
                    }
                    onLoadImage={onLoadImage}
                    latestRunningToolId={latestRunningToolId}
                    latestThinkingId={latestThinkingId}
                  />
                )}
              </Fragment>
            );
          }
          if (entry.kind === "message") {
            const isOverflowSurface =
              entry.message.role === "event" &&
              overflowEventId != null &&
              entry.message.id === overflowEventId;
            const isUpgradeSurface =
              !isOverflowSurface &&
              entry.message.role === "event" &&
              upgradeEventId != null &&
              entry.message.id === upgradeEventId;
            const isWriterLockSurface =
              !isOverflowSurface &&
              !isUpgradeSurface &&
              entry.message.role === "event" &&
              writerLockEventId != null &&
              entry.message.id === writerLockEventId;
            const isRetrySurface =
              !isOverflowSurface &&
              !isUpgradeSurface &&
              !isWriterLockSurface &&
              entry.message.role === "event" &&
              retryEventId != null &&
              entry.message.id === retryEventId;
            const configuration = configurations.byMessageId.get(entry.message.id);
            const modelBoundary = configurations.boundaryByMessageId.get(entry.message.id);
            // A queued/replayed run can start at this event. Even when its
            // divider deduplicates, it still needs the shared run-header path.
            const isConfigurationEvent =
              entry.message.role === "event" && Boolean(entry.message.runConfiguration);
            const bar = barByMessageId.get(entry.message.id);
            const runHeader = headerByMessageId.get(entry.message.id);
            const runId = entry.message.runId;
            const runCollapsed =
              runId != null && isRunCollapsed(collapsedRuns, runId);
            if (runCollapsed && !runHeader) return null;
            const focusTurn = focusTurnByFirstId.get(entry.message.id);
            const focusHidden = hiddenFocusActivity.has(entry.message.id);
            if (focusHidden && !focusTurn) return null;
            return (
              <Fragment key={entry.message.id}>
                {modelBoundary && (
                  <section
                    className={styles.sessionBoundary}
                    data-message-id={isConfigurationEvent ? entry.message.id : undefined}
                    role="separator"
                    aria-label="Model and effort"
                  >
                    {runConfigurationLabel(modelBoundary)}
                  </section>
                )}
                {runHeader && (
                  <RunHeaderRow
                    header={runHeader}
                    collapsed={runCollapsed}
                    onToggle={() =>
                      setCollapsedRuns((prev) =>
                        toggleRunCollapsed(prev, runHeader.runId),
                      )
                    }
                  />
                )}
                {focusTurn && !focusTurn.live && (
                  <FocusTurnRow
                    turn={focusTurn}
                    collapsed={focusHidden}
                    onToggle={() =>
                      setExpandedFocusTurns((prev) => {
                        const next = new Set(prev);
                        if (next.has(focusTurn.key)) next.delete(focusTurn.key);
                        else next.add(focusTurn.key);
                        return next;
                      })
                    }
                  />
                )}
                {!runCollapsed && !focusHidden && !isConfigurationEvent && (
                  <>
                    <div
                      data-message-id={entry.message.id}
                      data-revealed-message={
                        revealTargetId === entry.message.id ? "" : undefined
                      }
                      className={
                        entry.message.id !== streamingMessageId &&
                        entry.message.id !== latestRunningToolId &&
                        entry.message.id !== latestThinkingId
                          ? styles.settledRow
                          : undefined
                      }
                    >
                    <MessageBlock
                      message={entry.message}
                      burstPosition={userBursts.get(entry.message.id)}
                      cliCommands={cliCommands}
                      autoExpandTool={
                        verboseTools ||
                        entry.message.id === latestRunningToolId ||
                        entry.message.id === latestThinkingId
                      }
                      activityOpen={
                        verboseTools || revealTargetId === entry.message.id
                      }
                      animateIn={!seenEntryKeys.current.has(entry.message.id)}
                      streaming={entry.message.id === streamingMessageId}
                      onLoadImage={onLoadImage}
                      onLoadAttachmentImage={onLoadAttachmentImage}
                      onSelectThread={onSelectThread}
                      onOpenAutomations={onOpenAutomations}
                      onShowUser={isArchived ? undefined : handleShowUser}
                      onIntegrateWorker={onIntegrateWorker}
                      pinned={pinnedIds.has(entry.message.id)}
                      onTogglePin={
                        onSetMessagePins &&
                        (entry.message.role === "user" ||
                          entry.message.role === "assistant") &&
                        !entry.message.thinking
                          ? () => handleTogglePin(entry.message)
                          : undefined
                      }
                      eventActionLabel={
                        isOverflowSurface
                          ? "Fork to fresh context"
                          : isUpgradeSurface
                            ? "Upgrade Codex"
                            : isRetrySurface
                              ? "Retry turn"
                              : undefined
                      }
                      eventActionTitle={
                        isOverflowSurface
                          ? "Fork this thread with recent history in a fresh context"
                          : isUpgradeSurface
                            ? "Copy `codex update` to the clipboard"
                            : isRetrySurface
                              ? retryTitle
                              : undefined
                      }
                      onEventAction={
                        isOverflowSurface
                          ? handleForkFresh
                          : isUpgradeSurface
                            ? handleUpgradeCli
                            : isRetrySurface
                              ? handleRetry
                              : undefined
                      }
                      canEdit={
                        Boolean(onRewindAndResubmit) &&
                        isEditableUserMessage(
                          entry.message,
                          detail.thread.status,
                        )
                      }
                      confirming={rewindConfirm?.messageId === entry.message.id}
                      onRequestResubmit={
                        onRewindAndResubmit
                          ? handleRequestResubmit
                          : undefined
                      }
                      onCancelConfirm={handleRewindCancel}
                      metaAgent={configuration?.provider ?? null}
                      metaModel={configuration?.model ?? null}
                      metaEffort={configuration?.reasoningEffort ?? null}
                      metaDuration={
                        entry.message.runId
                          ? (durationByRunId.get(entry.message.runId) ?? null)
                          : null
                      }
                      provenance={
                        provenanceById.get(entry.message.id) ?? null
                      }
                      threadId={threadId}
                      onAddCommandOutput={
                        isArchived ? undefined : addCommandOutput
                      }
                      onReply={
                        entry.message.role === "assistant"
                          ? handleReply
                          : undefined
                      }
                      onCiteSelection={
                        entry.message.role === "assistant"
                          ? handleCiteSelection
                          : undefined
                      }
                      onWaitWhat={
                        entry.message.role === "assistant"
                          ? handleWaitWhat
                          : undefined
                      }
                      onForkFrom={
                        entry.message.role === "assistant" && !isWorking
                          ? handleForkFrom
                          : undefined
                      }
                    />
                    </div>
                    {bar && (
                      <>
                        <ReviewBarStrip
                          bar={bar}
                          isWorking={isWorking}
                          expanded={openTurnSha === bar.sha}
                          onReview={() => {
                            if (onFetchTurnDiff) {
                              setOpenTurnSha((prev) =>
                                prev === bar.sha ? null : bar.sha,
                              );
                              return;
                            }
                            onViewChanges?.();
                          }}
                          onUndo={() => {
                            if (!bar.undoSha || isWorking || restorePending)
                              return;
                            setRestoreError(null);
                            setRestoreConfirm(bar);
                          }}
                        />
                        {openTurnSha === bar.sha && onFetchTurnDiff ? (
                          <Suspense fallback={null}>
                            <TurnDiffPanel
                              threadId={detail.thread.id}
                              sha={bar.sha}
                              turn={bar.turn}
                              mode={turnDiffMode}
                              onModeChange={handleTurnDiffModeChange}
                              onFetch={onFetchTurnDiff}
                            />
                          </Suspense>
                        ) : null}
                      </>
                    )}
                  </>
                )}
              </Fragment>
            );
          }
          if (entry.kind === "artifacts") {
            const key = `artifacts:${entry.key}`;
            return (
              <RunArtifacts
                key={key}
                threadId={detail.thread.id}
                group={entry}
                allArtifacts={detail.artifacts ?? []}
                animateIn={!seenEntryKeys.current.has(key)}
              />
            );
          }
          return null;
        })}

        <SuggestedWorkStrip
          suggestions={thread.suggestions}
          onStart={onStartSuggestion}
          onFile={onFileSuggestion}
          onDismiss={onDismissSuggestion}
        />

        {thread.mcpProposals?.map((proposal) => (
          <McpProposalCard key={`${thread.id}:${proposal.id}`} threadId={thread.id} proposal={proposal} onResolve={onResolveMcpProposal} />
        ))}

        {thread.spec && !thread.ask ? (
          <SpecCard
            thread={thread}
            onReviewSpec={onReviewSpec}
            onDispatchSpec={onDispatchSpec}
            onConvergeSpec={onConvergeSpec}
            onStopSpec={onStopSpec}
            onSpecArtifact={onSpecArtifact}
          />
        ) : null}

        {thread.pendingExternalApproval ? (
          <ExternalApprovalCard thread={thread} />
        ) : null}

        {thread.ask ? (
          <AskCard
            thread={thread}
            onStopAsk={onStopAsk}
            promoteWorktree={
              resolveDefaultWorktree(project, defaultWorktree === true) &&
              !project?.remoteHost
            }
          />
        ) : null}

        {(thread.btw ?? []).map((card) => (
          <BtwSideCard
            key={card.id}
            threadId={thread.id}
            card={card}
            onDismiss={onDismissBtw}
            onPromote={onPromoteBtw}
          />
        ))}

        {thread.teach && !thread.ask ? (
          <TeachCard
            thread={thread}
            onStopTeach={onStopTeach}
            onRequestTeachReview={onRequestTeachReview}
          />
        ) : null}

        {!thread.ask ? (
          <BudgetCard
            detail={detail}
            open={budgetOpen}
            onClose={() => setBudgetOpen(false)}
            onSetBudget={onSetBudget}
          />
        ) : null}

        {!thread.ask && !thread.teach ? (
          <FeltEstimateCard
            thread={thread}
            onSetFeltEstimate={onSetFeltEstimate}
          />
        ) : null}

        {/* A pending plan prompt already shows the plan — don't show it twice. */}
        {(thread.planSteps?.length || thread.plan) &&
        !detail.pendingPermission?.plan ? (
          <PlanCard
            key={thread.id}
            thread={thread}
            forceOpen={revealPlan}
          />
        ) : null}

        {/*
          Persisted question (issue #647): grok/kimi ended their turn after
          asking, so answering is the next message — not a permission answer.
          A live permission prompt wins: that one is blocking a running CLI.
        */}
        {!detail.pendingPermission && thread.pendingQuestion && !cardDeferred ? (
          <QuestionPrompt
            key={`${thread.id}:${thread.pendingQuestion.id}`}
            requestId={thread.pendingQuestion.id}
            questions={thread.pendingQuestion.questions}
            onAnswer={async (answers, attachments) => {
              // The Answer button gates on every question being answered, so
              // an empty text means nothing was picked — never start a turn
              // with an empty prompt. Paths in the answer values keep
              // file-only submits valid (issue #1219).
              const text = formatQuestionAnswer(answers);
              if (text) await onStartRun(text, undefined, attachments);
            }}
            onDismiss={() => onClearQuestion()}
            {...questionAttach}
          />
        ) : null}

        {thread.pendingSecret && onAnswerSecret ? (
          <SecretPrompt
            key={`${thread.id}:${thread.pendingSecret.id}`}
            card={thread.pendingSecret}
            onAnswer={(value) => onAnswerSecret(thread.pendingSecret!.id, value)}
          />
        ) : null}

        {cardDeferred ? null : detail.pendingPermission?.inputRequest ? (
          <InputPrompt
            key={`${thread.id}:${detail.pendingPermission.requestId}`}
            pending={detail.pendingPermission}
            onRespond={(decision, inputValues) => onRespondPermission(
              detail.pendingPermission!.requestId, decision, undefined, undefined, inputValues,
            )}
          />
        ) : detail.pendingPermission?.questions?.length ? (
          <QuestionPrompt
            key={`${thread.id}:${detail.pendingPermission.requestId}`}
            requestId={detail.pendingPermission.requestId}
            questions={detail.pendingPermission.questions}
            onAnswer={async (answers) =>
              onRespondPermission(
                detail.pendingPermission!.requestId,
                "allow",
                answers,
              )
            }
            onDismiss={() =>
              onRespondPermission(detail.pendingPermission!.requestId, "deny")
            }
            {...questionAttach}
          />
        ) : detail.pendingPermission?.plan ? (
          <PlanPrompt
            key={detail.pendingPermission.requestId}
            pending={detail.pendingPermission}
            onRespond={onRespondPermission}
            onImplement={onImplementPlan}
            onSave={onSavePlan}
            providers={providers}
          />
        ) : detail.pendingPermission ? (
          <PermissionPrompt
            key={detail.pendingPermission.requestId}
            pending={detail.pendingPermission}
            onRespond={onRespondPermission}
          />
        ) : null}

        {workerApprovals && <WorkerApprovals key={`${thread.host?.key ?? ""}:${thread.projectId}:${thread.id}`} parent={thread} {...workerApprovals} />}

        {queuedPrompt != null && (
          <div
            className={`${styles.queuedStrip} ${styles.streamIn}${queuedItems.length > 1 ? ` ${styles.queuedStripMulti}` : ""}`}
            data-queued-prompt=""
          >
            {queuedItems.length > 1 ? (
              <>
                <div className={styles.statusLeft}>
                  <span className={styles.queuedLabel} data-queued-label="">
                    {isWorking ? "Queued" : "Queued, paused"}
                  </span>
                  {queuedError ? (
                    <span
                      className={styles.permissionGuardrail}
                      data-queued-error=""
                    >
                      {queuedError}
                    </span>
                  ) : null}
                  {queuedWriteError ? (
                    <span
                      className={styles.permissionGuardrail}
                      data-queued-write-error=""
                    >
                      {queuedWriteError}
                    </span>
                  ) : null}
                </div>
                <ul className={styles.queuedList}>
                  {queuedItems.map((item, i) => (
                    <li
                      key={i}
                      className={`${styles.queuedItem}${queuedDrag === i ? ` ${styles.queuedItemDragging}` : ""}`}
                      data-queued-item={String(i)}
                      draggable={editingQueued == null && !queuedWritePending}
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", String(i));
                        setQueuedDrag(i);
                      }}
                      onDragOver={(e) => {
                        if (queuedDrag == null) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const from = queuedDrag;
                        setQueuedDrag(null);
                        if (from == null || from === i) return;
                        writeQueuedItems(swapQueuedItem(queuedOrder, from, i - from));
                      }}
                      onDragEnd={() => setQueuedDrag(null)}
                    >
                      {editingQueued === i ? (
                        <>
                          <textarea
                            className={styles.queuedEdit}
                            value={queuedEditDraft}
                            rows={2}
                            autoFocus
                            data-edit-queued-input=""
                            onChange={(e) => {
                              setQueuedEditDraft(e.target.value);
                              if (queuedEditError) setQueuedEditError(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                e.preventDefault();
                                closeQueuedEdit();
                              }
                              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                                e.preventDefault();
                                saveQueuedEdit();
                              }
                            }}
                          />
                          {queuedEditError ? (
                            <span
                              className={styles.permissionGuardrail}
                              data-queued-edit-error=""
                            >
                              {queuedEditError}
                            </span>
                          ) : null}
                          <div className={styles.queuedActions}>
                            <button
                              type="button"
                              className={styles.retryBtn}
                              onClick={saveQueuedEdit}
                              disabled={queuedEditSaving}
                              data-save-queued-edit=""
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              className={styles.stopBtn}
                              onClick={closeQueuedEdit}
                              disabled={queuedEditSaving}
                            >
                              Cancel
                            </button>
                          </div>
                        </>
                      ) : (
                        <>
                          <span className={styles.queuedText}>{item}</span>
                          {queuedFiles[i]?.length ? (
                            <span
                              className={styles.queuedFiles}
                              data-queued-files={String(queuedFiles[i]!.length)}
                            >
                              {queuedFiles[i]!.map((f) => (
                                <AttachmentChip
                                  key={f.path}
                                  attachment={f}
                                  onLoadImage={onLoadAttachmentImage}
                                  pdfAsText={pdfAsTextFor(agentProvider)}
                                />
                              ))}
                            </span>
                          ) : null}
                          <div
                            className={styles.queuedActions}
                            data-queued-actions=""
                          >
                            {canSteerQueued ? (
                              <button
                                type="button"
                                className={styles.retryBtn}
                                disabled={queuedWritePending}
                                onClick={() => onSteerQueued?.(i)}
                                data-steer-queued=""
                              >
                                Steer now
                              </button>
                            ) : null}
                            {i > 0 ? (
                              <button
                                type="button"
                                className={styles.retryBtn}
                                aria-label="Move queued follow-up up"
                                disabled={queuedWritePending}
                                onClick={() =>
                                  writeQueuedItems(
                                    swapQueuedItem(queuedOrder, i, -1),
                                  )
                                }
                                data-move-queued-up=""
                              >
                                Up
                              </button>
                            ) : null}
                            {i < queuedItems.length - 1 ? (
                              <button
                                type="button"
                                className={styles.retryBtn}
                                aria-label="Move queued follow-up down"
                                disabled={queuedWritePending}
                                onClick={() =>
                                  writeQueuedItems(
                                    swapQueuedItem(queuedOrder, i, 1),
                                  )
                                }
                                data-move-queued-down=""
                              >
                                Down
                              </button>
                            ) : null}
                            {onEditQueued ? (
                              <button
                                type="button"
                                className={styles.retryBtn}
                                disabled={queuedWritePending}
                                onClick={() => {
                                  setQueuedEditDraft(item);
                                  setEditingQueued(i);
                                }}
                                data-edit-queued=""
                              >
                                Edit
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className={styles.stopBtn}
                              disabled={queuedWritePending}
                              onClick={() =>
                                writeQueuedItems(
                                  queuedOrder.filter((j) => j !== i),
                                )
                              }
                              data-remove-queued=""
                            >
                              Remove
                            </button>
                          </div>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
                <div className={styles.statusLeft}>
                  {onRetryQueued ? (
                    <button
                      type="button"
                      className={styles.retryBtn}
                      onClick={onRetryQueued}
                      disabled={isWorking}
                      data-retry-queued=""
                    >
                      {queuedError ? "Retry" : "Send now"}
                    </button>
                  ) : null}
                  {onCancelQueued && (
                    <button
                      type="button"
                      className={styles.stopBtn}
                      onClick={onCancelQueued}
                      data-cancel-queued=""
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </>
            ) : editingQueued != null ? (
              <>
                <span className={styles.queuedLabel} data-queued-label="">
                    {isWorking ? "Queued" : "Queued, paused"}
                  </span>
                <textarea
                  className={styles.queuedEdit}
                  value={queuedEditDraft}
                  rows={2}
                  autoFocus
                  data-edit-queued-input=""
                  onChange={(e) => {
                    setQueuedEditDraft(e.target.value);
                    if (queuedEditError) setQueuedEditError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      closeQueuedEdit();
                    }
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      saveQueuedEdit();
                    }
                  }}
                />
                {queuedEditError ? (
                  <span
                    className={styles.permissionGuardrail}
                    data-queued-edit-error=""
                  >
                    {queuedEditError}
                  </span>
                ) : null}
                <div className={styles.queuedActions}>
                  <button
                    type="button"
                    className={styles.retryBtn}
                    onClick={saveQueuedEdit}
                    disabled={queuedEditSaving}
                    data-save-queued-edit=""
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    className={styles.stopBtn}
                    onClick={closeQueuedEdit}
                    disabled={queuedEditSaving}
                  >
                    Cancel
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className={styles.queuedBody}>
                  <span className={styles.queuedLabel} data-queued-label="">
                    {isWorking ? "Queued" : "Queued, paused"}
                  </span>
                  <span className={styles.queuedText}>{queuedPrompt}</span>
                  {queuedError ? (
                    <span
                      className={styles.permissionGuardrail}
                      data-queued-error=""
                    >
                      {queuedError}
                    </span>
                  ) : null}
                </div>
                <div
                  className={styles.queuedActions}
                  data-queued-actions=""
                >
                  {canSteerQueued ? (
                    <button
                      type="button"
                      className={styles.retryBtn}
                      onClick={() => onSteerQueued?.(0)}
                      data-steer-queued=""
                    >
                      Steer now
                    </button>
                  ) : null}
                  {onEditQueued ? (
                    <button
                      type="button"
                      className={styles.retryBtn}
                      onClick={() => {
                        setQueuedEditDraft(queuedPrompt);
                        setEditingQueued(0);
                      }}
                      data-edit-queued=""
                    >
                      Edit
                    </button>
                  ) : null}
                  {/* Any prompt still queued on a settled thread is one main
                      did not deliver — send it now, whether or not the failure
                      reason survived a reload. */}
                  {onRetryQueued ? (
                    <button
                      type="button"
                      className={styles.retryBtn}
                      onClick={onRetryQueued}
                      disabled={isWorking}
                      data-retry-queued=""
                    >
                      {queuedError ? "Retry" : "Send now"}
                    </button>
                  ) : null}
                  {onCancelQueued && (
                    <button
                      type="button"
                      className={styles.stopBtn}
                      onClick={onCancelQueued}
                      data-cancel-queued=""
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        )}
        {pillVisible && (
          <button
            type="button"
            className={styles.jumpToLatest}
            data-jump-to-latest=""
            onClick={jumpToLatest}
          >
            Jump to latest{pillNew ? " · new" : ""}
          </button>
        )}
      </div>

      <div className={styles.composerColumn}>
      {showUsageLimitsStrip ? (
        <UsageLimitsStrip
          loadLimits={loadProviderLimits}
          activeProvider={thread.provider}
          ring={ring?.view ?? null}
          used={ring?.used ?? null}
          refreshKey={`${thread.id}:${thread.status}`}
        />
      ) : null}
      <Composer
        focusOnOpen={!notesOpen && editingQueued == null}
        threadId={thread.id}
        permissionMode={thread.permissionMode}
        teach={thread.teach ?? null}
        ask={thread.ask === true}
        onPermissionModeChange={onSetPermissionMode}
        autoApprove={thread.autoApprove ?? null}
        onAutoApproveChange={(next, mode) =>
          onSetPermissionMode(mode, thread.id, next)
        }
        provider={threadProviderRef(thread)}
        model={thread.model}
        reasoningEffort={thread.reasoningEffort}
        webSearch={thread.webSearch === true}
        fast={thread.fast === true}
        ultracode={thread.ultracode === true}
        route={thread.route ?? null}
        agent={thread.agent ?? null}
        agents={cliAgents}
        onSetAgent={onSetAgent}
        providers={providers}
        onToggleModelFavorite={onToggleModelFavorite}
        agentProfiles={agentProfiles}
        agentProfileId={thread.agentProfileId ?? null}
        workflows={workflows}
        onSetProvider={onSetProvider}
        onSetReasoningEffort={onSetReasoningEffort}
        onApplyAgentProfile={onApplyAgentProfile}
        onSetWebSearch={onSetWebSearch}
        onSetFast={onSetFast}
        onSetUltracode={onSetUltracode}
        planModel={thread.planModel ?? null}
        onSetPlanModel={onSetPlanModel}
        onSetRoute={onSetRoute}
        onSaveWorkflow={onSaveWorkflow}
        onRemoveWorkflow={onRemoveWorkflow}
        onExportWorkflow={onExportWorkflow}
        workflowListError={workflowListError}
        onRetryWorkflows={onRetryWorkflows}
        sessionId={thread.sessionId}
        nextPromptSuggestion={thread.nextPromptSuggestion ?? null}
        contextWindow={composerContextWindow}
        contextUsed={detail.usage?.contextTokens ?? null}
        onCompactFirst={nativeCompact ? handleCompact : undefined}
        coldResumeTokens={
          confirmColdResume && nativeCompact && !isArchived ? coldCompact : null
        }
        onDontAskColdResume={onDontAskColdResume}
        statusTab={composerStatus}
        workspaceStrip={
          !project ||
          project.remoteHost ||
          project.scratch ||
          thread.ask ||
          thread.pendingFork ? undefined : thread.worktreePath ||
            detail.messages.some((m) => m.role === "user") ? (
            <WorkspaceStrip
              started={{ branch: thread.branch }}
              machineLabel={thread.host?.label ?? null}
              worktree={Boolean(thread.worktreePath)}
              projectPath={project.path}
              baseBranch={thread.baseBranch ?? null}
              listBaseBranches={
                listBaseBranches ? () => listBaseBranches(project.id) : undefined
              }
            />
          ) : onSetPendingWorktree && !thread.orchWorker ? (
            <WorkspaceStrip
              worktree={Boolean(thread.pendingWorktree)}
              projectPath={project.path}
              baseBranch={thread.baseBranch ?? null}
              listBaseBranches={
                listBaseBranches ? () => listBaseBranches(project.id) : undefined
              }
              onSetWorktree={(next) => onSetPendingWorktree(thread.id, next)}
              fromOrigin={thread.worktreeFromOrigin === true}
              onSetFromOrigin={(next) =>
                onSetPendingWorktree(thread.id, true, next)
              }
              onSetBaseBranch={
                onSetBaseBranch
                  ? (base) => Promise.resolve(onSetBaseBranch(thread.id, base))
                  : undefined
              }
              previous={previousWorktree}
              machines={draftMachines}
              onConnectComputer={onConnectComputer}
              onSetupMachine={(machine) => onSetupDraftMachine?.(thread.id, machine)}
              onSetMachine={
                onMoveDraftToMachine ? (projectId) => onMoveDraftToMachine(thread.id, projectId) : undefined
              }
            />
          ) : undefined
        }
        disabled={isArchived}
        sendBlockedReason={computer && (computer.status !== "online" || detailError)
          ? `Reconnect ${computer.label} and refresh this thread before sending.` : null}
        busy={isWorking}
        placeholder={
          isArchived
            ? "Unarchive to continue this thread"
            : isWorking
              ? providers.find((p) => p.id === thread.provider)?.supportsSteer
                ? "Queue a follow-up, steer the live turn, or /btw a side question…"
                : "Queue a follow-up, or /btw a side question…"
              : thread.ask
                ? "Ask about this repo…"
                : undefined
        }
        onSend={handleComposerSend}
        onSendInBackground={
          isDraftThread && onSendInBackground ? onSendInBackground : undefined
        }
        onShell={
          onRunShell && !thread.ask
            ? (command) => onRunShell(thread.id, command)
            : undefined
        }
        restoreDraft={restoreDraft}
        onRestoreDraftConsumed={onRestoreDraftConsumed}
        onEditLastQueued={onEditQueued ? handleEditLastQueued : undefined}
        onBuild={onStartWorkflow}
        onBestOfN={onFork && !thread.ask ? runBestOfN : undefined}
        onDelegate={onFork && !thread.ask ? runDelegate : undefined}
        onModelPickerOpen={onModelPickerOpen}
        onProviderSignIn={onProviderSignIn}
        error={runError}
        onDismissError={onDismissRunError}
        onListFiles={onListFiles}
        promptSnippets={promptSnippets}
        mentionThreads={mentionThreads}
        mentionSources={thread.ask ? undefined : mentionSources}
        mentionIssueApi={thread.ask ? undefined : mentionIssueApi}
        contextChipLoader={mentionContextChipLoader}
        onPickMentionFolder={
          onPickDirectory ? pickMentionFolder : undefined
        }
        replyTo={replyTo}
        onClearReply={() => {
          if (!threadId) return;
          setReplyByThread((prev) => {
            if (!(threadId in prev)) return prev;
            const next = { ...prev };
            delete next[threadId];
            return next;
          });
        }}
        onRevealReply={() => {
          if (!replyTo || replySourceGone) return;
          setJumpMessageId(replyTo.messageId);
        }}
        onRevealContextChip={(chip) => {
          if (chip.kind !== "quote") return;
          const message = detail?.messages.find((m) => m.id === chip.messageId);
          if (replySourceUnavailable(quoteChipAsReply(chip), message)) return;
          setJumpMessageId(chip.messageId);
        }}
        onContextChipUnavailable={(chip) => {
          if (chip.kind !== "quote") return false;
          const message = detail?.messages.find((m) => m.id === chip.messageId);
          return replySourceUnavailable(quoteChipAsReply(chip), message);
        }}
        replySourceUnavailable={replySourceGone}
        onPickAttachments={onPickAttachments}
        onPickFolderAttachments={onPickFolderAttachments}
        onSaveAttachmentImage={onSaveAttachmentImage}
        onLoadAttachmentImage={onLoadAttachmentImage}
        onDropAttachmentFiles={onDropAttachmentFiles}
        incomingAttachments={incomingHandoff?.items}
        incomingAttachmentThreadId={incomingHandoff?.threadId ?? null}
        onIncomingAttachmentsConsumed={() => setIncomingHandoff(null)}
        onSlashAction={handleSlashAction}
        onJump={setJumpQuery}
        cliCommands={cliCommands}
        onStopRun={onStopRun}
        dropHostRef={dropHostRef}
        onFileDragChange={setFileDrag}
        onComposerActivity={handleComposerActivity}
      />
      </div>
            </div>
          );
        }}
      />

      {snapOpen && (
        <div
          ref={snapDialogRef}
          className={styles.confirmOverlay}
          role="dialog"
          aria-modal="true"
          aria-labelledby="appsnap-title"
          tabIndex={-1}
          data-appsnap=""
          onClick={() => {
            if (!snapBusy) setSnapOpen(false);
          }}
        >
          <div
            className={styles.confirmDialog}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="appsnap-title" className={styles.confirmTitle}>
              Capture a window
            </h2>
            <p className={styles.confirmBody}>
              Double-Option again to refresh. Esc cancels.
            </p>
            {snapError && (
              <p className={styles.reviewError} role="alert">
                {snapError}
              </p>
            )}
            {snapNote && (
              <p className={styles.confirmBody} data-appsnap-note="">
                Last capture: {snapNote}
              </p>
            )}
            <ul className={styles.snapList}>
              {snapWindows.map((win) => (
                <li key={win.id}>
                  <button
                    type="button"
                    className={styles.snapRow}
                    data-appsnap-window={win.id}
                    disabled={snapBusy}
                    onClick={() => void captureAppSnap(win.id)}
                  >
                    {win.name}
                  </button>
                </li>
              ))}
            </ul>
            <div className={styles.confirmActions}>
              <button
                type="button"
                className={styles.confirmCancel}
                disabled={snapBusy}
                onClick={() => setSnapOpen(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {lightbox && (
        <ImageLightbox
          src={lightbox.src}
          alt={lightbox.alt}
          onClose={() => setLightbox(null)}
        />
      )}

      <ProviderQuotaDialog
        open={quotaOpen}
        onClose={() => setQuotaOpen(false)}
        loadLimits={loadProviderLimits}
        activeProvider={detail?.thread.provider ?? null}
        providers={providers}
        demo={quotaDemo}
      />

      {restoreError && (
        <p className={styles.reviewError} role="alert" data-review-undo-error="">
          {restoreError}
        </p>
      )}

      {rewindConfirm && (
        <div
          className={styles.confirmOverlay}
          role="presentation"
          onClick={() => {
            if (rewindPending) return;
            handleRewindCancel();
          }}
        >
          <div
            ref={rewindDialogRef}
            className={styles.confirmDialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="rewind-title"
            tabIndex={-1}
            data-rewind-confirm={rewindConfirm.messageId}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="rewind-title" className={styles.confirmTitle}>
              Resubmit from this message?
            </h2>
            <p className={styles.confirmBody}>
              {rewindConfirmText(
                rewindDroppedCount(detail.messages, rewindConfirm.messageId),
              )}
            </p>
            {hasWorktree && (
              <label className={styles.confirmCheck}>
                <input
                  type="checkbox"
                  checked={rewindRestoreFiles}
                  data-rewind-restore-files=""
                  onChange={(e) => setRewindRestoreFiles(e.target.checked)}
                />
                Also restore files to that point
              </label>
            )}
            <div className={styles.confirmActions}>
              <button
                type="button"
                className={styles.confirmDanger}
                data-rewind-confirm-submit=""
                disabled={rewindPending || isWorking}
                aria-busy={rewindPending || undefined}
                onClick={() => void handleRewindConfirm()}
              >
                {rewindPending ? "Resubmitting…" : "Resubmit"}
              </button>
              <button
                type="button"
                className={styles.confirmCancel}
                data-rewind-confirm-cancel=""
                disabled={rewindPending}
                onClick={handleRewindCancel}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {restoreConfirm && restoreConfirm.undoSha && (
        <div
          className={styles.confirmOverlay}
          role="presentation"
          onClick={() => {
            if (restorePending) return;
            setRestoreConfirm(null);
          }}
        >
          <div
            ref={reviewUndoDialogRef}
            className={styles.confirmDialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="review-undo-title"
            tabIndex={-1}
            data-review-undo-confirm={restoreConfirm.undoSha}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="review-undo-title" className={styles.confirmTitle}>
              Restore turn {restoreConfirm.undoTurn} (
              {shortSha(restoreConfirm.undoSha)})?
            </h2>
            <p className={styles.confirmBody}>
              This resets the worktree and the conversation to this checkpoint.
              Later messages and later checkpoints&apos; work will be lost. The
              main repository is not touched.
            </p>
            <div className={styles.confirmActions}>
              <button
                type="button"
                className={styles.confirmDanger}
                data-review-undo-submit=""
                disabled={restorePending || isWorking}
                aria-busy={restorePending || undefined}
                onClick={() => void handleRestoreConfirm()}
              >
                {restorePending ? "Restoring…" : "Restore checkpoint"}
              </button>
              <button
                type="button"
                className={styles.confirmCancel}
                data-review-undo-cancel=""
                disabled={restorePending}
                onClick={() => {
                  if (restorePending) return;
                  setRestoreConfirm(null);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
    </ThreadLinkContext.Provider>
    </PathLinkProvider>
  );
});
