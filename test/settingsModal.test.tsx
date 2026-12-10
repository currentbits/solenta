/**
 * SettingsModal, mounted for real: effects run, clicks fire, state advances.
 *
 * Settings had ZERO render coverage. It is the only UI window onto memory
 * health and which build is running, and two production bugs were previously
 * invisible precisely because nothing surfaced them. A call-site deletion
 * of those sections would leave the suite green.
 *
 * Run: node --import=./test/support/render.mjs --test test/settingsModal.test.tsx
 */
import assert from "node:assert/strict";
import { describe, it, afterEach } from "node:test";
import { act, cloneElement, useEffect, useState } from "react";
import { syncTheme } from "../src/theme";
import { inAct, mount, unmountAll } from "./support/dom.ts";
import { createFakeCoder, installFakeCoder } from "./support/fakeCoder.ts";
import { SettingsModal, type SettingsPane } from "../src/components/SettingsModal";
import type { MemoryProjectToolsApi } from "../src/components/MemoryTab";
import type { SkillsManagerProps } from "../src/components/SkillsTab";
import {
  getChatWidth,
  getDiffFilesCollapsed,
  getDivergenceCardEnabled,
  getHighContrastEnabled,
  getPasteCardsEnabled,
  getSidebarPreview,
  getUsageLimitsStripEnabled,
  getWrapCodeBlocksEnabled,
  setChatWidth,
  setComposerSpellcheckEnabled,
  setComposerVimEnabled,
  setDiffFilesCollapsed,
  setEnterSendsEnabled,
  setDivergenceCardEnabled,
  setHighContrastEnabled,
  setPasteCardsEnabled,
  setRunDurationEnabled,
  setSidebarPreview,
  setUsageLimitsStripEnabled,
  setWrapCodeBlocksEnabled,
} from "../src/uiPrefs";
import type {
  AgentConfigDoctorReport,
  AppSettings,
  AppStatus,
  MergeSpotlight,
  ProjectInfo,
  LocalModelServer,
  ProviderInfo,
  ProviderInstance,
  SubagentPool,
  WebhookTestResult,
} from "../src/shared/ipc";

function status(over: {
  spendTodayUsd?: number;
  memory?: Partial<AppStatus["memory"]>;
  build?: Partial<AppStatus["build"]>;
} = {}): AppStatus {
  return {
    spendTodayUsd: over.spendTodayUsd ?? 0,
    memory: {
      running: true,
      adopted: false,
      port: 7421,
      entries: 12,
      vectors: 9,
      lastError: null,
      ...(over.memory ?? {}),
    },
    build: {
      version: "0.1.0",
      sha: "abc1234",
      time: "2026-08-08T12:00:00.000Z",
      ...(over.build ?? {}),
    },
  };
}

const KIMI: ProviderInfo = {
  id: "kimi",
  name: "Kimi",
  available: true,
  supportsResume: true,
  models: ["kimi-code/kimi-for-coding-highspeed"],
  modelInfo: [
    {
      id: "kimi-code/kimi-for-coding-highspeed",
      label: "Highspeed",
      description: "Fast",
      vendor: "Moonshot",
    },
  ],
  efforts: [],
};

interface Stubs {
  settings?: AppSettings | null;
  status?: AppStatus | null;
  providers?: ProviderInfo[];
  initialPane?: SettingsPane;
  onSaveSettings?: (patch: Partial<AppSettings>) => Promise<AppSettings>;
  onCheckUpdate?: () => Promise<void>;
  onTestWebhook?: () => Promise<WebhookTestResult>;
  onClose?: () => void;
  onRenameMemoryScope?: (input: {
    root: string;
    key: string;
  }) => Promise<{ root: string; key: string; moved: number }>;
  projects?: ProjectInfo[];
  currentProjectId?: string | null;
  onSetSpotlight?: (input: {
    projectId: string;
    enabled: boolean;
  }) => Promise<MergeSpotlight>;
  projectTools?: MemoryProjectToolsApi;
  skills?: Omit<SkillsManagerProps, "projectPath">;
}

function modal(stubs: Stubs = {}) {
  return (
    <SettingsModal
      open
      initialPane={stubs.initialPane}
      onClose={stubs.onClose ?? (() => {})}
      settings={
        stubs.settings === undefined
          ? { dailyBudgetUsd: 5, autoSettleAfterDays: 3 }
          : stubs.settings
      }
      providers={stubs.providers}
      status={stubs.status === undefined ? status() : stubs.status}
      onCheckUpdate={stubs.onCheckUpdate}
      onTestWebhook={stubs.onTestWebhook}
      onRenameMemoryScope={stubs.onRenameMemoryScope}
      projects={stubs.projects}
      currentProjectId={stubs.currentProjectId}
      onSetSpotlight={stubs.onSetSpotlight}
      projectTools={stubs.projectTools}
      skills={stubs.skills}
      onSaveSettings={
        stubs.onSaveSettings ??
        (async (patch) => ({
          dailyBudgetUsd: patch.dailyBudgetUsd ?? null,
          autoSettleAfterDays:
            patch.autoSettleAfterDays === undefined
              ? 3
              : patch.autoSettleAfterDays,
        }))
      }
    />
  );
}

afterEach(() => {
  unmountAll();
  setWrapCodeBlocksEnabled(false);
  setDiffFilesCollapsed(false);
  setSidebarPreview("1");
});

describe("SettingsModal memory section", () => {
  it("shows the entry and vector counts it was given", async () => {
    const m = await mount(
      modal({
        initialPane: "memory",
        status: status({ memory: { entries: 42, vectors: 17 } }),
      }),
    );
    assert.ok(
      m.text().includes("42 entries"),
      `expected entry count, got: ${m.text()}`,
    );
    assert.ok(
      m.text().includes("17 embedded"),
      `expected vector count, got: ${m.text()}`,
    );
    m.unmount();
  });

  it("renders null counts as unknown, never as zero", async () => {
    // "0 entries" when the server is unreachable is a lie the user would act on.
    const m = await mount(
      modal({
        initialPane: "memory",
        status: status({
          memory: { entries: null, vectors: null, adopted: true },
        }),
      }),
    );
    assert.ok(
      m.text().includes("entries unknown"),
      `null entries must say unknown, got: ${m.text()}`,
    );
    assert.equal(
      m.text().includes("0 entries"),
      false,
      "must never paint null as zero entries",
    );
    m.unmount();
  });

  it("surfaces a janitor error when present", async () => {
    const m = await mount(
      modal({
        initialPane: "memory",
        status: status({
          memory: {
            entries: 1,
            vectors: 0,
            lastError: "orphan sweep failed: NOT EXISTS",
          },
        }),
      }),
    );
    assert.ok(
      m.text().includes("Janitor error: orphan sweep failed"),
      `janitor error must be visible, got: ${m.text()}`,
    );
    const alert = m.query('[role="alert"]');
    assert.ok(alert, "janitor error must use role=alert");
    m.unmount();
  });
});

describe("SettingsModal memory scope collisions (#179)", () => {
  const collisions = [
    { root: "/work/app", key: "app" },
    { root: "/oss/app", key: "app-1a2b3c" },
  ];

  it("lists same-named repos and renames one scope", async () => {
    const calls: { root: string; key: string }[] = [];
    const m = await mount(
      modal({
        initialPane: "memory",
        status: status({ memory: { collisions } }),
        onRenameMemoryScope: async (input) => {
          calls.push(input);
          return { ...input, moved: 4 };
        },
      }),
    );
    assert.ok(m.text().includes("/oss/app"), m.text());
    const input = m.query('input[id="scope-/oss/app"]') as HTMLInputElement;
    assert.equal(input.placeholder, "app-1a2b3c");
    await m.type(input, "app-oss");
    await m.click(m.queryAll("[data-memory-collisions] button")[1]);
    assert.deepEqual(calls, [{ root: "/oss/app", key: "app-oss" }]);
    assert.equal(input.placeholder, "app-oss");
    m.unmount();
  });

  it("shows a rename refusal", async () => {
    const m = await mount(
      modal({
        initialPane: "memory",
        status: status({ memory: { collisions } }),
        onRenameMemoryScope: async () => {
          throw new Error('Scope "app" is already in use');
        },
      }),
    );
    await m.type(m.query('input[id="scope-/oss/app"]'), "app");
    await m.click(m.queryAll("[data-memory-collisions] button")[1]);
    assert.ok(m.query('[data-memory-collisions] [role="alert"]')?.textContent?.includes("already in use"));
    m.unmount();
  });

  it("renders nothing without collisions", async () => {
    const m = await mount(modal({ initialPane: "memory" }));
    assert.equal(m.query("[data-memory-collisions]"), null);
    m.unmount();
  });
});

describe("SettingsModal build section", () => {
  it("shows version, commit sha and build time", async () => {
    const m = await mount(
      modal({
        status: status({
          memory: { running: false, port: null, entries: null, vectors: null },
          build: {
            version: "0.1.0",
            sha: "deadbeef",
            time: "2026-08-08T12:00:00.000Z",
          },
        }),
      }),
    );
    const t = m.text();
    assert.ok(t.includes("0.1.0"), "version must render");
    assert.ok(t.includes("deadbeef"), "sha must render");
    assert.ok(t.includes("2026-08-08T12:00:00.000Z"), "build time must render");
    m.unmount();
  });

  it("degrades honestly when sha/time are absent (dev tree)", async () => {
    const m = await mount(
      modal({
        status: status({
          memory: { running: false, port: null, entries: null, vectors: null },
          build: { version: "0.1.0", sha: null, time: null },
        }),
      }),
    );
    assert.ok(
      m.text().includes("dev tree"),
      `dev tree without sha must say so, got: ${m.text()}`,
    );
    m.unmount();
  });

  it("says unknown when status is null", async () => {
    const m = await mount(modal({ status: null }));
    assert.ok(
      m.text().includes("unknown"),
      `null status must degrade, got: ${m.text()}`,
    );
    m.unmount();
  });

  it("saves the picked update channel and runs a check", async () => {
    const patches: Partial<AppSettings>[] = [];
    let checks = 0;
    const m = await mount(
      modal({
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          mcpServers: [],
          defaultWorktree: false,
          updateChannel: null,
        },
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            mcpServers: [],
            defaultWorktree: false,
            updateChannel: patch.updateChannel ?? null,
          };
        },
        onCheckUpdate: async () => {
          checks += 1;
        },
      }),
    );
    const select = m.query("[data-update-channel]") as HTMLSelectElement;
    assert.ok(select, "channel select must render");
    await m.change(select, "nightly");
    assert.deepEqual(patches, [{ updateChannel: "nightly" }]);
    assert.equal(checks, 1, "changing channel must re-check");

    await m.click(m.query("[data-check-update]"));
    assert.equal(checks, 2, "check button must call onCheckUpdate");
    m.unmount();
  });

  it("shows the installed macOS channel instead of a shared channel selector", async () => {
    const m = await mount(modal({
      status: status({ build: { channel: "prod", platform: "darwin" } }),
      settings: { dailyBudgetUsd: null, autoSettleAfterDays: 3, updateChannel: "nightly" },
    }));
    assert.equal(m.query("[data-update-channel]"), null);
    assert.match(m.text(), /Update channel: Prod/);
    assert.match(m.text(), /separate macOS apps/);
    m.unmount();
  });
});

describe("SettingsModal PR size cap (#402)", () => {
  it("saves a positive integer cap", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "git",
        settings: { dailyBudgetUsd: null, autoSettleAfterDays: 3, prDiffCapLines: 400 },
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            prDiffCapLines: patch.prDiffCapLines ?? null,
          };
        },
      }),
    );
    const input = m.query("#pr-diff-cap");
    assert.ok(input, "PR cap input must render");
    await m.type(input, "250");
    await m.click(m.byText("Save"));
    assert.equal(patches.length, 1, "save must call onSaveSettings once");
    assert.equal(patches[0].prDiffCapLines, 250);
    m.unmount();
  });

  it("empty input saves null (cap disabled)", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "git",
        settings: { dailyBudgetUsd: null, autoSettleAfterDays: 3, prDiffCapLines: 400 },
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            prDiffCapLines: patch.prDiffCapLines ?? null,
          };
        },
      }),
    );
    const input = m.query("#pr-diff-cap") as HTMLInputElement;
    assert.equal(input.value, "400", "prefilled from settings");
    await m.type(input, "");
    await m.click(m.byText("Save"));
    assert.equal(patches[0].prDiffCapLines, null);
    m.unmount();
  });
});

describe("SettingsModal delete branch on merge/close (#1763)", () => {
  it("toggles immediately, default checked", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "git",
        settings: { dailyBudgetUsd: null, autoSettleAfterDays: 3 },
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            deleteBranchOnMergeOrClose: patch.deleteBranchOnMergeOrClose ?? true,
          };
        },
      }),
    );
    const box = m.query("[data-delete-branch-on-merge-or-close]") as HTMLInputElement;
    assert.ok(box, "delete-branch checkbox");
    assert.equal(box.checked, true, "on by default");
    assert.ok(
      m.text().includes("Delete the branch on GitHub after merging or closing a PR"),
    );
    await m.click(box);
    assert.equal(patches.length, 1);
    assert.equal(patches[0].deleteBranchOnMergeOrClose, false);
    m.unmount();
  });
});

describe("SettingsModal menu bar usage (#1859)", () => {
  it("off by default, saves on toggle, names the menu bar on macOS", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "spending",
        status: status({ build: { platform: "darwin" } }),
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return { dailyBudgetUsd: 5, autoSettleAfterDays: 3, menuBarUsage: patch.menuBarUsage ?? false };
        },
      }),
    );
    const box = m.query("[data-menu-bar-usage]") as HTMLInputElement;
    assert.ok(box, "menu bar usage checkbox");
    assert.equal(box.checked, false, "off by default");
    assert.ok(m.text().includes("Show usage in the menu bar"));
    await m.click(box);
    assert.deepEqual(patches, [{ menuBarUsage: true }]);
    m.unmount();
  });

  it("says tray off macOS", async () => {
    const m = await mount(
      modal({ initialPane: "spending", status: status({ build: { platform: "win32" } }) }),
    );
    assert.ok(m.text().includes("Show usage in the tray"));
    m.unmount();
  });
});

describe("SettingsModal default merge method (#1781)", () => {
  it("prefills from settings and saves the picked method", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "git",
        settings: { dailyBudgetUsd: null, autoSettleAfterDays: 3, defaultMergeMethod: "rebase" },
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            defaultMergeMethod: patch.defaultMergeMethod ?? null,
          };
        },
      }),
    );
    const select = m.query("[data-default-merge-method]") as HTMLSelectElement;
    assert.ok(select, "default merge method select");
    assert.equal(select.value, "rebase", "prefills from settings");
    await m.change(select, "squash");
    assert.equal(patches.length, 1);
    assert.equal(patches[0].defaultMergeMethod, "squash");
    m.unmount();
  });

  it("defaults to the repo-default option (empty value) when unset", async () => {
    const m = await mount(
      modal({
        initialPane: "git",
        settings: { dailyBudgetUsd: null, autoSettleAfterDays: 3 },
      }),
    );
    const select = m.query("[data-default-merge-method]") as HTMLSelectElement;
    assert.equal(select.value, "");
    assert.match(select.options[0]!.textContent ?? "", /repo's default/);
    m.unmount();
  });
});

describe("SettingsModal late settings load (#930)", () => {
  const loaded = {
    dailyBudgetUsd: 5,
    orchestrationBudgetUsd: 2,
    autoSettleAfterDays: 3,
    prDiffCapLines: 400,
  } as AppSettings;

  it("hydrates empty drafts when settings arrive while open, and saving PR cap does not null the rest", async () => {
    const patches: Partial<AppSettings>[] = [];
    const onSaveSettings = async (patch: Partial<AppSettings>) => {
      patches.push({ ...patch });
      return { ...loaded, ...patch };
    };

    const m = await mount(
      modal({
        initialPane: "git",
        settings: null,
        onSaveSettings,
      }),
    );
    const empty = m.query("#pr-diff-cap") as HTMLInputElement;
    assert.ok(empty, "PR cap input must render while settings are still null");
    assert.equal(empty.value, "", "null settings paint an empty PR cap draft");

    await m.rerender(
      modal({
        initialPane: "git",
        settings: loaded,
        onSaveSettings,
      }),
    );

    const filled = m.query("#pr-diff-cap") as HTMLInputElement;
    assert.equal(
      filled.value,
      "400",
      "late-arriving settings must fill the PR cap draft",
    );

    await m.type(filled, "500");
    await m.press(filled, "Enter");
    assert.equal(patches.length, 1, "Enter must save once");
    assert.equal(patches[0].prDiffCapLines, 500);
    assert.notEqual(
      patches[0].dailyBudgetUsd,
      null,
      "saving PR cap must not send dailyBudgetUsd: null",
    );
    assert.notEqual(
      patches[0].orchestrationBudgetUsd,
      null,
      "saving PR cap must not send orchestrationBudgetUsd: null",
    );
    assert.notEqual(
      patches[0].autoSettleAfterDays,
      null,
      "saving PR cap must not send autoSettleAfterDays: null",
    );
    m.unmount();
  });

  it("keeps a dirty PR cap when settings arrive and still hydrates untouched caps", async () => {
    const patches: Partial<AppSettings>[] = [];
    const onSaveSettings = async (patch: Partial<AppSettings>) => {
      patches.push({ ...patch });
      return { ...loaded, ...patch };
    };

    const m = await mount(
      modal({
        initialPane: "git",
        settings: null,
        onSaveSettings,
      }),
    );
    const input = m.query("#pr-diff-cap") as HTMLInputElement;
    await m.type(input, "500");

    await m.rerender(
      modal({
        initialPane: "git",
        settings: loaded,
        onSaveSettings,
      }),
    );

    assert.equal(
      (m.query("#pr-diff-cap") as HTMLInputElement).value,
      "500",
      "late settings must not overwrite a dirty PR cap",
    );

    await m.click(m.query("[data-settings-nav=spending]"));
    assert.equal(
      (m.query("#daily-budget") as HTMLInputElement).value,
      "5",
      "untouched daily budget must hydrate from late settings",
    );
    assert.equal(
      (m.query("#orch-budget") as HTMLInputElement).value,
      "2",
      "untouched orchestration budget must hydrate from late settings",
    );

    await m.click(m.query("[data-settings-nav=git]"));
    await m.press(m.query("#pr-diff-cap"), "Enter");
    assert.equal(patches.length, 1);
    assert.equal(patches[0].prDiffCapLines, 500);
    assert.notEqual(patches[0].dailyBudgetUsd, null);
    assert.notEqual(patches[0].orchestrationBudgetUsd, null);
    assert.notEqual(patches[0].autoSettleAfterDays, null);
    m.unmount();
  });

  it("blocks saving edited numeric fields before settings have loaded", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "git",
        settings: null,
        onSaveSettings: async (patch) => {
          patches.push({ ...patch });
          return { ...loaded, ...patch };
        },
      }),
    );
    const input = m.query("#pr-diff-cap") as HTMLInputElement;
    await m.type(input, "500");
    await m.press(input, "Enter");
    assert.equal(patches.length, 0, "no settings patch is safe without the saved snapshot");
    assert.match(m.text(), /Retry loading settings before saving changes/);
    m.unmount();
  });

  it("does not clobber a dirty PR cap with a later settings refresh", async () => {
    const m = await mount(
      modal({
        initialPane: "git",
        settings: loaded,
        onSaveSettings: async (patch) => ({ ...loaded, ...patch }),
      }),
    );
    const input = m.query("#pr-diff-cap") as HTMLInputElement;
    assert.equal(input.value, "400");
    await m.type(input, "500");

    await m.rerender(
      modal({
        initialPane: "git",
        settings: { ...loaded, prDiffCapLines: 999 },
        onSaveSettings: async (patch) => ({ ...loaded, ...patch }),
      }),
    );
    assert.equal(
      (m.query("#pr-diff-cap") as HTMLInputElement).value,
      "500",
      "a later settings refresh must not overwrite a dirty PR cap",
    );
    m.unmount();
  });
});

describe("SettingsModal daily budget", () => {
  it("accepts a valid number and reports the saved value", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "spending",
        settings: { dailyBudgetUsd: null , autoSettleAfterDays: 3 },
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: patch.dailyBudgetUsd ?? null,
            autoSettleAfterDays: patch.autoSettleAfterDays ?? 3,
          };
        },
      }),
    );
    const input = m.query("#daily-budget");
    assert.ok(input, "budget input must render");
    await m.type(input, "12.5");
    await m.click(m.byText("Save"));
    assert.equal(patches.length, 1, "save must call onSaveSettings once");
    assert.equal(patches[0].dailyBudgetUsd, 12.5);
    assert.ok(
      m.query("[data-budget-unmetered-note]"),
      "spending must say kimi/cursor never count toward the cap",
    );
    assert.match(
      m.query("[data-budget-unmetered-note]")?.textContent ?? "",
      /Kimi and Cursor/,
    );
    m.unmount();
  });

  it("rejects invalid input visibly (zero, negative, non-numeric)", async () => {
    // The modal passes the raw number through; the backend rejects with a
    // validation string. The load-bearing UI behaviour is that the rejection
    // reaches the user as role=alert, not a silent no-op.
    // Empty is ALLOWED (null = no cap). Zero/negative are not.
    async function assertRejected(value: string, label: string) {
      const m = await mount(
        modal({
          initialPane: "spending",
          settings: { dailyBudgetUsd: 5 , autoSettleAfterDays: 3 },
          onSaveSettings: async (patch) => {
            const n = patch.dailyBudgetUsd;
            if (n == null || !Number.isFinite(n) || n <= 0) {
              throw new Error(
                "Daily budget must be a positive number or null",
              );
            }
            return { dailyBudgetUsd: n , autoSettleAfterDays: 3 };
          },
        }),
      );
      const input = m.query("#daily-budget");
      await m.type(input, value);
      await m.click(m.byText("Save"));
      assert.ok(
        m.text().includes("Daily budget must be a positive number"),
        `${label}: expected validation error, got: ${m.text().slice(-120)}`,
      );
      assert.ok(
        m.query('[role="alert"]'),
        `${label}: error must use role=alert`,
      );
      m.unmount();
    }
    await assertRejected("0", "zero");
    await assertRejected("-3", "negative");

    // Non-numeric: the field is type=number, so pure letters never become
    // budgetText. Prove a backend NaN rejection still paints role=alert when
    // onSaveSettings refuses a non-finite value (the real electron path).
    {
      const m = await mount(
        modal({
          initialPane: "spending",
          settings: { dailyBudgetUsd: 5 , autoSettleAfterDays: 3 },
          onSaveSettings: async () => {
            throw new Error(
              "Daily budget must be a positive number or null",
            );
          },
        }),
      );
      // Any save click with a rejecting backend must surface the string.
      await m.click(m.byText("Save"));
      assert.ok(
        m.query('[role="alert"]'),
        "a rejected save must surface role=alert",
      );
      assert.ok(
        m.text().includes("Daily budget must be a positive number"),
        "non-finite / invalid budget must show the backend validation string",
      );
      m.unmount();
    }
  });

  it("closing does not save", async () => {
    let saves = 0;
    let closes = 0;
    const m = await mount(
      modal({
        initialPane: "spending",
        settings: { dailyBudgetUsd: 5 , autoSettleAfterDays: 3 },
        onSaveSettings: async (patch) => {
          saves += 1;
          return {
            dailyBudgetUsd: patch.dailyBudgetUsd ?? null,
            autoSettleAfterDays: patch.autoSettleAfterDays ?? 3,
          };
        },
        onClose: () => {
          closes += 1;
        },
      }),
    );
    const input = m.query("#daily-budget");
    await m.type(input, "99");
    await m.click(m.query('button[aria-label="Close"]'));
    assert.equal(closes, 1, "close must fire");
    assert.equal(saves, 0, "closing must not save a draft budget");
    m.unmount();
  });
});


describe("SettingsModal per-orchestration budget (issue #67)", () => {
  /** Save buttons in DOM order on the Spending pane: daily, then orchestration. */
  function saveButtons(m: any) {
    return m
      .queryAll("button")
      .filter((b: HTMLElement) => (b.textContent || "").includes("Save"));
  }

  it("accepts a valid number and saves orchestrationBudgetUsd", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "spending",
        settings: { dailyBudgetUsd: null, autoSettleAfterDays: 3 },
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: patch.dailyBudgetUsd ?? null,
            orchestrationBudgetUsd: patch.orchestrationBudgetUsd ?? null,
            autoSettleAfterDays: 3,
          };
        },
      }),
    );
    const input = m.query("#orch-budget");
    assert.ok(input, "per-orchestration budget input must render");
    assert.ok(
      m.text().includes("Per-orchestration budget"),
      "label must match the brief",
    );
    await m.type(input, "4.5");
    const saves = saveButtons(m);
    assert.ok(saves.length >= 2, "daily + orchestration Save buttons");
    await m.click(saves[1]);
    assert.equal(patches.length, 1, "save must call onSaveSettings once");
    assert.equal(patches[0].orchestrationBudgetUsd, 4.5);
    m.unmount();
  });

  it("pre-fills from settings and clearing saves null (no ceiling)", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "spending",
        settings: {
          dailyBudgetUsd: null,
          orchestrationBudgetUsd: 7,
          autoSettleAfterDays: 3,
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            orchestrationBudgetUsd:
              patch.orchestrationBudgetUsd === undefined
                ? null
                : patch.orchestrationBudgetUsd,
            autoSettleAfterDays: 3,
          };
        },
      }),
    );
    const input = m.query("#orch-budget") as HTMLInputElement;
    assert.equal(input.value, "7", "existing ceiling must pre-fill");
    await m.type(input, "");
    await m.click(saveButtons(m)[1]);
    assert.equal(patches[0].orchestrationBudgetUsd, null);
    m.unmount();
  });

  it("surfaces the backend rejection with role=alert", async () => {
    const m = await mount(
      modal({
        initialPane: "spending",
        settings: { dailyBudgetUsd: null, autoSettleAfterDays: 3 },
        onSaveSettings: async (patch) => {
          const n = patch.orchestrationBudgetUsd;
          if (n != null && (!Number.isFinite(n) || n <= 0)) {
            throw new Error(
              "Orchestration budget must be a positive number or null",
            );
          }
          return {
            dailyBudgetUsd: null,
            orchestrationBudgetUsd: n ?? null,
            autoSettleAfterDays: 3,
          };
        },
      }),
    );
    await m.type(m.query("#orch-budget"), "0");
    await m.click(saveButtons(m)[1]);
    assert.ok(m.query('[role="alert"]'), "validation must use role=alert");
    assert.ok(
      m.text().includes("Orchestration budget must be a positive number"),
      `got: ${m.text().slice(-160)}`,
    );
    m.unmount();
  });
});

describe("SettingsModal auto-settle window", () => {
  it("sets a positive day count and reports it", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "threads",
        settings: { dailyBudgetUsd: null, autoSettleAfterDays: 3 },
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: patch.dailyBudgetUsd ?? null,
            autoSettleAfterDays:
              patch.autoSettleAfterDays === undefined
                ? 3
                : patch.autoSettleAfterDays,
          };
        },
      }),
    );
    const input = m.query("#auto-settle-days");
    assert.ok(input, "auto-settle input must render");
    assert.ok(
      m.text().includes("Auto-settle quiet threads after"),
      "label must match the brief",
    );
    await m.type(input, "7");
    const saves = m
      .queryAll("button")
      .filter((b) => (b.textContent || "").includes("Save"));
    assert.ok(saves.length >= 1, "settle row has Save");
    await m.click(saves[saves.length - 1]!);
    assert.equal(patches.length, 1);
    assert.equal(patches[0].autoSettleAfterDays, 7);
    m.unmount();
  });

  it("clearing the field saves null (Never)", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "threads",
        settings: { dailyBudgetUsd: null, autoSettleAfterDays: 3 },
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays:
              patch.autoSettleAfterDays === undefined
                ? null
                : patch.autoSettleAfterDays,
          };
        },
      }),
    );
    const input = m.query("#auto-settle-days") as HTMLInputElement;
    await m.type(input, "");
    const saves = m
      .queryAll("button")
      .filter((b) => (b.textContent || "").includes("Save"));
    await m.click(saves[saves.length - 1]!);
    assert.equal(patches[0].autoSettleAfterDays, null);
    m.unmount();
  });

  it("toggles settle-on-merge immediately", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "threads",
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          autoSettleOnMerge: true,
        },
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            autoSettleOnMerge: patch.autoSettleOnMerge ?? true,
          };
        },
      }),
    );
    const box = m.query("[data-auto-settle-on-merge]") as HTMLInputElement;
    assert.ok(box, "settle-on-merge checkbox");
    assert.equal(box.checked, true);
    assert.ok(
      m.text().includes("Settle a thread when its pull request merges"),
    );
    await m.click(box);
    assert.equal(patches.length, 1);
    assert.equal(patches[0].autoSettleOnMerge, false);
    m.unmount();
  });

  it("rejects invalid settle days with role=alert (mirrors budget)", async () => {
    const m = await mount(
      modal({
        initialPane: "threads",
        settings: { dailyBudgetUsd: null, autoSettleAfterDays: 3 },
        onSaveSettings: async (patch) => {
          const n = patch.autoSettleAfterDays;
          if (n == null) return { dailyBudgetUsd: null, autoSettleAfterDays: null };
          if (
            typeof n !== "number" ||
            !Number.isInteger(n) ||
            !(n > 0)
          ) {
            throw new Error(
              `Auto-settle days must be a positive integer or null (got ${n})`,
            );
          }
          return { dailyBudgetUsd: null, autoSettleAfterDays: n };
        },
      }),
    );
    const input = m.query("#auto-settle-days");
    await m.type(input, "0");
    const saves = m
      .queryAll("button")
      .filter((b) => (b.textContent || "").includes("Save"));
    await m.click(saves[saves.length - 1]!);
    assert.ok(m.query('[role="alert"]'), "validation must use role=alert");
    assert.ok(
      m.text().includes("Auto-settle days must be a positive integer"),
      `got: ${m.text().slice(-160)}`,
    );
    m.unmount();
  });
});

describe("SettingsModal structure", () => {
  it("never nests interactive elements", async () => {
    const m = await mount(modal());
    const interactives = m.queryAll("button, a");
    // Cardinality guard: a for-loop over an empty collection asserts nothing,
    // so without this the test passes hardest when the component renders null.
    assert.ok(
      interactives.length >= 2,
      `expected interactive elements to check, got ${interactives.length}`,
    );
    for (const el of interactives) {
      assert.equal(
        el.querySelector("button, a, input, textarea, select"),
        null,
        `interactive element nested inside <${el.tagName.toLowerCase()}>`,
      );
    }
    m.unmount();
  });

  it("renders nothing when closed", async () => {
    const m = await mount(
      <SettingsModal
        open={false}
        onClose={() => {}}
        settings={{ dailyBudgetUsd: 1 , autoSettleAfterDays: 3 }}
        status={status()}
        onSaveSettings={async (p) => ({
          dailyBudgetUsd: p.dailyBudgetUsd ?? null,
          autoSettleAfterDays: p.autoSettleAfterDays ?? 3,
        })}
      />,
    );
    assert.equal(m.html().trim(), "", "closed modal must render null");
    m.unmount();
  });
});

describe("SettingsModal OpenTelemetry (issue #280)", () => {
  it("renders the export fields and says empty means off", async () => {
    const m = await mount(
      modal({
        initialPane: "advanced",
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          otel: { endpoint: null, headers: {}, claudeMetrics: false },
        } as AppSettings,
      }),
    );
    assert.ok(m.query("[data-otel-settings]"), "otel section");
    assert.ok(m.query("[data-otel-endpoint]"), "endpoint input");
    assert.ok(m.query("[data-otel-headers]"), "headers textarea");
    assert.ok(m.query("[data-otel-claude-metrics]"), "claude metrics toggle");
    assert.ok(
      m.text().includes("Empty turns export off"),
      "copy must say empty endpoint turns export off",
    );
    assert.ok(
      m.text().includes("Does nothing unless an endpoint is set"),
      "copy must say the Claude toggle needs an endpoint",
    );
    m.unmount();
  });

  it("saves a URL endpoint and a null when cleared", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "advanced",
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          otel: { endpoint: null, headers: {}, claudeMetrics: false },
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            otel: patch.otel ?? {
              endpoint: null,
              headers: {},
              claudeMetrics: false,
            },
          } as AppSettings;
        },
      }),
    );
    const input = m.query("[data-otel-endpoint]");
    assert.ok(input, "endpoint input");
    await m.type(input, "http://127.0.0.1:4318");
    await m.press(input, "Enter");
    assert.equal(patches.length, 1);
    assert.equal(patches[0].otel?.endpoint, "http://127.0.0.1:4318");
    assert.equal(patches[0].otel?.claudeMetrics, false);

    await m.type(input, "");
    await m.press(input, "Enter");
    assert.equal(patches[1].otel?.endpoint, null);
    m.unmount();
  });

  it("surfaces a rejected endpoint with role=alert", async () => {
    const m = await mount(
      modal({
        initialPane: "advanced",
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          otel: { endpoint: null, headers: {}, claudeMetrics: false },
        } as AppSettings,
        onSaveSettings: async () => {
          throw new Error("OTLP endpoint must be an http(s) URL or null");
        },
      }),
    );
    const input = m.query("[data-otel-endpoint]");
    await m.type(input, "not-a-url");
    await m.press(input, "Enter");
    assert.ok(m.query('[role="alert"]'), "validation must use role=alert");
    assert.ok(
      m.text().includes("OTLP endpoint must be an http(s) URL or null"),
      `got: ${m.text().slice(-160)}`,
    );
    m.unmount();
  });

  it("parses one key: value per line into headers", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "advanced",
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          otel: { endpoint: "http://127.0.0.1:4318", headers: {}, claudeMetrics: false },
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            otel: patch.otel ?? {
              endpoint: "http://127.0.0.1:4318",
              headers: {},
              claudeMetrics: false,
            },
          } as AppSettings;
        },
      }),
    );
    const area = m.query("[data-otel-headers]");
    assert.ok(area, "headers textarea");
    await m.type(area, "Authorization: Bearer secret\nx-foo: bar");
    // Checkbox persist sends the whole otel draft, including parsed headers.
    await m.click(m.query("[data-otel-claude-metrics]"));
    assert.equal(patches.length, 1);
    assert.deepEqual(patches[0].otel?.headers, {
      Authorization: "Bearer secret",
      "x-foo": "bar",
    });
    m.unmount();
  });

  it("saves the Claude metrics toggle immediately", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "advanced",
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          otel: { endpoint: "http://127.0.0.1:4318", headers: {}, claudeMetrics: false },
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            otel: patch.otel ?? {
              endpoint: "http://127.0.0.1:4318",
              headers: {},
              claudeMetrics: false,
            },
          } as AppSettings;
        },
      }),
    );
    const box = m.query("[data-otel-claude-metrics]") as HTMLInputElement;
    assert.ok(box, "claude metrics checkbox");
    assert.equal(box.checked, false);
    await m.click(box);
    assert.equal(patches.length, 1);
    assert.equal(patches[0].otel?.claudeMetrics, true);
    assert.equal(patches[0].otel?.endpoint, "http://127.0.0.1:4318");
    m.unmount();
  });
});

describe("SettingsModal webhook (issue #167)", () => {
  it("renders the URL and event toggles on General", async () => {
    const m = await mount(
      modal({
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          webhook: {
            url: "https://ntfy.sh/solenta",
            onDone: true,
            onFailed: true,
            onWaiting: false,
          },
        } as AppSettings,
      }),
    );
    assert.ok(m.query("[data-webhook-settings]"), "webhook section");
    const input = m.query("[data-webhook-url]") as HTMLInputElement;
    assert.ok(input, "url input");
    assert.equal(input.value, "https://ntfy.sh/solenta");
    assert.equal(
      (m.query("[data-webhook-on-done]") as HTMLInputElement).checked,
      true,
    );
    assert.equal(
      (m.query("[data-webhook-on-waiting]") as HTMLInputElement).checked,
      false,
    );
    assert.ok(
      m.text().includes("Fires even while this window is focused"),
      "copy must say webhooks fire while focused",
    );
    m.unmount();
  });

  it("saves a URL on Enter and a cleared URL as null", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          webhook: {
            url: null,
            onDone: true,
            onFailed: true,
            onWaiting: true,
          },
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            webhook: patch.webhook ?? {
              url: null,
              onDone: true,
              onFailed: true,
              onWaiting: true,
            },
          } as AppSettings;
        },
      }),
    );
    const input = m.query("[data-webhook-url]");
    assert.ok(input, "url input");
    await m.type(input, "https://hooks.slack.com/services/T/B/X");
    await m.press(input, "Enter");
    assert.equal(patches.length, 1);
    assert.equal(
      patches[0].webhook?.url,
      "https://hooks.slack.com/services/T/B/X",
    );

    await m.type(input, "");
    await m.press(input, "Enter");
    assert.equal(patches[1].webhook?.url, null);
    m.unmount();
  });

  it("saves an event toggle without dropping the URL", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          webhook: {
            url: "https://example.com/hook",
            onDone: true,
            onFailed: true,
            onWaiting: true,
          },
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            webhook: patch.webhook ?? {
              url: "https://example.com/hook",
              onDone: true,
              onFailed: true,
              onWaiting: true,
            },
          } as AppSettings;
        },
      }),
    );
    await m.click(m.query("[data-webhook-on-waiting]"));
    assert.equal(patches.length, 1);
    assert.equal(patches[0].webhook?.onWaiting, false);
    assert.equal(patches[0].webhook?.url, "https://example.com/hook");
    m.unmount();
  });

  it("Send test reports the HTTP status, and the failure reason on a bad URL", async () => {
    let calls = 0;
    const results: WebhookTestResult[] = [
      { ok: true, status: 204 },
      { ok: false, status: 404, error: "HTTP 404" },
    ];
    const m = await mount(
      modal({
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          webhook: {
            url: "https://example.com/hook",
            onDone: true,
            onFailed: true,
            onWaiting: true,
          },
        } as AppSettings,
        onTestWebhook: async () => results[calls++],
      }),
    );
    const button = m.query("[data-webhook-test]") as HTMLButtonElement;
    assert.ok(button, "Send test button");

    await m.click(button);
    assert.equal(calls, 1);
    assert.equal(
      m.query("[data-webhook-test-result]")?.getAttribute(
        "data-webhook-test-result",
      ),
      "ok",
    );
    assert.ok(m.text().includes("Sent (HTTP 204)"), m.text());

    // A revoked URL is the whole point of the button: the reason must show.
    await m.click(button);
    assert.equal(calls, 2);
    assert.equal(
      m.query("[data-webhook-test-result]")?.getAttribute(
        "data-webhook-test-result",
      ),
      "fail",
    );
    assert.ok(m.text().includes("HTTP 404"), m.text());
    m.unmount();
  });

  it("saves a freshly typed URL before testing it", async () => {
    const patches: Partial<AppSettings>[] = [];
    let tested = 0;
    const m = await mount(
      modal({
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          webhook: {
            url: null,
            onDone: true,
            onFailed: true,
            onWaiting: true,
          },
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            webhook: patch.webhook ?? {
              url: null,
              onDone: true,
              onFailed: true,
              onWaiting: true,
            },
          } as AppSettings;
        },
        onTestWebhook: async () => {
          // The main process POSTs to the SAVED url; testing before the save
          // lands would probe the old (here: absent) one.
          assert.equal(patches.length, 1, "URL must be saved before the POST");
          tested += 1;
          return { ok: true, status: 200 };
        },
      }),
    );
    await m.type(m.query("[data-webhook-url]"), "https://ntfy.sh/solenta");
    await m.click(m.query("[data-webhook-test]"));
    assert.equal(tested, 1);
    assert.equal(patches[0].webhook?.url, "https://ntfy.sh/solenta");
    m.unmount();
  });

  it("Find a setting matches slack on General", async () => {
    const m = await mount(modal());
    const search = m.query("[data-settings-search]") as HTMLInputElement;
    await m.type(search, "slack");
    assert.ok(
      m.query('[data-settings-nav="general"]'),
      "General matches slack",
    );
    m.unmount();
  });
});

describe("SettingsModal Find a setting results (#1793)", () => {
  afterEach(() => unmountAll());

  it("lists individual settings as Pane › Setting across at least three panes", async () => {
    const m = await mount(modal());
    const search = m.query("[data-settings-search]") as HTMLInputElement;
    await m.type(search, "model");
    const results = m.queryAll("[data-setting-match]");
    assert.ok(results.length > 0, "query must surface setting matches");
    const panes = new Set(
      results.map((r) => r.getAttribute("data-setting-match")?.split(":")[0]),
    );
    assert.ok(
      panes.size >= 3,
      `expected matches from at least 3 panes, got ${[...panes].join(", ")}`,
    );
    // Rendered as "Pane › Setting".
    const first = results[0]!;
    assert.match(first.textContent || "", /›/, "pane › setting format");
    m.unmount();
  });

  it("choosing a result switches pane, scrolls to and flashes the setting", async () => {
    const m = await mount(modal());
    const search = m.query("[data-settings-search]") as HTMLInputElement;
    await m.type(search, "daily budget");
    const match = m.query('[data-setting-match^="spending:"]');
    assert.ok(match, "Daily budget result under Spending");
    await m.click(match);
    assert.equal(
      m.query("[data-settings-pane]")?.getAttribute("data-settings-pane"),
      "spending",
      "picking a result switches to its pane",
    );
    // The jump runs off a requestAnimationFrame; let it fire.
    await inAct(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    await m.flush();
    const input = m.query("#daily-budget");
    assert.ok(input, "daily budget field renders on Spending");
    const row = input!.closest(".field");
    assert.ok(row, "field wrapper found");
    assert.ok(
      (row!.getAttribute("class") || "").includes("settingFlash"),
      "the row briefly flashes",
    );
    // The search collapses once a result is chosen.
    assert.equal((m.query("[data-settings-search]") as HTMLInputElement).value, "");
    m.unmount();
  });
});

describe("SettingsModal Appearance (#652)", () => {
  it("renders UI scale on General and saves on change", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          uiScale: 1,
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            uiScale: patch.uiScale ?? 1,
          } as AppSettings;
        },
      }),
    );
    // The redesigned modal panes settings, so Appearance and Budget no longer
    // share a scroll column: assert the pane, not the vertical order.
    assert.equal(
      m.query("[data-settings-pane]")?.getAttribute("data-settings-pane"),
      "general",
    );
    const slider = m.query("[data-ui-scale]") as HTMLInputElement;
    assert.ok(slider, "UI scale slider");
    assert.equal(slider.value, "1");
    assert.equal(m.query("[data-ui-scale-value]")!.textContent, "100%");
    await m.type(slider, "1.3");
    assert.ok(patches.length >= 1, "changing the slider saves immediately");
    assert.equal(patches[0].uiScale, 1.3);
    assert.equal(m.query("[data-ui-scale-value]")!.textContent, "130%");
    m.unmount();
  });
});

describe("SettingsModal Linear API key (issue #169)", () => {
  it("saves the key from the Git pane without sending budget fields", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "git",
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          linearApiKey: null,
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            linearApiKey: patch.linearApiKey ?? null,
          } as AppSettings;
        },
      }),
    );
    const input = m.query("[data-linear-api-key]") as HTMLInputElement | null;
    assert.ok(input, "Linear API key field on Git pane");
    await m.type(input!, "lin_api_test");
    const save = m.query("[data-linear-api-key-save]");
    assert.ok(save, "Linear save button");
    assert.equal(save!.textContent, "Save key");
    await m.click(save!);
    assert.equal(patches.length, 1);
    assert.deepEqual(patches[0], { linearApiKey: "lin_api_test" });
    m.unmount();
  });
});

describe("SettingsModal Sentry auth token (issue #1588)", () => {
  it("saves the key from the Git pane without sending budget fields", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "git",
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          sentryAuthToken: null,
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            sentryAuthToken: patch.sentryAuthToken ?? null,
          } as AppSettings;
        },
      }),
    );
    const input = m.query("[data-sentry-auth-token]") as HTMLInputElement | null;
    assert.ok(input, "Sentry auth token field on Git pane");
    await m.type(input!, "sntrys_test");
    const save = m.query("[data-sentry-auth-token-save]");
    assert.ok(save, "Sentry save button");
    await m.click(save!);
    assert.equal(patches.length, 1);
    assert.deepEqual(patches[0], { sentryAuthToken: "sntrys_test" });
    m.unmount();
  });
});

describe("SettingsModal default provider and quota failover (#711)", () => {
  const CLAUDE: ProviderInfo = {
    id: "claude",
    name: "Claude Code",
    available: true,
    supportsResume: true,
    models: ["claude-sonnet-5"],
    modelInfo: [
      {
        id: "claude-sonnet-5",
        label: "Sonnet",
        description: "Balanced",
        vendor: "Anthropic",
      },
    ],
    efforts: [],
  };
  const GROK: ProviderInfo = {
    id: "grok",
    name: "Grok",
    available: true,
    supportsResume: true,
    models: ["grok-4.6"],
    modelInfo: [
      {
        id: "grok-4.6",
        label: "Grok 4.6",
        description: "xAI",
        vendor: "xAI",
      },
    ],
    efforts: [],
  };

  it("saves defaultProvider from the Threads pane", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "threads",
        providers: [CLAUDE, GROK],
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          defaultProvider: null,
          defaultModel: null,
          quotaFailover: [],
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            defaultProvider: patch.defaultProvider ?? null,
            defaultModel: patch.defaultModel ?? null,
            quotaFailover: patch.quotaFailover ?? [],
          } as AppSettings;
        },
      }),
    );
    const select = m.query("[data-default-provider]") as HTMLSelectElement;
    assert.ok(select, "default provider select");
    await m.change(select, "grok");
    assert.equal(patches.length, 1);
    assert.equal(patches[0].defaultProvider, "grok");
    assert.equal(patches[0].defaultModel, null);
    m.unmount();
  });

  it("lists one catalogNote row per diverging harness", async () => {
    const note =
      "Codex CLI lists gpt-5.6-sol; snapshot does not. Use Custom... for unlisted ids.";
    const m = await mount(
      modal({
        initialPane: "threads",
        providers: [
          CLAUDE,
          {
            id: "codex",
            name: "Codex",
            available: true,
            supportsResume: true,
            models: ["gpt-5.5"],
            modelInfo: [],
            efforts: [],
            catalogNote: note,
          },
        ],
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          defaultProvider: null,
        } as AppSettings,
      }),
    );
    const rows = m.queryAll("[data-catalog-doctor-row]");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].getAttribute("data-catalog-doctor-row"), "codex");
    assert.equal(rows[0].textContent, note);
    assert.equal(m.query("[data-catalog-doctor-row='claude']"), null);
    m.unmount();
  });

  it("saves quotaFailover checkboxes in provider order", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "threads",
        providers: [CLAUDE, GROK],
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          quotaFailover: [],
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            quotaFailover: patch.quotaFailover ?? [],
          } as AppSettings;
        },
      }),
    );
    const grok = m.query("[data-quota-failover-id='grok']") as HTMLInputElement;
    assert.ok(grok, "grok failover checkbox");
    await m.click(grok);
    assert.equal(patches.length, 1);
    assert.deepEqual(patches[0].quotaFailover, ["grok"]);
    m.unmount();
  });
});

describe("SettingsModal guardrails", () => {
  it("finds guardrails in search, saves off/on, and reports save failures", async () => {
    const patches: Partial<AppSettings>[] = [];
    let failSave = false;
    function Harness() {
      const [settings, setSettings] = useState({ guardrailsEnabled: true } as AppSettings);
      return modal({
        settings,
        onSaveSettings: async (patch) => {
          if (failSave) throw new Error("Could not save guardrails");
          patches.push(patch);
          const next = { ...settings, ...patch };
          setSettings(next);
          return next;
        },
      });
    }
    const m = await mount(<Harness />);
    await m.type(m.query("[data-settings-search]") as HTMLInputElement, "guardrails");
    await m.click(m.query('[data-settings-nav="advanced"]')!);
    const box = m.query("[data-guardrails-enabled]") as HTMLInputElement;
    assert.equal(box.checked, true);
    await m.click(box);
    assert.equal(box.checked, false);
    await m.click(box);
    assert.equal(box.checked, true);
    assert.deepEqual(patches, [{ guardrailsEnabled: false }, { guardrailsEnabled: true }]);
    failSave = true;
    await m.click(box);
    assert.equal(box.checked, true);
    assert.ok(m.text().includes("Could not save guardrails"));
  });
});

describe("SettingsModal confirm-quit-with-active-work (#1195)", () => {
  it("saves the ask-before-quit toggle", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "general",
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          confirmQuitWithActiveWork: true,
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            confirmQuitWithActiveWork: patch.confirmQuitWithActiveWork !== false,
          } as AppSettings;
        },
      }),
    );
    const box = m.query(
      "[data-confirm-quit-with-active-work]",
    ) as HTMLInputElement;
    assert.ok(box, "confirm-quit checkbox");
    assert.equal(box.checked, true);
    await m.click(box);
    assert.equal(patches.length, 1);
    assert.equal(patches[0].confirmQuitWithActiveWork, false);
    m.unmount();
  });
});

describe("SettingsModal notification sound (#1506)", () => {
  it("is off by default and saves the toggle", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "general",
        settings: { dailyBudgetUsd: null, autoSettleAfterDays: 3 } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return { dailyBudgetUsd: null, autoSettleAfterDays: 3, ...patch } as AppSettings;
        },
      }),
    );
    const box = m.query("[data-notification-sound]") as HTMLInputElement;
    assert.ok(box, "sound checkbox");
    assert.equal(box.checked, false);
    await m.click(box);
    assert.deepEqual(patches, [{ notificationSound: true }]);
    m.unmount();
  });
});

describe("SettingsModal Labs next-prompt suggestion (#1806)", () => {
  it("is off by default and saves the toggle", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "general",
        settings: { dailyBudgetUsd: null, autoSettleAfterDays: 3 } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return { dailyBudgetUsd: null, autoSettleAfterDays: 3, ...patch } as AppSettings;
        },
      }),
    );
    assert.ok(m.query("[data-labs-prefs]"), "Labs section renders");
    const box = m.query("[data-suggest-next-prompt-pref]") as HTMLInputElement;
    assert.ok(box, "suggest-next-prompt checkbox");
    assert.equal(box.checked, false);
    await m.click(box);
    assert.deepEqual(patches, [{ suggestNextPrompt: true }]);
    m.unmount();
  });
});

describe("SettingsModal per-event notifications (#1725)", () => {
  it("defaults match today's behaviour and save one switch at a time", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "general",
        settings: { dailyBudgetUsd: null, autoSettleAfterDays: 3 } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return { dailyBudgetUsd: null, autoSettleAfterDays: 3, ...patch } as AppSettings;
        },
      }),
    );
    const box = (k: string) =>
      m.query(`[data-notify-event="${k}"]`) as HTMLInputElement;
    for (const k of ["approval", "turnFinished", "turnFailed", "automationFinished"]) {
      assert.equal(box(k).checked, true, `${k} on by default`);
    }
    assert.equal(box("ciFailed").checked, false, "CI failed off by default");
    await m.click(box("turnFinished"));
    assert.deepEqual(patches, [{ notifyEvents: { turnFinished: false } }]);
    m.unmount();
  });

  it("disables the event switches while notifications are off", async () => {
    const m = await mount(
      modal({
        initialPane: "general",
        settings: { dailyBudgetUsd: null, autoSettleAfterDays: 3, notifications: false } as AppSettings,
      }),
    );
    assert.equal((m.query('[data-notify-event="approval"]') as HTMLInputElement).disabled, true);
    m.unmount();
  });
});

describe("SettingsModal voice input provider (#1725)", () => {
  const base = { dailyBudgetUsd: null, autoSettleAfterDays: 3 } as AppSettings;
  it("defaults to local with no key field, and saves a provider pick", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "general",
        settings: base,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return { ...base, ...patch };
        },
      }),
    );
    const select = m.query("[data-speech-provider]") as HTMLSelectElement;
    assert.equal(select.value, "local");
    assert.equal(m.query("[data-speech-api-key]"), null);
    await m.change(select, "openai");
    assert.deepEqual(patches, [{ speech: { provider: "openai" } }]);
    m.unmount();
  });

  it("chooses a compatible multilingual model for Dutch without downloading it", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(modal({ initialPane: "general", settings: base,
      onSaveSettings: async (patch) => { patches.push(patch); return { ...base, ...patch }; },
    }));
    assert.equal((m.query("[data-speech-local-model]") as HTMLSelectElement).value, "nemotron-en");
    assert.equal((m.query("[data-speech-language]") as HTMLSelectElement).value, "en-US");
    await m.change(m.query("[data-speech-language]"), "nl-NL");
    assert.deepEqual(patches, [{ speech: { language: "nl-NL", localModel: "nemotron-3.5" } }]);
    m.unmount();
  });

  it("shows the exact multilingual size, excludes adaptation-only locales, and makes switching to English explicit", async () => {
    const patches: Partial<AppSettings>[] = [];
    const settings = { ...base, speech: { provider: "local" as const, localModel: "nemotron-3.5", language: "nl-NL" } };
    const m = await mount(modal({ initialPane: "general", settings,
      onSaveSettings: async (patch) => { patches.push(patch); return { ...settings, ...patch }; },
    }));
    assert.match(m.query("[data-speech-local-description]")?.textContent ?? "", /741,548,352/);
    const language = m.query("[data-speech-language]") as HTMLSelectElement;
    assert.equal(language.options.length, 33);
    assert.ok(!Array.from(language.options).some((option) => option.value === "he-IL"));
    await m.change(m.query("[data-speech-local-model]"), "nemotron-en");
    assert.deepEqual(patches, [{ speech: { localModel: "nemotron-en", language: "en-US" } }]);
    m.unmount();
  });

  it("chooses and resets a verified external model, handles cancellation and reports verification errors", async () => {
    const shell = await mount(<div />);
    const fake = createFakeCoder();
    installFakeCoder(fake);
    shell.unmount();
    const selected = { state: "ready" as const, runtimeReady: true, modelReady: true,
      model: { id: "nemotron-en", label: "Nemotron English", bytes: 699872960 },
      modelLocation: { source: "external" as const, filename: "nemotron-speech-streaming-en-0.6b.q8_0.gguf" } };
    let choosing: (status: typeof selected) => void = () => assert.fail("picker not opened");
    fake.api.speech.chooseModelFolder = async () => new Promise((resolve) => { choosing = resolve; });
    try {
      const m = await mount(modal({ initialPane: "general", settings: base }));
      await m.click(m.query("[data-speech-choose-folder]"));
      assert.match(m.query("[data-speech-choose-folder]")?.textContent ?? "", /Verifying/);
      assert.equal((m.query("[data-speech-local-model]") as HTMLSelectElement).disabled, true);
      await inAct(async () => { choosing(selected); });
      assert.match(m.query("[data-speech-model-location]")?.textContent ?? "", /Using selected file/);
      await m.click(m.query("[data-speech-reset-location]"));
      assert.deepEqual(fake.of("speech.resetModelLocation")[0].args, [{ modelId: "nemotron-en" }]);
      fake.api.speech.chooseModelFolder = async () => null;
      await m.click(m.query("[data-speech-choose-folder]"));
      assert.equal(m.query("[data-speech-reset-location]"), null);
      fake.api.speech.chooseModelFolder = async () => { throw new Error("The selected speech model failed SHA-256 verification."); };
      await m.click(m.query("[data-speech-choose-folder]"));
      assert.match(m.text(), /failed SHA-256 verification/);
      assert.equal(fake.of("speech.download").length, 0);
      m.unmount();
    } finally { delete (window as unknown as { coder?: unknown }).coder; }
  });

  it("saves a write-only key and only ever shows whether one is set", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "general",
        settings: { ...base, speech: { provider: "elevenlabs", hasElevenlabsKey: false } },
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return base;
        },
      }),
    );
    const key = m.query("[data-speech-api-key]") as HTMLInputElement;
    assert.equal(key.type, "password");
    assert.match(m.query("[data-speech-key-state]")?.textContent ?? "", /No key saved/);
    await m.type(key, "  el-test  ");
    await m.click(m.query("[data-speech-api-key-save]"));
    assert.deepEqual(patches, [{ speech: { elevenlabsApiKey: "el-test" } }]);
    assert.equal((m.query("[data-speech-api-key]") as HTMLInputElement).value, "");
    m.unmount();

    const saved = await mount(
      modal({
        initialPane: "general",
        settings: { ...base, speech: { provider: "elevenlabs", hasElevenlabsKey: true } },
      }),
    );
    assert.match(saved.query("[data-speech-key-state]")?.textContent ?? "", /key is saved/);
    assert.ok(saved.query("[data-speech-api-key-clear]"));
    saved.unmount();
  });
});

describe("SettingsModal notification projects (#1746)", () => {
  const base = { dailyBudgetUsd: null, autoSettleAfterDays: 3 };

  it("summarises the list, ignores deleted ids, and saves checks and reset", async () => {
    const patches: Partial<AppSettings>[] = [];
    let current = { ...base, notificationProjects: ["p1", "gone"] } as AppSettings;
    const m = await mount(
      modal({
        initialPane: "general",
        settings: current,
        projects: [proj(), proj({ id: "p2", name: "two", path: "/tmp/two" })],
        onSaveSettings: async (patch) => {
          patches.push(patch);
          current = { ...current, ...patch };
          return current;
        },
      }),
    );
    assert.equal(m.query("[data-notification-projects-summary]")?.textContent, "1 project");
    await m.click(m.query('[data-notification-project="p2"]'));
    assert.deepEqual(patches.at(-1), { notificationProjects: ["p1", "p2"] });
    await m.click(m.query("[data-notification-projects-reset]"));
    assert.deepEqual(patches.at(-1), { notificationProjects: [] });
    m.unmount();
  });

  it("reads All projects when empty and hides while every mode is off", async () => {
    const on = await mount(
      modal({ initialPane: "general", settings: { ...base, notificationProjects: [] } as unknown as AppSettings, projects: [proj()] }),
    );
    assert.equal(on.query("[data-notification-projects-summary]")?.textContent, "All projects");
    on.unmount();
    const off = await mount(
      modal({
        initialPane: "general",
        settings: { ...base, notifications: false, notificationSound: false } as unknown as AppSettings,
        projects: [proj()],
      }),
    );
    assert.equal(off.query("[data-notification-projects]"), null);
    off.unmount();
  });
});

describe("SettingsModal quota-wait auto-resume (#462)", () => {
  it("saves the continue-at-usage-limit toggle", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "threads",
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          quotaWaitAutoResume: true,
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            quotaWaitAutoResume: patch.quotaWaitAutoResume !== false,
          } as AppSettings;
        },
      }),
    );
    const box = m.query("[data-quota-wait-auto-resume]") as HTMLInputElement;
    assert.ok(box, "quota-wait checkbox");
    assert.equal(box.checked, true);
    await m.click(box);
    assert.equal(patches.length, 1);
    assert.equal(patches[0].quotaWaitAutoResume, false);
    m.unmount();
  });
});

describe("SettingsModal resume interrupted runs (#1788)", () => {
  it("is on by default for anyone who never chose, and saves an explicit off", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "threads",
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          // The store now normalizes an untouched setting to true (#1788);
          // the modal only ever reflects what it is handed.
          resumeInterruptedRuns: true,
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            resumeInterruptedRuns: patch.resumeInterruptedRuns === true,
          } as AppSettings;
        },
      }),
    );
    const box = m.query("[data-resume-interrupted-runs]") as HTMLInputElement;
    assert.ok(box, "resume checkbox");
    assert.equal(box.checked, true);
    assert.ok(m.text().includes("Resume interrupted runs after restart"));
    await m.click(box);
    assert.equal(patches.length, 1);
    assert.equal(patches[0].resumeInterruptedRuns, false);
    m.unmount();
  });
});

describe("SettingsModal combine queued follow-ups (#468)", () => {
  it("is on by default and saves the toggle", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "threads",
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            combineQueuedFollowUps: patch.combineQueuedFollowUps !== false,
          } as AppSettings;
        },
      }),
    );
    const box = m.query("[data-combine-queued-follow-ups]") as HTMLInputElement;
    assert.ok(box, "combine checkbox");
    assert.equal(box.checked, true);
    await m.click(box);
    assert.equal(patches.length, 1);
    assert.equal(patches[0].combineQueuedFollowUps, false);
    m.unmount();
  });
});

describe("SettingsModal idle Claude compaction (#1765)", () => {
  it("is off by default and saves the toggle", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "threads",
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            idleCompactClaudeThreads: patch.idleCompactClaudeThreads === true,
          } as AppSettings;
        },
      }),
    );
    const box = m.query(
      "[data-idle-compact-claude-threads]",
    ) as HTMLInputElement;
    assert.ok(box, "idle compact checkbox");
    assert.equal(box.checked, false);
    assert.match(m.text(), /spends one turn/);
    await m.click(box);
    assert.equal(patches.length, 1);
    assert.equal(patches[0].idleCompactClaudeThreads, true);
    m.unmount();
  });
});

describe("SettingsModal thread title instructions (#1765)", () => {
  it("saves a trimmed value on blur and clears to empty", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "threads",
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          titleInstructions: "",
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
          } as AppSettings;
        },
      }),
    );
    const area = m.query("[data-title-instructions]") as HTMLTextAreaElement;
    assert.ok(area, "title instructions textarea");
    assert.equal(area.value, "");
    assert.equal(
      area.getAttribute("placeholder"),
      "e.g. Start with the issue number. Lowercase.",
    );
    const blur = () =>
      act(async () => {
        area.dispatchEvent(
          new area.ownerDocument.defaultView!.FocusEvent("focusout", {
            bubbles: true,
          }),
        );
      });
    await blur();
    assert.equal(patches.length, 0, "unchanged empty does not save");
    await m.type(area, "  Start with the issue number.  ");
    await blur();
    assert.deepEqual(patches, [
      { titleInstructions: "Start with the issue number." },
    ]);
    m.unmount();
  });
});

describe("SettingsModal commit message and PR instructions (#1774)", () => {
  it("saves a trimmed commit message instructions value on blur and clears to empty", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "git",
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          commitMessageInstructions: "",
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
          } as AppSettings;
        },
      }),
    );
    const area = m.query(
      "[data-commit-message-instructions]",
    ) as HTMLTextAreaElement;
    assert.ok(area, "commit message instructions textarea");
    assert.equal(area.value, "");
    assert.equal(
      area.getAttribute("placeholder"),
      "e.g. Imperative mood, no prefix, under 60 chars",
    );
    const blur = () =>
      act(async () => {
        area.dispatchEvent(
          new area.ownerDocument.defaultView!.FocusEvent("focusout", {
            bubbles: true,
          }),
        );
      });
    await blur();
    assert.equal(patches.length, 0, "unchanged empty does not save");
    await m.type(area, "  Imperative mood, under 60 chars.  ");
    await blur();
    assert.deepEqual(patches, [
      { commitMessageInstructions: "Imperative mood, under 60 chars." },
    ]);
    m.unmount();
  });

  it("saves a trimmed PR instructions value on blur and clears to empty", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "git",
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          prInstructions: "",
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
          } as AppSettings;
        },
      }),
    );
    const area = m.query("[data-pr-instructions]") as HTMLTextAreaElement;
    assert.ok(area, "PR instructions textarea");
    assert.equal(area.value, "");
    assert.equal(
      area.getAttribute("placeholder"),
      "e.g. Start with the user-facing outcome; include a Testing section",
    );
    const blur = () =>
      act(async () => {
        area.dispatchEvent(
          new area.ownerDocument.defaultView!.FocusEvent("focusout", {
            bubbles: true,
          }),
        );
      });
    await blur();
    assert.equal(patches.length, 0, "unchanged empty does not save");
    await m.type(area, "  Start with the user-facing outcome.  ");
    await blur();
    assert.deepEqual(patches, [
      { prInstructions: "Start with the user-facing outcome." },
    ]);
    m.unmount();
  });
});

describe("SettingsModal git text model (#1780)", () => {
  const CLAUDE: ProviderInfo = { ...KIMI, id: "claude", name: "Claude Code" };
  const CODEX: ProviderInfo = {
    ...KIMI,
    id: "codex",
    name: "Codex",
    models: ["gpt-6.1-sol"],
    modelInfo: [{ id: "gpt-6.1-sol", label: "GPT-6.1-Sol", description: "", vendor: "OpenAI" }],
  };

  it('defaults to "Same as the thread" and saves a provider then a model', async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "git",
        providers: [CLAUDE, CODEX],
        settings: { dailyBudgetUsd: null, autoSettleAfterDays: 3, gitTextModel: null } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return { dailyBudgetUsd: null, autoSettleAfterDays: 3 } as AppSettings;
        },
      }),
    );
    const providerSelect = m.query("[data-git-text-provider]") as HTMLSelectElement;
    assert.equal(providerSelect.value, "");
    assert.equal(m.query("[data-git-text-model]"), null, "no model picker until a provider is chosen");

    await m.change(providerSelect, "codex");
    assert.deepEqual(patches.at(-1), { gitTextModel: { provider: "codex", model: null } });

    await m.rerender(
      modal({
        initialPane: "git",
        providers: [CLAUDE, CODEX],
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          gitTextModel: { provider: "codex", model: null },
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return { dailyBudgetUsd: null, autoSettleAfterDays: 3 } as AppSettings;
        },
      }),
    );
    const modelSelect = m.query("[data-git-text-model]") as HTMLSelectElement;
    assert.ok(modelSelect, "model picker appears once a provider is chosen");
    await m.change(modelSelect, "gpt-6.1-sol");
    assert.deepEqual(patches.at(-1), {
      gitTextModel: { provider: "codex", model: "gpt-6.1-sol" },
    });

    // Back to "Same as the thread" clears the whole setting, not just the model.
    await m.change(providerSelect, "");
    assert.deepEqual(patches.at(-1), { gitTextModel: null });
    m.unmount();
  });
});

describe("SettingsModal worker model pool (issue #467)", () => {
  const namedPool: SubagentPool = {
    defaultAlias: "fast",
    force: false,
    entries: [
      {
        alias: "fast",
        provider: "kimi",
        model: "kimi-code/kimi-for-coding-highspeed",
        description: "Fast and cheap. Good for small edits.",
      },
    ],
  };

  it("shows the empty state and the add control", async () => {
    const m = await mount(modal({ initialPane: "agents", providers: [KIMI] }));
    assert.ok(m.query("[data-subagent-pool]"), "pool section must render");
    assert.ok(
      m.text().includes("Workers inherit the lead"),
      `empty copy, got: ${m.text()}`,
    );
    assert.ok(m.query("[data-add-pool-entry]"), "add candidate");
    m.unmount();
  });

  it("lists a saved candidate and can pin the default", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "agents",
        providers: [KIMI],
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          subagentPool: namedPool,
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            subagentPool: patch.subagentPool ?? namedPool,
          } as AppSettings;
        },
      }),
    );
    assert.ok(m.query('[data-pool-entry="fast"]'), "fast entry");
    assert.ok(m.text().includes("fast (default)"));
    assert.ok(m.text().includes("Fast and cheap"));
    const box = m.query("[data-pool-force]") as HTMLInputElement;
    assert.ok(box, "force checkbox");
    assert.equal(box.checked, false);
    await m.click(box);
    assert.equal(patches.length, 1);
    assert.equal(patches[0].subagentPool?.force, true);
    assert.equal(patches[0].subagentPool?.defaultAlias, "fast");
    m.unmount();
  });

  it("saves a new candidate from the form", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "agents",
        providers: [KIMI],
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          subagentPool: {
            defaultAlias: null,
            force: false,
            entries: [],
          },
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            subagentPool: patch.subagentPool,
          } as AppSettings;
        },
      }),
    );
    await m.click(m.query("[data-add-pool-entry]"));
    await m.type(m.query("#pool-alias"), "fast");
    await m.type(
      m.query("#pool-description"),
      "Fast and cheap. Good for small edits.",
    );
    await m.click(m.query("[data-submit-pool]"));
    assert.equal(patches.length, 1);
    assert.deepEqual(patches[0].subagentPool, {
      defaultAlias: "fast",
      force: false,
      entries: [
        {
          alias: "fast",
          provider: "kimi",
          model: null,
          description: "Fast and cheap. Good for small edits.",
        },
      ],
    });
    m.unmount();
  });
});

describe("SettingsModal panes", () => {
  it("opens on General and switches when a nav item is clicked", async () => {
    const m = await mount(modal());
    assert.equal(
      m.query("[data-settings-pane]")?.getAttribute("data-settings-pane"),
      "general",
    );
    assert.ok(m.text().includes("0.1.0"), "build version on General");
    assert.equal(m.query("#daily-budget"), null, "budget is not on General");

    await m.click(m.query('[data-settings-nav="spending"]'));
    assert.ok(m.query("#daily-budget"), "Spending shows the daily budget");
    assert.ok(m.query("[data-spend-today]"), "spend today is on Spending");
    assert.equal(m.query("[data-otel-settings]"), null);
    m.unmount();
  });

  it("filters the sidebar from Find a setting", async () => {
    const m = await mount(modal());
    const search = m.query("[data-settings-search]") as HTMLInputElement;
    assert.ok(search, "search field");
    await m.type(search, "otel");
    assert.ok(m.query('[data-settings-nav="advanced"]'), "Advanced matches otel");
    assert.equal(
      m.query('[data-settings-nav="spending"]'),
      null,
      "Spending is hidden for an otel query",
    );
    m.unmount();
  });
});

describe("SettingsModal Appearance (#651)", () => {
  it("leaves OS appearance subscriptions to App when switching System back to Light", async () => {
    const fake = createFakeCoder();
    const initial = await fake.api.settings.get();
    const original = Object.getOwnPropertyDescriptor(globalThis, "matchMedia");
    const listeners = new Set<(event: { matches: boolean }) => void>();
    Object.defineProperty(globalThis, "matchMedia", { configurable: true, value: () => ({
      matches: false,
      addEventListener(_type: string, cb: (event: { matches: boolean }) => void) { listeners.add(cb); },
      removeEventListener(_type: string, cb: (event: { matches: boolean }) => void) { listeners.delete(cb); },
    }) });
    function Appearance() {
      const [settings, setSettings] = useState(initial);
      useEffect(() => syncTheme(settings.theme), [settings.theme]);
      return modal({ settings, onSaveSettings: async (patch) => {
        const next = await fake.api.settings.set(patch);
        setSettings(next);
        return next;
      } });
    }
    try {
      const m = await mount(<Appearance />);
      await m.change(m.query("[data-theme-setting]"), "system");
      assert.equal(listeners.size, 1, "one owner for system appearance");
      await m.change(m.query("[data-theme-setting]"), "light");
      assert.equal(listeners.size, 0, "Light stops following OS changes");
      assert.equal(document.documentElement.getAttribute("data-theme"), "light");
      m.unmount();
    } finally {
      if (original) Object.defineProperty(globalThis, "matchMedia", original);
      else Reflect.deleteProperty(globalThis, "matchMedia");
    }
  });

  it("puts the theme control on General and saves the pick", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          theme: "dark",
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            theme: "light",
          } as AppSettings;
        },
      }),
    );
    // The redesigned modal panes settings, so Appearance and Budget no longer
    // share a scroll column: assert the pane, not the vertical order.
    assert.equal(
      m.query("[data-settings-pane]")?.getAttribute("data-settings-pane"),
      "general",
    );
    const select = m.query("[data-theme-setting]") as HTMLSelectElement;
    assert.ok(select, "theme select must render");
    assert.equal(select.value, "dark");
    await m.change(select, "light");
    assert.deepEqual(patches, [{ theme: "light" }]);
    assert.ok(m.query("#theme-palette"), "General must expose the palette control");
    await m.change(m.query("#theme-palette"), "midnight");
    assert.equal(document.documentElement.getAttribute("data-palette"), "midnight");
    assert.deepEqual(patches, [{ theme: "light" }], "palette previews are local display preferences");
    m.unmount();
    assert.equal(document.documentElement.getAttribute("data-palette"), "solenta", "closing settings reverts the preview");
  });

  it("defaults the control to dark when settings.theme is absent", async () => {
    const m = await mount(
      modal({ settings: { dailyBudgetUsd: 5, autoSettleAfterDays: 3 } }),
    );
    const select = m.query("[data-theme-setting]") as HTMLSelectElement;
    assert.ok(select, "theme select must render");
    assert.equal(select.value, "dark");
    m.unmount();
  });

  it("puts the agents-panel default on General and saves the pick (#767)", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          agentsPanelDefault: "closed",
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            agentsPanelDefault: "open",
          } as AppSettings;
        },
      }),
    );
    const select = m.query("[data-agents-panel-default]") as HTMLSelectElement;
    assert.ok(select, "agents panel select must render on General");
    assert.equal(select.value, "closed");
    await m.change(select, "open");
    assert.deepEqual(patches, [{ agentsPanelDefault: "open" }]);
    m.unmount();
  });

  it("defaults the agents panel control to closed when the setting is absent", async () => {
    const m = await mount(
      modal({ settings: { dailyBudgetUsd: 5, autoSettleAfterDays: 3 } }),
    );
    const select = m.query("[data-agents-panel-default]") as HTMLSelectElement;
    assert.ok(select, "agents panel select must render");
    assert.equal(select.value, "closed");
    m.unmount();
  });

  it("puts Remember last agents-panel state on General and saves (#769)", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          agentsPanelDefault: "closed",
          agentsPanelRememberLast: false,
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            agentsPanelDefault: "closed",
            agentsPanelRememberLast: true,
          } as AppSettings;
        },
      }),
    );
    const checkbox = m.query(
      "[data-agents-panel-remember-last]",
    ) as HTMLInputElement;
    assert.ok(checkbox, "remember-last checkbox must render on General");
    assert.equal(checkbox.checked, false);
    await m.click(checkbox);
    assert.deepEqual(patches, [{ agentsPanelRememberLast: true }]);
    m.unmount();
  });

  it("defaults Remember last to off when the setting is absent", async () => {
    const m = await mount(
      modal({ settings: { dailyBudgetUsd: 5, autoSettleAfterDays: 3 } }),
    );
    const checkbox = m.query(
      "[data-agents-panel-remember-last]",
    ) as HTMLInputElement;
    assert.ok(checkbox, "remember-last checkbox must render");
    assert.equal(checkbox.checked, false);
    m.unmount();
  });
});

describe("SettingsModal agent profile permission modes (issue #177)", () => {
  const grok: ProviderInfo = {
    id: "grok",
    name: "Grok",
    available: true,
    supportsResume: true,
    models: ["grok-4"],
    modelInfo: [
      {
        id: "grok-4",
        label: "Grok 4",
        description: "xAI",
        vendor: "xAI",
      },
    ],
    efforts: [],
    permissionModes: ["plan", "bypassPermissions"],
  };

  it("opens a leftover Grok Ask first profile on Full access, not the first listed mode", async () => {
    const m = await mount(
      modal({
        initialPane: "agents",
        providers: [grok],
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          agentProfiles: [
            {
              id: "p1",
              name: "Grok leftover",
              provider: "grok",
              model: "grok-4",
              reasoningEffort: null,
              permissionMode: "default",
            },
          ],
        } as AppSettings,
      }),
    );
    const edit = Array.from(m.queryAll("button")).find(
      (b) => (b.textContent || "").trim() === "Edit",
    );
    assert.ok(edit, "Edit must open the leftover profile");
    await m.click(edit);
    const select = m.query("#profile-permission") as HTMLSelectElement | null;
    assert.ok(select, "permission select");
    assert.equal(select.value, "bypassPermissions");
    assert.deepEqual(
      Array.from(select.options).map((o) => o.textContent),
      ["Plan mode", "Full access"],
    );
    m.unmount();
  });

  it("a new profile on a Grok-only catalogue starts on Full access", async () => {
    const m = await mount(
      modal({
        initialPane: "agents",
        providers: [grok],
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          agentProfiles: [],
        } as AppSettings,
      }),
    );
    const add = m.query("[data-add-profile]");
    assert.ok(add, "Add profile");
    await m.click(add);
    const select = m.query("#profile-permission") as HTMLSelectElement | null;
    assert.ok(select);
    assert.equal(select.value, "bypassPermissions");
    m.unmount();
  });
});

describe("SettingsModal default orchestrator profile (#725)", () => {
  const scout = {
    id: "p-scout",
    name: "Cheap scout",
    provider: "kimi",
    model: "kimi-code/kimi-for-coding-highspeed",
    reasoningEffort: null,
    permissionMode: "default" as const,
  };

  it("shows a disabled default field until a profile exists", async () => {
    const m = await mount(
      modal({ initialPane: "agents", providers: [KIMI] }),
    );
    const select = m.query(
      "[data-orch-default-profile]",
    ) as HTMLSelectElement | null;
    assert.ok(select, "default orchestrator field");
    assert.equal(select.disabled, true);
    assert.ok(
      m.text().includes("Add a profile above"),
      `empty copy, got: ${m.text()}`,
    );
    m.unmount();
  });

  it("pins a saved profile as the default orchestrator", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "agents",
        providers: [KIMI],
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          agentProfiles: [scout],
          defaultOrchestratorProfileId: null,
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            agentProfiles: [scout],
            defaultOrchestratorProfileId:
              patch.defaultOrchestratorProfileId ?? null,
          } as AppSettings;
        },
      }),
    );
    const select = m.query(
      "[data-orch-default-profile]",
    ) as HTMLSelectElement | null;
    assert.ok(select, "default orchestrator field");
    assert.equal(select.value, "");
    await m.change(select, "p-scout");
    assert.equal(patches.length, 1);
    assert.equal(patches[0].defaultOrchestratorProfileId, "p-scout");
    m.unmount();
  });

  it("clears the default when its profile is deleted", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "agents",
        providers: [KIMI],
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          agentProfiles: [scout],
          defaultOrchestratorProfileId: "p-scout",
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return {
            dailyBudgetUsd: null,
            autoSettleAfterDays: 3,
            agentProfiles: patch.agentProfiles ?? [scout],
            defaultOrchestratorProfileId:
              patch.defaultOrchestratorProfileId === undefined
                ? "p-scout"
                : patch.defaultOrchestratorProfileId,
          } as AppSettings;
        },
      }),
    );
    const del = Array.from(m.queryAll("button")).find(
      (b) => (b.textContent || "").trim() === "Delete",
    );
    assert.ok(del, "Delete");
    await m.click(del);
    assert.equal(patches.length, 1);
    assert.deepEqual(patches[0].agentProfiles, []);
    assert.equal(patches[0].defaultOrchestratorProfileId, null);
    m.unmount();
  });
});

describe("SettingsModal governance (#262)", () => {
  const scout = {
    id: "p-scout",
    name: "Cheap scout",
    provider: "kimi",
    model: "kimi-code/kimi-for-coding-highspeed",
    reasoningEffort: null,
    permissionMode: "default" as const,
  };

  it("saves a bash deny row on the profile policy", async () => {
    const patches: Partial<AppSettings>[] = [];
    const settings = {
      dailyBudgetUsd: null,
      autoSettleAfterDays: 3,
      agentProfiles: [scout],
    } as AppSettings;
    const m = await mount(
      modal({
        initialPane: "agents",
        providers: [KIMI],
        settings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return { ...settings, ...patch };
        },
      }),
    );
    const edit = Array.from(m.queryAll("button")).find(
      (b) => (b.textContent || "").trim() === "Edit",
    );
    await m.click(edit!);
    await m.click(m.query('[data-policy-add="bash"]'));
    await m.click(m.query('[data-policy-add="tool"]')); // left empty: dropped
    const bash = m.query('[data-policy-list="bash"] [data-policy-rule]')!;
    await m.type(bash.querySelector("input"), "  npm publish ");
    await m.change(bash.querySelector("select"), "deny");
    await m.click(m.byText("Update"));
    assert.equal(patches.length, 1);
    assert.deepEqual(patches[0].agentProfiles?.[0]?.policy, {
      defaultAction: "ask",
      rules: [{ kind: "bash", match: "npm publish", action: "deny" }],
    });
    m.unmount();
  });

  it("saves a default budget cap on the profile (#286)", async () => {
    const patches: Partial<AppSettings>[] = [];
    const settings = {
      dailyBudgetUsd: null,
      autoSettleAfterDays: 3,
      agentProfiles: [scout],
    } as AppSettings;
    const m = await mount(
      modal({
        initialPane: "agents",
        providers: [KIMI],
        settings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return { ...settings, ...patch };
        },
      }),
    );
    const edit = Array.from(m.queryAll("button")).find(
      (b) => (b.textContent || "").trim() === "Edit",
    );
    await m.click(edit!);
    await m.type(m.query('[data-profile-budget] [data-budget-field="turns"]'), "25");
    await m.click(m.byText("Update"));
    assert.equal(patches.length, 1);
    assert.deepEqual(patches[0].agentProfiles?.[0]?.budget, { turns: 25 });
    m.unmount();
  });

  it("omits policy when there are no rules and the default is Ask", async () => {
    const patches: Partial<AppSettings>[] = [];
    const settings = {
      dailyBudgetUsd: null,
      autoSettleAfterDays: 3,
      agentProfiles: [scout],
    } as AppSettings;
    const m = await mount(
      modal({
        initialPane: "agents",
        providers: [KIMI],
        settings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return { ...settings, ...patch };
        },
      }),
    );
    const edit = Array.from(m.queryAll("button")).find(
      (b) => (b.textContent || "").trim() === "Edit",
    );
    await m.click(edit!);
    await m.click(m.byText("Update"));
    assert.equal(patches.length, 1);
    assert.equal("policy" in patches[0].agentProfiles![0]!, false);
    m.unmount();
  });

  it("Advanced lists audit rows and verifies the chain", async () => {
    const fake = createFakeCoder();
    fake.api.governance.listAudit = async () => [
      {
        v: 1,
        seq: 7,
        ts: Date.UTC(2026, 9, 16, 9, 0),
        threadId: "abcdef12-3456",
        profileId: "p-scout",
        provider: "claude",
        toolName: "Bash",
        actionHash: "h",
        declared: { tool: "Bash", command: "npm publish", path: null, hosts: [] },
        executed: null,
        decision: "deny",
        layer: "profile.deny",
        rule: "bash:npm publish",
        reason: "Profile denies npm publish",
      },
    ];
    fake.api.governance.verifyAudit = async () => ({
      ok: false,
      seq: 7,
      reason: "hmac mismatch",
    });
    const shell = await mount(<div />);
    installFakeCoder(fake);
    shell.unmount();
    try {
      const m = await mount(modal({ initialPane: "advanced" }));
      await m.flush();
      const row = m.query('[data-audit-row="7"]');
      assert.ok(row, `audit row, got: ${m.text()}`);
      assert.match(row.textContent || "", /abcdef12 · Bash · deny · profile\.deny/);
      await m.click(m.query("[data-audit-verify]"));
      await m.flush();
      assert.equal(
        m.query("[data-audit-verdict]")?.textContent,
        "Chain broken at #7: hmac mismatch",
      );
      m.unmount();
    } finally {
      delete (window as unknown as { coder?: unknown }).coder;
    }
  });
});

describe("SettingsModal diagnostics export (#1723)", () => {
  async function withFake(fake: ReturnType<typeof createFakeCoder>, body: () => Promise<void>) {
    const shell = await mount(<div />);
    installFakeCoder(fake);
    shell.unmount();
    try {
      await body();
    } finally {
      delete (window as unknown as { coder?: unknown }).coder;
    }
  }

  it("previews the file list, then saves through the dialog", async () => {
    const fake = createFakeCoder();
    await withFake(fake, async () => {
      const m = await mount(modal({ initialPane: "advanced" }));
      await m.flush();
      assert.equal(m.query("[data-diagnostics-files]"), null);
      await m.click(m.query("[data-diagnostics-export]"));
      await m.flush();
      const list = m.query("[data-diagnostics-files]")?.textContent || "";
      for (const f of ["app.json", "providers.json", "settings.redacted.json", "errors.json", "secrets-status.json"]) {
        assert.ok(list.includes(f), `preview lists ${f}, got: ${list}`);
      }
      assert.equal(fake.calls.some((c) => c.channel === "app.exportDiagnostics"), false);
      await m.click(m.query("[data-diagnostics-save]"));
      await m.flush();
      assert.equal(fake.calls.filter((c) => c.channel === "app.exportDiagnostics").length, 1);
      assert.equal(
        m.query("[data-diagnostics-result]")?.textContent,
        "Saved to /tmp/solenta-diagnostics.zip",
      );
      assert.equal(m.query("[data-diagnostics-files]"), null);
      m.unmount();
    });
  });

  it("keeps the preview open when the save dialog is cancelled", async () => {
    const fake = createFakeCoder();
    fake.api.app.exportDiagnostics = async () => null;
    await withFake(fake, async () => {
      const m = await mount(modal({ initialPane: "advanced" }));
      await m.flush();
      await m.click(m.query("[data-diagnostics-export]"));
      await m.flush();
      await m.click(m.query("[data-diagnostics-save]"));
      await m.flush();
      assert.ok(m.query("[data-diagnostics-files]"));
      assert.equal(m.query("[data-diagnostics-result]"), null);
      m.unmount();
    });
  });

  it("shows the error when the export fails", async () => {
    const fake = createFakeCoder();
    fake.api.app.exportDiagnostics = async () => {
      throw new Error("disk full");
    };
    await withFake(fake, async () => {
      const m = await mount(modal({ initialPane: "advanced" }));
      await m.flush();
      await m.click(m.query("[data-diagnostics-export]"));
      await m.flush();
      await m.click(m.query("[data-diagnostics-save]"));
      await m.flush();
      assert.equal(m.query("[data-diagnostics-result]")?.textContent, "disk full");
      m.unmount();
    });
  });
});

describe("SettingsModal focus trap", () => {
  it("opening the dialog moves focus inside; Tab stays inside; Escape restores", async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button
            type="button"
            data-trap-opener=""
            onClick={() => setOpen(true)}
          >
            Open settings
          </button>
          <SettingsModal
            open={open}
            onClose={() => setOpen(false)}
            settings={{ dailyBudgetUsd: 5, autoSettleAfterDays: 3 }}
            status={status()}
            onSaveSettings={async (patch) => ({
              dailyBudgetUsd: patch.dailyBudgetUsd ?? null,
              autoSettleAfterDays:
                patch.autoSettleAfterDays === undefined
                  ? 3
                  : patch.autoSettleAfterDays,
            })}
          />
        </>
      );
    }
    const m = await mount(<Harness />);
    const opener = m.query("[data-trap-opener]") as HTMLElement;
    opener.focus();
    await m.click(opener);
    const dialog = m.query("[data-settings]") as HTMLElement | null;
    assert.ok(dialog, "settings dialog");
    assert.ok(
      dialog.contains(document.activeElement),
      "opening the dialog must move focus inside it",
    );
    assert.notEqual(document.activeElement, opener);

    await m.pressFocused("Tab");
    const first = document.activeElement as HTMLElement;
    assert.ok(dialog.contains(first), "Tab stays inside");
    assert.notEqual(first, dialog, "Tab moves to a focusable inside the dialog");
    await m.pressFocused("Tab");
    const second = document.activeElement as HTMLElement;
    assert.ok(dialog.contains(second), "second Tab stays inside");
    assert.notEqual(second, first);

    await m.pressFocused("Escape");
    assert.equal(m.query("[data-settings]"), null);
    assert.equal(document.activeElement, opener, "Escape restores the opener");
    m.unmount();
  });
});

describe("SettingsModal integrations", () => {
  afterEach(() => {
    if (typeof window !== "undefined") delete (window as unknown as { coder?: unknown }).coder;
  });

  it("shows the MCP URL and mints a pairing with copy-ready JSON", async () => {
    const created: unknown[] = [];
    (await mount(<div />)).unmount();
    (window as unknown as { coder: { pairing: unknown } }).coder = {
      pairing: {
        list: async () => ({
          pairings: [],
          server: {
            running: true,
            port: 7422,
            url: "http://127.0.0.1:7422/mcp",
            publicUrl: "https://mac.tail1.ts.net:8443/mcp",
            publicEnabled: true,
            funnel: {
              installed: true,
              loggedIn: true,
              host: "mac.tail1.ts.net",
              serving: true,
              url: "https://mac.tail1.ts.net:8443",
            },
          },
        }),
        create: async (input: unknown) => {
          created.push(input);
          return {
            pairing: {
              id: "pair-1",
              name: "Claude Desktop",
              tokenPrefix: "abcd1234",
              capabilities: ["read", "launch"],
              projectIds: null,
              expiresAt: Date.now() + 86400000,
              createdAt: Date.now(),
              lastUsedAt: null,
              revokedAt: null,
              requireApproval: true,
              managedWorktree: true,
              launchesPerHour: 30,
              readsPerMinute: 120,
            },
            token: "tokentoken",
            url: "http://127.0.0.1:7422/mcp",
            claudeDesktopJson: '{"mcpServers":{"solenta":{}}}',
            pairingPrompt: "Connect to Solenta",
            acpJson: '{"agent_servers":{"Solenta":{}}}',
          };
        },
        revoke: async () => ({}),
      },
    };
    const m = await mount(modal({ initialPane: "integrations" }));
    await m.flush();
    assert.ok(
      m.text().includes("Listening at http://127.0.0.1:7422/mcp"),
      `expected server url, got: ${m.text()}`,
    );
    await m.click(m.query("[data-pairing-create]") as HTMLElement);
    await m.flush();
    assert.equal(created.length, 1);
    assert.ok(m.query("[data-pairing-reveal]"), "token reveal");
    assert.ok(
      m.text().includes("tokentoken"),
      `expected token once, got: ${m.text()}`,
    );
    assert.ok(m.query("[data-copy-mcp-url]"), "copy MCP URL");
    assert.ok(m.query("[data-copy-claude-json]"), "copy JSON");
    assert.ok(m.query("[data-copy-pairing-prompt]"), "copy prompt");
    assert.ok(m.query("[data-copy-acp-json]"), "copy editor ACP config (#272)");
    assert.ok(m.query("[data-mcp-public-url]"), "public URL");
    assert.ok(m.query("[data-copy-mcp-public-url]"), "copy public URL");
    assert.match(m.text(), /Tailscale Funnel/);
    assert.match(m.text(), /public internet/);
    m.unmount();
  });
});

function proj(over: Partial<ProjectInfo> = {}): ProjectInfo {
  return {
    id: "p1",
    slug: "acme/one",
    name: "one",
    path: "/tmp/one",
    ...over,
  } as ProjectInfo;
}

const DOCTOR_REPORT: AgentConfigDoctorReport = {
  projectId: "p1",
  files: [
    {
      path: "AGENTS.md",
      bytes: 120,
      score: 42,
      grade: "D",
      axes: [],
      issues: [],
      recommendations: [],
    },
  ],
  score: 42,
  grade: "D",
  memory: {
    considered: 3,
    covered: 1,
    missing: [
      { id: "c1", type: "convention", title: "Fail closed on worktrees" },
    ],
  },
  issues: [],
  recommendations: [],
};

// Moved from test/environmentCards.test.tsx "display prefs card (#779)".
describe("SettingsModal Display group (moved from Environment)", () => {
  afterEach(() => {
    setDivergenceCardEnabled(false);
    setRunDurationEnabled(false);
    setPasteCardsEnabled(true);
    setComposerVimEnabled(false);
    setComposerSpellcheckEnabled(true);
    setUsageLimitsStripEnabled(false);
    setChatWidth("default");
    setHighContrastEnabled(false);
    document.documentElement.removeAttribute("data-contrast");
  });

  it("offers spellcheck in the composer on by default (#1801)", async () => {
    setComposerSpellcheckEnabled(true);
    const m = await mount(modal());
    const card = m.query("[data-display-prefs]");
    assert.ok(card, "Display group on General");
    const box = card.querySelector(
      "[data-composer-spellcheck-pref]",
    ) as HTMLInputElement | null;
    assert.ok(box, "spellcheck checkbox");
    assert.equal(box.checked, true);
    assert.match(card.textContent || "", /Spellcheck in the composer/);
    m.unmount();
  });

  it("turns spellcheck in the composer off from the Display group", async () => {
    setComposerSpellcheckEnabled(true);
    const m = await mount(modal());
    const box = m.query("[data-composer-spellcheck-pref]") as HTMLInputElement;
    await m.click(box);
    assert.equal(box.checked, false);
    assert.equal(window.localStorage.getItem("coder.composerSpellcheck"), "off");
    m.unmount();
  });

  it("offers vim motions off by default", async () => {
    setComposerVimEnabled(false);
    const m = await mount(modal());
    const card = m.query("[data-display-prefs]");
    assert.ok(card, "Display group on General");
    const box = card.querySelector(
      "[data-composer-vim-pref]",
    ) as HTMLInputElement | null;
    assert.ok(box, "vim motions checkbox");
    assert.equal(box.checked, false);
    assert.equal(window.localStorage.getItem("coder.composerVim"), "off");
    assert.match(card.textContent || "", /Vim motions in the composer/);
    m.unmount();
  });

  it("turns on Enter-to-send from the Display group", async () => {
    const m = await mount(modal());
    const box = m.query("[data-enter-sends-pref]") as HTMLInputElement;
    assert.equal(box.checked, false, "off by default");
    await m.click(box);
    assert.equal(window.localStorage.getItem("coder.enterSends"), "on");
    m.unmount();
    setEnterSendsEnabled(false);
  });

  it("turns the pref on from the Display group", async () => {
    setComposerVimEnabled(false);
    const m = await mount(modal());
    const box = m.query("[data-composer-vim-pref]") as HTMLInputElement;
    await m.click(box);
    assert.equal(box.checked, true);
    assert.equal(window.localStorage.getItem("coder.composerVim"), "on");
    m.unmount();
  });

  it("toggles the same uiPrefs keys the Environment card used", async () => {
    setDivergenceCardEnabled(false);
    setRunDurationEnabled(false);
    setPasteCardsEnabled(true);
    const m = await mount(modal());
    await m.click(m.query("[data-divergence-pref]"));
    await m.click(m.query("[data-run-duration-pref]"));
    await m.click(m.query("[data-paste-cards-pref]"));
    assert.equal(getDivergenceCardEnabled(), true);
    assert.equal(getPasteCardsEnabled(), false);
    assert.equal(window.localStorage.getItem("coder.divergenceCard"), "on");
    assert.equal(window.localStorage.getItem("coder.runDuration"), "on");
    assert.equal(window.localStorage.getItem("coder.pasteCards"), "off");
    m.unmount();
  });

  it("offers the usage limits strip off by default (#1755)", async () => {
    setUsageLimitsStripEnabled(false);
    const m = await mount(modal());
    const card = m.query("[data-display-prefs]");
    assert.ok(card, "Display group on General");
    const box = card.querySelector(
      "[data-usage-limits-strip-pref]",
    ) as HTMLInputElement | null;
    assert.ok(box, "usage limits strip checkbox");
    assert.equal(box.checked, false);
    assert.match(card.textContent || "", /Show usage limits in thread/);
    await m.click(box);
    assert.equal(box.checked, true);
    assert.equal(getUsageLimitsStripEnabled(), true);
    assert.equal(window.localStorage.getItem("coder.usageLimitsStrip"), "on");
    m.unmount();
  });

  it("offers wrap long lines in code blocks off by default (#1782)", async () => {
    setWrapCodeBlocksEnabled(false);
    const m = await mount(modal());
    const card = m.query("[data-display-prefs]");
    assert.ok(card, "Display group on General");
    const box = card.querySelector(
      "[data-wrap-code-pref]",
    ) as HTMLInputElement | null;
    assert.ok(box, "wrap code blocks checkbox");
    assert.equal(box.checked, false);
    assert.match(card.textContent || "", /Wrap long lines in code blocks/);
    await m.click(box);
    assert.equal(box.checked, true);
    assert.equal(getWrapCodeBlocksEnabled(), true);
    assert.equal(window.localStorage.getItem("coder.wrapCodeBlocks"), "on");
    m.unmount();
  });

  it("offers start diff files collapsed off by default (#1787)", async () => {
    setDiffFilesCollapsed(false);
    const m = await mount(modal());
    const card = m.query("[data-display-prefs]");
    assert.ok(card, "Display group on General");
    const box = card.querySelector(
      "[data-diff-files-collapsed-pref]",
    ) as HTMLInputElement | null;
    assert.ok(box, "diff files collapsed checkbox");
    assert.equal(box.checked, false);
    assert.match(card.textContent || "", /Start diff files collapsed/);
    await m.click(box);
    assert.equal(box.checked, true);
    assert.equal(getDiffFilesCollapsed(), true);
    assert.equal(window.localStorage.getItem("coder.diffFilesCollapsed"), "on");
    m.unmount();
  });

  it("offers Increase contrast off by default, sets data-contrast and persists (#1797)", async () => {
    setHighContrastEnabled(false);
    document.documentElement.removeAttribute("data-contrast");
    const m = await mount(modal());
    const card = m.query("[data-display-prefs]");
    assert.ok(card, "Display group on General");
    const box = card.querySelector(
      "[data-high-contrast-pref]",
    ) as HTMLInputElement | null;
    assert.ok(box, "increase contrast checkbox");
    assert.equal(box.checked, false);
    assert.equal(document.documentElement.getAttribute("data-contrast"), null);
    assert.match(card.textContent || "", /Increase contrast/);

    await m.click(box);
    assert.equal(box.checked, true);
    assert.equal(getHighContrastEnabled(), true);
    assert.equal(window.localStorage.getItem("coder.highContrast"), "on");
    assert.equal(document.documentElement.getAttribute("data-contrast"), "high");

    await m.click(box);
    assert.equal(document.documentElement.getAttribute("data-contrast"), null);
    m.unmount();
  });

  it("offers a Chat width select, Default/Wide/Full, defaulting to Default (#1767)", async () => {
    setChatWidth("default");
    const m = await mount(modal());
    const card = m.query("[data-display-prefs]");
    assert.ok(card, "Display group on General");
    const select = card.querySelector(
      "[data-chat-width-pref]",
    ) as HTMLSelectElement | null;
    assert.ok(select, "chat width select");
    assert.equal(select.value, "default");
    assert.deepEqual(
      Array.from(select.options).map((o) => o.value),
      ["default", "wide", "full"],
    );
    assert.match(card.textContent || "", /Chat width/);
    await m.change(select, "wide");
    assert.equal(getChatWidth(), "wide");
    assert.equal(window.localStorage.getItem("coder.chatWidth"), "wide");
    m.unmount();
  });

  it("offers a Sidebar preview select, None/1/2/3 lines, defaulting to 1 line (#1802)", async () => {
    setSidebarPreview("1");
    const m = await mount(modal());
    const card = m.query("[data-display-prefs]");
    assert.ok(card, "Display group on General");
    const select = card.querySelector(
      "[data-sidebar-preview-pref]",
    ) as HTMLSelectElement | null;
    assert.ok(select, "sidebar preview select");
    assert.equal(select.value, "1");
    assert.deepEqual(
      Array.from(select.options).map((o) => o.value),
      ["none", "1", "2", "3"],
    );
    assert.match(card.textContent || "", /Sidebar preview/);
    await m.change(select, "2");
    assert.equal(getSidebarPreview(), "2");
    assert.equal(window.localStorage.getItem("coder.sidebarPreview"), "2");
    m.unmount();
  });
});

// The opt-in half of mergeQueueChips "opts into Spotlight per repo" moved here.
describe("SettingsModal Spotlight (moved from the Lanes card)", () => {
  it("defaults to the selected thread's project and toggles through setSpotlight", async () => {
    const calls: Array<{ projectId: string; enabled: boolean }> = [];
    const m = await mount(
      modal({
        initialPane: "git",
        projects: [proj(), proj({ id: "p2", name: "two", path: "/tmp/two" })],
        currentProjectId: "p2",
        onSetSpotlight: async (input) => {
          calls.push(input);
          return { spotlight: input.enabled };
        },
      }),
    );
    const picker = m.query(
      '[data-project-picker="spotlight-project"]',
    ) as HTMLSelectElement;
    assert.ok(picker, "Spotlight has a project picker");
    assert.equal(picker.value, "p2");
    const box = m.query("[data-lane-spotlight]") as HTMLInputElement;
    assert.equal(box.checked, false);
    await m.click(box);
    assert.deepEqual(calls, [{ projectId: "p2", enabled: true }]);
    assert.equal(
      (m.query("[data-lane-spotlight]") as HTMLInputElement).checked,
      true,
    );
    await m.change(picker, "p1");
    await m.click(m.query("[data-lane-spotlight]"));
    assert.deepEqual(calls[1], { projectId: "p1", enabled: true });
  });

  it("shows the saved flag and leaves remote projects out", async () => {
    const m = await mount(
      modal({
        initialPane: "git",
        projects: [
          proj({ id: "r1", name: "remote", remoteHost: "dev@box" }),
          proj({ spotlight: true }),
        ],
        onSetSpotlight: async (input) => ({ spotlight: input.enabled }),
      }),
    );
    const picker = m.query(
      '[data-project-picker="spotlight-project"]',
    ) as HTMLSelectElement;
    assert.deepEqual(
      [...picker.options].map((o) => o.value),
      ["p1"],
      "lanes are local-only",
    );
    assert.equal(
      (m.query("[data-lane-spotlight]") as HTMLInputElement).checked,
      true,
      "opt-in is checked when the project flag is on",
    );
  });

  it("is absent without a setter", async () => {
    const m = await mount(modal({ initialPane: "git", projects: [proj()] }));
    assert.equal(m.query("[data-spotlight-settings]"), null);
  });
});

describe("SettingsModal Project tools (moved from the Memory tab)", () => {
  it("defaults to the selected thread's project, under the server status", async () => {
    const linted: string[] = [];
    const m = await mount(
      modal({
        initialPane: "memory",
        status: status({ memory: { entries: 12 } }),
        projects: [proj(), proj({ id: "p2", name: "two", path: "/tmp/two" })],
        currentProjectId: "p2",
        projectTools: {
          lintAgentConfig: async (input) => {
            linted.push(input.projectId);
            return { ...DOCTOR_REPORT, projectId: input.projectId };
          },
          loadCodeMap: async (input) => ({
            projectId: input.projectId,
            updatedAt: Date.now(),
            fileCount: 0,
            symbolCount: 0,
            modules: [],
            dependencies: [],
          }),
        },
      }),
    );
    const tools = m.query("[data-project-tools]");
    assert.ok(tools, "Project tools section on the Memory pane");
    assert.match(tools.textContent ?? "", /Project tools/);
    assert.ok(m.text().includes("12 entries"), "server status still renders");
    const pane = m.query('[data-settings-pane="memory"]')!;
    assert.ok(
      pane.textContent!.indexOf("12 entries") <
        pane.textContent!.indexOf("Project tools"),
      "server status stays at the top of the pane",
    );
    const picker = m.query(
      '[data-project-picker="project-tools-project"]',
    ) as HTMLSelectElement;
    assert.equal(picker.value, "p2");
    assert.ok(tools.querySelector("[data-code-map]"), "code map moved here");
    await m.click(m.query("[data-config-doctor] summary"));
    assert.deepEqual(linted, ["p2"]);
    await m.change(picker, "p1");
    assert.equal(linted.at(-1), "p1", "doctor follows the picked project");
  });

  it("falls back to the first project when no thread is selected", async () => {
    const m = await mount(
      modal({
        initialPane: "memory",
        projects: [proj(), proj({ id: "p2", name: "two", path: "/tmp/two" })],
        projectTools: { lintAgentConfig: async () => DOCTOR_REPORT },
      }),
    );
    assert.equal(
      (
        m.query(
          '[data-project-picker="project-tools-project"]',
        ) as HTMLSelectElement
      ).value,
      "p1",
    );
  });

  it("is absent without projects or tools", async () => {
    const none = await mount(modal({ initialPane: "memory" }));
    assert.equal(none.query("[data-project-tools]"), null);
    none.unmount();
    const noTools = await mount(
      modal({ initialPane: "memory", projects: [proj()] }),
    );
    assert.equal(noTools.query("[data-project-tools]"), null);
  });
});

function skillsApi(calls: string[]): Omit<SkillsManagerProps, "projectPath"> {
  const unused = async (): Promise<never> => {
    throw new Error("unused");
  };
  return {
    listMcpServers: async () => {
      calls.push("mcp");
      return [];
    },
    saveMcpServer: unused,
    removeMcpServer: async () => {},
    setMcpEnabled: unused,
    listMcpCatalog: async () => [],
    pickMcpImport: async () => null,
    previewMcpImport: unused,
    installMcpImport: async () => ({ installed: [] }),
    discardMcpImport: async () => {},
    listSkills: async (input) => {
      calls.push(`skills:${input?.projectPath ?? ""}`);
      return [];
    },
    addSkill: async (input) => ({ name: input.name, installedIn: [] }),
    listSkillCatalog: async () => {
      calls.push("catalog");
      return [];
    },
    pickSkillImport: async () => null,
    previewSkillImport: unused,
    installSkillImport: async () => ({ installed: [], plugins: [] }),
    discardSkillImport: async () => {},
    detectHarnessSources: async () => {
      calls.push("harness");
      return [];
    },
    previewHarnessImport: unused,
    installHarnessImport: async () => ({
      skills: [],
      commands: [],
      mcp: [],
      memories: [],
      instructions: [],
      settings: null,
      plugins: [],
    }),
    discardHarnessImport: async () => {},
  };
}

describe("SettingsModal Skills & MCP pane (moved from the Skills tab)", () => {
  it("renders catalog, MCP servers, import and Add skill, scoped to the current project", async () => {
    const calls: string[] = [];
    const m = await mount(
      modal({
        initialPane: "skills",
        projects: [proj(), proj({ id: "p2", name: "two", path: "/tmp/two" })],
        currentProjectId: "p2",
        skills: skillsApi(calls),
      }),
    );
    assert.equal(
      m.query("[data-settings-pane]")?.getAttribute("data-settings-pane"),
      "skills",
    );
    assert.equal(
      m.query('[data-settings-nav="skills"]')?.textContent?.trim(),
      "Skills & MCP",
    );
    assert.ok(m.query("[data-skills-manager]"));
    assert.ok(m.query('[data-skill-section="curated"]'), "Browse catalog");
    assert.ok(m.query('section[aria-label="MCP servers"]'), "MCP servers");
    assert.ok(m.query("[data-harness-import]"), "Import from other tools");
    assert.ok(m.query('[data-skill-section="add"]'), "Add skill");
    assert.equal(m.query("[data-skill]"), null, "the installed list stays in the tab");
    assert.ok(calls.includes("catalog") && calls.includes("mcp"));
    assert.ok(calls.includes("harness"));
    assert.ok(calls.includes("skills:/tmp/two"), "uses the current project path");
  });

  it("is found by Find a setting", async () => {
    const m = await mount(modal({ skills: skillsApi([]) }));
    await m.type(m.query("[data-settings-search]"), "mcp server");
    assert.ok(m.query('[data-settings-nav="skills"]'));
  });
});

describe("SettingsModal Providers pane (#1714, sign-in #1501)", () => {
  afterEach(() => unmountAll());

  const CLAUDE: ProviderInfo = { ...KIMI, id: "claude", name: "Claude Code", auth: "signedIn" };
  const CODEX: ProviderInfo = { ...KIMI, id: "codex", name: "Codex", auth: "signedOut" };
  const GROK: ProviderInfo = { ...KIMI, id: "grok", name: "Grok", auth: "unknown" };
  const MUSE: ProviderInfo = { ...KIMI, id: "muse", name: "Muse", available: false };

  function withSignIn(
    onSignIn: (id: string, opts?: { install?: boolean; logout?: boolean }) => Promise<void>,
    onRefresh = () => {},
  ) {
    return cloneElement(
      modal({ initialPane: "providers", providers: [CLAUDE, CODEX, GROK, MUSE] }),
      { onProviderSignIn: onSignIn, onRefreshProviders: onRefresh },
    );
  }
  const group = (m: Awaited<ReturnType<typeof mount>>, id: string) =>
    m.queryAll(`[data-provider-group="${id}"] [data-provider-row]`).map((r) => r.getAttribute("data-provider-row"));

  it("re-probes on open and groups providers by state", async () => {
    let refreshes = 0;
    const m = await mount(withSignIn(async () => {}, () => refreshes++));
    assert.equal(refreshes, 1, "opening Providers re-lists providers");
    assert.ok(m.query('[data-settings-nav="providers"]'));
    assert.deepEqual(group(m, "configured"), ["claude", "grok"]);
    assert.deepEqual(group(m, "available"), ["codex", "muse"]);
    assert.equal(m.query("[data-provider-count]")?.textContent, "2 configured · 2 available");
    const hint = (id: string) => m.query(`[data-provider-row="${id}"] [data-auth-state]`)?.textContent;
    assert.equal(hint("claude"), "Configured");
    assert.equal(hint("codex"), "Sign in");
    assert.equal(hint("muse"), "Not installed");
  });

  it("searches by name or id, and collapses a group", async () => {
    const m = await mount(withSignIn(async () => {}));
    await m.type(m.query("[data-provider-search]"), "codex");
    assert.deepEqual(m.queryAll("[data-provider-row]").map((r) => r.getAttribute("data-provider-row")), ["codex"]);
    await m.type(m.query("[data-provider-search]"), "");
    await m.click(m.query('[data-provider-group="configured"] button[aria-expanded]'));
    assert.equal(
      (m.query('[data-provider-group="configured"] [hidden]') as HTMLElement | null) != null,
      true,
    );
  });

  it("detail: Sign in hands the provider id to the app, Back returns", async () => {
    const calls: string[] = [];
    const m = await mount(withSignIn(async (id) => void calls.push(id)));
    await m.click(m.query('[data-provider-row="codex"]'));
    assert.equal(m.query("[data-provider-badge]")?.textContent, "Not configured");
    await m.click(m.query('[data-provider-signin="codex"]'));
    assert.deepEqual(calls, ["codex"]);
    await m.click(m.query("[data-provider-back]"));
    assert.ok(m.query("[data-providers-list]"));
  });

  it("detail: signed in shows the account and Sign out types the logout command", async () => {
    const calls: Array<[string, unknown]> = [];
    const m = await mount(
      cloneElement(
        modal({
          initialPane: "providers",
          providers: [{ ...CLAUDE, account: { email: "dev@example.com", plan: "max" } }],
        }),
        { onProviderSignIn: async (id: string, opts?: unknown) => void calls.push([id, opts]) },
      ),
    );
    await m.click(m.query('[data-provider-row="claude"]'));
    assert.match(m.text(), /Signed in via claude/);
    assert.match(m.text(), /Signed in as dev@example\.com · Max/);
    await m.click(m.query("[data-provider-signout]"));
    assert.deepEqual(calls, [["claude", { logout: true }]]);
  });

  it("detail: a missing CLI offers Install", async () => {
    const calls: Array<[string, unknown]> = [];
    const m = await mount(
      cloneElement(
        modal({ initialPane: "providers", providers: [{ ...CODEX, available: false, auth: undefined }] }),
        { onProviderSignIn: async (id: string, opts?: unknown) => void calls.push([id, opts]) },
      ),
    );
    await m.click(m.query('[data-provider-row="codex"]'));
    await m.click(m.query('[data-provider-install="codex"]'));
    assert.deepEqual(calls, [["codex", { install: true }]]);
  });

  it("a failed Sign in shows the error", async () => {
    const m = await mount(
      withSignIn(async () => {
        throw new Error("No sign-in command for codex");
      }),
    );
    await m.click(m.query('[data-provider-row="codex"]'));
    await m.click(m.query('[data-provider-signin="codex"]'));
    assert.ok(m.text().includes("No sign-in command for codex"), m.text());
  });
});

describe("SettingsModal Providers › API keys and models (#1714)", () => {
  afterEach(() => unmountAll());

  const CODEX: ProviderInfo = { ...KIMI, id: "codex", name: "Codex", auth: "signedOut" };
  const CLAUDE: ProviderInfo = {
    ...KIMI,
    id: "claude",
    name: "Claude Code",
    auth: "signedOut",
    models: ["opus", "sonnet"],
    modelInfo: [
      { id: "opus", label: "Opus", description: "Best", vendor: "Anthropic", contextTokens: 1_000_000, efforts: ["low", "high"] },
      { id: "sonnet", label: "Sonnet", description: "Fast", vendor: "Anthropic", inputModalities: ["text", "image"] },
    ],
  };
  const blur = (el: Element | null) =>
    act(async () => {
      el!.dispatchEvent(new el!.ownerDocument.defaultView!.FocusEvent("focusout", { bubbles: true }));
    });

  function saving(initial: Partial<AppSettings>) {
    const saved: Array<Partial<AppSettings>> = [];
    let current = { providerInstances: [], ...initial } as Partial<AppSettings> as AppSettings;
    return {
      saved,
      onSaveSettings: async (patch: Partial<AppSettings>) => {
        saved.push(patch);
        current = { ...current, ...patch };
        return current;
      },
    };
  }

  it("a typed key saves on blur into the base provider's own instance env", async () => {
    const s = saving({});
    const m = await mount(modal({ initialPane: "providers", providers: [CODEX], settings: { providerInstances: [] } as Partial<AppSettings> as AppSettings, onSaveSettings: s.onSaveSettings }));
    await m.click(m.query('[data-provider-row="codex"]'));
    assert.equal(m.query('[data-provider-field="OPENAI_API_KEY"]'), null, "collapsed until asked");
    await m.click(m.query("[data-use-api-key]"));
    const input = m.query('[data-provider-field="OPENAI_API_KEY"]') as HTMLInputElement;
    assert.equal(input.type, "password");
    assert.ok(m.query("[data-key-link]")?.getAttribute("href")?.includes("platform.openai.com"));
    await m.type(input, " sk-test ");
    await blur(input);
    assert.deepEqual(s.saved.at(-1), {
      providerInstances: [
        { id: "codex", name: "Codex", provider: "codex", configDir: null, env: { OPENAI_API_KEY: "sk-test" } },
      ],
    });
    await m.click(m.query("[data-secret-toggle]"));
    assert.equal((m.query('[data-provider-field="OPENAI_API_KEY"]') as HTMLInputElement).type, "text");
  });

  it("Disconnect drops the key and the empty overlay", async () => {
    const overlay = { id: "claude", name: "Claude Code", provider: "claude", configDir: null, env: { ANTHROPIC_API_KEY: "sk-ant", ANTHROPIC_BASE_URL: "https://proxy" } };
    const s = saving({ providerInstances: [overlay] });
    const m = await mount(modal({ initialPane: "providers", providers: [CLAUDE], settings: { providerInstances: [overlay] } as Partial<AppSettings> as AppSettings, onSaveSettings: s.onSaveSettings }));
    assert.equal(m.query('[data-provider-row="claude"] [data-auth-state]')?.textContent, "Configured", "a key configures it");
    await m.click(m.query('[data-provider-row="claude"]'));
    assert.equal((m.query('[data-provider-field="ANTHROPIC_BASE_URL"]') as HTMLInputElement).value, "https://proxy");
    await m.click(m.query("[data-provider-disconnect]"));
    assert.deepEqual(s.saved.at(-1), { providerInstances: [] });
  });

  it("models: capability marks, favourite persists, custom id adds, copy id", async () => {
    const s = saving({});
    const m = await mount(modal({ initialPane: "providers", providers: [CLAUDE], settings: { providerInstances: [], providerModels: {} } as Partial<AppSettings> as AppSettings, onSaveSettings: s.onSaveSettings }));
    await m.click(m.query('[data-provider-row="claude"]'));
    const opus = m.query('[data-model-row="opus"]');
    assert.match(opus?.textContent ?? "", /1M/);
    assert.ok(opus?.querySelector('[aria-label^="Reasoning effort"]'));
    assert.ok(m.query('[data-model-row="sonnet"] [aria-label="Image input"]'));
    await m.click(m.query('[data-model-fav="sonnet"]'));
    assert.deepEqual(s.saved.at(-1), { providerModels: { claude: { favorites: ["sonnet"], custom: [] } } });
    await m.click(m.query("[data-model-add]"));
    await m.type(m.query("[data-model-add-input]"), "claude-next");
    await m.click(m.queryAll("[data-models] button").find((b) => b.textContent === "Add"));
    // The modal's settings prop is fixed here, so each save starts from it.
    assert.deepEqual(s.saved.at(-1), { providerModels: { claude: { favorites: [], custom: ["claude-next"] } } });
    await m.type(m.query("[data-models-search]"), "son");
    assert.deepEqual(m.queryAll("[data-model-row]").map((r) => r.getAttribute("data-model-row")), ["sonnet"]);
  });

  it("models: installed Claude refreshes without an API key, and saved-key refresh still works", async () => {
    const fake = createFakeCoder({ fetchedModels: [{ id: "claude-live", label: "Live", contextTokens: 200000 }] });
    const shell = await mount(<div />);
    installFakeCoder(fake);
    shell.unmount();
    const m = await mount(modal({ initialPane: "providers", providers: [CLAUDE], settings: { providerInstances: [] } as Partial<AppSettings> as AppSettings }));
    await m.click(m.query('[data-provider-row="claude"]'));
    await m.click(m.query("[data-models-refresh]"));
    await m.flush();
    assert.ok(m.query('[data-model-row="claude-live"]'), "CLI-only Claude login can refresh models");
    assert.equal(m.query("[data-models-error]"), null);
    unmountAll();

    const overlay = { id: "claude", name: "Claude Code", provider: "claude", configDir: null, env: { ANTHROPIC_API_KEY: "k" } };
    const m2 = await mount(modal({ initialPane: "providers", providers: [CLAUDE], settings: { providerInstances: [overlay] } as Partial<AppSettings> as AppSettings }));
    await m2.click(m2.query('[data-provider-row="claude"]'));
    await m2.click(m2.query("[data-models-refresh]"));
    await m2.flush();
    assert.ok(m2.query('[data-model-row="claude-live"]'), m2.text());
    assert.equal(m2.query('[data-model-row="opus"]'), null, "live replaces the catalog");
    assert.deepEqual(
      fake.calls.filter((c) => c.channel === "providers.fetchModels").map((c) => c.args[0]),
      [{ provider: "claude" }, { provider: "claude" }],
      "the renderer names the account; main owns its authentication",
    );
  });

  it("models: changing the same account's configuration clears live overrides and ignores its pending old reply", async () => {
    const fake = createFakeCoder({ fetchedModels: [{ id: "old-gateway-model", label: "Old" }] });
    const shell = await mount(<div />);
    installFakeCoder(fake);
    shell.unmount();
    const settings = { providerInstances: [] } as Partial<AppSettings> as AppSettings;
    const m = await mount(modal({ initialPane: "providers", providers: [CLAUDE], settings }));
    await m.click(m.query('[data-provider-row="claude"]'));
    await m.click(m.query("[data-models-refresh]"));
    assert.ok(m.query('[data-model-row="old-gateway-model"]'));
    let finishOld!: (rows: Array<{ id: string; label: string }>) => void;
    fake.api.providers.fetchModels = () => new Promise((resolve) => { finishOld = resolve; });
    await m.click(m.query("[data-models-refresh]"));
    const changed = { ...settings, providerInstances: [{ id: "claude", name: "Claude Code", provider: "claude", configDir: null, env: { ANTHROPIC_BASE_URL: "https://new.invalid" } }] };
    await m.rerender(modal({ initialPane: "providers", providers: [CLAUDE], settings: changed }));
    assert.equal(m.query('[data-model-row="old-gateway-model"]'), null, "already displayed old configuration is cleared");
    await inAct(() => finishOld([{ id: "stale-reply", label: "Stale" }]));
    assert.equal(m.query('[data-model-row="stale-reply"]'), null);
    fake.api.providers.fetchModels = async () => [{ id: "new-gateway-model", label: "New" }];
    await m.click(m.query("[data-models-refresh]"));
    assert.ok(m.query('[data-model-row="new-gateway-model"]'));
    m.unmount();
  });

  it("models: saved favourites sort first", async () => {
    const m = await mount(modal({ initialPane: "providers", providers: [CLAUDE], settings: { providerInstances: [], providerModels: { claude: { favorites: ["sonnet"], custom: [] } } } as Partial<AppSettings> as AppSettings }));
    await m.click(m.query('[data-provider-row="claude"]'));
    assert.deepEqual(m.queryAll("[data-model-row]").map((r) => r.getAttribute("data-model-row")), ["sonnet", "opus"]);
    assert.equal(m.query('[data-model-fav="sonnet"]')?.getAttribute("aria-pressed"), "true");
  });

  describe("Local models (#1717)", () => {
    const OLLAMA_UP: LocalModelServer = {
      kind: "ollama",
      url: "http://127.0.0.1:11434",
      baseUrl: "http://127.0.0.1:11434/v1",
      running: true,
      models: [
        { id: "qwen3-coder:30b", label: "qwen3-coder:30b", contextTokens: 262144 },
        { id: "llama3.2:3b", label: "llama3.2:3b", contextTokens: 8192 },
      ],
    };
    const LM_DOWN: LocalModelServer = { kind: "lmstudio", url: "http://127.0.0.1:1234", baseUrl: "http://127.0.0.1:1234/v1", running: false, models: [] };
    const OPENCODE: ProviderInfo = { ...KIMI, id: "opencode", name: "OpenCode" };

    async function mountLocal(settings: Partial<AppSettings>, onSaveSettings?: (p: Partial<AppSettings>) => Promise<AppSettings>, servers = [OLLAMA_UP, LM_DOWN]) {
      const fake = createFakeCoder({ localServers: servers });
      const shell = await mount(<div />);
      installFakeCoder(fake);
      shell.unmount();
      const m = await mount(modal({ initialPane: "providers", providers: [OPENCODE, { ...OPENCODE, id: "opencode:ollama", name: "Ollama", baseProvider: "opencode", instanceId: "ollama" }], settings: settings as AppSettings, ...(onSaveSettings ? { onSaveSettings } : {}) }));
      await m.flush();
      return { m, fake };
    }

    it("lists Ollama and LM Studio under Local with their state", async () => {
      const { m } = await mountLocal({ providerInstances: [] });
      const state = (k: string) => m.query(`[data-provider-group="local"] [data-local-row="${k}"] [data-local-state]`)?.textContent;
      assert.equal(state("ollama"), "Running (2 models)");
      assert.equal(state("lmstudio"), "Not running");
    });

    it("Use with Solenta saves an opencode instance for the checked models", async () => {
      const s = saving({});
      const { m } = await mountLocal({ providerInstances: [] }, s.onSaveSettings);
      await m.click(m.query('[data-local-row="ollama"]'));
      assert.ok(m.query("[data-local-detail=ollama]"));
      assert.ok(m.query('[data-local-model="llama3.2:3b"] [data-context-warning]'), "8K warns");
      assert.equal(m.query('[data-local-model="qwen3-coder:30b"] [data-context-warning]'), null, "256K does not");
      assert.match(m.query("[data-local-context-hint]")?.textContent ?? "", /OLLAMA_CONTEXT_LENGTH/);
      await m.click(m.query('[data-local-model="llama3.2:3b"] input'));
      await m.click(m.query("[data-local-use]"));
      // Same shape electron/test/local-models.test.js turns into opencode config.
      assert.deepEqual(s.saved.at(-1), {
        providerInstances: [
          {
            id: "ollama",
            name: "Ollama",
            provider: "opencode",
            configDir: null,
            env: {},
            openaiCompatible: {
              baseUrl: "http://127.0.0.1:11434/v1",
              modelsUrl: null,
              models: ["qwen3-coder:30b"],
              defaultModel: "qwen3-coder:30b",
              headers: {},
            },
          },
        ],
      });
    });

    it("an existing instance is updated in place and hidden from Custom", async () => {
      const prev = { id: "ollama", name: "Ollama", provider: "opencode", configDir: null, env: {}, openaiCompatible: { baseUrl: "http://10.0.0.5:11434/v1", modelsUrl: null, models: ["llama3.2:3b"], defaultModel: "llama3.2:3b", headers: {} } };
      const s = saving({ providerInstances: [prev] as ProviderInstance[] });
      const { m, fake } = await mountLocal({ providerInstances: [prev] as ProviderInstance[] }, s.onSaveSettings);
      assert.deepEqual(fake.calls.find((c) => c.channel === "providers.detectLocal")?.args[0], { ollamaUrl: "http://10.0.0.5:11434/v1", lmstudioUrl: null }, "probes the saved host");
      assert.equal(m.query('[data-provider-row="opencode:ollama"]'), null, "listed under Local, not Custom");
      await m.click(m.query('[data-local-row="ollama"]'));
      assert.equal((m.query('[data-local-model="llama3.2:3b"] input') as HTMLInputElement).checked, true);
      assert.equal((m.query('[data-local-model="qwen3-coder:30b"] input') as HTMLInputElement).checked, false);
      assert.equal(m.query("[data-local-use]")?.textContent, "Update models");
      await m.click(m.query('[data-local-model="qwen3-coder:30b"] input'));
      await m.click(m.query("[data-local-use]"));
      const saved = s.saved.at(-1)?.providerInstances ?? [];
      assert.equal(saved.length, 1);
      assert.deepEqual(saved[0]?.openaiCompatible?.models, ["qwen3-coder:30b", "llama3.2:3b"]);
      assert.equal(saved[0]?.openaiCompatible?.defaultModel, "llama3.2:3b", "keeps the default");
    });

    it("not running shows setup steps, and Check probes a custom host", async () => {
      const { m, fake } = await mountLocal({ providerInstances: [] });
      await m.click(m.query('[data-local-row="lmstudio"]'));
      assert.match(m.query("[data-local-setup=lmstudio]")?.textContent ?? "", /Start server/);
      assert.equal(m.query("[data-local-use]"), null);
      await m.type(m.query("[data-local-url]"), "http://192.168.1.9:1234");
      await m.click(m.query("[data-local-check]"));
      assert.deepEqual(fake.calls.filter((c) => c.channel === "providers.detectLocal").at(-1)?.args[0], { ollamaUrl: null, lmstudioUrl: "http://192.168.1.9:1234" });
    });
  });

  it("Environment keeps arbitrary rows beside the typed fields", async () => {
    const overlay = { id: "claude", name: "Claude Code", provider: "claude", configDir: null, env: { ANTHROPIC_API_KEY: "k", HTTPS_PROXY: "http://p" } };
    const s = saving({ providerInstances: [overlay] });
    const m = await mount(modal({ initialPane: "providers", providers: [CLAUDE], settings: { providerInstances: [overlay] } as Partial<AppSettings> as AppSettings, onSaveSettings: s.onSaveSettings }));
    await m.click(m.query('[data-provider-row="claude"]'));
    await m.click(m.query("[data-provider-env] button[aria-expanded]"));
    assert.equal(m.queryAll("[data-provider-env-row]").length, 1, "typed keys are not repeated");
    await m.type(m.query('[data-provider-env-row] input[aria-label="Variable name"]'), "NO_PROXY");
    await m.click(m.query("[data-provider-env-save]"));
    assert.deepEqual(s.saved.at(-1)?.providerInstances?.[0]?.env, { ANTHROPIC_API_KEY: "k", NO_PROXY: "http://p" });
  });
});

describe("SettingsModal Providers › add and custom providers (#453, #458, #1714)", () => {
  afterEach(() => unmountAll());

  const CLAUDE: ProviderInfo = { ...KIMI, id: "claude", name: "Claude Code", auth: "signedIn" };
  const OPENCODE: ProviderInfo = { ...KIMI, id: "opencode", name: "OpenCode", auth: "unknown" };
  const WORK: ProviderInfo = {
    ...CLAUDE,
    id: "claude:w1",
    name: "Claude Code (work)",
    auth: "signedOut",
    baseProvider: "claude",
    instanceId: "w1",
  };
  const INSTANCE = {
    id: "w1",
    name: "work",
    provider: "claude",
    configDir: "~/.claude-work",
    env: { ANTHROPIC_BASE_URL: "https://router.example" },
    extraArgs: [],
  };
  function recorder() {
    const saved: Array<Partial<AppSettings>> = [];
    return {
      saved,
      onSaveSettings: async (patch: Partial<AppSettings>) => {
        saved.push(patch);
        return patch as AppSettings;
      },
    };
  }

  it("adds an OpenAI-compatible provider run through opencode", async () => {
    const r = recorder();
    const m = await mount(modal({ initialPane: "providers", providers: [CLAUDE, OPENCODE], settings: { providerInstances: [] } as Partial<AppSettings> as AppSettings, onSaveSettings: r.onSaveSettings }));
    await m.click(m.query("[data-add-provider]"));
    assert.ok(m.query("[data-compat-form]"), "OpenAI-compatible is the default kind");
    assert.equal((m.query("[data-compat-save]") as HTMLButtonElement).disabled, true);
    await m.type(m.query("#compat-name"), "My Gateway");
    await m.type(m.query("#compat-base"), "https://gw.example/v1");
    await m.type(m.query("#compat-models"), "llama-4, qwen-3");
    await m.change(m.query("#compat-default"), "qwen-3");
    await m.type(m.query("#compat-key"), "sk-gw");
    await m.click(m.query("[data-compat-add-header]"));
    await m.type(m.query('[data-compat-header] input[aria-label="Header name"]'), "X-Team");
    await m.type(m.query('[data-compat-header] input[aria-label="Value of X-Team"]'), "core");
    await m.click(m.query("[data-compat-save]"));
    assert.deepEqual(r.saved.at(-1), {
      providerInstances: [
        {
          id: "my-gateway",
          name: "My Gateway",
          provider: "opencode",
          configDir: null,
          env: { SOLENTA_OPENAI_COMPAT_API_KEY: "sk-gw" },
          openaiCompatible: {
            baseUrl: "https://gw.example/v1",
            modelsUrl: null,
            models: ["llama-4", "qwen-3"],
            defaultModel: "qwen-3",
            headers: { "X-Team": "core" },
          },
        },
      ],
    });
  });

  it("adds an instance with a config folder and env", async () => {
    const r = recorder();
    const m = await mount(modal({ initialPane: "providers", providers: [CLAUDE], settings: { providerInstances: [] } as Partial<AppSettings> as AppSettings, onSaveSettings: r.onSaveSettings }));
    await m.click(m.query("[data-add-provider]"));
    await m.click(m.query('[data-add-kind="instance"]'));
    await m.type(m.query("#instance-name"), "work");
    await m.type(m.query("#instance-dir"), "~/.claude-work");
    await m.click(m.query("[data-instance-add-env]"));
    await m.type(m.query('[data-instance-env-row] input[aria-label="Variable name"]'), "ANTHROPIC_BASE_URL");
    const value = m.query('[data-instance-env-row] input[type="password"]');
    assert.ok(value, "env values are masked");
    await m.type(value, "https://router.example");
    await m.click(m.queryAll("[data-instance-form] button").find((b) => b.textContent === "Add"));
    const list = r.saved.at(-1)?.providerInstances;
    assert.equal(list?.length, 1);
    assert.match(list![0]!.id, /^[0-9a-f]{8}$/);
    assert.deepEqual({ ...list![0], id: "x" }, { ...INSTANCE, id: "x" });
  });

  it("isolated CLI home (#1808): checking it disables and drops the config folder", async () => {
    const r = recorder();
    const m = await mount(modal({ initialPane: "providers", providers: [CLAUDE], settings: { providerInstances: [] } as Partial<AppSettings> as AppSettings, onSaveSettings: r.onSaveSettings }));
    await m.click(m.query("[data-add-provider]"));
    await m.click(m.query('[data-add-kind="instance"]'));
    await m.type(m.query("#instance-name"), "work");
    await m.type(m.query("#instance-dir"), "~/.claude-work");
    const toggle = m.query("[data-instance-isolated-home]") as HTMLInputElement;
    assert.ok(toggle, "separate CLI home checkbox");
    await m.click(toggle);
    assert.equal((m.query("#instance-dir") as HTMLInputElement).disabled, true);
    assert.ok(m.text().includes("You sign in again for this instance"));
    await m.click(m.queryAll("[data-instance-form] button").find((b) => b.textContent === "Add"));
    const saved = r.saved.at(-1)?.providerInstances?.[0];
    assert.equal(saved?.isolatedHome, true);
    assert.equal(saved?.configDir, null, "the typed folder is dropped in favour of the computed home");
  });

  it("isolated CLI home (#1808): the instance row shows it instead of a folder path", async () => {
    const ISO_INSTANCE = { ...INSTANCE, id: "w2", configDir: null, isolatedHome: true };
    const WORK_ISO: ProviderInfo = { ...WORK, id: "claude:w2", instanceId: "w2" };
    const m = await mount(
      modal({
        initialPane: "providers",
        providers: [CLAUDE, WORK_ISO],
        settings: { providerInstances: [ISO_INSTANCE] } as Partial<AppSettings> as AppSettings,
      }),
    );
    await m.click(m.query('[data-provider-row="claude:w2"]'));
    assert.match(m.text(), /Separate CLI home/);
    await m.click(m.query('[data-instance-edit="w2"]'));
    assert.equal((m.query("[data-instance-isolated-home]") as HTMLInputElement).checked, true);
    assert.equal((m.query("#instance-dir") as HTMLInputElement).disabled, true);
  });

  it("extra launch arguments (#1780): quoted argv parses, denylisted flags show a validation message", async () => {
    const r = recorder();
    const m = await mount(modal({ initialPane: "providers", providers: [CLAUDE], settings: { providerInstances: [] } as Partial<AppSettings> as AppSettings, onSaveSettings: r.onSaveSettings }));
    await m.click(m.query("[data-add-provider]"));
    await m.click(m.query('[data-add-kind="instance"]'));
    await m.type(m.query("#instance-name"), "work");
    await m.type(m.query("#instance-extra-args"), `--add-dir "../shared dir"`);
    await m.click(m.queryAll("[data-instance-form] button").find((b) => b.textContent === "Add"));
    const list = r.saved.at(-1)?.providerInstances;
    assert.deepEqual(list?.[0]?.extraArgs, ["--add-dir", "../shared dir"]);

    // The denylist itself is enforced server-side (electron/providerInstances.js);
    // the renderer surfaces whatever message the save round-trip returns.
    const denied = modal({
      initialPane: "providers",
      providers: [CLAUDE],
      settings: { providerInstances: [] } as Partial<AppSettings> as AppSettings,
      onSaveSettings: async () => {
        throw new Error('"--resume" is controlled by Solenta and cannot be set as an extra launch argument');
      },
    });
    const m2 = await mount(denied);
    await m2.click(m2.query("[data-add-provider]"));
    await m2.click(m2.query('[data-add-kind="instance"]'));
    await m2.type(m2.query("#instance-name"), "work");
    await m2.type(m2.query("#instance-extra-args"), "--resume s1");
    await m2.click(m2.queryAll("[data-instance-form] button").find((b) => b.textContent === "Add"));
    assert.match(
      m2.query("[role=\"alert\"]")?.textContent ?? "",
      /controlled by Solenta/,
    );
    m2.unmount();
  });

  it("an instance row signs in under its ref, and edits or deletes", async () => {
    const r = recorder();
    const signIns: string[] = [];
    const m = await mount(
      cloneElement(
        modal({ initialPane: "providers", providers: [CLAUDE, WORK], settings: { providerInstances: [INSTANCE] } as Partial<AppSettings> as AppSettings, onSaveSettings: r.onSaveSettings }),
        { onProviderSignIn: async (id: string) => void signIns.push(id) },
      ),
    );
    await m.click(m.query('[data-provider-row="claude:w1"]'));
    assert.equal(m.query("[data-provider-badge]")?.textContent, "Not configured");
    await m.click(m.query('[data-provider-signin="claude:w1"]'));
    assert.deepEqual(signIns, ["claude:w1"]);
    await m.click(m.query('[data-instance-edit="w1"]'));
    assert.equal((m.query("#instance-dir") as HTMLInputElement).value, "~/.claude-work");
    assert.equal(m.query("#instance-provider"), null, "an instance cannot move to another CLI");
    await m.click(m.queryAll("[data-instance-form] button").find((b) => b.textContent === "Cancel"));
    await m.click(m.query('[data-instance-delete="w1"]'));
    assert.deepEqual(r.saved.at(-1), { providerInstances: [] });
  });

  it("adds a custom CLI (#458): argv parsed, no config folder", async () => {
    const r = recorder();
    const m = await mount(modal({ initialPane: "providers", providers: [CLAUDE], settings: { providerInstances: [] } as Partial<AppSettings> as AppSettings, onSaveSettings: r.onSaveSettings }));
    await m.click(m.query("[data-add-provider]"));
    await m.click(m.query('[data-add-kind="generic"]'));
    assert.equal(m.query("#instance-dir"), null, "a custom CLI has no config folder");
    await m.type(m.query("#instance-name"), "Goose");
    await m.type(m.query("#instance-command"), `"/opt/my tools/goose" run -t`);
    await m.type(m.query("#instance-full-access"), "--yolo");
    await m.type(m.query("#instance-cwd"), "packages/app");
    await m.change(m.query("#instance-transcript"), "pty");
    await m.click(m.queryAll("[data-instance-form] button").find((b) => b.textContent === "Add"));
    const row = r.saved.at(-1)?.providerInstances?.[0];
    assert.deepEqual({ ...row, id: "x" }, {
      id: "x",
      name: "Goose",
      provider: "generic",
      configDir: null,
      env: {},
      extraArgs: [],
      command: ["/opt/my tools/goose", "run", "-t"],
      fullAccessArgs: ["--yolo"],
      cwd: "packages/app",
      transcript: "pty",
    });
  });

  it("a custom CLI sits under Custom, says best effort, and edits back to its argv", async () => {
    const GOOSE = {
      id: "g1",
      name: "Goose",
      provider: "generic",
      configDir: null,
      env: {},
      command: ["/opt/my tools/goose", "run", "-t"],
      fullAccessArgs: [],
    };
    const m = await mount(
      modal({
        initialPane: "providers",
        providers: [
          CLAUDE,
          { ...KIMI, id: "generic:g1", name: "Goose", baseProvider: "generic", instanceId: "g1", bestEffort: true },
        ],
        settings: { providerInstances: [GOOSE] } as Partial<AppSettings> as AppSettings,
      }),
    );
    assert.ok(m.query('[data-provider-group="custom"] [data-provider-row="generic:g1"]'));
    await m.click(m.query('[data-provider-row="generic:g1"]'));
    assert.match(m.query('[data-auth-state="bestEffort"]')?.textContent ?? "", /Best effort/);
    assert.equal(m.query("[data-models]"), null, "a custom CLI takes no model id");
    await m.click(m.query('[data-instance-edit="g1"]'));
    assert.equal(
      (m.query("#instance-command") as HTMLInputElement).value,
      JSON.stringify(GOOSE.command),
      "a path with a space round-trips through JSON form",
    );
  });

  it("Connect ChatGPT account adds a codex instance with its own CODEX_HOME and signs in", async () => {
    const r = recorder();
    const signIns: Array<[string, { name?: string } | undefined]> = [];
    const CODEX: ProviderInfo = {
      ...KIMI,
      id: "codex",
      name: "Codex",
      auth: "signedIn",
      account: { email: "dev@example.com", plan: "pro" },
    };
    const m = await mount(
      cloneElement(
        modal({ initialPane: "providers", providers: [CLAUDE, CODEX], settings: { providerInstances: [INSTANCE] } as Partial<AppSettings> as AppSettings, onSaveSettings: r.onSaveSettings }),
        {
          onProviderSignIn: async (id: string, opts?: { name?: string }) =>
            void signIns.push([id, opts]),
        },
      ),
    );
    await m.click(m.query("[data-add-provider]"));
    await m.click(m.query('[data-add-kind="instance"]'));
    await m.click(m.query("[data-connect-chatgpt]"));
    const list = r.saved.at(-1)?.providerInstances;
    assert.equal(list?.length, 2, "keeps the existing instance");
    const added = list![1]!;
    assert.deepEqual(
      { ...added, id: "x", configDir: added.configDir?.replace(added.id, "x") },
      { id: "x", name: "ChatGPT 2", provider: "codex", configDir: "~/.codex-x", env: {} },
    );
    assert.deepEqual(signIns, [[`codex:${added.id}`, { name: "Codex (ChatGPT 2)" }]]);
  });

  it("Agents keeps profiles and the pool, without the provider list", async () => {
    const m = await mount(modal({ initialPane: "agents", providers: [CLAUDE] }));
    assert.ok(m.query("[data-agent-profiles]"));
    assert.ok(m.query("[data-subagent-pool]"));
    assert.equal(m.query("[data-provider-row]"), null);
  });
});

describe("SettingsModal model prices (#1531)", () => {
  it("adds, validates, saves and clears a price override", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "spending",
        settings: {
          dailyBudgetUsd: null,
          autoSettleAfterDays: 3,
          modelPrices: { "gpt-5": { input: 1.25, output: 10 } },
        } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return { dailyBudgetUsd: null, autoSettleAfterDays: 3, ...patch } as AppSettings;
        },
      }),
    );
    const field = (row: number, key: string) =>
      m.query(`[data-model-price-row="${row}"] [data-model-price-field="${key}"]`);
    assert.equal((field(0, "model") as HTMLInputElement).value, "gpt-5");
    assert.equal((field(0, "output") as HTMLInputElement).value, "10");

    await m.click(m.query("[data-model-price-add]"));
    await m.type(field(1, "model"), "o4");
    await m.type(field(1, "input"), "-2");
    await m.type(field(1, "output"), "8");
    await m.click(m.query("[data-model-price-save]"));
    assert.match(m.query("[data-model-price-error]")?.textContent ?? "", /o4: Input price must be a non-negative/);
    assert.equal(patches.length, 0, "invalid rows never reach settings");

    await m.type(field(1, "input"), "2");
    await m.type(field(1, "cacheRead"), "0.5");
    await m.click(m.query("[data-model-price-save]"));
    assert.deepEqual(patches.at(-1), {
      modelPrices: {
        "gpt-5": { input: 1.25, output: 10 },
        o4: { input: 2, output: 8, cacheRead: 0.5 },
      },
    });

    await m.click(m.query('[data-model-price-row="0"] [data-model-price-remove]'));
    await m.click(m.query("[data-model-price-save]"));
    assert.deepEqual(patches.at(-1), {
      modelPrices: { o4: { input: 2, output: 8, cacheRead: 0.5 } },
    });
    assert.match(m.text(), /never replaced/, "hint says reported cost wins");
    m.unmount();
  });
});

describe("SettingsModal worktree location (#1531)", () => {
  it("saves a trimmed path on blur and clears to null", async () => {
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(
      modal({
        initialPane: "threads",
        settings: { dailyBudgetUsd: null, autoSettleAfterDays: 3 } as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return { dailyBudgetUsd: null, autoSettleAfterDays: 3 } as AppSettings;
        },
      }),
    );
    const input = m.query("[data-worktree-root]") as HTMLInputElement;
    assert.ok(input, "worktree location input");
    assert.equal(input.value, "");
    const blur = () =>
      act(async () => {
        input.dispatchEvent(new input.ownerDocument.defaultView!.FocusEvent("focusout", { bubbles: true }));
      });
    await blur();
    assert.equal(patches.length, 0, "unchanged empty does not save");
    await m.type(input, "  /Volumes/fast/wt ");
    await blur();
    assert.deepEqual(patches, [{ worktreeRoot: "/Volumes/fast/wt" }]);
    m.unmount();
  });
});

describe("SettingsModal privacy gateway (#295)", () => {
  it("saves the default, per-provider overrides and patterns", async () => {
    const patches: Partial<AppSettings>[] = [];
    const pg = { default: "off", providers: { codex: "strict" }, patterns: [] } as const;
    const m = await mount(
      modal({
        initialPane: "advanced",
        providers: [
          { id: "claude", name: "Claude Code" },
          { id: "codex", name: "Codex" },
        ] as ProviderInfo[],
        settings: { dailyBudgetUsd: null, autoSettleAfterDays: 3, privacyGateway: pg } as unknown as AppSettings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return { dailyBudgetUsd: null, autoSettleAfterDays: 3, ...patch } as AppSettings;
        },
      }),
    );
    const codex = m.query('[data-privacy-provider="codex"]') as HTMLSelectElement;
    assert.equal(codex.value, "strict");
    assert.match(m.query('[data-privacy-provider="claude"]')?.textContent ?? "", /Same as every provider \(Off\)/);

    await m.change(m.query("[data-privacy-default]"), "secrets");
    assert.deepEqual(patches.at(-1), { privacyGateway: { ...pg, default: "secrets" } });

    await m.change(codex, "");
    assert.deepEqual(patches.at(-1), { privacyGateway: { ...pg, providers: {} } });

    const ta = m.query("[data-privacy-patterns]") as HTMLTextAreaElement;
    await m.type(ta, "ACME-\\d+\n\n  falcon ");
    await act(async () => {
      ta.dispatchEvent(new ta.ownerDocument.defaultView!.FocusEvent("focusout", { bubbles: true }));
    });
    assert.deepEqual(patches.at(-1), { privacyGateway: { ...pg, patterns: ["ACME-\\d+", "falcon"] } });
    assert.match(m.text(), /are not filtered/, "note states what the gateway cannot see");
    m.unmount();
  });
});

describe("SettingsModal agent profile auto-approve (#1721)", () => {
  const claude: ProviderInfo = {
    id: "claude",
    name: "Claude Code",
    available: true,
    supportsResume: true,
    models: [],
    modelInfo: [],
    efforts: [],
    permissionModes: ["default", "acceptEdits", "plan", "auto", "bypassPermissions"],
  };
  const base = {
    id: "p-aa",
    name: "Builder",
    provider: "claude",
    model: null,
    reasoningEffort: null,
    permissionMode: "default" as const,
  };

  it("toggles save onto the profile with the mode they snap to", async () => {
    const patches: Partial<AppSettings>[] = [];
    const settings = {
      dailyBudgetUsd: null,
      autoSettleAfterDays: 3,
      agentProfiles: [base],
    } as AppSettings;
    const m = await mount(
      modal({
        initialPane: "agents",
        providers: [claude],
        settings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return { ...settings, ...patch };
        },
      }),
    );
    const edit = Array.from(m.queryAll("button")).find(
      (b) => (b.textContent || "").trim() === "Edit",
    );
    await m.click(edit!);
    const matrix = m.query("[data-profile-auto-approve] [data-auto-approve]");
    assert.ok(matrix, "profile form renders the matrix");
    const box = (id: string) =>
      m.query(`[data-auto-approve-toggle="${id}"]`) as HTMLInputElement;
    assert.equal(box("editAll").disabled, true);
    await m.click(box("editProject"));
    assert.equal(box("editAll").disabled, false);
    const select = m.query("#profile-permission") as HTMLSelectElement;
    assert.equal(select.value, "acceptEdits");
    await m.click(m.byText("Update"));
    const saved = patches[0].agentProfiles![0]!;
    assert.equal(saved.permissionMode, "acceptEdits");
    assert.equal(saved.autoApprove?.editProject, true);
    assert.equal(saved.autoApprove?.editAll, false);
    m.unmount();
  });

  it("a profile without toggles saves without the key", async () => {
    const patches: Partial<AppSettings>[] = [];
    const settings = {
      dailyBudgetUsd: null,
      autoSettleAfterDays: 3,
      agentProfiles: [base],
    } as AppSettings;
    const m = await mount(
      modal({
        initialPane: "agents",
        providers: [claude],
        settings,
        onSaveSettings: async (patch) => {
          patches.push(patch);
          return { ...settings, ...patch };
        },
      }),
    );
    const edit = Array.from(m.queryAll("button")).find(
      (b) => (b.textContent || "").trim() === "Edit",
    );
    await m.click(edit!);
    await m.click(m.byText("Update"));
    assert.equal("autoApprove" in patches[0].agentProfiles![0]!, false);
    m.unmount();
  });
});

describe("SettingsModal named Claude Ultracode profile", () => {
  it("keeps the separate mode when an existing named-account profile is edited", async () => {
    const provider: ProviderInfo = {
      ...KIMI, id: "claude:work", baseProvider: "claude", name: "Claude work",
      supportsUltracode: true,
      models: ["claude-opus-5"],
      modelInfo: [{ id: "claude-opus-5", label: "Opus", vendor: "Anthropic", description: "", efforts: ["low", "medium", "high", "xhigh", "max"] }],
      efforts: ["low", "medium", "high", "xhigh", "max"],
    };
    const settings = {
      dailyBudgetUsd: null, autoSettleAfterDays: 3,
      agentProfiles: [{ id: "named", name: "Work", provider: "claude:work", model: "claude-opus-5", reasoningEffort: "low", ultracode: true, permissionMode: "default" }],
    } as AppSettings;
    const patches: Partial<AppSettings>[] = [];
    const m = await mount(modal({ initialPane: "agents", providers: [provider], settings, onSaveSettings: async (patch) => { patches.push(patch); return { ...settings, ...patch }; } }));
    await m.click(Array.from(m.queryAll("button")).find((b) => b.textContent?.trim() === "Edit")!);
    const label = Array.from(m.queryAll("label")).find((el) => el.textContent?.includes("Ultracode"));
    const mode = label?.querySelector('input[type="checkbox"]') as HTMLInputElement | undefined;
    assert.ok(mode);
    assert.equal(mode.checked, true);
    await m.click(m.byText("Update"));
    assert.equal(patches[0].agentProfiles?.[0]?.ultracode, true);
    assert.equal(patches[0].agentProfiles?.[0]?.reasoningEffort, "low");
    assert.equal(patches[0].agentProfiles?.[0]?.provider, "claude:work");
    m.unmount();
  });
});

describe("SettingsModal owning computer", () => {
  it("separates computer setup from browser access and agent links, with keyboard tabs", async () => {
    const shell = await mount(<div />);
    installFakeCoder(createFakeCoder());
    shell.unmount();
    try {
      const m = await mount(modal({ initialPane: "connections" }));
      assert.equal((m.query("#connection-panel-computers") as HTMLElement).hidden, false);
      assert.equal((m.query("#connection-panel-browser") as HTMLElement).hidden, true);
      const host = m.query("[data-connection-host]") as HTMLInputElement;
      await m.type(host, "builder");
      const browser = m.query("#connection-tab-browser") as HTMLButtonElement;
      await m.click(browser);
      assert.equal((m.query("#connection-panel-computers") as HTMLElement).hidden, true);
      assert.equal((m.query("#connection-panel-browser") as HTMLElement).hidden, false);
      await inAct(() => browser.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
      assert.equal(m.query("#connection-tab-agents")?.getAttribute("aria-selected"), "true");
      await m.click(m.query("#connection-tab-computers"));
      assert.equal((m.query("[data-connection-host]") as HTMLInputElement).value, "builder", "tab switching preserves setup draft");
    } finally { delete (window as unknown as { coder?: unknown }).coder; }
  });

  it("keeps remote agent settings separate from local client panes", async () => {
    const m = await mount(<SettingsModal open initialPane="connections" onClose={() => {}}
      computer={{ label: "Build machine", remote: true, onChange: () => {} }}
      settings={{ agentProfiles: [], providerInstances: [] } as AppSettings}
      providers={[]} status={null}
      providerApi={{ providers: { detectLocal: async () => [] } } as never}
      onSaveSettings={async patch => patch as AppSettings} />);
    assert.match(m.text(), /Credentials, models and profiles belong to Build machine/);
    assert.ok(m.query('[data-settings-nav="providers"]'));
    assert.ok(m.query('[data-settings-nav="agents"]'));
    assert.equal(m.query('[data-settings-nav="connections"]'), null);
    assert.equal(m.query('[data-connections]'), null);
    assert.equal(m.query('[data-settings-nav="general"]'), null);
  });
});
