/** App settings for the browser-dev fixture (Settings modal). */
import type {
  AppSettings,
  CoderApi,
  AgentProfile,
  PromptSnippet,
  ProviderInstance,
  ProviderModelPrefs,
  McpServerInfo,
  PairingCreated,
  PairingCreateInput,
  PairingInfo,
  PairingList,
  SubagentPool,
  OtelSettings,
  ModelPrice,
  PrivacyGatewaySettings,
  WebhookSettings,
  TelegramSettings,
  SlackSettings,
  ChannelKind,
  ChannelStatus,
  ThreadInfo,
  WebAccessStatus,
  WebDeviceInfo,
} from "../shared/ipc";
import {
  mergeMcpSettingsPatch,
  redactSettings,
  validateMcpServers,
} from "../shared/mcpModel.ts";
import type { DevCtx } from "./context.ts";
import { redactDevMcp } from "./mcp.ts";

export const SETTINGS_BUDGET_ERROR =
  "Daily budget must be a positive number or null";
export const SETTINGS_ORCH_BUDGET_ERROR =
  "Orchestration budget must be a positive number or null";

export function createSettings(ctx: DevCtx): Pick<CoderApi, "settings" | "stayAwake"> {
  /** Per-orchestration crew spend ceiling (Settings); null = no cap. */
  let orchestrationBudgetUsd: number | null = null;
  /** Default 3 = AUTO_SETTLE_AFTER_DAYS; null disables. */
  let autoSettleAfterDays: number | null = 3;
  /** Default true = MERGED PRs auto-settle. */
  let autoSettleOnMerge = true;
  /** Opt-in: strip agent Co-authored-by trailers from squash merges. */
  let stripAgentCoauthors = false;
  let prCrossReview = false;
  /** Default true: delete the GitHub head branch after a merge/close. */
  let deleteBranchOnMergeOrClose = true;
  /** Default merge method (#1781); null follows the repo's own default. */
  let defaultMergeMethod: AppSettings["defaultMergeMethod"] = null;
  /** PR size cap in lines (issue #402); default 400, null disables. */
  let prDiffCapLines: number | null = 400;
  /** Run concurrency cap (issue #166); default 4, null disables. */
  let maxConcurrentRuns: number | null = 4;
  /** Default new threads into a fake worktree (Settings toggle). */
  let defaultWorktree = false;
  /** Default new threads as orchestrators (Settings toggle). */
  let defaultOrchestrate = false;
  let defaultProvider: string | null = null;
  let defaultModel: string | null = null;
  let quotaFailover: string[] = [];
  /** First-run onboarding wizard finished or skipped. */
  let onboardingSeen = false;
  /** Update channel override; null follows the (absent) dev stamp. */
  let updateChannel: "prod" | "nightly" | null = null;
  let notifications = true;
  let notificationSound = false;
  // Keys stay here; the snapshot only says whether each is set (#1725).
  let speech = {
    provider: "local" as NonNullable<AppSettings["speech"]>["provider"],
    localModel: "nemotron-en",
    language: "en-US",
    openaiApiKey: null as string | null,
    elevenlabsApiKey: null as string | null,
  };
  let notifyEvents: AppSettings["notifyEvents"] = {
    approval: true,
    turnFinished: true,
    turnFailed: true,
    automationFinished: true,
    ciFailed: false,
  };
  let notificationProjects: string[] = [];
  let feltEstimatePrompt = false;
  let suggestNextPrompt = false;
  let uiScale = 1;
  let theme: AppSettings["theme"] = "dark";
  let agentsPanelDefault: AppSettings["agentsPanelDefault"] = "closed";
  let agentsPanelRememberLast = false;
  let stayAwake: AppSettings["stayAwake"] = "agent";
  let confirmQuitWithActiveWork = true;
  let confirmColdClaudeResume = true;
  let pinchZoomWindow = true;
  let closeToTray = false;
  let menuBarUsage = false;
  let defaultAccounts: Record<string, string> = {};
  // #1788: default on for anyone who never chose, same as the electron store.
  let resumeInterruptedRuns = true;
  let combineQueuedFollowUps = true;
  let agentBugReports = true;
  let worktreeRoot: string | null = null;
  let guardrailsEnabled = true;
  let idleCompactClaudeThreads = false;
  let titleInstructions = "";
  let commitMessageInstructions = "";
  let prInstructions = "";
  let gitTextModel: { provider: string; model: string | null } | null = null;
  let otel: OtelSettings = { endpoint: null, headers: {}, claudeMetrics: false };
  let modelPrices: Record<string, ModelPrice> = {};
  let privacyGateway: PrivacyGatewaySettings = { default: "off", providers: {}, patterns: [] };
  const channelOff = () => ({ enabled: false, hasToken: false, allowedSenderIds: [], projectId: null, agentProfileId: null });
  const chats: { telegram: TelegramSettings; slack: SlackSettings; discord: TelegramSettings } = {
    telegram: channelOff(),
    slack: { ...channelOff(), hasAppToken: false },
    discord: channelOff(),
  };
  const off = { state: "off", botUsername: null, error: null } as const;
  let channelStatus: ChannelStatus = { telegram: off, slack: off, discord: off };
  let webhook: WebhookSettings = {
    url: null,
    onDone: true,
    onFailed: true,
    onWaiting: true,
  };
  /** Saved agent profiles (Settings tab), in-memory. */
  let agentProfiles: AgentProfile[] = [];
  let providerInstances: ProviderInstance[] = [];
  let cliProxyUsage: NonNullable<AppSettings["cliProxyUsage"]> = { enabled: false, managementUrl: "", managementKey: null };
  const publicCliProxyUsage = () => ({ enabled: cliProxyUsage.enabled, managementUrl: cliProxyUsage.managementUrl, hasManagementKey: Boolean(cliProxyUsage.managementKey) });
  let providerModels: Record<string, ProviderModelPrefs> = {};
  /** Planboard Orchestrator: Default (#725). */
  let defaultOrchestratorProfileId: string | null = null;
  /** Prompt snippets (#189), in-memory. */
  let promptSnippets: PromptSnippet[] = [];
  /** Described worker-model pool (Settings), in-memory. */
  let subagentPool: SubagentPool = {
    defaultAlias: null,
    force: false,
    entries: [],
  };
  const parseBudgetPatch = (patch: Partial<AppSettings>): number | null => {
    if (!Object.prototype.hasOwnProperty.call(patch, "dailyBudgetUsd")) {
      return ctx.dailyBudgetUsd;
    }
    const v = patch.dailyBudgetUsd;
    if (v === null) return null;
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) {
      throw new Error(SETTINGS_BUDGET_ERROR);
    }
    return v;
  };

  const parseOrchBudgetPatch = (patch: Partial<AppSettings>): number | null => {
    if (!Object.prototype.hasOwnProperty.call(patch, "orchestrationBudgetUsd")) {
      return orchestrationBudgetUsd;
    }
    const v = patch.orchestrationBudgetUsd;
    if (v === null) return null;
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) {
      throw new Error(SETTINGS_ORCH_BUDGET_ERROR);
    }
    return v;
  };

  const SETTINGS_SETTLE_ERROR =
    "Auto-settle days must be a positive integer or null";

  const parseSettleDaysPatch = (
    patch: Partial<AppSettings>,
  ): number | null => {
    if (!Object.prototype.hasOwnProperty.call(patch, "autoSettleAfterDays")) {
      return autoSettleAfterDays;
    }
    const v = patch.autoSettleAfterDays;
    if (v === null) return null;
    if (
      typeof v !== "number" ||
      !Number.isFinite(v) ||
      !Number.isInteger(v) ||
      !(v > 0)
    ) {
      throw new Error(`${SETTINGS_SETTLE_ERROR} (got ${String(v)})`);
    }
    return v;
  };

  return {
    settings: {
      async get(): Promise<AppSettings> {
        return redactSettings({
          dailyBudgetUsd: ctx.dailyBudgetUsd,
          orchestrationBudgetUsd,
          autoSettleAfterDays,
          autoSettleOnMerge,
          stripAgentCoauthors,
          prCrossReview,
          deleteBranchOnMergeOrClose,
          defaultMergeMethod,
          prDiffCapLines,
          maxConcurrentRuns,
          mcpServers: ctx.mcpServers,
          defaultWorktree,
          defaultOrchestrate,
          defaultProvider,
          defaultModel,
          quotaFailover: quotaFailover.slice(),
          onboardingSeen,
          updateChannel,
          notifications,
          notificationSound,
          notifyEvents: { ...notifyEvents },
          speech: {
            provider: speech.provider,
            localModel: speech.localModel,
            language: speech.language,
            hasOpenaiKey: Boolean(speech.openaiApiKey),
            hasElevenlabsKey: Boolean(speech.elevenlabsApiKey),
          },
          notificationProjects: notificationProjects.slice(),
          feltEstimatePrompt,
          suggestNextPrompt,
          uiScale,
          theme,
          agentsPanelDefault,
          agentsPanelRememberLast,
          stayAwake,
          quotaWaitAutoResume: ctx.quotaWaitAutoResume,
          confirmQuitWithActiveWork,
          confirmColdClaudeResume,
          pinchZoomWindow,
          closeToTray,
          menuBarUsage,
          defaultAccounts,
          resumeInterruptedRuns,
          combineQueuedFollowUps,
          agentBugReports,
          worktreeRoot,
          guardrailsEnabled,
          idleCompactClaudeThreads,
          titleInstructions,
          commitMessageInstructions,
          prInstructions,
          gitTextModel,
          agentProfiles: agentProfiles.map((p) => ({ ...p })),
          providerInstances: providerInstances.map((p) => ({ ...p, env: { ...p.env } })),
          cliProxyUsage: publicCliProxyUsage(),
          providerModels: structuredClone(providerModels),
          defaultOrchestratorProfileId,
          promptSnippets: promptSnippets.map((sn) => ({ ...sn })),
          subagentPool: {
            ...subagentPool,
            entries: subagentPool.entries.map((e) => ({ ...e })),
          },
          otel: { ...otel, headers: { ...otel.headers } },
          webhook: { ...webhook },
          telegram: { ...chats.telegram },
          slack: { ...chats.slack },
          discord: { ...chats.discord },
          modelPrices: { ...modelPrices },
          privacyGateway: { ...privacyGateway },
        }) as AppSettings;
      },
      async set(patch: Partial<AppSettings>): Promise<AppSettings> {
        ctx.dailyBudgetUsd = parseBudgetPatch(patch);
        orchestrationBudgetUsd = parseOrchBudgetPatch(patch);
        autoSettleAfterDays = parseSettleDaysPatch(patch);
        if (Object.prototype.hasOwnProperty.call(patch, "autoSettleOnMerge")) {
          if (typeof patch.autoSettleOnMerge !== "boolean") {
            throw new Error("autoSettleOnMerge must be a boolean");
          }
          autoSettleOnMerge = patch.autoSettleOnMerge;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "stripAgentCoauthors")) {
          if (typeof patch.stripAgentCoauthors !== "boolean") {
            throw new Error("stripAgentCoauthors must be a boolean");
          }
          stripAgentCoauthors = patch.stripAgentCoauthors;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "prCrossReview")) {
          if (typeof patch.prCrossReview !== "boolean") {
            throw new Error("prCrossReview must be a boolean");
          }
          prCrossReview = patch.prCrossReview;
        }
        if (
          Object.prototype.hasOwnProperty.call(patch, "deleteBranchOnMergeOrClose")
        ) {
          if (typeof patch.deleteBranchOnMergeOrClose !== "boolean") {
            throw new Error("deleteBranchOnMergeOrClose must be a boolean");
          }
          deleteBranchOnMergeOrClose = patch.deleteBranchOnMergeOrClose;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "defaultMergeMethod")) {
          const v = patch.defaultMergeMethod;
          if (v !== null && v !== "squash" && v !== "merge" && v !== "rebase") {
            throw new Error('defaultMergeMethod must be "squash", "merge", "rebase", or null');
          }
          defaultMergeMethod = v;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "prDiffCapLines")) {
          const v = patch.prDiffCapLines;
          if (
            v !== null &&
            (typeof v !== "number" || !Number.isInteger(v) || v <= 0)
          ) {
            throw new Error("PR diff cap must be a positive integer or null");
          }
          prDiffCapLines = v;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "maxConcurrentRuns")) {
          const v = patch.maxConcurrentRuns;
          if (
            v !== null &&
            (typeof v !== "number" || !Number.isInteger(v) || v <= 0)
          ) {
            throw new Error("Max concurrent runs must be a positive integer or null");
          }
          maxConcurrentRuns = v;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "mcpServers")) {
          if (!Array.isArray(patch.mcpServers)) {
            throw new Error("mcpServers must be an array");
          }
          ctx.mcpServers = validateMcpServers(
            mergeMcpSettingsPatch(ctx.mcpServers, patch.mcpServers),
          ) as McpServerInfo[];
        }
        if (Object.prototype.hasOwnProperty.call(patch, "defaultWorktree")) {
          if (typeof patch.defaultWorktree !== "boolean") {
            throw new Error("defaultWorktree must be a boolean");
          }
          defaultWorktree = patch.defaultWorktree;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "defaultOrchestrate")) {
          if (typeof patch.defaultOrchestrate !== "boolean") {
            throw new Error("defaultOrchestrate must be a boolean");
          }
          defaultOrchestrate = patch.defaultOrchestrate;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "defaultProvider")) {
          const v = patch.defaultProvider;
          if (v !== null && typeof v !== "string") {
            throw new Error("defaultProvider must be a string or null");
          }
          defaultProvider = v && v.trim() ? v.trim() : null;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "defaultModel")) {
          const v = patch.defaultModel;
          if (v !== null && typeof v !== "string") {
            throw new Error("defaultModel must be a string or null");
          }
          defaultModel = v && v.trim() ? v.trim() : null;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "quotaFailover")) {
          if (!Array.isArray(patch.quotaFailover)) {
            throw new Error("quotaFailover must be an array");
          }
          const seen = new Set<string>();
          quotaFailover = [];
          for (const item of patch.quotaFailover) {
            if (typeof item !== "string" || !item.trim()) {
              throw new Error("quotaFailover entries must be non-empty strings");
            }
            const id = item.trim();
            if (seen.has(id)) continue;
            seen.add(id);
            quotaFailover.push(id);
          }
        }
        if (Object.prototype.hasOwnProperty.call(patch, "onboardingSeen")) {
          if (typeof patch.onboardingSeen !== "boolean") {
            throw new Error("onboardingSeen must be a boolean");
          }
          onboardingSeen = patch.onboardingSeen;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "updateChannel")) {
          const v = patch.updateChannel;
          if (v !== null && v !== "prod" && v !== "nightly") {
            throw new Error('updateChannel must be "prod", "nightly", or null');
          }
          updateChannel = v ?? null;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "notifications")) {
          if (typeof patch.notifications !== "boolean") {
            throw new Error("notifications must be a boolean");
          }
          notifications = patch.notifications;
        }
        if (
          Object.prototype.hasOwnProperty.call(patch, "notificationSound")
        ) {
          if (typeof patch.notificationSound !== "boolean") {
            throw new Error("notificationSound must be a boolean");
          }
          notificationSound = patch.notificationSound;
        }
        if (patch.speech) {
          speech = { ...speech, ...patch.speech };
        }
        if (patch.notifyEvents) {
          notifyEvents = { ...notifyEvents, ...patch.notifyEvents };
        }
        if (
          Object.prototype.hasOwnProperty.call(patch, "notificationProjects")
        ) {
          if (
            !Array.isArray(patch.notificationProjects) ||
            patch.notificationProjects.some((id) => typeof id !== "string")
          ) {
            throw new Error("notificationProjects must be an array of project ids");
          }
          notificationProjects = [...new Set(patch.notificationProjects)];
        }
        if (
          Object.prototype.hasOwnProperty.call(patch, "feltEstimatePrompt")
        ) {
          if (typeof patch.feltEstimatePrompt !== "boolean") {
            throw new Error("feltEstimatePrompt must be a boolean");
          }
          feltEstimatePrompt = patch.feltEstimatePrompt;
        }
        if (
          Object.prototype.hasOwnProperty.call(patch, "suggestNextPrompt")
        ) {
          if (typeof patch.suggestNextPrompt !== "boolean") {
            throw new Error("suggestNextPrompt must be a boolean");
          }
          suggestNextPrompt = patch.suggestNextPrompt;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "uiScale")) {
          const v = patch.uiScale;
          if (typeof v !== "number" || !Number.isFinite(v)) {
            throw new Error("uiScale must be a number");
          }
          const stepped = Math.round(v * 10) / 10;
          uiScale = Math.min(1.6, Math.max(0.8, stepped));
        }
        if (Object.prototype.hasOwnProperty.call(patch, "theme")) {
          const v = patch.theme;
          if (v !== "system" && v !== "light" && v !== "dark") {
            throw new Error('theme must be "system", "light", or "dark"');
          }
          theme = v;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "agentsPanelDefault")) {
          const v = patch.agentsPanelDefault;
          if (v !== "closed" && v !== "open") {
            throw new Error('agentsPanelDefault must be "closed" or "open"');
          }
          agentsPanelDefault = v;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "agentsPanelRememberLast")) {
          if (typeof patch.agentsPanelRememberLast !== "boolean") {
            throw new Error("agentsPanelRememberLast must be a boolean");
          }
          agentsPanelRememberLast = patch.agentsPanelRememberLast;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "stayAwake")) {
          const v = patch.stayAwake;
          if (v !== "agent" && v !== "on" && v !== "off") {
            throw new Error('stayAwake must be "agent", "on", or "off"');
          }
          stayAwake = v;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "quotaWaitAutoResume")) {
          if (typeof patch.quotaWaitAutoResume !== "boolean") {
            throw new Error("quotaWaitAutoResume must be a boolean");
          }
          ctx.quotaWaitAutoResume = patch.quotaWaitAutoResume;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "confirmQuitWithActiveWork")) {
          if (typeof patch.confirmQuitWithActiveWork !== "boolean") {
            throw new Error("confirmQuitWithActiveWork must be a boolean");
          }
          confirmQuitWithActiveWork = patch.confirmQuitWithActiveWork;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "confirmColdClaudeResume")) {
          if (typeof patch.confirmColdClaudeResume !== "boolean") {
            throw new Error("confirmColdClaudeResume must be a boolean");
          }
          confirmColdClaudeResume = patch.confirmColdClaudeResume;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "pinchZoomWindow")) {
          if (typeof patch.pinchZoomWindow !== "boolean") {
            throw new Error("pinchZoomWindow must be a boolean");
          }
          pinchZoomWindow = patch.pinchZoomWindow;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "closeToTray")) {
          if (typeof patch.closeToTray !== "boolean") {
            throw new Error("closeToTray must be a boolean");
          }
          closeToTray = patch.closeToTray;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "menuBarUsage")) {
          if (typeof patch.menuBarUsage !== "boolean") {
            throw new Error("menuBarUsage must be a boolean");
          }
          menuBarUsage = patch.menuBarUsage;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "defaultAccounts")) {
          const v = patch.defaultAccounts;
          if (!v || typeof v !== "object" || Array.isArray(v)) {
            throw new Error("defaultAccounts must be an object");
          }
          defaultAccounts = { ...v };
        }
        if (Object.prototype.hasOwnProperty.call(patch, "worktreeRoot")) {
          const v = typeof patch.worktreeRoot === "string" ? patch.worktreeRoot.trim() : "";
          if (v && !v.startsWith("/")) {
            throw new Error("Worktree location must be an absolute path");
          }
          worktreeRoot = v || null;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "resumeInterruptedRuns")) {
          if (typeof patch.resumeInterruptedRuns !== "boolean") {
            throw new Error("resumeInterruptedRuns must be a boolean");
          }
          resumeInterruptedRuns = patch.resumeInterruptedRuns;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "combineQueuedFollowUps")) {
          if (typeof patch.combineQueuedFollowUps !== "boolean") {
            throw new Error("combineQueuedFollowUps must be a boolean");
          }
          combineQueuedFollowUps = patch.combineQueuedFollowUps;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "agentBugReports")) {
          if (typeof patch.agentBugReports !== "boolean") {
            throw new Error("agentBugReports must be a boolean");
          }
          agentBugReports = patch.agentBugReports;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "guardrailsEnabled")) {
          if (typeof patch.guardrailsEnabled !== "boolean") {
            throw new Error("guardrailsEnabled must be a boolean");
          }
          guardrailsEnabled = patch.guardrailsEnabled;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "idleCompactClaudeThreads")) {
          if (typeof patch.idleCompactClaudeThreads !== "boolean") {
            throw new Error("idleCompactClaudeThreads must be a boolean");
          }
          idleCompactClaudeThreads = patch.idleCompactClaudeThreads;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "titleInstructions")) {
          if (typeof patch.titleInstructions !== "string") {
            throw new Error("titleInstructions must be a string");
          }
          // Keep in sync with TITLE_INSTRUCTIONS_MAX in electron/store-normalize.js.
          titleInstructions = patch.titleInstructions.trim().slice(0, 500);
        }
        if (
          Object.prototype.hasOwnProperty.call(patch, "commitMessageInstructions")
        ) {
          if (typeof patch.commitMessageInstructions !== "string") {
            throw new Error("commitMessageInstructions must be a string");
          }
          // Keep in sync with COMMIT_MESSAGE_INSTRUCTIONS_MAX in electron/store-normalize.js.
          commitMessageInstructions = patch.commitMessageInstructions
            .trim()
            .slice(0, 1000);
        }
        if (Object.prototype.hasOwnProperty.call(patch, "prInstructions")) {
          if (typeof patch.prInstructions !== "string") {
            throw new Error("prInstructions must be a string");
          }
          // Keep in sync with PR_INSTRUCTIONS_MAX in electron/store-normalize.js.
          prInstructions = patch.prInstructions.trim().slice(0, 1000);
        }
        if (Object.prototype.hasOwnProperty.call(patch, "gitTextModel")) {
          const v = patch.gitTextModel;
          if (v != null && (typeof v !== "object" || !v.provider)) {
            throw new Error("gitTextModel must be { provider, model } or null");
          }
          gitTextModel = v ? { provider: v.provider, model: v.model ?? null } : null;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "agentProfiles")) {
          if (!Array.isArray(patch.agentProfiles)) {
            throw new Error("agentProfiles must be an array");
          }
          agentProfiles = patch.agentProfiles.map((p) => ({ ...p }));
          if (
            defaultOrchestratorProfileId &&
            !agentProfiles.some((p) => p.id === defaultOrchestratorProfileId)
          ) {
            defaultOrchestratorProfileId = null;
          }
        }
        if (patch.cliProxyUsage) {
          const next = { ...cliProxyUsage, ...patch.cliProxyUsage };
          if (next.managementUrl !== cliProxyUsage.managementUrl && !("managementKey" in patch.cliProxyUsage)) next.managementKey = null;
          cliProxyUsage = next;
        }
        if (patch.providerModels) providerModels = structuredClone(patch.providerModels);
        if (Object.prototype.hasOwnProperty.call(patch, "providerInstances")) {
          if (!Array.isArray(patch.providerInstances)) {
            throw new Error("providerInstances must be an array");
          }
          providerInstances = patch.providerInstances.map((p) => ({ ...p, env: { ...p.env } }));
        }
        if (
          Object.prototype.hasOwnProperty.call(
            patch,
            "defaultOrchestratorProfileId",
          )
        ) {
          const v = patch.defaultOrchestratorProfileId;
          if (v !== null && typeof v !== "string") {
            throw new Error(
              "defaultOrchestratorProfileId must be a string or null",
            );
          }
          const id = v != null ? v.trim() : "";
          if (id && !agentProfiles.some((p) => p.id === id)) {
            throw new Error(
              "defaultOrchestratorProfileId must match an agent profile or be null",
            );
          }
          defaultOrchestratorProfileId = id || null;
        }
        if (Object.prototype.hasOwnProperty.call(patch, "promptSnippets")) {
          // ponytail: shape check only; the real store validates names/text.
          if (!Array.isArray(patch.promptSnippets)) {
            throw new Error("promptSnippets must be an array");
          }
          promptSnippets = patch.promptSnippets.map((sn) => ({ ...sn }));
        }
        if (Object.prototype.hasOwnProperty.call(patch, "subagentPool")) {
          const v = patch.subagentPool;
          if (!v || typeof v !== "object" || Array.isArray(v)) {
            throw new Error("subagentPool must be an object");
          }
          if (!Array.isArray(v.entries)) {
            throw new Error("subagentPool.entries must be an array");
          }
          subagentPool = {
            defaultAlias: v.defaultAlias ?? null,
            force: v.force === true,
            entries: v.entries.map((e) => ({ ...e })),
          };
        }
        if (Object.prototype.hasOwnProperty.call(patch, "otel")) {
          const v = patch.otel;
          if (!v || typeof v !== "object") {
            throw new Error("otel must be an object");
          }
          if (
            v.endpoint != null &&
            !/^https?:\/\/\S+$/.test(String(v.endpoint).trim())
          ) {
            throw new Error("OTLP endpoint must be an http(s) URL or null");
          }
          otel = {
            endpoint: v.endpoint ? String(v.endpoint).trim().replace(/\/+$/, "") : null,
            headers: { ...(v.headers ?? {}) },
            claudeMetrics: v.claudeMetrics === true,
          };
        }
        if (Object.prototype.hasOwnProperty.call(patch, "webhook")) {
          const v = patch.webhook;
          if (!v || typeof v !== "object") {
            throw new Error("webhook must be an object");
          }
          if (
            v.url != null &&
            v.url !== "" &&
            !/^https?:\/\/\S+$/.test(String(v.url).trim())
          ) {
            throw new Error("Webhook URL must be an http(s) URL or empty");
          }
          webhook = {
            url: v.url ? String(v.url).trim() : null,
            onDone: v.onDone !== false,
            onFailed: v.onFailed !== false,
            onWaiting: v.onWaiting !== false,
          };
        }
        for (const kind of ["telegram", "slack", "discord"] as const) {
          const p = patch[kind] as SlackSettings | undefined;
          if (!p) continue;
          const { botToken, appToken, hasToken: _h, hasAppToken: _a, ...rest } = p;
          const prev = chats[kind] as SlackSettings;
          chats[kind] = {
            ...prev,
            ...rest,
            hasToken: botToken === undefined ? prev.hasToken : Boolean(botToken),
            ...(kind === "slack"
              ? { hasAppToken: appToken === undefined ? prev.hasAppToken : Boolean(appToken) }
              : {}),
          };
        }
        if (Object.prototype.hasOwnProperty.call(patch, "modelPrices")) {
          // ponytail: the desktop store validates; the dev twin trusts the editor.
          modelPrices = { ...(patch.modelPrices ?? {}) };
        }
        if (patch.privacyGateway) {
          privacyGateway = { ...privacyGateway, ...patch.privacyGateway };
        }
        return {
          dailyBudgetUsd: ctx.dailyBudgetUsd,
          orchestrationBudgetUsd,
          autoSettleAfterDays,
          autoSettleOnMerge,
          stripAgentCoauthors,
          prCrossReview,
          deleteBranchOnMergeOrClose,
          defaultMergeMethod,
          prDiffCapLines,
          maxConcurrentRuns,
          mcpServers: ctx.mcpServers.map(redactDevMcp) as AppSettings["mcpServers"],
          defaultWorktree,
          defaultOrchestrate,
          defaultProvider,
          defaultModel,
          quotaFailover: quotaFailover.slice(),
          onboardingSeen,
          updateChannel,
          notifications,
          notificationSound,
          notifyEvents: { ...notifyEvents },
          speech: {
            provider: speech.provider,
            localModel: speech.localModel,
            language: speech.language,
            hasOpenaiKey: Boolean(speech.openaiApiKey),
            hasElevenlabsKey: Boolean(speech.elevenlabsApiKey),
          },
          notificationProjects: notificationProjects.slice(),
          feltEstimatePrompt,
          suggestNextPrompt,
          uiScale,
          theme,
          agentsPanelDefault,
          agentsPanelRememberLast,
          stayAwake,
          quotaWaitAutoResume: ctx.quotaWaitAutoResume,
          confirmQuitWithActiveWork,
          confirmColdClaudeResume,
          pinchZoomWindow,
          closeToTray,
          menuBarUsage,
          defaultAccounts,
          resumeInterruptedRuns,
          combineQueuedFollowUps,
          agentBugReports,
          worktreeRoot,
          guardrailsEnabled,
          idleCompactClaudeThreads,
          titleInstructions,
          commitMessageInstructions,
          prInstructions,
          gitTextModel,
          agentProfiles: agentProfiles.map((p) => ({ ...p })),
          providerInstances: providerInstances.map((p) => ({ ...p, env: { ...p.env } })),
          cliProxyUsage: publicCliProxyUsage(),
          providerModels: structuredClone(providerModels),
          defaultOrchestratorProfileId,
          promptSnippets: promptSnippets.map((sn) => ({ ...sn })),
          subagentPool: {
            ...subagentPool,
            entries: subagentPool.entries.map((e) => ({ ...e })),
          },
          otel: { ...otel, headers: { ...otel.headers } },
          webhook: { ...webhook },
          telegram: { ...chats.telegram },
          slack: { ...chats.slack },
          discord: { ...chats.discord },
          modelPrices: { ...modelPrices },
          privacyGateway: { ...privacyGateway },
        };
      },
      async testWebhook() {
        // ponytail: dev browser has no main process to POST from; report the
        // shape the real handler returns so the Settings row stays exercisable.
        if (!webhook.url) return { ok: false, error: "Save an http(s) webhook URL first" };
        return { ok: true, status: 200 };
      },
      // ponytail: no main process to run the chat transports from; fake the states.
      async channelStatus() {
        return channelStatus;
      },
      async connectChannel({ channel }: { channel: ChannelKind }) {
        const c = chats[channel] as SlackSettings;
        if (!c.hasToken || (channel === "slack" && !c.hasAppToken)) {
          throw new Error(channel === "slack" ? "Add both tokens first" : "Add a bot token first");
        }
        if (c.allowedSenderIds.length === 0) {
          throw new Error("Add at least one allowed sender ID first");
        }
        chats[channel] = { ...c, enabled: true };
        channelStatus = { ...channelStatus, [channel]: { state: "connected", botUsername: "solenta_dev_bot", error: null } };
        return channelStatus;
      },
      async disconnectChannel({ channel }: { channel: ChannelKind }) {
        chats[channel] = { ...chats[channel], enabled: false };
        channelStatus = { ...channelStatus, [channel]: off };
        return channelStatus;
      },
    },
    stayAwake: {
      // ponytail: no real power blocker in the dev browser; mirror the shape
      // main returns so the sidebar control stays exercisable.
      async status() {
        const anyWorking = ctx.threads.some((t) => t.status === "working");
        return {
          mode: stayAwake,
          blocking:
            stayAwake === "on" || (stayAwake === "agent" && anyWorking),
          onBattery: false,
          anyWorking,
        };
      },
    },
  };
}

export function createPairing(ctx: DevCtx): Pick<CoderApi, "pairing"> {
  let pairings: PairingInfo[] = [];

  return {
    pairing: {
      async list(): Promise<PairingList> {
        return {
          pairings,
          server: {
            running: true,
            port: 7422,
            url: "http://127.0.0.1:7422/mcp",
            publicUrl: null,
            publicEnabled: false,
            funnel: { installed: true, loggedIn: true, host: "studio.tail1234.ts.net", serving: false, url: null },
          },
        };
      },
      async create(input: PairingCreateInput): Promise<PairingCreated> {
        const pairing: PairingInfo = {
          id: `pair-${pairings.length + 1}`,
          name: String(input.name || "Pairing").trim() || "Pairing",
          tokenPrefix: "devtoken",
          capabilities: input.capabilities ?? ["read", "launch"],
          projectIds: input.projectIds ?? null,
          expiresAt:
            input.ttlMs === 0 || input.ttlMs == null
              ? input.ttlMs === 0
                ? null
                : Date.now() + 30 * 24 * 60 * 60 * 1000
              : Date.now() + input.ttlMs,
          createdAt: Date.now(),
          lastUsedAt: null,
          revokedAt: null,
          requireApproval: input.requireApproval !== false,
          managedWorktree: input.managedWorktree !== false,
          launchesPerHour: input.launchesPerHour ?? 30,
          readsPerMinute: input.readsPerMinute ?? 120,
        };
        pairings = pairings.concat(pairing);
        const token = "d".repeat(64);
        const url = "http://127.0.0.1:7422/mcp";
        const claudeDesktopJson = JSON.stringify(
          {
            mcpServers: {
              solenta: {
                type: "http",
                url,
                headers: { Authorization: `Bearer ${token}` },
              },
            },
          },
          null,
          2,
        );
        return {
          pairing,
          token,
          url,
          claudeDesktopJson,
          pairingPrompt: `Connect to Solenta at ${url}`,
          acpJson: JSON.stringify(
            {
              agent_servers: {
                Solenta: {
                  command: "/Applications/Solenta.app/Contents/MacOS/Solenta",
                  args: ["electron/acp-server.js"],
                  env: { ELECTRON_RUN_AS_NODE: "1", SOLENTA_MCP_URL: url, SOLENTA_TOKEN: token },
                },
              },
            },
            null,
            2,
          ),
        };
      },
      async revoke(input: { id: string }): Promise<PairingInfo> {
        const existing = pairings.find((p) => p.id === input.id);
        if (!existing) throw new Error(`Unknown pairing: ${input.id}`);
        const revoked = { ...existing, revokedAt: Date.now() };
        pairings = pairings.filter((p) => p.id !== input.id);
        return revoked;
      },
      async approve(input: { threadId: string }) {
        const t = ctx.threads.find((row) => row.id === input.threadId);
        if (t) {
          t.pendingExternalApproval = false;
          t.pendingExternalPrompt = null;
        }
        return { runId: "dev-run" };
      },
      async reject(input: { threadId: string }): Promise<ThreadInfo> {
        const t = ctx.threads.find((row) => row.id === input.threadId);
        if (!t) throw new Error(`Unknown thread: ${input.threadId}`);
        t.pendingExternalApproval = false;
        t.pendingExternalPrompt = null;
        t.archived = true;
        return t;
      },
      async setPublic() {
        return this.list();
      },
      async listConsents() {
        return [];
      },
      async approveConsent() {
        throw new Error("No pending consent in browser dev");
      },
      async denyConsent() {
        return { redirect: "https://example.com/?error=access_denied" };
      },
    },
  };
}

/** Solenta Web switch + devices for browser dev and screenshots (#1512 I2). */
export function createWeb(): Pick<CoderApi, "web"> {
  const now = Date.now();
  let running = false;
  let lan = false;
  let serving = false;
  let devices: WebDeviceInfo[] = [
    { id: "dev-legacy", name: "Legacy device", createdAt: now - 40 * 864e5, lastSeenAt: now - 3 * 864e5, legacy: true, scopes: ["full"] },
    { id: "dev-ipad", name: "iPad", createdAt: now - 9 * 864e5, lastSeenAt: now - 12 * 60e3, legacy: false, scopes: ["read", "steer", "terminal:observe"] },
  ];
  const status = async (): Promise<WebAccessStatus> => ({
    running,
    lan,
    port: 4620,
    urls: running
      ? [
          { kind: "local", url: "http://127.0.0.1:4620" },
          ...(lan ? [{ kind: "lan" as const, url: "http://192.168.1.20:4620" }] : []),
        ]
      : [],
    devices,
    tailscale: {
      installed: true,
      loggedIn: true,
      host: "studio.tail1234.ts.net",
      serving: running && serving,
      url: running && serving ? "https://studio.tail1234.ts.net" : null,
    },
  });
  return {
    web: {
      enrollmentStatus: async () => ({ computerId: null, devices: [] }),
      createEnrollment: async () => { throw new Error("Browser enrollment needs a running Solenta host."); },
      status,
      async setEnabled(input) {
        running = input.enabled;
        if (typeof input.lan === "boolean") lan = input.lan;
        if (!running) serving = false;
        return status();
      },
      async addDevice(input) {
        const device: WebDeviceInfo = {
          id: `dev-${devices.length + 1}`,
          name: input.name.trim(),
          createdAt: Date.now(),
          lastSeenAt: null,
          legacy: false,
          scopes: input.scopes ?? ["read"],
        };
        devices = devices.concat(device);
        return { device, token: "dEvT0kEn-scan-me-from-the-settings-pane-0123456789" };
      },
      async revokeDevice(input) {
        const hit = devices.find((d) => d.id === input.id);
        if (!hit) throw new Error(`Unknown device: ${input.id}`);
        devices = devices.filter((d) => d.id !== input.id);
        return hit;
      },
      async setTailscale(input) {
        if (input.on && !running) throw new Error("Turn on Solenta Web first.");
        serving = input.on;
        return (await status()).tailscale;
      },
    },
  };
}
