"use strict";

const services = require("./services.js");
const cliSessions = require("./cli-sessions.js");
const teleport = require("./teleport.js");
const { crewIntegration } = require("./crewIntegration.js");
const { retireAgent, runRetention } = require("./ipc-shared.js");

/**
 * Stop and teleport (#1817): stop the run, then wait for it to go idle.
 * Stopped turns never drain queued prompts (#1203), so those still travel.
 */
async function stopForTeleport(ctx, threadId, timeoutMs = 30_000) {
  const busy = () =>
    Boolean(ctx.runner && ctx.runner.isRunning(threadId)) ||
    (ctx.store.getThread(threadId) || {}).status === "working";
  if (!busy()) return;
  await ctx.runner.stopRun({ threadId });
  const until = Date.now() + timeoutMs;
  while (busy()) {
    if (Date.now() > until) throw new Error("The run did not stop within 30 seconds, so the thread stayed here.");
    await new Promise((r) => setTimeout(r, 200));
  }
}

/**
 * Shared get/peek payload. Selecting a thread (get) stamps lastVisitedAt;
 * peeking a sibling for the divergence compare must not (issue #393).
 * `opts` (issue #1786) pages the transcript: { limit?, before? }, same
 * cursor rule as threads:getOlderMessages. Omitted entirely, this returns
 * the newest default-sized page, not the whole history.
 */
function threadDetailFor(ctx, id, markVisited, opts) {
  const workflow =
    typeof ctx.runner.getActiveWorkflow === "function"
      ? ctx.runner.getActiveWorkflow(id)
      : null;
  let view = null;
  if (workflow && ctx.runner.toWorkflowView) {
    // Surface workflow for simulate (core) and orchestrated multi-phase runs.
    if (
      workflow.__orchestrated ||
      (!workflow.__real && !workflow.__claude && !workflow.__codex)
    ) {
      view = ctx.runner.toWorkflowView(workflow);
    }
  }
  return services.getThreadDetail(ctx.store, id, view, {
    markVisited,
    limit: opts && opts.limit,
    before: opts && opts.before,
    pendingPermission: ctx.runner.getPendingPermission
      ? ctx.runner.getPendingPermission(id)
      : null,
  });
}

/**
 * A manual provider / effort / permission pick leaves the applied profile
 * (#262): its matrix stops gating the thread. Returns the updated row.
 */
function leaveProfile(ctx, threadId, updated) {
  const t = ctx.store.getThread(threadId);
  if (!t || !t.agentProfileId) return updated;
  ctx.store.updateThread(threadId, { agentProfileId: null });
  ctx.store.save();
  return updated ? { ...updated, agentProfileId: null } : updated;
}

/** IPC_HANDLERS rows for threads:*; ipc.js spreads them in. */
module.exports = {
  "threads:list": async (ctx) => {
    services.expireTrashedThreads(ctx.store, {
      cleanupRunArtifacts: ctx.cleanupRunArtifacts,
      log: ctx.log,
    });
    return services.listThreads(ctx.store);
  },
  "threads:summaries": async (ctx, input) => {
    return services.threadSummaries(ctx.store, input || undefined);
  },
  "threads:crewTasks": async (ctx, input) => {
    return services.listCrewTasks(ctx.store, input || {});
  },
  "threads:crewIntegration": async (ctx, input) => {
    return crewIntegration(ctx.store, input || {});
  },
  "threads:search": async (ctx, input) => {
    return services.searchThreads(ctx.store, input || { query: "" });
  },
  "threads:searchMessages": async (ctx, input) => {
    return services.searchMessages(ctx.store, input || { query: "" });
  },
  "threads:listCliSessions": async (_ctx, input) => {
    if (input && input.provider === "claude") {
      return cliSessions.listClaudeSessions();
    }
    if (input && input.provider === "cursor") {
      return cliSessions.listCursorSessions();
    }
    if (input && input.provider === "opencode") {
      return cliSessions.listOpenCodeSessions();
    }
    if (input && input.provider === "grok") {
      return cliSessions.listGrokSessions();
    }
    if (input && input.provider === "kimi") {
      return cliSessions.listKimiSessions();
    }
    if (input && input.provider === "muse") {
      return cliSessions.listMuseSessions();
    }
    return cliSessions.listCodexSessions();
  },
  "threads:importCliSession": async (ctx, input) => {
    // Home is CODEX_HOME / GROK_HOME / CLAUDE_CONFIG_DIR / CURSOR_HOME /
    // OPENCODE_HOME / KIMI_CODE_HOME / XDG_DATA_HOME/muse on this process.
    // Ignore any renderer-supplied path.
    const args = {
      sessionId: input && input.sessionId,
      projectId: input && input.projectId,
    };
    let thread;
    if (input && input.provider === "claude") {
      thread = cliSessions.importClaudeSession(ctx.store, args);
    } else if (input && input.provider === "cursor") {
      thread = cliSessions.importCursorSession(ctx.store, args);
    } else if (input && input.provider === "opencode") {
      thread = cliSessions.importOpenCodeSession(ctx.store, args);
    } else if (input && input.provider === "grok") {
      thread = cliSessions.importGrokSession(ctx.store, args);
    } else if (input && input.provider === "kimi") {
      thread = cliSessions.importKimiSession(ctx.store, args);
    } else if (input && input.provider === "muse") {
      thread = cliSessions.importMuseSession(ctx.store, args);
    } else {
      thread = cliSessions.importCodexSession(ctx.store, args);
    }
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    // Re-import may have absorbed new turns. Push the open transcript
    // the same way reclaim does. Tests (and boot) may lack a runner.
    if (thread && thread.id) {
      try {
        ctx.broadcast(
          "thread:updated",
          threadDetailFor(ctx, thread.id, false),
        );
      } catch {
        // Sidebar list still refreshed.
      }
    }
    return thread;
  },
  // Teleport (#1702). In/Out run on the host that receives or gives up a
  // thread, invoked over its web API by the other Solenta; teleport and
  // teleportBack drive them from this desktop.
  "threads:teleportIn": async (ctx, payload) => {
    const got = await teleport.receiveThread(ctx.store, payload, {
      worktreeBase: ctx.worktreeBase,
      broadcast: ctx.broadcast,
      providers: await services.listProvidersForApi(ctx.store),
      from: payload && payload.from,
    });
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return got;
  },
  "threads:setCrewRelay": async (ctx, input) => {
    if (!ctx.crewRelay) throw new Error("Crew relay is not available here.");
    return ctx.crewRelay.attach(input);
  },
  "threads:crewReply": async (ctx, input) => {
    if (!ctx.crewRelay) throw new Error("Crew relay is not available here.");
    return ctx.crewRelay.reply(input);
  },
  "threads:teleportOut": async (ctx, input) => {
    return teleport.packThread(ctx.store, input && input.threadId, {
      isRunning: ctx.runner ? (id) => ctx.runner.isRunning(id) : undefined,
      userDataPath: ctx.userDataPath,
    }).payload;
  },
  "threads:teleport": async (ctx, input) => {
    if (ctx.transport !== "desktop" || !ctx.invokeRemote) {
      throw new Error("Teleport requires the desktop app.");
    }
    const threadId = input && input.threadId;
    if (input && input.stop === true) await stopForTeleport(ctx, threadId);
    const { payload, tree } = teleport.packThread(ctx.store, threadId, {
      isRunning: ctx.runner ? (id) => ctx.runner.isRunning(id) : undefined,
      userDataPath: ctx.userDataPath,
    });
    const target = {
      host: String(input.host || ""),
      remotePort: input.remotePort,
      ...(typeof input.computerId === "string" ? { computerId: input.computerId } : {}),
      ...(input.cloud ? { cloud: input.cloud } : {}),
      // A direct route (#1824) is reached by address, no SSH.
      ...(typeof input.url === "string" && input.url ? { url: input.url } : {}),
      label: String(input.label || input.host || ""),
    };
    // Pending first, so no run starts here while the payload is in flight.
    ctx.store.updateThread(threadId, { teleportedTo: { ...target, tree, pending: true } });
    ctx.broadcast("thread:updated", threadDetailFor(ctx, threadId, false));
    let got;
    try {
      got = await ctx.invokeRemote(target, "threads:teleportIn", [{ ...payload, from: { threadId } }]);
    } catch (err) {
      ctx.store.updateThread(threadId, { teleportedTo: null });
      ctx.broadcast("thread:updated", threadDetailFor(ctx, threadId, false));
      throw err;
    }
    ctx.store.updateThread(threadId, {
      teleportedTo: { ...target, tree, threadId: String(got.threadId), at: Date.now() },
    });
    ctx.store.save();
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    ctx.broadcast("thread:updated", threadDetailFor(ctx, threadId, false));
    return ctx.store.getThread(threadId);
  },
  "threads:teleportBack": async (ctx, input) => {
    if (ctx.transport !== "desktop" || !ctx.invokeRemote) {
      throw new Error("Teleport requires the desktop app.");
    }
    const threadId = input && input.threadId;
    const thread = ctx.store.getThread(threadId);
    const to = thread && thread.teleportedTo;
    if (!to || !to.threadId) throw new Error("This thread is not teleported.");
    let payload;
    try {
      payload = await ctx.invokeRemote(to, "threads:teleportOut", [{ threadId: to.threadId }]);
    } catch (err) {
      if (!/Unknown thread/.test(String(err && err.message))) throw err;
      // Archived or deleted over there: unlock this copy as it was when it left.
      ctx.store.updateThread(threadId, { teleportedTo: null });
      ctx.store.save();
      ctx.broadcast("thread:updated", threadDetailFor(ctx, threadId, false));
      throw new Error(`The thread is gone from ${to.label || to.host}, so nothing came back. This copy is unlocked as it was when it left.`);
    }
    teleport.returnThread(ctx.store, threadId, payload, {
      userDataPath: ctx.userDataPath,
      providers: await services.listProvidersForApi(ctx.store),
    });
    try {
      await ctx.invokeRemote(to, "threads:setArchived", [{ threadId: to.threadId, archived: true }]);
    } catch {
      // Back here either way; the remote copy just stays visible there.
    }
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    ctx.broadcast("thread:updated", threadDetailFor(ctx, threadId, false));
    return ctx.store.getThread(threadId);
  },
  "threads:create": async (ctx, input) => {
    const thread = services.createThread(ctx.store, input);
    // Ask mode (issue #392): no worktree, no orchestrator fork. Wins over
    // both so a defaultWorktree setting cannot sneak a pending worktree
    // onto a read-only Q&A thread.
    if (input && input.ask === true) {
      services.startAsk(ctx.store, { threadId: thread.id });
      ctx.broadcast("threads:changed", services.listThreads(ctx.store));
      return ctx.store.getThread(thread.id);
    }
    // Orchestrator thread (issue #202): the first prompt is forked to a
    // worker, which is what gets the worktree — so this branch wins over
    // `worktree` and never touches the filesystem itself.
    if (input && input.orchestrate === true) {
      try {
        const project = ctx.store.getProject(thread.projectId);
        if (project && project.remoteHost) {
          throw new Error(
            "Orchestrator threads are not available for remote projects",
          );
        }
        ctx.store.updateThread(thread.id, { pendingFork: true });
        ctx.store.save();
      } catch (err) {
        // Atomic create, same as the worktree path below.
        // Rollback of a thread created this invoke: no run yet, no artifacts.
        try {
          services.deleteThread(ctx.store, { threadId: thread.id });
        } catch {
          /* best effort */
        }
        ctx.broadcast("threads:changed", services.listThreads(ctx.store));
        throw err;
      }
      if (input.teach === true) {
        services.startTeach(ctx.store, { threadId: thread.id });
      }
      ctx.broadcast("threads:changed", services.listThreads(ctx.store));
      return ctx.store.getThread(thread.id);
    }
    if (input && input.teach === true) {
      services.startTeach(ctx.store, { threadId: thread.id });
    }
    const scratchHost = ctx.store.getProject(thread.projectId);
    if (input && input.worktree === true && !(scratchHost && scratchHost.scratch === true)) {
      // Scratch has no git: the default-worktree setting does not apply there.
      try {
        if (!ctx.worktreeBase) {
          throw new Error("worktreeBase is not configured");
        }
        const project = ctx.store.getProject(thread.projectId);
        if (project && project.remoteHost) {
          throw new Error(
            "Worktree threads are not available for remote projects",
          );
        }
        // Lazy: only mark intent here. The worktree + branch are
        // created by ensureWorktree at first run start, so a thread that
        // never runs leaves nothing on disk.
        ctx.store.updateThread(thread.id, { pendingWorktree: true });
        ctx.store.save();
      } catch (err) {
        // Atomic create: never leave a thread behind when its worktree
        // intent failed validation. worktreePath is still null here, so
        // deleteThread's guard does not fire.
        // Rollback of a thread created this invoke: no run yet, no artifacts.
        try {
          services.deleteThread(ctx.store, { threadId: thread.id });
        } catch {
          /* best effort */
        }
        ctx.broadcast("threads:changed", services.listThreads(ctx.store));
        throw err;
      }
    }
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return ctx.store.getThread(thread.id);
  },
  "threads:savePlan": async (ctx, input) => {
    return services.savePlanFile(ctx.store, input);
  },
  "threads:fork": async (ctx, input) => {
    const thread =
      input && input.checkpointSha
        ? await services.forkFromCheckpoint(ctx.store, input)
        : services.forkThread(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return thread;
  },
  "threads:rewind": async (ctx, input) => {
    const result = await services.rewindThread(ctx.store, input, {
      isRunning: (id) => ctx.runner.isRunning(id),
      listActiveThreadIds: () => ctx.runner.listActiveThreadIds(),
      withRestoreHold: (id, fn) => ctx.runner.withRestoreHold(id, fn),
      cleanupRunArtifacts: ctx.cleanupRunArtifacts,
      log: ctx.log,
    });
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return result;
  },
  "threads:get": async (ctx, id, opts) => threadDetailFor(ctx, id, true, opts),
  // Compare/sibling load (issue #393). Same payload as get, no visit stamp.
  "threads:peek": async (ctx, id, opts) => threadDetailFor(ctx, id, false, opts),
  // Previous page of the transcript (#1786): {threadId, before, limit?}.
  "threads:getOlderMessages": async (ctx, input) =>
    services.getOlderMessages(ctx.store, input && input.threadId, {
      before: input && input.before,
      limit: input && input.limit,
    }),
  // Approval inbox (#291): every pending prompt across threads.
  "threads:pendingApprovals": async (ctx, input) =>
    ctx.runner.listPendingApprovals ? ctx.runner.listPendingApprovals(input) : [],
  "threads:respondPermission": async (ctx, input) => {
    // runner.respondPermission pushes the updated detail itself.
    ctx.runner.respondPermission(input);
  },
  "threads:clearQuestion": async (ctx, input) => {
    // Dismiss only (issue #647). Answering rides the normal send path, which
    // clears the card in startRun / setQueued. Pushes its own detail.
    ctx.runner.clearQuestion(input);
  },
  "threads:answerSecret": async (ctx, input) => {
    // Value goes to threadSecrets only (issue #1531). Pushes its own detail.
    ctx.runner.answerSecret(input);
  },
  // ⌘K "Restart agent session" (#1762): kill the warm/idle provider process
  // so the next turn spawns fresh and reloads skills/plugins/MCP servers.
  // Pushes its own detail.
  "threads:freshAgentContext": async (ctx, input) => ctx.runner.freshAgentContext(input),
  "threads:restartAgentSession": async (ctx, input) =>
    ctx.runner.restartAgentSession(input),
  "threads:setPermissionMode": async (ctx, input) => {
    const updated = leaveProfile(
      ctx,
      input.threadId,
      services.setPermissionMode(ctx.store, input),
    );
    services.recordLastUsedDefaults(ctx.store, input.threadId);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    // Drop a synthesized plan card from the open thread (issue #707).
    if (ctx.runner.refreshDetail) ctx.runner.refreshDetail(input.threadId);
    return updated;
  },
  "threads:applyAgentProfile": async (ctx, input) => {
    // A profile pick beats a pending Auto route, same as setProvider (#246).
    services.setRoute(ctx.store, { threadId: input.threadId, route: null });
    const updated = services.applyAgentProfile(ctx.store, input);
    services.recordLastUsedDefaults(ctx.store, input.threadId);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    if (ctx.runner.refreshDetail) ctx.runner.refreshDetail(input.threadId);
    return updated;
  },
  "threads:setArchived": async (ctx, input) => {
    const updated = services.setArchived(ctx.store, input, {
      getIosSimulator: ctx.getIosSimulator,
      cleanupRunArtifacts: ctx.cleanupRunArtifacts,
      log: ctx.log,
    });
    if (updated && updated.archived) {
      retireAgent(ctx, updated.id);
    }
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    if (updated && updated.archived) await runRetention(ctx);
    return updated;
  },
  "threads:setSettled": async (ctx, input) => {
    const updated = services.setSettled(ctx.store, input, {
      broadcast: ctx.broadcast,
      retire: (id) => retireAgent(ctx, id),
    });
    if (updated && updated.settledOverride === "settled") {
      retireAgent(ctx, updated.id);
    }
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:setPinned": async (ctx, input) => {
    const updated = services.setPinned(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:setSortKey": async (ctx, input) => {
    const updated = services.setSortKey(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:setQueued": async (ctx, input) => {
    const updated = services.setQueued(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:setSnoozed": async (ctx, input) => {
    const updated = services.setSnoozed(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:setTags": async (ctx, input) => {
    const updated = services.setTags(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:setThreadProject": async (ctx, input) => {
    const updated = services.setThreadProject(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:setMuted": async (ctx, input) => {
    const updated = services.setMuted(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:setEjected": async (ctx, input) => {
    // #960: releasing the session writer is the point of eject, and it must
    // happen BEFORE setEjected, which may launch the resume command in
    // $TERMINAL: a CLI started first meets the live writer lock and exits.
    // Stop this thread's child only — a crew cascade would kill workers the
    // user did not ask to park.
    if (
      input &&
      input.ejected === true &&
      ctx.runner &&
      typeof ctx.runner.isRunning === "function" &&
      typeof ctx.runner.stopRun === "function" &&
      ctx.runner.isRunning(input.threadId)
    ) {
      await ctx.runner.stopRun({
        threadId: input.threadId,
        cascadeCrew: false,
      });
    }
    // #979: an idle Claude keep-alive still holds the session writer after
    // the Solenta turn has ended (stopRun is a no-op then). Same retire as
    // settle/archive/delete — this thread only, no crew cascade.
    if (input && input.ejected === true && ctx.store.getThread(input.threadId)) {
      retireAgent(ctx, input.threadId);
    }
    const updated = services.setEjected(ctx.store, input, { userDataPath: ctx.userDataPath });
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    if (updated && input && input.ejected === false) {
      try {
        ctx.broadcast("thread:updated", threadDetailFor(ctx, input.threadId, false));
      } catch {
        // Thread gone between reclaim and the detail push.
      }
    }
    return ctx.store.getThread(input.threadId) || updated;
  },
  "threads:setCrossThreadInbound": async (ctx, input) => {
    const updated = services.setCrossThreadInbound(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:setBrowserAccess": async (ctx, input) => {
    const updated = services.setBrowserAccess(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:setQuotaWaitAutoResume": async (ctx, input) => {
    const updated = services.setQuotaWaitAutoResume(ctx.store, input);
    if (ctx.runner && typeof ctx.runner.refreshQuotaWait === "function") {
      ctx.runner.refreshQuotaWait(input.threadId);
    }
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:setPrWatch": async (ctx, input) => {
    const updated = services.setPrWatch(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:linkPullRequest": async (ctx, input) => {
    const updated = services.linkPullRequest(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:setNotes": async (ctx, input) => {
    const updated = services.setNotes(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:setMessagePins": async (ctx, input) => {
    const updated = services.setMessagePins(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:setBaseBranch": async (ctx, input) => {
    const updated = services.setBaseBranch(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:setPendingWorktree": async (ctx, input) => {
    const updated = services.setPendingWorktree(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:refreshWorkerSnapshot": async (ctx, input) => {
    const updated = services.refreshWorkerSnapshot(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:resolveSuggestion": async (ctx, input) => {
    const updated = services.resolveSuggestion(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    if (ctx.runner && typeof ctx.runner.refreshDetail === "function") {
      try {
        ctx.runner.refreshDetail(input && input.threadId);
      } catch {
        /* chip already persisted; a missed push is a refresh away */
      }
    }
    return updated;
  },
  "threads:setBudget": async (ctx, input) => {
    const updated = services.setThreadBudget(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:setFeltEstimate": async (ctx, input) => {
    const updated = services.setFeltEstimate(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:startSpec": async (ctx, input) => {
    const updated = services.startSpec(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:stopSpec": async (ctx, input) => {
    const updated = services.stopSpec(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:reviewSpec": async (ctx, input) => {
    const { thread, prompt } = services.reviewSpec(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    await ctx.runner.startRun({ threadId: input.threadId, prompt });
    return thread;
  },
  "threads:specArtifact": async (ctx, input) => {
    return services.readSpecArtifact(ctx.store, input);
  },
  "threads:dispatchSpec": async (ctx, input) => {
    const result = services.dispatchSpec(ctx.store, input);
    const workers = services.forkSpecWave(ctx.store, {
      threadId: input.threadId,
      wave: result.wave,
    });
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    for (const w of workers) {
      await ctx.runner.startRun({ threadId: w.thread.id, prompt: w.prompt });
    }
    return {
      thread: ctx.store.getThread(input.threadId),
      dispatched: workers.map((w) => ({
        threadId: w.thread.id,
        taskId: w.task.id,
        title: w.task.title,
      })),
      reason: result.reason,
    };
  },
  "threads:convergeSpec": async (ctx, input) => {
    const { thread, prompt } = services.convergeSpec(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    await ctx.runner.startRun({ threadId: input.threadId, prompt });
    return thread;
  },
  "threads:startTeach": async (ctx, input) => {
    const updated = services.startTeach(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:startAsk": async (ctx, input) => {
    const updated = services.startAsk(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:stopAsk": async (ctx, input) => {
    const updated = services.stopAsk(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:btw": async (ctx, input) => {
    const start =
      ctx.runner && typeof ctx.runner.startBtw === "function"
        ? ctx.runner.startBtw
        : async (body) => services.addBtw(ctx.store, body).thread;
    const updated = await start(input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:dismissBtw": async (ctx, input) => {
    const cancel =
      ctx.runner && typeof ctx.runner.cancelBtw === "function"
        ? ctx.runner.cancelBtw
        : (body) => services.dismissBtw(ctx.store, body);
    const updated = await cancel(input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:promoteBtw": async (ctx, input) => {
    const promote =
      ctx.runner && typeof ctx.runner.promoteBtw === "function"
        ? ctx.runner.promoteBtw
        : (body) => services.promoteBtw(ctx.store, body);
    const updated = await promote(input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:stopTeach": async (ctx, input) => {
    const updated = services.stopTeach(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:setGoal": async (ctx, input) => {
    const updated = services.setGoal(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:requestTeachReview": async (ctx, input) => {
    const { thread, prompt } = services.requestTeachReview(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    await ctx.runner.startRun({ threadId: input.threadId, prompt });
    return thread;
  },
  "threads:rename": async (ctx, input) => {
    const updated = services.renameThread(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:regenerateTitle": async (ctx, input) => {
    const { regenerateTitles } = require("./fm-title.js");
    const results = await regenerateTitles(
      ctx.store,
      (input && input.threadIds) || [],
    );
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return results;
  },
  "threads:setProvider": async (ctx, input) => {
    // A manual pick beats a pending Auto route (#246).
    services.setRoute(ctx.store, { threadId: input.threadId, route: null });
    const thread = ctx.store.getThread(input.threadId);
    // This contextual row describes an existing original-Claude account.
    // Changing its model (including Custom) must keep the account/session.
    const originalClaudeModelPick = input.provider === "claude" &&
      thread?.provider === "claude" && !thread.providerInstance &&
      Object.prototype.hasOwnProperty.call(input, "model");
    const updated = leaveProfile(
      ctx,
      input.threadId,
      // Other bare-provider switches use the labelled default account (#1859).
      services.setProvider(ctx.store, { ...input, useDefaultAccount: !originalClaudeModelPick }),
    );
    services.recordLastUsedDefaults(ctx.store, input.threadId);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:setReasoningEffort": async (ctx, input) => {
    const updated = leaveProfile(
      ctx,
      input.threadId,
      services.setReasoningEffort(ctx.store, input),
    );
    services.recordLastUsedDefaults(ctx.store, input.threadId);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:setPlanModel": async (ctx, input) => {
    const updated = leaveProfile(
      ctx,
      input.threadId,
      services.setPlanModel(ctx.store, input),
    );
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:setAgent": async (ctx, input) => {
    const updated = services.setAgent(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:listAgents": async (ctx, input) => {
    return require("./agents.js").listAgents({
      provider: input && input.provider,
      projectPath:
        input && typeof input.projectPath === "string" ? input.projectPath : null,
    });
  },
  "threads:setWebSearch": async (ctx, input) => {
    const updated = services.setWebSearch(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:setRoute": async (ctx, input) => {
    const updated = services.setRoute(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:setUltracode": async (ctx, input) => {
    const updated = leaveProfile(ctx, input.threadId, services.setUltracode(ctx.store, input));
    services.recordLastUsedDefaults(ctx.store, input.threadId);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:setFast": async (ctx, input) => {
    const updated = services.setFast(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:setVerifyCommand": async (ctx, input) => {
    const updated = services.setVerifyCommand(ctx.store, input);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return updated;
  },
  "threads:runVerify": async (ctx, input) => {
    const result = await services.runVerifyNow(ctx.store, input, {
      runner: ctx.runner,
    });
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return result;
  },
  "threads:exportReport": async (ctx, input) => {
    const { exportThreadReport } = require("./threadReport.js");
    return exportThreadReport(ctx, input && input.threadId);
  },
  "threads:exportReportMarkdown": async (ctx, input) => {
    const { exportThreadReportMarkdown } = require("./threadReport.js");
    return exportThreadReportMarkdown(ctx, input && input.threadId);
  },
  "threads:runCommand": async (ctx, input) => {
    return services.runCommand(ctx.store, input, {
      runner: ctx.runner,
      broadcast: ctx.broadcast,
    });
  },
  "threads:delete": async (ctx, input) => {
    services.trashThread(ctx.store, input, {
      isRunning: (id) => ctx.runner.isRunning(id),
      getIosSimulator: ctx.getIosSimulator,
      log: ctx.log,
    });
    retireAgent(ctx, input.threadId);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
  },
  "threads:restore": async (ctx, input) => {
    const thread = services.restoreThread(ctx.store, input, {
      cleanupRunArtifacts: ctx.cleanupRunArtifacts,
      log: ctx.log,
    });
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
    return thread;
  },
  "threads:purge": async (ctx, input) => {
    services.deleteThread(ctx.store, input, {
      isRunning: (id) => ctx.runner.isRunning(id),
      getIosSimulator: ctx.getIosSimulator,
      cleanupRunArtifacts: ctx.cleanupRunArtifacts,
      log: ctx.log,
    });
    retireAgent(ctx, input.threadId);
    ctx.broadcast("threads:changed", services.listThreads(ctx.store));
  },
  "threads:listTrashed": async (ctx) => {
    services.expireTrashedThreads(ctx.store, {
      cleanupRunArtifacts: ctx.cleanupRunArtifacts,
      log: ctx.log,
    });
    return services.listTrashed(ctx.store);
  },
};
