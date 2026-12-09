import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  CliSessionCandidate,
  ConflictForecast,
  ProjectInfo,
  ProviderInfo,
  RegenerateTitleResult,
  StayAwakeMode,
  StayAwakeStatus,
  TeleportTarget,
  ThreadInfo,
  ThreadSearchInput,
  ThreadSearchResult,
  TrashedThreadInfo,
  UpdateStatus,
} from "../shared/ipc";
import { isWebMode } from "../shared/wire";
import { droppedDirectories, isFileDrag } from "../dropFiles";
import {
  crewAncestorIds,
  visibleFamilyRows,
  withCrewSearchContext,
  workerIdsByRoot,
} from "../sidebarGroups";
import {
  GROUP_BY_KEY,
  PROVIDER_FILTER_KEY,
  STATUS_FILTER_KEY,
  TAG_FILTER_KEY,
  allTags,
  filterThreads,
  parseGroupBy,
  parseProviderFilter,
  parseStatusFilter,
  serializeProviderFilter,
  threadMatchesFilter,
  type GroupBy,
  type StatusFilter,
} from "../sidebarFilters";
import {
  ACTIVE_SAVED_VIEW_KEY,
  SAVED_VIEWS_KEY,
  addSavedView,
  criteriaEqual,
  deleteSavedView,
  parseActiveSavedViewId,
  parseSavedViews,
  renameSavedView,
  savedViewUnavailable,
  serializeSavedViews,
  updateSavedView,
  type SavedView,
  type SavedViewCriteria,
} from "../sidebarViews";
import type { SettingsPane } from "./SettingsModal";
import {
  AUTO_SETTLE_AFTER_DAYS,
  SETTLED_TAIL_INITIAL_COUNT,
  SETTLED_TAIL_PAGE_COUNT,
  effectiveSettled,
} from "../threadSettle";
import { ProjectIcon } from "./ProjectIcon";
import {
  buildWaitStates,
  crewSummaryLabel,
  summarizeCrew,
} from "../waiting";
import { useEscapeClose } from "../useEscapeClose";
import { useModalFocus } from "../useModalFocus";
import {
  flatVisibleThreadIds,
  formatBatchSettleFeedback,
  planBatchSettle,
  rangeSelectIds,
  toggleIdInSet,
} from "../sidebarSelection";
import { KeyboardSheet } from "./KeyboardSheet";
import { StayAwakeControl } from "./StayAwakeControl";
import {
  ImportCliSessionModal,
  type CliImportProvider,
} from "./ImportCliSessionModal";
import { Icon } from "./sidebar/Icon";
import { HostChip } from "./sidebar/HostChip";
import { ThreadCard, type SelectOpts } from "./sidebar/ThreadCard";
import { SettledRow, SnoozedRow } from "./sidebar/rows";
import {
  MORE_DESTINATIONS,
  moveAppMenuFocus,
  type SidebarNavView,
} from "./sidebar/nav";
import { countIdChurn } from "./sidebar/motion";
import {
  loadFlag,
  loadOpenSet,
  loadStored,
  saveFlag,
  saveOpenSet,
  saveStored,
} from "./sidebar/storage";
import { useStableThreadTitles } from "./sidebar/useStableThreadTitles";
import { useProviderOptions } from "./sidebar/useProviderOptions";
import { useListAnimation } from "./sidebar/useListAnimation";
import { useSidebarRows } from "./sidebar/useSidebarRows";
import { useThreadReorder } from "./sidebar/useThreadReorder";
import { useMoreMenuFocus } from "./sidebar/useMoreMenuFocus";
import { useThreadSearch } from "./sidebar/useThreadSearch";
import { useSidebarShortcuts } from "./sidebar/useSidebarShortcuts";
import { ScopeMenu } from "./sidebar/ScopeMenu";
import { BatchBar } from "./sidebar/BatchBar";
import { TrashedShelf } from "./sidebar/TrashedShelf";
import { RemoveProjectConfirm } from "./sidebar/RemoveProjectConfirm";
import { InsightsMenu } from "./sidebar/InsightsMenu";
import { UpdateNotesPopover } from "./sidebar/UpdateNotesPopover";
import {
  FilterBar,
  type FilterMenu,
  type ViewEditor,
} from "./sidebar/FilterBar";
import { CreateThreadMenu } from "./sidebar/CreateThreadMenu";
import { bindingLabel } from "../keybindings";
import { useKeybindingOverrides } from "../uiPrefs";
import styles from "./Sidebar.module.css";

export { displayWorkerTitle, statusPulseFor } from "./sidebar/status";
export { SettledRow, ThreadCard };

const TICK_MS = 5000;
const SCOPE_KEY = "sidebar:projectScope";
const WORKING_OPEN_KEY = "sidebar:workingOpen";
const FILTERS_OPEN_KEY = "sidebar:filtersOpen";
const SNOOZED_OPEN_KEY = "sidebar:snoozedOpen";
const WATCHING_OPEN_KEY = "sidebar:watchingOpen";
const SETTLED_OPEN_KEY = "sidebar:settledOpen";
const WORKER_OPEN_KEY = "sidebar:workerOpen";
const BULK_ROW_DELTA = 40;

export interface SidebarProps {
  appName: string;
  /** Wide layouts: fold the sidebar to a rail (⌘B). Absent on narrow. */
  onCollapseSidebar?: () => void;
  /** Running package version; rendered next to the wordmark. */
  appVersion?: string | null;
  /** Update channel of the running build; "nightly" tags the wordmark. */
  channel?: "prod" | "nightly" | null;
  /** Update check result; a button next to Settings when an update is waiting. */
  updateState?: UpdateStatus["state"] | null;
  /** Tag of the offered release, for the "what's new" popover. */
  updateTag?: UpdateStatus["tag"];
  /** Release page URL; the popover's "Full notes" link. */
  updateUrl?: UpdateStatus["url"];
  /** Raw release body; summarized client-side (see UpdateNotesPopover). */
  updateNotesBody?: UpdateStatus["notesBody"];
  /** Publish time of the offered release, for a relative-age label. */
  updatePublishedAt?: UpdateStatus["publishedAt"];
  /** Download + stage the waiting release (updateState "available"). */
  onDownloadUpdate?: () => void | Promise<void>;
  /** Relaunch into the staged bundle (updateState "staged"). */
  onApplyUpdate?: () => void | Promise<void>;
  isThreadVisible?: (id: string) => boolean;
  visibilityKey?: string;
  recordingControl?: ReactNode;
  searchPlaceholder: string;
  projectsHeader: string;
  projects: ProjectInfo[];
  threads: ThreadInfo[];
  /** Provider registry for display names on thread cards. */
  providers: ProviderInfo[];
  activeThreadId: string | null;
  onSelectThread: (id: string) => void;
  /** Back/forward over opened threads (#1752); each disabled with nowhere to go. */
  onGoBack?: () => void;
  onGoForward?: () => void;
  canGoBack?: boolean;
  canGoForward?: boolean;
  /** Global + uses selected project; per-group New thread passes that projectId. */
  onCreateThread: (
    projectId?: string,
    opts?: { worktree?: boolean; orchestrate?: boolean; teach?: boolean; ask?: boolean; issueNumber?: number | null; baseBranch?: string | null },
  ) => void;
  /** Local branches for the stacked-thread base picker (#187). */
  listBaseBranches?: (
    projectId: string,
  ) => Promise<{ defaultBranch: string; branches: string[] }>;
  /**
   * Mirrors SettingsInfo.defaultWorktree. The caret lists worktree,
   * orchestrator, plain, teach, and ask; this only documents the setting the
   * plain "New thread" button follows (issue #72). Unused in the menu itself.
   */
  defaultWorktree?: boolean;
  onAddProject: () => void;
  /**
   * Folders dropped from the OS onto the thread list, each to be added as a
   * project; `skipped` counts dropped items that were not folders. Unset
   * (web mode has no absolute paths) turns the drop target off.
   */
  onDropFolders?: (folders: File[], skipped: number) => void;
  /**
   * Remove project entry (after the sidebar confirm). Caller owns
   * the IPC call, selection handoff, and failure toast. Resolves on success;
   * rejects on failure so the confirm can close either way.
   */
  onRemoveProject?: (projectId: string) => void | Promise<void>;
  /** Opens the edit-project modal (name + SSH remote fields). */
  onEditProject?: (projectId: string) => void;
  projectError?: string | null;
  onDismissProjectError?: () => void;
  /** Opens Settings. Pass a pane to land on it (worktree usage → Git). */
  onOpenSettings?: (pane?: SettingsPane) => void;
  /**
   * Stay-awake state from main (issue #364). When present, the footer shows
   * the three-state control (agent/on/off); click cycles the mode.
   */
  stayAwake?: StayAwakeStatus | null;
  /** Persist a stay-awake mode (settings.stayAwake). */
  onSetStayAwakeMode?: (mode: StayAwakeMode) => void;
  /** Aggregated spend today (USD); null while loading. */
  spendTodayUsd?: number | null;
  /** Shared-memory entry count (AppStatus.memory.entries); null hides it. */
  memoryEntries?: number | null;
  /** Daily budget cap; null = no cap. */
  dailyBudgetUsd?: number | null;
  /**
   * Auto-settle window (days). undefined = settings still loading → use
   * AUTO_SETTLE_AFTER_DAYS constant. null = loaded and user disabled.
   * positive integer = override.
   */
  autoSettleAfterDays?: number | null;
  /**
   * When false, a MERGED PR does not auto-settle. undefined while settings
   * load → treat as true (the store default).
   */
  autoSettleOnMerge?: boolean;
  /**
   * Full-content thread search (titles + message text). Called only for
   * queries of 2+ chars after debounce; empty / 1-char stays local.
   */
  searchThreads: (input: ThreadSearchInput) => Promise<ThreadSearchResult>;
  /**
   * Pin or unpin settle override for a thread card (hover action).
   * override "settled" folds it; "active" keeps it out of the fold.
   */
  onSetSettled?: (
    threadId: string,
    override: "settled" | "active",
  ) => void | Promise<void>;
  onSetPinned?: (threadId: string, pinned: boolean) => void | Promise<void>;
  /**
   * Persist a manual drag/keyboard reorder position within the pinned or
   * active section (#1769). Drag-and-drop and Alt+Shift+ArrowUp/Down both
   * go through this.
   */
  onSetSortKey?: (threadId: string, sortKey: number | null) => void | Promise<void>;
  onSetSnoozed?: (threadId: string, until: number | null) => void | Promise<void>;
  /** Replace a thread's user-defined tags (chip editor on the card). */
  onSetTags?: (threadId: string, tags: string[]) => void | Promise<void>;
  /** Recategorize a thread onto another project (issue #737). */
  onSetThreadProject?: (
    threadId: string,
    projectId: string,
  ) => void | Promise<void>;
  /** Mute/unmute desktop notifications for one thread. */
  onSetMuted?: (threadId: string, muted: boolean) => void | Promise<void>;
  /** Browser pane audio indicator (#1807): live audible/muted per thread. */
  audioByThread?: ReadonlyMap<string, { audible: boolean; muted: boolean }>;
  /** Toggle the Browser pane's audio mute from the sidebar indicator (#1807). */
  onSetAudioMuted?: (threadId: string, muted: boolean) => void | Promise<void>;
  /** Eject/reclaim the provider session so the raw CLI can own it (#554). */
  onSetEjected?: (threadId: string, ejected: boolean) => void | Promise<void>;
  /** Teleport to a saved host, or back with null (#1702). */
  onTeleport?: (threadId: string, target: TeleportTarget | null, stop?: boolean) => void | Promise<void>;
  /** Rename a thread from the row menu. */
  onRenameThread?: (threadId: string, title: string) => void | Promise<void>;
  /**
   * Regenerate one or more thread titles from current activity (#1774).
   * Row menu (one id) and the multi-select bulk action (many).
   */
  onRegenerateTitle?: (
    threadIds: string[],
  ) => Promise<RegenerateTitleResult[]>;
  /** Archive a thread (batch toolbar). */
  onSetArchived?: (threadId: string, archived: boolean) => void | Promise<void>;
  /** Clear the settled tail: archive all settled threads (Synara-style, undo via toast). */
  onClearSettled?: (threadIds: string[]) => void | Promise<void>;
  /** Recently deleted rows (#940). Hidden from the live list. */
  trashedThreads?: TrashedThreadInfo[];
  onRestoreThread?: (threadId: string) => void | Promise<void>;
  onPurgeThread?: (threadId: string) => void | Promise<void>;
  /**
   * Fork / hand off (round 49). Plain call = same harness; provider override
   * is hand-off. Does not require the thread to be selected.
   */
  onFork?: (
    threadId: string,
    opts?: { provider?: string },
  ) => void | Promise<void>;
  /** Duplicate: a fresh thread, same settings, no transcript (#1781). */
  onDuplicate?: (threadId: string) => void | Promise<void>;
  /**
   * Which main view is showing. Pass the real view: collapsing other
   * destinations to "thread" marks Threads active while the user is elsewhere.
   */
  activeView?: SidebarNavView;
  /** Return to the selected thread. Does not create a thread. */
  onOpenThreads?: () => void;
  onOpenKanban?: (scopedProjectId?: string | null) => void;
  onOpenPlanboard?: (scopedProjectId?: string | null) => void;
  /** Existing pull-request list. Not a separate review dashboard. */
  onOpenReview?: () => void;
  onOpenAutomations?: () => void;
  onOpenUsage?: () => void;
  onOpenFleet?: () => void;
  onOpenInsights?: () => void;
  onOpenDigest?: () => void;
  /** Approval inbox (#291). */
  onOpenApprovals?: () => void;
  /**
   * Paste a GitHub issue into this project. Omitted by existing tests so
   * the icon button stays hidden.
   */
  onCreateThreadFromIssue?: (input: {
    projectId: string;
    projectPath: string;
    ref: string;
  }) => Promise<{ ok: true } | { ok: false; reason: string }>;
  /** Codex / Grok / Claude / Cursor / OpenCode / Kimi / Muse CLI sessions on disk. Desktop import picker. */
  listCliSessions?: (input?: {
    provider?: CliImportProvider;
  }) => Promise<CliSessionCandidate[]>;
  /**
   * Import one listed CLI session as a Solenta thread in projectId.
   * Caller selects/reveals the returned thread.
   */
  importCliSession?: (input: {
    sessionId: string;
    projectId: string;
    provider?: CliImportProvider;
  }) => Promise<ThreadInfo>;
  onOpenActivity?: (scopedProjectId?: string | null) => void;
  /**
   * Freshly created thread to reveal (new work must be visible): the
   * sidebar expands its project group, scrolls the card into view and flashes
   * a highlight, then calls onRevealHandled.
   */
  revealThreadId?: string | null;
  /** Clears revealThreadId once the reveal ran (or the thread is gone). */
  onRevealHandled?: () => void;
  /** solenta://project/<id> link: scope the list to this project (#186). */
  scopeRequest?: string | null;
  /** Clears scopeRequest once the scope is applied. */
  onScopeRequestHandled?: () => void;
  /** Overlapping-edit forecast for the selected project (issue #249). */
  conflictForecast?: ConflictForecast | null;
  /**
   * Archive/settle/snooze undo (or error) toast, docked just above the
   * footer row instead of covering the composer (#1758). Caller owns the
   * toast's state/content; pass null/undefined when nothing is showing.
   * Memoize this so it does not break the sidebar's memo on every
   * unrelated App re-render (see the memo note above).
   */
  toast?: ReactNode;
  /**
   * "Stop all running threads" (issue #1778): opens the confirm dialog
   * (caller owns it, same as the ⌘K palette action). The footer control
   * only renders while a thread has status "working".
   */
  onStopAllRunning?: () => void;
}

/**
 * memo'd: a streaming thread pushes an update every 700ms, and the sidebar
 * must only re-render when the LIST moved — not when the open transcript did
 * (issue #91). App keeps every prop stable for that to bite.
 */
export const Sidebar = memo(function Sidebar({
  appName,
  onCollapseSidebar,
  appVersion,
  channel,
  updateState,
  updateTag,
  updateUrl,
  updateNotesBody,
  updatePublishedAt,
  onDownloadUpdate,
  onApplyUpdate,
  isThreadVisible,
  visibilityKey,
  recordingControl,
  searchPlaceholder,
  projects,
  threads,
  providers,
  activeThreadId,
  onSelectThread,
  onGoBack,
  onGoForward,
  canGoBack = false,
  canGoForward = false,
  onCreateThread,
  listBaseBranches,
  onAddProject,
  onDropFolders,
  onRemoveProject,
  onEditProject,
  projectError = null,
  onDismissProjectError,
  onOpenSettings,
  stayAwake = null,
  onSetStayAwakeMode,
  memoryEntries = null,
  autoSettleAfterDays,
  autoSettleOnMerge,
  searchThreads,
  onSetSettled,
  onSetPinned,
  onSetSortKey,
  onSetSnoozed,
  onSetTags,
  onSetThreadProject,
  onSetMuted,
  audioByThread,
  onSetAudioMuted,
  onSetEjected,
  onTeleport,
  onRenameThread,
  onRegenerateTitle,
  onSetArchived,
  onClearSettled,
  trashedThreads = [],
  onRestoreThread,
  onPurgeThread,
  onFork,
  onDuplicate,
  activeView = "thread",
  onOpenThreads,
  onOpenKanban,
  onOpenPlanboard,
  onOpenReview,
  onOpenAutomations,
  onOpenUsage,
  onOpenFleet,
  onOpenInsights,
  onOpenDigest,
  onOpenApprovals,
  onCreateThreadFromIssue,
  listCliSessions,
  importCliSession,
  onOpenActivity,
  revealThreadId = null,
  onRevealHandled,
  scopeRequest = null,
  onScopeRequestHandled,
  conflictForecast = null,
  toast = null,
  onStopAllRunning,
}: SidebarProps) {
  // Memoised: re-render when a chord is remapped so the ⌘K hint follows.
  useKeybindingOverrides();
  const [savedViews, setSavedViews] = useState<SavedView[]>(() =>
    parseSavedViews(loadStored(SAVED_VIEWS_KEY)),
  );
  const [activeViewId, setActiveViewId] = useState<string | null>(() =>
    parseActiveSavedViewId(
      loadStored(ACTIVE_SAVED_VIEW_KEY),
      parseSavedViews(loadStored(SAVED_VIEWS_KEY)),
    ),
  );
  const [viewEditor, setViewEditor] = useState<ViewEditor | null>(null);
  const [query, setQuery] = useState(() => {
    const views = parseSavedViews(loadStored(SAVED_VIEWS_KEY));
    const id = parseActiveSavedViewId(
      loadStored(ACTIVE_SAVED_VIEW_KEY),
      views,
    );
    const view = views.find((v) => v.id === id);
    return view?.criteria.query ?? "";
  });
  const [now, setNow] = useState(() => Date.now());
  const [updating, setUpdating] = useState(false);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [basePicker, setBasePicker] = useState<{
    defaultBranch: string;
    branches: string[];
  } | null>(null);
  const [scopeMenuOpen, setScopeMenuOpen] = useState(false);
  const [pickProjectOpen, setPickProjectOpen] = useState(false);
  const [removeConfirmId, setRemoveConfirmId] = useState<string | null>(null);
  const [filterMenu, setFilterMenu] = useState<FilterMenu | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreHostRef = useRef<HTMLSpanElement>(null);
  const moreTriggerRef = useRef<HTMLButtonElement>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter | null>(() =>
    parseStatusFilter(loadStored(STATUS_FILTER_KEY)),
  );
  const [providerFilter, setProviderFilter] = useState<string[]>(() =>
    parseProviderFilter(loadStored(PROVIDER_FILTER_KEY)),
  );
  const [tagFilter, setTagFilter] = useState<string | null>(() =>
    loadStored(TAG_FILTER_KEY),
  );
  const [groupBy, setGroupBy] = useState<GroupBy>(() =>
    parseGroupBy(loadStored(GROUP_BY_KEY)),
  );
  useEscapeClose(
    (createMenuOpen || scopeMenuOpen || pickProjectOpen || filterMenu != null) &&
      removeConfirmId == null &&
      !moreOpen,
    () => {
      setCreateMenuOpen(false);
      setPickProjectOpen(false);
      setBasePicker(null);
      setScopeMenuOpen(false);
      setFilterMenu(null);
      setViewEditor(null);
    },
  );
  useMoreMenuFocus(moreOpen, setMoreOpen, moreHostRef, moreTriggerRef);
  const [importCliProvider, setImportCliProvider] =
    useState<CliImportProvider | null>(null);
  const [issueFormFor, setIssueFormFor] = useState<string | null>(null);
  const [issueRef, setIssueRef] = useState("");
  const [issueError, setIssueError] = useState<string | null>(null);
  const [issuePending, setIssuePending] = useState(false);
  const closeIssueForm = useCallback(() => {
    if (issuePending) return;
    setIssueFormFor(null);
    setIssueRef("");
    setIssueError(null);
  }, [issuePending]);
  useEscapeClose(issueFormFor != null && !issuePending, closeIssueForm);
  const [removePending, setRemovePending] = useState(false);
  const closeRemoveConfirm = useCallback(() => {
    if (removePending) return;
    setRemoveConfirmId(null);
  }, [removePending]);
  useEscapeClose(removeConfirmId != null && !removePending, closeRemoveConfirm);
  const removeConfirmRef = useRef<HTMLDivElement>(null);
  useModalFocus(removeConfirmId != null, removeConfirmRef);
  const [projectScope, setProjectScope] = useState<string | null>(() =>
    loadStored(SCOPE_KEY),
  );
  const [workingOpen, setWorkingOpen] = useState(() =>
    loadFlag(WORKING_OPEN_KEY, false),
  );
  const [filtersOpen, setFiltersOpen] = useState(() =>
    loadFlag(FILTERS_OPEN_KEY, false),
  );
  const [snoozedOpen, setSnoozedOpen] = useState(() =>
    loadFlag(SNOOZED_OPEN_KEY, false),
  );
  const [watchingOpen, setWatchingOpen] = useState(() =>
    loadFlag(WATCHING_OPEN_KEY, false),
  );
  const [settledOpen, setSettledOpen] = useState(() =>
    loadFlag(SETTLED_OPEN_KEY, false),
  );
  const [workerOpen, setWorkerOpen] = useState<Set<string>>(
    () => loadOpenSet(WORKER_OPEN_KEY),
  );
  const { listAnimSkip, prevRowIds, applyListMotion, bindListAnimation } =
    useListAnimation();
  const [trashedOpen, setTrashedOpen] = useState(false);
  const [purgeConfirmId, setPurgeConfirmId] = useState<string | null>(null);
  const [settledVisibleCount, setSettledVisibleCount] = useState(
    SETTLED_TAIL_INITIAL_COUNT,
  );
  const [multiSelected, setMultiSelected] = useState<Set<string>>(
    () => new Set(),
  );
  const [selectAnchor, setSelectAnchor] = useState<string | null>(null);
  const [batchFeedback, setBatchFeedback] = useState<string | null>(null);
  const [folderDrop, setFolderDrop] = useState(false);
  /** Rows with a title regeneration in flight (#1774); cheap inline state. */
  const [regeneratingTitles, setRegeneratingTitles] = useState<Set<string>>(
    () => new Set(),
  );
  const [cmdHeld, setCmdHeld] = useState(false);
  const [keyboardSheetOpen, setKeyboardSheetOpen] = useState(false);
  const settleOpts = useMemo(
    () => ({
      now,
      autoSettleAfterDays:
        autoSettleAfterDays === undefined
          ? AUTO_SETTLE_AFTER_DAYS
          : autoSettleAfterDays,
      autoSettleOnMerge: autoSettleOnMerge !== false,
    }),
    [now, autoSettleAfterDays, autoSettleOnMerge],
  );
  const threadTitles = useStableThreadTitles(threads);

  useEffect(() => {
    const handle = window.setInterval(() => {
      setNow(Date.now());
    }, TICK_MS);
    return () => window.clearInterval(handle);
  }, []);

  const projectById = useMemo(() => {
    const m = new Map<string, ProjectInfo>();
    for (const p of projects) m.set(p.id, p);
    return m;
  }, [projects]);

  const liveById = useMemo(() => {
    const m = new Map<string, ThreadInfo>();
    for (const t of threads) m.set(t.id, t);
    return m;
  }, [threads]);

  const waitStates = useMemo(() => buildWaitStates(threads), [threads]);

  const workingCount = useMemo(
    () => threads.reduce((n, t) => (t.status === "working" ? n + 1 : n), 0),
    [threads],
  );

  const keepThreadIds = useMemo(() => {
    const ids: (string | null | undefined)[] = [activeThreadId, revealThreadId];
    for (const id of [activeThreadId, revealThreadId]) {
      if (!id) continue;
      const row = liveById.get(id);
      if (!row) continue;
      const ancestors = crewAncestorIds(row, liveById);
      const rootId = ancestors[ancestors.length - 1];
      if (rootId) ids.push(rootId);
    }
    return ids;
  }, [activeThreadId, revealThreadId, liveById]);

  const threadFilter = useMemo(
    () => ({
      status: statusFilter,
      providers: providerFilter,
      projectId: projectScope,
      tag: tagFilter,
    }),
    [statusFilter, providerFilter, projectScope, tagFilter],
  );

  // Filters go to the backend as ids so they apply before its result cap
  // (#1201); keepIds ride along to keep the open-thread carve-out.
  const searchScopeIds = useMemo(() => {
    const f = threadFilter;
    if (
      f.status == null &&
      f.providers.length === 0 &&
      f.projectId == null &&
      f.tag == null
    ) {
      return null;
    }
    return filterThreads(threads, threadFilter, {
      waits: waitStates,
      keepIds: keepThreadIds,
    }).map((t) => t.id);
  }, [threads, threadFilter, waitStates, keepThreadIds]);

  const {
    trimmedQuery,
    searching,
    searchResults,
    searchLoading,
    searchFailed,
    searchTruncated,
  } = useThreadSearch({ query, scopeIds: searchScopeIds, searchThreads, visibilityKey });

  const displayThreads = useMemo(() => {
    const source =
      searching
        ? searchResults == null
          ? []
          : searchResults
              .filter((t) => isThreadVisible?.(t.id) !== false)
              .map((t) => liveById.get(t.id) ?? t)
        : threads;
    const filtered = filterThreads(source, threadFilter, {
      waits: waitStates,
      keepIds: keepThreadIds,
    });
    return searching ? withCrewSearchContext(filtered, threads) : filtered;
  }, [
    searching,
    searchResults,
    isThreadVisible,
    threads,
    liveById,
    threadFilter,
    waitStates,
    keepThreadIds,
  ]);

  // Drop a stale scope if the project was removed. An active saved view
  // keeps the criterion so a missing project stays empty, not "all projects".
  useEffect(() => {
    if (activeViewId != null) return;
    if (projectScope != null && !projectById.has(projectScope)) {
      setProjectScope(null);
      saveStored(SCOPE_KEY, null);
    }
  }, [projectScope, projectById, activeViewId]);

  const knownTags = useMemo(() => allTags(threads), [threads]);

  // Drop a stale tag filter when no thread carries the tag anymore.
  useEffect(() => {
    if (activeViewId != null) return;
    if (tagFilter != null && !knownTags.includes(tagFilter)) {
      setTagFilter(null);
      saveStored(TAG_FILTER_KEY, null);
    }
  }, [tagFilter, knownTags, activeViewId]);

  useEffect(() => {
    setSettledVisibleCount(SETTLED_TAIL_INITIAL_COUNT);
  }, [projectScope, statusFilter, providerFilter]);

  const {
    flat,
    projectGroups,
    statusGroups,
    tagGroups,
    familyOpts,
    visiblePinned,
    visibleActive,
    pinnedFamilies,
    activeFamilies,
    visibleWorking,
    workingFamilies,
    visibleWatching,
    watchingFamilies,
    searchFamilies,
  } = useSidebarRows({
    displayThreads,
    settleOpts,
    groupBy,
    projects,
    waitStates,
    liveById,
    workerOpen,
    keepThreadIds,
    searching,
    searchResults,
  });

  const {
    dragThreadId,
    dropTarget,
    onDragStartRow,
    onDragOverRow,
    onDropRow,
    onDragEndRow,
    moveThread,
  } = useThreadReorder({
    pinned: flat.pinned,
    active: flat.active,
    pinnedFamilies,
    activeFamilies,
    onSetSortKey,
  });

  const toggleFamily = useCallback(
    (threadId: string, snap = false) => {
      if (snap) {
        listAnimSkip.current.keyboard = true;
        applyListMotion();
      }
      setWorkerOpen((prev) => {
        const next = new Set(prev);
        if (next.has(threadId)) next.delete(threadId);
        else next.add(threadId);
        saveOpenSet(WORKER_OPEN_KEY, next);
        return next;
      });
      if (snap) {
        window.requestAnimationFrame(() => {
          listAnimSkip.current.keyboard = false;
          applyListMotion();
        });
      }
    },
    [applyListMotion],
  );

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => applyListMotion();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [applyListMotion]);

  useEffect(() => {
    if (!revealThreadId) return;
    const target = threads.find((t) => t.id === revealThreadId);
    if (target) {
      window.requestAnimationFrame(() => {
        const el = document.querySelector(
          `[data-thread-card="${revealThreadId}"]`,
        );
        el?.scrollIntoView({ block: "nearest" });
        el?.classList.add(styles.reveal);
      });
    }
    onRevealHandled?.();
  }, [revealThreadId, threads, onRevealHandled]);

  const canCreate = projects.length > 0;
  /**
   * Create target: scoped project when a scope is set, else the open
   * thread's project, else the first project.
   */
  const createTargetProject = (() => {
    if (projectScope) {
      const scoped = projectById.get(projectScope);
      if (scoped) return scoped;
    }
    if (activeThreadId) {
      const t = liveById.get(activeThreadId);
      if (t) return projectById.get(t.projectId) ?? null;
    }
    return projects[0] ?? null;
  })();
  const createTargetLabel = createTargetProject
    ? `New thread in ${createTargetProject.slug || createTargetProject.name}${createTargetProject.host ? ` on ${createTargetProject.host.label}` : ""}`
    : "New thread";
  const queryLower = trimmedQuery.toLowerCase();
  const searchInFlight = searching && (searchLoading || searchResults == null);
  const searchEmpty =
    searching &&
    !searchInFlight &&
    !searchFailed &&
    displayThreads.length === 0;

  const slugFor = (t: ThreadInfo) =>
    projectById.get(t.projectId)?.slug ?? "unknown";
  const iconUrlFor = (t: ThreadInfo) =>
    projectById.get(t.projectId)?.iconUrl ?? null;

  const settledTail = useMemo(
    () => [...flat.settled, ...flat.archived],
    [flat.settled, flat.archived],
  );

  const filtersOn =
    statusFilter != null || providerFilter.length > 0 || tagFilter != null;
  // Any narrowing keeps its controls on screen, so a filtered list explains
  // itself; otherwise the filter bar folds behind the search-row funnel.
  const filtersEngaged = filtersOn || groupBy !== "none" || activeViewId != null;
  const filterBarShown = filtersOpen || filtersEngaged;
  const toggleFilterBar = () => {
    setFiltersOpen((open) => {
      saveFlag(FILTERS_OPEN_KEY, !open);
      return !open;
    });
  };
  const workingExpanded = workingOpen || filtersOn;
  const watchingExpanded = watchingOpen || filtersOn;
  const snoozedExpanded = snoozedOpen || filtersOn;
  const settledExpanded = settledOpen || filtersOn;

  const visibleProjectGroups = useMemo(
    () =>
      projectGroups.map((g) => ({
        ...g,
        threads: visibleFamilyRows(g.threads, familyOpts),
      })),
    [projectGroups, familyOpts],
  );
  const visibleStatusGroups = useMemo(
    () =>
      statusGroups.map((g) => ({
        ...g,
        threads: visibleFamilyRows(g.threads, familyOpts),
      })),
    [statusGroups, familyOpts],
  );
  const visibleTagGroups = useMemo(
    () =>
      tagGroups.map((g) => ({
        ...g,
        threads: visibleFamilyRows(g.threads, familyOpts),
      })),
    [tagGroups, familyOpts],
  );

  const visibleIds = useMemo(() => {
    if (searching) {
      return visibleFamilyRows(displayThreads, familyOpts).map((t) => t.id);
    }
    const groupedRows =
      groupBy === "project"
        ? visibleProjectGroups.flatMap((g) => g.threads)
        : groupBy === "status"
          ? visibleStatusGroups.flatMap((g) => g.threads)
          : groupBy === "tag"
            ? (() => {
                const seen = new Set<string>();
                const out: ThreadInfo[] = [];
                for (const g of visibleTagGroups) {
                  for (const t of g.threads) {
                    if (seen.has(t.id)) continue;
                    seen.add(t.id);
                    out.push(t);
                  }
                }
                return out;
              })()
            : null;
    const navFlat =
      groupedRows != null
        ? { ...flat, pinned: [], active: groupedRows, working: [], watching: [] }
        : {
            ...flat,
            pinned: visiblePinned,
            active: visibleActive,
            working: visibleWorking,
            watching: visibleWatching,
          };
    return flatVisibleThreadIds({
      flat: navFlat,
      workingOpen: workingExpanded,
      watchingOpen: watchingExpanded,
      snoozedOpen: snoozedExpanded,
      settledOpen: settledExpanded,
      settledVisibleCount,
      selectedThreadId: activeThreadId,
      keepThreadIds: [revealThreadId ?? null],
    });
  }, [
    searching,
    displayThreads,
    familyOpts,
    groupBy,
    visibleProjectGroups,
    visibleStatusGroups,
    visibleTagGroups,
    flat,
    visiblePinned,
    visibleActive,
    visibleWorking,
    visibleWatching,
    workingExpanded,
    watchingExpanded,
    snoozedExpanded,
    settledExpanded,
    settledVisibleCount,
    activeThreadId,
    revealThreadId,
  ]);

  useLayoutEffect(() => {
    const next = visibleIds;
    const prev = prevRowIds.current;
    const firstFill = prev.length === 0 && next.length > 0;
    const churn = countIdChurn(prev, next);
    const bulk =
      searching ||
      firstFill ||
      listAnimSkip.current.hydrate ||
      churn > BULK_ROW_DELTA;
    listAnimSkip.current.bulk = bulk;
    if (bulk || listAnimSkip.current.keyboard) applyListMotion();
    prevRowIds.current = next;
  }, [visibleIds, searching, applyListMotion]);

  useEffect(() => {
    listAnimSkip.current.hydrate = false;
    listAnimSkip.current.bulk = searching;
    applyListMotion();
  }, [visibleIds, searching, applyListMotion]);

  const visibleIndex = useMemo(() => {
    const m = new Map<string, number>();
    visibleIds.forEach((id, i) => m.set(id, i));
    return m;
  }, [visibleIds]);

  const visibleIdsRef = useRef(visibleIds);
  const selectAnchorRef = useRef(selectAnchor);
  const projectsRef = useRef(projects);
  projectsRef.current = projects;
  const listMoveProjects = useCallback(() => projectsRef.current, []);
  useEffect(() => {
    visibleIdsRef.current = visibleIds;
    selectAnchorRef.current = selectAnchor;
  });

  const handleSelect = useCallback(
    (id: string, opts?: SelectOpts) => {
      if (opts?.shift) {
        const range = rangeSelectIds(
          visibleIdsRef.current,
          selectAnchorRef.current,
          id,
        );
        setMultiSelected(new Set(range));
        setBatchFeedback(null);
        return;
      }
      if (opts?.meta) {
        setMultiSelected((prev) => toggleIdInSet(prev, id));
        setSelectAnchor(id);
        setBatchFeedback(null);
        return;
      }
      setMultiSelected(new Set());
      setSelectAnchor(id);
      setBatchFeedback(null);
      onSelectThread(id);
    },
    [onSelectThread],
  );

  const clearMulti = useCallback(() => {
    setMultiSelected(new Set());
    setBatchFeedback(null);
  }, []);

  const runBatchArchive = useCallback(async () => {
    if (!onSetArchived || multiSelected.size === 0) return;
    const ids = [...multiSelected];
    for (const id of ids) {
      await onSetArchived(id, true);
    }
    setBatchFeedback(ids.length === 1 ? "1 archived" : `${ids.length} archived`);
    setMultiSelected(new Set());
  }, [multiSelected, onSetArchived]);

  const runBatchSettle = useCallback(async () => {
    if (!onSetSettled || multiSelected.size === 0) return;
    const byId = new Map(threads.map((t) => [t.id, t]));
    const { toSettle, skippedWorking } = planBatchSettle(
      [...multiSelected],
      byId,
    );
    for (const id of toSettle) {
      await onSetSettled(id, "settled");
    }
    setBatchFeedback(formatBatchSettleFeedback(toSettle.length, skippedWorking));
    setMultiSelected(new Set());
  }, [multiSelected, onSetSettled, threads]);

  const regenerateTitles = useCallback(
    async (ids: string[]) => {
      if (!onRegenerateTitle || ids.length === 0) return;
      setRegeneratingTitles((prev) => new Set([...prev, ...ids]));
      try {
        const results = await onRegenerateTitle(ids);
        const failed = results.filter((r) => r.error).length;
        const ok = results.length - failed;
        setBatchFeedback(
          failed === 0
            ? ok === 1
              ? "1 title regenerated"
              : `${ok} titles regenerated`
            : `${ok} titles regenerated, ${failed} failed`,
        );
      } finally {
        setRegeneratingTitles((prev) => {
          const next = new Set(prev);
          for (const id of ids) next.delete(id);
          return next;
        });
      }
    },
    [onRegenerateTitle],
  );

  const runBatchRegenerateTitle = useCallback(async () => {
    if (multiSelected.size === 0) return;
    const ids = [...multiSelected];
    await regenerateTitles(ids);
    setMultiSelected(new Set());
  }, [multiSelected, regenerateTitles]);

  // Stable identity (issue #617): an inline arrow in renderCard would bust
  // ThreadCard's memo on every render.
  const regenerateTitleRow = useCallback(
    (threadId: string) => regenerateTitles([threadId]),
    [regenerateTitles],
  );

  const createInTargetProject = useCallback(() => {
    if (!createTargetProject) return;
    onCreateThread(createTargetProject.id);
  }, [createTargetProject, onCreateThread]);

  const handleBrandCreate = useCallback(() => {
    createInTargetProject();
  }, [createInTargetProject]);

  useSidebarShortcuts({
    visibleIds,
    activeThreadId,
    onSelectThread,
    keyboardSheetOpen,
    setKeyboardSheetOpen,
    setCmdHeld,
    setMultiSelected,
    setSelectAnchor,
    createInTargetProject,
    handleBrandCreate,
    onMoveThread: moveThread,
  });

  const indexHintFor = (id: string): number | null => {
    if (!cmdHeld) return null;
    const i = visibleIndex.get(id);
    if (i == null || i >= 9) return null;
    return i + 1;
  };

  const openIssueForm = (projectId: string) => {
    setIssueFormFor(projectId);
    setIssueRef("");
    setIssueError(null);
    setCreateMenuOpen(false);
  };

  const submitIssueForm = (project: ProjectInfo) => {
    if (!onCreateThreadFromIssue || issuePending) return;
    const ref = issueRef.trim();
    if (!ref) return;
    setIssuePending(true);
    setIssueError(null);
    void onCreateThreadFromIssue({
      projectId: project.id,
      projectPath: project.path,
      ref,
    })
      .then((result) => {
        if (result.ok) {
          setIssueFormFor(null);
          setIssueRef("");
          setIssueError(null);
          return;
        }
        setIssueError(result.reason);
      })
      .catch((err: unknown) => {
        setIssueError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        setIssuePending(false);
      });
  };

  const persistViews = (next: SavedView[]) => {
    setSavedViews(next);
    saveStored(SAVED_VIEWS_KEY, next.length ? serializeSavedViews(next) : null);
  };

  const persistActiveViewId = (id: string | null) => {
    setActiveViewId(id);
    saveStored(ACTIVE_SAVED_VIEW_KEY, id);
  };

  const applyCriteria = (c: SavedViewCriteria) => {
    setStatusFilter(c.status);
    saveStored(STATUS_FILTER_KEY, c.status);
    setProviderFilter([...c.providers]);
    saveStored(PROVIDER_FILTER_KEY, serializeProviderFilter(c.providers));
    setTagFilter(c.tag);
    saveStored(TAG_FILTER_KEY, c.tag);
    setProjectScope(c.projectId);
    saveStored(SCOPE_KEY, c.projectId);
    setGroupBy(c.groupBy);
    saveStored(GROUP_BY_KEY, c.groupBy === "none" ? null : c.groupBy);
    setQuery(c.query);
    if (c.status === "archived") {
      setSettledOpen(true);
      saveFlag(SETTLED_OPEN_KEY, true);
    }
  };

  const currentCriteria = useMemo<SavedViewCriteria>(
    () => ({
      status: statusFilter,
      providers: providerFilter,
      projectId: projectScope,
      tag: tagFilter,
      query: query.trim(),
      groupBy,
    }),
    [statusFilter, providerFilter, projectScope, tagFilter, query, groupBy],
  );

  const activeSavedView =
    savedViews.find((v) => v.id === activeViewId) ?? null;
  const viewModified =
    activeSavedView != null &&
    !criteriaEqual(activeSavedView.criteria, currentCriteria);

  const setScope = (id: string | null) => {
    setProjectScope(id);
    saveStored(SCOPE_KEY, id);
    setScopeMenuOpen(false);
    setFilterMenu(null);
  };

  useEffect(() => {
    if (!scopeRequest) return;
    setProjectScope(scopeRequest);
    saveStored(SCOPE_KEY, scopeRequest);
    onScopeRequestHandled?.();
  }, [scopeRequest, onScopeRequestHandled]);

  const applyStatusFilter = (id: StatusFilter | null) => {
    setStatusFilter(id);
    saveStored(STATUS_FILTER_KEY, id);
    setFilterMenu(null);
    if (id === "archived") {
      setSettledOpen(true);
      saveFlag(SETTLED_OPEN_KEY, true);
    }
  };

  const applyGroupBy = (id: GroupBy) => {
    setGroupBy(id);
    saveStored(GROUP_BY_KEY, id === "none" ? null : id);
    setFilterMenu(null);
  };

  const applyTagFilter = (tag: string | null) => {
    setTagFilter(tag);
    saveStored(TAG_FILTER_KEY, tag);
    setFilterMenu(null);
  };

  const toggleProviderFilter = (id: string) => {
    setProviderFilter((prev) => {
      const next = prev.includes(id)
        ? prev.filter((p) => p !== id)
        : [...prev, id];
      saveStored(PROVIDER_FILTER_KEY, serializeProviderFilter(next));
      return next;
    });
  };

  const toggleFilterMenu = (menu: FilterMenu) => {
    setCreateMenuOpen(false);
    setScopeMenuOpen(false);
    setViewEditor(null);
    setMoreOpen(false);
    setFilterMenu((open) => (open === menu ? null : menu));
  };

  const toggleMore = () => {
    setCreateMenuOpen(false);
    setScopeMenuOpen(false);
    setViewEditor(null);
    setBasePicker(null);
    setFilterMenu(null);
    setMoreOpen((open) => !open);
  };

  const closeMore = (returnFocus: boolean) => {
    setMoreOpen(false);
    if (returnFocus) moreTriggerRef.current?.focus();
  };

  const onMoreBlur = (e: React.FocusEvent<HTMLElement>) => {
    if (!moreOpen) return;
    const next = e.relatedTarget;
    if (next instanceof Node && e.currentTarget.contains(next)) return;
    setMoreOpen(false);
  };

  const onMoreKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (!moreOpen) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeMore(true);
      return;
    }
    // Tab leaves the menu. Focus returns to More first so the browser's
    // default tab move continues from that button. Hidden Electron does not
    // fire the blur that would otherwise close it.
    if (e.key === "Tab") {
      closeMore(true);
      return;
    }
    const menu = moreHostRef.current?.querySelector<HTMLElement>(
      "[data-app-more-menu]",
    );
    if (!menu) return;
    if (moveAppMenuFocus(menu, e.key)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const recallSavedView = (view: SavedView) => {
    persistActiveViewId(view.id);
    applyCriteria(view.criteria);
    setViewEditor(null);
    setFilterMenu(null);
  };

  const submitViewEditor = () => {
    if (!viewEditor) return;
    if (viewEditor.mode === "save") {
      const next = addSavedView(savedViews, {
        name: viewEditor.name,
        criteria: currentCriteria,
      });
      if (next.length === savedViews.length) return;
      persistViews(next);
      persistActiveViewId(next[0]!.id);
      setViewEditor(null);
      return;
    }
    if (!activeSavedView) return;
    const next = renameSavedView(savedViews, activeSavedView.id, viewEditor.name);
    persistViews(next);
    setViewEditor(null);
  };

  const updateActiveView = () => {
    if (!activeSavedView || !viewModified) return;
    persistViews(
      updateSavedView(savedViews, activeSavedView.id, currentCriteria),
    );
    setFilterMenu(null);
    setViewEditor(null);
  };

  const deleteActiveView = () => {
    if (!activeSavedView) return;
    persistViews(deleteSavedView(savedViews, activeSavedView.id));
    persistActiveViewId(null);
    setFilterMenu(null);
    setViewEditor(null);
  };

  const toggleWorking = () => {
    setWorkingOpen((open) => {
      saveFlag(WORKING_OPEN_KEY, !open);
      return !open;
    });
  };

  const toggleWatching = () => {
    setWatchingOpen((open) => {
      saveFlag(WATCHING_OPEN_KEY, !open);
      return !open;
    });
  };

  const toggleSnoozed = () => {
    setSnoozedOpen((open) => {
      saveFlag(SNOOZED_OPEN_KEY, !open);
      return !open;
    });
  };

  const toggleSettled = () => {
    setSettledOpen((open) => {
      saveFlag(SETTLED_OPEN_KEY, !open);
      if (open) setSettledVisibleCount(SETTLED_TAIL_INITIAL_COUNT);
      return !open;
    });
  };

  const createProjectId = createTargetProject?.id;
  const remoteTarget = Boolean(createTargetProject?.remoteHost);
  const issueProject =
    issueFormFor != null ? projectById.get(issueFormFor) ?? null : null;

  const renderCard = (
    thread: ThreadInfo,
    families: ReadonlyMap<string, string[]>,
    reorderable = false,
  ) => {
    let compact = false;
    for (const kids of families.values()) {
      if (kids.includes(thread.id)) {
        compact = true;
        break;
      }
    }
    const kids = families.get(thread.id) ?? [];
    const familyWorkers = kids
      .map((id) => liveById.get(id))
      .filter((t): t is ThreadInfo => t != null);
    const summary =
      familyWorkers.length > 0
        ? summarizeCrew(familyWorkers)
        : null;
    const wait = waitStates.get(thread.id) ?? null;
    return (
    <Fragment key={`${thread.id}:card`}>
      <ThreadCard
        thread={thread}
        slug={slugFor(thread)}
        projectPath={projectById.get(thread.projectId)?.path ?? null}
        iconUrl={iconUrlFor(thread)}
        providers={providers}
        active={thread.id === activeThreadId}
        multiSelected={multiSelected.has(thread.id)}
        indexHint={indexHintFor(thread.id)}
        now={now}
        onSelect={handleSelect}
        isSettled={effectiveSettled(thread, settleOpts)}
        onSetSettled={onSetSettled}
        onSetPinned={onSetPinned}
        onSetSnoozed={onSetSnoozed}
        onSetTags={onSetTags}
        onSetThreadProject={onSetThreadProject}
        onSetMuted={onSetMuted}
        audio={audioByThread?.get(thread.id) ?? null}
        onSetAudioMuted={onSetAudioMuted}
        onSetEjected={onSetEjected}
        onTeleport={onTeleport}
        onRenameThread={onRenameThread}
        onRegenerateTitle={onRegenerateTitle ? regenerateTitleRow : undefined}
        regeneratingTitle={regeneratingTitles.has(thread.id)}
        onFork={onFork}
        onDuplicate={onDuplicate}
        listMoveProjects={listMoveProjects}
        nested={compact}
        compact={compact}
        familySummary={summary ? crewSummaryLabel(summary) : null}
        familyExpanded={workerOpen.has(thread.id)}
        familyAttention={Boolean(summary && summary.blocked > 0)}
        onToggleFamily={summary ? toggleFamily : undefined}
        wait={wait}
        contentMatch={
          searching && !thread.title.toLowerCase().includes(queryLower)
        }
        conflictForecast={conflictForecast}
        threadTitles={threadTitles}
        dragging={reorderable && dragThreadId === thread.id}
        dropIndicator={
          reorderable && dropTarget?.id === thread.id ? dropTarget.edge : null
        }
        onDragStartRow={reorderable ? onDragStartRow : undefined}
        onDragOverRow={reorderable ? onDragOverRow : undefined}
        onDropRow={reorderable ? onDropRow : undefined}
        onDragEndRow={reorderable ? onDragEndRow : undefined}
      />
    </Fragment>
    );
  };

  // The open thread never vanishes — and neither does a freshly revealed
  // one (new-thread reveal can land on a collapsed shelf).
  const keepIds = [activeThreadId, revealThreadId ?? null];
  const workingCarve = workingExpanded
    ? null
    : flat.working.find((t) => keepIds.includes(t.id)) ?? null;
  const watchingCarve = watchingExpanded
    ? null
    : flat.watching.find((t) => keepIds.includes(t.id)) ?? null;
  const visibleSnoozed = snoozedExpanded ? flat.snoozed : [];
  const snoozedCarve = snoozedExpanded
    ? null
    : flat.snoozed.find((t) => keepIds.includes(t.id)) ?? null;

  const visibleSettled = settledExpanded
    ? settledTail.slice(0, settledVisibleCount)
    : [];
  const settledCarve =
    settledTail.find(
      (t) =>
        keepIds.includes(t.id) &&
        !visibleSettled.some((v) => v.id === t.id),
    ) ?? null;
  const settledHidden = Math.max(0, settledTail.length - settledVisibleCount);

  const renderSnoozed = (thread: ThreadInfo, activeOverride = false) => (
    <SnoozedRow
      key={`${thread.id}:slim`}
      thread={thread}
      slug={slugFor(thread)}
      iconUrl={iconUrlFor(thread)}
      active={activeOverride || thread.id === activeThreadId}
      multiSelected={multiSelected.has(thread.id)}
      indexHint={indexHintFor(thread.id)}
      now={now}
      onSelect={handleSelect}
      onSetSnoozed={onSetSnoozed}
    />
  );

  const renderSettled = (thread: ThreadInfo, activeOverride = false) => (
    <SettledRow
      key={`${thread.id}:slim`}
      thread={thread}
      slug={slugFor(thread)}
      iconUrl={iconUrlFor(thread)}
      active={activeOverride || thread.id === activeThreadId}
      multiSelected={multiSelected.has(thread.id)}
      indexHint={indexHintFor(thread.id)}
      now={now}
      onSelect={handleSelect}
      onSetSettled={thread.archived ? undefined : onSetSettled}
      archived={thread.archived === true}
      onSetArchived={onSetArchived}
    />
  );

  const scopedProject =
    projectScope != null ? projectById.get(projectScope) ?? null : null;
  const scopedSlug = scopedProject
    ? scopedProject.slug || scopedProject.name
    : "All projects";

  const { providerOptions, providerNames } = useProviderOptions(
    providers,
    threads,
  );

  const listEmpty =
    !searching &&
    flat.pinned.length +
      flat.active.length +
      flat.working.length +
      flat.watching.length +
      flat.snoozed.length +
      settledTail.length ===
      0;

  const viewUnavailable =
    activeViewId != null
      ? savedViewUnavailable(currentCriteria, {
          projectIds: new Set(projectById.keys()),
          tags: knownTags,
          providerIds: new Set(providerOptions.map((p) => p.id)),
        })
      : null;

  const keptOutsideFilter = (() => {
    if (!activeThreadId) return false;
    if (
      statusFilter == null &&
      providerFilter.length === 0 &&
      tagFilter == null &&
      projectScope == null
    ) {
      return false;
    }
    const open = liveById.get(activeThreadId);
    if (!open) return false;
    if (!displayThreads.some((t) => t.id === open.id)) return false;
    return !threadMatchesFilter(
      open,
      {
        status: statusFilter,
        providers: providerFilter,
        projectId: projectScope,
        tag: tagFilter,
      },
      waitStates.get(open.id),
    );
  })();

  const moreRunners: Partial<
    Record<(typeof MORE_DESTINATIONS)[number]["id"], () => void>
  > = {};
  if (onOpenActivity) moreRunners.activity = () => onOpenActivity(projectScope);
  if (onOpenKanban) moreRunners.kanban = () => onOpenKanban(projectScope);
  if (onOpenAutomations) moreRunners.automations = onOpenAutomations;
  if (onOpenUsage) moreRunners.usage = onOpenUsage;
  if (onOpenFleet) moreRunners.fleet = onOpenFleet;
  if (onOpenInsights) moreRunners.insights = onOpenInsights;
  if (onOpenDigest) moreRunners.digest = onOpenDigest;
  if (onOpenApprovals) moreRunners.approvals = onOpenApprovals;
  const moreDestinations = MORE_DESTINATIONS.flatMap((dest) => {
    const run = moreRunners[dest.id];
    return run ? [{ ...dest, run }] : [];
  });
  const moreCurrentLabel =
    moreDestinations.find((dest) => dest.view === activeView)?.label ?? null;

  return (
    <aside className={styles.sidebar}>
      {!isWebMode() && <div className={styles.dragRegion} />}
      <header className={styles.header}>
        <div className={styles.brand}>
          <span className={styles.brandMark} aria-hidden>
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M8 1.75 14.25 8 8 14.25 1.75 8Z" />
              <path d="M8 5.25 10.75 8 8 10.75 5.25 8Z" />
            </svg>
          </span>
          <span className={styles.brandName}>{appName}</span>
          {appVersion ? (
            <span className={styles.brandVersion} data-app-version="">
              {appVersion}
            </span>
          ) : null}
          {channel === "nightly" && (
            <span className={styles.brandChannel}>nightly</span>
          )}
        </div>
        <div className={styles.headerNav}>
          <button
            type="button"
            className={styles.iconBtn}
            data-history-back=""
            aria-label="Back"
            title={`Back (${bindingLabel("history.back", true)})`}
            disabled={!canGoBack}
            onClick={onGoBack}
          >
            <Icon size={15}>
              <path d="M19 12H5" />
              <path d="M12 19l-7-7 7-7" />
            </Icon>
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            data-history-forward=""
            aria-label="Forward"
            title={`Forward (${bindingLabel("history.forward", true)})`}
            disabled={!canGoForward}
            onClick={onGoForward}
          >
            <Icon size={15}>
              <path d="M5 12h14" />
              <path d="M12 5l7 7-7 7" />
            </Icon>
          </button>
          {onCollapseSidebar ? (
            <button
              type="button"
              className={styles.iconBtn}
              data-sidebar-collapse=""
              aria-label="Hide sidebar"
              title={`Hide sidebar (${bindingLabel("sidebar.toggle", true)})`}
              onClick={onCollapseSidebar}
            >
              <Icon size={15}>
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <path d="M9 3v18" />
              </Icon>
            </button>
          ) : null}
        </div>
      </header>

      {recordingControl}
      <div className={styles.searchRow}>
        <span className={styles.searchField}>
          <span className={styles.searchIcon} aria-hidden>
            <Icon size={14}>
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </Icon>
          </span>
          <input
            className={styles.searchInput}
            type="search"
            placeholder={searchPlaceholder}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search threads"
          />
          {query === "" ? (
            <kbd
              className={styles.searchKbd}
              title={`Search threads, projects and actions anywhere (${bindingLabel("palette.command", true)})`}
            >
              {bindingLabel("palette.command", true)}
            </kbd>
          ) : null}
        </span>
        <button
          type="button"
          className={styles.iconBtn}
          data-filter-bar-toggle=""
          data-active={filterBarShown ? "true" : undefined}
          aria-expanded={filterBarShown}
          aria-label="Filters, grouping and saved views"
          title={
            filtersEngaged
              ? "Filters are on"
              : "Filters, grouping and saved views"
          }
          disabled={filtersEngaged}
          onClick={toggleFilterBar}
        >
          <Icon size={14}>
            <path d="M4 5h16l-6 8v5l-4 2v-7Z" />
          </Icon>
        </button>
        <span className={styles.scopeMenuHost}>
          <button
            type="button"
            className={styles.iconBtn}
            data-scope-trigger=""
            data-active={projectScope != null ? "true" : undefined}
            title={`Project: ${scopedSlug}`}
            aria-haspopup="menu"
            aria-expanded={scopeMenuOpen}
            aria-label="Filter threads by project"
            onClick={() => {
              setCreateMenuOpen(false);
              setPickProjectOpen(false);
              setFilterMenu(null);
              setViewEditor(null);
              setMoreOpen(false);
              setScopeMenuOpen((open) => !open);
            }}
          >
            {scopedProject ? (
              <ProjectIcon
                url={scopedProject.iconUrl}
                name={scopedProject.slug || scopedProject.name}
                seed={scopedProject.id}
                size={16}
              />
            ) : (
              <Icon size={15}>
                <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
              </Icon>
            )}
            <span className={styles.srOnly}>{scopedSlug}</span>
          </button>
          {scopeMenuOpen && (
            <ScopeMenu
              projects={projects}
              setScope={setScope}
              onEditProject={onEditProject}
              onRemoveProject={onRemoveProject}
              setScopeMenuOpen={setScopeMenuOpen}
              setRemoveConfirmId={setRemoveConfirmId}
              onAddProject={onAddProject}
            />
          )}
        </span>
        <span className={styles.searchCreate}>
          <button
            type="button"
            className={styles.iconBtn}
            data-new-thread=""
            aria-haspopup={projects.length > 1 ? "menu" : undefined}
            aria-expanded={projects.length > 1 ? pickProjectOpen : undefined}
            onClick={(e) => {
              // Several projects: pick one. Shift+click keeps the default target.
              if (projects.length > 1 && !e.shiftKey) {
                setCreateMenuOpen(false);
                setScopeMenuOpen(false);
                setFilterMenu(null);
                setMoreOpen(false);
                setPickProjectOpen((open) => !open);
                return;
              }
              handleBrandCreate();
            }}
            disabled={!canCreate}
            title={
              canCreate
                ? createTargetLabel
                : "Add a project before creating a thread"
            }
            aria-label={createTargetLabel}
          >
            <Icon size={15}>
              <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
              <path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z" />
            </Icon>
          </button>
          {pickProjectOpen && projects.length > 1 && (
            <div className={styles.menu} role="menu" data-new-thread-projects="">
              {projects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={styles.scopeItem}
                  role="menuitem"
                  data-new-thread-project={p.id}
                  onClick={() => {
                    setPickProjectOpen(false);
                    onCreateThread(p.id);
                  }}
                >
                  <ProjectIcon
                    url={p.iconUrl}
                    name={p.slug || p.name}
                    seed={p.id}
                    size={16}
                  />
                  {p.slug || p.name}
                  <HostChip host={p.host} />
                </button>
              ))}
            </div>
          )}
          {canCreate && createTargetProject && (
            <span className={styles.menuWrap}>
              <button
                type="button"
                className={styles.caretBtn}
                data-new-thread-caret=""
                title="Thread options"
                aria-label="Thread options"
                aria-haspopup="menu"
                aria-expanded={createMenuOpen}
                onClick={() => {
                  setScopeMenuOpen(false);
                  setPickProjectOpen(false);
                  setFilterMenu(null);
                  setViewEditor(null);
                  setBasePicker(null);
                  setMoreOpen(false);
                  setCreateMenuOpen((open) => !open);
                }}
              >
                <Icon size={10}>
                  <path d="m6 9 6 6 6-6" />
                </Icon>
              </button>
              {createMenuOpen && (
                <CreateThreadMenu
                  remoteTarget={remoteTarget}
                  createProjectId={createProjectId}
                  setCreateMenuOpen={setCreateMenuOpen}
                  setBasePicker={setBasePicker}
                  onCreateThread={onCreateThread}
                  listBaseBranches={listBaseBranches}
                  basePicker={basePicker}
                  onCreateThreadFromIssue={onCreateThreadFromIssue}
                  openIssueForm={openIssueForm}
                  listCliSessions={listCliSessions}
                  importCliSession={importCliSession}
                  setImportCliProvider={setImportCliProvider}
                />
              )}
            </span>
          )}
        </span>
      </div>

      {filterBarShown && (
      <FilterBar
        activeSavedView={activeSavedView}
        viewModified={viewModified}
        filterMenu={filterMenu}
        toggleFilterMenu={toggleFilterMenu}
        savedViews={savedViews}
        viewEditor={viewEditor}
        activeViewId={activeViewId}
        recallSavedView={recallSavedView}
        submitViewEditor={submitViewEditor}
        setViewEditor={setViewEditor}
        updateActiveView={updateActiveView}
        deleteActiveView={deleteActiveView}
        statusFilter={statusFilter}
        applyStatusFilter={applyStatusFilter}
        providerFilter={providerFilter}
        providerNames={providerNames}
        setProviderFilter={setProviderFilter}
        providerOptions={providerOptions}
        toggleProviderFilter={toggleProviderFilter}
        providers={providers}
        knownTags={knownTags}
        tagFilter={tagFilter}
        applyTagFilter={applyTagFilter}
        groupBy={groupBy}
        applyGroupBy={applyGroupBy}
      />
      )}


      {importCliProvider &&
        listCliSessions &&
        importCliSession &&
        createProjectId && (
          <ImportCliSessionModal
            projectId={createProjectId}
            provider={importCliProvider}
            threads={threads}
            listCliSessions={listCliSessions}
            importCliSession={importCliSession}
            onClose={() => setImportCliProvider(null)}
            onImported={(imported) => {
              setImportCliProvider(null);
              onSelectThread(imported.id);
            }}
          />
        )}

      {issueProject && onCreateThreadFromIssue && (
        <form
          className={styles.issueForm}
          data-issue-form={issueProject.id}
          onSubmit={(e) => {
            e.preventDefault();
            submitIssueForm(issueProject);
          }}
        >
          <input
            className={styles.issueInput}
            type="text"
            value={issueRef}
            onChange={(e) => setIssueRef(e.target.value)}
            placeholder="GitHub URL, Linear URL, or ENG-123"
            aria-label="GitHub or Linear issue URL or reference"
            data-issue-input={issueProject.id}
            disabled={issuePending}
            autoComplete="off"
            spellCheck={false}
          />
          {issueError && (
            <p
              className={styles.issueError}
              role="alert"
              data-issue-error={issueProject.id}
            >
              {issueError}
            </p>
          )}
          <div className={styles.issueActions}>
            <button
              type="submit"
              className={styles.issueCreate}
              data-issue-create={issueProject.id}
              disabled={issuePending || issueRef.trim() === ""}
              aria-busy={issuePending || undefined}
            >
              {issuePending ? "Creating…" : "Create"}
            </button>
            <button
              type="button"
              className={styles.issueCancel}
              data-issue-cancel={issueProject.id}
              disabled={issuePending}
              onClick={closeIssueForm}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div
        className={styles.list}
        data-sidebar-list=""
        data-folder-drop={folderDrop ? "true" : undefined}
        ref={bindListAnimation}
        // OS drags only: row reorder and thread drags carry no files, so
        // they never reach these handlers' work (isFileDrag is false).
        onDragOver={
          onDropFolders &&
          ((e) => {
            if (!isFileDrag(e.dataTransfer)) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
            setFolderDrop(true);
          })
        }
        onDragLeave={
          onDropFolders &&
          ((e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setFolderDrop(false);
            }
          })
        }
        onDrop={
          onDropFolders &&
          ((e) => {
            setFolderDrop(false);
            if (!isFileDrag(e.dataTransfer)) return;
            e.preventDefault();
            const { dirs, skipped } = droppedDirectories(e.dataTransfer);
            onDropFolders(dirs, skipped);
          })
        }
      >
        {projects.length === 0 && (
          <button
            type="button"
            className={styles.addProjectRow}
            onClick={onAddProject}
          >
            Add project
          </button>
        )}

        {viewUnavailable && (
          <p className={styles.emptySearch} data-view-unavailable="">
            {viewUnavailable.message}
          </p>
        )}

        {keptOutsideFilter && (
          <p className={styles.filterCarveOut} data-filter-carve-out="">
            The open thread stays visible even when it doesn't match these
            filters
          </p>
        )}

        {searchInFlight && (
          <p className={styles.searchHint} aria-live="polite">
            Searching…
          </p>
        )}

        {projects.length > 0 && searchEmpty && (
          <p className={styles.emptySearch}>No threads match</p>
        )}

        {searching && !searchInFlight && searchFailed && (
          <p className={styles.emptySearch} role="alert" data-search-failed="">
            Search failed. Edit the query to retry.
          </p>
        )}

        {searching && !searchInFlight && searchTruncated && (
          <p className={styles.searchHint} data-search-truncated="">
            Showing the newest matches. Refine the search to see older ones.
          </p>
        )}

        {searching
          ? visibleFamilyRows(displayThreads, familyOpts).map((thread) =>
              renderCard(thread, searchFamilies),
            )
          : (
            <>
              {groupBy === "project"
                ? visibleProjectGroups.map((g) => {
                    const key = g.project?.id ?? "orphan";
                    const title =
                      g.project?.slug || g.project?.name || "Unknown project";
                    const source =
                      projectGroups.find(
                        (s) => (s.project?.id ?? "orphan") === key,
                      )?.threads ?? g.threads;
                    const families = workerIdsByRoot(source, liveById);
                    return (
                      <div
                        key={key}
                        className={styles.filterGroup}
                        data-filter-group={key}
                        ref={bindListAnimation}
                      >
                        <div className={styles.filterGroupHeader}>
                          {g.project ? (
                            <ProjectIcon
                              url={g.project.iconUrl}
                              name={g.project.slug || g.project.name}
                              seed={g.project.id}
                              size={16}
                            />
                          ) : null}
                          <span className={styles.filterGroupTitle}>{title}</span>
                          {g.project?.folders?.length ? (
                            <span
                              className={styles.folderChip}
                              data-project-folders={g.project.folders.length}
                              title={g.project.folders.join("\n")}
                            >
                              +{g.project.folders.length}
                            </span>
                          ) : null}
                          <span className={styles.filterGroupCount}>
                            {g.threads.length}
                          </span>
                        </div>
                        {g.threads.map((thread) => renderCard(thread, families))}
                      </div>
                    );
                  })
                : groupBy === "status"
                  ? visibleStatusGroups.map((g) => {
                      const source =
                        statusGroups.find((s) => s.id === g.id)?.threads ??
                        g.threads;
                      const families = workerIdsByRoot(source, liveById);
                      return (
                      <div
                        key={g.id}
                        className={styles.filterGroup}
                        data-filter-group={g.id}
                        ref={bindListAnimation}
                      >
                        <div className={styles.filterGroupHeader}>
                          <span className={styles.filterGroupTitle}>{g.label}</span>
                          <span className={styles.filterGroupCount}>
                            {g.threads.length}
                          </span>
                        </div>
                        {g.threads.map((thread) => renderCard(thread, families))}
                      </div>
                      );
                    })
                  : groupBy === "tag"
                    ? visibleTagGroups.map((g) => {
                        const source =
                          tagGroups.find((s) => s.id === g.id)?.threads ??
                          g.threads;
                        const families = workerIdsByRoot(source, liveById);
                        return (
                        <div
                          key={g.id || "untagged"}
                          className={styles.filterGroup}
                          data-filter-group={g.id || "untagged"}
                          ref={bindListAnimation}
                        >
                          <div className={styles.filterGroupHeader}>
                            <span className={styles.filterGroupTitle}>{g.label}</span>
                            <span className={styles.filterGroupCount}>
                              {g.threads.length}
                            </span>
                          </div>
                          {g.threads.map((thread) => renderCard(thread, families))}
                        </div>
                        );
                      })
                    : (
                    <>
                      {visiblePinned.length > 0 && (
                        <div className={styles.groupLabel} data-group-label="pinned">
                          {`Pinned · ${visiblePinned.length}`}
                        </div>
                      )}
                      {visiblePinned.map((thread) =>
                        renderCard(thread, pinnedFamilies, true),
                      )}
                      {visiblePinned.length > 0 && (
                        <div
                          className={styles.pinnedDivider}
                          data-pinned-divider=""
                          aria-hidden
                        />
                      )}
                      {visibleActive.length > 0 && (
                        <div className={styles.groupLabel} data-group-label="recent">
                          {`Recent · ${visibleActive.length}`}
                        </div>
                      )}
                      {visibleActive.map((thread) =>
                        renderCard(thread, activeFamilies, true),
                      )}
                    </>
                  )}

              {listEmpty && projects.length > 0 && !viewUnavailable && (
                <p className={styles.emptySearch}>
                  {filtersOn
                    ? "No threads match these filters"
                    : projectScope
                      ? `No threads in ${scopedSlug} yet`
                      : "No threads yet"}
                </p>
              )}

              {/* Inbox: the shelves sit at the foot of the list. */}
              <div className={styles.shelves}>
              {groupBy === "none" && flat.working.length > 0 && (
                <div className={styles.shelf} ref={bindListAnimation}>
                  <button
                    type="button"
                    className={styles.shelfToggle}
                    data-working-shelf-toggle=""
                    aria-expanded={workingExpanded}
                    onClick={toggleWorking}
                  >
                    <span className={styles.shelfLabelSettled}>
                      {`Working · ${flat.working.length}`}
                    </span>
                    <span className={styles.shelfRuleSettled} />
                    <span
                      className={styles.shelfChevron}
                      data-open={workingExpanded}
                      aria-hidden
                    >
                      <Icon size={12}>
                        <path d="m6 9 6 6 6-6" />
                      </Icon>
                    </span>
                  </button>
                  {workingCarve && renderCard(workingCarve, workingFamilies)}
                  {workingExpanded &&
                    visibleWorking.map((thread) =>
                      renderCard(thread, workingFamilies),
                    )}
                </div>
              )}

              {groupBy === "none" && flat.watching.length > 0 && (
                <div className={styles.shelf} ref={bindListAnimation}>
                  <button
                    type="button"
                    className={styles.shelfToggle}
                    data-watching-shelf-toggle=""
                    aria-expanded={watchingExpanded}
                    onClick={toggleWatching}
                  >
                    <span className={styles.shelfLabelSettled}>
                      {`Watching · ${flat.watching.length}`}
                    </span>
                    <span className={styles.shelfRuleSettled} />
                    <span
                      className={styles.shelfChevron}
                      data-open={watchingExpanded}
                      aria-hidden
                    >
                      <Icon size={12}>
                        <path d="m6 9 6 6 6-6" />
                      </Icon>
                    </span>
                  </button>
                  {watchingCarve && renderCard(watchingCarve, watchingFamilies)}
                  {watchingExpanded &&
                    visibleWatching.map((thread) =>
                      renderCard(thread, watchingFamilies),
                    )}
                </div>
              )}

              {flat.snoozed.length > 0 && (
                <div className={styles.shelf}>
                  <button
                    type="button"
                    className={styles.shelfToggle}
                    data-snoozed-shelf-toggle=""
                    aria-expanded={snoozedExpanded}
                    onClick={toggleSnoozed}
                  >
                    <span className={styles.shelfLabelSnoozed}>
                      {`Snoozed · ${flat.snoozed.length}`}
                    </span>
                    <span className={styles.shelfRuleSnoozed} />
                    <span
                      className={styles.shelfChevron}
                      data-open={snoozedExpanded}
                      aria-hidden
                    >
                      <Icon size={12}>
                        <path d="m6 9 6 6 6-6" />
                      </Icon>
                    </span>
                  </button>
                  {snoozedCarve && renderSnoozed(snoozedCarve, true)}
                  {visibleSnoozed.map((thread) => renderSnoozed(thread))}
                </div>
              )}

              {settledTail.length > 0 && (
                <div className={styles.shelf}>
                  <div className={styles.shelfHeaderRow}>
                    <button
                      type="button"
                      className={styles.shelfToggle}
                      data-settled-shelf-toggle=""
                      aria-expanded={settledExpanded}
                      onClick={toggleSettled}
                    >
                      <span className={styles.shelfLabelSettled}>
                        {`Settled · ${settledTail.length}`}
                      </span>
                      <span className={styles.shelfRuleSettled} />
                      <span
                        className={styles.shelfChevron}
                        data-open={settledExpanded}
                        aria-hidden
                      >
                        <Icon size={12}>
                          <path d="m6 9 6 6 6-6" />
                        </Icon>
                      </span>
                    </button>
                    {settledExpanded && onClearSettled && flat.settled.length > 0 && (
                      <button
                        type="button"
                        className={styles.shelfClear}
                        data-settled-clear-all=""
                        title="Archive every settled thread"
                        onClick={() =>
                          onClearSettled(flat.settled.map((t) => t.id))
                        }
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  {settledCarve && renderSettled(settledCarve, true)}
                  {visibleSettled.map((thread) => renderSettled(thread))}
                  {settledExpanded && settledHidden > 0 && (
                    <button
                      type="button"
                      className={styles.showMore}
                      data-settled-more=""
                      onClick={() =>
                        setSettledVisibleCount(
                          (n) => n + SETTLED_TAIL_PAGE_COUNT,
                        )
                      }
                    >
                      Show {Math.min(settledHidden, SETTLED_TAIL_PAGE_COUNT)} more
                    </button>
                  )}
                </div>
              )}

              {trashedThreads.length > 0 && (
                <TrashedShelf
                  trashedThreads={trashedThreads}
                  trashedOpen={trashedOpen}
                  setTrashedOpen={setTrashedOpen}
                  now={now}
                  onRestoreThread={onRestoreThread}
                  onPurgeThread={onPurgeThread}
                  purgeConfirmId={purgeConfirmId}
                  setPurgeConfirmId={setPurgeConfirmId}
                />
              )}
              </div>
            </>
          )}
      </div>

      {removeConfirmId && (
        <RemoveProjectConfirm
          removeConfirmId={removeConfirmId}
          projectById={projectById}
          threads={threads}
          closeRemoveConfirm={closeRemoveConfirm}
          removeConfirmRef={removeConfirmRef}
          removePending={removePending}
          setRemovePending={setRemovePending}
          onRemoveProject={onRemoveProject}
          setRemoveConfirmId={setRemoveConfirmId}
        />
      )}

      <BatchBar
        multiSelected={multiSelected}
        batchFeedback={batchFeedback}
        runBatchArchive={runBatchArchive}
        runBatchSettle={runBatchSettle}
        runBatchRegenerateTitle={
          onRegenerateTitle ? runBatchRegenerateTitle : undefined
        }
        clearMulti={clearMulti}
        setBatchFeedback={setBatchFeedback}
      />

      <footer className={styles.footer}>
        {toast && <div className={styles.toastDock}>{toast}</div>}
        {projectError && (
          <div className={styles.errorBanner} role="alert">
            <span className={styles.errorText}>{projectError}</span>
            <button
              type="button"
              className={styles.errorDismiss}
              onClick={onDismissProjectError}
              aria-label="Dismiss error"
              title="Dismiss error"
            >
              <Icon size={12}>
                <path d="M18 6 6 18M6 6l12 12" />
              </Icon>
            </button>
          </div>
        )}
        <div className={styles.footerRow}>
          <button
            type="button"
            className={styles.settings}
            title="Settings"
            onClick={() => onOpenSettings?.()}
          >
            <span className={styles.settingsIcon} aria-hidden>
              <Icon size={15}>
                <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
                <circle cx="12" cy="12" r="3" />
              </Icon>
            </span>
            <span className={styles.srOnly}>Settings</span>
          </button>
          {workingCount > 0 && onStopAllRunning && (
            <button
              type="button"
              className={styles.stopAllButton}
              data-stop-all-button=""
              title={`Stop ${workingCount} running ${workingCount === 1 ? "thread" : "threads"}`}
              aria-label={`Stop all (${workingCount})`}
              onClick={onStopAllRunning}
            >
              <Icon size={11}>
                <rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor" />
              </Icon>
              {workingCount}
            </button>
          )}
          <nav className={styles.viewNav} aria-label="App">
        <button
          type="button"
          className={styles.viewNavBtn}
          data-view-nav="planboard"
          title={activeView === "planboard" ? "Back to threads" : "Planboard"}
          data-active={activeView === "planboard" ? "true" : undefined}
          aria-current={activeView === "planboard" ? "page" : undefined}
          onClick={() =>
            // The active destination toggles back to the thread view (#1411).
            activeView === "planboard"
              ? onOpenThreads?.()
              : onOpenPlanboard?.(projectScope)
          }
        >
          <Icon size={15}>
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <path d="M9 4v16M15 4v16" />
          </Icon>
          <span className={styles.srOnly}>Planboard</span>
        </button>
        <button
          type="button"
          className={styles.viewNavBtn}
          data-view-nav="review"
          title={activeView === "prs" ? "Back to threads" : "Review"}
          data-active={activeView === "prs" ? "true" : undefined}
          aria-current={activeView === "prs" ? "page" : undefined}
          onClick={() =>
            activeView === "prs" ? onOpenThreads?.() : onOpenReview?.()
          }
        >
          <Icon size={15}>
            <circle cx="6" cy="6" r="2" />
            <circle cx="18" cy="18" r="2" />
            <path d="M6 8v8a2 2 0 0 0 2 2h8M13 6h3a2 2 0 0 1 2 2v8" />
          </Icon>
          <span className={styles.srOnly}>Review</span>
        </button>
        {moreDestinations.length > 0 && (
          <InsightsMenu
            moreHostRef={moreHostRef}
            moreTriggerRef={moreTriggerRef}
            onMoreBlur={onMoreBlur}
            moreOpen={moreOpen}
            moreCurrentLabel={moreCurrentLabel}
            toggleMore={toggleMore}
            onMoreKeyDown={onMoreKeyDown}
            closeMore={closeMore}
            onOpenThreads={onOpenThreads}
            moreDestinations={moreDestinations}
            activeView={activeView}
          />
        )}
          </nav>
          {memoryEntries != null && (
            <span
              className={styles.memoryPulse}
              data-memory-pulse={memoryEntries}
              title="Shared memories every agent in Solenta can recall"
            >
              <span className={styles.memoryDiamond} aria-hidden />
              {memoryEntries.toLocaleString()}{" "}
              {memoryEntries === 1 ? "memory" : "memories"}
            </span>
          )}
          {stayAwake && onSetStayAwakeMode && (
            <StayAwakeControl
              state={stayAwake}
              onSetMode={onSetStayAwakeMode}
              compact={memoryEntries != null}
            />
          )}
          {(updateState === "available" || updateState === "staged") && (
            <UpdateNotesPopover
              tag={updateTag}
              url={updateUrl}
              notesBody={updateNotesBody}
              publishedAt={updatePublishedAt}
            >
            <button
              type="button"
              className={styles.settingsUpdate}
              data-settings-update=""
              disabled={updating}
              title={
                updateState === "staged"
                  ? "Restart to update"
                  : "Download and install the update"
              }
              onClick={async () => {
                if (updateState === "staged") {
                  void onApplyUpdate?.();
                  return;
                }
                setUpdating(true);
                try {
                  await onDownloadUpdate?.();
                } finally {
                  // On success updateState flips to "staged" and this button
                  // becomes Restart; on failure it stays clickable.
                  setUpdating(false);
                }
              }}
            >
              {updating
                ? "Updating…"
                : updateState === "staged"
                  ? "Restart"
                  : "Update"}
            </button>
            </UpdateNotesPopover>
          )}
        </div>
      </footer>
      <KeyboardSheet
        open={keyboardSheetOpen}
        onClose={() => setKeyboardSheetOpen(false)}
      />
    </aside>
  );
});
