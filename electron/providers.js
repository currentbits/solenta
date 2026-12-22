"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFile, execFileSync } = require("node:child_process");
const spawn = require("cross-spawn");
const catalogDivergence = require("./catalogDivergence.js");
const { posixQuote } = require("./ssh.js");

/**
 * Data-driven provider registry for agent CLIs.
 *
 * Effort support (verified against installed CLIs / contract correction):
 * - claude: `--effort <level>` low|medium|high|xhigh|max. Ultracode is a
 *   separate session setting, always running at xhigh (2.1.219). Unknown
 *   values are a silent warning + default, so our boundary must reject.
 *   Haiku 4.5 is not effort-capable (empty per-model list).
 * - grok: `--reasoning-effort` (alias `--effort`) errors on unknown; live CLI
 *   (1.0.5) grok-4.6 accepts xhigh|high|medium|low; grok-4.5 has no xhigh.
 *   No max.
 * - codex: no dedicated flag; config override `-c model_reasoning_effort=<level>`.
 *   Astra/Sol/Terra: low|medium|high|xhigh|max|ultra (ultra = parallel
 *   subagents). GPT-6.3-Astra adds persistent (codex 0.177.3 cache: "Keep
 *   working on long-running tasks"). Luna: through max, no ultra. gpt-5.5 / spark:
 *   low|medium|high|xhigh (no max, no ultra). Live web search is
 *   `-c web_search=live` (issue #799; `--search` after exec is rejected),
 *   gated by thread.webSearch (issue #174).
 * - kimi: no effort flag; KIMI_MODEL_THINKING_EFFORT per spawn (low/high/max
 *   on the k3 family) → efforts listed with effortVia "env" (#451).
 *   kimi-for-coding aliases have no support_efforts.
 * - opencode: `run --variant <level>` from per-model variants. Provider-wide
 *   efforts stay empty so a model with no variants hides the pill.
 * - cursor: effort is baked into the model id (e.g. gpt-5.3-codex-high);
 *   empty efforts. Live CLI 2026.08.25-3e8eec8. defaultBin is cursor-agent
 *   because grok also ships `agent` on PATH.
 *
 * Prompt is always the LAST argv element for every provider so an effort flag
 * cannot swallow it (claude and grok both take the prompt positionally /
 * as the value of a trailing -p pair).
 *
 * @typedef {object} ModelInfo
 * @property {string} id
 * @property {string} label
 * @property {string} description
 * @property {string} vendor
 * @property {boolean} [recommended]
 * @property {number} [contextTokens] - context window size, ONLY where the
 *   vendor copy above states it; never guessed (the context ring hides itself
 *   without it)
 * @property {string[]} [efforts] - when present (including `[]`), replaces
 *   the provider-wide efforts list for this model
 * @property {Array<"text"|"image">} [inputModalities] - vendor catalog
 *   input_modalities. Codex Spark is `["text"]` only. Absent means allow
 *   images; never invent image support for a text-only model.
 * @property {boolean} [fast] - model has a priority/fast tier (#1529).
 *   Claude: `--settings {"fastMode":true}` (CLI gates on Opus 4.8 / 5.x).
 *   Codex: `-c service_tier=priority`; listProviders re-derives this from
 *   the live models_cache.json service_tiers when the cache exists.
 * @property {string} [minCli] - oldest CLI version that lists this model.
 *   listProviders sets `updateHint` when the installed CLI is older.
 *
 * @typedef {object} ProviderEntry
 * @property {string} id
 * @property {string} name
 * @property {string} binEnv - env var that overrides the binary
 * @property {string} defaultBin
 * @property {boolean} supportsResume
 * @property {boolean} [sessionPinsModel] - exec --json resume hydrates the
 *   model from the rollout and ignores -m. When set, a model-only switch
 *   drops sessionId and sessionIdForResume skips resume if thread.model
 *   differs from sessionStartModel (fall back to usage.model). Interactive
 *   Codex leaves this unset: `turn/start.model` overrides subsequent turns
 *   (live-verified 2026-09-10, CLI 0.153.4). Workflow / ask / commitmsg
 *   stay on exec --json and never call sessionIdForResume.
 * @property {boolean} [supportsPlanModel] - plan-mode turns may run on a
 *   separate thread.planModel and resume the SAME session on thread.model
 *   once plan mode ends (#1716). Claude: `--resume <id> --model <other>`
 *   and stream-json `set_model` mid-process (live-verified on 2.1.283).
 *   Codex: app-server thread/resume + turn/start take `model` per turn.
 * @property {string[]} models
 * @property {ModelInfo[]} modelInfo
 * @property {Array<"low"|"medium"|"high"|"xhigh"|"max"|"ultra"|"persistent"|"ultracode">} efforts
 * @property {"env"} [effortVia] - efforts applied outside argv (kimi:
 *   kimiEffortEnv in kimi.js); absent means buildArgs emits the flag
 * @property {boolean} [supportsSearch] - CLI accepts `-c web_search=live`
 *   (live web search). Absent/false hides the composer Search pill.
 * @property {boolean} [supportsSteer] - live process accepts a second stdin
 *   user message as mid-turn guidance (Claude `--input-format stream-json`).
 *   Codex exec --json is explicit false (issue #1164). Absent/false keeps
 *   the composer queue-only while a run is active.
 * @property {boolean} [supportsAgents] - CLI accepts `--agent <name>` to run
 *   as a custom agent (#172; electron/agents.js lists them). Absent/false
 *   hides the composer Agent picker and setAgent rejects names.
 * @property {Array<"default"|"acceptEdits"|"plan"|"auto"|"bypassPermissions">} permissionModes
 *   Modes this adapter actually honours (changes argv / CLI behaviour).
 *   The composer only offers these; setPermissionMode rejects the rest.
 * @property {"claude-stream" | "codex-json" | "kimi-stream" | "opencode-json" | "cursor-stream" | "muse-json" | "simulate" | "generic"} kind
 * @property {(opts: {
 *   prompt: string,
 *   sessionId?: string | null,
 *   permissionMode?: string,
 *   model?: string | null,
 *   reasoningEffort?: string | null,
 *   agent?: string | null,
 *   webSearch?: boolean,
 *   fast?: boolean,
 *   images?: string[],
 *   files?: string[],
 *   extraArgs?: string[],
 * }) => string[]} buildArgs
 */

// "auto" (#256): the CLI's own model reviewer approves routine actions
// (claude --permission-mode auto, codex approvalsReviewer auto_review).
const ALL_PERMISSION_MODES = [
  "default",
  "acceptEdits",
  "plan",
  "auto",
  "bypassPermissions",
];

/**
 * Push an effort flag only when the provider lists that level.
 * Never invents flags for empty-effort providers.
 * @param {string[]} allowed
 * @param {string | null | undefined} reasoningEffort
 * @param {(level: string) => void} emit
 */
function maybeEmitEffort(allowed, reasoningEffort, emit) {
  if (reasoningEffort == null || reasoningEffort === "") return;
  const level = String(reasoningEffort);
  if (!Array.isArray(allowed) || !allowed.includes(level)) return;
  emit(level);
}

const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const CODEX_EFFORTS = ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"];
/** Astra, Sol, Terra: full ladder including ultra (parallel subagents). */
const CODEX_SOL_TERRA_EFFORTS = [
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
];
/** GPT-6.3-Astra adds `persistent` (long-running, 24h budget) above ultra. */
const CODEX_ASTRA_63_EFFORTS = [...CODEX_SOL_TERRA_EFFORTS, "persistent"];
const CODEX_LUNA_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const CODEX_55_EFFORTS = ["low", "medium", "high", "xhigh"];
const GROK_46_EFFORTS = ["low", "medium", "high", "xhigh"];
const GROK_45_EFFORTS = ["low", "medium", "high"];
const KIMI_K3_EFFORTS = ["low", "high", "max"];
const OPENCODE_LMH = ["low", "medium", "high"];
const OPENCODE_LMHX = ["low", "medium", "high", "xhigh"];
const MUSE_EFFORTS = ["low", "medium", "high", "xhigh", "ultra"];

/**
 * Effort list for the selected model. ModelInfo.efforts, when the field is
 * present (including `[]`), wins; otherwise the provider-wide list. Custom
 * ids and Default (null/empty) use the provider list.
 * @param {ProviderEntry | null | undefined} entry
 * @param {string | null | undefined} modelId
 * @returns {string[]}
 */
function honouredEfforts(entry, modelId) {
  const providerEfforts = Array.isArray(entry && entry.efforts)
    ? entry.efforts.slice()
    : [];
  if (!entry || modelId == null || modelId === "") return providerEfforts;
  const info = (entry.modelInfo || []).find((m) => m.id === modelId);
  if (info && Array.isArray(info.efforts)) return info.efforts.slice();
  return providerEfforts;
}

const CODEX_TEXT_IMAGE = ["text", "image"];
const CODEX_TEXT_ONLY = ["text"];

/**
 * Whether `codex exec -i` is legal for this model. Spark's catalog
 * input_modalities are text-only (#176 / #1167). Default / unknown ids
 * follow Astra (vision).
 * @param {string | null | undefined} modelId
 * @returns {boolean}
 */
function codexModelAcceptsImages(modelId) {
  const id = modelId == null || modelId === "" ? "" : String(modelId);
  if (!id) return true;
  const entry = PROVIDERS.find((p) => p.id === "codex");
  const info = ((entry && entry.modelInfo) || []).find((m) => m.id === id);
  if (info && Array.isArray(info.inputModalities)) {
    return info.inputModalities.includes("image");
  }
  return id !== "gpt-5.3-codex-spark";
}

const ultracodeVersionCache = new Map();
/** Probe once per binary revision; unknown/older CLIs stay off. No agent session. */
function cliSupportsUltracode(binary, env = process.env) {
  try {
    const resolved = defaultWhich(binary, env);
    if (!resolved) return false;
    const stat = fs.statSync(resolved);
    const key = `${resolved}:${stat.mtimeMs}:${stat.size}`;
    if (!ultracodeVersionCache.has(key)) {
      // Match agent launches: Windows npm installs expose claude.cmd and
      // development fixtures may be shebang scripts, both need cross-spawn.
      const result = spawn.sync(resolved, ["--version"], { encoding: "utf8", timeout: 2000, env, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
      const version = !result.error && result.status === 0
        ? String(result.stdout || "").match(/(\d+\.\d+\.\d+)/)?.[1]
        : undefined;
      ultracodeVersionCache.set(key, Boolean(version && !catalogDivergence.versionBelow(version, "2.1.219")));
    }
    return ultracodeVersionCache.get(key);
  } catch { return false; }
}

const remoteUltracodeVersionCache = new Map();
/** Read-only version discovery through the same SSH/WSL wrapper as launches. */
async function remoteCliSupportsUltracode(project, binary, envExtra) {
  // Only PATH changes binary resolution; do not forward credentials for discovery.
  const env = envExtra?.PATH ? { PATH: envExtra.PATH } : undefined;
  const key = JSON.stringify([project.remoteHost, project.remotePath, project.path, binary, env]);
  const hit = remoteUltracodeVersionCache.get(key);
  if (hit && Date.now() - hit.at < 300000) return hit.value;
  const command = require("./ssh.js").wrapCommand(project, binary, ["--version"], undefined, env);
  const value = new Promise((resolve, reject) => execFile(command.bin, command.args, { encoding: "utf8", timeout: 5000 }, (err, stdout) => err ? reject(err) : resolve(stdout))).then((output) => {
    const version = String(output).match(/(\d+\.\d+\.\d+)/)?.[1];
    return Boolean(version && !catalogDivergence.versionBelow(version, "2.1.219"));
  }).catch(() => false);
  remoteUltracodeVersionCache.set(key, { at: Date.now(), value });
  return value;
}

function modelSupportsUltracode(entry, modelId) {
  return entry?.id === "claude" && Boolean((entry.modelInfo || []).find((m) => m.id === modelId)?.efforts?.includes("xhigh"));
}

/**
 * Whether the fast tier reaches the CLI for this model. Default / custom ids
 * stay off: the toggle only shows on a model that lists `fast`. Codex
 * follows the live models_cache.json when it exists, exactly like the
 * picker (listProviders), so a hidden toggle can never still bill priority.
 * @param {ProviderEntry | null | undefined} entry
 * @param {string | null | undefined} modelId
 * @param {{ env?: NodeJS.ProcessEnv, home?: string, readFile?: (filePath: string) => string | null }} [opts]
 */
function modelSupportsFast(entry, modelId, opts) {
  if (!entry || !modelId) return false;
  if (entry.id === "codex") {
    const live = catalogDivergence.codexLiveFastIds(opts);
    if (live) return live.has(String(modelId));
  }
  const info = (entry.modelInfo || []).find((m) => m.id === modelId);
  return Boolean(info && info.fast);
}

/**
 * Modes this adapter actually honours. Missing field → all four (legacy);
 * empty array → none.
 * @param {ProviderEntry | null | undefined} entry
 * @returns {string[]}
 */
function honouredPermissionModes(entry) {
  if (!entry) return [];
  if (!Array.isArray(entry.permissionModes)) return ALL_PERMISSION_MODES.slice();
  return entry.permissionModes.slice();
}

/**
 * Nearest honoured mode for a stored value this provider cannot send.
 * Asking modes on unprompted CLIs become bypassPermissions; plan on a CLI
 * without a plan flag becomes default (do not auto-approve). auto without a
 * native reviewer asks rather than silently gaining full access.
 * @param {ProviderEntry | null | undefined} entry
 * @param {string | null | undefined} mode
 * @returns {string}
 */
function snapPermissionMode(entry, mode) {
  const allowed = honouredPermissionModes(entry);
  const requested = String(mode || "default");
  if (allowed.length === 0) return requested;
  if (allowed.includes(requested)) return requested;
  // A custom CLI's full access is user-supplied flags (#458): only an
  // explicit Full access pick may add them, never a snap from acceptEdits.
  if (entry && entry.kind === "generic") return "default";

  if (requested === "acceptEdits") {
    if (allowed.includes("bypassPermissions")) return "bypassPermissions";
    if (allowed.includes("default")) return "default";
  }
  if (requested === "default") {
    if (allowed.includes("bypassPermissions")) return "bypassPermissions";
  }
  if (requested === "auto") {
    if (allowed.includes("default")) return "default";
    if (allowed.includes("bypassPermissions")) return "bypassPermissions";
  }
  if (requested === "plan") {
    if (allowed.includes("default")) return "default";
    if (allowed.includes("bypassPermissions")) return "bypassPermissions";
  }
  if (requested === "bypassPermissions") {
    if (allowed.includes("default")) return "default";
  }
  return allowed[0];
}

/**
 * Codex exec sandbox for a Solenta permission mode (issue #170).
 * @param {string | null | undefined} permissionMode
 * @returns {"read-only" | "workspace-write" | "danger-full-access"}
 */
function codexSandboxFor(permissionMode) {
  const mode = String(permissionMode || "default");
  if (mode === "plan") return "read-only";
  if (mode === "bypassPermissions") return "danger-full-access";
  return "workspace-write";
}

/**
 * OpenCode `run --auto` is the only permission lever. Full access and a
 * leftover acceptEdits both auto-approve; plan/default omit the flag.
 * @param {string | null | undefined} permissionMode
 */
function opencodeAuto(permissionMode) {
  const mode = String(permissionMode || "default");
  return mode === "bypassPermissions" || mode === "acceptEdits";
}

/**
 * Revision of the models / modelInfo data below. Bump it with every catalog
 * edit: .github/workflows/catalog.yml signs and publishes this data on push
 * to main, and installed apps apply it only when it beats their own rev
 * (electron/remoteCatalog.js, #1529).
 */
const CATALOG_REV = 3;

/** @type {ProviderEntry[]} */
const PROVIDERS = [
  {
    id: "claude",
    name: "Claude Code",
    binEnv: "CODER_CLAUDE_BIN",
    defaultBin: "claude",
    supportsResume: true,
    // Interactive stream-json stdin: a second user line is mid-turn
    // guidance (docs: "providing guidance to the model while it is
    // processing a request"). Codex exec --json and one-shot -p CLIs
    // have no equivalent, so they stay queue-only.
    supportsSteer: true,
    // Current lineup = the `section: "main"` ids in the CLI's own catalog
    // (~/.claude/cache/model-catalog/*-cc.json, CLI 2.1.283, 2026-10-09)
    // and the platform.claude.com models overview (1M context each; Opus 5.5
    // is the "start here" pick). CLI 2.1.283 warns unrecognized_model for
    // sonnet-5-5 / haiku-5-5 but the API serves them. Previous-generation
    // ids stay for existing threads; the CLI lists them under "overflow".
    // Fable 5.2: https://code.claude.com/docs/en/model-config (CLI 2.1.321+).
    // Opus 5.6 / Sonnet 5.6: CLI 2.1.355 catalog, 2026-12-22. Opus 5.6 has
    // no fast_mode there; Opus 5.5 and Fable 5.2 do.
    models: [
      "claude-opus-5-6",
      "claude-fable-5-2",
      "claude-sonnet-5-6",
      "claude-haiku-5-5",
      "claude-opus-5-5",
      "claude-sonnet-5-5",
      "claude-fable-5-1",
      "claude-fable-5",
      "claude-opus-5",
      "claude-sonnet-5",
      "claude-haiku-4-5",
    ],
    modelInfo: [
      {
        id: "claude-opus-5-6",
        label: "Opus 5.6",
        description: "Best for hard multi-step work",
        vendor: "Anthropic",
        recommended: true,
        contextTokens: 1_000_000,
        efforts: CLAUDE_EFFORTS.slice(),
      },
      {
        id: "claude-fable-5-2",
        label: "Fable 5.2",
        description: "Most capable; requires Claude Code 2.1.321 or newer",
        vendor: "Anthropic",
        contextTokens: 1_000_000,
        efforts: CLAUDE_EFFORTS.slice(),
        fast: true,
      },
      {
        id: "claude-sonnet-5-6",
        label: "Sonnet 5.6",
        description: "Balanced quality and speed",
        vendor: "Anthropic",
        contextTokens: 1_000_000,
        efforts: CLAUDE_EFFORTS.slice(),
      },
      {
        id: "claude-haiku-5-5",
        label: "Haiku 5.5",
        description: "Cheapest and fastest replies",
        vendor: "Anthropic",
        contextTokens: 1_000_000,
        efforts: CLAUDE_EFFORTS.slice(),
      },
      {
        id: "claude-opus-5-5",
        label: "Opus 5.5",
        description: "Previous generation Opus.",
        vendor: "Anthropic",
        contextTokens: 1_000_000,
        efforts: CLAUDE_EFFORTS.slice(),
        fast: true,
      },
      {
        id: "claude-sonnet-5-5",
        label: "Sonnet 5.5",
        description: "Previous generation Sonnet.",
        vendor: "Anthropic",
        contextTokens: 1_000_000,
        efforts: CLAUDE_EFFORTS.slice(),
      },
      {
        id: "claude-fable-5-1",
        label: "Fable 5.1",
        description: "Previous generation Fable.",
        vendor: "Anthropic",
        contextTokens: 1_000_000,
        efforts: CLAUDE_EFFORTS.slice(),
      },
      {
        id: "claude-fable-5",
        label: "Fable 5",
        description: "Previous generation Fable.",
        vendor: "Anthropic",
        contextTokens: 1_000_000,
        efforts: CLAUDE_EFFORTS.slice(),
      },
      {
        id: "claude-opus-5",
        label: "Opus 5",
        description: "Previous generation Opus.",
        vendor: "Anthropic",
        contextTokens: 1_000_000,
        efforts: CLAUDE_EFFORTS.slice(),
        fast: true,
      },
      {
        id: "claude-sonnet-5",
        label: "Sonnet 5",
        description: "Previous generation Sonnet.",
        vendor: "Anthropic",
        contextTokens: 1_000_000,
        efforts: CLAUDE_EFFORTS.slice(),
      },
      {
        id: "claude-haiku-4-5",
        label: "Haiku 4.5",
        description: "Older fast model; no effort levels.",
        vendor: "Anthropic",
        contextTokens: 200_000,
        efforts: [],
      },
    ],
    // Normal effort levels; Ultracode is a separate session setting.
    // Haiku 4.5 is not effort-capable; Haiku 5.5 is.
    efforts: CLAUDE_EFFORTS.slice(),
    supportsAgents: true,
    supportsPlanModel: true,
    permissionModes: ALL_PERMISSION_MODES.slice(),
    kind: "claude-stream",
    buildArgs({
      sessionId,
      permissionMode,
      model,
      reasoningEffort,
      ultracode,
      cliSupportsUltracode: ultracodeCli = false,
      fast,
      agent,
      forkSessionAt,
      addDirs,
      askWriteDirs,
      askReads,
      userHooks,
      extraArgs,
    }) {
      // NO trailing prompt: the runner delivers it on stdin (stream-json
      // input), which is what lets the CLI route permission prompts to us
      // as control_request/control_response instead of silently denying.
      const args = [
        "-p",
        "--output-format",
        "stream-json",
        "--input-format",
        "stream-json",
        "--permission-prompt-tool",
        "stdio",
        "--verbose",
        "--include-partial-messages",
        // Echoes each stdin user line once taken up: how a steer is known
        // to be answered (#1608).
        "--replay-user-messages",
        "--permission-mode",
        String(permissionMode || "default"),
      ];
      if (model) {
        args.push("--model", String(model));
      }
      if (agent) {
        args.push("--agent", String(agent));
      }
      if (sessionId) {
        args.push("--resume", String(sessionId));
        // Message-level fork (#158): a NEW session holding the source's
        // chain up to and including that entry. The source is untouched.
        // --resume-session-at is hidden in --help (live on 2.1.283).
        if (forkSessionAt) {
          args.push(
            "--fork-session",
            "--resume-session-at",
            String(forkSessionAt),
          );
        }
      }
      // Takes exactly one value; kept away from other values so it cannot
      // swallow them (variadic flags have bitten this project twice).
      maybeEmitEffort(
        honouredEfforts(getProvider("claude"), model),
        ultracode === true && ultracodeCli && modelSupportsUltracode(getProvider("claude"), model) ? "xhigh" : reasoningEffort,
        (level) => {
          args.push("--effort", level);
        },
      );
      // Secondary project folders (#514): `=` form so the variadic flag
      // takes exactly one value each.
      for (const dir of Array.isArray(addDirs) ? addDirs : []) {
        args.push(`--add-dir=${dir}`);
      }
      /** @type {Record<string, unknown>} */
      const settings = {};
      // Claude 2.1.219 session settings schema: this mode always runs at xhigh.
      if (ultracode === true && ultracodeCli && modelSupportsUltracode(getProvider("claude"), model)) settings.ultracode = true;
      // 2.1.283: init reports fast_mode_state; without this it is off with
      // sdk_opt_in_required. Account limits can still refuse (runner notes it).
      if (fast === true && modelSupportsFast(getProvider("claude"), model)) {
        settings.fastMode = true;
      }
      // Ungranted folders: an ask rule routes every edit there to the
      // permission card, even under acceptEdits / bypassPermissions (live on
      // 2.1.283). Edit(path) covers Write/MultiEdit/NotebookEdit too.
      const ask = (Array.isArray(askWriteDirs) ? askWriteDirs : []).map(
        (dir) => `Edit(/${dir.replace(/\\/g, "/").replace(/\/+$/, "")}/**)`,
      );
      // "Read project files" off (#1721): the CLI reads its cwd unasked, so
      // route reads to can_use_tool, where the toggles decide.
      if (askReads === true) ask.push("Read", "Glob", "Grep");
      if (ask.length) settings.permissions = { ask };
      // User PreToolUse hooks (#1724): Claude's own hook contract.
      if (userHooks) settings.hooks = userHooks;
      if (Object.keys(settings).length) {
        args.push("--settings", JSON.stringify(settings));
      }
      // No trailing prompt to protect (stdin delivers it): extra launch
      // arguments (#1780) join at the very end, already denylist-filtered.
      if (Array.isArray(extraArgs) && extraArgs.length) args.push(...extraArgs);
      return args;
    },
  },
  {
    id: "codex",
    name: "Codex",
    binEnv: "CODER_CODEX_BIN",
    defaultBin: "codex",
    supportsResume: true,
    // Interactive app-server: turn/start.model sticks on later turns
    // (live 2026-09-10). exec --json resume still ignores -m; those
    // paths (workflow / ask / commitmsg) never use sessionIdForResume.
    // Interactive turns use a private `codex app-server` and `turn/steer`
    // (#1170). Do not fake steer by kill+resume. Queue remains idle follow-up.
    supportsSteer: true,
    // Interactive app-server uses approvalPolicy on-request (#1208).
    // Do not flip exec AskForApproval to on-request: workflow / ask /
    // commitmsg stay runCodex exec --json with never-policy.
    // 2026-12-15: codex 0.177.3 models_cache lists gpt-6.3-astra at
    // priority 1 (recommended here) and adds gpt-6.1-terra.
    // GPT-6.2 Sol / Astra: bundled catalog in codex 0.170.0 (2026-11-18),
    // minimal_client_version 0.166.0. Sol is priority 1 and recommended;
    // GPT-6.1 Sol (DevDay 2026-09-29) drops to previous generation.
    // Keep previous-generation entries for existing installations: spark
    // and gpt-6-terra are absent from the 0.159.2 list, gpt-5.5 is hidden
    // there and retires from Codex on 2026-10-14. gpt-5.4 / gpt-5.4-mini
    // are omitted. gpt-reserve / codex-auto-review are visibility=hide.
    // contextTokens are cache context_window (not max_context_window).
    models: [
      "gpt-6.3-astra",
      "gpt-6.2-sol",
      "gpt-6.2-astra",
      "gpt-6.1-terra",
      "gpt-6.1-sol",
      "gpt-6-astra",
      "gpt-6-sol",
      "gpt-6-terra",
      "gpt-6-luna",
      "gpt-5.6-sol",
      "gpt-5.6-terra",
      "gpt-5.6-luna",
      "gpt-5.5",
      "gpt-5.3-codex-spark",
    ],
    modelInfo: [
      {
        id: "gpt-6.3-astra",
        label: "GPT-6.3-Astra",
        description: "Our most capable and intuitive model.",
        vendor: "OpenAI",
        recommended: true,
        contextTokens: 272_000,
        efforts: CODEX_ASTRA_63_EFFORTS.slice(),
        // Cache also lists "audio"; Solenta only attaches text and images.
        inputModalities: CODEX_TEXT_IMAGE.slice(),
        fast: true,
      },
      {
        id: "gpt-6.2-sol",
        label: "GPT-6.2-Sol",
        description: "Fast, go-to model for coding and everyday work.",
        vendor: "OpenAI",
        minCli: "0.166.0",
        contextTokens: 500_000,
        efforts: CODEX_SOL_TERRA_EFFORTS.slice(),
        inputModalities: CODEX_TEXT_IMAGE.slice(),
        fast: true,
      },
      {
        id: "gpt-6.2-astra",
        label: "GPT-6.2-Astra",
        description: "Previous generation model for complex coding and professional work.",
        vendor: "OpenAI",
        minCli: "0.166.0",
        contextTokens: 272_000,
        efforts: CODEX_SOL_TERRA_EFFORTS.slice(),
        inputModalities: CODEX_TEXT_IMAGE.slice(),
        fast: true,
      },
      {
        id: "gpt-6.1-terra",
        label: "GPT-6.1 Terra",
        description: "Efficient model that excels at visual understanding and computer use.",
        vendor: "OpenAI",
        contextTokens: 500_000,
        efforts: CODEX_SOL_TERRA_EFFORTS.slice(),
        inputModalities: CODEX_TEXT_IMAGE.slice(),
        fast: true,
      },
      {
        id: "gpt-6.1-sol",
        label: "GPT-6.1-Sol",
        description: "Previous generation model for coding and everyday work.",
        vendor: "OpenAI",
        minCli: "0.159.0",
        contextTokens: 500_000,
        efforts: CODEX_SOL_TERRA_EFFORTS.slice(),
        inputModalities: CODEX_TEXT_IMAGE.slice(),
        fast: true,
      },
      {
        id: "gpt-6-astra",
        label: "GPT-6-Astra",
        description: "Previous generation model for complex coding and professional work.",
        vendor: "OpenAI",
        contextTokens: 272_000,
        efforts: CODEX_SOL_TERRA_EFFORTS.slice(),
        inputModalities: CODEX_TEXT_IMAGE.slice(),
        fast: true,
      },
      {
        id: "gpt-6-sol",
        label: "GPT-6-Sol",
        description: "Previous generation workhorse model.",
        vendor: "OpenAI",
        contextTokens: 272_000,
        efforts: CODEX_SOL_TERRA_EFFORTS.slice(),
        inputModalities: CODEX_TEXT_IMAGE.slice(),
        fast: true,
      },
      {
        id: "gpt-6-terra",
        label: "GPT-6-Terra",
        description: "GPT-6 Terra; availability depends on your Codex account.",
        vendor: "OpenAI",
        // Requested id, absent from the local 0.155.0 cache. Use provider
        // defaults until its capabilities are published.
      },
      {
        id: "gpt-6-luna",
        label: "GPT-6-Luna",
        description: "Fast and affordable model for easier tasks.",
        vendor: "OpenAI",
        contextTokens: 272_000,
        efforts: CODEX_LUNA_EFFORTS.slice(),
        inputModalities: CODEX_TEXT_IMAGE.slice(),
        fast: true,
      },
      {
        id: "gpt-5.6-sol",
        label: "GPT-5.6-Sol",
        description: "Older generation workhorse model.",
        vendor: "OpenAI",
        contextTokens: 272_000,
        efforts: CODEX_SOL_TERRA_EFFORTS.slice(),
        inputModalities: CODEX_TEXT_IMAGE.slice(),
        fast: true,
      },
      {
        id: "gpt-5.6-terra",
        label: "GPT-5.6-Terra",
        description: "Older balanced model for straightforward work.",
        vendor: "OpenAI",
        contextTokens: 272_000,
        efforts: CODEX_SOL_TERRA_EFFORTS.slice(),
        inputModalities: CODEX_TEXT_IMAGE.slice(),
        fast: true,
      },
      {
        id: "gpt-5.6-luna",
        label: "GPT-5.6-Luna",
        description: "Older fast and efficient model.",
        vendor: "OpenAI",
        contextTokens: 272_000,
        efforts: CODEX_LUNA_EFFORTS.slice(),
        inputModalities: CODEX_TEXT_IMAGE.slice(),
        fast: true,
      },
      {
        id: "gpt-5.5",
        label: "GPT-5.5",
        description: "Legacy coding model; leaves Codex on 2026-10-14.",
        vendor: "OpenAI",
        contextTokens: 272_000,
        efforts: CODEX_55_EFFORTS.slice(),
        inputModalities: CODEX_TEXT_IMAGE.slice(),
        fast: true,
      },
      {
        id: "gpt-5.3-codex-spark",
        label: "GPT-5.3-Codex-Spark",
        description: "Ultra-fast coding model.",
        vendor: "OpenAI",
        contextTokens: 128_000,
        efforts: CODEX_55_EFFORTS.slice(),
        // Live cache input_modalities is ["text"] only. Do not invent images.
        inputModalities: CODEX_TEXT_ONLY.slice(),
      },
    ],
    // Union of per-model lists (fallback for Default / custom ids).
    // Astra/Sol/Terra add ultra (parallel subagents); Luna stops at max;
    // 5.5 / spark stop at xhigh.
    efforts: CODEX_EFFORTS.slice(),
    supportsSearch: true,
    supportsPlanModel: true,
    // Issue #170: exec defaults to read-only unless we pass --sandbox.
    permissionModes: ALL_PERMISSION_MODES.slice(),
    kind: "codex-json",
    buildArgs({
      prompt,
      sessionId,
      model,
      reasoningEffort,
      webSearch,
      fast,
      permissionMode,
      images,
    }) {
      const args = sessionId
        ? ["exec", "resume", String(sessionId)]
        : ["exec"];
      // `-i, --image <FILE>...` is greedy. Sit it after exec (and resume
      // id) and before the next flag so FILE... cannot swallow the prompt.
      if (codexModelAcceptsImages(model)) {
        const paths = [];
        if (Array.isArray(images)) {
          for (const p of images) {
            if (typeof p === "string" && p) paths.push(p);
          }
        }
        if (paths.length) args.push("-i", ...paths);
      }
      args.push("--json", "--skip-git-repo-check");
      if (model) {
        args.push("-m", String(model));
      }
      maybeEmitEffort(
        honouredEfforts(getProvider("codex"), model),
        reasoningEffort,
        (level) => {
          // Single-arg form for -c: one key=value token, never open-ended.
          args.push("-c", `model_reasoning_effort=${level}`);
        },
      );
      // Issue #174 used `exec --search`. Codex 0.152.0 rejects that after
      // `exec` / `exec resume` (issue #799). `-c web_search=live` is the
      // exec-mode equivalent and is legal on both paths.
      if (webSearch === true) {
        args.push("-c", "web_search=live");
      }
      // models_cache.json service_tiers id "priority" is the "Fast" tier.
      if (fast === true && modelSupportsFast(getProvider("codex"), model)) {
        args.push("-c", "service_tier=priority");
      }
      // Fresh `exec` defaults to read-only without --sandbox (issue #170).
      // `exec resume` on Codex 0.152.0 rejects --sandbox (issue #795); the
      // session keeps the sandbox from the first turn.
      if (!sessionId) {
        args.push("--sandbox", codexSandboxFor(permissionMode));
      }
      args.push(String(prompt ?? ""));
      return args;
    },
  },
  {
    id: "grok",
    name: "Grok",
    binEnv: "CODER_GROK_BIN",
    defaultBin: "grok",
    supportsResume: true,
    // Live `grok models` (1.0.5) + ~/.grok/models_cache.json. Ids, labels,
    // descriptions, context_window, and per-model reasoning_efforts copied
    // from the cache; 4.7 added from the 2026-09-22 cache.
    // 1.0.112 (2026-12-15): grok-4.7-build-fast (2x price) added.
    models: ["grok-4.7", "grok-4.7-build-fast", "grok-4.6", "grok-4.5"],
    modelInfo: [
      {
        id: "grok-4.7",
        label: "Grok 4.7",
        description: "SpaceXAI's latest frontier model",
        vendor: "xAI",
        recommended: true,
        contextTokens: 500000,
        efforts: GROK_46_EFFORTS.slice(),
      },
      {
        id: "grok-4.7-build-fast",
        label: "Grok 4.7 Fast",
        description: "Fast variant. 2x the price.",
        vendor: "xAI",
        contextTokens: 500000,
        efforts: GROK_46_EFFORTS.slice(),
      },
      {
        id: "grok-4.6",
        label: "Grok 4.6",
        description: "xAI coding agent with tool use",
        vendor: "xAI",
        contextTokens: 500000,
        efforts: GROK_46_EFFORTS.slice(),
      },
      {
        id: "grok-4.5",
        label: "Grok 4.5",
        description: "xAI coding agent with tool use",
        vendor: "xAI",
        contextTokens: 500000,
        efforts: GROK_45_EFFORTS.slice(),
      },
    ],
    // Live CLI: unknown effort level 'bogus'; use one of: xhigh, high, medium, low
    efforts: GROK_46_EFFORTS.slice(),
    // Headless -p has no prompt channel, so default/acceptEdits cannot ask.
    // plan and bypassPermissions are real; asking modes remap in buildArgs
    // so a leftover stored "default" does not auto-cancel the run (#549).
    permissionModes: ["plan", "bypassPermissions"],
    kind: "claude-stream",
    /**
     * Grok CLI: options first, then -p/--single <PROMPT> last so the prompt
     * token cannot be eaten by a following flag. Output format is
     * streaming-messages-json (NDJSON identical to claude stream-json).
     * Effort via --reasoning-effort <level> (alias --effort).
     * No --verbose and no --mcp-config (Solenta-spawned runs use a
     * per-thread GROK_HOME overlay; ensureGrokMcpConfig is the ssh/WSL
     * fallback into ~/.grok/config.toml). --include-partial-messages is
     * required for live thinking/tool deltas (issue #751); without it
     * grok only emits a complete assistant message after the model
     * response, so the UI sits on "Agent working…".
     *
     * Permission modes: headless -p has NO prompt channel (no
     * --permission-prompt-tool / stream-json input like claude), so any mode
     * that would ask auto-cancels the gated tool and the run dies with
     * `errors: ["cancelled"]` — Solenta then shows "Run stopped" (#549).
     * grok 1.0.5 treats `--permission-mode auto` as `default` (init event
     * reports default; bash is "User cancelled"). Map asking modes to
     * bypassPermissions + --always-approve, which 1.0.5 actually honors
     * (issue #578). plan passes through; explicit bypassPermissions is
     * already unprompted so the extra flag is not added.
     */
    buildArgs({ prompt, sessionId, permissionMode, model, reasoningEffort, extraArgs }) {
      const mode = String(permissionMode || "default");
      const asking = mode === "default" || mode === "acceptEdits";
      const headlessMode = asking ? "bypassPermissions" : mode;
      const args = [
        "--output-format",
        "streaming-messages-json",
        "--include-partial-messages",
        "--permission-mode",
        headlessMode,
        // Grok 1.0.13 drains managed background tasks for up to 600s after
        // end_turn, then kills them before emitting result. A preview meant
        // to outlive this turn must not belong to that task manager.
        "--rules",
        "Solenta runs Grok in headless single-turn mode. For a dev server or " +
          "preview the user wants left running after your reply, use Solenta's " +
          "dev-server tools when available, otherwise launch a detached OS " +
          "process within your normal tool permissions, with stdin closed and " +
          "stdout/stderr redirected to a log. Use a bounded readiness check " +
          "and report its PID and log. Do not use background:true or a monitor " +
          "solely to keep that preview alive: Grok waits for managed tasks " +
          "after your reply and later kills them, delaying queued follow-ups. " +
          "Keep normal foreground/background command semantics for finite " +
          "work and explicit requests to wait or monitor; do not detach those.",
      ];
      if (asking) args.push("--always-approve");
      if (model) {
        args.push("-m", String(model));
      }
      if (sessionId) {
        args.push("--resume", String(sessionId));
      }
      maybeEmitEffort(
        honouredEfforts(getProvider("grok"), model),
        reasoningEffort,
        (level) => {
          args.push("--reasoning-effort", level);
        },
      );
      // Extra launch arguments (#1780) join before the trailing prompt.
      if (Array.isArray(extraArgs) && extraArgs.length) args.push(...extraArgs);
      // -p/--single takes the prompt as its value; keep it last.
      args.push("-p", String(prompt ?? ""));
      return args;
    },
  },
  {
    id: "opencode",
    name: "OpenCode",
    binEnv: "CODER_OPENCODE_BIN",
    defaultBin: "opencode",
    supportsResume: true,
    // Live `opencode models` (v1.17.12, 2026-09-03, after --refresh) free
    // Zen list. Labels and `limit.context` from `opencode models --verbose`;
    // descriptions from ~/.cache/opencode/models.json (verbose omits them).
    // Vendors are the model makers when the description names one; otherwise
    // OpenCode. Efforts = variant keys ∩ ReasoningEffort; empty variants hide
    // the pill. Ids are provider/model as required by -m.
    models: [
      "opencode/big-pickle",
      "opencode/ling-3.0-flash-fin-free",
      "opencode/mimo-v2.5-free",
      "opencode/muse-spark-1.2-contributor-free",
      "opencode/muse-spark-1.3-contributor-free",
      "opencode/nemotron-3-ultra-free",
      "opencode/nemotron-3.5-lightning-free",
    ],
    modelInfo: [
      {
        id: "opencode/big-pickle",
        label: "Big Pickle",
        description:
          "Reasoning model for deliberate analysis, multi-step problem solving, and tool use",
        vendor: "OpenCode",
        contextTokens: 200000,
        efforts: [],
      },
      {
        id: "opencode/ling-3.0-flash-fin-free",
        label: "Ling 3.0 Flash Fin Free",
        description:
          "Finance-enhanced model for financial research, multi-step investment workflows, and long-horizon planning and execution",
        vendor: "InclusionAI",
        contextTokens: 262144,
        efforts: OPENCODE_LMH.slice(),
      },
      {
        id: "opencode/mimo-v2.5-free",
        label: "MiMo V2.5 Free",
        description: "MiMo omni model for text, image, video, audio, and agents",
        vendor: "Xiaomi",
        contextTokens: 200000,
        efforts: OPENCODE_LMH.slice(),
      },
      {
        id: "opencode/muse-spark-1.2-contributor-free",
        label: "Muse Spark 1.2 Free",
        description:
          "Muse Spark 1.2 is a coding-focused update to Muse Spark 1.1 with improvements in code generation, complex debugging, codebase understanding, and end-to-end developer workflows.",
        vendor: "OpenCode",
        contextTokens: 1048576,
        // Verbose variants also list `none` (not in ReasoningEffort).
        efforts: OPENCODE_LMHX.slice(),
      },
      {
        id: "opencode/muse-spark-1.3-contributor-free",
        label: "Muse Spark 1.3 Free",
        description:
          "Muse Spark 1.3 is a multimodal reasoning model from Meta for coding and agentic workflows.",
        vendor: "Meta",
        recommended: true,
        contextTokens: 1048576,
        // Verbose variants also list `none` (not in ReasoningEffort).
        efforts: OPENCODE_LMHX.slice(),
      },
      {
        id: "opencode/nemotron-3-ultra-free",
        label: "Nemotron 3 Ultra Free",
        description:
          "Largest Nemotron 3 model for maximum open-weight reasoning and agent accuracy",
        vendor: "NVIDIA",
        contextTokens: 1000000,
        efforts: OPENCODE_LMH.slice(),
      },
      {
        id: "opencode/nemotron-3.5-lightning-free",
        label: "Nemotron 3.5 Lightning Free",
        description:
          "Fast NVIDIA Nemotron MoE for reliable agentic tasks across enterprise workloads",
        vendor: "NVIDIA",
        contextTokens: 262144,
        efforts: OPENCODE_LMH.slice(),
      },
    ],
    // Fallback for Default / custom: hide the pill. Per-model variants
    // populate ModelInfo.efforts; buildArgs emits --variant from those.
    efforts: [],
    supportsAgents: true,
    // `opencode run --auto` auto-approves non-denied permissions. No plan
    // flag. Accept-edits is the same lever as full access. Interactive
    // local turns use `opencode serve` instead (opencode-serve.js, #451):
    // default asks via the permission card, full access answers "once".
    permissionModes: ["default", "bypassPermissions"],
    kind: "opencode-json",
    /**
     * Custom model ids allowed (format provider/model).
     * Resume via -s <sessionID>; model override via -m provider/model.
     * `--thinking` so `type: "reasoning"` parts land on stdout (issue #751).
     * Prompt is the last argv element.
     * Live `opencode run --help` (1.17.12): `-f, --file` is a yargs array
     * of files to attach. Sit it after `run` and before `--format` so the
     * array cannot swallow the trailing prompt. Folders stay in the
     * prompt-path section (no folder flag).
     */
    buildArgs({
      prompt,
      sessionId,
      model,
      reasoningEffort,
      permissionMode,
      files,
      agent,
      extraArgs,
    }) {
      const args = ["run"];
      const paths = [];
      if (Array.isArray(files)) {
        for (const p of files) {
          if (typeof p === "string" && p) paths.push(p);
        }
      }
      // `-f, --file` is a yargs array. Sit it after run and before the
      // next flag so FILE... cannot swallow the prompt.
      if (paths.length) {
        args.push("-f", ...paths);
      }
      args.push("--format", "json", "--thinking");
      if (sessionId) {
        args.push("-s", String(sessionId));
      }
      if (model) {
        args.push("-m", String(model));
      }
      if (agent) {
        args.push("--agent", String(agent));
      }
      maybeEmitEffort(
        honouredEfforts(getProvider("opencode"), model),
        reasoningEffort,
        (level) => {
          args.push("--variant", level);
        },
      );
      if (opencodeAuto(permissionMode)) {
        args.push("--auto");
      }
      // Extra launch arguments (#1780) join before the trailing prompt.
      if (Array.isArray(extraArgs) && extraArgs.length) args.push(...extraArgs);
      args.push(String(prompt ?? ""));
      return args;
    },
  },
  {
    id: "kimi",
    name: "Kimi Code",
    binEnv: "CODER_KIMI_BIN",
    defaultBin: "kimi",
    supportsResume: true,
    // From ~/.kimi-code/config.toml. Ids are the [models."..."] ALIAS KEYS:
    // -m takes the alias, and a bare model value fails loudly (verified:
    // `-m k3` → config.invalid "not configured in config.toml", while
    // `-m kimi-code/k3` runs). Labels from display_name.
    models: [
      "kimi-code/k3",
      "kimi-code/k3-256k",
      "kimi-code/kimi-for-coding",
      "kimi-code/kimi-for-coding-highspeed",
    ],
    modelInfo: [
      {
        id: "kimi-code/k3",
        label: "K3",
        description: "Default Kimi coding model (1M context)",
        vendor: "Moonshot",
        recommended: true,
        contextTokens: 1000000,
        efforts: KIMI_K3_EFFORTS.slice(),
      },
      {
        id: "kimi-code/k3-256k",
        label: "K3-256k",
        description: "K3 with a 256k context window",
        vendor: "Moonshot",
        contextTokens: 256000,
        efforts: KIMI_K3_EFFORTS.slice(),
      },
      {
        id: "kimi-code/kimi-for-coding",
        label: "K2.7 Coding",
        description: "Coding-tuned Kimi (K2.7)",
        vendor: "Moonshot",
        efforts: [],
      },
      {
        id: "kimi-code/kimi-for-coding-highspeed",
        label: "K2.7 Coding Highspeed",
        description: "Faster coding-tuned Kimi (K2.7)",
        vendor: "Moonshot",
        efforts: [],
      },
    ],
    // From per-model support_efforts in ~/.kimi-code/config.toml (k3 family).
    // kimi-for-coding aliases have no support_efforts. kimi has NO CLI
    // effort flag (verified 0.31.1: --effort etc. all rejected); effortVia
    // "env" means the runner sets KIMI_MODEL_THINKING_EFFORT (kimi 0.39,
    // #451) instead of emitting argv.
    efforts: KIMI_K3_EFFORTS.slice(),
    effortVia: "env",
    // -p cannot combine with -y/--auto/--plan (verified live). Prompt mode
    // always runs tools unprompted, so the only honest label is full access.
    permissionModes: ["bypassPermissions"],
    kind: "kimi-stream",
    /**
     * Kimi HAS per-session resume: the stream's meta resume hint carries a
     * session_id and -S <id> resumes it (verified live; recalled the prior
     * turn). Never emit -c: it continues the last session in the working
     * directory, which is shared by every no-worktree thread in a project
     * (issue #220). The leftover store sentinel "cwd" is treated as no
     * session, not as -S cwd.
     *
     * Permission flags: -p CANNOT combine with -y or --auto ("error: Cannot
     * combine --prompt with --yolo/--auto", verified live). Prompt mode runs
     * tools unprompted regardless, so no flag is emitted and the permission
     * mode is effectively ignored by kimi one-shot turns.
     *
     * Prompt is the last argv element (-p value).
     */
    buildArgs({ prompt, sessionId, model, reasoningEffort }) {
      const args = ["--output-format", "stream-json"];
      if (model) {
        args.push("-m", String(model));
      }
      if (sessionId && sessionId !== "cwd") {
        args.push("-S", String(sessionId));
      }
      // Effort goes via env (effortVia "env"), NEVER argv: kimi
      // 0.31.1 rejects every effort-shaped flag with "unknown option".
      maybeEmitEffort([], reasoningEffort, () => {
        args.push("--effort", "should-not-appear");
      });
      args.push("-p", String(prompt ?? ""));
      return args;
    },
  },
  {
    id: "cursor",
    name: "Cursor",
    binEnv: "CODER_CURSOR_BIN",
    // Never "agent": grok also ships `agent` on PATH.
    defaultBin: "cursor-agent",
    supportsResume: true,
    // Live cursor-agent --list-models (2026.09.02-c22c1a3). Ids, labels,
    // descriptions, vendors, and contextTokens copied from the catalog;
    // auto is recommended. Effort is baked into the model id.
    // Grok 4.7 / Opus 5.5 additions: --list-models on 2026-09-22.
    // Do not invent gpt-6-astra / gpt-6-* ids; this CLI does not list them
    // (Codex 0.153.2 does).
    models: [
      "auto",
      "grok-4.7-low",
      "grok-4.7-low-fast",
      "grok-4.7-medium",
      "grok-4.7-medium-fast",
      "grok-4.7-high",
      "grok-4.7-high-fast",
      "grok-4.7-xhigh",
      "grok-4.7-xhigh-fast",
      "claude-opus-5-5-low",
      "claude-opus-5-5-low-fast",
      "claude-opus-5-5-medium",
      "claude-opus-5-5-medium-fast",
      "claude-opus-5-5-high",
      "claude-opus-5-5-high-fast",
      "claude-opus-5-5-xhigh",
      "claude-opus-5-5-xhigh-fast",
      "claude-opus-5-5-max",
      "claude-opus-5-5-max-fast",
      "gpt-5.3-codex-low",
      "gpt-5.3-codex-low-fast",
      "gpt-5.3-codex",
      "gpt-5.3-codex-fast",
      "gpt-5.3-codex-high",
      "gpt-5.3-codex-high-fast",
      "gpt-5.3-codex-xhigh",
      "gpt-5.3-codex-xhigh-fast",
      "gpt-5.2",
      "cursor-grok-4.6-high-fast",
      "composer-2.5",
      "claude-opus-5-thinking-high",
      "claude-opus-5-thinking-high-fast",
      "gpt-5.6-sol-high",
      "gpt-5.6-sol-high-fast",
      "gpt-5.6-sol-xhigh",
      "gpt-5.6-sol-xhigh-fast",
      "claude-fable-5-thinking-high",
      "claude-fable-5-thinking-xhigh",
      "gemini-3.7-flash-high",
      "claude-sonnet-5-thinking-high",
      "claude-sonnet-5-thinking-xhigh",
      "gpt-5.6-luna-high",
      "cursor-grok-4.6-low",
      "cursor-grok-4.6-low-fast",
      "cursor-grok-4.6-medium",
      "cursor-grok-4.6-medium-fast",
      "cursor-grok-4.6-high",
      "cursor-grok-4.6-xhigh",
      "cursor-grok-4.6-xhigh-fast",
      "composer-2.5-fast",
      "claude-opus-5-low",
      "claude-opus-5-low-fast",
      "claude-opus-5-medium",
      "claude-opus-5-medium-fast",
      "claude-opus-5-high",
      "claude-opus-5-high-fast",
      "claude-opus-5-thinking-low",
      "claude-opus-5-thinking-low-fast",
      "claude-opus-5-thinking-medium",
      "claude-opus-5-thinking-medium-fast",
      "claude-opus-5-thinking-xhigh",
      "claude-opus-5-thinking-xhigh-fast",
      "claude-opus-5-thinking-max",
      "claude-opus-5-thinking-max-fast",
      "claude-opus-4-8-low",
      "claude-opus-4-8-low-fast",
      "claude-opus-4-8-medium",
      "claude-opus-4-8-medium-fast",
      "claude-opus-4-8-high",
      "claude-opus-4-8-high-fast",
      "claude-opus-4-8-xhigh",
      "claude-opus-4-8-xhigh-fast",
      "claude-opus-4-8-max",
      "claude-opus-4-8-max-fast",
      "claude-opus-4-8-thinking-low",
      "claude-opus-4-8-thinking-low-fast",
      "claude-opus-4-8-thinking-medium",
      "claude-opus-4-8-thinking-medium-fast",
      "claude-opus-4-8-thinking-high",
      "claude-opus-4-8-thinking-high-fast",
      "claude-opus-4-8-thinking-xhigh",
      "claude-opus-4-8-thinking-xhigh-fast",
      "claude-opus-4-8-thinking-max",
      "claude-opus-4-8-thinking-max-fast",
      "gpt-5.6-sol-none",
      "gpt-5.6-sol-none-fast",
      "gpt-5.6-sol-low",
      "gpt-5.6-sol-low-fast",
      "gpt-5.6-sol-medium",
      "gpt-5.6-sol-medium-fast",
      "gpt-5.6-sol-max",
      "gpt-5.6-sol-max-fast",
      "gpt-5.5-none",
      "gpt-5.5-none-fast",
      "gpt-5.5-low",
      "gpt-5.5-low-fast",
      "gpt-5.5-medium",
      "gpt-5.5-medium-fast",
      "gpt-5.5-high",
      "gpt-5.5-high-fast",
      "gpt-5.5-extra-high",
      "gpt-5.5-extra-high-fast",
      "claude-fable-5-1-low",
      "claude-fable-5-1-medium",
      "claude-fable-5-1-high",
      "claude-fable-5-1-xhigh",
      "claude-fable-5-1-max",
      "claude-fable-5-1-thinking-low",
      "claude-fable-5-1-thinking-medium",
      "claude-fable-5-1-thinking-high",
      "claude-fable-5-1-thinking-xhigh",
      "claude-fable-5-1-thinking-max",
      "claude-fable-5-low",
      "claude-fable-5-medium",
      "claude-fable-5-high",
      "claude-fable-5-xhigh",
      "claude-fable-5-max",
      "claude-fable-5-thinking-low",
      "claude-fable-5-thinking-medium",
      "claude-fable-5-thinking-max",
      "gemini-3.8-flash-low",
      "gemini-3.8-flash-medium",
      "gemini-3.8-flash-high",
      "gemini-3.7-flash-low",
      "gemini-3.7-flash-medium",
      "gpt-5.6-terra-none",
      "gpt-5.6-terra-none-fast",
      "gpt-5.6-terra-low",
      "gpt-5.6-terra-low-fast",
      "gpt-5.6-terra-medium",
      "gpt-5.6-terra-medium-fast",
      "gpt-5.6-terra-high",
      "gpt-5.6-terra-high-fast",
      "gpt-5.6-terra-xhigh",
      "gpt-5.6-terra-xhigh-fast",
      "gpt-5.6-terra-max",
      "gpt-5.6-terra-max-fast",
      "claude-sonnet-5-low",
      "claude-sonnet-5-medium",
      "claude-sonnet-5-high",
      "claude-sonnet-5-xhigh",
      "claude-sonnet-5-max",
      "claude-sonnet-5-thinking-low",
      "claude-sonnet-5-thinking-medium",
      "claude-sonnet-5-thinking-max",
      "claude-4.6-sonnet-medium",
      "claude-4.6-sonnet-medium-thinking",
      "claude-opus-4-7-low",
      "claude-opus-4-7-low-fast",
      "claude-opus-4-7-medium",
      "claude-opus-4-7-medium-fast",
      "claude-opus-4-7-high",
      "claude-opus-4-7-high-fast",
      "claude-opus-4-7-xhigh",
      "claude-opus-4-7-xhigh-fast",
      "claude-opus-4-7-max",
      "claude-opus-4-7-max-fast",
      "claude-opus-4-7-thinking-low",
      "claude-opus-4-7-thinking-low-fast",
      "claude-opus-4-7-thinking-medium",
      "claude-opus-4-7-thinking-medium-fast",
      "claude-opus-4-7-thinking-high",
      "claude-opus-4-7-thinking-high-fast",
      "claude-opus-4-7-thinking-xhigh",
      "claude-opus-4-7-thinking-xhigh-fast",
      "claude-opus-4-7-thinking-max",
      "claude-opus-4-7-thinking-max-fast",
      "gpt-5.4-low",
      "gpt-5.4-medium",
      "gpt-5.4-medium-fast",
      "gpt-5.4-high",
      "gpt-5.4-high-fast",
      "gpt-5.4-xhigh",
      "gpt-5.4-xhigh-fast",
      "claude-4.6-opus-high",
      "claude-4.6-opus-max",
      "claude-4.6-opus-high-thinking",
      "claude-4.6-opus-max-thinking",
      "claude-4.5-opus-high",
      "claude-4.5-opus-high-thinking",
      "gpt-5.2-low",
      "gpt-5.2-low-fast",
      "gpt-5.2-fast",
      "gpt-5.2-high",
      "gpt-5.2-high-fast",
      "gpt-5.2-xhigh",
      "gpt-5.2-xhigh-fast",
      "gpt-5.6-luna-none",
      "gpt-5.6-luna-none-fast",
      "gpt-5.6-luna-low",
      "gpt-5.6-luna-low-fast",
      "gpt-5.6-luna-medium",
      "gpt-5.6-luna-medium-fast",
      "gpt-5.6-luna-high-fast",
      "gpt-5.6-luna-xhigh",
      "gpt-5.6-luna-xhigh-fast",
      "gpt-5.6-luna-max",
      "gpt-5.6-luna-max-fast",
      "gemini-3.6-flash-minimal",
      "gemini-3.6-flash-low",
      "gemini-3.6-flash-medium",
      "gemini-3.6-flash-high",
      "gemini-3.1-pro",
      "gpt-5.4-mini-none",
      "gpt-5.4-mini-low",
      "gpt-5.4-mini-medium",
      "gpt-5.4-mini-high",
      "gpt-5.4-mini-xhigh",
      "gpt-5.4-nano-none",
      "gpt-5.4-nano-low",
      "gpt-5.4-nano-medium",
      "gpt-5.4-nano-high",
      "gpt-5.4-nano-xhigh",
      "claude-4.5-sonnet",
      "claude-4.5-sonnet-thinking",
      "gpt-5.1-low",
      "gpt-5.1",
      "gpt-5.1-high",
      "gemini-3-flash",
      "gemini-3.5-flash",
      "claude-4-sonnet",
      "claude-4-sonnet-thinking",
      "gpt-5-mini",
      "kimi-k3-low",
      "kimi-k3-high",
      "kimi-k3-max",
      "kimi-k2.7-code",
      "glm-5.2-high",
      "glm-5.2-max",
    ],
    modelInfo: [
      {
        id: "auto",
        label: "Auto",
        description: "Cursor picks a model for the task",
        vendor: "Cursor",
        recommended: true,
      },
      { id: "grok-4.7-low", label: "Grok 4.7 Low", description: "Grok 4.7 Low", vendor: "xAI" },
      { id: "grok-4.7-low-fast", label: "Grok 4.7 Low Fast", description: "Grok 4.7 Low Fast", vendor: "xAI" },
      { id: "grok-4.7-medium", label: "Grok 4.7 Medium", description: "Grok 4.7 Medium", vendor: "xAI" },
      { id: "grok-4.7-medium-fast", label: "Grok 4.7 Medium Fast", description: "Grok 4.7 Medium Fast", vendor: "xAI" },
      { id: "grok-4.7-high", label: "Grok 4.7 High", description: "Grok 4.7 High", vendor: "xAI" },
      { id: "grok-4.7-high-fast", label: "Grok 4.7 High Fast", description: "Grok 4.7 High Fast", vendor: "xAI" },
      { id: "grok-4.7-xhigh", label: "Grok 4.7 Extra High", description: "Grok 4.7 Extra High", vendor: "xAI" },
      { id: "grok-4.7-xhigh-fast", label: "Grok 4.7 Extra High Fast", description: "Grok 4.7 Extra High Fast", vendor: "xAI" },
      { id: "claude-opus-5-5-low", label: "Claude Opus 5.5 1M Low", description: "Claude Opus 5.5 1M Low", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-5-5-low-fast", label: "Claude Opus 5.5 1M Low Fast", description: "Claude Opus 5.5 1M Low Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-5-5-medium", label: "Claude Opus 5.5 1M", description: "Claude Opus 5.5 1M", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-5-5-medium-fast", label: "Claude Opus 5.5 1M Fast", description: "Claude Opus 5.5 1M Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-5-5-high", label: "Claude Opus 5.5 1M High", description: "Claude Opus 5.5 1M High", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-5-5-high-fast", label: "Claude Opus 5.5 1M High Fast", description: "Claude Opus 5.5 1M High Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-5-5-xhigh", label: "Claude Opus 5.5 1M Extra High", description: "Claude Opus 5.5 1M Extra High", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-5-5-xhigh-fast", label: "Claude Opus 5.5 1M Extra High Fast", description: "Claude Opus 5.5 1M Extra High Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-5-5-max", label: "Claude Opus 5.5 1M Max", description: "Claude Opus 5.5 1M Max", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-5-5-max-fast", label: "Claude Opus 5.5 1M Max Fast", description: "Claude Opus 5.5 1M Max Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "gpt-5.3-codex-low", label: "Codex 5.3 Low", description: "Codex 5.3 Low", vendor: "OpenAI" },
      { id: "gpt-5.3-codex-low-fast", label: "Codex 5.3 Low Fast", description: "Codex 5.3 Low Fast", vendor: "OpenAI" },
      { id: "gpt-5.3-codex", label: "Codex 5.3", description: "Codex 5.3", vendor: "OpenAI" },
      { id: "gpt-5.3-codex-fast", label: "Codex 5.3 Fast", description: "Codex 5.3 Fast", vendor: "OpenAI" },
      { id: "gpt-5.3-codex-high", label: "Codex 5.3 High", description: "Codex 5.3 High", vendor: "OpenAI" },
      { id: "gpt-5.3-codex-high-fast", label: "Codex 5.3 High Fast", description: "Codex 5.3 High Fast", vendor: "OpenAI" },
      { id: "gpt-5.3-codex-xhigh", label: "Codex 5.3 Extra High", description: "Codex 5.3 Extra High", vendor: "OpenAI" },
      { id: "gpt-5.3-codex-xhigh-fast", label: "Codex 5.3 Extra High Fast", description: "Codex 5.3 Extra High Fast", vendor: "OpenAI" },
      { id: "gpt-5.2", label: "GPT-5.2", description: "GPT-5.2", vendor: "OpenAI" },
      { id: "cursor-grok-4.6-high-fast", label: "Cursor Grok 4.6 Fast", description: "Cursor Grok 4.6 Fast", vendor: "xAI" },
      { id: "composer-2.5", label: "Composer 2.5", description: "Composer 2.5", vendor: "Cursor" },
      { id: "claude-opus-5-thinking-high", label: "Claude Opus 5 1M Thinking", description: "Claude Opus 5 1M Thinking", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-5-thinking-high-fast", label: "Claude Opus 5 1M Thinking Fast", description: "Claude Opus 5 1M Thinking Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "gpt-5.6-sol-high", label: "GPT-5.6 Sol 1M High", description: "GPT-5.6 Sol 1M High", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.6-sol-high-fast", label: "GPT-5.6 Sol High Fast", description: "GPT-5.6 Sol High Fast", vendor: "OpenAI" },
      { id: "gpt-5.6-sol-xhigh", label: "GPT-5.6 Sol 1M Extra High", description: "GPT-5.6 Sol 1M Extra High", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.6-sol-xhigh-fast", label: "GPT-5.6 Sol Extra High Fast", description: "GPT-5.6 Sol Extra High Fast", vendor: "OpenAI" },
      { id: "claude-fable-5-thinking-high", label: "Claude Fable 5 1M Thinking (NO ZDR)", description: "Claude Fable 5 1M Thinking (NO ZDR)", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-fable-5-thinking-xhigh", label: "Claude Fable 5 1M Extra High Thinking (NO ZDR)", description: "Claude Fable 5 1M Extra High Thinking (NO ZDR)", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "gemini-3.7-flash-high", label: "Gemini 3.7 Flash", description: "Gemini 3.7 Flash", vendor: "Google" },
      { id: "claude-sonnet-5-thinking-high", label: "Claude Sonnet 5 1M Thinking", description: "Claude Sonnet 5 1M Thinking", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-sonnet-5-thinking-xhigh", label: "Claude Sonnet 5 1M Extra High Thinking", description: "Claude Sonnet 5 1M Extra High Thinking", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "gpt-5.6-luna-high", label: "GPT-5.6 Luna 1M High", description: "GPT-5.6 Luna 1M High", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "cursor-grok-4.6-low", label: "Cursor Grok 4.6 Low", description: "Cursor Grok 4.6 Low", vendor: "xAI" },
      { id: "cursor-grok-4.6-low-fast", label: "Cursor Grok 4.6 Low Fast", description: "Cursor Grok 4.6 Low Fast", vendor: "xAI" },
      { id: "cursor-grok-4.6-medium", label: "Cursor Grok 4.6 Medium", description: "Cursor Grok 4.6 Medium", vendor: "xAI" },
      { id: "cursor-grok-4.6-medium-fast", label: "Cursor Grok 4.6 Medium Fast", description: "Cursor Grok 4.6 Medium Fast", vendor: "xAI" },
      { id: "cursor-grok-4.6-high", label: "Cursor Grok 4.6", description: "Cursor Grok 4.6", vendor: "xAI" },
      { id: "cursor-grok-4.6-xhigh", label: "Cursor Grok 4.6 Extra High", description: "Cursor Grok 4.6 Extra High", vendor: "xAI" },
      { id: "cursor-grok-4.6-xhigh-fast", label: "Cursor Grok 4.6 Extra High Fast", description: "Cursor Grok 4.6 Extra High Fast", vendor: "xAI" },
      { id: "composer-2.5-fast", label: "Composer 2.5 Fast", description: "Composer 2.5 Fast", vendor: "Cursor" },
      { id: "claude-opus-5-low", label: "Claude Opus 5 1M Low", description: "Claude Opus 5 1M Low", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-5-low-fast", label: "Claude Opus 5 1M Low Fast", description: "Claude Opus 5 1M Low Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-5-medium", label: "Claude Opus 5 1M Medium", description: "Claude Opus 5 1M Medium", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-5-medium-fast", label: "Claude Opus 5 1M Medium Fast", description: "Claude Opus 5 1M Medium Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-5-high", label: "Claude Opus 5 1M", description: "Claude Opus 5 1M", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-5-high-fast", label: "Claude Opus 5 1M Fast", description: "Claude Opus 5 1M Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-5-thinking-low", label: "Claude Opus 5 1M Low Thinking", description: "Claude Opus 5 1M Low Thinking", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-5-thinking-low-fast", label: "Claude Opus 5 1M Low Thinking Fast", description: "Claude Opus 5 1M Low Thinking Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-5-thinking-medium", label: "Claude Opus 5 1M Medium Thinking", description: "Claude Opus 5 1M Medium Thinking", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-5-thinking-medium-fast", label: "Claude Opus 5 1M Medium Thinking Fast", description: "Claude Opus 5 1M Medium Thinking Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-5-thinking-xhigh", label: "Claude Opus 5 1M Extra High Thinking", description: "Claude Opus 5 1M Extra High Thinking", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-5-thinking-xhigh-fast", label: "Claude Opus 5 1M Extra High Thinking Fast", description: "Claude Opus 5 1M Extra High Thinking Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-5-thinking-max", label: "Claude Opus 5 1M Max Thinking", description: "Claude Opus 5 1M Max Thinking", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-5-thinking-max-fast", label: "Claude Opus 5 1M Max Thinking Fast", description: "Claude Opus 5 1M Max Thinking Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-8-low", label: "Claude Opus 4.8 1M Low", description: "Claude Opus 4.8 1M Low", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-8-low-fast", label: "Claude Opus 4.8 1M Low Fast", description: "Claude Opus 4.8 1M Low Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-8-medium", label: "Claude Opus 4.8 1M Medium", description: "Claude Opus 4.8 1M Medium", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-8-medium-fast", label: "Claude Opus 4.8 1M Medium Fast", description: "Claude Opus 4.8 1M Medium Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-8-high", label: "Claude Opus 4.8 1M", description: "Claude Opus 4.8 1M", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-8-high-fast", label: "Claude Opus 4.8 1M Fast", description: "Claude Opus 4.8 1M Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-8-xhigh", label: "Claude Opus 4.8 1M Extra High", description: "Claude Opus 4.8 1M Extra High", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-8-xhigh-fast", label: "Claude Opus 4.8 1M Extra High Fast", description: "Claude Opus 4.8 1M Extra High Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-8-max", label: "Claude Opus 4.8 1M Max", description: "Claude Opus 4.8 1M Max", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-8-max-fast", label: "Claude Opus 4.8 1M Max Fast", description: "Claude Opus 4.8 1M Max Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-8-thinking-low", label: "Claude Opus 4.8 1M Low Thinking", description: "Claude Opus 4.8 1M Low Thinking", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-8-thinking-low-fast", label: "Claude Opus 4.8 1M Low Thinking Fast", description: "Claude Opus 4.8 1M Low Thinking Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-8-thinking-medium", label: "Claude Opus 4.8 1M Medium Thinking", description: "Claude Opus 4.8 1M Medium Thinking", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-8-thinking-medium-fast", label: "Claude Opus 4.8 1M Medium Thinking Fast", description: "Claude Opus 4.8 1M Medium Thinking Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-8-thinking-high", label: "Claude Opus 4.8 1M Thinking", description: "Claude Opus 4.8 1M Thinking", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-8-thinking-high-fast", label: "Claude Opus 4.8 1M Thinking Fast", description: "Claude Opus 4.8 1M Thinking Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-8-thinking-xhigh", label: "Claude Opus 4.8 1M Extra High Thinking", description: "Claude Opus 4.8 1M Extra High Thinking", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-8-thinking-xhigh-fast", label: "Claude Opus 4.8 1M Extra High Thinking Fast", description: "Claude Opus 4.8 1M Extra High Thinking Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-8-thinking-max", label: "Claude Opus 4.8 1M Max Thinking", description: "Claude Opus 4.8 1M Max Thinking", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-8-thinking-max-fast", label: "Claude Opus 4.8 1M Max Thinking Fast", description: "Claude Opus 4.8 1M Max Thinking Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "gpt-5.6-sol-none", label: "GPT-5.6 Sol 1M None", description: "GPT-5.6 Sol 1M None", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.6-sol-none-fast", label: "GPT-5.6 Sol None Fast", description: "GPT-5.6 Sol None Fast", vendor: "OpenAI" },
      { id: "gpt-5.6-sol-low", label: "GPT-5.6 Sol 1M Low", description: "GPT-5.6 Sol 1M Low", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.6-sol-low-fast", label: "GPT-5.6 Sol Low Fast", description: "GPT-5.6 Sol Low Fast", vendor: "OpenAI" },
      { id: "gpt-5.6-sol-medium", label: "GPT-5.6 Sol 1M", description: "GPT-5.6 Sol 1M", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.6-sol-medium-fast", label: "GPT-5.6 Sol Fast", description: "GPT-5.6 Sol Fast", vendor: "OpenAI" },
      { id: "gpt-5.6-sol-max", label: "GPT-5.6 Sol 1M Max", description: "GPT-5.6 Sol 1M Max", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.6-sol-max-fast", label: "GPT-5.6 Sol Max Fast", description: "GPT-5.6 Sol Max Fast", vendor: "OpenAI" },
      { id: "gpt-5.5-none", label: "GPT-5.5 1M None", description: "GPT-5.5 1M None", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.5-none-fast", label: "GPT-5.5 None Fast", description: "GPT-5.5 None Fast", vendor: "OpenAI" },
      { id: "gpt-5.5-low", label: "GPT-5.5 1M Low", description: "GPT-5.5 1M Low", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.5-low-fast", label: "GPT-5.5 Low Fast", description: "GPT-5.5 Low Fast", vendor: "OpenAI" },
      { id: "gpt-5.5-medium", label: "GPT-5.5 1M", description: "GPT-5.5 1M", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.5-medium-fast", label: "GPT-5.5 Fast", description: "GPT-5.5 Fast", vendor: "OpenAI" },
      { id: "gpt-5.5-high", label: "GPT-5.5 1M High", description: "GPT-5.5 1M High", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.5-high-fast", label: "GPT-5.5 High Fast", description: "GPT-5.5 High Fast", vendor: "OpenAI" },
      { id: "gpt-5.5-extra-high", label: "GPT-5.5 1M Extra High", description: "GPT-5.5 1M Extra High", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.5-extra-high-fast", label: "GPT-5.5 Extra High Fast", description: "GPT-5.5 Extra High Fast", vendor: "OpenAI" },
      { id: "claude-fable-5-1-low", label: "Claude Fable 5.1 1M Low (NO ZDR)", description: "Claude Fable 5.1 1M Low (NO ZDR)", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-fable-5-1-medium", label: "Claude Fable 5.1 1M Medium (NO ZDR)", description: "Claude Fable 5.1 1M Medium (NO ZDR)", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-fable-5-1-high", label: "Claude Fable 5.1 1M (NO ZDR)", description: "Claude Fable 5.1 1M (NO ZDR)", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-fable-5-1-xhigh", label: "Claude Fable 5.1 1M Extra High (NO ZDR)", description: "Claude Fable 5.1 1M Extra High (NO ZDR)", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-fable-5-1-max", label: "Claude Fable 5.1 1M Max (NO ZDR)", description: "Claude Fable 5.1 1M Max (NO ZDR)", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-fable-5-1-thinking-low", label: "Claude Fable 5.1 1M Low Thinking (NO ZDR)", description: "Claude Fable 5.1 1M Low Thinking (NO ZDR)", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-fable-5-1-thinking-medium", label: "Claude Fable 5.1 1M Medium Thinking (NO ZDR)", description: "Claude Fable 5.1 1M Medium Thinking (NO ZDR)", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-fable-5-1-thinking-high", label: "Claude Fable 5.1 1M Thinking (NO ZDR)", description: "Claude Fable 5.1 1M Thinking (NO ZDR)", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-fable-5-1-thinking-xhigh", label: "Claude Fable 5.1 1M Extra High Thinking (NO ZDR)", description: "Claude Fable 5.1 1M Extra High Thinking (NO ZDR)", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-fable-5-1-thinking-max", label: "Claude Fable 5.1 1M Max Thinking (NO ZDR)", description: "Claude Fable 5.1 1M Max Thinking (NO ZDR)", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-fable-5-low", label: "Claude Fable 5 1M Low (NO ZDR)", description: "Claude Fable 5 1M Low (NO ZDR)", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-fable-5-medium", label: "Claude Fable 5 1M Medium (NO ZDR)", description: "Claude Fable 5 1M Medium (NO ZDR)", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-fable-5-high", label: "Claude Fable 5 1M (NO ZDR)", description: "Claude Fable 5 1M (NO ZDR)", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-fable-5-xhigh", label: "Claude Fable 5 1M Extra High (NO ZDR)", description: "Claude Fable 5 1M Extra High (NO ZDR)", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-fable-5-max", label: "Claude Fable 5 1M Max (NO ZDR)", description: "Claude Fable 5 1M Max (NO ZDR)", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-fable-5-thinking-low", label: "Claude Fable 5 1M Low Thinking (NO ZDR)", description: "Claude Fable 5 1M Low Thinking (NO ZDR)", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-fable-5-thinking-medium", label: "Claude Fable 5 1M Medium Thinking (NO ZDR)", description: "Claude Fable 5 1M Medium Thinking (NO ZDR)", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-fable-5-thinking-max", label: "Claude Fable 5 1M Max Thinking (NO ZDR)", description: "Claude Fable 5 1M Max Thinking (NO ZDR)", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "gemini-3.8-flash-low", label: "Gemini 3.8 Flash Low", description: "Gemini 3.8 Flash Low", vendor: "Google" },
      { id: "gemini-3.8-flash-medium", label: "Gemini 3.8 Flash Medium", description: "Gemini 3.8 Flash Medium", vendor: "Google" },
      { id: "gemini-3.8-flash-high", label: "Gemini 3.8 Flash High", description: "Gemini 3.8 Flash High", vendor: "Google" },
      { id: "gemini-3.7-flash-low", label: "Gemini 3.7 Flash Low", description: "Gemini 3.7 Flash Low", vendor: "Google" },
      { id: "gemini-3.7-flash-medium", label: "Gemini 3.7 Flash Medium", description: "Gemini 3.7 Flash Medium", vendor: "Google" },
      { id: "gpt-5.6-terra-none", label: "GPT-5.6 Terra 1M None", description: "GPT-5.6 Terra 1M None", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.6-terra-none-fast", label: "GPT-5.6 Terra None Fast", description: "GPT-5.6 Terra None Fast", vendor: "OpenAI" },
      { id: "gpt-5.6-terra-low", label: "GPT-5.6 Terra 1M Low", description: "GPT-5.6 Terra 1M Low", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.6-terra-low-fast", label: "GPT-5.6 Terra Low Fast", description: "GPT-5.6 Terra Low Fast", vendor: "OpenAI" },
      { id: "gpt-5.6-terra-medium", label: "GPT-5.6 Terra 1M", description: "GPT-5.6 Terra 1M", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.6-terra-medium-fast", label: "GPT-5.6 Terra Fast", description: "GPT-5.6 Terra Fast", vendor: "OpenAI" },
      { id: "gpt-5.6-terra-high", label: "GPT-5.6 Terra 1M High", description: "GPT-5.6 Terra 1M High", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.6-terra-high-fast", label: "GPT-5.6 Terra High Fast", description: "GPT-5.6 Terra High Fast", vendor: "OpenAI" },
      { id: "gpt-5.6-terra-xhigh", label: "GPT-5.6 Terra 1M Extra High", description: "GPT-5.6 Terra 1M Extra High", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.6-terra-xhigh-fast", label: "GPT-5.6 Terra Extra High Fast", description: "GPT-5.6 Terra Extra High Fast", vendor: "OpenAI" },
      { id: "gpt-5.6-terra-max", label: "GPT-5.6 Terra 1M Max", description: "GPT-5.6 Terra 1M Max", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.6-terra-max-fast", label: "GPT-5.6 Terra Max Fast", description: "GPT-5.6 Terra Max Fast", vendor: "OpenAI" },
      { id: "claude-sonnet-5-low", label: "Claude Sonnet 5 1M Low", description: "Claude Sonnet 5 1M Low", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-sonnet-5-medium", label: "Claude Sonnet 5 1M Medium", description: "Claude Sonnet 5 1M Medium", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-sonnet-5-high", label: "Claude Sonnet 5 1M", description: "Claude Sonnet 5 1M", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-sonnet-5-xhigh", label: "Claude Sonnet 5 1M Extra High", description: "Claude Sonnet 5 1M Extra High", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-sonnet-5-max", label: "Claude Sonnet 5 1M Max", description: "Claude Sonnet 5 1M Max", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-sonnet-5-thinking-low", label: "Claude Sonnet 5 1M Low Thinking", description: "Claude Sonnet 5 1M Low Thinking", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-sonnet-5-thinking-medium", label: "Claude Sonnet 5 1M Medium Thinking", description: "Claude Sonnet 5 1M Medium Thinking", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-sonnet-5-thinking-max", label: "Claude Sonnet 5 1M Max Thinking", description: "Claude Sonnet 5 1M Max Thinking", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-4.6-sonnet-medium", label: "Claude Sonnet 4.6 1M", description: "Claude Sonnet 4.6 1M", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-4.6-sonnet-medium-thinking", label: "Claude Sonnet 4.6 1M Thinking", description: "Claude Sonnet 4.6 1M Thinking", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-7-low", label: "Claude Opus 4.7 1M Low", description: "Claude Opus 4.7 1M Low", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-7-low-fast", label: "Claude Opus 4.7 1M Low Fast", description: "Claude Opus 4.7 1M Low Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-7-medium", label: "Claude Opus 4.7 1M Medium", description: "Claude Opus 4.7 1M Medium", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-7-medium-fast", label: "Claude Opus 4.7 1M Medium Fast", description: "Claude Opus 4.7 1M Medium Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-7-high", label: "Claude Opus 4.7 1M High", description: "Claude Opus 4.7 1M High", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-7-high-fast", label: "Claude Opus 4.7 1M High Fast", description: "Claude Opus 4.7 1M High Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-7-xhigh", label: "Claude Opus 4.7 1M", description: "Claude Opus 4.7 1M", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-7-xhigh-fast", label: "Claude Opus 4.7 1M Fast", description: "Claude Opus 4.7 1M Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-7-max", label: "Claude Opus 4.7 1M Max", description: "Claude Opus 4.7 1M Max", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-7-max-fast", label: "Claude Opus 4.7 1M Max Fast", description: "Claude Opus 4.7 1M Max Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-7-thinking-low", label: "Claude Opus 4.7 1M Low Thinking", description: "Claude Opus 4.7 1M Low Thinking", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-7-thinking-low-fast", label: "Claude Opus 4.7 1M Low Thinking Fast", description: "Claude Opus 4.7 1M Low Thinking Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-7-thinking-medium", label: "Claude Opus 4.7 1M Medium Thinking", description: "Claude Opus 4.7 1M Medium Thinking", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-7-thinking-medium-fast", label: "Claude Opus 4.7 1M Medium Thinking Fast", description: "Claude Opus 4.7 1M Medium Thinking Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-7-thinking-high", label: "Claude Opus 4.7 1M High Thinking", description: "Claude Opus 4.7 1M High Thinking", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-7-thinking-high-fast", label: "Claude Opus 4.7 1M High Thinking Fast", description: "Claude Opus 4.7 1M High Thinking Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-7-thinking-xhigh", label: "Claude Opus 4.7 1M Thinking", description: "Claude Opus 4.7 1M Thinking", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-7-thinking-xhigh-fast", label: "Claude Opus 4.7 1M Thinking Fast", description: "Claude Opus 4.7 1M Thinking Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-7-thinking-max", label: "Claude Opus 4.7 1M Max Thinking", description: "Claude Opus 4.7 1M Max Thinking", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-opus-4-7-thinking-max-fast", label: "Claude Opus 4.7 1M Max Thinking Fast", description: "Claude Opus 4.7 1M Max Thinking Fast", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "gpt-5.4-low", label: "GPT-5.4 1M Low", description: "GPT-5.4 1M Low", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.4-medium", label: "GPT-5.4 1M", description: "GPT-5.4 1M", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.4-medium-fast", label: "GPT-5.4 Fast", description: "GPT-5.4 Fast", vendor: "OpenAI" },
      { id: "gpt-5.4-high", label: "GPT-5.4 1M High", description: "GPT-5.4 1M High", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.4-high-fast", label: "GPT-5.4 High Fast", description: "GPT-5.4 High Fast", vendor: "OpenAI" },
      { id: "gpt-5.4-xhigh", label: "GPT-5.4 1M Extra High", description: "GPT-5.4 1M Extra High", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.4-xhigh-fast", label: "GPT-5.4 Extra High Fast", description: "GPT-5.4 Extra High Fast", vendor: "OpenAI" },
      { id: "claude-4.6-opus-high", label: "Claude Opus 4.6 1M", description: "Claude Opus 4.6 1M", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-4.6-opus-max", label: "Claude Opus 4.6 1M Max", description: "Claude Opus 4.6 1M Max", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-4.6-opus-high-thinking", label: "Claude Opus 4.6 1M Thinking", description: "Claude Opus 4.6 1M Thinking", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-4.6-opus-max-thinking", label: "Claude Opus 4.6 1M Max Thinking", description: "Claude Opus 4.6 1M Max Thinking", vendor: "Anthropic", contextTokens: 1000000 },
      { id: "claude-4.5-opus-high", label: "Claude Opus 4.5", description: "Claude Opus 4.5", vendor: "Anthropic" },
      { id: "claude-4.5-opus-high-thinking", label: "Claude Opus 4.5 Thinking", description: "Claude Opus 4.5 Thinking", vendor: "Anthropic" },
      { id: "gpt-5.2-low", label: "GPT-5.2 Low", description: "GPT-5.2 Low", vendor: "OpenAI" },
      { id: "gpt-5.2-low-fast", label: "GPT-5.2 Low Fast", description: "GPT-5.2 Low Fast", vendor: "OpenAI" },
      { id: "gpt-5.2-fast", label: "GPT-5.2 Fast", description: "GPT-5.2 Fast", vendor: "OpenAI" },
      { id: "gpt-5.2-high", label: "GPT-5.2 High", description: "GPT-5.2 High", vendor: "OpenAI" },
      { id: "gpt-5.2-high-fast", label: "GPT-5.2 High Fast", description: "GPT-5.2 High Fast", vendor: "OpenAI" },
      { id: "gpt-5.2-xhigh", label: "GPT-5.2 Extra High", description: "GPT-5.2 Extra High", vendor: "OpenAI" },
      { id: "gpt-5.2-xhigh-fast", label: "GPT-5.2 Extra High Fast", description: "GPT-5.2 Extra High Fast", vendor: "OpenAI" },
      { id: "gpt-5.6-luna-none", label: "GPT-5.6 Luna 1M None", description: "GPT-5.6 Luna 1M None", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.6-luna-none-fast", label: "GPT-5.6 Luna None Fast", description: "GPT-5.6 Luna None Fast", vendor: "OpenAI" },
      { id: "gpt-5.6-luna-low", label: "GPT-5.6 Luna 1M Low", description: "GPT-5.6 Luna 1M Low", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.6-luna-low-fast", label: "GPT-5.6 Luna Low Fast", description: "GPT-5.6 Luna Low Fast", vendor: "OpenAI" },
      { id: "gpt-5.6-luna-medium", label: "GPT-5.6 Luna 1M", description: "GPT-5.6 Luna 1M", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.6-luna-medium-fast", label: "GPT-5.6 Luna Fast", description: "GPT-5.6 Luna Fast", vendor: "OpenAI" },
      { id: "gpt-5.6-luna-high-fast", label: "GPT-5.6 Luna High Fast", description: "GPT-5.6 Luna High Fast", vendor: "OpenAI" },
      { id: "gpt-5.6-luna-xhigh", label: "GPT-5.6 Luna 1M Extra High", description: "GPT-5.6 Luna 1M Extra High", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.6-luna-xhigh-fast", label: "GPT-5.6 Luna Extra High Fast", description: "GPT-5.6 Luna Extra High Fast", vendor: "OpenAI" },
      { id: "gpt-5.6-luna-max", label: "GPT-5.6 Luna 1M Max", description: "GPT-5.6 Luna 1M Max", vendor: "OpenAI", contextTokens: 1000000 },
      { id: "gpt-5.6-luna-max-fast", label: "GPT-5.6 Luna Max Fast", description: "GPT-5.6 Luna Max Fast", vendor: "OpenAI" },
      { id: "gemini-3.6-flash-minimal", label: "Gemini 3.6 Flash Minimal", description: "Gemini 3.6 Flash Minimal", vendor: "Google" },
      { id: "gemini-3.6-flash-low", label: "Gemini 3.6 Flash Low", description: "Gemini 3.6 Flash Low", vendor: "Google" },
      { id: "gemini-3.6-flash-medium", label: "Gemini 3.6 Flash Medium", description: "Gemini 3.6 Flash Medium", vendor: "Google" },
      { id: "gemini-3.6-flash-high", label: "Gemini 3.6 Flash", description: "Gemini 3.6 Flash", vendor: "Google" },
      { id: "gemini-3.1-pro", label: "Gemini 3.1 Pro", description: "Gemini 3.1 Pro", vendor: "Google" },
      { id: "gpt-5.4-mini-none", label: "GPT-5.4 Mini None", description: "GPT-5.4 Mini None", vendor: "OpenAI" },
      { id: "gpt-5.4-mini-low", label: "GPT-5.4 Mini Low", description: "GPT-5.4 Mini Low", vendor: "OpenAI" },
      { id: "gpt-5.4-mini-medium", label: "GPT-5.4 Mini", description: "GPT-5.4 Mini", vendor: "OpenAI" },
      { id: "gpt-5.4-mini-high", label: "GPT-5.4 Mini High", description: "GPT-5.4 Mini High", vendor: "OpenAI" },
      { id: "gpt-5.4-mini-xhigh", label: "GPT-5.4 Mini Extra High", description: "GPT-5.4 Mini Extra High", vendor: "OpenAI" },
      { id: "gpt-5.4-nano-none", label: "GPT-5.4 Nano None", description: "GPT-5.4 Nano None", vendor: "OpenAI" },
      { id: "gpt-5.4-nano-low", label: "GPT-5.4 Nano Low", description: "GPT-5.4 Nano Low", vendor: "OpenAI" },
      { id: "gpt-5.4-nano-medium", label: "GPT-5.4 Nano", description: "GPT-5.4 Nano", vendor: "OpenAI" },
      { id: "gpt-5.4-nano-high", label: "GPT-5.4 Nano High", description: "GPT-5.4 Nano High", vendor: "OpenAI" },
      { id: "gpt-5.4-nano-xhigh", label: "GPT-5.4 Nano Extra High", description: "GPT-5.4 Nano Extra High", vendor: "OpenAI" },
      { id: "claude-4.5-sonnet", label: "Claude Sonnet 4.5", description: "Claude Sonnet 4.5", vendor: "Anthropic" },
      { id: "claude-4.5-sonnet-thinking", label: "Claude Sonnet 4.5 Thinking", description: "Claude Sonnet 4.5 Thinking", vendor: "Anthropic" },
      { id: "gpt-5.1-low", label: "GPT-5.1 Low", description: "GPT-5.1 Low", vendor: "OpenAI" },
      { id: "gpt-5.1", label: "GPT-5.1", description: "GPT-5.1", vendor: "OpenAI" },
      { id: "gpt-5.1-high", label: "GPT-5.1 High", description: "GPT-5.1 High", vendor: "OpenAI" },
      { id: "gemini-3-flash", label: "Gemini 3 Flash", description: "Gemini 3 Flash", vendor: "Google" },
      { id: "gemini-3.5-flash", label: "Gemini 3.5 Flash", description: "Gemini 3.5 Flash", vendor: "Google" },
      { id: "claude-4-sonnet", label: "Claude Sonnet 4", description: "Claude Sonnet 4", vendor: "Anthropic" },
      { id: "claude-4-sonnet-thinking", label: "Claude Sonnet 4 Thinking", description: "Claude Sonnet 4 Thinking", vendor: "Anthropic" },
      { id: "gpt-5-mini", label: "GPT-5 Mini", description: "GPT-5 Mini", vendor: "OpenAI" },
      { id: "kimi-k3-low", label: "Kimi K3 Low", description: "Kimi K3 Low", vendor: "Moonshot" },
      { id: "kimi-k3-high", label: "Kimi K3 High", description: "Kimi K3 High", vendor: "Moonshot" },
      { id: "kimi-k3-max", label: "Kimi K3", description: "Kimi K3", vendor: "Moonshot" },
      { id: "kimi-k2.7-code", label: "Kimi K2.7 Code", description: "Kimi K2.7 Code", vendor: "Moonshot" },
      { id: "glm-5.2-high", label: "GLM 5.2", description: "GLM 5.2", vendor: "Zhipu" },
      { id: "glm-5.2-max", label: "GLM 5.2 Max", description: "GLM 5.2 Max", vendor: "Zhipu" },
    ],
    // Effort is baked into Cursor model ids; never --effort / --reasoning-effort.
    efforts: [],
    // Plan is `--mode plan` without --force. Every other Solenta mode is
    // the same argv (`--force`); asking cannot prompt (stdio is ignored).
    permissionModes: ["plan", "bypassPermissions"],
    kind: "cursor-stream",
    /**
     * Cursor Agent CLI (verified 2026.07.09-a3815c0). `-p`/`--print` is a
     * BOOLEAN flag (not grok's `-p <prompt>`); the prompt is remaining
     * positional args, last. Headless stream is
     * `-p --output-format stream-json --stream-partial-output --trust
     * --force --approve-mcps`. Plan is read-only: `--mode plan` and no
     * `--force`. Never `--effort`/`--reasoning-effort` (effort is baked
     * into the model id) and never Cursor's own `--worktree` (Solenta
     * owns worktrees / cwd). defaultBin is cursor-agent because grok
     * also ships `agent` on PATH.
     */
    buildArgs({ prompt, sessionId, permissionMode, model, reasoningEffort, extraArgs }) {
      const plan = String(permissionMode || "") === "plan";
      const args = [
        "-p",
        "--output-format",
        "stream-json",
        "--stream-partial-output",
        "--trust",
      ];
      if (!plan) {
        args.push("--force");
      }
      args.push("--approve-mcps");
      if (plan) {
        args.push("--mode", "plan");
      }
      if (model) {
        args.push("--model", String(model));
      }
      if (typeof sessionId === "string" && sessionId.length > 0) {
        args.push("--resume", String(sessionId));
      }
      maybeEmitEffort([], reasoningEffort, () => {
        args.push("--effort", "should-not-appear");
      });
      // Extra launch arguments (#1780) join before the trailing prompt.
      if (Array.isArray(extraArgs) && extraArgs.length) args.push(...extraArgs);
      args.push(String(prompt ?? ""));
      return args;
    },
  },
  {
    id: "muse",
    name: "Muse Code",
    binEnv: "CODER_MUSE_BIN",
    defaultBin: "muse",
    supportsResume: true,
    models: ["muse-spark-1.3", "muse-spark-1.2"],
    modelInfo: [
      {
        id: "muse-spark-1.3",
        label: "Muse Spark 1.3",
        description: "Meta's coding model. Long-horizon agentic work.",
        vendor: "Meta",
        recommended: true,
        contextTokens: 1_048_576,
        efforts: MUSE_EFFORTS.slice(),
      },
      {
        id: "muse-spark-1.2",
        label: "Muse Spark 1.2",
        description: "Previous Muse Spark coding checkpoint.",
        vendor: "Meta",
        contextTokens: 1_048_576,
        efforts: MUSE_EFFORTS.slice(),
      },
    ],
    efforts: MUSE_EFFORTS.slice(),
    permissionModes: ["default", "bypassPermissions"],
    kind: "muse-json",
    buildArgs({ prompt, sessionId, permissionMode, model, reasoningEffort }) {
      const args = ["exec", "--json", "--trust-workspace"];
      const mode = String(permissionMode || "default");
      if (mode === "bypassPermissions") args.push("--disable-approval");
      else {
        args.push("--approval-mode", "never");
      }
      if (sessionId) args.push("--session-id", String(sessionId));
      if (model) args.push("--model", String(model));
      maybeEmitEffort(
        honouredEfforts(getProvider("muse"), model),
        reasoningEffort,
        (level) => {
          args.push("--reasoning-effort", level);
        },
      );
      args.push(String(prompt ?? ""));
      return args;
    },
  },
];

/** Internal simulate entry (listed only when CODER_SIMULATE=1). */
const SIMULATE_ENTRY = {
  id: "simulate",
  name: "Simulate",
  binEnv: "",
  defaultBin: "",
  supportsResume: false,
  models: [],
  modelInfo: [],
  efforts: [],
  permissionModes: ALL_PERMISSION_MODES.slice(),
  kind: "simulate",
  buildArgs() {
    return [];
  },
};

/**
 * Base of user-defined CLIs (#458). Never listed itself: each
 * providerInstances row with provider "generic" is one picker entry, and
 * the binary lives in that row's `command`. Best-effort by design: no
 * resume, models, efforts or work-log parsing. Only two coarse modes; a
 * row without full-access flags hides the picker (the CLI decides).
 */
const GENERIC_ENTRY = {
  id: "generic",
  name: "Custom CLI",
  binEnv: "",
  defaultBin: "",
  supportsResume: false,
  models: [],
  modelInfo: [],
  efforts: [],
  permissionModes: ["default", "bypassPermissions"],
  kind: "generic",
  buildArgs() {
    return [];
  },
};

/**
 * Resolve binary path: env override then default.
 * @param {ProviderEntry} entry
 * @param {NodeJS.ProcessEnv} [env]
 */
function resolveBin(entry, env = process.env) {
  if (!entry) return "";
  if (entry.binEnv && env[entry.binEnv]) {
    const override = String(env[entry.binEnv]).trim();
    if (override) return override;
  }
  return entry.defaultBin || "";
}

/**
 * Resolved `which` hits, keyed by bin + PATH (issue #124).
 *
 * ponytail: positive results only, and never invalidated. `which` is
 * execFileSync on the main-process event loop, and runner.js calls it on every
 * run start, so N concurrent runs paid N PATH walks. An installed CLI does not
 * move mid-session, so caching a hit is safe; a MISS is deliberately not
 * cached, because a user who installs a provider CLI while the app is open
 * must be able to use it without a restart. Drop the cache (or add a TTL) if a
 * moved-binary stale path ever bites.
 *
 * @type {Map<string, string>}
 */
const whichCache = new Map();

/**
 * PATH lookup command for a platform. Windows has no `which`; `where` is the
 * built-in equivalent and, unlike `which`, prints EVERY match (one per line)
 * in PATH order — so the first line is the one the shell would pick.
 *
 * Only the LOCAL host matters here. A project across a boundary (ssh remote
 * or WSL-side) never reaches this code: assertProviderBinary returns early on
 * crossesBoundary(), because the CLI lives on the other side where that
 * side's own `which` is the correct question.
 *
 * @param {NodeJS.Platform} platform
 */
function whichCommand(platform) {
  return platform === "win32" ? "where" : "which";
}

/**
 * Default which: absolute/relative path via existsSync, else a PATH lookup.
 * @param {string} bin
 * @param {NodeJS.ProcessEnv} [env]
 * @param {NodeJS.Platform} [platform]
 * @returns {string | null}
 */
function defaultWhich(bin, env = process.env, platform = process.platform) {
  if (!bin) return null;
  if (path.isAbsolute(bin) || bin.includes("/") || bin.includes("\\")) {
    try {
      return fs.existsSync(bin) ? bin : null;
    } catch {
      return null;
    }
  }
  // `\0` as an escape, never a raw NUL byte: a literal NUL makes grep
  // treat this entire file as binary, so every search silently reports no
  // match rather than failing loudly (#441).
  const key = `${bin}\0${platform}\0${env.PATH || ""}`;
  const hit = whichCache.get(key);
  if (hit) return hit;
  try {
    const out = execFileSync(whichCommand(platform), [bin], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env,
    });
    // `where` prints EVERY match, one per line, in PATH order; `which` prints
    // one. Taking the first non-empty line is correct for both.
    const first = String(out || "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean);
    if (first) whichCache.set(key, first);
    return first || null;
  } catch {
    return null;
  }
}

/** Test hook: forget cached `which` hits. */
function clearWhichCache() {
  whichCache.clear();
}

/**
 * @param {string} bin
 * @param {(bin: string) => string | null} [whichFn]
 * @param {NodeJS.ProcessEnv} [env] - PATH for default which (ignored when whichFn is injected)
 */
function isBinAvailable(bin, whichFn = defaultWhich, env = process.env) {
  if (!bin) return false;
  // Absolute or relative path: filesystem only (ignore which/PATH).
  if (path.isAbsolute(bin) || bin.includes("/") || bin.includes("\\")) {
    try {
      return fs.existsSync(bin);
    } catch {
      return false;
    }
  }
  if (whichFn === defaultWhich) {
    return Boolean(defaultWhich(bin, env));
  }
  return Boolean(whichFn(bin));
}

/**
 * @param {string} id
 * @returns {ProviderEntry | null}
 */
function getProvider(id) {
  if (!id) return null;
  if (id === "simulate") return SIMULATE_ENTRY;
  if (id === "generic") return GENERIC_ENTRY;
  return PROVIDERS.find((p) => p.id === id) || null;
}

/**
 * Session id to pass to buildArgs / app-server thread/resume. Ejected
 * threads never resume. Providers with sessionPinsModel skip resume when
 * the picker differs from sessionStartModel (fall back to usage.model).
 * Interactive Codex does not set that flag: turn/start.model overrides
 * subsequent turns. usage.model can catch up after turn/start.model while
 * exec resume still hydrates the original rollout (#1215 / #1221).
 *
 * @param {ProviderEntry | null | undefined} entry
 * @param {{
 *   ejected?: boolean,
 *   sessionId?: string | null,
 *   model?: string | null,
 *   sessionStartModel?: string | null,
 * } | null | undefined} thread
 * @param {{ model?: string | null } | null | undefined} usage
 * @returns {string | null}
 */
function sessionIdForResume(entry, thread, usage) {
  if (!thread || thread.ejected === true) return null;
  const sid = thread.sessionId || null;
  if (!sid) return null;
  if (entry && entry.sessionPinsModel === true && thread.model) {
    const started =
      thread.sessionStartModel != null &&
      String(thread.sessionStartModel).trim() !== ""
        ? String(thread.sessionStartModel).trim()
        : usage && usage.model
          ? String(usage.model)
          : "";
    if (started && started !== String(thread.model)) return null;
  }
  return sid;
}

/**
 * True when this turn runs on the thread's plan model (#1716): plan mode,
 * a plan model set, and a provider that resumes across models.
 * @param {ProviderEntry | null | undefined} entry
 * @param {{ permissionMode?: string | null, planModel?: string | null } | null | undefined} thread
 */
function usesPlanModel(entry, thread) {
  return Boolean(
    entry &&
      entry.supportsPlanModel === true &&
      thread &&
      thread.permissionMode === "plan" &&
      thread.planModel,
  );
}

/**
 * Model + effort for the next turn: the plan pair while usesPlanModel, else
 * the thread's own (act) pair. A null planReasoningEffort keeps the act one.
 * @param {ProviderEntry | null | undefined} entry
 * @param {{ permissionMode?: string | null, model?: string | null, reasoningEffort?: string | null, planModel?: string | null, planReasoningEffort?: string | null }} thread
 * @returns {{ model: string | null, reasoningEffort: string | null }}
 */
function turnModelFor(entry, thread) {
  if (usesPlanModel(entry, thread)) {
    return {
      model: String(thread.planModel),
      reasoningEffort:
        thread.planReasoningEffort || thread.reasoningEffort || null,
    };
  }
  return {
    model: thread.model || null,
    reasoningEffort: thread.reasoningEffort || null,
  };
}

/**
 * Transcript note when a thread that planned on its plan model leaves plan
 * mode, or null when the next turn's model does not change.
 * @param {ProviderEntry | null | undefined} entry
 * @param {{ permissionMode?: string | null, model?: string | null, planModel?: string | null }} thread - the row BEFORE leaving plan mode
 * @returns {string | null}
 */
function planActSwitchNote(entry, thread) {
  if (!usesPlanModel(entry, thread)) return null;
  if (thread.planModel === (thread.model || null)) return null;
  const info = thread.model
    ? (entry.modelInfo || []).find((m) => m.id === thread.model)
    : null;
  const label = info ? info.label : thread.model || "the default model";
  return `Switched to ${label} for implementation`;
}

/**
 * Interactive resume tail for the raw CLI (issue #554). Headless spawn
 * flags stay in buildArgs; this is what the user pastes into a terminal.
 * Flags stay unquoted; the session id is always POSIX-quoted.
 * @param {ProviderEntry} entry
 * @param {string} sessionId
 * @returns {string | null}
 */
function ejectResumeTail(entry, sessionId) {
  if (!entry || !entry.supportsResume || !sessionId) return null;
  const id = posixQuote(sessionId);
  switch (entry.id) {
    case "claude":
    case "grok":
    case "cursor":
      return `--resume ${id}`;
    case "codex":
      // exec resume hydrates the model from the rollout and ignores -m
      // (live 2026-09-10). ejectCommand notes a later picker change.
      return `exec resume ${id}`;
    case "opencode":
      return `-s ${id}`;
    case "kimi":
      return `-S ${id}`;
    case "muse":
      return `--session-id ${id}`;
    default:
      return null;
  }
}

/**
 * Exact command to continue a thread in the raw CLI inside its worktree.
 * Codex exec resume hydrates the model from the rollout and ignores -m, so
 * a later picker change is called out on a # comment (issue #1210 / #1215).
 * Compare against the session-start snapshot, not last usage.model — usage
 * can catch up after turn/start.model while the rollout stays on the old
 * model. The first line stays the runnable resume; $TERMINAL uses that line.
 * @param {{
 *   provider?: string | null,
 *   sessionId?: string | null,
 *   cwd?: string | null,
 *   model?: string | null,
 *   sessionStartModel?: string | null,
 *   configEnv?: Record<string, string>,
 * }} input
 * @returns {{ command: string, note?: string }}
 */
function ejectCommand(input) {
  const cwd = input && input.cwd ? String(input.cwd) : "";
  const cd = cwd ? `cd ${posixQuote(cwd)}` : "";
  const entry = getProvider(input && input.provider);
  const sessionId =
    input && input.sessionId != null && String(input.sessionId).trim() !== ""
      ? String(input.sessionId)
      : "";
  const resumeTail = ejectResumeTail(entry, sessionId);
  if (resumeTail && entry && entry.defaultBin) {
    // A named instance's session lives in its own config dir (#453).
    const prefix = Object.entries((input && input.configEnv) || {})
      .map(([k, v]) => `${k}=${posixQuote(v)} `)
      .join("");
    const command = cd
      ? `${cd} && ${prefix}${entry.defaultBin} ${resumeTail}`
      : `${prefix}${entry.defaultBin} ${resumeTail}`;
    const wanted =
      input && input.model != null && String(input.model).trim() !== ""
        ? String(input.model).trim()
        : "";
    const started =
      input &&
      input.sessionStartModel != null &&
      String(input.sessionStartModel).trim() !== ""
        ? String(input.sessionStartModel).trim()
        : "";
    if (entry.id === "codex" && wanted && started && wanted !== started) {
      const note =
        `Terminal resume uses ${started}; exec resume cannot honor ${wanted}.`;
      return { command: `${command}\n# ${note}`, note };
    }
    return { command };
  }
  const name = entry && entry.name ? entry.name : "This provider";
  const note =
    !entry || !entry.supportsResume
      ? `${name} has no resume; start a new session in this directory.`
      : "No session to resume; start a new session in this directory.";
  const command = cd ? `${cd}\n# ${note}` : `# ${note}`;
  return { command, note };
}

/**
 * All known public provider ids (not including simulate/generic).
 */
function knownProviderIds() {
  return PROVIDERS.map((p) => p.id);
}

/** In-process live catalog from `opencode models` / `cursor-agent --list-models` / `grok models`. */
const catalogCliCache = new Map();
/** @type {Promise<void> | null} */
let catalogCliProbe = null;
const CATALOG_CLI_TIMEOUT_MS = 5_000;

/**
 * @param {string} bin
 * @param {string[]} args
 * @param {NodeJS.ProcessEnv} env
 * @returns {Promise<string>}
 */
function defaultRunCatalogCli(bin, args, env) {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      {
        encoding: "utf8",
        timeout: CATALOG_CLI_TIMEOUT_MS,
        maxBuffer: 1024 * 1024,
        env,
        windowsHide: true,
      },
      (err, stdout) => {
        if (err) reject(err);
        else resolve(String(stdout || ""));
      },
    );
  });
}

/** Test hook: forget CLI catalog probes. */
function resetCatalogCliCache() {
  catalogCliCache.clear();
  catalogCliProbe = null;
}

function catalogCliProbeStarted() {
  return catalogCliProbe != null;
}

/**
 * Background local `models` / `--list-models` for harnesses without a cheap
 * cache file. Missing bin or a failed spawn = no warning (never network).
 *
 * @param {object} [opts]
 * @param {(bin: string) => string | null} [opts.which]
 * @param {NodeJS.ProcessEnv} [opts.env]
 * @param {string} [opts.home]
 * @param {(bin: string, args: string[], env: NodeJS.ProcessEnv) => Promise<string>} [opts.runCli]
 * @returns {Promise<void>}
 */
function probeCatalogCli(opts = {}) {
  if (catalogCliProbe) return catalogCliProbe;
  // The node:test runner must not exec the real `opencode models` /
  // `cursor-agent --list-models` (1s+, may hang). Tests that want a listing
  // inject `runCli`. Production IPC has no NODE_TEST_CONTEXT.
  if (!opts.runCli && process.env.NODE_TEST_CONTEXT) {
    catalogCliProbe = Promise.resolve();
    return catalogCliProbe;
  }
  catalogCliProbe = probeCatalogCliNow(opts).catch(() => {});
  return catalogCliProbe;
}

/**
 * @param {object} opts
 */
async function probeCatalogCliNow(opts) {
  const env = opts.env || process.env;
  const whichFn = opts.which || defaultWhich;
  const run = opts.runCli || defaultRunCatalogCli;

  /** @type {Array<Promise<void>>} */
  const jobs = [];
  for (const id of ["opencode", "cursor", "grok"]) {
    if (catalogCliCache.has(id)) continue;
    if (id === "grok") {
      const fromFile = catalogDivergence.readLiveIds("grok", {
        env,
        home: opts.home,
      });
      if (fromFile) continue;
    }
    const entry = getProvider(id);
    const bin = resolveBin(entry, env);
    if (!isBinAvailable(bin, whichFn, env)) continue;
    const args = id === "cursor" ? ["--list-models"] : ["models"];
    jobs.push(
      run(bin, args, env)
        .then((out) => {
          catalogCliCache.set(id, catalogDivergence.parseCliCatalog(id, out));
        })
        .catch(() => {
          catalogCliCache.set(id, null);
        }),
    );
  }
  await Promise.all(jobs);
}

/**
 * List providers for IPC (ProviderInfo[]). Availability is computed per call.
 * Snapshot `models` stay the picker; a local catalog mismatch is a
 * `catalogNote` (issue #745), never a merge. Live-supported snapshot ids
 * are sorted first and take `recommended` (#798).
 *
 * @param {object} [opts]
 * @param {(bin: string) => string | null} [opts.which] - inject for tests
 * @param {NodeJS.ProcessEnv} [opts.env]
 * @param {boolean} [opts.includeSimulate] - default: CODER_SIMULATE===1
 * @param {string} [opts.home] - override homedir for catalog cache files
 * @param {(filePath: string) => string | null} [opts.readFile]
 * @param {Map<string, string[] | null>} [opts.cliCache]
 * @returns {import('../src/shared/ipc').ProviderInfo[]}
 */
function listProviders(opts = {}) {
  const whichFn = opts.which || defaultWhich;
  const env = opts.env || process.env;
  const includeSimulate =
    opts.includeSimulate != null
      ? Boolean(opts.includeSimulate)
      : env.CODER_SIMULATE === "1";

  /** @type {import('../src/shared/ipc').ProviderInfo[]} */
  const out = [];

  for (const entry of PROVIDERS) {
    const bin = resolveBin(entry, env);
    /** @type {import('../src/shared/ipc').ProviderInfo} */
    const info = {
      id: entry.id,
      name: entry.name,
      available: isBinAvailable(bin, whichFn, env),
      supportsResume: entry.supportsResume,
      models: entry.models.slice(),
      modelInfo: (entry.modelInfo || []).map((m) => ({ ...m })),
      efforts: (entry.efforts || []).slice(),
      supportsSearch: entry.supportsSearch === true,
      supportsSteer: entry.supportsSteer === true,
      supportsAgents: entry.supportsAgents === true,
      ...(entry.id === "claude" ? { supportsUltracode: isBinAvailable(bin, whichFn, env) && cliSupportsUltracode(bin, env) } : {}),
      ...(entry.supportsPlanModel ? { supportsPlanModel: true } : {}),
      permissionModes: honouredPermissionModes(entry),
    };
    out.push(info);
  }

  if (includeSimulate) {
    out.push({
      id: SIMULATE_ENTRY.id,
      name: SIMULATE_ENTRY.name,
      available: true,
      supportsResume: false,
      models: [],
      modelInfo: [],
      efforts: [],
      supportsSearch: false,
      supportsSteer: false,
      permissionModes: honouredPermissionModes(SIMULATE_ENTRY),
    });
  }

  const catalogOpts = {
    env,
    home: opts.home,
    readFile: opts.readFile,
    readDir: opts.readDir,
    cliCache: opts.cliCache || catalogCliCache,
  };
  catalogDivergence.attachCatalogNotes(out, catalogOpts);
  catalogDivergence.alignCatalogWithLive(out, catalogOpts);
  catalogDivergence.applyCodexLiveTraits(out, catalogOpts);

  return out;
}

module.exports = {
  PROVIDERS,
  CATALOG_REV,
  SIMULATE_ENTRY,
  GENERIC_ENTRY,
  ALL_PERMISSION_MODES,
  getProvider,
  sessionIdForResume,
  usesPlanModel,
  turnModelFor,
  planActSwitchNote,
  ejectCommand,
  knownProviderIds,
  resolveBin,
  isBinAvailable,
  defaultWhich,
  clearWhichCache,
  listProviders,
  honouredEfforts,
  modelSupportsFast,
  modelSupportsUltracode,
  cliSupportsUltracode,
  remoteCliSupportsUltracode,
  codexModelAcceptsImages,
  probeCatalogCli,
  catalogCliProbeStarted,
  resetCatalogCliCache,
  honouredPermissionModes,
  snapPermissionMode,
  codexSandboxFor,
  opencodeAuto,
};
