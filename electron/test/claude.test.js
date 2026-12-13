const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const Module = require("node:module");
const { rmTree } = require("./support/rmTree.js");

// ipc.js requires("electron") at load; electron is not installed for tests.
{
  const origLoad = Module._load;
  Module._load = function (request) {
    if (request === "electron") {
      return {
        ipcMain: { handle() {} },
        BrowserWindow: { getAllWindows: () => [] },
        dialog: {},
        shell: {},
        app: { getPath: () => os.tmpdir() },
      };
    }
    return origLoad.apply(this, arguments);
  };
}

const ipc = require("../ipc.js");
const { Store } = require("../store.js");
const services = require("../services.js");
const { createRunner, liveClaudeChildren } = require("../runner.js");
const { writeFakeBin } = require("./support/fakeBin.js");

/** 1x1 transparent PNG, the "tool-image" scenario's payload. */
const PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const { git } = require("./support/git.js");

async function loadCore() {
  const corePath = path.join(__dirname, "../../core/dist/index.js");
  return import(pathToFileURL(corePath).href);
}

function waitFor(predicate, { timeoutMs = 15000, intervalMs = 20 } = {}) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      try {
        if (predicate()) return resolve();
      } catch (e) {
        return reject(e);
      }
      if (Date.now() - start > timeoutMs) {
        return reject(new Error("waitFor timed out"));
      }
      setTimeout(tick, intervalMs);
    };
    tick();
  });
}

// Undefined until the file exists AND holds complete JSON. The fake CLIs write
// with plain writeFileSync, so an existsSync poll can land between the create
// and the write and JSON.parse sees an empty file (#1437).
function readJsonIfComplete(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

/**
 * Write a fake claude CLI script. Reads CODER_FAKE_CLAUDE_SCENARIO and optional
 * CODER_FAKE_CLAUDE_ARGV_FILE. Emits stream-json NDJSON on stdout.
 * @param {string} dir
 * @returns {string} path to the fake binary script
 */
async function writeFakeClaude(dir) {
  const body = `#!/usr/bin/env node
"use strict";
const fs = require("fs");
const path = require("path");

if (process.env.CODER_FAKE_CLAUDE_ARGV_FILE) {
  fs.writeFileSync(
    process.env.CODER_FAKE_CLAUDE_ARGV_FILE,
    JSON.stringify(process.argv.slice(1)),
    "utf8",
  );
}

const scenario = process.env.CODER_FAKE_CLAUDE_SCENARIO || "success";
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

function emit(obj) {
  process.stdout.write(JSON.stringify(obj) + "\\n");
}

// Record everything received on stdin (interactive mode delivers the prompt
// and control responses there) for test assertions.
let stdinRaw = "";
if (process.env.CODER_FAKE_CLAUDE_STDIN_FILE) {
  process.stdin.on("data", (c) => {
    stdinRaw += c;
    fs.writeFileSync(process.env.CODER_FAKE_CLAUDE_STDIN_FILE, stdinRaw, "utf8");
  });
}

async function main() {
  if (scenario === "fail-exit") {
    process.stderr.write("claude-stderr-boom\\n");
    process.exit(2);
    return;
  }

  if (scenario === "slow") {
    emit({ type: "system", subtype: "init", session_id: "sess-slow", model: "claude-test" });
    await delay(60000);
    process.exit(0);
    return;
  }

  // Mid-turn steer (issue #156): first user line starts work without a
  // result; a second user line is guidance on the same turn. steer-no-echo:
  // the CLI never takes the steer up (#1608).
  if (scenario === "steer-wait" || scenario === "steer-no-echo") {
    emit({ type: "system", subtype: "init", session_id: "sess-steer", model: "m" });
    let buf = "";
    let users = 0;
    process.stdin.on("data", (c) => {
      buf += c;
      let nl;
      while ((nl = buf.indexOf("\\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (!line.trim()) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.type !== "user") continue;
        users += 1;
        if (users === 1) {
          emit({
            type: "assistant",
            message: { content: [{ type: "text", text: "working..." }] },
          });
          continue;
        }
        // Taken up at a tool boundary: echoed before this turn's result.
        if (scenario === "steer-wait") {
          emit({ type: "user", message: { role: "user", content: msg.message.content }, isReplay: true });
        }
        emit({
          type: "assistant",
          message: { content: [{ type: "text", text: "redirected" }] },
        });
        emit({
          type: "result",
          subtype: "success",
          result: "redirected",
          usage: { input_tokens: 2, output_tokens: 2 },
          total_cost_usd: 0,
          num_turns: 1,
          session_id: "sess-steer",
        });
        process.exit(0);
      }
    });
    await delay(30000);
    process.exit(1);
    return;
  }

  if (scenario === "success") {
    emit({
      type: "system",
      subtype: "init",
      session_id: "sess-abc-001",
      model: "claude-opus-test",
    });
    await delay(30);
    emit({
      type: "assistant",
      message: {
        content: [{ type: "text", text: "Hello " }],
      },
    });
    await delay(30);
    emit({
      type: "assistant",
      message: {
        content: [{ type: "text", text: "world" }],
      },
    });
    await delay(30);
    emit({
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            id: "toolu_1",
            name: "Bash",
            input: { command: "npm test" },
          },
        ],
      },
    });
    await delay(30);
    emit({
      type: "user",
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: "toolu_1",
            content: [{ type: "text", text: "tests passed" }],
            is_error: false,
          },
        ],
      },
    });
    await delay(30);
    emit({
      type: "result",
      subtype: "success",
      result: "All done.",
      usage: { input_tokens: 100, output_tokens: 50 },
      total_cost_usd: 0.01,
      num_turns: 1,
      session_id: "sess-abc-001",
    });
    process.exit(0);
    return;
  }

  if (scenario === "tool-image") {
    emit({ type: "system", subtype: "init", session_id: "sess-img", model: "claude-opus-test" });
    await delay(20);
    emit({
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            id: "toolu_img",
            name: "Read",
            input: { file_path: "/tmp/shot-home.png" },
          },
        ],
      },
    });
    await delay(20);
    emit({
      type: "user",
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: "toolu_img",
            content: [
              { type: "text", text: "Read image" },
              {
                type: "image",
                source: {
                  type: "base64",
                  media_type: "image/png",
                  data: "${PNG_B64}",
                },
              },
            ],
            is_error: false,
          },
        ],
      },
    });
    await delay(20);
    emit({
      type: "result",
      subtype: "success",
      result: "looks good",
      usage: { input_tokens: 10, output_tokens: 5 },
      total_cost_usd: 0.001,
      num_turns: 1,
      session_id: "sess-img",
    });
    process.exit(0);
    return;
  }

  if (scenario === "tool-error") {
    emit({
      type: "system",
      subtype: "init",
      session_id: "sess-err",
      model: "claude-opus-test",
    });
    await delay(20);
    emit({
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            id: "toolu_err",
            name: "Bash",
            input: { command: "false" },
          },
        ],
      },
    });
    await delay(20);
    emit({
      type: "user",
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: "toolu_err",
            content: "command failed",
            is_error: true,
          },
        ],
      },
    });
    await delay(20);
    emit({
      type: "result",
      subtype: "success",
      result: "handled error",
      usage: { input_tokens: 10, output_tokens: 5 },
      total_cost_usd: 0.001,
      num_turns: 1,
      session_id: "sess-err",
    });
    process.exit(0);
    return;
  }

  if (scenario === "todos") {
    emit({
      type: "system",
      subtype: "init",
      session_id: "sess-todos",
      model: "claude-opus-test",
    });
    await delay(20);
    emit({
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            id: "toolu_todo_1",
            name: "TodoWrite",
            input: {
              todos: [
                { content: "Read the store", status: "completed" },
                { content: "Wire the runner", status: "in_progress" },
                { content: "Add a test", status: "pending" },
              ],
            },
          },
        ],
      },
    });
    await delay(20);
    emit({
      type: "result",
      subtype: "success",
      result: "done",
      session_id: "sess-todos",
    });
    process.exit(0);
    return;
  }

  // The turn ends while a background Agent still runs; its notification
  // lands between turns on the kept-alive CLI (sidebar Working shelf).
  if (scenario === "subagent-after-result") {
    emit({ type: "system", subtype: "init", session_id: "sess-sub-late", model: "claude-opus-test" });
    await delay(20);
    emit({
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            id: "toolu_late_bg",
            name: "Agent",
            input: { description: "Late research", subagent_type: "general-purpose" },
          },
        ],
      },
    });
    await delay(20);
    emit({
      type: "user",
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: "toolu_late_bg",
            content: [{ type: "text", text: "Async agent launched successfully. agentId: late1 The agent is working in the background." }],
            is_error: false,
          },
        ],
      },
    });
    await delay(20);
    emit({ type: "result", subtype: "success", result: "Launched.", usage: { input_tokens: 1, output_tokens: 1 }, total_cost_usd: 0, num_turns: 1 });
    await delay(150);
    // #1443: hold the agent (and the CLI) until the test drops this file.
    const release = process.env.CODER_FAKE_CLAUDE_RELEASE_FILE;
    if (release) {
      if (process.env.CODER_FAKE_CLAUDE_PID_FILE) {
        fs.writeFileSync(process.env.CODER_FAKE_CLAUDE_PID_FILE, String(process.pid), "utf8");
      }
      while (!fs.existsSync(release)) await delay(20);
    }
    emit({
      type: "user",
      message: {
        content: [
          {
            type: "text",
            text:
              "<task-notification>\\n<task-id>late1</task-id>\\n" +
              "<tool-use-id>toolu_late_bg</tool-use-id>\\n" +
              "<status>completed</status>\\n" +
              "</task-notification>",
          },
        ],
      },
    });
    // A held CLI stays up after the notification, like the real one.
    await delay(release ? 30000 : 50);
    process.exit(0);
    return;
  }

  // #1522: between turns a background agent reports progress as system
  // task_* events (shape from claude 2.1.283) plus its own parent-stamped
  // messages, then settles via a structured task_notification.
  if (scenario === "subagent-progress-after-result") {
    emit({ type: "system", subtype: "init", session_id: "sess-sub-prog", model: "claude-opus-test" });
    emit({
      type: "assistant",
      message: { content: [{ type: "tool_use", id: "toolu_prog_bg", name: "Agent", input: { description: "Progress research", subagent_type: "general-purpose" } }] },
    });
    emit({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "toolu_prog_bg", content: [{ type: "text", text: "Async agent launched successfully. agentId: prog1" }], is_error: false }] },
    });
    emit({ type: "result", subtype: "success", result: "Launched.", usage: { input_tokens: 1, output_tokens: 1 }, total_cost_usd: 0, num_turns: 1 });
    await delay(150);
    emit({ type: "system", subtype: "task_started", task_id: "prog1", tool_use_id: "toolu_prog_bg", description: "Progress research", subagent_type: "general-purpose", task_type: "local_agent" });
    emit({
      type: "assistant",
      parent_tool_use_id: "toolu_prog_bg",
      message: { content: [{ type: "tool_use", id: "toolu_child_1", name: "Grep", input: { pattern: "x" } }] },
    });
    await delay(50);
    // A stray event for an unknown agent must stay dropped.
    emit({ type: "system", subtype: "task_progress", task_id: "nope", tool_use_id: "toolu_unknown", summary: "stray" });
    emit({ type: "system", subtype: "task_progress", task_id: "prog1", tool_use_id: "toolu_prog_bg", description: "Progress research", usage: { total_tokens: 900, tool_uses: 3, duration_ms: 1200 }, last_tool_name: "Read", summary: "Reading the runner" });
    const release = process.env.CODER_FAKE_CLAUDE_RELEASE_FILE;
    while (release && !fs.existsSync(release)) await delay(20);
    emit({ type: "system", subtype: "task_notification", task_id: "prog1", tool_use_id: "toolu_prog_bg", status: "completed", output_file: "", summary: "Found it" });
    await delay(30000);
    process.exit(0);
    return;
  }

  if (scenario === "subagents") {
    emit({
      type: "system",
      subtype: "init",
      session_id: "sess-sub",
      model: "claude-opus-test",
    });
    await delay(20);
    emit({
      type: "assistant",
      message: {
        content: [
          {
            type: "tool_use",
            id: "toolu_sub_sync",
            name: "Agent",
            input: { description: "Map the panel", subagent_type: "Explore" },
          },
          {
            type: "tool_use",
            id: "toolu_sub_bg",
            name: "Agent",
            input: {
              description: "Background research",
              subagent_type: "general-purpose",
            },
          },
        ],
      },
    });
    await delay(20);
    emit({
      type: "user",
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: "toolu_sub_sync",
            content: [{ type: "text", text: "Findings: panel maps to store" }],
            is_error: false,
          },
          {
            type: "tool_result",
            tool_use_id: "toolu_sub_bg",
            content: [
              {
                type: "text",
                text: "Async agent launched successfully. agentId: abc123 The agent is working in the background.",
              },
            ],
            is_error: false,
          },
        ],
      },
    });
    // Hold the background agent visibly running before its notification.
    await delay(150);
    emit({
      type: "user",
      message: {
        content: [
          {
            type: "text",
            text:
              "<task-notification>\\n<task-id>abc123</task-id>\\n" +
              "<tool-use-id>toolu_sub_bg</tool-use-id>\\n" +
              "<status>completed</status>\\n" +
              '<summary>Agent "Background research" finished</summary>\\n' +
              "</task-notification>",
          },
        ],
      },
    });
    await delay(20);
    emit({
      type: "result",
      subtype: "success",
      result: "Both agents done.",
      usage: { input_tokens: 10, output_tokens: 5 },
      total_cost_usd: 0.001,
      num_turns: 1,
      session_id: "sess-sub",
    });
    process.exit(0);
    return;
  }

  if (scenario === "linger-then-exit") {
    // A complete turn, then the process stays alive (so the runner keeps it
    // for reuse) and dies without ever reading the next turn off stdin.
    // Death is triggered by that turn's stdin write, not a timer: a fixed
    // delay can expire before turn two on a loaded machine, and then the
    // runner declines the reuse and the test stops covering the respawn
    // without ever going red. The listener attaches first so turn one's
    // already-buffered prompt is consumed before the gate opens.
    let answered = false;
    process.stdin.resume();
    process.stdin.on("data", () => {
      if (answered) process.exit(0);
    });
    emit({
      type: "system",
      subtype: "init",
      session_id: "sess-abc-001",
      model: "claude-opus-test",
    });
    await delay(20);
    emit({
      type: "assistant",
      message: { content: [{ type: "text", text: "First turn reply" }] },
    });
    await delay(20);
    emit({
      type: "result",
      subtype: "success",
      result: "First done.",
      usage: { input_tokens: 100, output_tokens: 50 },
      total_cost_usd: 0.01,
      num_turns: 1,
      session_id: "sess-abc-001",
    });
    answered = true;
    return;
  }

  if (scenario === "deaf-reuse") {
    // A complete turn, then the process stays alive forever without ever
    // reading stdin (and without exiting). The reuse write succeeds into the
    // pipe buffer; only the ACK timer converting that into an exit can
    // recover the turn.
    emit({
      type: "system",
      subtype: "init",
      session_id: "sess-abc-001",
      model: "claude-opus-test",
    });
    await delay(20);
    emit({
      type: "assistant",
      message: { content: [{ type: "text", text: "First turn reply" }] },
    });
    await delay(20);
    emit({
      type: "result",
      subtype: "success",
      result: "First done.",
      usage: { input_tokens: 100, output_tokens: 50 },
      total_cost_usd: 0.01,
      num_turns: 1,
      session_id: "sess-abc-001",
    });
    setInterval(() => {}, 1 << 30);
    return;
  }

  if (scenario === "resume-turn") {
    // Second turn: expect --resume in argv (asserted by test via argv file).
    // Pre-2.1.277 CLIs reset totals per process; without a version a
    // cost-only resumed result has no provable baseline (#1961).
    emit({
      type: "system",
      subtype: "init",
      session_id: "sess-abc-001",
      model: "claude-opus-test",
      claude_code_version: "2.1.276",
    });
    await delay(20);
    emit({
      type: "assistant",
      message: {
        content: [{ type: "text", text: "Second turn reply" }],
      },
    });
    await delay(20);
    emit({
      type: "result",
      subtype: "success",
      result: "Second done.",
      usage: { input_tokens: 40, output_tokens: 20 },
      total_cost_usd: 0.005,
      num_turns: 2,
      session_id: "sess-abc-001",
    });
    process.exit(0);
    return;
  }

  if (scenario === "session-lost") {
    // Real shape from --resume <id> when the session file lives under a
    // different cwd's project dir (verified live): no init event, instant
    // error result carrying the stale id and an errors array.
    process.stderr.write(
      "No conversation found with session ID: sess-stale-999\\n",
    );
    emit({
      type: "result",
      subtype: "error_during_execution",
      duration_ms: 0,
      is_error: true,
      num_turns: 0,
      session_id: "sess-stale-999",
      total_cost_usd: 0,
      usage: { input_tokens: 0, output_tokens: 0 },
      errors: ["No conversation found with session ID: sess-stale-999"],
    });
    process.exit(0);
    return;
  }

  // Issue #549: CLI-side cancel (Grok permission auto-cancel, user interrupt
  // that still emitted a result). errors[] is the bare token "cancelled".
  if (scenario === "result-cancelled") {
    emit({
      type: "system",
      subtype: "init",
      session_id: "sess-cancel",
      model: "m",
    });
    await delay(20);
    emit({
      type: "assistant",
      message: { content: [{ type: "text", text: "About to run a tool" }] },
    });
    await delay(20);
    emit({
      type: "result",
      subtype: "error_during_execution",
      duration_ms: 40,
      is_error: true,
      num_turns: 1,
      session_id: "sess-cancel",
      total_cost_usd: 0,
      usage: { input_tokens: 1, output_tokens: 1 },
      result: "About to run a tool",
      errors: ["cancelled"],
    });
    process.exit(0);
    return;
  }

  if (scenario === "result-exec-error") {
    emit({
      type: "system",
      subtype: "init",
      session_id: "sess-exec-err",
      model: "m",
    });
    await delay(20);
    emit({
      type: "result",
      subtype: "error_during_execution",
      duration_ms: 10,
      is_error: true,
      num_turns: 0,
      session_id: "sess-exec-err",
      total_cost_usd: 0,
      usage: { input_tokens: 0, output_tokens: 0 },
      errors: ["MCP server memory failed: connection refused"],
    });
    process.exit(0);
    return;
  }

  if (scenario === "result-exec-error-stderr") {
    process.stderr.write("host: tool gated with no prompt channel\\n");
    await delay(40);
    emit({
      type: "result",
      subtype: "error_during_execution",
      duration_ms: 10,
      is_error: true,
      num_turns: 0,
      session_id: "sess-exec-stderr",
      total_cost_usd: 0,
      usage: { input_tokens: 0, output_tokens: 0 },
      errors: [],
    });
    process.exit(0);
    return;
  }

  if (scenario === "result-cancelled-plus-error") {
    emit({
      type: "system",
      subtype: "init",
      session_id: "sess-cancel-plus",
      model: "m",
    });
    await delay(20);
    emit({
      type: "result",
      subtype: "error_during_execution",
      duration_ms: 10,
      is_error: true,
      num_turns: 1,
      session_id: "sess-cancel-plus",
      total_cost_usd: 0,
      usage: { input_tokens: 1, output_tokens: 1 },
      errors: ["cancelled", "Write: permission denied"],
    });
    process.exit(0);
    return;
  }

  if (scenario === "result-only") {
    emit({
      type: "system",
      subtype: "init",
      session_id: "sess-ro",
      model: "m",
    });
    await delay(20);
    emit({
      type: "result",
      subtype: "success",
      result: "Only result text",
      usage: { input_tokens: 1, output_tokens: 2 },
      total_cost_usd: 0,
      num_turns: 1,
      session_id: "sess-ro",
    });
    process.exit(0);
    return;
  }

  // Issue #17: leftover empty success, then the real turn. The runner must
  // not finalize on the empty result or the real stream is dropped.
  if (scenario === "phantom-then-real") {
    emit({
      type: "system",
      subtype: "init",
      session_id: "sess-ph",
      model: "m",
    });
    await delay(20);
    emit({
      type: "result",
      subtype: "success",
      result: "",
      usage: { input_tokens: 0, output_tokens: 0 },
      total_cost_usd: 0,
      num_turns: 0,
      session_id: "sess-ph",
    });
    // Wide gap: the test asserts "no reply yet" 40ms after start, and a
    // loaded CI runner ate an 80ms gap.
    await delay(400);
    emit({
      type: "assistant",
      message: { content: [{ type: "text", text: "real reply" }] },
    });
    await delay(20);
    emit({
      type: "result",
      subtype: "success",
      result: "real reply",
      usage: { input_tokens: 2, output_tokens: 3 },
      total_cost_usd: 0,
      num_turns: 1,
      session_id: "sess-ph",
    });
    process.exit(0);
    return;
  }

  // Issue #17: empty success and nothing else, then death. Process exit is
  // the only evidence that the empty result really was the whole turn.
  if (scenario === "phantom-only") {
    emit({
      type: "system",
      subtype: "init",
      session_id: "sess-po",
      model: "m",
    });
    await delay(20);
    emit({
      type: "result",
      subtype: "success",
      result: "",
      usage: { input_tokens: 0, output_tokens: 0 },
      total_cost_usd: 0,
      num_turns: 0,
      session_id: "sess-po",
    });
    await delay(20);
    process.exit(0);
    return;
  }

  // Issue #17, real trace: a resumed CLI settles a queued task-notification
  // as its own turn (empty success), and the real turn's first token lands
  // long after — 48s in the wild, on Opus with a large session. Nothing may
  // fail the turn while the CLI is alive and still working on it.
  if (scenario === "phantom-then-slow-real") {
    emit({
      type: "system",
      subtype: "init",
      session_id: "sess-psr",
      model: "m",
    });
    await delay(20);
    emit({
      type: "result",
      subtype: "success",
      result: "",
      usage: { input_tokens: 0, output_tokens: 0 },
      total_cost_usd: 0,
      num_turns: 0,
      session_id: "sess-psr",
    });
    await delay(400);
    emit({
      type: "assistant",
      message: { content: [{ type: "text", text: "slow real reply" }] },
    });
    await delay(20);
    emit({
      type: "result",
      subtype: "success",
      result: "slow real reply",
      usage: { input_tokens: 2, output_tokens: 3 },
      total_cost_usd: 0,
      num_turns: 1,
      session_id: "sess-psr",
    });
    process.exit(0);
    return;
  }

  // Issue #17: phantom, then real content, then death with no result of our
  // own. The exit must be surfaced, not silently checkmarked.
  if (scenario === "phantom-then-die") {
    emit({
      type: "system",
      subtype: "init",
      session_id: "sess-pd",
      model: "m",
    });
    await delay(20);
    emit({
      type: "result",
      subtype: "success",
      result: "",
      usage: { input_tokens: 0, output_tokens: 0 },
      total_cost_usd: 0,
      num_turns: 0,
      session_id: "sess-pd",
    });
    await delay(20);
    emit({
      type: "assistant",
      message: { content: [{ type: "text", text: "partial work" }] },
    });
    await delay(20);
    process.stderr.write("claude-died-mid-turn\\n");
    process.exit(3);
    return;
  }

  // Emit result then linger, trapping SIGTERM briefly so stopAll reaper is needed.
  if (scenario === "result-then-hang") {
    const markerDir = process.env.CODER_FAKE_CLAUDE_MARKER_DIR || "";
    if (markerDir) {
      try {
        fs.mkdirSync(markerDir, { recursive: true });
        fs.writeFileSync(path.join(markerDir, "pid"), String(process.pid), "utf8");
      } catch { /* ignore */ }
    }
    emit({
      type: "system",
      subtype: "init",
      session_id: "sess-hang",
      model: "m",
    });
    await delay(20);
    emit({
      type: "assistant",
      message: { content: [{ type: "text", text: "hang after result" }] },
    });
    await delay(20);
    // Trap SIGTERM briefly so a naive kill without tracking would miss us if
    // the handle was already dropped; write a marker so tests can observe.
    // Install before result: its observer can immediately call stopAll.
    let gotTerm = false;
    process.on("SIGTERM", () => {
      if (gotTerm) return;
      gotTerm = true;
      if (markerDir) {
        try {
          fs.writeFileSync(path.join(markerDir, "sigterm"), "1", "utf8");
        } catch { /* ignore */ }
      }
      setTimeout(() => process.exit(0), 200);
    });
    emit({
      type: "result",
      subtype: "success",
      result: "hang after result",
      usage: { input_tokens: 1, output_tokens: 2 },
      total_cost_usd: 0,
      num_turns: 1,
      session_id: "sess-hang",
    });
    // Stay alive until reaped (or 30s safety).
    await delay(30000);
    process.exit(0);
    return;
  }

  // Ask permission for one Bash call, then finish according to the answer.
  if (scenario === "permission") {
    emit({ type: "system", subtype: "init", session_id: "sess-perm", model: "m" });
    await delay(20);
    emit({
      type: "control_request",
      request_id: "req-perm-1",
      request: {
        subtype: "can_use_tool",
        tool_name: "Bash",
        input: { command: process.env.CODER_FAKE_CLAUDE_PERM_COMMAND || "npm test" },
        ...(process.env.CODER_FAKE_CLAUDE_PERM_SUGGESTIONS
          ? { permission_suggestions: JSON.parse(process.env.CODER_FAKE_CLAUDE_PERM_SUGGESTIONS) }
          : {}),
      },
    });
    let buf = "";
    process.stdin.on("data", (c) => {
      buf += c;
      let nl;
      while ((nl = buf.indexOf("\\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (!line.trim()) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.type !== "control_response") continue;
        if (process.env.CODER_FAKE_CLAUDE_CTRL_FILE) {
          fs.writeFileSync(process.env.CODER_FAKE_CLAUDE_CTRL_FILE, JSON.stringify(msg), "utf8");
        }
        const inner = (msg.response && msg.response.response) || {};
        emit({
          type: "result",
          subtype: "success",
          result: inner.behavior === "allow" ? "tool allowed" : "tool denied",
          usage: { input_tokens: 1, output_tokens: 1 },
          total_cost_usd: 0,
          num_turns: 1,
          session_id: "sess-perm",
        });
        process.exit(0);
      }
    });
    await delay(30000);
    process.exit(1);
    return;
  }

  // Ask the user a question (AskUserQuestion), finish echoing the answer.
  if (scenario === "question") {
    emit({ type: "system", subtype: "init", session_id: "sess-q", model: "m" });
    await delay(20);
    emit({
      type: "control_request",
      request_id: "req-q-1",
      request: {
        subtype: "can_use_tool",
        tool_name: "AskUserQuestion",
        input: {
          questions: [
            {
              question: "Which database?",
              header: "Database",
              multiSelect: false,
              options: [
                { label: "Postgres", description: "Relational" },
                { label: "SQLite", description: "Embedded" },
              ],
            },
          ],
        },
      },
    });
    let buf = "";
    process.stdin.on("data", (c) => {
      buf += c;
      let nl;
      while ((nl = buf.indexOf("\\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (!line.trim()) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.type !== "control_response") continue;
        if (process.env.CODER_FAKE_CLAUDE_CTRL_FILE) {
          fs.writeFileSync(process.env.CODER_FAKE_CLAUDE_CTRL_FILE, JSON.stringify(msg), "utf8");
        }
        emit({
          type: "result",
          subtype: "success",
          result: "answered",
          usage: { input_tokens: 1, output_tokens: 1 },
          total_cost_usd: 0,
          num_turns: 1,
          session_id: "sess-q",
        });
        process.exit(0);
      }
    });
    await delay(30000);
    process.exit(1);
    return;
  }

  // Ask to leave plan mode (ExitPlanMode) with a markdown plan.
  if (scenario === "plan") {
    emit({ type: "system", subtype: "init", session_id: "sess-plan", model: "m" });
    await delay(20);
    emit({
      type: "control_request",
      request_id: "req-plan-1",
      request: {
        subtype: "can_use_tool",
        tool_name: "ExitPlanMode",
        input: { plan: "## Steps\\n\\n1. Add the card\\n2. Wire the buttons" },
      },
    });
    let buf = "";
    process.stdin.on("data", (c) => {
      buf += c;
      let nl;
      while ((nl = buf.indexOf("\\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (!line.trim()) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.type !== "control_response") continue;
        if (process.env.CODER_FAKE_CLAUDE_CTRL_FILE) {
          fs.writeFileSync(process.env.CODER_FAKE_CLAUDE_CTRL_FILE, JSON.stringify(msg), "utf8");
        }
        emit({
          type: "result",
          subtype: "success",
          result: "planned",
          usage: { input_tokens: 1, output_tokens: 1 },
          total_cost_usd: 0,
          num_turns: 1,
          session_id: "sess-plan",
        });
        process.exit(0);
      }
    });
    await delay(30000);
    process.exit(1);
    return;
  }

  // Persistent interactive CLI: one turn per stdin user message, process
  // stays alive between turns (issue #8 keep-alive lifecycle).
  if (scenario === "multi-turn") {
    const markerDir = process.env.CODER_FAKE_CLAUDE_MARKER_DIR || "";
    if (markerDir) {
      try {
        fs.mkdirSync(markerDir, { recursive: true });
        fs.appendFileSync(path.join(markerDir, "spawns"), String(process.pid) + "\\n");
      } catch { /* ignore */ }
    }
    emit({ type: "system", subtype: "init", session_id: "sess-multi", model: "m" });
    let turn = 0;
    let buf = "";
    process.stdin.on("data", (c) => {
      buf += c;
      let nl;
      while ((nl = buf.indexOf("\\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (!line.trim()) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.type !== "user") continue;
        turn += 1;
        const n = turn;
        emit({
          type: "assistant",
          message: { content: [{ type: "text", text: "reply " + n }] },
        });
        emit({
          type: "result",
          subtype: "success",
          result: "reply " + n,
          usage: { input_tokens: 1, output_tokens: 1 },
          total_cost_usd: 0,
          num_turns: n,
          session_id: "sess-multi",
        });
      }
    });
    await delay(30000);
    process.exit(0);
    return;
  }

  // Emit a result, then a control_request AFTER the turn settled (idle
  // window). Records the runner's control_response to CTRL_FILE.
  if (scenario === "late-permission") {
    emit({ type: "system", subtype: "init", session_id: "sess-late", model: "m" });
    let buf = "";
    let sentReq = false;
    process.stdin.on("data", (c) => {
      buf += c;
      let nl;
      while ((nl = buf.indexOf("\\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (!line.trim()) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.type === "user" && !sentReq) {
          sentReq = true;
          emit({
            type: "result",
            subtype: "success",
            result: "late done",
            usage: { input_tokens: 1, output_tokens: 1 },
            total_cost_usd: 0,
            num_turns: 1,
            session_id: "sess-late",
          });
          setTimeout(() => {
            emit({
              type: "control_request",
              request_id: "req-late-1",
              request: {
                subtype: "can_use_tool",
                tool_name: "Bash",
                input: { command: "echo hi" },
              },
            });
          }, 150);
        } else if (msg.type === "control_response") {
          if (process.env.CODER_FAKE_CLAUDE_CTRL_FILE) {
            fs.writeFileSync(process.env.CODER_FAKE_CLAUDE_CTRL_FILE, JSON.stringify(msg), "utf8");
          }
          process.exit(0);
        }
      }
    });
    await delay(30000);
    process.exit(1);
    return;
  }

  process.stderr.write("unknown scenario " + scenario + "\\n");
  process.exit(1);
}

main().catch((e) => {
  process.stderr.write(String(e) + "\\n");
  process.exit(1);
});
`;
  return writeFakeBin(path.join(dir, "fake-claude"), body);
}

describe("runner claude provider", () => {
  let tmpDir;
  let store;
  let runner;
  let pushes;
  let core;
  let prevSimulate;
  let prevAgentCmd;
  let prevClaudeBin;
  let prevScenario;
  let prevArgvFile;
  let fakeClaude;
  let argvFile;

  let prevGrokMcpDisable;
  let prevGrokBin;
  let prevMarkerDir;
  let prevPhantomGrace;
  let prevAckMs;

  beforeEach(async () => {
    prevSimulate = process.env.CODER_SIMULATE;
    prevAgentCmd = process.env.CODER_AGENT_CMD;
    prevClaudeBin = process.env.CODER_CLAUDE_BIN;
    prevScenario = process.env.CODER_FAKE_CLAUDE_SCENARIO;
    prevArgvFile = process.env.CODER_FAKE_CLAUDE_ARGV_FILE;
    prevGrokMcpDisable = process.env.CODER_GROK_MCP_DISABLE;
    prevGrokBin = process.env.CODER_GROK_BIN;
    prevMarkerDir = process.env.CODER_FAKE_CLAUDE_MARKER_DIR;
    prevPhantomGrace = process.env.CODER_PHANTOM_RESULT_GRACE_MS;
    prevAckMs = process.env.CODER_CLAUDE_ACK_MS;

    delete process.env.CODER_SIMULATE;
    delete process.env.CODER_AGENT_CMD;
    delete process.env.CODER_FAKE_CLAUDE_MARKER_DIR;
    // Structural kill switch + fake bin: supervisor tests must never touch
    // ~/.grok/config.toml via real `grok mcp add -s user`.
    process.env.CODER_GROK_MCP_DISABLE = "1";
    process.env.CODER_GROK_BIN = "no-grok-not-a-real-binary";

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "coder-claude-"));
    fakeClaude = await writeFakeClaude(tmpDir);
    argvFile = path.join(tmpDir, "argv.json");
    process.env.CODER_CLAUDE_BIN = fakeClaude;
    process.env.CODER_FAKE_CLAUDE_ARGV_FILE = argvFile;

    store = new Store(path.join(tmpDir, "store.json"));
    pushes = [];
    core = await loadCore();
    runner = createRunner({
      store,
      core,
      pushFn: (channel, payload) => {
        pushes.push({ channel, payload });
      },
      tickMs: 15,
      userDataPath: tmpDir,
    });

    const repo = path.join(tmpDir, "app");
    fs.mkdirSync(repo);
    git(repo, ["init"]);
    const project = await services.addProject(store, repo);
    services.createThread(store, {
      projectId: project.id,
      title: "Claude Thread",
    });
  });

  afterEach(async () => {
    if (runner) runner.stopAll();
    await rmTree(tmpDir);
    if (prevSimulate === undefined) delete process.env.CODER_SIMULATE;
    else process.env.CODER_SIMULATE = prevSimulate;
    if (prevAgentCmd === undefined) delete process.env.CODER_AGENT_CMD;
    else process.env.CODER_AGENT_CMD = prevAgentCmd;
    if (prevClaudeBin === undefined) delete process.env.CODER_CLAUDE_BIN;
    else process.env.CODER_CLAUDE_BIN = prevClaudeBin;
    if (prevScenario === undefined) delete process.env.CODER_FAKE_CLAUDE_SCENARIO;
    else process.env.CODER_FAKE_CLAUDE_SCENARIO = prevScenario;
    if (prevArgvFile === undefined) delete process.env.CODER_FAKE_CLAUDE_ARGV_FILE;
    else process.env.CODER_FAKE_CLAUDE_ARGV_FILE = prevArgvFile;
    if (prevMarkerDir === undefined) delete process.env.CODER_FAKE_CLAUDE_MARKER_DIR;
    else process.env.CODER_FAKE_CLAUDE_MARKER_DIR = prevMarkerDir;
    if (prevGrokMcpDisable === undefined) delete process.env.CODER_GROK_MCP_DISABLE;
    else process.env.CODER_GROK_MCP_DISABLE = prevGrokMcpDisable;
    if (prevGrokBin === undefined) delete process.env.CODER_GROK_BIN;
    else process.env.CODER_GROK_BIN = prevGrokBin;
    if (prevPhantomGrace === undefined) delete process.env.CODER_PHANTOM_RESULT_GRACE_MS;
    else process.env.CODER_PHANTOM_RESULT_GRACE_MS = prevPhantomGrace;
    if (prevAckMs === undefined) delete process.env.CODER_CLAUDE_ACK_MS;
    else process.env.CODER_CLAUDE_ACK_MS = prevAckMs;
  });

  it("captures session id on init, streams text, pairs tools, final answer lands after tools", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "success";

    const thread = store.getThreads()[0];
    assert.equal(thread.provider, "claude");
    assert.equal(thread.sessionId, null);

    const { runId } = await runner.startRun({
      threadId: thread.id,
      prompt: "do the thing",
    });
    assert.ok(runId);

    await waitFor(() => {
      const t = store.getThreads().find((x) => x.id === thread.id);
      return t && t.status === "done";
    });

    const updated = store.getThread(thread.id);
    assert.equal(updated.sessionId, "sess-abc-001");

    const msgs = store.getMessages(thread.id);
    const assistants = msgs.filter((m) => m.role === "assistant");
    assert.equal(assistants.length, 2);
    assert.equal(assistants[0].text, "Hello world");
    assert.equal(assistants[0].runId, runId);
    // Final answer is its own message, appended after the tool call.
    assert.equal(assistants[1].text, "All done.");
    assert.ok(
      msgs.indexOf(assistants[1]) > msgs.findIndex((m) => m.role === "tool"),
    );

    const tools = msgs.filter((m) => m.role === "tool");
    assert.equal(tools.length, 1);
    assert.equal(tools[0].tool.id, "toolu_1");
    assert.equal(tools[0].tool.name, "Bash");
    assert.match(tools[0].tool.input, /npm test/);
    assert.equal(tools[0].tool.done, true);
    assert.equal(tools[0].tool.isError, false);
    assert.match(tools[0].tool.output, /tests passed/);
    assert.match(tools[0].text, /Bash/i);

    const workLog = store.getWorkLog(thread.id);
    const starting = workLog.filter((w) => w.label === "Starting agent");
    const working = workLog.filter((w) => w.label === "Agent working");
    assert.equal(starting.length, 1);
    assert.equal(starting[0].done, true);
    assert.equal(starting[0].runId, runId);
    assert.equal(working.length, 1);
    assert.equal(working[0].done, true);

    const usage = store.getUsage(thread.id);
    assert.ok(usage);
    assert.equal(usage.model, "claude-opus-test");
    assert.equal(usage.inputTokens, 100);
    assert.equal(usage.outputTokens, 50);
    assert.equal(usage.costUsd, 0.01);
    assert.equal(usage.turns, 1);

    const detail = services.getThreadDetail(store, thread.id);
    assert.equal(detail.usage.inputTokens, 100);
    assert.equal(detail.workflow, null);

    // argv: -p, stream-json in AND out, permission prompt routed to stdio;
    // the prompt itself travels over stdin, never argv.
    const argv = JSON.parse(fs.readFileSync(argvFile, "utf8"));
    assert.ok(argv.includes("-p"));
    assert.ok(argv.includes("--output-format"));
    assert.ok(argv.includes("--input-format"));
    assert.ok(argv.includes("stream-json"));
    assert.ok(argv.includes("--permission-prompt-tool"));
    assert.ok(argv.includes("stdio"));
    assert.ok(argv.includes("--verbose"));
    assert.ok(argv.includes("--include-partial-messages"));
    assert.ok(argv.includes("--replay-user-messages"));
    assert.ok(argv.includes("--permission-mode"));
    assert.ok(argv.includes("default"));
    assert.ok(!argv.includes("do the thing"));
    assert.ok(!argv.includes("--resume"));
  });

  it("mirrors the agent's TodoWrite list onto the thread as plan steps (issue #76)", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "todos";
    const thread = store.getThreads()[0];
    const updatedBefore = thread.updatedAt;
    await runner.startRun({ threadId: thread.id, prompt: "plan it" });

    await waitFor(() => (store.getThread(thread.id).planSteps || []).length > 0);
    assert.deepEqual(store.getThread(thread.id).planSteps, [
      { step: "Read the store", status: "done" },
      { step: "Wire the runner", status: "doing" },
      { step: "Add a test", status: "todo" },
    ]);
    // The run itself bumps updatedAt; the mirror must not be the reason.
    assert.ok(store.getThread(thread.id).updatedAt >= updatedBefore);
  });

  it("accepts a bound live turn plan and rejects malformed, foreign and stale updates", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "slow";
    const thread = store.getThreads()[0];
    await runner.startRun({ threadId: thread.id, prompt: "investigate and test" });
    const { createToolHandlers } = require("../orchServer.js");
    const handlers = createToolHandlers({ store, runner, boundProjectId: thread.projectId, boundThreadId: thread.id });
    const args = { threadId: thread.id, projectId: thread.projectId, runId: runner.activeRunId(thread.id), items: [
      { content: "Investigate", status: "completed" }, { content: "Test", status: "in_progress" },
    ] };
    assert.deepEqual(await handlers.update_plan(args), { shown: true });
    const plan = store.getThread(thread.id).planSteps;
    assert.deepEqual(plan, [{ step: "Investigate", status: "done" }, { step: "Test", status: "doing" }]);
    await assert.rejects(handlers.update_plan({ ...args, threadId: "someone-else" }), /bound caller/);
    await assert.rejects(handlers.update_plan({ ...args, runId: "previous-turn" }), /no longer active/);
    for (const items of [[], [{ content: "", status: "pending" }], [{ content: "x", status: "invalid" }], Array(13).fill(args.items[0])]) {
      await assert.rejects(handlers.update_plan({ ...args, items }), /Plan needs/);
    }
    await runner.stopRun({ threadId: thread.id });
    await assert.rejects(handlers.update_plan(args), /no longer active/);
    assert.deepEqual(store.getThread(thread.id).planSteps, plan, "interrupted work is not marked complete");
  });

  it("pushes threads:changed when a background subagent settles after the turn", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "subagent-after-result";
    const thread = store.getThreads()[0];
    await runner.startRun({ threadId: thread.id, prompt: "launch one" });
    // Turn over, agent still running: the sidebar files this on Working.
    await waitFor(() => {
      const t = store.getThread(thread.id);
      return t.status !== "working" && (t.subagents || []).some((s) => s.id === "toolu_late_bg" && s.status === "running");
    });
    const mark = pushes.length;
    await waitFor(() => (store.getThread(thread.id).subagents || []).every((s) => s.status !== "running"));
    await waitFor(() =>
      pushes.slice(mark).some(
        (p) =>
          p.channel === "threads:changed" &&
          Array.isArray(p.payload) &&
          p.payload.some(
            (row) => row.id === thread.id && (row.subagents || []).every((s) => s.status !== "running"),
          ),
      ),
    );
  });

  it("tracks Agent-tool subagents on the thread: sync → done, background runs until its task-notification (issue #21)", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "subagents";
    const thread = store.getThreads()[0];
    await runner.startRun({ threadId: thread.id, prompt: "spawn agents" });

    // After both tool_results: the sync agent is done, the background
    // launch ack keeps its agent running.
    await waitFor(() => {
      const subs = store.getThread(thread.id).subagents || [];
      return (
        subs.some((s) => s.id === "toolu_sub_sync" && s.status === "done") &&
        subs.some((s) => s.id === "toolu_sub_bg" && s.status === "running")
      );
    });

    // The task-notification settles the background agent.
    await waitFor(() => {
      const t = store.getThread(thread.id);
      return t.status === "done";
    });
    const subs = store.getThread(thread.id).subagents;
    assert.equal(subs.length, 2);
    const sync = subs.find((s) => s.id === "toolu_sub_sync");
    assert.equal(sync.description, "Map the panel");
    assert.equal(sync.agentType, "Explore");
    assert.equal(sync.status, "done");
    const bg = subs.find((s) => s.id === "toolu_sub_bg");
    assert.equal(bg.description, "Background research");
    assert.equal(bg.agentType, "general-purpose");
    assert.equal(bg.status, "done");

    // The rows reached the renderer on a thread:updated push.
    assert.ok(
      pushes.some(
        (p) =>
          p.channel === "thread:updated" &&
          p.payload.thread &&
          p.payload.thread.id === thread.id &&
          Array.isArray(p.payload.thread.subagents) &&
          p.payload.thread.subagents.length === 2,
      ),
    );
  });

  it("surfaces permission prompts and answers them over the control protocol", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "permission";
    const ctrlFile = path.join(tmpDir, "ctrl.json");
    const stdinFile = path.join(tmpDir, "stdin.txt");
    process.env.CODER_FAKE_CLAUDE_CTRL_FILE = ctrlFile;
    process.env.CODER_FAKE_CLAUDE_STDIN_FILE = stdinFile;
    try {
      const thread = store.getThreads()[0];
      await runner.startRun({ threadId: thread.id, prompt: "guarded work" });

      await waitFor(() => runner.getPendingPermission(thread.id) != null);
      const pending = runner.getPendingPermission(thread.id);
      assert.equal(pending.toolName, "Bash");
      assert.equal(pending.summary, "Bash: npm test");
      assert.equal(pending.command, "npm test");
      assert.ok(pending.requestId);

      // The sidebar sees Waiting: awaitingInput set and threads:changed pushed.
      assert.equal(store.getThread(thread.id).awaitingInput, true);
      assert.equal(store.getThread(thread.id).status, "working");
      assert.ok(
        pushes.some(
          (p) =>
            p.channel === "threads:changed" &&
            p.payload.some((t) => t.id === thread.id && t.awaitingInput === true),
        ),
      );

      // The prompt reached the renderer via a thread:updated push.
      assert.ok(
        pushes.some(
          (p) =>
            p.channel === "thread:updated" &&
            p.payload.thread.id === thread.id &&
            p.payload.pendingPermission &&
            p.payload.pendingPermission.requestId === pending.requestId,
        ),
      );

      runner.respondPermission({
        threadId: thread.id,
        requestId: pending.requestId,
        decision: "allowAlways",
      });
      assert.equal(runner.getPendingPermission(thread.id), null);
      assert.equal(store.getThread(thread.id).awaitingInput, false);

      await waitFor(() => store.getThread(thread.id).status === "done");

      // The CLI received a well-formed allow with a session-scoped rule.
      const ctrl = JSON.parse(fs.readFileSync(ctrlFile, "utf8"));
      assert.equal(ctrl.type, "control_response");
      assert.equal(ctrl.response.subtype, "success");
      assert.equal(ctrl.response.request_id, pending.requestId);
      assert.equal(ctrl.response.response.behavior, "allow");
      assert.deepEqual(ctrl.response.response.updatedInput, {
        command: "npm test",
      });
      assert.deepEqual(ctrl.response.response.updatedPermissions, [
        {
          type: "addRules",
          rules: [{ toolName: "Bash", ruleContent: "npm test:*" }],
          behavior: "allow",
          destination: "session",
        },
      ]);

      // The prompt was delivered on stdin, not argv.
      const firstStdinLine = JSON.parse(
        fs.readFileSync(stdinFile, "utf8").split("\n")[0],
      );
      assert.equal(firstStdinLine.type, "user");
      assert.match(firstStdinLine.message.content, /^guarded work\n\n\[Turn plan\]/);
      const argv = JSON.parse(fs.readFileSync(argvFile, "utf8"));
      assert.ok(!argv.includes("guarded work"));

      // The decision is recorded in the conversation.
      const msgs = store.getMessages(thread.id);
      assert.ok(
        msgs.some(
          (m) =>
            m.role === "event" &&
            m.text === "Allowed for session: Bash: npm test (rule: npm test:*)",
        ),
      );
    } finally {
      delete process.env.CODER_FAKE_CLAUDE_CTRL_FILE;
      delete process.env.CODER_FAKE_CLAUDE_STDIN_FILE;
    }
  });

  it("sending a redirect through a plain permission card declines it and keeps the turn going (#1762)", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "permission";
    const ctrlFile = path.join(tmpDir, "ctrl-redirect.json");
    process.env.CODER_FAKE_CLAUDE_CTRL_FILE = ctrlFile;
    try {
      const thread = store.getThreads()[0];
      await runner.startRun({ threadId: thread.id, prompt: "guarded work" });
      await waitFor(() => runner.getPendingPermission(thread.id) != null);
      const pending = runner.getPendingPermission(thread.id);
      const runId = runner.activeRunId(thread.id);

      runner.respondPermission({
        threadId: thread.id,
        requestId: pending.requestId,
        decision: "deny",
        redirect: "do the other thing instead",
      });

      // respondPermission is synchronous: everything it does to the store
      // (and the live run entry) is already true the instant it returns,
      // before the child process has had a tick to read the reply and
      // settle the turn. Check that here so a fast fake CLI cannot race
      // these out from under the assertions (#1762 review fix).
      assert.equal(
        runner.activeRunId(thread.id),
        runId,
        "the SAME live process keeps the turn, no second spawn",
      );
      const redirectMsg = store
        .getMessages(thread.id)
        .find((m) => m.role === "user" && m.text === "do the other thing instead");
      assert.ok(redirectMsg, "expected the redirect text as a user message");
      assert.equal(redirectMsg.steer, undefined);
      assert.equal(redirectMsg.runId, runId);
      // Not queued: the agent already has it, in this turn.
      assert.equal(store.getThread(thread.id).queued, null);

      // Claude's deny carries the redirect as the tool-denial reason.
      let ctrl;
      await waitFor(() => (ctrl = readJsonIfComplete(ctrlFile)) !== undefined);
      assert.equal(ctrl.response.response.behavior, "deny");
      assert.equal(
        ctrl.response.response.message,
        "Denied by user in Coder; the user wants this instead:\ndo the other thing instead",
      );

      await waitFor(() => store.getThread(thread.id).status === "done");
    } finally {
      delete process.env.CODER_FAKE_CLAUDE_CTRL_FILE;
    }
  });

  it("a pending approval survives an app restart and Allow resumes it once (#349)", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "permission";
    const ctrlFile = path.join(tmpDir, "ctrl-restart.json");
    process.env.CODER_FAKE_CLAUDE_CTRL_FILE = ctrlFile;
    try {
      const thread = store.getThreads()[0];
      await runner.startRun({ threadId: thread.id, prompt: "guarded work" });
      await waitFor(() => runner.getPendingPermission(thread.id) != null);
      const asked = runner.getPendingPermission(thread.id);

      // Quit, then boot a fresh store + runner from what reached disk.
      runner.stopAll();
      store = new Store(path.join(tmpDir, "store.json"));
      runner = createRunner({ store, core, pushFn: () => {}, tickMs: 15, userDataPath: tmpDir });

      const restored = runner.getPendingPermission(thread.id);
      assert.equal(restored.requestId, asked.requestId);
      assert.equal(restored.summary, "Bash: npm test");
      assert.equal(restored.command, "npm test");
      assert.equal(restored.restored, true);
      assert.equal(restored.acceptAlways, false);
      assert.equal(store.getThread(thread.id).awaitingInput, true);

      runner.respondPermission({ threadId: thread.id, requestId: asked.requestId, decision: "allow" });
      // The resume turn's re-ask of the same call passes without a card.
      await waitFor(() => fs.existsSync(ctrlFile));
      await waitFor(() => store.getThread(thread.id).status === "done");
      const ctrl = JSON.parse(fs.readFileSync(ctrlFile, "utf8"));
      assert.equal(ctrl.response.response.behavior, "allow");
      assert.equal(runner.getPendingPermission(thread.id), null);
      const t = store.getThread(thread.id);
      assert.equal(t.pendingApproval, null);
      assert.equal(t.restartGrant, null);
      assert.equal(t.awaitingInput, false);
      const msgs = store.getMessages(thread.id);
      assert.ok(msgs.some((m) => m.role === "event" && m.text === "Allowed after restart: Bash: npm test"));
      assert.ok(msgs.some((m) => m.role === "user" && m.text.startsWith("[restart] The app restarted while Bash: npm test")));
    } finally {
      delete process.env.CODER_FAKE_CLAUDE_CTRL_FILE;
    }
  });

  it("Deny on a restored approval closes it without starting a turn (#349)", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "permission";
    const thread = store.getThreads()[0];
    await runner.startRun({ threadId: thread.id, prompt: "guarded work" });
    await waitFor(() => runner.getPendingPermission(thread.id) != null);
    runner.stopAll();
    store = new Store(path.join(tmpDir, "store.json"));
    runner = createRunner({ store, core, pushFn: () => {}, tickMs: 15, userDataPath: tmpDir });

    const restored = runner.getPendingPermission(thread.id);
    runner.respondPermission({ threadId: thread.id, requestId: restored.requestId, decision: "deny" });
    assert.equal(runner.getPendingPermission(thread.id), null);
    assert.equal(runner.isRunning(thread.id), false);
    const t = store.getThread(thread.id);
    assert.equal(t.awaitingInput, false);
    assert.ok(!t.restartGrant);
  });

  it("approving an edited command runs the edit, not the original (#509)", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "permission";
    const ctrlFile = path.join(tmpDir, "ctrl-edit.json");
    process.env.CODER_FAKE_CLAUDE_CTRL_FILE = ctrlFile;
    try {
      const thread = store.getThreads()[0];
      await runner.startRun({ threadId: thread.id, prompt: "guarded work" });
      await waitFor(() => runner.getPendingPermission(thread.id) != null);
      const pending = runner.getPendingPermission(thread.id);
      assert.equal(pending.command, "npm test");

      runner.respondPermission({
        threadId: thread.id,
        requestId: pending.requestId,
        decision: "allow",
        updatedCommand: "npm build",
      });
      await waitFor(() => store.getThread(thread.id).status === "done");

      const ctrl = JSON.parse(fs.readFileSync(ctrlFile, "utf8"));
      assert.equal(ctrl.response.response.behavior, "allow");
      assert.deepEqual(ctrl.response.response.updatedInput, {
        command: "npm build",
      });
      assert.equal(ctrl.response.response.updatedPermissions, undefined);

      const msgs = store.getMessages(thread.id);
      assert.ok(
        msgs.some(
          (m) =>
            m.role === "event" &&
            m.text === "Allowed (edited): npm test → npm build",
        ),
      );
    } finally {
      delete process.env.CODER_FAKE_CLAUDE_CTRL_FILE;
    }
  });

  it("allow-always after an edit keys the session rule on the edited prefix (#509)", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "permission";
    const ctrlFile = path.join(tmpDir, "ctrl-edit-always.json");
    process.env.CODER_FAKE_CLAUDE_CTRL_FILE = ctrlFile;
    try {
      const thread = store.getThreads()[0];
      await runner.startRun({ threadId: thread.id, prompt: "guarded work" });
      await waitFor(() => runner.getPendingPermission(thread.id) != null);
      const pending = runner.getPendingPermission(thread.id);

      runner.respondPermission({
        threadId: thread.id,
        requestId: pending.requestId,
        decision: "allowAlways",
        updatedCommand: "npm build --watch",
      });
      await waitFor(() => store.getThread(thread.id).status === "done");

      const ctrl = JSON.parse(fs.readFileSync(ctrlFile, "utf8"));
      assert.deepEqual(ctrl.response.response.updatedInput, {
        command: "npm build --watch",
      });
      assert.deepEqual(ctrl.response.response.updatedPermissions, [
        {
          type: "addRules",
          rules: [{ toolName: "Bash", ruleContent: "npm build:*" }],
          behavior: "allow",
          destination: "session",
        },
      ]);

      const msgs = store.getMessages(thread.id);
      assert.ok(
        msgs.some(
          (m) =>
            m.role === "event" &&
            m.text ===
              "Allowed for session (edited): npm test → npm build --watch (rule: npm build:*)",
        ),
      );
    } finally {
      delete process.env.CODER_FAKE_CLAUDE_CTRL_FILE;
    }
  });

  for (const [alwaysRule, rule, note] of [
    ["npm run *", { toolName: "Bash", ruleContent: "npm run *" }, "npm run *"],
    ["*", { toolName: "Bash" }, "any Bash"],
  ]) {
    it(`allow-always with alwaysRule ${JSON.stringify(alwaysRule)} sends that rule (#479)`, async () => {
      process.env.CODER_FAKE_CLAUDE_SCENARIO = "permission";
      const ctrlFile = path.join(tmpDir, `ctrl-rule-${note.length}.json`);
      process.env.CODER_FAKE_CLAUDE_CTRL_FILE = ctrlFile;
      try {
        const thread = store.getThreads()[0];
        await runner.startRun({ threadId: thread.id, prompt: "guarded work" });
        await waitFor(() => runner.getPendingPermission(thread.id) != null);
        const pending = runner.getPendingPermission(thread.id);
        runner.respondPermission({
          threadId: thread.id,
          requestId: pending.requestId,
          decision: "allowAlways",
          alwaysRule,
        });
        await waitFor(() => store.getThread(thread.id).status === "done");
        const ctrl = JSON.parse(fs.readFileSync(ctrlFile, "utf8"));
        assert.deepEqual(ctrl.response.response.updatedPermissions, [
          { type: "addRules", rules: [rule], behavior: "allow", destination: "session" },
        ]);
        assert.ok(
          store.getMessages(thread.id).some(
            (m) => m.text === `Allowed for session: Bash: npm test (rule: ${note})`,
          ),
        );
      } finally {
        delete process.env.CODER_FAKE_CLAUDE_CTRL_FILE;
      }
    });
  }

  it("allow-always on a compound command sends the CLI's own rules and is remembered past the process", async () => {
    // Real 2.1.x suggestions for this shape: first-token `cd:*` covers none of it.
    const command = "cd /tmp/x && rm a.tgz && tar czf a.tgz app && npx tauri signer sign a.tgz";
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "permission";
    process.env.CODER_FAKE_CLAUDE_PERM_COMMAND = command;
    process.env.CODER_FAKE_CLAUDE_PERM_SUGGESTIONS = JSON.stringify([
      {
        type: "addRules",
        rules: [
          { toolName: "Read", ruleContent: "//tmp/x/**" },
          { toolName: "Bash", ruleContent: "rm a.tgz" },
          { toolName: "Bash", ruleContent: "tar czf *" },
        ],
        behavior: "allow",
        destination: "localSettings",
      },
      { type: "setMode", mode: "acceptEdits", destination: "session" },
      {
        type: "addRules",
        rules: [{ toolName: "Bash", ruleContent: "npx tauri signer *" }],
        behavior: "allow",
        destination: "localSettings",
      },
    ]);
    const ctrlFile = path.join(tmpDir, "ctrl-compound.json");
    process.env.CODER_FAKE_CLAUDE_CTRL_FILE = ctrlFile;
    try {
      const thread = store.getThreads()[0];
      await runner.startRun({ threadId: thread.id, prompt: "release" });
      await waitFor(() => runner.getPendingPermission(thread.id) != null);
      const pending = runner.getPendingPermission(thread.id);
      assert.deepEqual(pending.alwaysRules, [
        "Read(//tmp/x/**)",
        "rm a.tgz",
        "tar czf *",
        "npx tauri signer *",
      ]);
      runner.respondPermission({
        threadId: thread.id,
        requestId: pending.requestId,
        decision: "allowAlways",
      });
      await waitFor(() => store.getThread(thread.id).status === "done");
      const ctrl = JSON.parse(fs.readFileSync(ctrlFile, "utf8"));
      assert.deepEqual(ctrl.response.response.updatedPermissions, [
        {
          type: "addRules",
          rules: [
            { toolName: "Read", ruleContent: "//tmp/x/**" },
            { toolName: "Bash", ruleContent: "rm a.tgz" },
            { toolName: "Bash", ruleContent: "tar czf *" },
            { toolName: "Bash", ruleContent: "npx tauri signer *" },
          ],
          behavior: "allow",
          destination: "session",
        },
      ]);

      // A fresh CLI (the fake exits per turn, like an idle reap or restart)
      // has lost the session rule; Solenta still answers without a card.
      fs.rmSync(ctrlFile);
      await runner.startRun({ threadId: thread.id, prompt: "release again" });
      await waitFor(() => fs.existsSync(ctrlFile));
      assert.equal(runner.getPendingPermission(thread.id), null);
      const again = JSON.parse(fs.readFileSync(ctrlFile, "utf8"));
      assert.equal(again.response.response.behavior, "allow");
      assert.deepEqual(again.response.response.updatedInput, { command });
      await waitFor(() => store.getThread(thread.id).status === "done");

      // A different command on the same thread still asks.
      process.env.CODER_FAKE_CLAUDE_PERM_COMMAND = `${command} && echo done`;
      await runner.startRun({ threadId: thread.id, prompt: "release once more" });
      await waitFor(() => runner.getPendingPermission(thread.id) != null);
      runner.respondPermission({
        threadId: thread.id,
        requestId: runner.getPendingPermission(thread.id).requestId,
        decision: "deny",
      });
      await waitFor(() => store.getThread(thread.id).status === "done");
    } finally {
      delete process.env.CODER_FAKE_CLAUDE_PERM_COMMAND;
      delete process.env.CODER_FAKE_CLAUDE_PERM_SUGGESTIONS;
      delete process.env.CODER_FAKE_CLAUDE_CTRL_FILE;
    }
  });

  it("rejects an empty edited command without consuming the prompt (#509)", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "permission";
    const ctrlFile = path.join(tmpDir, "ctrl-empty.json");
    process.env.CODER_FAKE_CLAUDE_CTRL_FILE = ctrlFile;
    try {
      const thread = store.getThreads()[0];
      await runner.startRun({ threadId: thread.id, prompt: "guarded work" });
      await waitFor(() => runner.getPendingPermission(thread.id) != null);
      const pending = runner.getPendingPermission(thread.id);

      assert.throws(
        () =>
          runner.respondPermission({
            threadId: thread.id,
            requestId: pending.requestId,
            decision: "allow",
            updatedCommand: "   ",
          }),
        /Command cannot be empty/,
      );
      assert.equal(
        runner.getPendingPermission(thread.id)?.requestId,
        pending.requestId,
      );

      runner.respondPermission({
        threadId: thread.id,
        requestId: pending.requestId,
        decision: "deny",
      });
      await waitFor(() => store.getThread(thread.id).status === "done");
    } finally {
      delete process.env.CODER_FAKE_CLAUDE_CTRL_FILE;
    }
  });

  it("surfaces AskUserQuestion options and returns answers in updatedInput", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "question";
    const ctrlFile = path.join(tmpDir, "ctrl-q.json");
    process.env.CODER_FAKE_CLAUDE_CTRL_FILE = ctrlFile;
    try {
      const thread = store.getThreads()[0];
      await runner.startRun({ threadId: thread.id, prompt: "pick a db" });

      await waitFor(() => runner.getPendingPermission(thread.id) != null);
      const pending = runner.getPendingPermission(thread.id);
      assert.equal(pending.toolName, "AskUserQuestion");
      // The parsed questions ride along for the renderer's option picker.
      assert.deepEqual(pending.questions, [
        {
          question: "Which database?",
          header: "Database",
          multiSelect: false,
          options: [
            { label: "Postgres", description: "Relational" },
            { label: "SQLite", description: "Embedded" },
          ],
        },
      ]);

      runner.respondPermission({
        threadId: thread.id,
        requestId: pending.requestId,
        decision: "allow",
        answers: { "Which database?": "Postgres" },
      });
      await waitFor(() => store.getThread(thread.id).status === "done");

      // Answers merged into updatedInput; original questions preserved.
      const ctrl = JSON.parse(fs.readFileSync(ctrlFile, "utf8"));
      assert.equal(ctrl.response.response.behavior, "allow");
      assert.deepEqual(ctrl.response.response.updatedInput.answers, {
        "Which database?": "Postgres",
      });
      assert.equal(
        ctrl.response.response.updatedInput.questions[0].question,
        "Which database?",
      );
      assert.equal(ctrl.response.response.updatedPermissions, undefined);

      // The chosen answer is recorded in the conversation.
      const msgs = store.getMessages(thread.id);
      assert.ok(
        msgs.some((m) => m.role === "event" && m.text === "Answered: Postgres"),
      );
    } finally {
      delete process.env.CODER_FAKE_CLAUDE_CTRL_FILE;
    }
  });

  it("AskUserQuestion delivers file paths inside answers, not a new field (#1219)", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "question";
    const ctrlFile = path.join(tmpDir, "ctrl-q-files.json");
    process.env.CODER_FAKE_CLAUDE_CTRL_FILE = ctrlFile;
    try {
      const thread = store.getThreads()[0];
      await runner.startRun({ threadId: thread.id, prompt: "pick a db" });

      await waitFor(() => runner.getPendingPermission(thread.id) != null);
      const pending = runner.getPendingPermission(thread.id);
      runner.respondPermission({
        threadId: thread.id,
        requestId: pending.requestId,
        decision: "allow",
        answers: {
          "Which database?": "Postgres\nImage: /tmp/shot.png",
        },
      });
      await waitFor(() => store.getThread(thread.id).status === "done");

      const ctrl = JSON.parse(fs.readFileSync(ctrlFile, "utf8"));
      assert.deepEqual(ctrl.response.response.updatedInput.answers, {
        "Which database?": "Postgres\nImage: /tmp/shot.png",
      });
      assert.equal(ctrl.response.response.updatedInput.attachments, undefined);
    } finally {
      delete process.env.CODER_FAKE_CLAUDE_CTRL_FILE;
    }
  });

  it("surfaces an ExitPlanMode plan and leaves plan mode on approval", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "plan";
    const thread = store.getThreads()[0];
    store.updateThread(thread.id, { permissionMode: "plan" });
    await runner.startRun({ threadId: thread.id, prompt: "plan it" });

    await waitFor(() => runner.getPendingPermission(thread.id) != null);
    const pending = runner.getPendingPermission(thread.id);
    assert.equal(pending.toolName, "ExitPlanMode");
    // The plan markdown rides along for the renderer's plan card.
    assert.equal(pending.plan, "## Steps\n\n1. Add the card\n2. Wire the buttons");
    assert.equal(pending.questions, null);

    runner.respondPermission({
      threadId: thread.id,
      requestId: pending.requestId,
      decision: "allow",
    });
    await waitFor(() => store.getThread(thread.id).status === "done");

    // Approval ends plan mode so the next run executes instead of re-planning.
    assert.equal(store.getThread(thread.id).permissionMode, "default");
    // ...and the plan outlives the prompt, for the thread's plan card.
    assert.equal(
      store.getThread(thread.id).plan,
      "## Steps\n\n1. Add the card\n2. Wire the buttons",
    );
    const msgs = store.getMessages(thread.id);
    assert.ok(msgs.some((m) => m.role === "event" && m.text === "Plan approved"));
  });

  it("does not persist a rejected plan", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "plan";
    const thread = store.getThreads()[0];
    store.updateThread(thread.id, { permissionMode: "plan" });
    await runner.startRun({ threadId: thread.id, prompt: "plan it" });

    await waitFor(() => runner.getPendingPermission(thread.id) != null);
    runner.respondPermission({
      threadId: thread.id,
      requestId: runner.getPendingPermission(thread.id).requestId,
      decision: "deny",
    });
    await waitFor(() => store.getThread(thread.id).status === "done");

    // The agent is still planning: no card, and plan mode stays on.
    assert.equal(store.getThread(thread.id).plan, undefined);
    assert.equal(store.getThread(thread.id).permissionMode, "plan");
    // Deny already answered ExitPlanMode; do not reopen a persisted card
    // from the result string (issue #707).
    assert.ok(!store.getThread(thread.id).pendingPlan);
    assert.equal(runner.getPendingPermission(thread.id), null);
  });

  it("sends Keep planning notes to the live CLI with the rejection (#1501)", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "plan";
    const ctrlFile = path.join(tmpDir, "ctrl-plan-notes.json");
    process.env.CODER_FAKE_CLAUDE_CTRL_FILE = ctrlFile;
    try {
      const thread = store.getThreads()[0];
      store.updateThread(thread.id, { permissionMode: "plan" });
      await runner.startRun({ threadId: thread.id, prompt: "plan it" });

      await waitFor(() => runner.getPendingPermission(thread.id) != null);
      runner.respondPermission({
        threadId: thread.id,
        requestId: runner.getPendingPermission(thread.id).requestId,
        decision: "deny",
        feedback: "split step 2",
      });
      await waitFor(() => store.getThread(thread.id).status === "done");

      const ctrl = JSON.parse(fs.readFileSync(ctrlFile, "utf8"));
      assert.equal(ctrl.response.response.behavior, "deny");
      assert.match(ctrl.response.response.message, /keep planning/);
      assert.match(ctrl.response.response.message, /split step 2/);
      const msgs = store.getMessages(thread.id);
      assert.ok(
        msgs.some((m) => m.role === "event" && m.text === "Plan rejected: split step 2"),
      );
    } finally {
      delete process.env.CODER_FAKE_CLAUDE_CTRL_FILE;
    }
  });

  it("pairs tool_result is_error into tool message", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "tool-error";

    const thread = store.getThreads()[0];
    await runner.startRun({ threadId: thread.id, prompt: "fail tool" });

    await waitFor(() => {
      const t = store.getThreads().find((x) => x.id === thread.id);
      return t && t.status === "done";
    });

    const tool = store.getMessages(thread.id).find((m) => m.role === "tool");
    assert.ok(tool);
    assert.equal(tool.tool.done, true);
    assert.equal(tool.tool.isError, true);
    assert.match(tool.tool.output, /command failed/);
  });

  it("saves tool_result images to disk and names them on the tool message", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "tool-image";

    const thread = store.getThreads()[0];
    await runner.startRun({ threadId: thread.id, prompt: "screenshot it" });

    await waitFor(() => {
      const t = store.getThreads().find((x) => x.id === thread.id);
      return t && t.status === "done";
    });

    const tool = store.getMessages(thread.id).find((m) => m.role === "tool");
    assert.ok(tool);
    assert.equal(tool.tool.done, true);
    assert.equal(tool.tool.images.length, 1);
    // The base64 stays out of the transcript; only the file name is stored.
    assert.ok(!JSON.stringify(tool).includes(PNG_B64));
    const file = path.join(tmpDir, "tool-images", tool.tool.images[0]);
    assert.equal(fs.readFileSync(file).toString("base64"), PNG_B64);
    const { readToolImage } = require("../tool-images.js");
    assert.equal(
      await readToolImage(tmpDir, tool.tool.images[0]),
      `data:image/png;base64,${PNG_B64}`,
    );
  });

  it("accumulates usage across two turns and passes --resume", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "success";

    const thread = store.getThreads()[0];
    const first = await runner.startRun({
      threadId: thread.id,
      prompt: "turn one",
    });
    await waitFor(() => store.getThread(thread.id).status === "done");
    assert.equal(store.getThread(thread.id).sessionId, "sess-abc-001");

    const usage1 = store.getUsage(thread.id);
    assert.equal(usage1.inputTokens, 100);
    assert.equal(usage1.turns, 1);

    // Second turn with resume
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "resume-turn";
    fs.unlinkSync(argvFile);

    const second = await runner.startRun({
      threadId: thread.id,
      prompt: "turn two",
    });
    assert.notEqual(first.runId, second.runId);

    await waitFor(() => {
      const msgs = store.getMessages(thread.id);
      return msgs.some(
        (m) => m.role === "assistant" && m.text === "Second turn reply",
      );
    });
    await waitFor(() => store.getThread(thread.id).status === "done");

    const usage2 = store.getUsage(thread.id);
    assert.equal(usage2.inputTokens, 140);
    assert.equal(usage2.outputTokens, 70);
    assert.ok(Math.abs(usage2.costUsd - 0.015) < 1e-9);
    assert.equal(usage2.turns, 2);
    assert.equal(usage2.model, "claude-opus-test");

    const argv = JSON.parse(fs.readFileSync(argvFile, "utf8"));
    const resumeIdx = argv.indexOf("--resume");
    assert.ok(resumeIdx >= 0, `expected --resume in ${JSON.stringify(argv)}`);
    assert.equal(argv[resumeIdx + 1], "sess-abc-001");
    assert.ok(!argv.includes("turn two"));
  });

  it("respawns when the reused CLI exits without taking the turn", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "linger-then-exit";

    const thread = store.getThreads()[0];
    await runner.startRun({ threadId: thread.id, prompt: "turn one" });
    await waitFor(() => store.getThread(thread.id).status === "done");

    // Turn two lands while turn one's process is still alive but on its way
    // out: the runner reuses it, the prompt goes nowhere, and its exit(0)
    // must not fail a turn the CLI never saw.
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "resume-turn";
    fs.unlinkSync(argvFile);

    await runner.startRun({ threadId: thread.id, prompt: "turn two" });

    await waitFor(() =>
      store
        .getMessages(thread.id)
        .some((m) => m.role === "assistant" && m.text === "Second turn reply"),
    );
    await waitFor(() => store.getThread(thread.id).status === "done");

    const errs = store
      .getMessages(thread.id)
      .filter((m) => m.role === "event" && /Run error/i.test(m.text));
    assert.deepEqual(errs, [], `unexpected run errors: ${JSON.stringify(errs)}`);

    // The respawn is a real new process, resuming the same session.
    const argv = JSON.parse(fs.readFileSync(argvFile, "utf8"));
    const resumeIdx = argv.indexOf("--resume");
    assert.ok(resumeIdx >= 0, `expected --resume in ${JSON.stringify(argv)}`);
    assert.equal(argv[resumeIdx + 1], "sess-abc-001");
  });

  it("respawns when the reused CLI stops reading stdin without exiting", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "deaf-reuse";

    const thread = store.getThreads()[0];
    await runner.startRun({ threadId: thread.id, prompt: "turn one" });
    await waitFor(() => store.getThread(thread.id).status === "done");

    // Turn two is written to a live child that never reads stdin and never
    // exits. The ACK timer must convert that into an exit so the existing
    // respawn path can --resume the session.
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "resume-turn";
    process.env.CODER_CLAUDE_ACK_MS = "200";
    fs.unlinkSync(argvFile);

    await runner.startRun({ threadId: thread.id, prompt: "turn two" });

    await waitFor(() =>
      store
        .getMessages(thread.id)
        .some((m) => m.role === "assistant" && m.text === "Second turn reply"),
    );
    await waitFor(() => store.getThread(thread.id).status === "done");

    const errs = store
      .getMessages(thread.id)
      .filter((m) => m.role === "event" && /Run error/i.test(m.text));
    assert.deepEqual(errs, [], `unexpected run errors: ${JSON.stringify(errs)}`);

    const argv = JSON.parse(fs.readFileSync(argvFile, "utf8"));
    const resumeIdx = argv.indexOf("--resume");
    assert.ok(resumeIdx >= 0, `expected --resume in ${JSON.stringify(argv)}`);
    assert.equal(argv[resumeIdx + 1], "sess-abc-001");
  });

  it("nonzero exit without result sets failed + Run error", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "fail-exit";

    const thread = store.getThreads()[0];
    const { runId } = await runner.startRun({
      threadId: thread.id,
      prompt: "boom",
    });

    await waitFor(() => store.getThread(thread.id).status === "failed");

    const msgs = store.getMessages(thread.id);
    assert.ok(
      msgs.some(
        (m) =>
          m.role === "event" &&
          /Run error/i.test(m.text) &&
          /claude-stderr-boom/i.test(m.text) &&
          m.runId === runId,
      ),
    );
  });

  it("stale --resume (session lost) fails with the CLI error surfaced and clears sessionId", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "session-lost";

    const thread = store.getThreads()[0];
    store.updateThread(thread.id, { sessionId: "sess-stale-999" });

    const { runId } = await runner.startRun({
      threadId: thread.id,
      prompt: "follow-up after worktree cleanup",
    });

    await waitFor(() => store.getThread(thread.id).status === "failed");

    // Self-heal: the stale id is dropped so the next turn starts fresh
    // instead of failing forever on the same --resume.
    assert.equal(store.getThread(thread.id).sessionId, null);

    const msgs = store.getMessages(thread.id);
    const errEvent = msgs.find(
      (m) =>
        m.role === "event" &&
        /Run error/i.test(m.text) &&
        m.runId === runId,
    );
    assert.ok(errEvent, "expected Run error event");
    // The CLI's errors array must be visible; the adapter subtype must not.
    assert.ok(/No conversation found/.test(errEvent.text), errEvent.text);
    assert.ok(/starts fresh/.test(errEvent.text), errEvent.text);
    assert.ok(
      !/result subtype|error_during_execution/.test(errEvent.text),
      errEvent.text,
    );
    assert.ok(
      !/result subtype|error_during_execution/.test(
        String(store.getThread(thread.id).lastError || ""),
      ),
    );
  });

  it("CLI-side cancelled result leaves idle + Run stopped, not failed", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "result-cancelled";

    const thread = store.getThreads()[0];
    const { runId } = await runner.startRun({
      threadId: thread.id,
      prompt: "gated tool",
    });

    await waitFor(() =>
      ["idle", "failed", "done"].includes(store.getThread(thread.id).status),
    );

    const after = store.getThread(thread.id);
    assert.equal(after.status, "idle");
    assert.equal(after.lastError, null);
    const msgs = store.getMessages(thread.id);
    assert.ok(
      msgs.some(
        (m) =>
          m.role === "event" &&
          m.text === "Run stopped" &&
          m.runId === runId,
      ),
      `expected Run stopped event, got ${JSON.stringify(msgs.map((m) => m.text))}`,
    );
    assert.ok(
      store
        .getWorkLog(thread.id)
        .some((w) => w.label === "Run stopped" && w.done && w.runId === runId),
    );
    assert.ok(
      !msgs.some((m) => /result subtype|error_during_execution/i.test(m.text)),
    );
  });

  it("error_during_execution surfaces CLI errors[] without the subtype", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "result-exec-error";

    const thread = store.getThreads()[0];
    const { runId } = await runner.startRun({
      threadId: thread.id,
      prompt: "use memory",
    });

    await waitFor(() => store.getThread(thread.id).status === "failed");

    const errEvent = store
      .getMessages(thread.id)
      .find((m) => m.role === "event" && m.runId === runId);
    assert.ok(errEvent, "expected Run error event");
    assert.match(errEvent.text, /MCP server memory failed: connection refused/);
    assert.doesNotMatch(errEvent.text, /result subtype|error_during_execution/);
    assert.match(
      String(store.getThread(thread.id).lastError || ""),
      /MCP server memory failed/,
    );
    assert.doesNotMatch(
      String(store.getThread(thread.id).lastError || ""),
      /result subtype|error_during_execution/,
    );
  });

  it("error_during_execution with empty errors[] uses the stderr tail", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "result-exec-error-stderr";

    const thread = store.getThreads()[0];
    await runner.startRun({ threadId: thread.id, prompt: "gated" });
    await waitFor(() => store.getThread(thread.id).status === "failed");

    const errEvent = store
      .getMessages(thread.id)
      .find((m) => m.role === "event" && /Run error/i.test(m.text));
    assert.ok(errEvent, "expected Run error event");
    assert.match(errEvent.text, /tool gated with no prompt channel/);
    assert.doesNotMatch(errEvent.text, /result subtype|error_during_execution/);
  });

  it("cancelled plus another error stays a failure with the extra detail", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "result-cancelled-plus-error";

    const thread = store.getThreads()[0];
    await runner.startRun({ threadId: thread.id, prompt: "write file" });
    await waitFor(() => store.getThread(thread.id).status === "failed");

    const errEvent = store
      .getMessages(thread.id)
      .find((m) => m.role === "event" && /Run error/i.test(m.text));
    assert.ok(errEvent, "expected Run error event");
    assert.match(errEvent.text, /Write: permission denied/);
    assert.doesNotMatch(errEvent.text, /result subtype/);
    assert.equal(store.getThread(thread.id).status, "failed");
  });

  it("stopRun kills claude process and leaves idle + Run stopped", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "slow";

    const thread = store.getThreads()[0];
    const { runId } = await runner.startRun({
      threadId: thread.id,
      prompt: "long",
    });

    await waitFor(() => store.getThread(thread.id).status === "working");
    await new Promise((r) => setTimeout(r, 80));

    await runner.stopRun({ threadId: thread.id });

    assert.equal(store.getThread(thread.id).status, "idle");
    assert.ok(
      store
        .getMessages(thread.id)
        .some(
          (m) =>
            m.role === "event" &&
            /Run stopped/i.test(m.text) &&
            m.runId === runId,
        ),
    );

    await new Promise((r) => setTimeout(r, 150));
    assert.equal(store.getThread(thread.id).status, "idle");
  });

  it("uses result text when no assistant text was streamed", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "result-only";

    const thread = store.getThreads()[0];
    await runner.startRun({ threadId: thread.id, prompt: "quiet" });
    await waitFor(() => store.getThread(thread.id).status === "done");

    const assistants = store
      .getMessages(thread.id)
      .filter((m) => m.role === "assistant");
    assert.equal(assistants.length, 1);
    assert.equal(assistants[0].text, "Only result text");
  });

  it("does not finalize on an empty leftover result; the real turn still lands", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "phantom-then-real";

    const thread = store.getThreads()[0];
    await runner.startRun({ threadId: thread.id, prompt: "do work" });

    await waitFor(() =>
      store.getWorkLog(thread.id).some(
        (w) => w.label === "Starting agent" && w.done,
      ),
    );
    // Phantom empty success has already arrived (~20ms after init).
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(store.getThread(thread.id).status, "working");
    const working = store
      .getWorkLog(thread.id)
      .find((w) => w.label === "Agent working");
    assert.ok(working, "Agent working step must exist");
    assert.equal(working.done, false);
    assert.equal(
      store.getMessages(thread.id).filter((m) => m.role === "assistant").length,
      0,
    );

    await waitFor(() => store.getThread(thread.id).status === "done");
    const assistants = store
      .getMessages(thread.id)
      .filter((m) => m.role === "assistant");
    assert.ok(assistants.some((m) => m.text === "real reply"));
    assert.equal(store.getWorkLog(thread.id).find((w) => w.label === "Agent working").done, true);
  });

  it("keeps waiting when the real turn is slower than any fixed grace window", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "phantom-then-slow-real";
    // A short grace would fire ~300ms before the real turn streams anything.
    // Nothing may fail a turn whose CLI is alive and still working (#17).
    process.env.CODER_PHANTOM_RESULT_GRACE_MS = "80";

    const thread = store.getThreads()[0];
    await runner.startRun({ threadId: thread.id, prompt: "do work" });
    await waitFor(() =>
      ["done", "failed", "idle"].includes(store.getThread(thread.id).status),
    );

    assert.equal(store.getThread(thread.id).status, "done");
    const msgs = store.getMessages(thread.id);
    assert.ok(
      msgs.some((m) => m.role === "assistant" && m.text === "slow real reply"),
      "the real turn must land",
    );
    assert.deepEqual(
      msgs
        .filter((m) => m.role === "event" && !m.runConfiguration)
        .map((m) => m.text),
      [],
      "no fabricated failure while the CLI was still working",
    );
  });

  it("reports the exit when the CLI dies after a discarded leftover result", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "phantom-then-die";

    const thread = store.getThreads()[0];
    await runner.startRun({ threadId: thread.id, prompt: "do work" });
    await waitFor(() => store.getThread(thread.id).status === "failed");

    const events = store
      .getMessages(thread.id)
      .filter((m) => m.role === "event");
    assert.ok(
      events.some((m) => /Run error \(exit 3\)/.test(m.text)),
      `expected an exit-3 error, got ${JSON.stringify(events.map((e) => e.text))}`,
    );
    const work = store.getWorkLog(thread.id);
    assert.ok(work.some((w) => w.label === "Run error" && w.done));
    // The partial content the CLI did produce must survive.
    assert.ok(
      store
        .getMessages(thread.id)
        .some((m) => m.role === "assistant" && m.text === "partial work"),
    );
  });

  it("fails a turn that only ever emits an empty leftover result, then exits", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "phantom-only";

    const thread = store.getThreads()[0];
    await runner.startRun({ threadId: thread.id, prompt: "do work" });
    await waitFor(() => store.getThread(thread.id).status === "failed");

    const events = store
      .getMessages(thread.id)
      .filter((m) => m.role === "event");
    assert.ok(
      events.some((m) => /no output/i.test(m.text)),
      `expected a no-output event, got ${JSON.stringify(events.map((e) => e.text))}`,
    );
    assert.equal(
      store.getMessages(thread.id).filter((m) => m.role === "assistant").length,
      0,
    );
    const working = store
      .getWorkLog(thread.id)
      .find((w) => w.label === "Agent working");
    assert.ok(working && working.done);
  });

  it("stopAll reaps claude child that hung after result cleared the run slot", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "result-then-hang";
    const markerDir = path.join(tmpDir, "hang-markers");
    process.env.CODER_FAKE_CLAUDE_MARKER_DIR = markerDir;

    const thread = store.getThreads()[0];
    await runner.startRun({ threadId: thread.id, prompt: "hang please" });
    await waitFor(() => store.getThread(thread.id).status === "done");

    // Result cleared active Map; child must still be tracked for reaping.
    assert.equal(runner.isRunning(thread.id), false);
    assert.ok(
      liveClaudeChildren.size >= 1,
      "hung post-result child must remain in liveClaudeChildren",
    );

    // stopRun cannot reach the handle (slot cleared); stopAll reaper must.
    await runner.stopRun({ threadId: thread.id });
    assert.ok(
      liveClaudeChildren.size >= 1,
      "stopRun must not clear the reaper set for already-done runs",
    );

    runner.stopAll();

    await waitFor(
      () => fs.existsSync(path.join(markerDir, "sigterm")),
      { timeoutMs: 5000 },
    );
    await waitFor(() => liveClaudeChildren.size === 0, { timeoutMs: 5000 });
  });

  it("adds --mcp-config to claude argv only when memory server is healthy", async () => {
    const {
      resetMemorySupForTests,
      createMemorySupervisor,
      getClaudeMcpArgs,
    } = require("../memory-sup.js");
    const http = require("node:http");

    resetMemorySupForTests();
    // Unhealthy: no --mcp-config
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "success";
    if (fs.existsSync(argvFile)) fs.unlinkSync(argvFile);
    const thread = store.getThreads()[0];
    await runner.startRun({ threadId: thread.id, prompt: "no-mem" });
    await waitFor(() => store.getThread(thread.id).status === "done");
    let argv = JSON.parse(fs.readFileSync(argvFile, "utf8"));
    assert.ok(!argv.some((a) => String(a).startsWith("--mcp-config")));
    assert.equal(getClaudeMcpArgs().length, 0);

    // Healthy: adopt fake health server and expect --mcp-config
    const memDir = fs.mkdtempSync(path.join(os.tmpdir(), "coder-claude-mem-"));
    const freePort = await new Promise((resolve, reject) => {
      const s = http.createServer();
      s.listen(0, "127.0.0.1", () => {
        const { port } = s.address();
        s.close((err) => (err ? reject(err) : resolve(port)));
      });
      s.on("error", reject);
    });
    fs.writeFileSync(
      path.join(memDir, "memory-server.json"),
      JSON.stringify({
        port: freePort,
        token: "mcp-test-token",
        dbPath: path.join(memDir, "db"),
      }),
      "utf8",
    );
    const crypto = require("node:crypto");
    const token = "mcp-test-token";
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      if (url.pathname === "/health") {
        const body = { ok: true };
        const nonce = url.searchParams.get("nonce");
        if (nonce) {
          body.proof = crypto
            .createHmac("sha256", token)
            .update(nonce)
            .digest("hex");
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise((r) => server.listen(freePort, "127.0.0.1", r));
    try {
      const sup = createMemorySupervisor({
        userDataPath: memDir,
        appPath: memDir,
        log: () => {},
        env: {
          ...process.env,
          // Defense in depth: never run real `grok mcp add` during tests
          // (-s user writes ~/.grok/config.toml with no path override).
          CODER_GROK_MCP_DISABLE: "1",
          CODER_GROK_BIN: path.join(memDir, "no-grok-not-a-real-binary"),
          CODER_KIMI_BIN: path.join(memDir, "no-kimi"),
        },
      });
      await sup.start();
      assert.equal(sup.getStatus().running, true);
      assert.ok(getClaudeMcpArgs().some((a) => a.startsWith("--mcp-config=")));

      // Fresh thread for second run
      const project = store.getProjects()[0];
      const t2 = services.createThread(store, {
        projectId: project.id,
        title: "Claude Mem",
      });
      fs.unlinkSync(argvFile);
      await runner.startRun({ threadId: t2.id, prompt: "with-mem" });
      await waitFor(() => store.getThread(t2.id).status === "done");
      argv = JSON.parse(fs.readFileSync(argvFile, "utf8"));
      const mcpArg = argv.find((a) => a.startsWith("--mcp-config="));
      assert.ok(mcpArg, `expected --mcp-config= in ${JSON.stringify(argv)}`);
      assert.ok(fs.existsSync(mcpArg.slice("--mcp-config=".length)));
      // Prompt travels over stdin; argv must never carry it.
      assert.ok(!argv.includes("with-mem"));
      sup.stop();
    } finally {
      await new Promise((r) => server.close(r));
      resetMemorySupForTests();
      await rmTree(memDir);
    }
  });

  it("keeps the CLI alive across turns and reuses it for the next turn", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "multi-turn";
    const markerDir = path.join(tmpDir, "multi-markers");
    process.env.CODER_FAKE_CLAUDE_MARKER_DIR = markerDir;

    const thread = store.getThreads()[0];
    await runner.startRun({ threadId: thread.id, prompt: "turn one" });
    await waitFor(() => store.getThread(thread.id).status === "done");

    // Turn settled but the CLI process must survive (background tasks live
    // inside it — killing it here is issue #8's symptom 1).
    const spawnsFile = path.join(markerDir, "spawns");
    const spawns = fs
      .readFileSync(spawnsFile, "utf8")
      .trim()
      .split("\n");
    assert.equal(spawns.length, 1);
    const pid = Number(spawns[0]);
    // Give any wrong-lifecycle teardown a beat to land, then probe liveness.
    await new Promise((r) => setTimeout(r, 200));
    assert.doesNotThrow(
      () => process.kill(pid, 0),
      "CLI process must survive turn settle",
    );

    await runner.startRun({ threadId: thread.id, prompt: "turn two" });
    await waitFor(() => {
      const msgs = store.getMessages(thread.id);
      return msgs.some((m) => m.role === "assistant" && m.text === "reply 2");
    });
    await waitFor(() => store.getThread(thread.id).status === "done");

    // Same process handled turn two: no second spawn.
    const spawns2 = fs
      .readFileSync(spawnsFile, "utf8")
      .trim()
      .split("\n");
    assert.equal(spawns2.length, 1);
  });

  it("restarts a warm Claude process when MCP contents change at the same path", async () => {
    const { registerMcpServer, resetMemorySupForTests } = require("../memory-sup.js");
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "multi-turn";
    const markerDir = path.join(tmpDir, "mcp-markers");
    process.env.CODER_FAKE_CLAUDE_MARKER_DIR = markerDir;
    const env = { HOME: tmpDir, USERPROFILE: tmpDir, CODER_GROK_MCP_DISABLE: "1",
      CODER_KIMI_BIN: "no-kimi", CODER_CURSOR_BIN: "no-cursor" };
    const register = (token) => registerMcpServer({ name: "probe", url: "http://127.0.0.1:1/mcp",
      token, userDataPath: tmpDir, env, log() {} });
    resetMemorySupForTests();
    try {
      register("before");
      const thread = store.getThreads()[0];
      const turn = async () => {
        await runner.startRun({ threadId: thread.id, prompt: "hello" });
        await waitFor(() => store.getThread(thread.id).status === "done");
      };
      await turn();
      const firstArgs = fs.readFileSync(argvFile, "utf8");
      register("after");
      await turn();
      // Config flags have not changed, but the process must reload the token.
      const configArg = (s) => JSON.parse(s).find((a) => a.startsWith("--mcp-config="));
      assert.equal(configArg(fs.readFileSync(argvFile, "utf8")), configArg(firstArgs));
      assert.equal(fs.readFileSync(path.join(markerDir, "spawns"), "utf8").trim().split("\n").length, 2);
      await turn();
      assert.equal(fs.readFileSync(path.join(markerDir, "spawns"), "utf8").trim().split("\n").length, 2);
    } finally {
      resetMemorySupForTests();
    }
  });

  it("keeps only the 3 most recently idled CLIs alive (issue #36)", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "multi-turn";
    const markerDir = path.join(tmpDir, "lru-markers");
    process.env.CODER_FAKE_CLAUDE_MARKER_DIR = markerDir;

    const project = store.getProjects()[0];
    const threads = [store.getThreads()[0]];
    for (let i = 2; i <= 4; i += 1) {
      threads.push(
        services.createThread(store, { projectId: project.id, title: `T${i}` }),
      );
    }

    // One turn each, settled in order: four kept-alive CLIs, cap is three.
    for (const t of threads) {
      await runner.startRun({ threadId: t.id, prompt: "hi" });
      await waitFor(() => store.getThread(t.id).status === "done");
    }

    const pids = fs
      .readFileSync(path.join(markerDir, "spawns"), "utf8")
      .trim()
      .split("\n")
      .map(Number);
    assert.equal(pids.length, 4);

    const alive = (pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    await waitFor(() => !alive(pids[0]), { timeoutMs: 5000 });
    // Give a wrong cap (killing more than the excess) a beat to show itself.
    await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual(
      pids.slice(1).map(alive),
      [true, true, true],
      "the three newest idle CLIs must survive",
    );
  });

  it("Restart agent session kills the warm CLI, keeps the session id, and resumes it next turn (#1762)", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "multi-turn";
    const markerDir = path.join(tmpDir, "restart-markers");
    process.env.CODER_FAKE_CLAUDE_MARKER_DIR = markerDir;

    const thread = store.getThreads()[0];
    await runner.startRun({ threadId: thread.id, prompt: "turn one" });
    await waitFor(() => store.getThread(thread.id).status === "done");
    assert.equal(store.getThread(thread.id).sessionId, "sess-multi");

    // Refused while a run is active: nothing to kill, the live one is busy.
    await runner.startRun({ threadId: thread.id, prompt: "turn two" });
    assert.equal(store.getThread(thread.id).status, "working");
    await assert.rejects(
      async () => runner.restartAgentSession({ threadId: thread.id }),
      /active/i,
    );
    await waitFor(() => store.getThread(thread.id).status === "done");

    const spawnsFile = path.join(markerDir, "spawns");
    const pid = Number(
      fs.readFileSync(spawnsFile, "utf8").trim().split("\n")[0],
    );
    const alive = (p) => {
      try {
        process.kill(p, 0);
        return true;
      } catch {
        return false;
      }
    };
    assert.equal(alive(pid), true, "the kept-alive CLI must still be warm");

    runner.restartAgentSession({ threadId: thread.id });
    await waitFor(() => !alive(pid), { timeoutMs: 5000 });

    // The conversation continues: sessionId is untouched.
    assert.equal(store.getThread(thread.id).sessionId, "sess-multi");
    const msgs = store.getMessages(thread.id);
    assert.ok(
      msgs.some(
        (m) =>
          m.role === "event" &&
          m.text ===
            "Agent session restarted; skills and MCP servers reload on the next message",
      ),
    );

    // The next turn spawns fresh and resumes the same session.
    await runner.startRun({ threadId: thread.id, prompt: "turn three" });
    await waitFor(() => {
      const spawns = fs.readFileSync(spawnsFile, "utf8").trim().split("\n");
      return spawns.length === 2;
    });
    await waitFor(() => store.getThread(thread.id).status === "done");
    const argv = JSON.parse(fs.readFileSync(argvFile, "utf8"));
    const resumeAt = argv.indexOf("--resume");
    assert.ok(resumeAt >= 0, "fresh spawn must resume the session");
    assert.equal(argv[resumeAt + 1], "sess-multi");
  });

  it("Fresh agent context disposes the warm process and starts without resume (#1873)", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "multi-turn";
    const markerDir = path.join(tmpDir, "fresh-context-markers");
    process.env.CODER_FAKE_CLAUDE_MARKER_DIR = markerDir;
    const thread = store.getThreads()[0];
    await runner.startRun({ threadId: thread.id, prompt: "old conversation" });
    await waitFor(() => store.getThread(thread.id).status === "done");
    assert.equal(store.getThread(thread.id).sessionId, "sess-multi");
    runner.freshAgentContext({ threadId: thread.id });
    assert.equal(store.getThread(thread.id).sessionId, null);
    const boundary = store.getThread(thread.id).contextBoundaryId;
    await runner.startRun({ threadId: thread.id, prompt: "new conversation" });
    await waitFor(() => store.getThread(thread.id).status === "done");
    assert.equal(fs.readFileSync(path.join(markerDir, "spawns"), "utf8").trim().split("\n").length, 2);
    assert.ok(!JSON.parse(fs.readFileSync(argvFile, "utf8")).includes("--resume"));
    assert.equal(store.getThread(thread.id).contextBoundaryId, boundary);
    assert.ok(store.getMessages(thread.id).some(m => m.text === "old conversation"));
    assert.ok(store.getContextMessages(thread.id).every(m => m.text !== "old conversation"));
  });

  describe("background subagents pin their idle CLI (#1443)", () => {
    const keys = [
      "CODER_FAKE_CLAUDE_RELEASE_FILE",
      "CODER_FAKE_CLAUDE_PID_FILE",
      "CODER_CLAUDE_IDLE_REAP_MS",
      "CODER_CLAUDE_SUBAGENT_STALE_MS",
    ];
    afterEach(() => {
      for (const k of keys) delete process.env[k];
    });
    const alive = (pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    const lateRow = (id) =>
      (store.getThread(id).subagents || []).find((s) => s.id === "toolu_late_bg");
    /** Settled turn, background agent still running on the held CLI. */
    async function startPinned(threadId) {
      process.env.CODER_FAKE_CLAUDE_SCENARIO = "subagent-after-result";
      await runner.startRun({ threadId, prompt: "launch one" });
      await waitFor(() => {
        const t = store.getThread(threadId);
        return t.status !== "working" && lateRow(threadId)?.status === "running";
      });
      const pidFile = process.env.CODER_FAKE_CLAUDE_PID_FILE;
      await waitFor(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, "utf8"));
      return Number(fs.readFileSync(pidFile, "utf8"));
    }

    it("the idle cap skips a session with a running subagent and reaps an idle one", async () => {
      process.env.CODER_FAKE_CLAUDE_RELEASE_FILE = path.join(tmpDir, "release");
      process.env.CODER_FAKE_CLAUDE_PID_FILE = path.join(tmpDir, "pinned.pid");
      const markerDir = path.join(tmpDir, "pin-markers");
      process.env.CODER_FAKE_CLAUDE_MARKER_DIR = markerDir;
      const project = store.getProjects()[0];
      const pinned = store.getThreads()[0];
      const pinnedPid = await startPinned(pinned.id);

      // Pinned is the oldest idle; three more idle CLIs exceed the cap.
      process.env.CODER_FAKE_CLAUDE_SCENARIO = "multi-turn";
      for (let i = 1; i <= 3; i += 1) {
        const t = services.createThread(store, { projectId: project.id, title: `M${i}` });
        await runner.startRun({ threadId: t.id, prompt: "hi" });
        await waitFor(() => store.getThread(t.id).status === "done");
      }
      const pids = fs
        .readFileSync(path.join(markerDir, "spawns"), "utf8")
        .trim()
        .split("\n")
        .map(Number);
      await waitFor(() => !alive(pids[0]), { timeoutMs: 5000 });
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(alive(pinnedPid), true, "a running subagent pins its CLI");
      assert.equal(lateRow(pinned.id).status, "running");
      assert.deepEqual(pids.slice(1).map(alive), [true, true]);
    });

    it("re-arms the reaper once the subagent's task-notification settles it", async () => {
      const release = path.join(tmpDir, "release");
      process.env.CODER_FAKE_CLAUDE_RELEASE_FILE = release;
      process.env.CODER_FAKE_CLAUDE_PID_FILE = path.join(tmpDir, "pinned.pid");
      process.env.CODER_CLAUDE_IDLE_REAP_MS = "100";
      const thread = store.getThreads()[0];
      const pid = await startPinned(thread.id);
      // Well past the reap window: the running subagent holds it off.
      await new Promise((r) => setTimeout(r, 400));
      assert.equal(alive(pid), true, "no idle reap while a subagent runs");

      fs.writeFileSync(release, "");
      await waitFor(() => lateRow(thread.id).status === "done");
      // The fake would idle 30s on its own; only the re-armed reaper kills it.
      await waitFor(() => !alive(pid), { timeoutMs: 5000 });
      assert.equal(lateRow(thread.id).status, "done");
    });

    it("a stale pin lapses and the killed subagent is failed, not done", async () => {
      process.env.CODER_FAKE_CLAUDE_RELEASE_FILE = path.join(tmpDir, "release");
      process.env.CODER_FAKE_CLAUDE_PID_FILE = path.join(tmpDir, "pinned.pid");
      process.env.CODER_CLAUDE_SUBAGENT_STALE_MS = "300";
      const thread = store.getThreads()[0];
      const pid = await startPinned(thread.id);
      await waitFor(() => !alive(pid), { timeoutMs: 5000 });
      await waitFor(() => lateRow(thread.id).status !== "running");
      assert.equal(lateRow(thread.id).status, "failed");
    });
  });

  it("folds background subagent progress between turns onto its row (#1522)", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "subagent-progress-after-result";
    const release = path.join(tmpDir, "release");
    process.env.CODER_FAKE_CLAUDE_RELEASE_FILE = release;
    try {
      const thread = store.getThreads()[0];
      await runner.startRun({ threadId: thread.id, prompt: "launch one" });
      const row = () => (store.getThread(thread.id).subagents || []).find((s) => s.id === "toolu_prog_bg");
      await waitFor(() => row()?.activity?.text === "Reading the runner");
      const t = store.getThread(thread.id);
      assert.notEqual(t.status, "working", "progress lands between turns");
      assert.equal(row().status, "running");
      assert.equal(typeof row().activity.at, "number");
      // The agent's own tool call never becomes a parent transcript row, and
      // the stray event touched nothing.
      assert.ok(!store.getMessages(thread.id).some((m) => m.tool && m.tool.id === "toolu_child_1"));
      assert.equal(store.getThread(thread.id).subagents.length, 1);
      // It reached the renderer on a thread:updated push.
      assert.ok(
        pushes.some(
          (p) =>
            p.channel === "thread:updated" &&
            p.payload.thread?.id === thread.id &&
            (p.payload.thread.subagents || []).some((s) => s.activity?.text === "Reading the runner"),
        ),
      );

      fs.writeFileSync(release, "");
      await waitFor(() => row().status !== "running");
      assert.equal(row().status, "done");
    } finally {
      delete process.env.CODER_FAKE_CLAUDE_RELEASE_FILE;
    }
  });

  it("settling or archiving a thread kills its kept-alive CLI (issue #48)", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "multi-turn";
    const markerDir = path.join(tmpDir, "retire-markers");
    process.env.CODER_FAKE_CLAUDE_MARKER_DIR = markerDir;

    const ctx = ipc.makeCtx({
      dialog: {},
      store,
      runner,
      broadcast() {},
      worktreeBase: "",
      userDataPath: tmpDir,
    });

    const project = store.getProjects()[0];
    const settleThread = store.getThreads()[0];
    const archiveThread = services.createThread(store, {
      projectId: project.id,
      title: "To archive",
    });

    for (const t of [settleThread, archiveThread]) {
      await runner.startRun({ threadId: t.id, prompt: "hi" });
      await waitFor(() => store.getThread(t.id).status === "done");
    }

    const pids = fs
      .readFileSync(path.join(markerDir, "spawns"), "utf8")
      .trim()
      .split("\n")
      .map(Number);
    assert.equal(pids.length, 2);

    const alive = (pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };

    // Both CLIs are within the idle cap: only the fold may kill them.
    assert.deepEqual(pids.map(alive), [true, true]);

    await ipc.IPC_HANDLERS["threads:setSettled"](ctx, {
      threadId: settleThread.id,
      override: "settled",
    });
    await waitFor(() => !alive(pids[0]), { timeoutMs: 5000 });
    assert.equal(alive(pids[1]), true, "settling one thread must not touch others");

    await ipc.IPC_HANDLERS["threads:setArchived"](ctx, {
      threadId: archiveThread.id,
      archived: true,
    });
    await waitFor(() => !alive(pids[1]), { timeoutMs: 5000 });
  });

  it("answers a control_request arriving while settled with a retryable error, not silence", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "late-permission";
    const ctrlFile = path.join(tmpDir, "late-ctrl.json");
    process.env.CODER_FAKE_CLAUDE_CTRL_FILE = ctrlFile;
    try {
      const thread = store.getThreads()[0];
      await runner.startRun({ threadId: thread.id, prompt: "late perms" });
      await waitFor(() => store.getThread(thread.id).status === "done");

      // The CLI raises can_use_tool after the run slot cleared. The runner
      // must answer with an error response (retryable, distinguishable from
      // a user deny) instead of dropping it on the floor.
      let msg;
      await waitFor(() => (msg = readJsonIfComplete(ctrlFile)) !== undefined, {
        timeoutMs: 5000,
      });
      assert.equal(msg.type, "control_response");
      assert.equal(msg.response.subtype, "error");
      assert.equal(msg.response.request_id, "req-late-1");
      assert.match(String(msg.response.error), /retry/i);
    } finally {
      delete process.env.CODER_FAKE_CLAUDE_CTRL_FILE;
    }
  });

  it("steerRun injects a user line into the live turn on the same runId", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "steer-wait";
    const stdinFile = path.join(tmpDir, "steer-stdin.jsonl");
    process.env.CODER_FAKE_CLAUDE_STDIN_FILE = stdinFile;

    const thread = store.getThreads()[0];
    const skillDir = path.join(store.getProject(thread.projectId).path, ".claude/skills/steer-check");
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(path.join(skillDir, "SKILL.md"), "Steer skill instructions loaded");
    const { runId } = await runner.startRun({
      threadId: thread.id,
      prompt: "do the thing",
    });

    await waitFor(() =>
      store
        .getMessages(thread.id)
        .some((m) => m.role === "assistant" && m.text === "working..."),
    );

    const steered = await runner.steerRun({
      threadId: thread.id,
      prompt: "stop that, do X instead /steer-check",
    });
    assert.equal(steered.runId, runId);

    await waitFor(() => store.getThread(thread.id).status === "done");

    const msgs = store.getMessages(thread.id);
    const steerMsg = msgs.find((m) => m.steer === true);
    assert.ok(steerMsg, "expected a steered user row");
    assert.equal(steerMsg.role, "user");
    assert.equal(steerMsg.text, "stop that, do X instead /steer-check");
    assert.equal(steerMsg.runId, runId);

    const users = msgs.filter((m) => m.role === "user");
    assert.equal(users.length, 2, "steer is a second user row, not a new run");
    assert.equal(users[0].text, "do the thing");
    assert.equal(users[0].steer, undefined);

    const assistants = msgs.filter((m) => m.role === "assistant");
    assert.ok(
      assistants.some((m) => m.text.includes("redirected")),
      `expected steered continuation, got ${JSON.stringify(assistants.map((m) => m.text))}`,
    );
    assert.ok(assistants.every((m) => m.runId === runId));

    const stdin = fs.readFileSync(stdinFile, "utf8");
    assert.match(stdin, /do the thing/);
    assert.match(stdin, /stop that, do X instead/);
    assert.match(stdin, /Steer skill instructions loaded/);
    delete process.env.CODER_FAKE_CLAUDE_STDIN_FILE;
  });

  it("a steer the CLI never takes up fails the run when the CLI exits (#1608)", async () => {
    process.env.CODER_FAKE_CLAUDE_SCENARIO = "steer-no-echo";
    const thread = store.getThreads()[0];
    await runner.startRun({ threadId: thread.id, prompt: "do the thing" });
    await waitFor(() =>
      store.getMessages(thread.id).some((m) => m.role === "assistant" && m.text === "working..."),
    );
    await runner.steerRun({ threadId: thread.id, prompt: "stop that" });
    // The result arrives with the steer unanswered; the exit after it, not
    // that result, ends the run, so it never sits on "working".
    await waitFor(() => store.getThread(thread.id).status === "failed");
    assert.equal(runner.isRunning(thread.id), false);
  });

  it("steerRun rejects when no run is live", async () => {
    const thread = store.getThreads()[0];
    await assert.rejects(
      () => runner.steerRun({ threadId: thread.id, prompt: "nudge" }),
      /no live run/i,
    );
  });

  it("steerRun rejects an empty prompt", async () => {
    const thread = store.getThreads()[0];
    await assert.rejects(
      () => runner.steerRun({ threadId: thread.id, prompt: "   " }),
      /prompt is required/i,
    );
  });
});
