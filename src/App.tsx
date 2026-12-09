import { useRecordingPrivacy } from "./app/useRecordingPrivacy";
import { RecordingPrivacyBanner, RecordingPrivacyControl } from "./components/RecordingPrivacyControl";
import { pushSidebarHosts } from "./remoteHosts";
import { captureComposerDraft, restoreComposerDraft } from "./composerSession";
import { threadProjectMoveBlockReason } from "./threadActionMenu";
import type { ProjectInfo } from "./shared/ipc";
import type { MachineOption } from "./components/WorkspaceStrip";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  Suspense,
  type CSSProperties,
  type WheelEvent as ReactWheelEvent,
} from "react";
import { computerApi, liveComputerHost, useComputerContext } from "./coder/computerContext";
import { useCoder } from "./useCoder";
import { addPrCommentToDraft } from "./prCommentContext";
import type { PrListViewProps } from "./components/PrListView";
import { StarPromptToast } from "./components/StarPromptToast";
import { isDevBuild } from "./coderApi";
import { demoProviderLimits } from "./providerUsageDemo";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Sidebar } from "./components/Sidebar";
import { ThreadView } from "./components/ThreadView";
import type { ComposerProps } from "./components/Composer";
import { REOPEN_PANE_EVENT } from "./paneLayout";
import type { UsageReportControls } from "./components/UsageView";
import {
  AgentsPanel,
  defaultInspectorTab,
  inspectorContextKey,
  type PanelTab,
} from "./components/AgentsPanel";
import { ClaimedLanesHeartbeat } from "./components/LaneHeartbeat";
import type { SettingsPane } from "./components/SettingsModal";
import { SettingsLoadNotice } from "./components/SettingsLoadNotice";
import { ArchiveToast } from "./components/ArchiveToast";
import { ResumeNotice } from "./components/ResumeNotice";
import { StopAllConfirm } from "./components/StopAllConfirm";
import { UNDO_WINDOW_MS, useUndoLast } from "./app/useUndoLast";
import { bindingLabel, matchesBinding } from "./keybindings";
import { isPinned } from "./threadSnooze";
import { AUTO_SETTLE_AFTER_DAYS, effectiveSettled } from "./threadSettle";
import {
  canDetachThread,
  detachThread,
  detachedThreadId,
  detachedWindowTitle,
} from "./detachedWindow";
import { isShortcutBlocked, nextThreadAfterSettle } from "./sidebarSelection";
import { buildFlatSidebar } from "./sidebarGroups";
import {
  canStep,
  EMPTY_HISTORY,
  stepThread,
  visitThread,
  type ThreadHistory,
} from "./threadHistory";
import {
  accumulateSwipe,
  hasHorizontalScrollAncestor,
  type SwipeState,
} from "./swipeNav";
import { WorkflowsModal } from "./components/WorkflowsModal";
import {
  PALETTE_ACTIONS,
  type PaletteMode,
} from "./commandPalette";
import { ConnectionBanner } from "./components/ConnectionBanner";
import { OauthConsentDialog } from "./components/OauthConsentDialog";
import { SshPromptDialog } from "./components/SshPromptDialog";
import { PrHoverFetchContext } from "./components/PrHoverCard";
import { isWebMode } from "./shared/wire";
import { isBuildMismatch } from "./buildMismatch";
import { BuildMismatchScreen } from "./components/BuildMismatchScreen";
import {
  repeatDraftFromDetail,
  type RepeatDraft,
} from "./repeatThread";
import type {
  AttachmentInfo,
  CloneProgressPush,
  AgentProfile,
  ConflictForecast,
  DistilledMemory,
  DistilledWorkflow,
  PrProgressPush,
  ProjectUpdateInput,
} from "./shared/ipc";
import { SIGNIN_TERMINAL_ID } from "./shared/ipc";
import styles from "./App.module.css";
import { syncTheme } from "./theme";
import {
  isReturnableView,
  type ThreadOpenOrigin,
  type ViewReturnState,
} from "./viewReturn";
import {
  initialSidebarWidth,
  SIDEBAR_WIDTH_MIN,
  sidebarFitCap,
} from "./sidebarWidth";
import { useNarrow, useViewportWidth } from "./app/viewport";
import { useAgentsPanelCollapse } from "./app/useAgentsPanelCollapse";
import {
  EMPTY_FORECAST,
  useConflictForecast,
} from "./app/useConflictForecast";
import { useViewNavigation } from "./app/useViewNavigation";
import { useThreadRemoval } from "./app/useThreadRemoval";
import { useSuggestionHandlers } from "./app/useSuggestionHandlers";
import { useThreadRoster } from "./app/useThreadRoster";
import { useCrewHandlers } from "./app/useCrewHandlers";
import { useOnboarding } from "./app/useOnboarding";
import { useIssueStarters } from "./app/useIssueStarters";
import { dialogOpen, useAppShortcuts } from "./app/useAppShortcuts";
import { useSidebarResize } from "./app/useSidebarResize";
import { lazyNamed } from "./lazyNamed";

// Views and dialogs that are closed at boot load on first use, so their code
// stays out of the cold-start parse (#1475 finding 7).
const PrListView = lazyNamed(() =>
  import("./components/PrListView").then((m) => m.PrListView),
);
const KanbanView = lazyNamed(() =>
  import("./components/KanbanView").then((m) => m.KanbanView),
);
const PlanboardView = lazyNamed(() =>
  import("./components/PlanboardView").then((m) => m.PlanboardView),
);
const AutomationsView = lazyNamed(() =>
  import("./components/AutomationsView").then((m) => m.AutomationsView),
);
const ActivityView = lazyNamed(() =>
  import("./components/ActivityView").then((m) => m.ActivityView),
);
const InsightsView = lazyNamed(() =>
  import("./components/InsightsView").then((m) => m.InsightsView),
);
const UsageView = lazyNamed(() =>
  import("./components/UsageView").then((m) => m.UsageView),
);
const FleetView = lazyNamed(() =>
  import("./components/FleetView").then((m) => m.FleetView),
);
const DigestView = lazyNamed(() =>
  import("./components/DigestView").then((m) => m.DigestView),
);
const ApprovalsView = lazyNamed(() =>
  import("./components/ApprovalsView").then((m) => m.ApprovalsView),
);
const SettingsModal = lazyNamed(() =>
  import("./components/SettingsModal").then((m) => m.SettingsModal),
);
const SignInTerminal = lazyNamed(() =>
  import("./components/SignInTerminal").then((m) => m.SignInTerminal),
);
const OnboardingModal = lazyNamed(() =>
  import("./components/onboarding/OnboardingModal").then((m) => m.OnboardingModal),
);
const RunOnMachineSetup = lazyNamed(() =>
  import("./components/RunOnMachineSetup").then((m) => m.RunOnMachineSetup),
);
const AddProjectPathModal = lazyNamed(() =>
  import("./components/AddProjectPathModal").then((m) => m.AddProjectPathModal),
);
const EditProjectModal = lazyNamed(() =>
  import("./components/EditProjectModal").then((m) => m.EditProjectModal),
);
const CommandPalette = lazyNamed(() =>
  import("./components/CommandPalette").then((m) => m.CommandPalette),
);

const EMPTY_AGENT_PROFILES: AgentProfile[] = [];

export type AppView =
  | "thread"
  | "kanban"
  | "planboard"
  | "prs"
  | "automations"
  | "activity"
  | "usage"
  | "fleet"
  | "insights"
  | "digest"
  | "approvals";

/**
 * Collapsed sidebar rail (window controls + Show sidebar). The macOS desktop
 * window draws its traffic lights at x 16..72 (hiddenInset), so the rail is
 * wide enough to hold them instead of letting them cover the page header.
 */
const SIDEBAR_RAIL_WIDTH =
  !isWebMode() &&
  typeof navigator !== "undefined" &&
  /Mac/i.test(navigator.platform || navigator.userAgent || "")
    ? 84
    : 44;

export type DrawerId = "sidebar" | "agents";

type AppProps = {
  /**
   * Test seam. Production reads compile-time __BUILD_SHA__; node tests
   * leave that identifier undeclared (and ESM cannot see a globalThis
   * assignment), so App-level mismatch tests pass a stamped value here.
   */
  rendererSha?: string | null;
};

/**
 * Latches true the first time `open` is true, so a lazy dialog loads on first
 * use and then stays mounted (dialogs keep in-flight callbacks across close).
 */
function useOpenedOnce(open: boolean): boolean {
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  return opened || open;
}


/** This computer in the machine picker (#1835). */
const HERE_LABEL =
  typeof navigator !== "undefined" && /Mac/.test(navigator.platform || "") ? "This Mac" : "This computer";

export default function App({ rendererSha: rendererShaOverride }: AppProps = {}) {
  const rawCoder = useCoder();
  const { coder, privacy, updatePrivacy, knownTags, visibilityKey, isThreadVisible, hiddenSelection } = useRecordingPrivacy(rawCoder);
  const {
    api,
    projects,
    threads,
    providers,
    computer,
    localProviders,
    workflows,
    selectedThreadId,
    selectThread,
    loading,
    detail,
    detailError,
    retryDetail,
    loadOlderMessages,
    ensureFullHistory,
    selectedProjectId,
    error,
    clearError,
    addProject,
    createProject,
    cloneProject,
    ensureScratchProject,
    updateProject,
    createThread,
    listBaseBranches,
    forkThread,
    duplicateThread,
    startRun,
    rewindAndResubmit,
    queued,
    cancelQueued,
    retryQueued,
    steerQueued,
    savePlan,
    editQueued,
    fetchIssue,
    startWorkflowRun,
    retryWorkflowAgent,
    saveWorkflow,
    removeWorkflow,
    exportWorkflowToRepo,
    refreshWorkflows,
    workflowListError,
    stopRun,
    stopAllRuns,
    setPermissionMode,
    respondPermission,
    redirectPermission,
    restartAgentSession,
    freshAgentContext,
    clearQuestion,
    answerSecret,
    setProvider,
    setReasoningEffort,
    applyAgentProfile,
    setWebSearch,
    setFast,
    setUltracode,
    setPlanModel,
    setRoute,
    setAgent,
    listAgents,
    setArchived,
    setSettled,
    setPinned,
    setSortKey,
    setSnoozed,
    setTags,
    setThreadProject,
    setMuted,
    setEjected,
    teleport,
    setCrossThreadInbound,
    setBrowserAccess,
    setQuotaWaitAutoResume,
    resumeQuotaWait,
    resumeCrew,
    renameThread,
    regenerateTitle,
    setNotes,
    setMessagePins,
    setBaseBranch,
    setPendingWorktree,
    refreshWorkerSnapshot,
    resolveSuggestion,
    setFeltEstimate,
    setThreadBudget,
    startSpec,
    stopSpec,
    reviewSpec,
    specArtifact,
    dispatchSpec,
    convergeSpec,
    startTeach,
    stopTeach,
    startAsk,
    stopAsk,
    dismissBtw,
    promoteBtw,
    requestTeachReview,
    deleteThread,
    trashedThreads,
    restoreThread,
    purgeThread,
    removeProject,
    setupWorktree,
    mergeWorktree,
    conflictContext,
    removeWorktree,
    fetchDiff,
    fetchReviewContext,
    fetchImageDiff,
    setReviewAccepted,
    commitChanges,
    setStagedPaths,
    revertFile,
    revertHunk,
    suggestCommitMessage,
    listFiles,
    searchFileContents,
    pickDirectory,
    listSnapWindows,
    captureSnapWindow,
    captureSnapWindowText,
    resolvePaths,
    openWorkspacePath,
    loadToolImage,
    pickAttachments,
    pickFolderAttachments,
    saveAttachmentImage,
    loadAttachmentImage,
    dropAttachmentFiles,
    pushBranch,
    createPr,
    prChecks,
    prStatus,
    prMerge,
    listPrs,
    checkoutPr,
    prTemplate,
    prDetail,
    prEdit,
    prComment,
    prRequestChanges,
    prClose,
    prReady,
    prMergeAt,
    prUpdateBranch,
    prCommentEdit,
    prReaction,
    listIssues,
    setIssuePlanStatus,
    createIssue,
    listOpenIssuesForMention,
    listDiscussionsForMention,
    issueDetailForMention,
    discussionDetailForMention,
    listActivity,
    listUsageByDay,
    listProviderLimits,
    listDigest,
    markDigestSeen,
    listThreadSummaries,
    listCrewTasks,
    crewIntegration,
    integrateWorker,
    listCheckpoints,
    restoreCheckpoint,
    runStats,
    fetchTurnDiff,
    conflictForecast,
    listLocalServers,
    revealInFinder,
    openInEditor,
    listEditors,
    openWorktreeIn,
    gitSyncInfo,
    gitFetch,
    gitRepoInfo,
    gitPull,
    claimLane,
    listLanes,
    previewLane,
    restorePreview,
    recycleWedgedLanes,
    setSpotlight,
    spotlightLane,
    heartbeatLane,
    listDevScripts,
    startDevServer,
    stopDevServer,
    devServerStatus,
    terminal,
    files,
    preview,
    mentions,
    simulator,
    simulatorStatus,
    audioByThread,
    setThreadAudioMuted,
    setVerifyCommand,
    runVerify,
    exportReport,
    exportReportMarkdown,
    runCommand,
    runShell,
    appStatus,
    updateStatus,
    checkUpdate,
    downloadUpdate,
    applyUpdate,
    settings,
    settingsError,
    settingsLoading,
    retrySettings,
    saveSettings,
    stayAwake,
    setStayAwakeMode,
    testWebhook,
    refreshProviders,
    refreshProviderModels,
    refreshLocalProviders,
    projectById,
    searchMemory,
    recentMemory,
    getMemory,
    updateMemory,
    removeMemory,
    storeMemory,
    maintenanceMemory,
    resolveMemory,
    loadCodeMap,
    lintAgentConfig,
    previewAgentConfig,
    writeAgentConfig,
    fusionPlan,
    fusionSync,
    listMcpServers,
    resolveMcpProposal,
    saveMcpServer,
    removeMcpServer,
    setMcpEnabled,
    listMcpCatalog,
    xcodeMcpStatus,
    pairXcodeMcp,
    pickMcpImport,
    previewMcpImport,
    installMcpImport,
    discardMcpImport,
    listSkills,
    addSkill,
    removeSkill,
    syncSkills,
    listSkillCatalog,
    pickSkillImport,
    previewSkillImport,
    installSkillImport,
    discardSkillImport,
    detectHarnessSources,
    previewHarnessImport,
    installHarnessImport,
    discardHarnessImport,
    listCliCommands,
    listCliSessions,
    importCliSession,
    searchThreads,
    searchMessages,
    peekThread,
    automations,
    addAutomation,
    updateAutomation,
    removeAutomation,
    runAutomationNow,
    trustAutomationsFile,
    listAutomationRuns,
    refreshAutomations,
    sidebarHosts,
  } = coder;

  useEffect(() => {
    if (!settings?.theme) return;
    return syncTheme(settings.theme);
  }, [settings?.theme]);

  const [changesOpen, setChangesOpen] = useState(false);
  const [changesNonce, setChangesNonce] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editRemoteSettings, setEditRemoteSettings] = useState(false);
  const agentSettings = computer.settings;
  const [settingsPane, setSettingsPane] = useState<SettingsPane | null>(null);
  // Bumped on every Settings close so the Skills tab (mounted behind the
  // modal the whole time) reloads instead of showing what it had before an
  // install/import/add happened in Settings → Skills & MCP.
  const [skillsRefreshKey, setSkillsRefreshKey] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteMode, setPaletteMode] = useState<PaletteMode>("command");
  const paletteModeRef = useRef<PaletteMode>("command");
  paletteModeRef.current = paletteMode;
  /** "Stop all running threads" confirm (⌘K palette action + sidebar control). */
  const [stopAllConfirmOpen, setStopAllConfirmOpen] = useState(false);
  /** Mid-session latch so finishing the tour does not wait on settings.set. */
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  /** Relaunch from Settings even after onboardingSeen is true. */
  const [onboardingForceOpen, setOnboardingForceOpen] = useState(false);
  /** Synara-style undo toast after an immediate archive (single or bulk clear). */
  const [archiveToastIds, setArchiveToastIds] = useState<string[] | null>(null);
  /** Undo toast after moving a thread to Recently deleted (#940). */
  const [deleteToastId, setDeleteToastId] = useState<string | null>(null);
  /** "Started in background: <title>" toast (#1778), with an Open action. */
  const [backgroundToast, setBackgroundToast] = useState<{
    id: string;
    title: string;
  } | null>(null);
  /**
   * Error toast after projects.remove rejects. Title reads:
   * Failed to remove "slug", plus the reason — swallowing it left the user
   * with no idea what to fix. Cleared on dismiss / timeout.
   */
  const [removeFailMessage, setRemoveFailMessage] = useState<string | null>(
    null,
  );
  const [addPathOpen, setAddPathOpen] = useState(false);
  const createdFirstThreadRef = useRef<{
    id: string;
    projectId: string;
  } | null>(null);
  const [editProjectId, setEditProjectId] = useState<string | null>(null);
  const [view, setView] = useState<AppView>(() => {
    if (typeof window === "undefined") return "thread";
    const requested = new URLSearchParams(window.location.search).get("view");
    return requested === "usage" ? "usage" : "thread";
  });
  // The scheduler can pause an automation in the background (#160); reload
  // on open so the row shows Off and the reason instead of boot-time state.
  const [focusAutomationId, setFocusAutomationId] = useState<string | null>(
    null,
  );
  useEffect(() => {
    if (view === "automations") void refreshAutomations().catch(() => {});
  }, [view, refreshAutomations]);
  useEffect(() => {
    if (view !== "automations") setFocusAutomationId(null);
  }, [view]);
  const quotaDemo =
    isDevBuild() &&
    typeof window !== "undefined" &&
    !(window as unknown as { coder?: unknown }).coder;
  const [planboardProjectId, setPlanboardProjectId] = useState<string | null>(null);
  const planboardOwner = projects.find(p => p.id === planboardProjectId) ?? projects[0];
  const planboardComputer = useComputerContext(api, view === "planboard" ? liveComputerHost(planboardOwner?.host, sidebarHosts) : undefined, settings, localProviders);
  const settingsComputer = view === "planboard" ? planboardComputer : computer;
  const [kanbanProjectId, setKanbanProjectId] = useState<string | null>(null);
  const [activityProjectId, setActivityProjectId] = useState<string | null>(null);
  const [usageControls, setUsageControls] = useState<UsageReportControls>({
    range: 7,
    metric: "cost",
    group: "model",
  });
  const [repeatDraft, setRepeatDraft] = useState<RepeatDraft | null>(null);
  const [workflowDraft, setWorkflowDraft] = useState<DistilledWorkflow | null>(
    null,
  );
  const [workflowsOpen, setWorkflowsOpen] = useState(false);
  const workflowSelection = useRef({ threadId: selectedThreadId, computer: computer.key });
  workflowSelection.current = { threadId: selectedThreadId, computer: computer.key };
  useEffect(() => {
    setWorkflowsOpen(false);
    setWorkflowDraft(null);
  }, [computer.key]);
  const [distillError, setDistillError] = useState<string | null>(null);
  const [memoryDraft, setMemoryDraft] = useState<DistilledMemory | null>(null);
  const clearMemoryDraft = useCallback(() => setMemoryDraft(null), []);
  const [chipError, setChipError] = useState<string | null>(null);
  const [dropNotice, setDropNotice] = useState<string | null>(null);
  /** Discarded queued follow-up, handed back to the composer draft (#364, #1212). */
  const [queuedDraftRestore, setQueuedDraftRestore] =
    useState<ComposerProps["restoreDraft"]>(null);
  const clearQueuedDraftRestore = useCallback(
    () => setQueuedDraftRestore(null),
    [],
  );
  /** Freshly created thread the Sidebar should reveal (expand/scroll/flash). */
  const [revealThreadId, setRevealThreadId] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<DrawerId | null>(null);
  const [forecast, setForecast] = useState<ConflictForecast>(EMPTY_FORECAST);
  const narrow = useNarrow();
  const viewportWidth = useViewportWidth();
  const [preferredSidebarWidth, setPreferredSidebarWidth] = useState(
    initialSidebarWidth,
  );
  const [agentsCollapsed, setAgentsCollapsed] = useState(true);
  /** Detached thread window (#519): no sidebar, selection locked. */
  const [detachedId] = useState(detachedThreadId);
  /** Wide layouts: the thread sidebar folds to a rail (#1411, ⌘B). */
  const [sidebarHidden, setSidebarHidden] = useState(() => {
    if (detachedId) return true;
    try {
      return window.localStorage.getItem("app:sidebarHidden") === "1";
    } catch {
      return false;
    }
  });
  const toggleSidebar = useCallback(() => {
    if (detachedId) return;
    setSidebarHidden((hidden) => {
      const next = !hidden;
      try {
        window.localStorage.setItem("app:sidebarHidden", next ? "1" : "0");
      } catch {
        // storage blocked: still toggle for this session
      }
      return next;
    });
  }, [detachedId]);
  /** Manual inspector tabs for this renderer session. Collapse unmounts the panel. */
  const [inspectorChoices, setInspectorChoices] = useState<
    Record<string, PanelTab>
  >({});
  const sidebarPaneRef = useRef<HTMLDivElement>(null);
  const sidebarDragRef = useRef<{ finish(commit: boolean): void } | null>(
    null,
  );
  const agentsPaneRef = useRef<HTMLDivElement>(null);
  const threadsBtnRef = useRef<HTMLButtonElement>(null);
  const agentsBtnRef = useRef<HTMLButtonElement>(null);
  const agentsExpandRef = useRef<HTMLButtonElement>(null);
  const lastDrawerRef = useRef<DrawerId | null>(null);
  const collapseSourceRef = useRef<"user" | null>(null);
  const rememberLastRef = useRef(false);
  const appliedPanelDefaultRef = useRef<"closed" | "open" | null>(null);
  rememberLastRef.current = settings?.agentsPanelRememberLast === true;
  const hideAgentsRail = agentsCollapsed && !narrow;
  // Agents panel open is the case that can squeeze the transcript. The
  // collapsed rail still leaves room for the widest sidebar above 900px.
  const sidebarFit = sidebarFitCap(viewportWidth, !agentsCollapsed && !narrow);
  const sidebarWidth = Math.min(preferredSidebarWidth, sidebarFit);
  const preferredSidebarRef = useRef(preferredSidebarWidth);
  preferredSidebarRef.current = preferredSidebarWidth;
  const sidebarFitRef = useRef(sidebarFit);
  sidebarFitRef.current = sidebarFit;

  const viewRef = useRef(view);
  viewRef.current = view;
  const selectedThreadIdRef = useRef(selectedThreadId);
  selectedThreadIdRef.current = selectedThreadId;
  const inspectorProjectIdRef = useRef<string | null>(null);
  const planboardProjectIdRef = useRef(planboardProjectId);
  planboardProjectIdRef.current = planboardProjectId;
  const kanbanProjectIdRef = useRef(kanbanProjectId);
  kanbanProjectIdRef.current = kanbanProjectId;
  const activityProjectIdRef = useRef(activityProjectId);
  activityProjectIdRef.current = activityProjectId;
  const projectsRef = useRef(projects);
  projectsRef.current = projects;
  /**
   * One session-only return destination (#942). Replaces the Activity/Kanban
   * in-view latch from #944: opening a thread from a report/board captures
   * view + project + row, and Back (or the same nav item) restores it.
   */
  const [returnTo, setReturnTo] = useState<ViewReturnState | null>(null);
  const returnToRef = useRef(returnTo);
  returnToRef.current = returnTo;
  const [viewRestore, setViewRestore] = useState<ViewReturnState | null>(null);
  const clearViewRestore = useCallback(() => setViewRestore(null), []);

  const handleSelectThread = useCallback(
    (id: string, origin?: ThreadOpenOrigin) => {
      // A detached window stays on its thread; links elsewhere get their own.
      if (detachedId && id !== detachedId) {
        detachThread(id);
        return;
      }
      const current = viewRef.current;
      if (isReturnableView(current)) {
        const projectId =
          origin?.projectId !== undefined
            ? origin.projectId
            : current === "planboard"
              ? planboardProjectIdRef.current
              : current === "kanban"
                ? kanbanProjectIdRef.current
                : current === "activity"
                  ? activityProjectIdRef.current
                  : null;
        setReturnTo({
          view: current,
          projectId,
          sort: origin?.sort,
          query: origin?.query,
          projectFilter: origin?.projectFilter,
          rowKey: origin?.rowKey ?? id,
          rowIndex: origin?.rowIndex ?? 0,
          scrollTop: origin?.scrollTop ?? 0,
          scrollKey: origin?.scrollKey,
        });
      } else if (current !== "thread") {
        setReturnTo(null);
      }
      setView("thread");
      setDrawer(null);
      selectThread(id);
    },
    [selectThread, detachedId],
  );

  /**
   * Palette message hit (#1761): open the thread, then reveal the exact
   * message the same way a pinned-message jump does (ThreadView's
   * revealMessageId prop). Cleared after the flash so it does not pin the
   * view there on a later, unrelated thread switch.
   */
  const [revealMessageId, setRevealMessageId] = useState<string | null>(null);
  const revealMessageTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(revealMessageTimerRef.current), []);
  const handleSelectMessage = useCallback(
    (threadId: string, messageId: string) => {
      handleSelectThread(threadId);
      setRevealMessageId(messageId);
      clearTimeout(revealMessageTimerRef.current);
      revealMessageTimerRef.current = setTimeout(
        () => setRevealMessageId(null),
        1600,
      );
    },
    [handleSelectThread],
  );
  const liveThreadIds = useMemo(
    () => (loading ? undefined : threads.map((t) => t.id)),
    [loading, threads],
  );
  const rememberInspectorTab = useCallback(
    (
      tab: PanelTab,
      context?: {
        view?: string;
        threadId?: string | null;
        projectId?: string | null;
      },
    ) => {
      const viewName = context?.view ?? viewRef.current;
      const threadId =
        context && "threadId" in context
          ? (context.threadId ?? null)
          : viewName === "thread"
            ? selectedThreadIdRef.current
            : null;
      const projectId =
        context && "projectId" in context
          ? (context.projectId ?? null)
          : inspectorProjectIdRef.current;
      const key = inspectorContextKey({ view: viewName, threadId, projectId });
      setInspectorChoices((prev) =>
        prev[key] === tab ? prev : { ...prev, [key]: tab },
      );
    },
    [],
  );
  /** The "no verify command" @problems row (#1722) opens Environment › Verify. */
  const revealVerifySettings = useCallback(() => {
    if (narrow) setDrawer("agents");
    else setAgentsCollapsed(false);
    rememberInspectorTab("git");
  }, [narrow, rememberInspectorTab]);
  const revealAgentsTeam = useCallback(
    (threadId?: string) => {
      if (narrow) setDrawer("agents");
      else setAgentsCollapsed(false);
      // The header calls this as an onClick, so the first argument can be the event.
      const id =
        typeof threadId === "string" ? threadId : selectedThreadIdRef.current;
      rememberInspectorTab("agents", {
        view: "thread",
        threadId: id,
        projectId: inspectorProjectIdRef.current,
      });
    },
    [narrow, rememberInspectorTab],
  );
  const openCrewIntegration = useCallback(
    (leadId: string) => {
      handleSelectThread(leadId);
      revealAgentsTeam(leadId);
    },
    [handleSelectThread, revealAgentsTeam],
  );

  // The three panes are memo'd (issue #91): a 700ms stream tick must only
  // re-render the pane whose data moved. That only holds while EVERY prop
  // stays identical, so the handlers below are stable and the list-derived
  // ones (handoffSource, rosterKey) collapse the churning array to a value
  // that moves when the thing the pane cares about moves.
  // Unscoped (#597) means "the project I am in": land the board on the
  // selected thread's project instead of the first project (#207). A scalar
  // dep keeps the handler identity stable across thread-list churn.
  const selectedThreadProjectId =
    threads.find((t) => t.id === selectedThreadId)?.projectId ?? null;
  const selectedThreadProjectIdRef = useRef(selectedThreadProjectId);
  selectedThreadProjectIdRef.current = selectedThreadProjectId;

  const {
    openThreads,
    openKanban,
    openPlanboard,
    openPrs,
    openAutomations,
    openActivity,
    openUsage,
    openFleet,
    openInsights,
    loadFailureModes,
    loadFleetEvidence,
    openDigest,
    openApprovals,
    handleReturnToView,
  } = useViewNavigation({
    api,
    viewRef,
    returnToRef,
    projectsRef,
    selectedThreadProjectIdRef,
    setView,
    setDrawer,
    setReturnTo,
    setViewRestore,
    setRepeatDraft,
    setKanbanProjectId,
    setPlanboardProjectId,
    setActivityProjectId,
  });
  const handleOpenAutomation = useCallback(
    (automationId?: string) => {
      setFocusAutomationId(automationId ?? null);
      openAutomations();
    },
    [openAutomations],
  );
  const openSettings = useCallback((pane?: SettingsPane) => {
    setSettingsPane(pane ?? "general");
    setSettingsOpen(true);
  }, []);
  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
    setSkillsRefreshKey((n) => n + 1);
  }, []);
  const closeChanges = useCallback(() => setChangesOpen(false), []);
  const openChanges = useCallback(() => {
    setChangesOpen(true);
    setChangesNonce((n) => n + 1);
  }, []);
  const clearReveal = useCallback(() => setRevealThreadId(null), []);
  /** solenta://project/<id> link waiting for the Sidebar to scope to it. */
  const [scopeRequest, setScopeRequest] = useState<string | null>(null);
  const clearScopeRequest = useCallback(() => setScopeRequest(null), []);

  // Notification clicks and solenta:// deep links (#186) from main.
  useEffect(() => {
    const offThread = api.on("thread:select", (id) => {
      if (typeof id !== "string" || !id) return;
      handleSelectThread(id);
      setRevealThreadId(id);
    });
    const offProject = api.on("project:select", (id) => {
      if (typeof id !== "string" || !id) return;
      setView("thread");
      setDrawer(null);
      setScopeRequest(id);
    });
    // solenta://new?prompt=...&project=... (#1766): a fresh draft thread
    // with the prompt pre-filled in the composer, never sent — a link must
    // not be able to start a run by itself. Reuses the same restoreDraft
    // path as a discarded queued follow-up (#364/#1212).
    const offNewDraft = isWebMode() ? () => {} : api.on("thread:newDraft", (payload) => {
      const prompt = payload?.prompt;
      if (typeof prompt !== "string" || !prompt) return;
      setView("thread");
      setDrawer(null);
      void createThread("New Thread", payload.projectId ?? undefined).then(
        (t) => {
          if (!t) return;
          setRevealThreadId(t.id);
          setQueuedDraftRestore({ threadId: t.id, text: prompt });
        },
      );
    });
    return () => {
      offThread();
      offProject();
      offNewDraft();
    };
  }, [api, handleSelectThread, createThread]);

  // Detached window (#519): the title carries the attention dot (Window menu,
  // Mission Control, taskbar), and the window closes once its thread is gone.
  const detachedThread = detachedId
    ? threads.find((t) => t.id === detachedId)
    : undefined;
  const detachedTitle = detachedId ? (hiddenSelection ? "Solenta · Recording mode" : detachedWindowTitle(detachedThread)) : null;
  useEffect(() => {
    if (detachedTitle) document.title = detachedTitle;
  }, [detachedTitle]);
  const detachedGone = Boolean(detachedId) && !loading && !rawCoder.threads.some((t) => t.id === detachedId);
  useEffect(() => {
    if (detachedGone) window.close();
  }, [detachedGone]);

  // Main window: open the selected thread in its own window.
  useEffect(() => {
    if (!canDetachThread()) return;
    const onKey = (e: KeyboardEvent) => {
      if (!matchesBinding(e, "thread.detach")) return;
      const id = selectedThreadIdRef.current;
      if (!id || viewRef.current !== "thread") return;
      e.preventDefault();
      detachThread(id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const handleCreateThread = useCallback(
    (projectId?: string, opts?: { worktree?: boolean; orchestrate?: boolean; teach?: boolean; ask?: boolean; issueNumber?: number | null; baseBranch?: string | null }) => {
      void createThread("New Thread", projectId, opts).then((t) => {
        if (t) setRevealThreadId(t.id);
      });
    },
    [createThread],
  );

  const handleAddPrCommentToAgent: NonNullable<PrListViewProps["onAddPrCommentToAgent"]> = async (projectId, input) => {
    if (!projects.some((project) => project.id === projectId)) throw new Error("Project is no longer available");
    const thread = input.threadId
      ? threadsRef.current.find((item) => item.id === input.threadId && item.projectId === projectId && !item.archived)
      : await createThread("New Thread", projectId, { select: false, inheritProvider: false });
    if (!thread) throw new Error("Agent thread is no longer available");
    addPrCommentToDraft(thread.id, input.pr, input.comment);
    handleSelectThread(thread.id);
    setRevealThreadId(thread.id);
  };

  const handleCreateThreadPlain = useCallback(() => {
    void createThread("New Thread");
  }, [createThread]);

  // ⌘Z / toast undo for settle, snooze, archive and their inverses (#1506).
  // Each offer stores the IPC call that restores the state read just before.
  const threadsRef = useRef(threads);
  threadsRef.current = threads;
  // Multi-repo task (#263): a sibling thread for the same task in another repo.
  const handleAddTaskRepo = useCallback(
    (projectId: string) => {
      const src = threadsRef.current.find((t) => t.id === selectedThreadId);
      if (!src) return;
      void createThread(src.title, projectId, { taskGroupFrom: src.id }).then((t) => {
        if (t) setRevealThreadId(t.id);
      });
    },
    [createThread, selectedThreadId],
  );
  /**
   * "Send in background" (⌘⌥Enter on a fresh draft, issue #1778). Creates a
   * SEPARATE thread for the typed prompt instead of running it on the draft
   * being viewed, so the current view and selection never move. Provider +
   * model are inherited for free by createThread (it reads the still-selected
   * draft); permission mode is not, so it is copied explicitly.
   */
  // Stable for the memoized ThreadView. Save errors surface via settingsError.
  const handleDontAskColdResume = useCallback(() => {
    void saveSettings({ confirmColdClaudeResume: false }).catch(() => {});
  }, [saveSettings]);
  const handleSendInBackground = useCallback(
    async (prompt: string, attachments?: AttachmentInfo[]) => {
      const draft = threadsRef.current.find((t) => t.id === selectedThreadId);
      if (!draft) return;
      const t = await createThread("New Thread", draft.projectId, {
        select: false,
      });
      if (!t) return;
      if (draft.permissionMode !== t.permissionMode) {
        void setPermissionMode(
          draft.permissionMode,
          t.id,
          draft.autoApprove ?? null,
        ).catch(() => {});
      }
      try {
        await startRun(prompt, t.id, attachments);
      } catch {
        // startRun already recorded the run-scope error; the thread still
        // exists, so the toast (with Open) is still useful.
      }
      let title = t.title;
      try {
        title = (await api.threads.get(t.id)).thread.title;
      } catch {
        // Fall back to the pre-rename title.
      }
      setBackgroundToast({ id: t.id, title });
    },
    [createThread, startRun, setPermissionMode, selectedThreadId, api],
  );

  const dismissBackgroundToast = useCallback(() => {
    setBackgroundToast(null);
  }, []);

  const openBackgroundThread = useCallback(() => {
    if (!backgroundToast) return;
    handleSelectThread(backgroundToast.id);
    setRevealThreadId(backgroundToast.id);
    setBackgroundToast(null);
  }, [backgroundToast, handleSelectThread]);

  const { undoKey, undoMessage, offerUndo, dismissUndo, runUndo } =
    useUndoLast();
  const offerUndoOnly = useCallback(
    (verb: string, reverse: () => unknown) => {
      setArchiveToastIds(null);
      offerUndo(verb, reverse);
    },
    [offerUndo],
  );
  useEffect(() => {
    if (archiveToastIds) dismissUndo();
  }, [archiveToastIds, dismissUndo]);

  // Settling (not un-settling) the OPEN thread moves selection to the next
  // visible thread; settling a different thread from the sidebar leaves
  // selection alone (#1790). One shared function so the ⌘⇧A shortcut, the
  // sidebar card's settle button, and ThreadView's settle button all agree.
  const handleSetSettled = useCallback(
    (threadId: string, override: "settled" | "active" | null) => {
      const prev =
        threadsRef.current.find((t) => t.id === threadId)?.settledOverride ?? null;
      const settlingOpenThread =
        override === "settled" && prev !== "settled" && threadId === selectedThreadId;
      let nextId: string | null = null;
      if (settlingOpenThread) {
        const afterDaysProp =
          settings == null ? undefined : settings.autoSettleAfterDays;
        const flat = buildFlatSidebar(
          threadsRef.current,
          {
            now: Date.now(),
            autoSettleAfterDays:
              afterDaysProp === undefined ? AUTO_SETTLE_AFTER_DAYS : afterDaysProp,
            autoSettleOnMerge:
              (settings == null ? undefined : settings.autoSettleOnMerge) !== false,
          },
          null,
        );
        const order = [
          ...flat.pinned,
          ...flat.active,
          ...flat.working,
          ...flat.watching,
          ...flat.snoozed,
        ].map((t) => t.id);
        nextId = nextThreadAfterSettle(order, threadId);
      }
      if (prev === override) {
        void setSettled(threadId, override);
        if (nextId) handleSelectThread(nextId);
        return;
      }
      void setSettled(threadId, override).then(() =>
        offerUndoOnly(override === "settled" ? "Settled" : "Unsettled", () => {
          void setSettled(threadId, prev);
          if (settlingOpenThread) handleSelectThread(threadId);
        }),
      );
      if (nextId) handleSelectThread(nextId);
    },
    [setSettled, offerUndoOnly, selectedThreadId, settings, handleSelectThread],
  );

  const handleSetPinned = useCallback(
    (threadId: string, pinned: boolean) => {
      void setPinned(threadId, pinned);
    },
    [setPinned],
  );

  const handleSetSortKey = useCallback(
    (threadId: string, sortKey: number | null) => {
      void setSortKey(threadId, sortKey);
    },
    [setSortKey],
  );

  const handleSetSnoozed = useCallback(
    (threadId: string, until: number | null) => {
      const was = threadsRef.current.find((t) => t.id === threadId)?.snoozedUntil;
      const prev = was != null && was > Date.now() ? was : null;
      void setSnoozed(threadId, until).then(() =>
        offerUndoOnly(until != null ? "Snoozed" : "Unsnoozed", () =>
          setSnoozed(threadId, prev),
        ),
      );
    },
    [setSnoozed, offerUndoOnly],
  );

  const handleSetTags = useCallback(
    (threadId: string, tags: string[]) => {
      void setTags(threadId, tags);
    },
    [setTags],
  );

  // A ref, not a dep: the sidebar cards hold this handler, and projects get a
  // new identity on every threads:changed (#617).
  const projectsForMoveRef = useRef(projects);
  projectsForMoveRef.current = projects;

  /**
   * Run a draft on another machine (#1835): the draft is recreated
   * in that machine's copy of the repo, with its complete composer draft,
   * and the old draft is dropped. Threads never move once they have run.
   */
  const moveDraftToMachine = useCallback(
    async (threadId: string, projectId: string, ownerProject?: ProjectInfo) => {
      // Sidebar moves also reach this path, including threads that have run
      // without a worktree or CLI session. Check their actual history first.
      const source = await api.threads.peek(threadId, { limit: 1 });
      const draft = source.thread;
      if (
        threadProjectMoveBlockReason(draft) || draft.status !== "idle" || draft.sessionId ||
        source.messages.length || source.totalMessageCount || source.hasOlderMessages ||
        source.usage || source.workLog.length
      ) {
        throw new Error("Only an unstarted draft can move to another computer.");
      }
      const [sourceRepo, destinationRepo] = await Promise.all([
        api.git.repoInfo({ threadId }),
        api.git.repoInfo({ projectId }),
      ]);
      if (!sourceRepo.ok || !sourceRepo.originIdentity || !destinationRepo.ok || !destinationRepo.originIdentity) {
        throw new Error("Could not verify both repository origins. Configure origin on both checkouts and update Solenta on both computers, then retry.");
      }
      if (sourceRepo.originIdentity !== destinationRepo.originIdentity) {
        throw new Error("Choose a checkout of the same repository, including its host and full group path. The original draft has been kept.");
      }
      const saved = captureComposerDraft(threadId);
      const created = await createThread(draft.title || "New Thread", projectId, {
        ownerProject,
        inheritProvider: false,
        orchestrate: false,
        worktree: Boolean(draft.pendingWorktree),
        baseBranch: draft.baseBranch ?? null,
      });
      if (!created) throw new Error("Could not start the thread on that computer.");
      restoreComposerDraft(created.id, saved);
      let deleted = false;
      try {
        if (draft.pendingWorktree && draft.worktreeFromOrigin) {
          await api.threads.setPendingWorktree({ threadId: created.id, worktree: true, fromOrigin: true });
        }
        await api.threads.delete({ threadId });
        deleted = true;
        if (!await purgeThread(threadId)) throw new Error("Could not remove the original draft.");
        restoreComposerDraft(threadId, {});
      } catch (err) {
        // Keep both copies if restoring the source fails. Never discard the
        // only remaining copy of a rich draft during rollback.
        const restored = !deleted || await restoreThread(threadId);
        if (restored) {
          restoreComposerDraft(threadId, saved);
          try {
            await api.threads.delete({ threadId: created.id });
            if (await purgeThread(created.id)) restoreComposerDraft(created.id, {});
          } catch { /* The source is safe; a duplicate may remain. */ }
          handleSelectThread(threadId);
        }
        throw err;
      }
    },
    [api, createThread, purgeThread, restoreThread, handleSelectThread],
  );

  const moveDraftToMachineRef = useRef(moveDraftToMachine);
  moveDraftToMachineRef.current = moveDraftToMachine;

  const handleSetThreadProject = useCallback(
    (threadId: string, projectId: string) => {
      const draft = threadsRef.current.find((t) => t.id === threadId);
      const target = projectsForMoveRef.current.find((p) => p.id === projectId);
      // Another computer's project: the draft is recreated there.
      if (draft && target && (draft.host?.key ?? null) !== (target.host?.key ?? null)) {
        void moveDraftToMachineRef.current(threadId, projectId).catch((err) =>
          setChipError(err instanceof Error ? err.message : String(err)),
        );
        return;
      }
      void setThreadProject(threadId, projectId);
    },
    [setThreadProject],
  );


  const startWithoutProject = useCallback(
    async (threadId: string) => {
      const scratch = await ensureScratchProject();
      if (scratch) await setThreadProject(threadId, scratch.id);
    },
    [ensureScratchProject, setThreadProject],
  );

  const handleSetMuted = useCallback(
    (threadId: string, muted: boolean) => {
      void setMuted(threadId, muted);
    },
    [setMuted],
  );

  const handleSetEjected = useCallback(
    (threadId: string, ejected: boolean) => {
      void setEjected(threadId, ejected);
    },
    [setEjected],
  );

  const handleRenameThread = useCallback(
    (threadId: string, title: string) => {
      void renameThread(threadId, title);
    },
    [renameThread],
  );

  const handleRenameOpenThread = useCallback(
    (title: string) => {
      if (!selectedThreadId) return;
      void renameThread(selectedThreadId, title);
    },
    [renameThread, selectedThreadId],
  );

  const handleRegenerateOpenThread = useCallback(() => {
    if (!selectedThreadId) return;
    // Same guard as the thread menu item: not while a turn is running.
    const open = threadsRef.current.find((t) => t.id === selectedThreadId);
    if (open?.status === "working") return;
    void regenerateTitle([selectedThreadId]);
  }, [regenerateTitle, selectedThreadId]);

  const handleDuplicateOpenThread = useCallback(() => {
    if (!selectedThreadId) return;
    void duplicateThread(selectedThreadId);
  }, [duplicateThread, selectedThreadId]);

  // An inline arrow here would bust ThreadView's memo on every 700ms stream
  // tick (issue #91); keep it identity-stable per selected thread.
  const handleSettleOpenThread = useCallback(
    () => {
      if (selectedThreadId) handleSetSettled(selectedThreadId, "settled");
    },
    [selectedThreadId, handleSetSettled],
  );

  const handleRepeatSchedule = useCallback(() => {
    const source =
      detail && detail.thread.id === selectedThreadId ? detail : null;
    const draft = repeatDraftFromDetail(source);
    if (!draft) return;
    setRepeatDraft(draft);
    setView("automations");
  }, [detail, selectedThreadId]);

  const handleDistillWorkflow = useCallback(() => {
    if (!selectedThreadId) return;
    void (async () => {
      try {
        const owner = workflowSelection.current;
        const distilled = await api.runs.distill({
          threadId: selectedThreadId,
        });
        if (workflowSelection.current.threadId !== owner.threadId || workflowSelection.current.computer !== owner.computer) return;
        setDistillError(null);
        setWorkflowDraft(distilled);
        setWorkflowsOpen(true);
      } catch (err) {
        setDistillError(
          err instanceof Error && err.message ? err.message : String(err),
        );
      }
    })();
  }, [api, selectedThreadId]);

  // #247: the draft lands in the Memory tab's add form; nothing is stored
  // until the user saves it there.
  const handleDistillMemory = useCallback(() => {
    if (!selectedThreadId) return;
    void (async () => {
      try {
        const draft = await api.runs.distillMemory({
          threadId: selectedThreadId,
        });
        setDistillError(null);
        setMemoryDraft(draft);
        if (narrow) setDrawer("agents");
        else setAgentsCollapsed(false);
        rememberInspectorTab("memory");
      } catch (err) {
        setDistillError(
          err instanceof Error && err.message ? err.message : String(err),
        );
      }
    })();
  }, [api, selectedThreadId, narrow, rememberInspectorTab]);

  const closeWorkflows = useCallback(() => {
    setWorkflowsOpen(false);
    setWorkflowDraft(null);
  }, []);

  const dismissDistillError = useCallback(() => {
    setDistillError(null);
  }, []);

  const handleSetNotes = useCallback(
    (threadId: string, notes: string) => setNotes(threadId, notes),
    [setNotes],
  );

  const handleSetMessagePins = useCallback(
    (
      threadId: string,
      pins: import("./shared/ipc").ThreadMessagePin[],
    ) => setMessagePins(threadId, pins),
    [setMessagePins],
  );

  const handleSetFeltEstimate = useCallback(
    (threadId: string, savedMs: number | null) => {
      void setFeltEstimate(threadId, savedMs);
    },
    [setFeltEstimate],
  );

  const handleStartSpec = useCallback(
    (threadId: string) => {
      void startSpec(threadId);
    },
    [startSpec],
  );

  const handleStopSpec = useCallback(
    (threadId: string) => {
      void stopSpec(threadId);
    },
    [stopSpec],
  );

  const handleReviewSpec = useCallback(
    (threadId: string, decision: "approve" | "revise", feedback?: string) => {
      void reviewSpec(threadId, decision, feedback);
    },
    [reviewSpec],
  );

  const handleDispatchSpec = useCallback(
    (threadId: string) => {
      void dispatchSpec(threadId);
    },
    [dispatchSpec],
  );

  const handleConvergeSpec = useCallback(
    (threadId: string) => {
      void convergeSpec(threadId);
    },
    [convergeSpec],
  );

  const handleStartTeach = useCallback(
    (threadId: string) => {
      void startTeach(threadId);
    },
    [startTeach],
  );

  const handleStopTeach = useCallback(
    (threadId: string) => {
      void stopTeach(threadId);
    },
    [stopTeach],
  );

  const handleRequestTeachReview = useCallback(
    (threadId: string) => {
      void requestTeachReview(threadId);
    },
    [requestTeachReview],
  );

  const handleStartAsk = useCallback(
    (threadId: string) => {
      void startAsk(threadId);
    },
    [startAsk],
  );

  const handleStopAsk = useCallback(
    (threadId: string, opts?: { worktree?: boolean }) => {
      void stopAsk(threadId, opts);
    },
    [stopAsk],
  );

  const handleDismissBtw = useCallback(
    (threadId: string, id: string) => {
      void dismissBtw(threadId, id);
    },
    [dismissBtw],
  );

  const handlePromoteBtw = useCallback(
    (threadId: string, id: string) => {
      void promoteBtw(threadId, id);
    },
    [promoteBtw],
  );

  const handleRowArchived = useCallback(
    (threadId: string, archived: boolean) => {
      void setArchived(archived, threadId).then((ok) => {
        if (!ok) return;
        offerUndoOnly(archived ? "Archived" : "Unarchived", () =>
          setArchived(!archived, threadId),
        );
      });
    },
    [setArchived, offerUndoOnly],
  );

  const handleRowFork = useCallback(
    (threadId: string, opts?: { provider?: string }) => {
      void forkThread(threadId, opts);
    },
    [forkThread],
  );

  const handleRowDuplicate = useCallback(
    (threadId: string) => {
      void duplicateThread(threadId);
    },
    [duplicateThread],
  );

  const forkFromCheckpoint = useCallback(
    (threadId: string, sha: string) =>
      forkThread(threadId, { checkpointSha: sha }),
    [forkThread],
  );

  const handleForkOpen = useCallback(
    async (opts?: {
      provider?: string;
      model?: string | null;
      messageId?: string;
    }) => {
      if (!selectedThreadId) return null;
      return forkThread(selectedThreadId, opts);
    },
    [selectedThreadId, forkThread],
  );

  const dismissDropNotice = useCallback(() => setDropNotice(null), []);
  const dismissChipError = useCallback(() => {
    setChipError(null);
  }, []);

  const handleModelPickerOpen = useCallback(
    (providerId?: string) => {
      void refreshProviders();
      if (providerId) void refreshProviderModels(providerId);
    },
    [refreshProviders, refreshProviderModels],
  );


  // Wrapped, not passed through: this one is bound straight to a button's
  // onClick, so cancelQueued's optional threadId would swallow the DOM event
  // and cancel nothing.
  const handleCancelQueued = useCallback(() => {
    // Non-destructive cancel (#364, #1212): hand the discarded text and
    // files back to that thread's draft only after the host clear lands. A
    // rejected clear keeps the overlay; filling the draft then would
    // duplicate on send.
    const id = selectedThreadId;
    const q = id ? queued[id] : null;
    void cancelQueued().then((cleared) => {
      if (cleared && id && q && (q.prompt || q.attachments?.length)) {
        setQueuedDraftRestore({
          threadId: id,
          text: q.prompt,
          attachments: q.attachments,
        });
      }
    });
  }, [cancelQueued, selectedThreadId, queued]);

  const handleRetryQueued = useCallback(() => {
    retryQueued();
  }, [retryQueued]);

  // "Implement in a new thread" (#1501): the ordinary fork path, out of
  // plan mode, with the plan as its first prompt. A provider builds the plan
  // somewhere else (#241: plan with one model, build with another).
  const handleImplementPlan = useCallback(
    async (plan: string, provider?: string) => {
      if (!selectedThreadId) return;
      const t = await forkThread(
        selectedThreadId,
        provider ? { leavePlan: true, provider } : { leavePlan: true },
      );
      if (!t) return;
      await startRun(`Implement this plan:\n\n${plan}`, t.id);
    },
    [selectedThreadId, forkThread, startRun],
  );

  const handleSavePlan = useCallback(
    (plan: string) => savePlan(plan),
    [savePlan],
  );

  const handleSteerQueued = useCallback(
    (index: number) => void steerQueued(index),
    [steerQueued],
  );

  const handleEditQueued = useCallback(
    (prompt: string, items?: string[], itemAttachments?: AttachmentInfo[][]) => {
      return editQueued(prompt, undefined, items, itemAttachments);
    },
    [editQueued],
  );

  const {
    handleSetArchived,
    handleClearSettled,
    dismissArchiveToast,
    undoArchive,
    handleDeleteThread,
    dismissDeleteToast,
    undoDelete,
    handleRemoveProject,
    dismissRemoveFail,
  } = useThreadRemoval({
    selectedThreadId,
    projects,
    projectById,
    setArchived,
    deleteThread,
    restoreThread,
    removeProject,
    archiveToastIds,
    setArchiveToastIds,
    deleteToastId,
    setDeleteToastId,
    setRemoveFailMessage,
  });

  /** ThreadView's unarchive gets the same undo; archive already has its toast. */
  const handleSetArchivedUndoable = useCallback(
    async (archived: boolean) => {
      const id = selectedThreadId;
      await handleSetArchived(archived);
      if (!archived && id) {
        offerUndoOnly("Unarchived", () => setArchived(true, id));
      }
    },
    [selectedThreadId, handleSetArchived, offerUndoOnly, setArchived],
  );

  // ⌘Z reverses whichever undo toast is showing. Never inside text inputs,
  // the composer or the terminal (isShortcutBlocked), where ⌘Z edits text.
  const undoTargetRef = useRef<(() => unknown) | null>(null);
  undoTargetRef.current = archiveToastIds
    ? undoArchive
    : undoKey != null
      ? runUndo
      : null;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !matchesBinding(e, "undo")) return;
      const undo = undoTargetRef.current;
      if (!undo || isShortcutBlocked(e.target)) return;
      e.preventDefault();
      void undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ⌘⇧P / ⌘⇧A toggle pin and settle for the open thread (#1770), ⌘⌥R
  // regenerates its title. All bindings use mod, so unlike plain-letter shortcuts they still fire while
  // a text field is focused; only an open dialog blocks them.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || dialogOpen()) return;
      const pin = matchesBinding(e, "thread.togglePin");
      const settle = !pin && matchesBinding(e, "thread.toggleSettle");
      const retitle = !pin && !settle && matchesBinding(e, "thread.regenerateTitle");
      if (!pin && !settle && !retitle) return;
      const threadId = selectedThreadId;
      const active = threadId
        ? threadsRef.current.find((t) => t.id === threadId)
        : undefined;
      if (!active) return;
      e.preventDefault();
      if (retitle) {
        handleRegenerateOpenThread();
        return;
      }
      if (pin) {
        handleSetPinned(active.id, !isPinned(active));
        return;
      }
      const afterDaysProp = settings == null ? undefined : settings.autoSettleAfterDays;
      const settled = effectiveSettled(active, {
        now: Date.now(),
        autoSettleAfterDays:
          afterDaysProp === undefined ? AUTO_SETTLE_AFTER_DAYS : afterDaysProp,
        autoSettleOnMerge:
          (settings == null ? undefined : settings.autoSettleOnMerge) !== false,
      });
      handleSetSettled(active.id, settled ? "active" : "settled");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    selectedThreadId,
    handleSetPinned,
    handleSetSettled,
    handleRegenerateOpenThread,
    settings,
  ]);

  // Close the center Changes panel when switching threads (old behavior).
  useEffect(() => {
    setChangesOpen(false);
  }, [selectedThreadId]);

  useConflictForecast({
    threads,
    selectedProjectId,
    conflictForecast,
    setForecast,
  });

  useEffect(() => {
    if (drawer === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawer(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawer]);

  const {
    persistLastIfRemembering,
    collapseAgents,
    collapseAgentsForPanes,
    toggleAgents,
  } = useAgentsPanelCollapse({
    settings,
    narrow,
    agentsCollapsed,
    setAgentsCollapsed,
    setDrawer,
    collapseSourceRef,
    rememberLastRef,
    appliedPanelDefaultRef,
    agentsExpandRef,
  });

  // Back/forward over opened threads (#1506): every selection lands here,
  // whatever opened it; stepping moves the index first so it is not re-pushed.
  const historyRef = useRef<ThreadHistory>(EMPTY_HISTORY);
  // Bumped whenever historyRef moves, so the sidebar's Back/Forward buttons
  // (#1752) can recompute without the stack itself living in React state.
  const [historyTick, setHistoryTick] = useState(0);
  const historyExists = useCallback(
    (id: string) => threadsRef.current.some((t) => t.id === id),
    [],
  );
  useEffect(() => {
    if (selectedThreadId) {
      historyRef.current = visitThread(historyRef.current, selectedThreadId);
      setHistoryTick((n) => n + 1);
    }
  }, [selectedThreadId]);
  const goHistory = useCallback(
    (delta: 1 | -1) => {
      const step = stepThread(historyRef.current, delta, historyExists);
      if (!step) return;
      historyRef.current = step.history;
      setHistoryTick((n) => n + 1);
      handleSelectThread(step.id);
    },
    [handleSelectThread, historyExists],
  );
  const goBack = useCallback(() => goHistory(-1), [goHistory]);
  const goForward = useCallback(() => goHistory(1), [goHistory]);
  // `threads` isn't read directly here, but it's what historyExists actually
  // reads (via threadsRef), so it has to be a dep or a delete/archive would
  // leave a stale button enabled until the next selection change.
  const canGoBack = useMemo(
    () => canStep(historyRef.current, -1, historyExists),
    [historyTick, threads, historyExists],
  );
  const canGoForward = useMemo(
    () => canStep(historyRef.current, 1, historyExists),
    [historyTick, threads, historyExists],
  );

  // Trackpad swipe over the thread pane (#1752): a horizontal wheel run past
  // the threshold commits one step, same as the keyboard/button paths.
  const swipeStateRef = useRef<SwipeState | null>(null);
  const handleThreadPaneWheel = useCallback(
    (e: ReactWheelEvent<HTMLDivElement>) => {
      // Vertical scroll is most wheel traffic; skip the layout-reading
      // ancestor walk for it.
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
      if (hasHorizontalScrollAncestor(e.target as Element)) return;
      const { state, commit } = accumulateSwipe(swipeStateRef.current, e, Date.now());
      swipeStateRef.current = state;
      if (commit) goHistory(commit);
    },
    [goHistory],
  );

  useAppShortcuts({
    toggleSidebar,
    narrow,
    toggleAgents,
    goHistory,
    paletteModeRef,
    setPaletteMode,
    setPaletteOpen,
  });

  // ponytail: restore to the trigger, not a focus trap. Tab can leave the pane.
  useEffect(() => {
    if (drawer) {
      lastDrawerRef.current = drawer;
      const pane =
        drawer === "sidebar" ? sidebarPaneRef.current : agentsPaneRef.current;
      pane?.focus();
    } else if (lastDrawerRef.current) {
      const btn =
        lastDrawerRef.current === "sidebar"
          ? threadsBtnRef.current
          : agentsBtnRef.current;
      btn?.focus();
      lastDrawerRef.current = null;
    }
  }, [drawer]);

  // Gate the open detail on the current selection: while threads.get for a
  // freshly clicked thread is in flight (visible over --serve-web latency),
  // `detail` still holds the PREVIOUS thread. Rendering it under the new
  // sidebar selection shows a stale transcript, and a fast send would go to
  // the new thread while the user reads the old one (issue #83).
  const visibleDetail =
    detail && detail.thread.id === selectedThreadId ? detail : null;

  // Sign in (#1501): the login command runs in the open thread's Terminal
  // pane, or in a dedicated shell when no thread is on screen.
  const [terminalReveal, setTerminalReveal] = useState<{
    nonce: number;
    termId: string;
    threadId: string;
  } | null>(null);
  const [signInShell, setSignInShell] = useState<{
    providerName: string;
    install?: boolean;
    nonce: number;
  } | null>(null);
  const signInThreadId =
    view === "thread" && visibleDetail ? visibleDetail.thread.id : null;
  const handleProviderSignIn = useCallback(
    async (
      providerId: string,
      // `shell`: always the dedicated sign-in shell, never a thread's
      // terminal (onboarding covers the thread view).
      opts?: { install?: boolean; shell?: boolean; name?: string; logout?: boolean },
    ) => {
      const install = opts?.install === true;
      const res = await terminal.signIn({
        provider: providerId,
        threadId: opts?.shell ? null : signInThreadId,
        ...(install ? { install } : {}),
        ...(opts?.logout ? { logout: true } : {}),
      });
      // Either way Settings closes: two modal focus traps fight each other.
      setSettingsOpen(false);
      if (res.threadId === SIGNIN_TERMINAL_ID) {
        const providerName =
          providers.find((p) => p.id === providerId)?.name ?? opts?.name ?? providerId;
        setSignInShell((cur) => ({
          providerName,
          install,
          nonce: (cur?.nonce ?? 0) + 1,
        }));
        return;
      }
      setTerminalReveal((cur) => ({
        termId: res.termId,
        threadId: res.threadId,
        nonce: (cur?.nonce ?? 0) + 1,
      }));
    },
    [terminal, signInThreadId, providers],
  );
  const handleOnboardingSignIn = useCallback(
    (providerId: string, opts?: { install?: boolean; name?: string }) =>
      handleProviderSignIn(providerId, { ...opts, shell: true }),
    [handleProviderSignIn],
  );
  /**
   * The composer picker's star (#1802) writes to the same per-provider
   * favourites Settings → Providers edits, so a starred model joins the
   * picker's cross-provider Favorites group next load.
   */
  const handleToggleModelFavorite = useCallback(
    (providerId: string, modelId: string) => {
      if (agentSettings == null) return;
      const all = agentSettings?.providerModels ?? {};
      const pref = all[providerId] ?? { favorites: [], custom: [] };
      const favorites = pref.favorites.includes(modelId)
        ? pref.favorites.filter((f) => f !== modelId)
        : [...pref.favorites, modelId];
      const next = { ...all, [providerId]: { ...pref, favorites } };
      if (favorites.length === 0 && pref.custom.length === 0) delete next[providerId];
      void (computer.key ? computer.save : saveSettings)({ providerModels: next });
    },
    [agentSettings, computer.key, computer.save, saveSettings],
  );
  const closeSignInShell = useCallback(() => {
    setSignInShell(null);
    void refreshProviders();
  }, [refreshProviders]);

  const project =
    (visibleDetail && projectById.get(visibleDetail.thread.projectId)) ||
    (selectedProjectId ? projectById.get(selectedProjectId) : undefined) ||
    null;

  const threadHost = selectedThreadId
    ? threads.find((t) => t.id === selectedThreadId)?.host ?? visibleDetail?.thread.host ?? project?.host
    : undefined;
  const threadComputer = threadHost ? sidebarHosts.find((h) => h.key === threadHost.key ||
    h.routes?.some((r) => r.key === threadHost.key) ||
    (threadHost.computerId && h.computerId === threadHost.computerId)) ?? {
      key: threadHost.key, label: threadHost.label, status: "offline" as const,
      error: "This computer is not connected in this window.",
    } : null;
  const reconnectThreadComputer = async () => {
    const id = selectedThreadId;
    if (threadComputer?.status !== "online") {
      await pushSidebarHosts((hosts) => api.app.setSidebarHosts(hosts), undefined, { throwOnError: true });
    }
    if (selectedThreadIdRef.current === id) retryDetail();
  };

  const inspectorSummary =
    view === "thread" && selectedThreadId
      ? (threads.find((t) => t.id === selectedThreadId) ?? null)
      : null;
  // Same project object AgentsPanel receives. Board and activity scope can differ.
  const inspectorProjectId = project?.id ?? null;
  inspectorProjectIdRef.current = inspectorProjectId;
  const inspectorKey = inspectorContextKey({
    view,
    threadId: view === "thread" ? selectedThreadId : null,
    projectId: inspectorProjectId,
  });
  const inspectorTab =
    inspectorChoices[inspectorKey] ??
    defaultInspectorTab({
      view,
      summary: inspectorSummary,
      threads,
      workflow: view === "thread" && visibleDetail ? visibleDetail.workflow : null,
    });

  const {
    handleFixSuggestion,
    handleStartSuggestion,
    handleFileSuggestion,
    handleDismissSuggestion,
  } = useSuggestionHandlers({
    selectedThreadId,
    project,
    forkThread,
    startRun,
    createIssue,
    resolveSuggestion,
    setChipError,
    restoreDraft: setQueuedDraftRestore,
  });

  const {
    farLinks,
    handoffSource,
    workerCount,
    previousWorktree,
    panelRosterKey,
    runQueueIds,
    comparePeers,
    threadTitles,
    taskGroup,
    taskTargets,
  } = useThreadRoster({
    threads,
    visibleDetail,
    providers,
    projects,
  });

  const [machineSetup, setMachineSetup] = useState<{
    threadId: string; source: ProjectInfo; target: MachineOption; cloneUrl: string;
  } | null>(null);
  const sidebarHostsRef = useRef(sidebarHosts);
  sidebarHostsRef.current = sidebarHosts;
  const draftMachines = useMemo(() => {
    const cur = visibleDetail?.thread;
    const here = projects.find((p) => p.id === cur?.projectId);
    if (!here || here.scratch || here.remoteHost) return [];
    const hosts = new Map<string, { label: string; status: string }>();
    hosts.set("", { label: HERE_LABEL, status: "online" });
    for (const p of projects) if (p.host) hosts.set(p.host.key, p.host);
    for (const h of sidebarHosts) hosts.set(h.key, h);
    const out: MachineOption[] = [];
    for (const [hostKey, host] of hosts) {
      const matches = projects.filter((p) => !p.scratch && !p.remoteHost &&
        (p.host?.key ?? "") === hostKey && p.slug?.toLowerCase() === here.slug?.toLowerCase());
      if (!matches.length) out.push({ hostKey, label: host.label, current: false, online: host.status === "online" });
      for (const p of matches) out.push({ projectId: p.id, hostKey, path: p.path,
        label: host.label, current: p.id === cur?.projectId, online: host.status === "online" });
    }
    return out;
  }, [visibleDetail?.thread, projects, sidebarHosts]);
  const setupDraftMachine = async (threadId: string, target: MachineOption) => {
    const draft = await api.threads.peek(threadId, { limit: 1 });
    const source = projectsForMoveRef.current.find((p) => p.id === draft.thread.projectId);
    if (!source) return;
    const repo = await api.git.repoInfo({ threadId }).catch(() => null);
    setMachineSetup({ threadId, source, target, cloneUrl: repo?.ok ? repo.webUrl : "" });
  };

  const {
    handleImportCliSession,
    handleCreateThreadFromIssue,
    handleCheckoutPr,
  } = useIssueStarters({
    settings: agentSettings,
    providers,
    loadAgentCatalog: async (projectId) => {
      const owner = projects.find(p => p.id === projectId);
      const hostApi = computerApi(api, owner?.host?.key);
      const [settings, providers] = await Promise.all([hostApi.settings.get(), hostApi.providers.list()]);
      return { settings, providers };
    },
    importCliSession,
    fetchIssue,
    createThread,
    startRun,
    setIssuePlanStatus,
    applyAgentProfile,
    checkoutPr,
    setView,
    setRevealThreadId,
  });

  const handleAddProject = useCallback(() => {
    setAddPathOpen(true);
  }, []);

  const handlePaletteProject = useCallback(
    (projectId: string) => {
      const latest = threads
        .filter((t) => t.projectId === projectId && !t.archived)
        .sort((a, b) => b.updatedAt - a.updatedAt)[0];
      if (latest) handleSelectThread(latest.id);
    },
    [threads, handleSelectThread],
  );

  const handlePaletteFile = useCallback(
    (rel: string, opts?: { reveal?: boolean }) => {
      const cleaned = rel.endsWith("/") ? rel.slice(0, -1) : rel;
      void resolvePaths([cleaned]).then((rows) => {
        const abs = rows[0]?.abs;
        if (!abs) return;
        void openWorkspacePath(abs, {
          reveal: Boolean(opts?.reveal || rel.endsWith("/")),
        });
      });
    },
    [resolvePaths, openWorkspacePath],
  );

  /** At least one thread with a live run (⌘K action + sidebar control visibility). */
  const workingCount = useMemo(
    () => rawCoder.threads.reduce((n, t) => (t.status === "working" ? n + 1 : n), 0),
    [rawCoder.threads],
  );
  const openStopAllConfirm = useCallback(() => setStopAllConfirmOpen(true), []);
  /** PALETTE_ACTIONS plus "Stop all running threads" while any thread works. */
  const paletteActions = useMemo(
    () =>
      PALETTE_ACTIONS.filter(
        (a) =>
          (a.id !== "stop-all-threads" || workingCount > 0) &&
          (a.id !== "regenerate-title" || selectedThreadId != null),
      ),
    [workingCount, selectedThreadId],
  );

  const runPaletteAction = useCallback(
    (id: string) => {
      if (id === "new-thread") handleCreateThreadPlain();
      else if (id === "settings") openSettings();
      else if (id === "kanban") openKanban();
      else if (id === "planboard") openPlanboard();
      else if (id === "activity") openActivity();
      else if (id === "prs") openPrs();
      else if (id === "usage") openUsage();
      else if (id === "fleet") openFleet();
      else if (id === "insights") openInsights();
      else if (id === "digest") openDigest();
      else if (id === "approvals") openApprovals();
      else if (id === "add-project") handleAddProject();
      else if (id === "toggle-agents") toggleAgents();
      else if (id === "stop-all-threads") openStopAllConfirm();
      else if (id === "regenerate-title") handleRegenerateOpenThread();
      else if (id === "reopen-pane") {
        window.dispatchEvent(new Event(REOPEN_PANE_EVENT));
      } else if (id === "fresh-agent-context") {
        void freshAgentContext().catch(() => {});
      } else if (id === "restart-agent-session") {
        void restartAgentSession().catch(() => {});
      }
    },
    [
      handleCreateThreadPlain,
      openSettings,
      openKanban,
      openPlanboard,
      openActivity,
      openPrs,
      openUsage,
      openFleet,
      openInsights,
      openDigest,
      openApprovals,
      handleAddProject,
      toggleAgents,
      openStopAllConfirm,
      handleRegenerateOpenThread,
      restartAgentSession,
    freshAgentContext,
    ],
  );

  const {
    finishOnboarding,
    handleCreateFirstThread,
    showOnboarding,
    onboardingOpen,
  } = useOnboarding({
    settings,
    saveSettings,
    createThread,
    selectThread,
    setProvider,
    createdFirstThreadRef,
    onboardingDismissed,
    setOnboardingDismissed,
    onboardingForceOpen,
    setOnboardingForceOpen,
    setSettingsOpen,
    setView,
    setRevealThreadId,
  });

  const submitAddPath = useCallback(
    async (
      path: string,
      remotes?: { remoteHost?: string; remotePath?: string; onHost?: string },
    ) => {
      // Modal closes itself on success, or stays open to show the
      // Windows doctor list (#435) when checks failed.
      return addProject(path, remotes);
    },
    [addProject],
  );

  const submitCreateProject = useCallback(
    async (name: string, parentDir: string, onHost?: string) => {
      return createProject({ name, parentDir, ...(onHost ? { onHost } : {}) });
    },
    [createProject],
  );

  const cancelClone = useCallback(
    (cloneId: string, onHost?: string) =>
      void api.projects.cancelClone({ cloneId, ...(onHost ? { onHost } : {}) }),
    [api],
  );

  const subscribeCloneProgress = useCallback(
    (cb: (push: CloneProgressPush) => void) => api.on("clone:progress", cb),
    [api],
  );

  /** createPr step progress: commit/push/create/link (issue #1803). */
  const subscribePrProgress = useCallback(
    (cb: (push: PrProgressPush) => void) => api.on("pr:progress", cb),
    [api],
  );

  const discoverRecentRepos = useCallback(
    () => api.projects.discoverRecent(),
    [api],
  );
  const discoverHistoryProjects = useCallback(
    () => api.projects.discoverHistory(),
    [api],
  );
  // One at a time: each add runs git checks, and projects.add is not batched.
  const addProjectPaths = useCallback(
    async (paths: string[]) => {
      const added: string[] = [];
      for (const path of paths) {
        if (await addProject(path)) added.push(path);
      }
      return added;
    },
    [addProject],
  );

  // Sidebar folder drop: only the Electron preload can turn a dropped File
  // into an absolute path, so web mode gets no drop target.
  const droppedPathOf = api.attachments.droppedFilePath;
  const handleDropProjectFolders = useCallback(
    (folders: File[], skipped: number) => {
      if (skipped > 0) {
        setDropNotice(
          `Ignored ${skipped === 1 ? "1 file" : `${skipped} files`}: drop folders to add projects`,
        );
      }
      const paths = folders
        .map((f) => {
          try {
            return droppedPathOf?.(f) ?? "";
          } catch {
            return "";
          }
        })
        .filter((p) => p.length > 0);
      if (paths.length > 0) void addProjectPaths(paths);
    },
    [droppedPathOf, addProjectPaths],
  );

  const pickProjectDirectory = useCallback(
    () => api.projects.pickDirectory(),
    [api],
  );

  const browseFilesystem = useCallback(
    (input: Parameters<typeof api.fs.browse>[0]) => api.fs.browse(input),
    [api],
  );

  const editProject =
    projects.find((p) => p.id === editProjectId) ?? null;
  const editProjectComputer = useComputerContext(api, liveComputerHost(editProject?.host, sidebarHosts), settings, localProviders);

  // Vite replaces __BUILD_SHA__; node tests leave it undeclared.
  const rendererSha =
    rendererShaOverride !== undefined
      ? rendererShaOverride
      : typeof __BUILD_SHA__ === "string"
        ? __BUILD_SHA__
        : null;
  const buildMismatch = isBuildMismatch(appStatus?.build.sha, rendererSha);

  const submitEditProject = useCallback(
    async (input: ProjectUpdateInput) => {
      const updated = await updateProject(input);
      if (updated) setEditProjectId(null);
      return updated;
    },
    [updateProject],
  );

  const {
    onSidebarResizePointerDown,
    onSidebarResizeKeyDown,
    onSidebarResizeReset,
  } = useSidebarResize({
    narrow,
    sidebarDragRef,
    sidebarPaneRef,
    preferredSidebarRef,
    sidebarFitRef,
    setPreferredSidebarWidth,
  });

  const {
    integrateSelectedWorker,
    verifySelectedLead,
    landSelectedLead,
  } = useCrewHandlers({
    selectedThreadId,
    visibleDetail,
    integrateWorker,
    runVerify,
    crewIntegration,
    createPr,
    mergeWorktree,
  });
  const paletteLoaded = useOpenedOnce(paletteOpen);
  const settingsLoaded = useOpenedOnce(settingsOpen);
  const onboardingLoaded = useOpenedOnce(onboardingOpen);

  // #1758: the archive/settle/snooze undo (or error) toast used to float
  // fixed over the window center, on top of the composer. It now docks
  // above the sidebar footer, with a thread-pane fallback when the sidebar
  // itself is not visible (narrow drawer closed, or collapsed to a rail).
  const sidebarVisible = narrow ? drawer === "sidebar" : !sidebarHidden;
  const archiveToastNode = useMemo(() => {
    if (
      !archiveToastIds &&
      !undoMessage &&
      !deleteToastId &&
      !removeFailMessage &&
      !distillError &&
      !chipError &&
      !dropNotice &&
      !backgroundToast
    ) {
      return null;
    }
    return (
      <>
        {archiveToastIds && (
          <ArchiveToast
            docked
            key={`archive-${archiveToastIds.join(",")}`}
            message={
              archiveToastIds.length > 1
                ? `${archiveToastIds.length} archived`
                : undefined
            }
            onUndo={() => void undoArchive()}
            onDismiss={dismissArchiveToast}
            durationMs={UNDO_WINDOW_MS}
          />
        )}
        {undoMessage && (
          <ArchiveToast
            docked
            key={`undo-${undoKey}`}
            message={undoMessage}
            onUndo={() => void runUndo()}
            onDismiss={dismissUndo}
            durationMs={UNDO_WINDOW_MS}
          />
        )}
        {deleteToastId && (
          <ArchiveToast
            docked
            key={`delete-${deleteToastId}`}
            message="Deleted"
            onUndo={() => void undoDelete()}
            onDismiss={dismissDeleteToast}
          />
        )}
        {removeFailMessage && (
          <ArchiveToast
            docked
            key={`remove-fail-${removeFailMessage}`}
            variant="error"
            title={removeFailMessage}
            onDismiss={dismissRemoveFail}
          />
        )}
        {distillError && (
          <ArchiveToast
            docked
            key={`distill-fail-${distillError}`}
            variant="error"
            title={distillError}
            onDismiss={dismissDistillError}
          />
        )}
        {chipError && (
          <ArchiveToast
            docked
            key={`chip-fail-${chipError}`}
            variant="error"
            title={chipError}
            onDismiss={dismissChipError}
          />
        )}
        {dropNotice && (
          <ArchiveToast
            docked
            key={`drop-${dropNotice}`}
            variant="error"
            title={dropNotice}
            onDismiss={dismissDropNotice}
          />
        )}
        {backgroundToast && threads.some((t) => t.id === backgroundToast.id) && (
          <ArchiveToast
            docked
            key={`background-${backgroundToast.id}`}
            variant="action"
            message={`Started in background: ${backgroundToast.title}`}
            actionLabel="Open"
            onAction={openBackgroundThread}
            onDismiss={dismissBackgroundToast}
          />
        )}
      </>
    );
  }, [
    archiveToastIds,
    undoArchive,
    dismissArchiveToast,
    undoMessage,
    undoKey,
    runUndo,
    dismissUndo,
    deleteToastId,
    undoDelete,
    dismissDeleteToast,
    removeFailMessage,
    dismissRemoveFail,
    distillError,
    dismissDistillError,
    chipError,
    backgroundToast,
    threads,
    openBackgroundThread,
    dismissBackgroundToast,
    dismissChipError,
    dropNotice,
    dismissDropNotice,
  ]);
  // Only one of these is ever non-null at a time: the toast moves between
  // docks, it never renders twice.
  const sidebarToast = sidebarVisible ? archiveToastNode : null;
  const fallbackToast = sidebarVisible ? null : archiveToastNode;

  if (buildMismatch) {
    return (
      <BuildMismatchScreen onRestart={() => void applyUpdate()} />
    );
  }

  return (
    <PrHoverFetchContext.Provider value={prDetail}>
    <div className={styles.shell}>
      <ConnectionBanner />
      {privacy.enabled && <RecordingPrivacyBanner onEnd={() => updatePrivacy({ ...privacy, enabled: false })} />}
      <StarPromptToast enabled={!isWebMode() && !loading && !onboardingOpen && threads.length > 0}
        blocked={settingsOpen || onboardingOpen || Boolean(archiveToastNode || backgroundToast)} claim={api.app.claimStarPrompt} />
      {computer.key && computer.error && !settingsOpen && <SettingsLoadNotice
        error={`${computer.label}: ${computer.error}`} loading={computer.loading}
        onRetry={async () => computer.refresh()} />}
      {settingsError && !settingsOpen && (
        <SettingsLoadNotice error={settingsError} loading={settingsLoading} onRetry={retrySettings} />
      )}
      <div
        className={styles.app}
        data-layout="app"
        data-drawer={drawer ?? ""}
        data-agents-collapsed={hideAgentsRail ? "true" : undefined}
        data-sidebar-hidden={!narrow && sidebarHidden ? "true" : undefined}
        style={
          narrow
            ? undefined
            : ({
                "--sidebar-width": sidebarHidden
                  ? `${SIDEBAR_RAIL_WIDTH}px`
                  : `${sidebarWidth}px`,
              } as CSSProperties)
        }
      >
        <div
          className={styles.narrowBar}
          data-narrow-chrome=""
          data-window-controls={SIDEBAR_RAIL_WIDTH === 84 ? "mac" : undefined}
        >
          <button
            type="button"
            ref={threadsBtnRef}
            className={styles.narrowBtn}
            hidden={Boolean(detachedId)}
            data-drawer-open="sidebar"
            aria-expanded={drawer === "sidebar"}
            aria-controls="pane-sidebar"
            onClick={() =>
              setDrawer((d) => (d === "sidebar" ? null : "sidebar"))
            }
          >
            Threads
          </button>
          <button
            type="button"
            ref={agentsBtnRef}
            className={styles.narrowBtn}
            data-drawer-open="agents"
            aria-expanded={drawer === "agents"}
            aria-controls="pane-agents"
            onClick={() =>
              setDrawer((d) => (d === "agents" ? null : "agents"))
            }
          >
            Agents
          </button>
        </div>
        <div
          className={`${styles.scrim} ${styles.scrimSidebar}`}
          data-scrim="sidebar"
          aria-hidden
          onClick={() => setDrawer(null)}
        />
        <div
          className={`${styles.scrim} ${styles.scrimAgents}`}
          data-scrim="agents"
          aria-hidden
          onClick={() => setDrawer(null)}
        />
        <div
          id="pane-sidebar"
          ref={sidebarPaneRef}
          className={styles.sidebarSlot}
          data-pane="sidebar"
          tabIndex={-1}
          inert={narrow && drawer !== "sidebar"}
        >
          {!narrow && sidebarHidden ? (
            <div className={styles.sidebarRail} data-sidebar-rail="">
              <div className={styles.sidebarRailDrag} />
              {!detachedId && (
              <button
                type="button"
                className={styles.sidebarRailBtn}
                data-sidebar-show=""
                aria-label="Show sidebar"
                title={`Show sidebar (${bindingLabel("sidebar.toggle", true)})`}
                onClick={toggleSidebar}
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
                  <path d="M6 2.5v11" />
                </svg>
              </button>
              )}
            </div>
          ) : null}
          {!detachedId && (
          <div
            className={styles.sidebarBody}
            hidden={!narrow && sidebarHidden}
          >
          <ErrorBoundary pane="Sidebar">
            <Sidebar
        isThreadVisible={isThreadVisible}
        visibilityKey={visibilityKey}
        appName="Solenta"
        recordingControl={<RecordingPrivacyControl privacy={privacy} knownTags={knownTags} onChange={updatePrivacy} />}
        onCollapseSidebar={narrow ? undefined : toggleSidebar}
        appVersion={appStatus?.build.version ?? null}
        channel={appStatus?.build.channel ?? null}
        updateState={updateStatus?.state ?? null}
        updateTag={updateStatus?.tag ?? null}
        updateUrl={updateStatus?.url ?? null}
        updateNotesBody={updateStatus?.notesBody ?? null}
        updatePublishedAt={updateStatus?.publishedAt ?? null}
        onDownloadUpdate={downloadUpdate}
        onApplyUpdate={applyUpdate}
        searchPlaceholder="Search threads…"
        projectsHeader="All projects"
        projects={projects}
        threads={threads}
        providers={providers}
        activeThreadId={selectedThreadId}
        onSelectThread={handleSelectThread}
        onGoBack={goBack}
        onGoForward={goForward}
        canGoBack={canGoBack}
        canGoForward={canGoForward}
        activeView={view}
        onOpenThreads={openThreads}
        onOpenKanban={openKanban}
        onOpenPlanboard={openPlanboard}
        onOpenReview={openPrs}
        onOpenActivity={openActivity}
        onOpenAutomations={openAutomations}
        onOpenUsage={openUsage}
        onOpenFleet={openFleet}
        onOpenInsights={openInsights}
        onOpenDigest={openDigest}
        onOpenApprovals={openApprovals}
        onCreateThread={handleCreateThread}
        listBaseBranches={listBaseBranches}
        defaultWorktree={agentSettings?.defaultWorktree ?? false}
        revealThreadId={revealThreadId}
        onRevealHandled={clearReveal}
        scopeRequest={scopeRequest}
        onScopeRequestHandled={clearScopeRequest}
        onCreateThreadFromIssue={handleCreateThreadFromIssue}
        listCliSessions={listCliSessions}
        importCliSession={handleImportCliSession}
        onAddProject={handleAddProject}
        onDropFolders={droppedPathOf ? handleDropProjectFolders : undefined}
        onRemoveProject={handleRemoveProject}
        onEditProject={setEditProjectId}
        projectError={error?.scope === "project" ? error.message : null}
        onDismissProjectError={clearError}
        onOpenSettings={openSettings}
        stayAwake={stayAwake}
        onSetStayAwakeMode={settings ? (mode) => void setStayAwakeMode(mode) : undefined}
        memoryEntries={appStatus?.memory.entries ?? null}
        spendTodayUsd={appStatus?.spendTodayUsd ?? null}
        dailyBudgetUsd={settings?.dailyBudgetUsd ?? null}
        autoSettleAfterDays={
          settings == null ? undefined : settings.autoSettleAfterDays
        }
        autoSettleOnMerge={
          settings == null ? undefined : settings.autoSettleOnMerge
        }
        searchThreads={searchThreads}
        onSetSettled={handleSetSettled}
        onSetPinned={handleSetPinned}
        onSetSortKey={handleSetSortKey}
        onSetSnoozed={handleSetSnoozed}
        onSetTags={handleSetTags}
        onSetThreadProject={handleSetThreadProject}
        onSetMuted={handleSetMuted}
        audioByThread={audioByThread}
        onSetAudioMuted={setThreadAudioMuted}
        onSetEjected={handleSetEjected}
        onTeleport={teleport}
        onRenameThread={handleRenameThread}
        onRegenerateTitle={regenerateTitle}
        onSetArchived={handleRowArchived}
        onClearSettled={handleClearSettled}
        trashedThreads={trashedThreads}
        onRestoreThread={(id) => void restoreThread(id)}
        onPurgeThread={(id) => void purgeThread(id)}
        onFork={handleRowFork}
        onDuplicate={handleRowDuplicate}
        conflictForecast={forecast}
        toast={sidebarToast}
        onStopAllRunning={openStopAllConfirm}
            />
          </ErrorBoundary>
          </div>
          )}
        </div>
        {!narrow && !sidebarHidden && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
            title="Arrow keys resize. Shift is a coarse step. Enter or double-click resets."
            aria-controls="pane-sidebar"
            aria-valuemin={SIDEBAR_WIDTH_MIN}
            aria-valuemax={sidebarFit}
            aria-valuenow={sidebarWidth}
            aria-valuetext={`${sidebarWidth} pixels`}
            tabIndex={0}
            className={styles.sidebarResize}
            data-sidebar-resize=""
            onPointerDown={onSidebarResizePointerDown}
            onKeyDown={onSidebarResizeKeyDown}
            onDoubleClick={onSidebarResizeReset}
          />
        )}
        <div
          className={styles.threadSlot}
          data-pane="thread"
          inert={narrow && drawer !== null}
          onWheel={handleThreadPaneWheel}
        >
          {fallbackToast && (
            <div className={styles.threadToastDock}>{fallbackToast}</div>
          )}
          <ErrorBoundary pane="Thread view">
          <Suspense fallback={null}>
          {view === "activity" ? (
            <ActivityView
              key={visibilityKey}
              projects={projects}
              projectScope={activityProjectId}
              listActivity={listActivity}
              onSelectThread={handleSelectThread}
              onProjectScopeChange={setActivityProjectId}
              existingThreadIds={liveThreadIds}
              restore={viewRestore?.view === "activity" ? viewRestore : null}
              onRestoreApplied={clearViewRestore}
            />
          ) : view === "usage" ? (
            <UsageView
              key={visibilityKey}
              loadUsage={listUsageByDay}
              loadProviderLimits={
                quotaDemo
                  ? async () => demoProviderLimits()
                  : listProviderLimits
              }
              quotaDemo={quotaDemo}
              providers={providers}
              modelPrices={agentSettings?.modelPrices}
              onSelectThread={handleSelectThread}
              existingThreadIds={
                loading ? undefined : threads.map((t) => t.id)
              }
              reportControls={usageControls}
              onReportControlsChange={setUsageControls}
            />
          ) : view === "fleet" ? (
            <FleetView key={visibilityKey} loadEvidence={loadFleetEvidence} />
          ) : view === "insights" ? (
            <InsightsView
              key={visibilityKey}
              loadFailureModes={loadFailureModes}
              onSelectThread={handleSelectThread}
              existingThreadIds={liveThreadIds}
              restore={viewRestore?.view === "insights" ? viewRestore : null}
              onRestoreApplied={clearViewRestore}
            />
          ) : view === "approvals" ? (
            <ApprovalsView
              key={visibilityKey}
              projects={projects}
              threads={threads}
              loadApprovals={api.threads.pendingApprovals}
              respond={api.threads.respondPermission}
              onSelectThread={handleSelectThread}
            />
          ) : view === "digest" ? (
            <DigestView
              key={visibilityKey}
              projects={projects}
              loadDigest={listDigest}
              markSeen={markDigestSeen}
              onSelectThread={handleSelectThread}
              existingThreadIds={liveThreadIds}
              restore={viewRestore?.view === "digest" ? viewRestore : null}
              onRestoreApplied={clearViewRestore}
            />
          ) : view === "prs" ? (
            <PrListView
              projects={projects}
              threads={threads}
              listPrs={listPrs}
              onSelectThread={handleSelectThread}
              onCheckoutPr={handleCheckoutPr}
              onAddPrCommentToAgent={handleAddPrCommentToAgent}
              prDetail={prDetail}
              prEdit={prEdit}
              prComment={prComment}
              prRequestChanges={prRequestChanges}
              prClose={prClose}
              prReady={prReady}
              prMergeAt={prMergeAt}
              prUpdateBranch={prUpdateBranch}
              prCommentEdit={prCommentEdit}
              prReaction={prReaction}
              restore={viewRestore?.view === "prs" ? viewRestore : null}
              onRestoreApplied={clearViewRestore}
            />
          ) : view === "automations" ? (
            <AutomationsView
              automations={automations}
              projects={projects}
              providers={providers}
              draft={repeatDraft}
              draftHidden={Boolean(privacy.enabled && repeatDraft && !threads.some((t) => t.id === repeatDraft.threadId))}
              focusId={focusAutomationId}
              loadRuns={listAutomationRuns}
              onSelectThread={handleSelectThread}
              liveThreads={loading ? undefined : threads}
              onCreate={async (input) => {
                await addAutomation(input);
              }}
              onUpdate={async (input) => {
                await updateAutomation(input);
              }}
              onRemove={(id) => removeAutomation(id)}
              onRunNow={async (id, hash) => {
                await runAutomationNow(id, hash);
              }}
              onTrustFile={async (projectId, hash) => {
                await trustAutomationsFile(projectId, hash);
                await refreshAutomations();
              }}
            />
          ) : view === "planboard" ? (
            <PlanboardView
              projects={projects}
              initialProjectId={planboardProjectId}
              onProjectScopeChange={setPlanboardProjectId}
              agentCatalogProjectId={planboardOwner?.id}
              listIssues={listIssues}
              listPrs={listPrs}
              threads={threads}
              onSelectThread={handleSelectThread}
              restore={viewRestore?.view === "planboard" ? viewRestore : null}
              onRestoreApplied={clearViewRestore}
              // Stay on the board after a start (#207): the card moves to In
              // progress here, and the new thread is in the sidebar anyway.
              onStartTask={handleCreateThreadFromIssue}
              agentProfiles={planboardComputer.settings?.agentProfiles ?? EMPTY_AGENT_PROFILES}
              defaultOrchestratorProfileId={
                planboardComputer.settings?.defaultOrchestratorProfileId ?? null
              }
              providers={planboardComputer.providers}
            />
          ) : view === "kanban" ? (
            <KanbanView
              threads={threads}
              projects={projects}
              projectScope={kanbanProjectId}
              providers={providers}
              onSelectThread={handleSelectThread}
              onProjectScopeChange={setKanbanProjectId}
              restore={viewRestore?.view === "kanban" ? viewRestore : null}
              onRestoreApplied={clearViewRestore}
              onCreateThread={handleCreateThreadPlain}
              autoSettleAfterDays={
                settings == null ? undefined : settings.autoSettleAfterDays
              }
              autoSettleOnMerge={
                settings == null ? undefined : settings.autoSettleOnMerge
              }
              conflictForecast={forecast}
            />
          ) : (
            <ThreadView
        loadProviderLimits={
          quotaDemo ? async () => demoProviderLimits() : listProviderLimits
        }
        quotaDemo={quotaDemo}
        returnToView={returnTo?.view ?? null}
        onReturnToView={returnTo ? handleReturnToView : undefined}
        detail={hiddenSelection ? rawCoder.detail : visibleDetail}
        presentationHidden={hiddenSelection}
        presentationKey={visibilityKey}
        detailError={selectedThreadId ? detailError : null}
        onRetryDetail={retryDetail}
        computer={threadComputer}
        onReconnectComputer={reconnectThreadComputer}
        onComputerConnections={() => { setEditRemoteSettings(false); openSettings("connections"); }}
        onLoadOlderMessages={loadOlderMessages}
        onEnsureFullHistory={ensureFullHistory}
        revealMessageId={revealMessageId}
        project={project}
        providers={providers}
        agentProfiles={agentSettings?.agentProfiles ?? EMPTY_AGENT_PROFILES}
        confirmColdResume={settings?.confirmColdClaudeResume !== false}
        onDontAskColdResume={handleDontAskColdResume}
        workflows={workflows}
        hasProjects={projects.length > 0}
        onAddProject={handleAddProject}
        onCreateThread={handleCreateThread}
        onStartRun={startRun}
        onSendInBackground={handleSendInBackground}
        onSetupWorktree={setupWorktree}
        onMergeWorktree={mergeWorktree}
        onOpenCrewLead={handleSelectThread}
        onRemoveWorktree={removeWorktree}
        listBaseBranches={listBaseBranches}
        onSetBaseBranch={setBaseBranch}
        onSetPendingWorktree={setPendingWorktree}
        draftMachines={draftMachines}
        onMoveDraftToMachine={moveDraftToMachine}
        onSetupDraftMachine={setupDraftMachine}
        onConnectComputer={() => { setEditRemoteSettings(false); openSettings("connections"); }}
        previousWorktree={previousWorktree}
        heroProjects={projects}
        onMoveDraftToProject={handleSetThreadProject}
        onStartWithoutProject={(id) => void startWithoutProject(id)}
        agentsPanelOpen={narrow ? drawer === "agents" : !agentsCollapsed}
        onToggleAgentsPanel={toggleAgents}
        onRefreshWorkerSnapshot={refreshWorkerSnapshot}
        conflictContext={conflictContext}
        onOpenWorktree={openInEditor}
        listEditors={listEditors}
        onOpenWorktreeIn={openWorktreeIn}
        onOpenCrewIntegration={openCrewIntegration}
        workerCount={workerCount}
        onOpenWorkers={workerCount > 0 ? revealAgentsTeam : undefined}
        onRewindAndResubmit={rewindAndResubmit}
        onStartWorkflow={startWorkflowRun}
        onRetryWorkflowAgent={retryWorkflowAgent}
        onSaveWorkflow={saveWorkflow}
        onRemoveWorkflow={removeWorkflow}
        onExportWorkflow={exportWorkflowToRepo}
        workflowListError={workflowListError}
        onRetryWorkflows={refreshWorkflows}
        onStopRun={stopRun}
        onResumeQuotaWait={
          selectedThreadId
            ? () => resumeQuotaWait(selectedThreadId)
            : undefined
        }
        onResumeCrew={
          selectedThreadId ? () => resumeCrew(selectedThreadId) : undefined
        }
        onTeleportBack={
          selectedThreadId ? () => teleport(selectedThreadId, null) : undefined
        }
        onSetQuotaWaitAutoResume={
          selectedThreadId
            ? (enabled: boolean | null) =>
                setQuotaWaitAutoResume(selectedThreadId, enabled)
            : undefined
        }
        queuedPrompt={
          rawCoder.selectedThreadId ? (queued[rawCoder.selectedThreadId]?.prompt ?? null) : null
        }
        queuedItems={
          rawCoder.selectedThreadId ? queued[rawCoder.selectedThreadId]?.items : undefined
        }
        queuedFiles={rawCoder.selectedThreadId ? queued[rawCoder.selectedThreadId] : null}
        queuedError={
          rawCoder.selectedThreadId ? (queued[rawCoder.selectedThreadId]?.error ?? null) : null
        }
        onCancelQueued={handleCancelQueued}
        onRetryQueued={handleRetryQueued}
        onSteerQueued={handleSteerQueued}
        onImplementPlan={handleImplementPlan}
        onSavePlan={handleSavePlan}
        onEditQueued={handleEditQueued}
        restoreDraft={queuedDraftRestore}
        onRestoreDraftConsumed={clearQueuedDraftRestore}
        onSetPermissionMode={setPermissionMode}
        onRespondPermission={respondPermission}
        workerApprovals={{
          threads,
          projects,
          loadApprovals: api.threads.pendingApprovals,
          respond: api.threads.respondPermission,
          subscribe: api.on,
          onOpenWorker: handleSelectThread,
        }}
        onRedirectPermission={redirectPermission}
        onClearQuestion={clearQuestion}
        onAnswerSecret={answerSecret}
        onSetProvider={setProvider}
        onToggleModelFavorite={settings ? handleToggleModelFavorite : undefined}
        onSetReasoningEffort={setReasoningEffort}
        onApplyAgentProfile={applyAgentProfile}
        onSetWebSearch={setWebSearch}
        onSetFast={setFast}
        onSetUltracode={setUltracode}
        onSetPlanModel={setPlanModel}
        onSetRoute={setRoute}
        onSetAgent={setAgent}
        onListAgents={listAgents}
        onSetArchived={handleSetArchivedUndoable}
        onSetCrossThreadInbound={
          selectedThreadId
            ? (policy) => setCrossThreadInbound(selectedThreadId, policy)
            : undefined
        }
        onSetBrowserAccess={
          selectedThreadId
            ? (enabled) => setBrowserAccess(selectedThreadId, enabled)
            : undefined
        }
        onRenameThread={handleRenameOpenThread}
        onRegenerateTitle={handleRegenerateOpenThread}
        onDuplicateThread={handleDuplicateOpenThread}
        onExportReport={exportReport}
        onExportReportMarkdown={exportReportMarkdown}
        onRepeatSchedule={handleRepeatSchedule}
        onDistillWorkflow={handleDistillWorkflow}
        onDistillMemory={handleDistillMemory}
        onSetNotes={handleSetNotes}
        onSetMessagePins={handleSetMessagePins}
        onSetBudget={setThreadBudget}
        onSetFeltEstimate={
          // Opt-in (#401): no handler, no card. ThreadView already hides it.
          settings?.feltEstimatePrompt ? handleSetFeltEstimate : undefined
        }
        onStartSpec={handleStartSpec}
        onStopSpec={handleStopSpec}
        onReviewSpec={handleReviewSpec}
        onDispatchSpec={handleDispatchSpec}
        onConvergeSpec={handleConvergeSpec}
        onSpecArtifact={specArtifact}
        onStartTeach={handleStartTeach}
        onStopTeach={handleStopTeach}
        onRequestTeachReview={handleRequestTeachReview}
        onStartAsk={handleStartAsk}
        onStopAsk={handleStopAsk}
        onDismissBtw={handleDismissBtw}
        onPromoteBtw={handlePromoteBtw}
        defaultWorktree={agentSettings?.defaultWorktree ?? false}
        onDeleteThread={handleDeleteThread}
        changesOpen={changesOpen}
        changesNonce={changesNonce}
        onCloseChanges={closeChanges}
        onViewChanges={openChanges}
        terminalApi={terminal}
        onFixSuggestion={handleFixSuggestion}
        terminalReveal={terminalReveal}
        onProviderSignIn={handleProviderSignIn}
        filesApi={files}
        onPanesNeedRoom={collapseAgentsForPanes}
        runStats={runStats}
        onFetchTurnDiff={fetchTurnDiff}
        restoreCheckpoint={restoreCheckpoint}
        onFetchDiff={fetchDiff}
        onFetchReviewContext={fetchReviewContext}
        onFetchImageDiff={fetchImageDiff}
        onSetReviewAccepted={setReviewAccepted}
        onCommitChanges={commitChanges}
        onStagedPathsChange={setStagedPaths}
        onRevertFile={revertFile}
        onRevertHunk={revertHunk}
        onSuggestCommitMessage={suggestCommitMessage}
        onListFiles={listFiles}
        promptSnippets={agentSettings?.promptSnippets}
        mentionThreads={threads.map((t) => ({ id: t.id, title: t.title }))}
        onPickDirectory={pickDirectory}
        onListSnapWindows={listSnapWindows}
        onCaptureSnapWindow={captureSnapWindow}
        onCaptureSnapWindowText={captureSnapWindowText}
        onListCliCommands={listCliCommands}
        onResolvePaths={resolvePaths}
        onOpenWorkspacePath={openWorkspacePath}
        onLoadImage={loadToolImage}
        onPickAttachments={pickAttachments}
        onPickFolderAttachments={pickFolderAttachments}
        onSaveAttachmentImage={saveAttachmentImage}
        onLoadAttachmentImage={loadAttachmentImage}
        onDropAttachmentFiles={dropAttachmentFiles}
        preview={preview}
        mentions={mentions}
        onRevealVerifySettings={revealVerifySettings}
        onListOpenIssuesForMention={listOpenIssuesForMention}
        onListDiscussionsForMention={listDiscussionsForMention}
        onIssueDetailForMention={issueDetailForMention}
        onDiscussionDetailForMention={discussionDetailForMention}
        onResolveMcpProposal={isWebMode() ? undefined : resolveMcpProposal}
        simulator={simulator}
        simulatorStatus={simulatorStatus}
        devServerStatus={devServerStatus}
        listLocalServers={listLocalServers}
        onPush={pushBranch}
        onCreatePr={createPr}
        onPrProgress={subscribePrProgress}
        onPrTemplate={prTemplate}
        onPrChecks={prChecks}
        onPrStatus={prStatus}
        onPrMerge={prMerge}
        gitSyncInfo={gitSyncInfo}
        gitFetch={gitFetch}
        onRunCommand={runCommand}
        onRunShell={runShell}
        runError={error?.scope === "run" ? error.message : null}
        onDismissRunError={clearError}
        onFork={handleForkOpen}
        onStartSuggestion={handleStartSuggestion}
        onFileSuggestion={handleFileSuggestion}
        onDismissSuggestion={handleDismissSuggestion}
        onOpenAutomations={handleOpenAutomation}
        onIntegrateWorker={selectedThreadId ? integrateSelectedWorker : undefined}
        handoffSource={handoffSource}
        farLinks={farLinks}
        taskGroup={taskGroup}
        taskTargets={taskTargets}
        onAddTaskRepo={handleAddTaskRepo}
        comparePeers={comparePeers}
        onPeekThread={peekThread}
        onSelectThread={handleSelectThread}
        threadTitles={threadTitles}
        onModelPickerOpen={handleModelPickerOpen}
        onNewThread={handleCreateThreadPlain}
        onSettleThread={selectedThreadId ? handleSettleOpenThread : undefined}
            />
          )}
          </Suspense>
          </ErrorBoundary>
        </div>
        <ClaimedLanesHeartbeat
          projects={projects}
          listLanes={listLanes}
          heartbeatLane={heartbeatLane}
        />
        <div
          id="pane-agents"
          ref={agentsPaneRef}
          className={styles.agentsSlot}
          data-pane="agents"
          tabIndex={-1}
          inert={narrow && drawer !== "agents"}
        >
          {hideAgentsRail ? (
            <div className={styles.agentsRail}>
              <button
                ref={agentsExpandRef}
                type="button"
                className={styles.agentsToggle}
                data-agents-expand=""
                aria-expanded="false"
                aria-controls="pane-agents"
                title={`Show agents panel (${bindingLabel("agents.toggle", true)})`}
                aria-label="Show agents panel"
                onClick={() => {
                  collapseSourceRef.current = "user";
                  setAgentsCollapsed(false);
                  persistLastIfRemembering(false);
                }}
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
                  <path d="M9.5 3.5 5 8l4.5 4.5" />
                </svg>
              </button>
            </div>
          ) : (
          <ErrorBoundary pane="Agents panel">
            <AgentsPanel
        presentationKey={visibilityKey}
        onCollapse={narrow ? undefined : collapseAgents}
        workflow={visibleDetail?.workflow ?? null}
        thread={visibleDetail?.thread ?? null}
        onRetryAgent={retryWorkflowAgent}
        usage={visibleDetail?.usage ?? null}
        providers={providers}
        project={project}
        rosterKey={panelRosterKey}
        runQueueIds={runQueueIds}
        onLeaveRunQueue={stopRun}
        listThreadSummaries={listThreadSummaries}
        listCrewTasks={listCrewTasks}
        crewIntegration={crewIntegration}
        onIntegrateWorker={selectedThreadId ? integrateSelectedWorker : undefined}
        onRefreshWorker={refreshWorkerSnapshot}
        onVerifyLead={selectedThreadId ? verifySelectedLead : undefined}
        onLandLead={selectedThreadId ? landSelectedLead : undefined}
        tab={inspectorTab}
        onTabChange={rememberInspectorTab}
        onSelectThread={handleSelectThread}
        onStopThread={(threadId) => {
          void api.runs.stop({ threadId }).catch(() => {});
        }}
        onViewChanges={openChanges}
        fetchDiff={fetchDiff}
        listCheckpoints={listCheckpoints}
        restoreCheckpoint={restoreCheckpoint}
        forkFromCheckpoint={forkFromCheckpoint}
        fetchTurnDiff={fetchTurnDiff}
        listLocalServers={listLocalServers}
        revealInFinder={revealInFinder}
        openInEditor={openInEditor}
        gitSyncInfo={gitSyncInfo}
        gitFetch={gitFetch}
        gitRepoInfo={gitRepoInfo}
        gitPull={gitPull}
        claimLane={claimLane}
        listLanes={listLanes}
        previewLane={previewLane}
        restorePreview={restorePreview}
        recycleWedgedLanes={recycleWedgedLanes}
        spotlightLane={spotlightLane}
        listDevScripts={listDevScripts}
        startDevServer={startDevServer}
        stopDevServer={stopDevServer}
        devServerStatus={devServerStatus}
        onFixSuggestion={handleFixSuggestion}
        setVerifyCommand={setVerifyCommand}
        runVerify={runVerify}
        searchMemory={searchMemory}
        recentMemory={recentMemory}
        getMemory={getMemory}
        updateMemory={updateMemory}
        removeMemory={removeMemory}
        storeMemory={storeMemory}
        memoryDraft={memoryDraft}
        onMemoryDraftApplied={clearMemoryDraft}
        maintenanceMemory={maintenanceMemory}
        resolveMemory={resolveMemory}
        listSkills={listSkills}
        removeSkill={removeSkill}
        syncSkills={syncSkills}
        onOpenSettings={openSettings}
        skillsRefreshKey={skillsRefreshKey}
          />
          </ErrorBoundary>
          )}
        </div>
        <WorkflowsModal
          key={computer.key || "local"}
          open={workflowsOpen}
          onClose={closeWorkflows}
          workflows={workflows}
          providers={providers}
          initialDraft={workflowDraft}
          onSave={saveWorkflow}
          onRemove={removeWorkflow}
          onExportToRepo={selectedThreadId ? exportWorkflowToRepo : undefined}
          listError={workflowListError}
          onRetryList={refreshWorkflows}
        />
        <Suspense fallback={null}>
        {paletteLoaded && (
        <CommandPalette
          isThreadVisible={isThreadVisible}
          visibilityKey={visibilityKey}
          open={paletteOpen}
          mode={paletteMode}
          onClose={() => setPaletteOpen(false)}
          onModeChange={setPaletteMode}
          threads={threads}
          projects={projects}
          searchThreads={searchThreads}
          searchMessages={searchMessages}
          listFiles={listFiles}
          searchFileContents={searchFileContents}
          canSearchWorkspace={Boolean(selectedThreadId)}
          onSelectThread={handleSelectThread}
          onSelectMessage={handleSelectMessage}
          onSelectProject={handlePaletteProject}
          onRunAction={runPaletteAction}
          onOpenFile={handlePaletteFile}
          actions={paletteActions}
        />
        )}
        </Suspense>
        <Suspense fallback={null}>
        {settingsLoaded && (
        <SettingsModal
          key={editRemoteSettings ? settingsComputer.key : "local"}
          open={settingsOpen}
          onClose={closeSettings}
          computer={settingsComputer.key ? {
            label: settingsComputer.label, remote: editRemoteSettings,
            onChange: setEditRemoteSettings,
          } : undefined}
          providerApi={editRemoteSettings && settingsComputer.key ? settingsComputer.api : api}
          initialPane={settingsPane}
          settings={editRemoteSettings && settingsComputer.key ? settingsComputer.settings : settings}
          settingsError={editRemoteSettings && settingsComputer.key ? settingsComputer.error : settingsError}
          settingsLoading={editRemoteSettings && settingsComputer.key ? settingsComputer.loading : settingsLoading}
          onRetrySettings={editRemoteSettings && settingsComputer.key ? async () => settingsComputer.refresh() : retrySettings}
          providers={editRemoteSettings && settingsComputer.key ? settingsComputer.providers : localProviders}
          onRefreshProviders={editRemoteSettings && settingsComputer.key ? settingsComputer.refresh : () => void refreshLocalProviders()}
          onProviderSignIn={editRemoteSettings && settingsComputer.key
            ? async (providerId, opts) => {
                if (!signInThreadId || computer.key !== settingsComputer.key) throw new Error(`Open a thread on ${settingsComputer.label}, or use its own window, to install or sign in there.`);
                await handleProviderSignIn(providerId, opts);
              }
            : (providerId, opts) => handleProviderSignIn(providerId, { ...opts, shell: true })}
          status={appStatus}
          update={updateStatus}
          onCheckUpdate={checkUpdate}
          onDownloadUpdate={downloadUpdate}
          onApplyUpdate={applyUpdate}
          onSaveSettings={editRemoteSettings && settingsComputer.key ? settingsComputer.save : saveSettings}
          onTestWebhook={testWebhook}
          onShowOnboarding={showOnboarding}
          onOpenConnection={(input) => api.app.openRemoteConnection(input)}
          cloudApi={api.app}
          onForgetConnection={(input) => api.app.forgetRemoteConnection(input)}
          onManageRemoteServer={(input) => api.app.manageRemoteServer(input)}
          onInstallSolenta={(input) => api.app.installRemoteSolenta(input)}
          onSidebarHosts={(hosts) => api.app.setSidebarHosts(hosts)}
          sidebarHosts={sidebarHosts}
          projects={projects}
          currentProjectId={project?.id ?? null}
          onSetSpotlight={setSpotlight}
          projectTools={{
            loadCodeMap,
            lintAgentConfig,
            previewAgentConfig,
            writeAgentConfig,
            fusionPlan,
            fusionSync,
          }}
          skills={{
            listMcpServers,
            saveMcpServer,
            removeMcpServer,
            setMcpEnabled,
            listMcpCatalog,
            xcodeMcpStatus,
            pairXcodeMcp,
            pickMcpImport,
            previewMcpImport,
            installMcpImport,
            discardMcpImport,
            listSkills,
            addSkill,
            listSkillCatalog,
            pickSkillImport,
            previewSkillImport,
            installSkillImport,
            discardSkillImport,
            detectHarnessSources,
            previewHarnessImport,
            installHarnessImport,
            discardHarnessImport,
          }}
        />
        )}
        </Suspense>
        <Suspense fallback={null}>
        {signInShell && (
          <SignInTerminal
            providerName={signInShell.providerName}
            install={signInShell.install}
            nonce={signInShell.nonce}
            api={terminal}
            onClose={closeSignInShell}
          />
        )}
        </Suspense>
        <Suspense fallback={null}>
        {onboardingLoaded && (
        <OnboardingModal
          open={onboardingOpen}
          suspended={addPathOpen || signInShell != null}
          onFinish={finishOnboarding}
          providers={providers}
          refreshProviders={refreshProviders}
          onProviderSignIn={handleOnboardingSignIn}
          discoverRecentRepos={discoverRecentRepos}
          onAddProjectPaths={addProjectPaths}
          projects={projects}
          onAddProject={handleAddProject}
          settings={settings}
          onSaveSettings={saveSettings}
          onCreateFirstThread={handleCreateFirstThread}
        />
        )}
        </Suspense>
        <OauthConsentDialog projects={projects} />
        <SshPromptDialog />
        <ResumeNotice
          threads={threads}
          onStopAll={(ids) => {
            // Stopping a still-queued thread also drops its pending resume.
            for (const threadId of ids) {
              void api.runs.stop({ threadId }).catch(() => {});
            }
          }}
        />
        <StopAllConfirm
          open={stopAllConfirmOpen}
          count={workingCount}
          onConfirm={stopAllRuns}
          onCancel={() => setStopAllConfirmOpen(false)}
        />
        <Suspense fallback={null}>
        {machineSetup && (
          <RunOnMachineSetup
            key={`${machineSetup.threadId}:${machineSetup.target.hostKey ?? ""}`}
            {...machineSetup}
            api={api}
            addProject={addProject}
            cloneProject={cloneProject}
            onClose={() => setMachineSetup(null)}
            assertOnline={() => {
              const key = machineSetup.target.hostKey;
              if (key && sidebarHostsRef.current.find((h) => h.key === key)?.status !== "online") {
                throw new Error("This computer is offline. Reconnect it in Settings → Connections, then retry.");
              }
            }}
            onMove={(project) => moveDraftToMachineRef.current(machineSetup.threadId, project.id, project)}
          />
        )}
        {addPathOpen && (
          <AddProjectPathModal
            onClose={() => setAddPathOpen(false)}
            onSubmit={submitAddPath}
            onCreate={submitCreateProject}
            onClone={cloneProject}
            onCancelClone={cancelClone}
            onCloneProgress={subscribeCloneProgress}
            onBrowse={browseFilesystem}
            computers={sidebarHosts.filter((h) => h.status === "online")}
            currentProjectCwd={
              (selectedProjectId
                ? projectById.get(selectedProjectId)?.path
                : null) ?? null
            }
            onPickDirectory={
              isWebMode() ? undefined : pickProjectDirectory
            }
            onDiscoverHistory={discoverHistoryProjects}
            onImportCliSession={handleImportCliSession}
          />
        )}
        {editProject && (
          <EditProjectModal
            project={editProject}
            onClose={() => setEditProjectId(null)}
            onSubmit={submitEditProject}
            providers={editProjectComputer.providers}
            globalProvider={editProjectComputer.settings?.defaultProvider ?? null}
            globalDefaultWorktree={editProjectComputer.settings?.defaultWorktree ?? false}
            globalDefaultMergeMethod={editProjectComputer.settings?.defaultMergeMethod ?? null}
            agentProfiles={editProjectComputer.settings?.agentProfiles ?? EMPTY_AGENT_PROFILES}
            onMoveConfigToRepo={() =>
              api.projects.moveConfigToRepo({ projectId: editProject.id })
            }
            onPickIcon={
              isWebMode()
                ? undefined
                : () => api.projects.pickIcon({ projectId: editProject.id })
            }
            onPreviewIcon={async (iconPath) => {
              const r = await api.projects.resolveIcon({
                projectId: editProject.id,
                iconPath,
              });
              return r.iconUrl;
            }}
          />
        )}
        </Suspense>
      </div>
    </div>
    </PrHoverFetchContext.Provider>
  );
}
