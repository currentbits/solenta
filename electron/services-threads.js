"use strict";

// Thread create, fork, provider, rename, rewind, trash and listing.

const { randomUUID } = require("node:crypto");
const {
  getProvider,
  resolveBin,
  isBinAvailable,
  listProviders,
  honouredEfforts,
  probeCatalogCli,
  catalogCliProbeStarted,
  honouredPermissionModes,
  snapPermissionMode,
  planActSwitchNote,
} = require("./providers.js");
const providerAuth = require("./providerAuth.js");
const claudeModels = require("./claudeModels.js");
const {
  parseProviderRef,
  providerRef,
  threadProviderRef,
  findInstance,
  defaultAccountFor,
  instanceEnv,
  instanceDisplayName,
  isBaseOverlay,
} = require("./providerInstances.js");
const { resolveSandbox } = require("./sandbox.js");
const { normalizeRoute } = require("./routing.js");
const { dueRecap } = require("./recap.js");
const { budgetPatchFrom } = require("./budgetCaps.js");
const { normalizeAutoApprove } = require("./autoApprove.js");
const {
  messagesInMemory,
  stampLastActivity,
  backfillLastActivity,
} = require("./thread-last-activity.js");
const { scheduleImagePruneFromStore } = require("./image-store.js");
const {
  PERMISSION_MODES,
  scheduleArtifactCleanup,
  scheduleSimulatorRelease,
  canHostWorktree,
  siblingRunningSameCheckout,
  purgeThread,
} = require("./services-shared.js");
const terminal = require("./terminal.js");
const {
  truncateThreadTitle,
  resolveOrdinaryForkTitle,
  resolveWorkerTitle,
  normalizeModelForProvider,
  isKnownProviderId,
} = require("./services-notes.js");
const {
  teachAutonomyFor,
  teachPermissionAllowed,
  snapPermissionModeForThread,
} = require("./services-teach.js");

/**
 * Provider for a newly created thread (issue #711). Explicit input wins,
 * then settings.defaultProvider, then the historical "claude" default.
 * Unknown ids fall through so a stale setting cannot mint an unrunnable thread.
 * @param {{ provider?: unknown } | null | undefined} input
 * @param {{ defaultProvider?: unknown } | null | undefined} settings
 * @returns {string}
 */
function resolveNewThreadProvider(input, settings, projectProvider = null) {
  const fromInput =
    input && typeof input.provider === "string" ? input.provider.trim() : "";
  if (fromInput && isKnownProviderRef(fromInput, settings)) return fromInput;
  if (projectProvider) return projectProvider;
  const fromSettings =
    settings && typeof settings.defaultProvider === "string"
      ? settings.defaultProvider.trim()
      : "";
  if (fromSettings && isKnownProviderRef(fromSettings, settings)) return fromSettings;
  return "claude";
}

/**
 * A provider id, or `<id>:<instance>` naming an instance that still exists
 * (#453). A removed instance falls through like an unknown provider.
 * @param {string} ref
 * @param {{ providerInstances?: unknown } | null | undefined} settings
 */
function isKnownProviderRef(ref, settings) {
  const { provider, instance } = parseProviderRef(ref);
  // A custom CLI (#458) is only ever an instance; bare "generic" has no argv.
  if (provider === "generic") return Boolean(findInstance(settings, provider, instance));
  if (!isKnownProviderId(provider)) return false;
  return !instance || Boolean(findInstance(settings, provider, instance));
}

/**
 * Provider ref -> `{ provider, instance }` for storing on a thread (#1859).
 * An explicit instance always wins; a bare provider takes its effective
 * default account (defaultAccountFor) when `useDefault`, else stays on the
 * CLI's own login. createThread and setProvider both resolve through here,
 * so the account a picker row is labelled with is the one stored.
 * @param {any} settings
 * @param {unknown} ref
 * @param {boolean} useDefault
 */
function resolveAccountRef(settings, ref, useDefault) {
  const { provider, instance } = parseProviderRef(ref);
  return { provider, instance: instance || (useDefault ? defaultAccountFor(settings, provider) : null) };
}

/**
 * Model for a newly created thread. Explicit input.model wins (including
 * null). Otherwise settings.defaultModel applies only when the provider
 * also came from settings — an explicit provider should not inherit a
 * model saved for a different CLI.
 * @param {{ provider?: unknown, model?: unknown } | null | undefined} input
 * @param {{ defaultProvider?: unknown, defaultModel?: unknown } | null | undefined} settings
 * @param {string} provider
 * @returns {string | null}
 */
function resolveNewThreadModel(input, settings, provider) {
  const entry = getProvider(parseProviderRef(provider).provider);
  if (input && Object.prototype.hasOwnProperty.call(input, "model")) {
    try {
      return normalizeModelForProvider(entry, input.model);
    } catch {
      return null;
    }
  }
  const explicitProvider =
    input && typeof input.provider === "string" && input.provider.trim();
  if (explicitProvider) return null;
  const fromSettings =
    settings && typeof settings.defaultModel === "string"
      ? settings.defaultModel
      : null;
  try {
    return normalizeModelForProvider(entry, fromSettings);
  } catch {
    return null;
  }
}

/**
 * True when a provider's CLI can run for this project. Remote projects run
 * the CLI on the other host, so the local PATH says nothing there.
 * @param {any} project
 * @param {string} ref - provider id or instance ref
 * @param {{ providerInstances?: unknown } | null} [settings] - resolves a
 *   custom CLI's own binary (#458)
 */
function providerInstalledFor(project, ref, settings = null) {
  if (project && project.remoteHost) return true;
  const { provider, instance } = parseProviderRef(ref);
  if (provider === "simulate") return true;
  if (provider === "generic") {
    const inst = findInstance(settings, provider, instance);
    return Boolean(inst && inst.command && isBinAvailable(inst.command[0]));
  }
  return isBinAvailable(resolveBin(getProvider(provider)));
}

/**
 * Project defaults for a new thread (#1501). Precedence, highest first:
 *
 *   1. Explicit create input (`provider` / `model`).
 *   2. Agent profiles, orchestration worker pools and automations. Profiles
 *      and automations call setProvider / setReasoningEffort /
 *      setPermissionMode AFTER create; pool workers and every other fork
 *      patch the source's (or the pool's) config onto the new thread. So
 *      they always land on top. Forks, imports, automations and memory
 *      passes also skip project defaults outright (`projectDefaults: false`,
 *      automationId, memoryConsolidate) so a project effort or permission
 *      mode cannot leak onto a thread whose config came from elsewhere.
 *   3. project.threadDefaults (this function).
 *   4. settings.defaultProvider / defaultModel, then "claude".
 *
 * Validation: an unknown or uninstalled provider falls through to the
 * global default (the Edit Project modal says so). The model applies only
 * when the thread ends up on the provider it was picked for, normalized the
 * same way setProvider does. Effort and permission mode apply independently
 * of where the provider came from, snapped to what that provider honours.
 *
 * @param {any} input
 * @param {any} project
 * @returns {{ provider?: string, model?: string, reasoningEffort?: string, permissionMode?: string } | null}
 */
function projectDefaultsFor(input, project, settings = null) {
  const d = project && project.threadDefaults;
  if (!d || typeof d !== "object") return null;
  if (input.projectDefaults === false || input.automationId || input.memoryConsolidate) {
    return null;
  }
  const out = { ...d };
  if (
    !out.provider ||
    !isKnownProviderRef(out.provider, settings) ||
    !providerInstalledFor(project, out.provider, settings)
  ) {
    delete out.provider;
    delete out.model;
  }
  return out;
}

/** Sanitize ThreadInfo.baseBranch (#187). Empty/null clears to the repo default. */
function normalizeBaseBranch(value) {
  if (value == null) return null;
  const name = String(value).trim();
  if (!name) return null;
  if (name === "HEAD" || name.includes("..") || /[\s~^:?*\[\\]/.test(name)) {
    throw new Error(`Invalid base branch: ${name}`);
  }
  return name;
}

/**
 * @param {import('./store').Store} store
 * @param {{ projectId: string, title: string, worktree?: boolean, automationId?: string | null, issueNumber?: number | null, provider?: string, model?: string | null, memoryConsolidate?: boolean, baseBranch?: string | null }} input
 * `worktree` is only consumed by the IPC layer (threads:create), which calls
 * setupWorktree after this returns; the service itself stays fs-free.
 * `automationId` tags threads minted by an automation so runAutomation can
 * retain only the last N (issue #134). Absent / falsy on hand-made threads.
 * `issueNumber` is the planboard issue this thread was started from (#420).
 * `provider`/`model` override settings.defaultProvider/defaultModel (#711).
 * `memoryConsolidate` tags the sleep-time memory pass (issue #722).
 * `baseBranch` is the optional stacked merge/PR base (#187).
 */
function normalizeBaseBranch(value) {
  if (value == null) return null;
  const name = String(value).trim();
  if (!name) return null;
  if (name === "HEAD" || name.includes("..") || /[\s~^:?*\[\\]/.test(name)) {
    throw new Error(`Invalid base branch: ${name}`);
  }
  return name;
}

function createThread(store, input) {
  const project = store.getProject(input.projectId);
  if (!project) {
    throw new Error(`Unknown project: ${input.projectId}`);
  }
  // Multi-repo task (#263): join the group of the thread extended from.
  const groupSource =
    input.taskGroupFrom != null ? store.getThread(input.taskGroupFrom) : null;
  if (input.taskGroupFrom != null) {
    if (!groupSource) throw new Error(`Unknown thread: ${input.taskGroupFrom}`);
    if (project.scratch === true) {
      throw new Error("Scratch has no repo to add to a multi-repo task");
    }
  }

  const settings =
    typeof store.getSettings === "function" ? store.getSettings() : null;
  const defaults = projectDefaultsFor(input, project, settings);
  const providerRefId = resolveNewThreadProvider(
    input,
    settings,
    defaults && defaults.provider,
  );
  // Per-CLI default account (#1859) for a bare provider. Forks, automations
  // and memory passes keep their own, under the same skips as project defaults.
  const { provider, instance: providerInstance } = resolveAccountRef(
    settings,
    providerRefId,
    !(input.projectDefaults === false || input.automationId || input.memoryConsolidate),
  );
  const entry = claudeModels.forThread(getProvider(provider), store, { provider, providerInstance, projectId: input.projectId });
  let model;
  if (
    defaults &&
    defaults.provider === providerRefId &&
    !Object.prototype.hasOwnProperty.call(input, "model")
  ) {
    try {
      model = normalizeModelForProvider(entry, defaults.model);
    } catch {
      model = null;
    }
  } else {
    model = resolveNewThreadModel(input, settings, providerRefId);
  }
  const reasoningEffort =
    defaults &&
    defaults.reasoningEffort &&
    honouredEfforts(entry, model).includes(defaults.reasoningEffort)
      ? defaults.reasoningEffort
      : null;
  const permissionMode =
    defaults && defaults.permissionMode
      ? snapPermissionModeForThread(entry, defaults.permissionMode, null)
      : "default";

  const now = Date.now();
  const thread = {
    id: randomUUID(),
    projectId: input.projectId,
    // Same title length convention as auto-rename from first prompt line.
    title: truncateThreadTitle(input.title || "New Thread"),
    branch: null,
    baseBranch: normalizeBaseBranch(input.baseBranch),
    prNumber: null,
    prUrl: null,
    prLinks: [],
    status: "idle",
    lastError: null,
    lastErrorKind: null,
    createdAt: now,
    updatedAt: now,
    runStartedAt: null,
    stoppedAt: null,
    archived: false,
    settledOverride: null,
    settledAt: null,
    prState: null,
    prMergeable: null,
    // Just-created is not unread: visit time matches creation.
    lastVisitedAt: now,
    pinnedAt: null,
    sortKey: null,
    snoozedUntil: null,
    snoozedAt: null,
    notes: "",
    messagePins: [],
    tags: [],
    verifyCommand: null,
    verify: null,
    issueNumber: require("./postmerge.js").normalizeIssueNumber(input.issueNumber),
    postMergeVerify: null,
    provider,
    ...(providerInstance ? { providerInstance } : {}),
    model,
    sessionId: null,
    permissionMode,
    reasoningEffort,
    ultracode: defaults?.ultracode === true && require("./providers.js").modelSupportsUltracode(entry, model),
    webSearch: false,
    fast: false,
    worktreePath: null,
    handoffFrom: null,
    automationId: input.automationId || null,
    queued: null,
    ask: input.ask === true,
    // #246: route the first turn. Explicit input wins; else the project's
    // Auto opt-in, under the same skips as project defaults.
    ...(normalizeRoute(input.route)
      ? { route: normalizeRoute(input.route) }
      : project.modelRouting &&
          project.modelRouting.auto === true &&
          input.projectDefaults !== false &&
          !input.automationId &&
          !input.memoryConsolidate &&
          input.ask !== true &&
          !Object.prototype.hasOwnProperty.call(input, "provider")
        ? { route: "auto" }
        : {}),
    ...(input.memoryConsolidate === true
      ? { memoryConsolidate: true }
      : {}),
    // Chat channel origin (#1718), e.g. { kind: "telegram", chatId }.
    ...(input.channel && input.channel.kind
      ? { channel: { kind: String(input.channel.kind), chatId: String(input.channel.chatId) } }
      : {}),
    ...(groupSource
      ? { taskGroupId: groupSource.taskGroupId || groupSource.id }
      : {}),
  };

  const threads = store.getThreads().slice();
  threads.push(thread);
  store.setThreads(threads);
  if (groupSource && !groupSource.taskGroupId) {
    store.updateThread(groupSource.id, { taskGroupId: groupSource.id });
  }
  store.setMessages(thread.id, []);
  store.setWorkLog(thread.id, []);
  store.save();
  return thread;
}

/**
 * "Last used" project defaults (#1501): when the project opts in, a pick
 * the user makes on a thread that has not run yet becomes the project's
 * default for the next new thread. Called from the IPC setters only, so
 * quota failover, pools and automations (which call setProvider too)
 * never count as a user pick. Returns true when the project changed.
 *
 * @param {import('./store').Store} store
 * @param {string} threadId
 * @returns {boolean}
 */
function recordLastUsedDefaults(store, threadId) {
  const thread = store.getThread(threadId);
  if (!thread || thread.sessionId || thread.orchWorker || thread.handoffFrom) {
    return false;
  }
  if (thread.automationId || thread.memoryConsolidate) return false;
  const project = store.getProject(thread.projectId);
  const d = project && project.threadDefaults;
  if (!d || d.lastUsed !== true) return false;
  if (store.getMessages(threadId).length > 0) return false;
  const { normalizeThreadDefaults } = require("./projectCommands.js");
  const next = normalizeThreadDefaults({
    lastUsed: true,
    provider: threadProviderRef(thread),
    model: thread.model,
    reasoningEffort: thread.reasoningEffort,
    ultracode: thread.ultracode === true,
    permissionMode: thread.permissionMode,
  });
  store.setProjects(
    store
      .getProjects()
      .map((p) => (p.id === project.id ? { ...p, threadDefaults: next } : p)),
  );
  store.save();
  return true;
}

/**
 * Pending first-turn route (#246): "auto", a tier, or null for manual.
 * A thread that already has a session cannot be routed.
 *
 * @param {import('./store').Store} store
 * @param {{ threadId: string, route: string | null }} input
 */
function setRoute(store, input) {
  const thread = store.getThread(input.threadId);
  if (!thread) throw new Error(`Unknown thread: ${input.threadId}`);
  const route = normalizeRoute(input.route);
  if (input.route != null && !route) {
    throw new Error(`Invalid route: ${input.route}`);
  }
  if (route && thread.sessionId) {
    throw new Error("Auto routing only applies before a thread's first turn");
  }
  if ((thread.route || null) === route) return decorateThread(store, thread);
  const updated = store.updateThread(input.threadId, { route });
  store.save();
  return decorateThread(store, updated || { ...thread, route });
}

/**
 * @param {import('./store').Store} store
 * @param {{ threadId: string, mode: string }} input
 */
function setPermissionMode(store, input) {
  const { threadId, mode } = input;
  if (!PERMISSION_MODES.has(mode)) {
    throw new Error(
      `Invalid permission mode: ${mode}. Expected one of: ${[...PERMISSION_MODES].join(", ")}`,
    );
  }
  const thread = store.getThread(threadId);
  if (!thread) {
    throw new Error(`Unknown thread: ${threadId}`);
  }
  if (!teachPermissionAllowed(mode, thread.teach)) {
    const level = (thread.teach && thread.teach.autonomy) || "hint";
    throw new Error(
      `Teach mode (${level}) does not allow permission mode ${mode}`,
    );
  }
  const entry = getProvider(thread.provider);
  const allowed = honouredPermissionModes(entry);
  if (!allowed.includes(mode)) {
    const providerName =
      (entry && entry.name) || thread.provider || "provider";
    throw new Error(
      `${providerName} does not support permission mode "${mode}"`,
    );
  }
  /** @type {Record<string, unknown>} */
  const patch = { permissionMode: mode };
  // Auto-approve toggles (#1721) travel with the mode they snap to. A bare
  // mode pick is "use this mode": it drops the matrix, except plan, which
  // the run leaves again on its own.
  if (Object.prototype.hasOwnProperty.call(input, "autoApprove")) {
    patch.autoApprove = normalizeAutoApprove(input.autoApprove);
  } else if (mode !== "plan" && thread.autoApprove) {
    patch.autoApprove = null;
  }
  // Leaving plan mode dismisses a persisted approval card (issue #707).
  // Switching the picker is "I don't want plan mode", not "approve this".
  if (mode !== "plan" && thread.pendingPlan) {
    patch.pendingPlan = null;
    if (!thread.pendingQuestion) patch.awaitingInput = false;
  }
  const updated = store.updateThread(threadId, patch);
  // Leaving plan mode hands the next turn to the act model (#1716).
  const switchNote =
    mode !== "plan" ? planActSwitchNote(entry, thread) : null;
  if (switchNote) {
    store.appendMessage(threadId, {
      id: randomUUID(),
      role: "event",
      text: switchNote,
      createdAt: Date.now(),
    });
  }
  store.save();
  const row = updated || { ...thread, ...patch };
  return decorateThread(store, row);
}

/**
 * Set the plan-mode model + effort (#1716). null model clears both. Only
 * providers that resume one session across models take it; others throw
 * rather than store a setting that would silently fork or never apply.
 *
 * @param {import('./store').Store} store
 * @param {{ threadId: string, model: string | null, effort?: string | null }} input
 */
function setPlanModel(store, input) {
  const { threadId } = input;
  const thread = store.getThread(threadId);
  if (!thread) throw new Error(`Unknown thread: ${threadId}`);
  const entry = claudeModels.forThread(getProvider(thread.provider), store, thread);
  /** @type {{ planModel: string | null, planReasoningEffort: string | null }} */
  const patch = { planModel: null, planReasoningEffort: null };
  if (input.model != null) {
    if (!entry || entry.supportsPlanModel !== true) {
      const providerName =
        (entry && entry.name) || thread.provider || "provider";
      throw new Error(`${providerName} cannot plan on a separate model`);
    }
    patch.planModel = normalizeModelForProvider(entry, input.model);
    if (!patch.planModel) throw new Error("Plan model must be a model id");
    if (input.effort != null) {
      const level = String(input.effort);
      if (!honouredEfforts(entry, patch.planModel).includes(level)) {
        throw new Error(
          `${entry.name} does not support reasoning effort "${level}"`,
        );
      }
      patch.planReasoningEffort = level;
    }
  }
  const updated = store.updateThread(threadId, patch);
  store.save();
  return decorateThread(store, updated || { ...thread, ...patch });
}

/**
 * Apply a saved AgentProfile (#262): provider, model, effort, permission
 * mode (snapped to what the provider honours), then stamp agentProfileId.
 * An unknown id throws before anything changes. Goes through the service
 * setters (not the IPC handlers, which clear the id on a manual pick).
 *
 * @param {import('./store').Store} store
 * @param {{ threadId: string, profileId: string }} input
 */
function applyAgentProfile(store, input) {
  const { threadId, profileId } = input || {};
  const thread = store.getThread(threadId);
  if (!thread) throw new Error(`Unknown thread: ${threadId}`);
  const profile = (store.getSettings().agentProfiles || []).find(
    (p) => p.id === profileId,
  );
  if (!profile) throw new Error("Unknown agent profile");
  setProvider(store, { threadId, provider: profile.provider, model: profile.model });
  const live = store.getThread(threadId);
  setReasoningEffort(store, {
    threadId,
    effort: honouredEfforts(getProvider(live.provider), live.model).includes(
      profile.reasoningEffort,
    )
      ? profile.reasoningEffort
      : null,
  });
  setUltracode(store, { threadId, ultracode: profile.ultracode === true });
  const mode = snapPermissionModeForThread(
    getProvider(live.provider),
    profile.permissionMode,
    live.teach,
  );
  if (mode !== store.getThread(threadId).permissionMode) {
    setPermissionMode(store, { threadId, mode });
  }
  // Plan model (#1716): set from the profile, or cleared when the profile
  // has none, so a picked profile is the whole model setup.
  const planEntry = getProvider(live.provider);
  const planModel =
    planEntry && planEntry.supportsPlanModel === true
      ? profile.planModel || null
      : null;
  if (planModel || store.getThread(threadId).planModel) {
    setPlanModel(store, {
      threadId,
      model: planModel,
      effort:
        planModel &&
        honouredEfforts(planEntry, planModel).includes(
          profile.planReasoningEffort,
        )
          ? profile.planReasoningEffort
          : null,
    });
  }
  // The profile's default cap becomes the thread's (#286); a profile with no
  // cap leaves the thread's own cap alone.
  const updated = store.updateThread(threadId, {
    agentProfileId: profile.id,
    ...budgetPatchFrom(profile),
    // The profile's toggles (#1721) replace the thread's; none clears them.
    ...(profile.autoApprove || store.getThread(threadId).autoApprove
      ? { autoApprove: profile.autoApprove || null }
      : {}),
  });
  store.save();
  return decorateThread(store, updated || store.getThread(threadId));
}

/**
 * Set reasoning effort for a thread. null always means "provider default".
 * Rejects levels the thread's provider does not honour so a setting that
 * would never reach the CLI cannot be stored.
 *
 * @param {import('./store').Store} store
 * @param {{ threadId: string, effort: string | null }} input
 */
function setReasoningEffort(store, input) {
  const { threadId, effort } = input;
  const thread = store.getThread(threadId);
  if (!thread) {
    throw new Error(`Unknown thread: ${threadId}`);
  }

  if (effort === null || effort === undefined) {
    const updated = store.updateThread(threadId, { reasoningEffort: null });
    store.save();
    return updated ? { ...updated } : { ...thread, reasoningEffort: null };
  }

  const level = String(effort);
  const entry = claudeModels.forThread(getProvider(thread.provider), store, thread);
  const allowed = honouredEfforts(entry, thread.model);
  if (!allowed.includes(level)) {
    const providerName =
      (entry && entry.name) || thread.provider || "provider";
    throw new Error(
      `${providerName} does not support reasoning effort "${level}"`,
    );
  }

  const updated = store.updateThread(threadId, { reasoningEffort: level });
  store.save();
  return updated ? { ...updated } : { ...thread, reasoningEffort: level };
}

/** Set the session mode without changing the saved normal effort. */
function setUltracode(store, input) {
  const thread = store.getThread(input.threadId);
  if (!thread) throw new Error(`Unknown thread: ${input.threadId}`);
  const enabled = input.ultracode === true;
  if (enabled && !require("./providers.js").modelSupportsUltracode(claudeModels.forThread(getProvider(thread.provider), store, thread), thread.model)) throw new Error("Ultracode requires an xhigh-capable Claude model");
  const updated = store.updateThread(thread.id, { ultracode: enabled });
  store.save();
  return { ...updated };
}

/**
 * Fast tier toggle (#1529). Like effort it is a preference: it survives
 * model and provider switches, and buildArgs only sends it for a model that
 * lists `fast`. `true` is rejected when no model of the provider has it.
 *
 * @param {import('./store').Store} store
 * @param {{ threadId: string, fast: boolean }} input
 */
function setFast(store, input) {
  const { threadId } = input;
  const enabled = input.fast === true;
  const thread = store.getThread(threadId);
  if (!thread) {
    throw new Error(`Unknown thread: ${threadId}`);
  }
  if (enabled) {
    const entry = claudeModels.forThread(getProvider(thread.provider), store, thread);
    if (!entry || !(entry.modelInfo || []).some((m) => m.fast)) {
      const providerName =
        (entry && entry.name) || thread.provider || "provider";
      throw new Error(`${providerName} has no fast tier`);
    }
  }
  const updated = store.updateThread(threadId, { fast: enabled });
  store.save();
  return updated ? { ...updated } : { ...thread, fast: enabled };
}

/**
 * Enable or disable Codex live web search (`codex exec --search`) for a
 * thread. `webSearch: false` is always allowed. `true` is rejected unless
 * the thread's provider advertises supportsSearch, so a setting that would
 * never reach the CLI cannot be stored.
 *
 * @param {import('./store').Store} store
 * @param {{ threadId: string, webSearch: boolean }} input
 */
function setWebSearch(store, input) {
  const { threadId } = input;
  const enabled = input.webSearch === true;
  const thread = store.getThread(threadId);
  if (!thread) {
    throw new Error(`Unknown thread: ${threadId}`);
  }

  if (enabled) {
    const entry = getProvider(thread.provider);
    if (!entry || entry.supportsSearch !== true) {
      const providerName =
        (entry && entry.name) || thread.provider || "provider";
      throw new Error(`${providerName} does not support web search`);
    }
  }

  const updated = store.updateThread(threadId, { webSearch: enabled });
  store.save();
  return updated ? { ...updated } : { ...thread, webSearch: enabled };
}

/**
 * Run the thread as a CLI custom agent (`--agent <name>`, #172). null means
 * the CLI's default agent. Rejected unless the provider advertises
 * supportsAgents; the name pattern guards argv that ssh/WSL wraps in a shell.
 *
 * @param {import('./store').Store} store
 * @param {{ threadId: string, agent: string | null }} input
 */
function setAgent(store, input) {
  const { threadId } = input;
  const thread = store.getThread(threadId);
  if (!thread) {
    throw new Error(`Unknown thread: ${threadId}`);
  }
  const agent = input.agent == null || input.agent === "" ? null : String(input.agent);
  if (agent !== null) {
    const entry = getProvider(thread.provider);
    if (!entry || entry.supportsAgents !== true) {
      const providerName =
        (entry && entry.name) || thread.provider || "provider";
      throw new Error(`${providerName} does not support custom agents`);
    }
    if (!require("./agents.js").AGENT_NAME_RE.test(agent)) {
      throw new Error(`Invalid agent name: ${agent}`);
    }
  }
  const updated = store.updateThread(threadId, { agent });
  store.save();
  return updated ? { ...updated } : { ...thread, agent };
}

/**
 * Fork / hand off: new thread in the source's project. Source is never modified.
 *
 * @param {import('./store').Store} store
 * @param {{ threadId: string, provider?: string, model?: string | null, worktree?: boolean, title?: string, leavePlan?: boolean, messageId?: string }} input
 * @returns {object}
 */
function forkThread(store, input) {
  const sourceId = input && input.threadId;
  const source = store.getThread(sourceId);
  if (!source) {
    throw new Error(`Unknown thread: ${sourceId}`);
  }

  const providerProvided = Object.prototype.hasOwnProperty.call(
    input,
    "provider",
  );
  const modelProvided = Object.prototype.hasOwnProperty.call(input, "model");

  // Refs (#453): a fork stays on the source's instance unless told otherwise.
  let nextProvider = source.provider;
  let nextInstance = source.providerInstance || null;
  if (providerProvided) {
    const id = String(input.provider || "");
    const settings =
      typeof store.getSettings === "function" ? store.getSettings() : null;
    if (!isKnownProviderRef(id, settings)) {
      throw new Error(`Unknown provider: ${input.provider}`);
    }
    ({ provider: nextProvider, instance: nextInstance } = parseProviderRef(id));
  }

  const providerChanging =
    providerProvided && String(nextProvider) !== String(source.provider);

  let nextModel = source.model;
  const nextEntry = claudeModels.forThread(getProvider(nextProvider), store, { ...source, provider: nextProvider, providerInstance: nextInstance });
  if (providerChanging) {
    // Same rule as setProvider: do not carry the old provider's model across
    // unless this call supplies one valid for the NEW provider.
    if (modelProvided) {
      nextModel = normalizeModelForProvider(nextEntry, input.model);
    } else {
      nextModel = null;
    }
  } else if (modelProvided) {
    nextModel = normalizeModelForProvider(nextEntry, input.model);
  }

  // Message-level fork (#158): resolve the cut before creating anything.
  let prefixMsgs = null;
  let beforeContextBoundary = false;
  if (input.messageId != null) {
    const msgs = store.getMessages(source.id);
    const at = msgs.findIndex((m) => m && m.id === input.messageId);
    if (at < 0) {
      throw new Error(`Unknown message: ${input.messageId}`);
    }
    const boundaryAt = source.contextBoundaryId
      ? msgs.findIndex((m) => m.id === source.contextBoundaryId) : -1;
    beforeContextBoundary = Boolean(source.contextBoundaryId) && (boundaryAt < 0 || at < boundaryAt);
    // Selecting an older visible message is deliberate retrieval. A cut in
    // the current conversation must not silently copy the earlier session.
    prefixMsgs = msgs.slice(boundaryAt >= 0 && at > boundaryAt ? boundaryAt + 1 : 0, at + 1);
  }

  const sourceTitle =
    source.title != null && String(source.title) !== ""
      ? String(source.title)
      : "New Thread";
  // createThread applies THREAD_TITLE_MAX. Ordinary forks keep one `Fork:`
  // prefix; an explicit title (workers) skips the prefix entirely.
  const created = createThread(store, {
    projectId: source.projectId,
    title: resolveOrdinaryForkTitle(input && input.title, sourceTitle),
    // Config comes from the source (or the worker pool), never the project.
    projectDefaults: false,
  });

  // createThread stamps lastVisitedAt = createdAt and handoffFrom null;
  // patch config + provenance. sessionId stays null (fresh session).
  const forkPatch = {
    provider: nextProvider,
    ...(nextInstance ? { providerInstance: nextInstance } : {}),
    model: nextModel,
    reasoningEffort: honouredEfforts(getProvider(nextProvider), nextModel).includes(source.reasoningEffort) ? source.reasoningEffort : null,
    ultracode: source.ultracode === true && require("./providers.js").modelSupportsUltracode(getProvider(nextProvider), nextModel),
    permissionMode: source.permissionMode,
    handoffFrom: source.id,
    sessionId: null,
    // A fork (and every orchestration worker) inherits the cap with fresh
    // counters (#286): fanning out never escapes it.
    ...budgetPatchFrom(source),
  };
  // Teach mode is a thread persona, not a session: forks (including
  // orchestrator workers on another provider) stay in teach mode.
  if (source.teach && source.teach.autonomy) {
    const reviewsPassed = Number(source.teach.reviewsPassed) || 0;
    forkPatch.teach = {
      autonomy: teachAutonomyFor(reviewsPassed),
      reviewsPassed,
    };
  }
  // Same rule as setProvider (issue #177): a mode the new provider cannot
  // honour must not be copied onto the fork. Teach-mode caps still win.
  forkPatch.permissionMode = snapPermissionModeForThread(
    nextEntry,
    // "Implement in a new thread" (#1501): the fork carries out an
    // approved plan, so it must not start still in plan mode.
    input.leavePlan === true && source.permissionMode === "plan"
      ? "default"
      : source.permissionMode,
    forkPatch.teach,
  );
  // Ask mode is the same: a fork of a read-only Q&A thread stays read-only
  // and must not grow a worktree (issue #392).
  if (source.ask === true) {
    forkPatch.ask = true;
  }
  // The profile's matrix follows the fork (#262) only while the profile
  // still exists and the fork stays on its provider.
  const profile = source.agentProfileId
    ? (store.getSettings().agentProfiles || []).find(
        (p) => p.id === source.agentProfileId,
      )
    : null;
  if (profile && parseProviderRef(profile.provider).provider === nextProvider) {
    forkPatch.agentProfileId = profile.id;
  }
  // Auto-approve toggles (#1721) follow the mode they were snapped with.
  if (source.autoApprove && nextProvider === source.provider) {
    forkPatch.autoApprove = source.autoApprove;
  }
  // Opt-in worktree for user-facing forks (issue #550 chips). Same guards
  // as forkWorkerThread: not an Ask thread, project can host a worktree.
  if (input.worktree === true) {
    const projectId = created.projectId ?? source.projectId;
    const project =
      typeof store.getProject === "function" && projectId != null
        ? store.getProject(projectId)
        : null;
    const sourceAsk = Boolean(source.ask) || Boolean(forkPatch.ask);
    if (!sourceAsk && canHostWorktree(project)) {
      forkPatch.pendingWorktree = true;
    }
  }
  // Copy the transcript up to and including messageId. Claude resumes a
  // forked CLI session cut at that message (forkSessionAt, one-shot); every
  // other case seeds a fresh session from the copied prefix (replayContext,
  // same as rewind).
  if (prefixMsgs) {
    store.setMessages(
      created.id,
      prefixMsgs.map((m) => ({ ...m, id: randomUUID() })),
    );
    const cut = prefixMsgs[prefixMsgs.length - 1].claudeUuid;
    // Claude stores sessions per cwd: a fork that gets its own worktree
    // cannot --resume the source's session, so it replays instead.
    if (
      cut &&
      !beforeContextBoundary &&
      !forkPatch.pendingWorktree &&
      source.sessionId &&
      source.provider === "claude" &&
      nextProvider === "claude" &&
      (source.providerInstance || null) === nextInstance
    ) {
      forkPatch.sessionId = source.sessionId;
      forkPatch.forkSessionAt = String(cut);
    } else {
      forkPatch.replayContext = true;
    }
  }
  const updated = store.updateThread(created.id, forkPatch);
  store.save();
  return updated ? { ...updated } : { ...created, ...forkPatch };
}

/**
 * Fork from a turn checkpoint (#252): a new thread whose worktree starts at
 * the checkpoint commit and whose transcript is cut at the turn that made it.
 * The start SHA rides leadSnapshotSha, which resolveWorktreeStart uses
 * exclusively, so the fork never silently starts from main instead.
 *
 * @param {import('./store').Store} store
 * @param {{ threadId: string, checkpointSha: string, provider?: string, model?: string | null }} input
 */
async function forkFromCheckpoint(store, input) {
  const { checkpointForkPoint } = require("./worktrees-checkpoints.js");
  const { checkpointSha, ...rest } = input;
  const point = await checkpointForkPoint({
    store,
    threadId: input.threadId,
    sha: checkpointSha,
  });
  const created = forkThread(store, {
    ...rest,
    messageId: point.messageId ?? undefined,
    worktree: true,
  });
  const source = store.getThread(input.threadId);
  const patch = {
    leadSnapshotSha: point.sha,
    leadSnapshotBranch: (source && source.branch) || null,
  };
  const updated = store.updateThread(created.id, patch);
  store.save();
  return updated ? { ...updated } : { ...created, ...patch };
}

/**
 * "Save plan to file" (#1501): write plan markdown into the thread's
 * checkout at docs/plans/<date>-<slug>.md. Never overwrites; a remote
 * (SSH) checkout is not on this disk and is refused.
 *
 * @param {import('./store').Store} store
 * @param {{ threadId: string, plan: string }} input
 * @returns {{ path: string }} repo-relative path written
 */
function savePlanFile(store, input) {
  const fs = require("node:fs");
  const path = require("node:path");
  const threadId = input && input.threadId;
  const thread = store.getThread(threadId);
  if (!thread) throw new Error(`Unknown thread: ${threadId}`);
  const plan = String((input && input.plan) || "").trim();
  if (!plan) throw new Error("The plan is empty");
  const project = store.getProject(thread.projectId);
  if (!project) throw new Error(`Unknown project for thread: ${threadId}`);
  if (project.remoteHost) {
    throw new Error("Saving a plan is not available for remote projects yet");
  }
  const cwd = thread.worktreePath || project.path;
  if (!cwd || !fs.existsSync(cwd)) {
    throw new Error("This thread has no checkout on disk yet");
  }
  const firstLine =
    plan.split(/\r?\n/).find((l) => l.trim()) || String(thread.title || "");
  const slug =
    firstLine
      .toLowerCase()
      .replace(/^#+\s*/, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/, "") || "plan";
  const d = new Date();
  const day = [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
  const rel = path.posix.join("docs", "plans", `${day}-${slug}.md`);
  const full = path.join(cwd, ...rel.split("/"));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  try {
    fs.writeFileSync(full, plan + "\n", { flag: "wx" });
  } catch (err) {
    if (err && err.code === "EEXIST") {
      throw new Error(`${rel} already exists; not overwriting it`);
    }
    throw err;
  }
  return { path: rel };
}

const PERMISSION_RANK = { plan: 0, default: 1, acceptEdits: 2, auto: 3, bypassPermissions: 4 };

/**
 * Privilege narrowing for agent-spawned workers (#1425): a worker's snapped
 * permission mode must not rank above its lead's. Snapping is what escalates
 * — a "default" lead on claude becomes bypassPermissions on grok or kimi.
 * The only override is `allowEscalation` on a pool alias, which the user sets
 * in Settings; no tool argument can grant it. User forks (forkThread) are not
 * gated: the user can set any mode on any thread anyway.
 *
 * ponytail: ignores Teach caps, which only ever lower the worker's mode.
 *
 * @param {{ id: string, provider?: string, permissionMode?: string }} lead
 * @param {string | null | undefined} providerRef - worker provider; null = lead's
 * @param {{ allowEscalation?: boolean } | null | undefined} poolEntry
 */
function assertWorkerNarrows(lead, providerRef, poolEntry) {
  if (poolEntry && poolEntry.allowEscalation === true) return;
  const provider = providerRef
    ? parseProviderRef(String(providerRef)).provider
    : lead.provider;
  const leadMode = snapPermissionMode(getProvider(lead.provider), lead.permissionMode);
  const workerMode = snapPermissionMode(getProvider(provider), lead.permissionMode);
  if ((PERMISSION_RANK[workerMode] ?? 4) <= (PERMISSION_RANK[leadMode] ?? 4)) return;
  const err = new Error(
    `A ${provider} worker would run in ${workerMode}, above its lead's ` +
      `${leadMode}; a worker cannot get more permissions than the thread that ` +
      `forks it. Pick a worker that honours ${leadMode}, or ask the user to ` +
      `raise this thread's permission mode or allow escalation on a pool alias ` +
      `in Settings.`,
  );
  /** @type {any} */ (err).code = "runtime_mode_escalation_denied";
  throw err;
}

/**
 * Fork a thread into an orchestration WORKER: flagged orchWorker (the runner
 * auto-archives it when its run lands, issue #14) and isolated in its own
 * worktree so N parallel workers never edit the same checkout (issue #30).
 * Lazy like threads:create — startRun materializes the worktree.
 *
 * Shared by orchServer's thread_fork tool and the runner's pendingFork
 * dispatch so the two definitions of "a worker" cannot drift apart. Starting
 * the run is the caller's job: services must not depend on the runner.
 * Worktree workers record the lead's committed HEAD (`leadSnapshotSha`)
 * at fork time so lazy materialization can start from that exact SHA
 * even if the lead advances (issue #948). That start ref is not
 * `baseBranch` (the merge/PR destination).
 *
 * @param {any} store
 * @param {{ threadId: string, provider?: string, model?: string | null, pool?: string, worktree?: boolean, title?: string, prompt?: string }} input
 * @param {(store: any, input: any) => any} [forkImpl] seam for tests
 * @returns {any} the new worker thread
 */
function forkWorkerThread(store, input, forkImpl = forkThread) {
  const {
    resolveSubagentPool,
    poolFromStore,
  } = require("./subagentPool");
  const resolved = resolveSubagentPool(poolFromStore(store), {
    pool: input.pool,
    provider: input.provider,
  });

  /** @type {{ threadId: string, provider?: string, model?: string | null, title?: string }} */
  const forkInput = { threadId: input.threadId };
  const workerTitle = resolveWorkerTitle(input);
  if (workerTitle) forkInput.title = workerTitle;
  if (resolved) {
    forkInput.provider = resolved.provider;
    if (resolved.fromPool) {
      forkInput.model = resolved.model;
    } else if (Object.prototype.hasOwnProperty.call(input, "model")) {
      forkInput.model = input.model;
    }
  } else if (input.provider != null) {
    forkInput.provider = input.provider;
    if (Object.prototype.hasOwnProperty.call(input, "model")) {
      forkInput.model = input.model;
    }
  } else if (Object.prototype.hasOwnProperty.call(input, "model")) {
    forkInput.model = input.model;
  }
  const source = store.getThread(input.threadId);
  if (source && input.userPicked !== true) {
    const poolEntry =
      resolved && resolved.fromPool
        ? poolFromStore(store).entries.find((e) => e.alias === resolved.alias)
        : null;
    assertWorkerNarrows(source, forkInput.provider, poolEntry);
  }
  const projectId = source ? source.projectId : null;
  const project =
    typeof store.getProject === "function" && projectId != null
      ? store.getProject(projectId)
      : null;
  // Ask workers stay in the checkout — a worktree would burn the isolation
  // Ask exists to avoid (issue #392).
  const sourceAsk = Boolean(source && source.ask);
  // #1402: ssh spawns every worker with `cd <remotePath>`, so a default fork
  // on a remote project would silently share one checkout with its siblings.
  // ponytail: refuse; remote worktree provisioning is a separate decision.
  if (input.worktree !== false && !sourceAsk && project && project.remoteHost) {
    throw new Error(
      `Remote (SSH) project ${project.remoteHost}:` +
        `${project.remotePath || project.path || ""} cannot give a worker its ` +
        "own worktree, so no worker was started. Pass worktree:false to run " +
        "it in that shared remote checkout on purpose; parallel workers there " +
        "edit the same files.",
    );
  }
  const wantsWorktree =
    input.worktree !== false && !sourceAsk && canHostWorktree(project);

  /** @type {{ sha: string, branch: string | null, dirty: boolean } | null} */
  let snapshot = null;
  if (wantsWorktree) {
    const { captureLeadSnapshot } = require("./worktrees.js");
    snapshot = captureLeadSnapshot(store, source);
  }

  const fork = forkImpl(store, forkInput);

  const patch = { orchWorker: true };
  if (resolved && resolved.fromPool && resolved.alias) {
    patch.poolAlias = resolved.alias;
  }
  if (wantsWorktree && snapshot) {
    patch.pendingWorktree = true;
    patch.leadSnapshotSha = snapshot.sha;
    patch.leadSnapshotBranch = snapshot.branch;
    if (snapshot.dirty) patch.leadSnapshotDirty = true;
  }
  const updated = store.updateThread(fork.id, patch);
  store.save();
  return updated ? { ...updated } : { ...fork, ...patch };
}

/**
 * #1396: a worker forked from a dirty lead starts without those edits. Say
 * so at fork time (thread_fork result, pendingFork event) instead of only in
 * the WorktreeControl tooltip. Null for a clean or worktree-less fork.
 *
 * @param {any} worker
 * @returns {string | null}
 */
function dirtySnapshotWarning(worker) {
  if (!worker || worker.leadSnapshotDirty !== true) return null;
  const sha = String(worker.leadSnapshotSha || "").slice(0, 8);
  return (
    `The worker starts from your committed HEAD ${sha}; your uncommitted ` +
    "edits are NOT in its worktree. Commit them and call " +
    "refresh_worker_snapshot once it is idle, or tell the worker what is missing."
  );
}

/**
 * Set thread provider and/or model. Does not bump updatedAt.
 *
 * Rejects unknown provider ids. Changing provider on a thread with a session
 * clears the session id (CLI sessions are not portable across harnesses), so
 * the next send starts a fresh session with the new CLI; the thread and its
 * transcript stay.
 * Model validation: every provider accepts a custom id. The published `models`
 * list is a picker snapshot, not an allowlist (`CUSTOM_MODEL_ID` / "accepts a
 * custom model for every provider"). Guards are trim, non-empty, and at most
 * 100 characters; a bad id fails at the CLI.
 *
 * @param {import('./store').Store} store
 * @param {{ threadId: string, provider?: string, model?: string | null }} input
 */
function setProvider(store, input) {
  const { threadId } = input;
  const thread = store.getThread(threadId);
  if (!thread) {
    throw new Error(`Unknown thread: ${threadId}`);
  }

  const providerProvided = Object.prototype.hasOwnProperty.call(
    input,
    "provider",
  );
  const modelProvided = Object.prototype.hasOwnProperty.call(input, "model");

  if (!providerProvided && !modelProvided) {
    return decorateThread(store, thread);
  }

  // input.provider is a ref: "claude" or "claude:<instanceId>" (#453). A
  // bare ref from the user's picker (useDefaultAccount) takes the default
  // account its row is labelled with (#1859); internal callers (failover,
  // profiles, routing) keep the exact ref, and automation/memory threads
  // never pick one up.
  const ref = providerProvided
    ? resolveAccountRef(
        store.getSettings(),
        input.provider,
        input.useDefaultAccount === true && !thread.automationId && !thread.memoryConsolidate,
      )
    : null;
  if (ref) {
    const generic = ref.provider === "generic";
    if (!generic && !isKnownProviderId(ref.provider)) {
      throw new Error(`Unknown provider: ${input.provider}`);
    }
    if (
      (ref.instance || generic) &&
      !findInstance(store.getSettings(), ref.provider, ref.instance)
    ) {
      throw new Error(`Unknown provider instance: ${input.provider}`);
    }
  }
  const nextProvider = ref ? ref.provider : thread.provider;

  const providerChanging =
    ref != null && ref.provider !== String(thread.provider);
  // Another instance is another config dir: same harness, different
  // account, so the session cannot follow but the model and effort can.
  const instanceChanging =
    ref != null && (ref.instance || null) !== (thread.providerInstance || null);

  /** @type {{ provider?: string, providerInstance?: string | null, model?: string | null, sessionId?: null, replayContext?: boolean, ultracode?: boolean, reasoningEffort?: null, webSearch?: boolean, planModel?: null, planReasoningEffort?: null }} */
  const patch = {};

  if ((providerChanging || instanceChanging) && thread.status === "working") {
    // The runner writes sessionId back when the turn ends, which would
    // resurrect the old CLI's session onto the new provider. Same rule as
    // deleteThread: wait the run out.
    throw new Error("Cannot switch provider while a run is active");
  }

  if ((providerChanging || instanceChanging) && thread.sessionId) {
    // The old CLI's session cannot be resumed by the new one, so drop it and
    // let the next send start fresh. The thread and its transcript stay.
    patch.sessionId = null;
  }
  if (ref) {
    patch.provider = ref.provider;
    if (ref.instance || thread.providerInstance) {
      patch.providerInstance = ref.instance || null;
    }
  }

  const nextEntry = claudeModels.forThread(getProvider(nextProvider), store, { ...thread, ...patch, provider: nextProvider });

  if (providerChanging) {
    // Do not carry the old provider's model into the new provider's argv.
    // Keep a model only when this call supplies one that is valid for the NEW provider.
    if (modelProvided) {
      patch.model = normalizeModelForProvider(nextEntry, input.model);
    } else {
      patch.model = null;
    }
    // Effort is a preference, not a model detail, so it survives the switch
    // when the new provider/model lists that level. It cannot survive onto a
    // model that does not list it: that level would never reach the CLI
    // while the picker kept displaying it (same rule as setReasoningEffort).
    const nextModel = Object.prototype.hasOwnProperty.call(patch, "model")
      ? patch.model
      : thread.model;
    const nextEfforts = honouredEfforts(nextEntry, nextModel);
    patch.reasoningEffort = nextEfforts.includes(thread.reasoningEffort)
      ? thread.reasoningEffort
      : null;
    // Same rule as effort: a search toggle that the new provider cannot
    // honour must not survive the switch (issue #174).
    patch.webSearch =
      nextEntry && nextEntry.supportsSearch === true
        ? thread.webSearch === true
        : false;
    // Agent names are per-CLI (.claude/agents vs .opencode/agent).
    patch.agent = null;
    // So are model ids: the plan model (#1716) cannot follow either.
    if (thread.planModel) {
      patch.planModel = null;
      patch.planReasoningEffort = null;
    }
    // Same rule as effort: a permission mode the new provider cannot honour
    // must not survive the switch (issue #177). Teach-mode caps still win.
    patch.permissionMode = snapPermissionModeForThread(
      nextEntry,
      thread.permissionMode,
      thread.teach,
    );
  } else if (modelProvided) {
    patch.model = normalizeModelForProvider(nextEntry, input.model);
    // Providers with sessionPinsModel (exec --json ignores -m) drop the
    // session so the next send is a fresh run with the chosen model
    // (#1020). Interactive Codex app-server does not: turn/start.model
    // overrides subsequent turns (live-verified 2026-09-10).
    if (
      thread.sessionId &&
      patch.model !== thread.model &&
      nextEntry &&
      nextEntry.sessionPinsModel === true
    ) {
      patch.sessionId = null;
    }
    const nextEfforts = honouredEfforts(nextEntry, patch.model);
    if (
      thread.reasoningEffort != null &&
      !nextEfforts.includes(thread.reasoningEffort)
    ) {
      patch.reasoningEffort = null;
    }
  }

  if (!require("./providers.js").modelSupportsUltracode(nextEntry, patch.model !== undefined ? patch.model : thread.model)) patch.ultracode = false;

  if (patch.sessionId === null) {
    // The new CLI (or re-pinned model) starts with no memory of this thread.
    // Replay its own retained tail on the next send, same as a rewind (#254),
    // or a switch mid-task (and quota failover) restarts blind (#1493).
    patch.replayContext = true;
  }

  const updated = store.updateThread(threadId, patch);
  store.save();
  const row = updated || { ...thread, ...patch };
  return decorateThread(store, row);
}

/**
 * @param {import('./store').Store} [_store]
 * @param {object} [opts] - forwarded to listProviders (which, env, …)
 * @returns {Promise<import('../src/shared/ipc').ProviderInfo[]>}
 */
async function listProvidersForApi(store, opts) {
  const already = catalogCliProbeStarted();
  // First callers (boot) must stay cheap: file caches only, kick CLI probes
  // in the background. A later list (model picker open) awaits the inflight
  // probe so OpenCode/Cursor notes can appear without a boot stall.
  const probing = probeCatalogCli(opts);
  if (already) {
    try {
      await probing;
    } catch {
      // Missing cache / failed local command = no warning.
    }
  }
  const base = listProviders(opts);
  const settings =
    store && typeof store.getSettings === "function" ? store.getSettings() : null;
  const contextThread = opts?.threadId && store?.getThread(opts.threadId);
  // Existing base-Claude threads stay on the CLI's original account even
  // after a named default is configured. Match forThread/launch capabilities.
  const originalClaudeAccount = contextThread?.provider === "claude" && !contextThread.providerInstance;
  const settingsIdentity = JSON.stringify([settings?.providerInstances, settings?.defaultAccounts, settings?.defaultProvider, settings?.providerModels]);
  // Base overlays (#1714) are the base row's own env, never a picker row.
  const instances = ((settings && settings.providerInstances) || []).filter(
    (inst) => !isBaseOverlay(inst),
  );
  // Each instance sits right after its base, so the picker groups them.
  /** @type {import('../src/shared/ipc').ProviderInfo[]} */
  const list = [];
  // Custom CLIs (#458) have no base row; they trail the first-class list.
  const generic = instances
    .filter((inst) => inst.provider === "generic")
    .map((inst) => genericProviderInfo(inst));
  for (const p of base) {
    const acct = originalClaudeAccount && p.id === "claude" ? null : defaultAccountFor(settings, p.id);
    const acctInst = acct ? findInstance(settings, p.id, acct) : null;
    list.push(acctInst ? { ...p, defaultAccount: acctInst.name } : p);
    for (const inst of instances) {
      if (inst.provider !== p.id) continue;
      if (inst.openaiCompatible) {
        list.push(openAiCompatProviderInfo(p, inst));
        continue;
      }
      list.push({
        ...p,
        id: providerRef(p.id, inst.id),
        name: instanceDisplayName(p.name, inst),
        baseProvider: p.id,
        instanceId: inst.id,
      });
    }
  }
  list.push(...generic);
  const prefs = (settings && settings.providerModels) || {};
  const discoveryOpts = { userDataPath: store?.filePath ? require("node:path").dirname(store.filePath) : undefined, ...opts, ...(originalClaudeAccount ? { useDefault: false } : {}) };
  const projectFallback = contextThread && claudeModels.projectFallback(store, contextThread, discoveryOpts);
  const wasStarted = new Map(list.filter((p) => (p.baseProvider || p.id) === "claude").map((p) => [p.id, claudeModels.started(settings, p.id, discoveryOpts)]));
  for (const p of list) {
    if ((p.baseProvider || p.id) === "claude" && p.available && !projectFallback) {
      const probing = claudeModels.refresh(settings, p.id, discoveryOpts).catch(() => null);
      // First list stays cheap. Opening the picker again waits for discovery.
      if (already || wasStarted.get(p.id)) await probing;
      const live = claudeModels.cachedProvider(p, settings, p.id, discoveryOpts);
      Object.assign(p, live);
      if (live !== p) delete p.catalogNote;
      const note = claudeModels.fallbackNote(settings, p.id, discoveryOpts);
      if (note) p.catalogNote = note;
    } else if ((p.baseProvider || p.id) === "claude" && projectFallback) {
      p.catalogNote = "This project's configuration uses the catalog. You can enter a custom model ID.";
    }
    if (prefs[p.id]) applyModelPrefs(p, prefs[p.id]);
    const auth = providerAuth.get(p.id);
    if (auth && p.available) p.auth = auth;
    const account = p.auth === "signedIn" ? providerAuth.account(p.id) : undefined;
    if (account) p.account = account;
  }
  const currentSettings = store?.getSettings();
  if (currentSettings && JSON.stringify([currentSettings.providerInstances, currentSettings.defaultAccounts, currentSettings.defaultProvider, currentSettings.providerModels]) !== settingsIdentity) {
    return listProvidersForApi(store, opts);
  }
  return list;
}

/**
 * Picker row for an OpenAI-compatible endpoint run through opencode (#1714).
 * opencode addresses its models as `<provider id>/<model id>`.
 * @param {import('../src/shared/ipc').ProviderInfo} opencode
 * @param {import('./providerInstances').ProviderInstance} inst
 * @returns {import('../src/shared/ipc').ProviderInfo}
 */
function openAiCompatProviderInfo(opencode, inst) {
  const oc = /** @type {import('./providerInstances').OpenAiCompat} */ (inst.openaiCompatible);
  const ids = oc.models.map((m) => `${inst.id}/${m}`);
  return {
    ...opencode,
    id: providerRef(opencode.id, inst.id),
    name: instanceDisplayName(opencode.name, inst),
    models: ids,
    modelInfo: ids.map((id, i) => ({
      id,
      label: oc.models[i],
      description: "",
      vendor: inst.name,
      ...(oc.models[i] === oc.defaultModel ? { recommended: true } : {}),
    })),
    efforts: [],
    baseProvider: opencode.id,
    instanceId: inst.id,
  };
}

/**
 * Custom ids join the list (#1714), then favourites move first, so the
 * composer picker and Settings show the same order. Mutates `p`.
 * @param {import('../src/shared/ipc').ProviderInfo} p
 * @param {{ favorites: string[], custom: string[] }} pref
 */
function applyModelPrefs(p, pref) {
  // Instance rows spread their base, so the arrays are shared: copy first.
  p.models = [...p.models];
  p.modelInfo = [...p.modelInfo];
  const resolved = (id) => p.modelAliases?.[id] || id;
  for (const id of pref.custom) {
    if (p.models.includes(resolved(id))) continue;
    p.models.push(id);
    p.modelInfo.push({ id, label: id, description: "Custom model", vendor: "" });
  }
  const fav = new Set(pref.favorites.map(resolved));
  if (fav.size === 0) return;
  // Marked here (not just sorted) so the composer picker can pull these
  // into its own cross-provider "Favorites" group (#1802).
  for (const info of p.modelInfo) {
    if (fav.has(info.id)) info.favorite = true;
  }
  const rank = (/** @type {string} */ id) => (fav.has(id) ? 0 : 1);
  // Array#sort is stable, so the catalog order holds within each group.
  p.models.sort((a, b) => rank(a) - rank(b));
  p.modelInfo.sort((a, b) => rank(a.id) - rank(b.id));
}

/**
 * Picker row for a custom CLI (#458). Capabilities are the honest floor:
 * no resume, models, efforts, search, steer or agents, and permission
 * modes only when the row maps full access to flags or speaks ACP.
 * @param {import('./providerInstances').ProviderInstance} inst
 * @returns {import('../src/shared/ipc').ProviderInfo}
 */
function genericProviderInfo(inst) {
  const command = inst.command || [];
  return {
    id: providerRef("generic", inst.id),
    name: instanceDisplayName("", inst),
    available: command.length > 0 && isBinAvailable(command[0]),
    supportsResume: false,
    models: [],
    modelInfo: [],
    efforts: [],
    supportsSearch: false,
    supportsSteer: false,
    supportsAgents: false,
    // ACP agents ask per tool call, so both modes mean something (#272).
    permissionModes:
      inst.transcript === "acp" || (inst.fullAccessArgs && inst.fullAccessArgs.length > 0)
        ? honouredPermissionModes(getProvider("generic"))
        : [],
    baseProvider: "generic",
    instanceId: inst.id,
    bestEffort: true,
  };
}

/**
 * Sign-in probe inputs for every named instance (#453). `userDataPath`
 * resolves an isolated-home instance's (#1808) computed CODEX_HOME /
 * CLAUDE_CONFIG_DIR, so the probe reads that instance's own home.
 * @param {import('./store').Store} store
 * @param {string} [userDataPath]
 * @returns {Array<{ ref: string, name?: string, provider: string, env: Record<string, string> }>}
 */
function instanceAuthProbes(store, userDataPath) {
  // Custom CLIs (#458) and OpenAI-compatible endpoints (#1714) have no
  // sign-in command to probe. A base overlay probes as its base (ref = id).
  const instances = (store.getSettings().providerInstances || []).filter(
    (inst) => inst.provider !== "generic" && !inst.openaiCompatible,
  );
  return instances.map((inst) => ({
    ref: isBaseOverlay(inst) ? inst.provider : providerRef(inst.provider, inst.id),
    name: inst.name,
    provider: inst.provider,
    env: instanceEnv(inst, undefined, userDataPath),
  }));
}

/**
 * Rename a thread. Metadata only: never bumps updatedAt (issue #139), so
 * the sidebar sort is unchanged.
 *
 * @param {import('./store').Store} store
 * @param {{ threadId: string, title: string }} input
 */
function renameThread(store, input) {
  const { threadId, title: raw } = input;
  const thread = store.getThread(threadId);
  if (!thread) {
    throw new Error(`Unknown thread: ${threadId}`);
  }
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) {
    throw new Error("Thread title cannot be empty");
  }
  const title = truncateThreadTitle(trimmed);
  const updated = store.updateThread(threadId, { title });
  store.save();
  return updated ? { ...updated } : { ...thread, title };
}

/**
 * Edit-and-resubmit (issue #254): truncate the thread to just before a past
 * USER message so the renderer can re-send an edited prompt via runs.start.
 * Starts no run. Usage / spend is never rewritten.
 *
 * @param {import('./store').Store} store
 * @param {{ threadId: string, messageId: string, prompt: string, restoreFiles?: boolean }} input
 * @param {{ isRunning?: (threadId: string) => boolean, cleanupRunArtifacts?: () => unknown, log?: (msg: string) => void }} [opts]
 * @returns {Promise<{ thread: object, droppedMessages: number, restoredSha: string | null }>}
 */
function cloneRewindValue(value) {
  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value));
  }
}

function clearRewindRestore(store, threadId) {
  if (!store || typeof store.clearRewindRestore !== "function") return;
  store.clearRewindRestore(threadId);
}

/**
 * Roll a committed rewind back from its restore handle (#1202).
 * @param {import('./store').Store} store
 * @param {string} threadId
 * @param {{ isRunning?: (threadId: string) => boolean, cleanupRunArtifacts?: () => unknown, log?: (msg: string) => void }} [opts]
 */
async function undoRewindThread(store, threadId, opts) {
  const thread = store.getThread(threadId);
  if (!thread) {
    throw new Error(`Unknown thread: ${threadId}`);
  }
  if (
    (opts && typeof opts.isRunning === "function" && opts.isRunning(threadId)) ||
    thread.status === "working"
  ) {
    throw new Error("Cannot rewind while a run is active");
  }
  const snap = store.getRewindRestore(threadId);
  if (!snap) {
    return { thread: { ...thread }, droppedMessages: 0, restoredSha: null };
  }
  if (
    snap.headSha &&
    thread.worktreePath &&
    siblingRunningSameCheckout(store, threadId, opts)
  ) {
    throw new Error(
      "Another thread is working in this checkout. Stop it before restoring files.",
    );
  }
  // #1788: same hold restoreCheckpoint takes — a message sent mid-undo must
  // not spawn into this worktree while it is being hard-reset back.
  const hold = (opts && opts.withRestoreHold) || ((_id, fn) => fn());
  let restoredSha = null;
  const next = await hold(threadId, async () => {
    store.applyRewindRestore(threadId, snap);
    store.clearRewindRestore(threadId);

    const live = store.getThread(threadId) || thread;
    if (snap.headSha && live.worktreePath) {
      // Original HEAD is no longer first-parent reachable after restoreFiles
      // reset, so listCheckpoints / restoreCheckpoint would reject it.
      const { gitTryAsync } = require("./worktrees.js");
      const reset = await gitTryAsync(live.worktreePath, [
        "reset",
        "--hard",
        snap.headSha,
      ]);
      if (reset && reset.ok) restoredSha = snap.headSha;
    }

    store.saveNow();
    return store.getThread(threadId) || live;
  });
  scheduleArtifactCleanup(opts);
  return { thread: { ...next }, droppedMessages: 0, restoredSha };
}

async function rewindThread(store, input, opts) {
  const threadId = input && input.threadId;
  if (input && input.undo === true) {
    return undoRewindThread(store, threadId, opts);
  }
  const messageId = input && input.messageId;
  const thread = store.getThread(threadId);
  if (!thread) {
    throw new Error(`Unknown thread: ${threadId}`);
  }
  if (
    (opts && typeof opts.isRunning === "function" && opts.isRunning(threadId)) ||
    thread.status === "working"
  ) {
    throw new Error("Cannot rewind while a run is active");
  }
  if (!String((input && input.prompt) ?? "").trim()) {
    throw new Error("Prompt cannot be empty");
  }
  // #1788: a hard reset onto a shared checkout (crew/orchestrator workers
  // sharing a worktree, or two non-worktree threads sharing the project
  // path) would race that other thread's own writes. Conversation-only
  // rewind (no restoreFiles) never touches disk, so it stays allowed.
  if (
    input.restoreFiles &&
    thread.worktreePath &&
    siblingRunningSameCheckout(store, threadId, opts)
  ) {
    throw new Error(
      "Another thread is working in this checkout. Stop it before restoring files.",
    );
  }

  const msgs = store.getMessages(threadId);
  const at = msgs.findIndex((m) => m && m.id === messageId);
  if (at < 0) {
    throw new Error(`Unknown message: ${messageId}`);
  }
  if (msgs[at].role !== "user") {
    throw new Error(`Not a user message: ${messageId}`);
  }

  // Capture before truncate: restoreFiles picks the newest checkpoint at or
  // before this message, not "turn N" (clean turns skip a number).
  const targetAt = Number(msgs[at].createdAt);
  let headSha = null;
  if (input.restoreFiles && thread.worktreePath) {
    const { gitTryAsync } = require("./worktrees.js");
    const head = await gitTryAsync(thread.worktreePath, [
      "rev-parse",
      "--verify",
      "HEAD",
    ]);
    if (head && head.ok) {
      const sha = String(head.stdout || "").trim();
      if (/^[0-9a-f]{7,40}$/i.test(sha)) headSha = sha;
    }
  }

  store.setRewindRestore(threadId, {
    messages: cloneRewindValue(msgs),
    workLog: cloneRewindValue(store.getWorkLog(threadId)),
    artifacts: cloneRewindValue(store.getRunArtifacts(threadId)),
    sessionId: thread.sessionId != null ? thread.sessionId : null,
    replayContext: thread.replayContext === true,
    contextBoundaryId: thread.contextBoundaryId || null,
    freshContextPending: thread.freshContextPending === true,
    status: thread.status,
    lastError: thread.lastError != null ? thread.lastError : null,
    lastErrorKind: thread.lastErrorKind != null ? thread.lastErrorKind : null,
    runStartedAt: thread.runStartedAt != null ? thread.runStartedAt : null,
    headSha,
    retainedCount: at,
  });

  const boundaryAt = thread.contextBoundaryId
    ? msgs.findIndex((m) => m.id === thread.contextBoundaryId) : -1;
  const selectsEarlierContext = Boolean(thread.contextBoundaryId) && (boundaryAt < 0 || at <= boundaryAt);
  const droppedMessages = store.truncateFromMessage(threadId, messageId);
  const updated = store.updateThread(threadId, {
    sessionId: null,
    replayContext: true,
    // An explicit edit of an older message selects that earlier prefix.
    // Ordinary rewinds inside the current conversation keep the divider.
    ...(selectsEarlierContext ? { contextBoundaryId: null, freshContextPending: false } : {}),
  });

  let restoredSha = null;
  if (input.restoreFiles && thread.worktreePath) {
    const { listCheckpoints, restoreCheckpoint } = require("./worktrees.js");
    const list = await listCheckpoints({ store, threadId });
    // Newest-first. Newest checkpoint whose commit time is at or before the
    // edited message is the files just before the user sent it.
    // ponytail: git %ct is 1s granularity, so a checkpoint written in the
    // same second the message was sent could sort on the wrong side of the
    // boundary. A real turn takes seconds; worst case is restoring one turn
    // later than intended.
    const match = Number.isFinite(targetAt)
      ? list.find((c) => c.at <= targetAt)
      : null;
    if (match) {
      await restoreCheckpoint({
        store,
        threadId,
        sha: match.sha,
        isRunning: opts && opts.isRunning,
        listActiveThreadIds: opts && opts.listActiveThreadIds,
        withRestoreHold: opts && opts.withRestoreHold,
        rewindConversation: false,
      });
      restoredSha = match.sha;
    }
  }

  // Worktree reset is already on disk. Debounced save() would leave a crash
  // in the 250ms window with files rewound and the old transcript resurrected.
  store.saveNow();
  scheduleArtifactCleanup(opts);
  const next = updated || store.getThread(threadId) || thread;
  return { thread: { ...next }, droppedMessages, restoredSha };
}

/**
 * deleteThread's worktree guard. Renderer and Git tab copy depend on this
 * exact wording. removeProject no longer shares it — it reclaims worktrees
 * instead of refusing.
 */
const THREAD_STILL_HAS_WORKTREE =
  "Thread still has a worktree. Merge or delete it in the Git tab first.";

/** Bounded restore window for manual deletion (#940). */
const TRASH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * @param {object | null | undefined} thread
 * @returns {boolean}
 */
function isTrashed(thread) {
  return Boolean(thread && Number.isFinite(thread.trashedAt));
}

/**
 * @param {object | null | undefined} thread
 * @param {number} now
 * @returns {boolean}
 */
function isTrashExpired(thread, now) {
  return isTrashed(thread) && thread.trashedAt + TRASH_TTL_MS <= now;
}

/**
 * @param {{ now?: number } | null | undefined} opts
 * @returns {number}
 */
function trashNow(opts) {
  return opts && Number.isFinite(opts.now) ? opts.now : Date.now();
}

/**
 * Manual deletion: hide the thread in Recently deleted for TRASH_TTL_MS.
 * Same active-run / worktree guards as deleteThread. Does not prune images
 * or run artifacts — restore still needs them. Programmatic callers that
 * must drop a thread immediately (create rollback, worker orphans, project
 * removal) keep using deleteThread / purgeThread.
 * @param {import('./store').Store} store
 * @param {{ threadId: string }} input
 * @param {{ isRunning?: (threadId: string) => boolean, getIosSimulator?: () => object | null, now?: number, log?: (msg: string) => void }} [opts]
 */
function trashThread(store, input, opts) {
  const { threadId } = input;
  const thread = store.getThread(threadId);
  if (!thread) {
    throw new Error(`Unknown thread: ${threadId}`);
  }
  if (opts && typeof opts.isRunning === "function" && opts.isRunning(threadId)) {
    throw new Error("Cannot delete thread while a run is active");
  }
  if (thread.worktreePath) {
    throw new Error(THREAD_STILL_HAS_WORKTREE);
  }
  if (isTrashed(thread)) {
    return {
      thread: { ...thread },
      expiresAt: thread.trashedAt + TRASH_TTL_MS,
    };
  }
  const now = trashNow(opts);
  const updated = store.updateThread(threadId, { trashedAt: now });
  store.saveNow();
  void scheduleSimulatorRelease(opts, "releaseThread", { threadId });
  // #1183: no shells left running for a deleted thread. Scrollback stays on
  // disk until the purge so a restore still shows it.
  terminal.killThread(threadId);
  const row = updated || { ...thread, trashedAt: now };
  return { thread: { ...row }, expiresAt: now + TRASH_TTL_MS };
}

/**
 * Restore a trashed thread to the same id and history. Does not start a
 * run, drain the queue, or fire an expired quota timer.
 * @param {import('./store').Store} store
 * @param {{ threadId: string }} input
 * @param {{ now?: number, cleanupRunArtifacts?: () => unknown, log?: (msg: string) => void }} [opts]
 */
function restoreThread(store, input, opts) {
  const { threadId } = input;
  const thread = store.getThread(threadId);
  if (!thread) {
    throw new Error(`Unknown thread: ${threadId}`);
  }
  const now = trashNow(opts);
  if (!isTrashed(thread)) {
    throw new Error("Thread is not in Recently deleted");
  }
  if (isTrashExpired(thread, now)) {
    purgeThread(store, threadId);
    store.saveNow();
    void scheduleImagePruneFromStore(store);
    scheduleArtifactCleanup(opts);
    throw new Error("Recently deleted window expired");
  }
  if (!store.getProject(thread.projectId)) {
    throw new Error("Cannot restore: project is no longer available");
  }
  const patch = { trashedAt: null };
  if (thread.status === "quota-wait") {
    patch.status = "idle";
    patch.quotaWaitUntil = null;
  }
  const updated = store.updateThread(threadId, patch);
  store.saveNow();
  const row = updated || { ...thread, ...patch };
  return decorateThread(store, row);
}

/**
 * Permanently delete a thread with its messages and work log.
 * Rejects while a run is active (when isRunning is provided) and when a
 * worktree is still attached.
 * @param {import('./store').Store} store
 * @param {{ threadId: string }} input
 * @param {{ isRunning?: (threadId: string) => boolean, getIosSimulator?: () => object | null, cleanupRunArtifacts?: () => unknown, log?: (msg: string) => void }} [opts]
 */
function deleteThread(store, input, opts) {
  const { threadId } = input;
  const thread = store.getThread(threadId);
  if (!thread) {
    throw new Error(`Unknown thread: ${threadId}`);
  }
  if (opts && typeof opts.isRunning === "function" && opts.isRunning(threadId)) {
    throw new Error("Cannot delete thread while a run is active");
  }
  if (thread.worktreePath) {
    throw new Error(THREAD_STILL_HAS_WORKTREE);
  }
  purgeThread(store, threadId);
  store.saveNow();
  void scheduleImagePruneFromStore(store);
  scheduleArtifactCleanup(opts);
  void scheduleSimulatorRelease(opts, "releaseThread", { threadId });
}

/**
 * Reclaim expired Recently deleted rows. Safe to call on boot and list.
 * @param {import('./store').Store} store
 * @param {{ now?: number, cleanupRunArtifacts?: () => unknown, log?: (msg: string) => void }} [opts]
 * @returns {number} number of threads purged
 */
function expireTrashedThreads(store, opts) {
  const now = trashNow(opts);
  const ids = store
    .getThreads()
    .filter((t) => isTrashExpired(t, now))
    .map((t) => t.id);
  if (ids.length === 0) return 0;
  for (const id of ids) purgeThread(store, id);
  store.saveNow();
  void scheduleImagePruneFromStore(store);
  scheduleArtifactCleanup(opts);
  return ids.length;
}

/**
 * Unexpired Recently deleted rows, newest first.
 * @param {import('./store').Store} store
 * @param {{ now?: number }} [opts]
 */
function listTrashed(store, opts) {
  const now = trashNow(opts);
  /** @type {object[]} */
  const out = [];
  for (const t of store.getThreads()) {
    if (!isTrashed(t) || isTrashExpired(t, now)) continue;
    const project = store.getProject(t.projectId);
    out.push({
      id: t.id,
      title: t.title,
      projectId: t.projectId,
      projectSlug: project ? project.slug : null,
      projectMissing: !project,
      trashedAt: t.trashedAt,
      expiresAt: t.trashedAt + TRASH_TTL_MS,
    });
  }
  out.sort(
    (a, b) => b.trashedAt - a.trashedAt || String(a.id).localeCompare(String(b.id)),
  );
  return out;
}

/**
 * @param {import('./store').Store} store
 */
/**
 * Attach the computed sandbox badge. Always a new object so a store row
 * never grows a persisted `sandbox` field.
 * @param {import('./store').Store} store
 * @param {object} thread
 */
function decorateThread(store, thread, profiles = agentProfilesOf(store)) {
  if (!thread) return thread;
  const project = store.getProject(thread.projectId);
  const profile = thread.agentProfileId
    ? profiles.find((p) => p.id === thread.agentProfileId)
    : null;
  return {
    ...thread,
    ...(thread.mcpProposals ? { mcpProposals: thread.mcpProposals.map(require("./mcpProposals.js").publicProposal) } : {}),
    sandbox: resolveSandbox({
      provider: thread.provider,
      permissionMode: thread.permissionMode,
      project,
      // Seatbelt wraps follow the profile's matrix (#803).
      policy: (profile && profile.policy) || null,
    }),
  };
}

/** @param {import('./store').Store} store */
function agentProfilesOf(store) {
  return typeof store.getSettings === "function"
    ? store.getSettings().agentProfiles || []
    : [];
}

/**
 * listThreads cache, keyed per store (WeakMap so a discarded store — tests
 * create plenty — never leaks). See listThreads for the invariants.
 * @type {WeakMap<import('./store').Store, { threads: object[], projects: object[], policyKey: string, value: object[], rows: Map<object, object> }>}
 */
const listThreadsCache = new WeakMap();

/**
 * Sidebar row: drop detail-only fields (#1385). The renderer reads
 * hypotheses and suggestions from detail.thread only, and across every row
 * they were ~46% of each threads:changed push.
 * @param {object} row
 */
function listRow(row) {
  // lastActivity is threads:summaries-only; keep it off the full-list push.
  // nextPromptSuggestion (#1806) is read by the open thread's Composer from
  // detail.thread only, same as recap.
  const {
    hypotheses,
    suggestions,
    mcpProposals,
    lastActivity,
    recap,
    nextPromptSuggestion,
    ...rest
  } = row;
  return rest;
}

function listThreads(store) {
  const threads = store.getThreads();
  const projects = store.getProjects();
  // pushThreadsChanged fires on every work-log step during a run, but
  // work-log appends never touch the threads/projects arrays — both are
  // replaced (never mutated in place) on any real change. Key the cache on
  // those identities so no-op ticks skip the whole decorate+serialize, and
  // reuse decorated rows keyed on the thread object so an updateThread that
  // only patched one row skips re-decorating the rest. Row identity does
  // not survive IPC; the renderer restores it in reconcileThreadList.
  // Settings are re-normalized per read, so key the badge's inputs (#803:
  // profile policies decide Seatbelt) by value, not identity.
  const profiles = agentProfilesOf(store);
  const policyKey = JSON.stringify(profiles.map((p) => [p.id, p.policy || null]));
  const cache = listThreadsCache.get(store);
  if (
    cache &&
    cache.threads === threads &&
    cache.projects === projects &&
    cache.policyKey === policyKey
  ) {
    return cache.value;
  }
  const prevRows = cache && cache.policyKey === policyKey ? cache.rows : null;
  /** @type {Map<object, object>} */
  const rows = new Map();
  /** @type {object[]} */
  const value = [];
  for (const t of threads) {
    // Sleep-time consolidation is a system job (issue #722): keep the
    // runner thread, but never show it in the sidebar.
    if (t && t.memoryConsolidate === true) continue;
    if (isTrashed(t)) continue;
    const prev = prevRows && prevRows.get(t);
    if (prev) {
      rows.set(t, prev);
      value.push(prev);
      continue;
    }
    const decorated = listRow(decorateThread(store, t, profiles));
    rows.set(t, decorated);
    value.push(decorated);
  }
  listThreadsCache.set(store, { threads, projects, policyKey, value, rows });
  return value;
}

/**
 * Per-thread summaries for the Agents tab team view (threads:summaries).
 * lastActivity is the first line of the thread's last assistant message,
 * capped at 200 characters (null when the thread has none). orchWorker and
 * projectId ride along so AgentsPanel can tell a true worker from an
 * ordinary fork. Cheap: store only.
 *
 * Optional input scopes the walk BEFORE any message read (#1398): projectId
 * keeps one project's rows, threadIds keeps exact ids. Omitted = all rows.
 *
 * Never reads a shard (#1475): in-memory transcripts are read (and restamped)
 * directly; otherwise the row's persisted lastActivity is used. Rows with no
 * snippet yet return null now and are backfilled async for the next poll.
 * @param {import('./store').Store} store
 * @param {{ projectId?: string, threadIds?: string[] }} [input]
 */
function threadSummaries(store, input) {
  const projectId = input && typeof input.projectId === "string" ? input.projectId : null;
  const ids = input && Array.isArray(input.threadIds) ? new Set(input.threadIds) : null;
  /** @type {string[]} */
  const unknown = [];
  const rows = store
    .getThreads()
    .filter(
      (t) =>
        !(t && t.memoryConsolidate === true) &&
        !isTrashed(t) &&
        (!projectId || t.projectId === projectId) &&
        (!ids || ids.has(t.id)),
    )
    .map((t) => {
      let last = null;
      if (messagesInMemory(store, t.id)) last = stampLastActivity(store, t.id);
      else if (t.lastActivity !== undefined) last = t.lastActivity;
      else unknown.push(t.id);
      return {
        id: t.id,
        title: t.title,
        provider: t.provider,
        ...(t.providerInstance ? { providerInstance: t.providerInstance } : {}),
        status: t.status,
        handoffFrom: t.handoffFrom ?? null,
        orchWorker: t.orchWorker === true,
        projectId: t.projectId,
        runStartedAt: t.runStartedAt ?? null,
        stoppedAt: t.stoppedAt ?? null,
        awaitingInput: t.awaitingInput === true,
        stalledAt: t.stalledAt ?? null,
        lastActivity: last ? { text: last.text, at: last.at || t.updatedAt } : null,
      };
    });
  if (unknown.length) backfillLastActivity(store, unknown);
  return rows;
}

/**
 * Full-content search across titles and message text. Hidden rows and,
 * when given, ids outside threadIds (the sidebar's active filters) are
 * dropped before the result cap so they never crowd out a match (#1201).
 * @param {import('./store').Store} store
 * @param {{ query?: string, threadIds?: string[] }} [input]
 */
async function searchThreads(store, input) {
  const query =
    input && input.query != null ? String(input.query) : "";
  const ids =
    input && Array.isArray(input.threadIds) ? new Set(input.threadIds) : null;
  return store.searchThreads(query, {
    include: (t) =>
      t.memoryConsolidate !== true && !isTrashed(t) && (!ids || ids.has(t.id)),
  });
}

/**
 * Message-level search for the command palette (#1761): same scope rule
 * as searchThreads (hidden rows and out-of-scope ids dropped before the
 * cap), but returns individual message hits instead of thread rows.
 * @param {import('./store').Store} store
 * @param {{ query?: string, threadIds?: string[] }} [input]
 */
async function searchMessages(store, input) {
  const query =
    input && input.query != null ? String(input.query) : "";
  const ids =
    input && Array.isArray(input.threadIds) ? new Set(input.threadIds) : null;
  return store.searchMessages(query, {
    include: (t) =>
      t.memoryConsolidate !== true && !isTrashed(t) && (!ids || ids.has(t.id)),
  });
}

/**
 * Full thread detail for the renderer.
 *
 * Selecting a thread is visiting it: when markVisited is true (default), stamp
 * lastVisitedAt = Date.now() WITHOUT bumping updatedAt (visiting is not
 * activity; bumping would re-unread the thread and re-sort the sidebar).
 * Do not store.save() here: a visit stamp must not schedule a whole-store
 * rewrite (#636). markDirty lets the field ride the next real flush; the
 * exit hook covers quit. Hard crash: unread-dot is a click stale.
 *
 * Callers (audit before changing stamp rules):
 * - electron/ipc.js threads:get — user selection; markVisited true (default)
 * - electron/runner.js pushDetail — background stream refresh; MUST pass
 *   { markVisited: false } so a non-selected thread is never marked read
 * - electron tests — default or explicit depending on the case under test
 *
 * Messages are paged (#1786): by default only the newest page (see
 * store.getMessagesPage) ships over IPC, with `hasOlderMessages` /
 * `totalMessageCount` telling the renderer there is more to fetch via
 * threads:getOlderMessages. Pass `opts.limit: Infinity` for the full
 * transcript (export/report; internal callers that read the store directly
 * never go through this windowing at all).
 *
 * @param {import('./store').Store} store
 * @param {string} threadId
 * @param {object | null} [workflow]
 * @param {{ markVisited?: boolean, limit?: number, before?: string | null }} [opts]
 */
function getThreadDetail(store, threadId, workflow = null, opts) {
  const markVisited = !opts || opts.markVisited !== false;
  const thread = store.getThread(threadId);
  if (!thread || isTrashed(thread)) {
    throw new Error(`Unknown thread: ${threadId}`);
  }
  // Before the stamp below: "due" means idle since the PREVIOUS visit.
  const recap = markVisited ? dueRecap(store, thread) : null;
  if (markVisited) {
    // No updatedAt bump: visiting must not re-unread or re-sort the thread.
    store.updateThread(threadId, { lastVisitedAt: Date.now() });
    store.markDirty();
  }
  const current = store.getThread(threadId) || thread;
  const page = store.getMessagesPage(threadId, {
    limit: opts && opts.limit,
    before: opts && opts.before,
  });
  return {
    thread: decorateThread(store, current),
    messages: page.messages,
    hasOlderMessages: page.hasOlder,
    totalMessageCount: page.totalCount,
    workLog: store.getWorkLog(threadId).slice(),
    workflow: workflow ?? null,
    usage: store.getUsage(threadId) ?? null,
    artifacts: store.getRunArtifacts(threadId).slice(),
    // Live permission prompt (runner-ephemeral, never persisted).
    pendingPermission: (opts && opts.pendingPermission) || null,
    // Only on a user visit that should show it; background pushes omit it.
    ...(recap ? { recap } : {}),
  };
}

/**
 * Previous page of a thread's messages (#1786), for the renderer's
 * "load older" trigger. Same cursor rule as getThreadDetail's windowing:
 * the page ends just before `before` and holds at most `limit` messages.
 * @param {import('./store').Store} store
 * @param {string} threadId
 * @param {{ before: string, limit?: number }} input
 */
function getOlderMessages(store, threadId, input) {
  const thread = store.getThread(threadId);
  if (!thread || isTrashed(thread)) {
    throw new Error(`Unknown thread: ${threadId}`);
  }
  const page = store.getMessagesPage(threadId, {
    limit: input && input.limit,
    before: input && input.before,
  });
  return {
    messages: page.messages,
    hasOlderMessages: page.hasOlder,
    totalMessageCount: page.totalCount,
  };
}

module.exports = {
  savePlanFile,
  applyAgentProfile,
  normalizeBaseBranch,
  createThread,
  recordLastUsedDefaults,
  providerInstalledFor,
  setRoute,
  instanceAuthProbes,
  setPermissionMode,
  setPlanModel,
  setReasoningEffort,
  setWebSearch,
  setAgent,
  setFast,
  setUltracode,
  forkThread,
  forkFromCheckpoint,
  forkWorkerThread,
  dirtySnapshotWarning,
  assertWorkerNarrows,
  setProvider,
  listProvidersForApi,
  renameThread,
  clearRewindRestore,
  rewindThread,
  THREAD_STILL_HAS_WORKTREE,
  TRASH_TTL_MS,
  isTrashed,
  trashThread,
  restoreThread,
  deleteThread,
  expireTrashedThreads,
  listTrashed,
  decorateThread,
  listThreads,
  threadSummaries,
  searchThreads,
  searchMessages,
  getThreadDetail,
  getOlderMessages,
};
