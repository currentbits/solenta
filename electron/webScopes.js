"use strict";

/**
 * Solenta Web device scopes (#1530). Every IPC channel a paired device can
 * invoke needs one scope; the bridge checks it on the host before dispatch.
 *
 * Presets: Read only = [read]; Steer threads = [read, steer]; Full = [full].
 * Grants (files, git, terminal:observe, terminal:type, preview, settings)
 * stack on top of a preset. "full" satisfies everything; terminal:type
 * implies terminal:observe. A channel missing from this table needs "full",
 * so a new handler fails closed until someone classifies it.
 */

const fs = require("node:fs");
const path = require("node:path");

const SCOPES = Object.freeze([
  "read",
  "steer",
  "files",
  "git",
  "terminal:observe",
  "terminal:type",
  "preview",
  "settings",
  "full",
]);

const PRESETS = Object.freeze({
  read: Object.freeze(["read"]),
  steer: Object.freeze(["read", "steer"]),
  full: Object.freeze(["full"]),
});

const BY_SCOPE = {
  read: [
    "app:status",
    "stayAwake:status",
    "settings:get",
    "providers:list",
    "sourceControl:discover",
    "memory:search",
    "memory:recent",
    "memory:get",
    "memory:maintenance",
    "mcp:list",
    "mcp:catalog",
    "mcp:xcodeStatus",
    "skills:list",
    "skills:commands",
    "threads:listAgents",
    "skills:catalog",
    "harness:detectSources",
    "workflows:list",
    "automations:list",
    "automations:listRuns",
    "projects:list",
    "projects:discoverRecent",
    "projects:discoverHistory",
    "projects:resolveIcon",
    "projects:codeMap",
    "projects:lintAgentConfig",
    "projects:previewAgentConfig",
    "projects:fusionPlan",
    "spaces:list",
    "threads:list",
    "threads:summaries",
    "threads:crewTasks",
    "threads:crewIntegration",
    "threads:search",
    "threads:searchMessages",
    "threads:listCliSessions",
    "threads:get",
    "threads:peek",
    "threads:getOlderMessages",
    "threads:pendingApprovals",
    "threads:specArtifact",
    "threads:listTrashed",
    "activity:list",
    "governance:listAudit",
    "governance:verifyAudit",
    "hooks:list",
    "usage:byDay",
    "usage:providerLimits",
    "insights:failureModes",
    "fleet:evidence",
    "digest:list",
    "git:status",
    "git:listBranches",
    "git:diff",
    "mentions:gitChanges",
    "mentions:listCommits",
    "mentions:showCommit",
    "git:imageDiff",
    "git:reviewContext",
    "git:conflictContext",
    "git:prStatus",
    "git:prChecks",
    "git:mergeOptions",
    "git:listPrs",
    "git:prTemplate",
    "git:prCompletions",
    "git:prDetail",
    "git:prDiff",
    "git:prViewed",
    "git:prStack",
    "git:listCheckpoints",
    "git:syncInfo",
    "git:repoInfo",
    "git:gcScan",
    "git:runStats",
    "git:turnDiff",
    "git:conflictForecast",
    "mergeQueue:listLanes",
    "issues:fetch",
    "issues:list",
    "issues:listOpenForMention",
    "issues:listDiscussionsForMention",
    "issues:detailForMention",
    "issues:discussionDetailForMention",
    "files:list",
    "files:search",
    "files:resolve",
    "files:tree",
    "files:read",
    "files:image",
    "attachments:readImage",
    "servers:list",
    "shell:editors",
    "devserver:scripts",
    "devserver:status",
    "preview:info",
    "preview:screenshot",
    "preview:originalScreenshot",
    "preview:snapshot",
    "preview:diagnostics",
    "preview:webmcpTools",
    "speech:status",
  ],
  steer: [
    "app:feedback",
    "projects:ensureScratch",
    "threads:importCliSession",
    "threads:create",
    "threads:savePlan",
    "threads:fork",
    "threads:rewind",
    "threads:respondPermission",
    "threads:restartAgentSession",
    "threads:freshAgentContext",
    "threads:clearQuestion",
    "threads:setArchived",
    "threads:setSettled",
    "threads:setPinned",
    "threads:setSortKey",
    "threads:setQueued",
    "threads:setSnoozed",
    "threads:setTags",
    "threads:setThreadProject",
    "threads:setMuted",
    "threads:setEjected",
    "threads:setCrossThreadInbound",
    "threads:setBrowserAccess",
    "threads:setQuotaWaitAutoResume",
    "threads:setPrWatch",
    "threads:linkPullRequest",
    "threads:setNotes",
    "threads:setMessagePins",
    "threads:setBaseBranch",
    "threads:setPendingWorktree",
    "threads:refreshWorkerSnapshot",
    "threads:resolveSuggestion",
    "threads:setFeltEstimate",
    "threads:setBudget",
    "threads:startSpec",
    "threads:stopSpec",
    "threads:reviewSpec",
    "threads:dispatchSpec",
    "threads:convergeSpec",
    "threads:startTeach",
    "threads:stopTeach",
    "threads:requestTeachReview",
    "threads:startAsk",
    "threads:stopAsk",
    "threads:btw",
    "threads:dismissBtw",
    "threads:promoteBtw",
    "threads:rename",
    "threads:regenerateTitle",
    "threads:setGoal",
    "threads:setProvider",
    "threads:setReasoningEffort",
    "threads:setPlanModel",
    "threads:setFast",
    "threads:setUltracode",
    "threads:setRoute",
    "threads:setWebSearch",
    "threads:setAgent",
    "threads:runVerify",
    // A host-side fetch of any URL (LAN included) is steer, not read.
    "mentions:fetchUrl",
    "mentions:runProblems",
    "mentions:cancelProblems",
    "threads:delete",
    "threads:restore",
    "digest:markSeen",
    "runs:distill",
    "runs:distillMemory",
    "runs:start",
    "runs:steer",
    "runs:sendQueued",
    "runs:startWorkflow",
    "runs:retryWorkflowAgent",
    "runs:stop",
    "runs:stopAll",
    "runs:resumeQuotaWait",
    "runs:resumeCrew",
    "git:setReviewAccepted",
    "git:suggestCommitMessage",
    "git:suggestPrText",
    "attachments:saveImage",
    "attachments:saveFile",
    "attachments:saveFolder",
    "speech:start",
    "speech:write",
    "speech:stop",
    "speech:cancel",
  ],
  files: [
    "projects:writeAgentConfig",
    "projects:fusionSync",
    "workflows:exportToRepo",
    "threads:exportReport",
    "threads:exportReportMarkdown",
  ],
  git: [
    "git:setupWorktree",
    "git:commit",
    "git:revertFile",
    "git:revertHunk",
    "git:mergeWorktree",
    "git:integrateWorker",
    "git:removeWorktree",
    "git:push",
    "git:publish",
    "git:createPr",
    "projects:moveConfigToRepo",
    "git:prMerge",
    "git:checkoutPr",
    "git:prEdit",
    "git:prComment",
    "git:prRequestChanges",
    "git:prClose",
    "git:prReady",
    "git:prMergeAt",
    "git:prUpdateBranch",
    "git:prCommentEdit",
    "git:prReaction",
    "git:prMarkViewed",
    "git:prRebaseStack",
    "git:prMergeStack",
    "git:prRevert",
    "git:restoreCheckpoint",
    "git:fetch",
    "git:pull",
    "git:gcClean",
    "mergeQueue:claimLane",
    "mergeQueue:previewLane",
    "mergeQueue:restorePreview",
    "mergeQueue:recycleWedgedLanes",
    "mergeQueue:heartbeatLane",
    "mergeQueue:setSpotlight",
    "mergeQueue:spotlightLane",
    "issues:setPlanStatus",
    "issues:create",
  ],
  "terminal:observe": [
    "terminal:read",
    "terminal:list",
    "terminal:isBusy",
    "mentions:terminalTail",
  ],
  "terminal:type": [
    "terminal:open",
    "terminal:write",
    "terminal:resize",
    "terminal:close",
    "terminal:signIn",
    // Both run an arbitrary shell command, same as typing one.
    "threads:runCommand",
    "threads:setVerifyCommand",
  ],
  preview: [
    "preview:bind",
    "preview:unbind",
    "preview:navigate",
    "preview:reload",
    "preview:goBack",
    "preview:goForward",
    "preview:click",
    "preview:type",
    "preview:webmcpInvoke",
    "preview:webmcpCancel",
    "preview:viewport",
    // Inspect reads the guest DOM the user points at (#1193).
    "preview:inspect",
    "preview:cancelInspect",
    // Mute a thread's browser tab from the sidebar speaker icon (#1807).
    "preview:setAudioMuted",
    "preview:annotations",
    "devserver:start",
    "devserver:stop",
  ],
  settings: [
    "providers:fetchModels",
    "providers:detectLocal",
    "settings:set",
    "settings:testWebhook",
    "settings:channelStatus",
    "settings:connectChannel",
    "settings:disconnectChannel",
    "memory:store",
    "memory:update",
    "memory:remove",
    "memory:resolve",
    "memory:renameScope",
    "mcp:remove",
    "mcp:setEnabled",
    "mcp:previewImport",
    "mcp:discardImport",
    "mcp:oauthCancel",
    "mcp:oauthDisconnect",
    "mcp:setToolRule",
    "pairing:list",
    "skills:add",
    "skills:remove",
    "skills:sync",
    "skills:previewImport",
    "skills:installImport",
    "skills:discardImport",
    "harness:previewImport",
    "harness:installImport",
    "harness:discardImport",
    "workflows:save",
    "workflows:remove",
    "automations:add",
    "automations:update",
    "automations:remove",
    "automations:runNow",
    "automations:trustFile",
    "projects:add",
    "projects:create",
    "projects:clone",
    "projects:cancelClone",
    "projects:update",
    "projects:remove",
    "spaces:add",
    "spaces:update",
    "spaces:remove",
    "fs:browse",
    "vibeKanban:preview",
    "vibeKanban:import",
    "vibeKanban:export",
    "speech:download",
    "speech:chooseModelFolder",
    "speech:resetModelLocation",
  ],
  // Listed so the coverage test sees them classified; unlisted means full too.
  full: [
    "app:claimStarPrompt",
    // mcp:save registers a command to spawn; pairing:* mints or approves tokens.
    "mcp:save",
    "mcp:installImport",
    "mcp:resolveProposal",
    "mcp:pairXcode",
    // Opens the host's browser and listens on a host loopback port.
    "mcp:oauthConnect",
    // Starts a trusted stdio server on the host to read its tool list.
    "mcp:listTools",
    "pairing:create",
    "pairing:revoke",
    "pairing:approve",
    "pairing:reject",
    "pairing:setPublic",
    "pairing:listConsents",
    "pairing:approveConsent",
    "pairing:denyConsent",
    // Enrollment and revocation require full owner access; server switches
    // and direct reusable-token issuance also enforce desktop transport.
    "app:cloudStatus",
    "app:cloudLogin",
    "app:cloudLogout",
    "app:cloudComputers",
    "app:cloudLink",
    "app:cloudUnlink",
    "app:cloudConnect",
    "web:status",
    "web:setEnabled",
    "web:addDevice",
    "web:createEnrollment",
    "web:enrollmentStatus",
    "web:revokeDevice",
    "web:setTailscale",
    "threads:purge",
    // Bypass mode would let a steer device skip the terminal/files/git grants.
    "threads:setPermissionMode",
    // Applies a profile's permission mode too (#262).
    "threads:applyAgentProfile",
    // A secret lands in the agent's run env (#1531); host or full devices only.
    "threads:answerSecret",
    "app:checkUpdate",
    "app:downloadUpdate",
    "app:applyUpdate",
    "app:openRemoteConnection",
    "app:forgetRemoteConnection",
    "app:installRemoteSolenta",
    "app:manageRemoteServer",
    "app:setSidebarHosts",
    "app:answerSshPrompt",
    // Diagnostics zip (#1723): host logs + native save dialog; desktop only.
    "app:diagnosticsPreview",
    "app:exportDiagnostics",
    // Teleport (#1702): writes git refs, worktrees and the Claude home on
    // this host, or hands over a whole thread. The other Solenta uses the
    // owner's full token.
    "threads:teleportIn",
    "threads:teleportOut",
    "threads:teleport",
    "threads:teleportBack",
    // Crew relay (#1821): the lead's computer, on the owner's full token.
    "threads:setCrewRelay",
    "threads:crewReply",
    // Linked computers (#1832): tokens for other Solentas; owner only.
    "app:listPeers",
    "app:linkPeer",
    "app:unlinkPeer",
    // Host-side effects: open apps, read arbitrary host paths, capture windows.
    "shell:reveal",
    "shell:openPath",
    "shell:openIn",
    "attachments:fromPaths",
    "attachments:listWindows",
    "attachments:captureWindow",
    "attachments:captureWindowText",
    // Hook commands (#1724) run on the host; desktop-only in ipc-hooks.js.
    "hooks:approve",
    "hooks:test",
    // Native dialogs on the host.
    "projects:pickDirectory",
    "projects:pickIcon",
    "projects:addViaDialog",
    "attachments:pick",
    "mcp:pickImport",
    "skills:pickImport",
    "vibeKanban:pickDataDir",
  ],
};

/** @type {Map<string, string>} */
const CHANNEL_SCOPE = new Map();
for (const [scope, channels] of Object.entries(BY_SCOPE)) {
  for (const ch of channels) CHANNEL_SCOPE.set(ch, scope);
}

/** Push channels that are not plain read. Everything else needs read. */
const PUSH_SCOPE = new Map([["terminal:data", "terminal:observe"], ["crew:call", "full"]]);

function scopeForChannel(channel) {
  return CHANNEL_SCOPE.get(channel) || "full";
}

/** Unknown names drop out; read is always on. Empty/non-array → read only. */
function sanitizeScopes(input) {
  const set = new Set(["read"]);
  if (Array.isArray(input)) {
    for (const s of input) if (SCOPES.includes(s)) set.add(s);
  }
  if (set.has("full")) return ["full"];
  return SCOPES.filter((s) => set.has(s));
}

/**
 * @param {readonly string[] | null | undefined} scopes
 * @param {string} need
 */
function allows(scopes, need) {
  if (need === "read") return true;
  if (!Array.isArray(scopes)) return false;
  if (scopes.includes("full")) return true;
  if (need === "terminal:observe" && scopes.includes("terminal:type")) return true;
  return scopes.includes(need);
}

/** Enrollment can delegate fewer capabilities, never more than its grant. */
function narrowScopes(granted, requested) {
  if (requested === undefined) return sanitizeScopes(granted);
  if (!Array.isArray(requested) || requested.length > SCOPES.length || requested.some(scope => !SCOPES.includes(scope))) throw new Error("Enrollment scopes are invalid.");
  const scopes = sanitizeScopes(requested);
  if (scopes.some(scope => !allows(granted, scope))) throw new Error("Enrollment cannot grant that access.");
  return scopes;
}

function realOrNull(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
}

function within(file, root) {
  return file === root || file.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
}

/**
 * readImage takes any absolute path. Short of full, only serve images under
 * Solenta's attachments, its worktrees, or a known project checkout.
 */
function imagePathAllowed(ctx, input) {
  const file = realOrNull(String((input && input.path) || ""));
  if (!file) return false;
  const roots = [];
  if (ctx && ctx.userDataPath) {
    roots.push(path.join(ctx.userDataPath, "attachments"), path.join(ctx.userDataPath, "worktrees"));
  }
  if (ctx && ctx.worktreeBase) roots.push(ctx.worktreeBase);
  const projects = ctx && ctx.store && typeof ctx.store.getProjects === "function" ? ctx.store.getProjects() || [] : [];
  for (const p of projects) if (p && p.path) roots.push(p.path);
  return roots.some((r) => {
    const real = realOrNull(r);
    return real != null && within(file, real);
  });
}

/** Per-channel argument checks for devices without full access. */
const ARG_GUARDS = new Map([["attachments:readImage", imagePathAllowed]]);

/** @returns {boolean} false → refuse the call */
function argsAllowed(scopes, channel, ctx, args) {
  const guard = ARG_GUARDS.get(channel);
  if (!guard || allows(scopes, "full")) return true;
  return guard(ctx, args[0]);
}

module.exports = {
  narrowScopes,
  argsAllowed,
  SCOPES,
  PRESETS,
  BY_SCOPE,
  PUSH_SCOPE,
  scopeForChannel,
  sanitizeScopes,
  allows,
};
