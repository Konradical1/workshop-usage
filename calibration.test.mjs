import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  existsSync,
  readFileSync,
  mkdirSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { calibrate, tally, readings } from "./calibration.mjs";
import { check, changeHooks, installPolicy, validatePolicy } from "./guard.mjs";
import { boundary } from "./report.mjs";

test("Workshop limits follow the T3 Codex profile", () => {
  const root = mkdtempSync(join(tmpdir(), "workshop-profiles-"));
  const original = { T3CODE_HOME: process.env.T3CODE_HOME, CODEX_HOME: process.env.CODEX_HOME };
  const userdata = join(root, "t3", "userdata");
  const codex = join(root, "t3-codex");
  const desktop = join(root, "desktop-codex");
  const out = join(root, "usage");
  try {
    process.env.T3CODE_HOME = join(root, "t3");
    process.env.CODEX_HOME = desktop;
    mkdirSync(userdata, { recursive: true });
    writeFileSync(
      join(userdata, "settings.json"),
      JSON.stringify({
        providerInstances: {
          codex: { config: { homePath: codex } },
          claudeAgent: { config: { homePath: join(root, "t3-claude") } },
        },
      }),
    );
    installPolicy(out, { providers: ["gpt", "claude"], models: [], caps: { gpt: 0 } });
    const hooks = join(codex, "hooks.json");
    assert.equal(existsSync(join(desktop, "hooks.json")), false);
    assert.match(readFileSync(hooks, "utf8"), /UserPromptSubmit/);
    installPolicy(out, null);
    assert.deepEqual(JSON.parse(readFileSync(hooks, "utf8")), { hooks: {} });
  } finally {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(root, { recursive: true, force: true });
  }
});

const now = Date.parse("2026-12-19T18:00:00Z"),
  end = now + 6 * 86400000,
  account = "a".repeat(20);
const host = (id, t, used, units, override = {}) => ({
  id,
  readAt: new Date(t).toISOString(),
  meters: [
    {
      account,
      key: "gpt",
      end,
      checked: t,
      used,
      units,
      tokens: Math.round(1000 * units),
      output: Math.round(50 * units),
      ...override,
    },
  ],
});
test("meter discovery includes the separate Fable subset and ignores nonweekly or unauthenticated data", () => {
  const providers = ["codex", "claudeAgent"].map((instanceId) => ({
    instanceId,
    auth: { status: "authenticated", email: "test@example.test" },
    usageLimits: {
      checkedAt: new Date(now).toISOString(),
      windows: (instanceId === "codex"
        ? ["primary"]
        : ["seven_day", "seven_day_fable", "five_hour"]
      ).map((id) => ({
        id,
        kind: id === "five_hour" ? "session" : "weekly",
        resetsAt: new Date(end).toISOString(),
        usedPercent: 4,
      })),
    },
  }));
  const a = readings({ providers }, "A", now);
  assert.deepEqual(
    a.map((x) => x.key),
    ["gpt", "claude", "fable"],
  );
  assert.equal(a[1].account, a[2].account);
  assert.ok(!JSON.stringify(a).includes("example.test"));
  providers[0].auth.status = "unauthenticated";
  assert.equal(readings({ providers }, "A", now).length, 2);
  const b = ["claude-fable-5-2", "claude-opus-5", "gpt-6.3-astra"].map(
    (model, i) => ({
      provider: i === 2 ? "codex" : "claude",
      model,
      totals: {
        uncachedInputTokens: 2,
        cacheCreationTokens: 3,
        cachedInputTokens: 7,
        outputTokens: 2,
        reasoningTokens: 1,
      },
      costUsd: i + 1,
      speedPremiumUsd: 0.25,
    }),
  );
  assert.equal(tally(b, "fable").tokens, 14);
  assert.equal(tally(b, "claude").units, 3);
  assert.equal(tally(b, "gpt").tokens, 14);
});
test("shared meters counted once, allocate by model weight and learn once per sample", () => {
  for (const key of ["gpt", "claude", "fable"]) {
    const h = {};
    const tick = (i, p, a, b) =>
      calibrate(
        h,
        [
          host("mac", now + i, p, a, { key }),
          host("pc", now + i, p, b, { key }),
        ],
        now + i,
      )[0];
    assert.equal(tick(0, 0, 0, 0).perPoint, null);
    assert.equal(tick(1, 1, 1, 3).perPoint, null);
    const view = tick(2, 2, 2, 6);
    assert.equal(view.tokensPerPoint, 4000);
    assert.equal(view.perPoint, 4);
    assert.deepEqual(
      view.shares.map((x) => x.points),
      [0.5, 1.5],
    );
    assert.equal(tick(2, 2, 2, 6).points, 2);
    assert.equal(tick(3, 10, 2, 6).points, 2);
    assert.equal(tick(4, 11, 3, 9).points, 3);
    assert.equal(tick(5, 0, 0, 0).points, 3);
    assert.deepEqual(
      tick(6, 0, 0, 0).shares.map((x) => x.points),
      [0, 0],
    );
  }
});
test("discard changes across stale, missing, reset and different-account samples", () => {
  const h = {};
  const tick = (i, p, u, override) =>
    calibrate(h, [host("mac", now + i, p, u, override)], now + i)[0];
  tick(0, 0, 0);
  assert.equal(tick(10, 3, 2, { missing: 1 }).fresh, false);
  assert.equal(tick(20, 4, 3, { end: end + 200000 }).points, 0);
  assert.equal(tick(30, 8, 7, { account: "b".repeat(20) }).points, 0);
  assert.equal(
    calibrate(h, [host("mac", now, 1, 4)], now + 1800000)[0].fresh,
    false,
  );
  assert.equal(calibrate(h, [host("mac", now, 1, 4)], end).length, 0);
});
test("New York calendar boundaries respect 23 and 25 hour days", () => {
  for (const [s, h] of [
    ["2026-03-08", 23],
    ["2026-11-01", 25],
  ]) {
    const t = Date.parse(s + "T16:00:00Z");
    assert.equal(boundary(t, true) - boundary(t, false), h * 3600000);
  }
});
test("caps, conflicts, exact models, pause, missing and stale measurements", () => {
  const p = validatePolicy({
    providers: ["claude"],
    models: ["claude-fable-5-2", "claude-opus-5"],
    caps: { claude: 20, fable: 3 },
  });
  const w = [
    { key: "claude", estimate: 12, fresh: true, checked: now, end },
    { key: "fable", estimate: 3, fresh: true, checked: now, end },
  ];
  assert.match(check(p, "gpt", "gpt-6.3-astra", w, now), /disabled/);
  assert.match(check(p, "claude", "claude-fable-5-1", w, now), /model list/);
  assert.ok(!check(p, "claude", "claude-opus-5", w, now));
  assert.match(check(p, "claude", "claude-fable-5.2", w, now), /3%/);
  assert.match(check(p, "claude", "claude-opus-5", w, now + 1800000), /fresh/);
  w[0].estimate = 20;
  assert.match(check(p, "claude", "claude-fable-5-2", w, now), /20%/);
  assert.throws(() => validatePolicy({ ...p, caps: { fable: -1 } }));
  const existing = {
    hooks: { UserPromptSubmit: [{ hooks: [{ command: "original" }] }] },
  };
  const saved = structuredClone(existing);
  changeHooks(existing, "claude", "foo", true);
  changeHooks(existing, "claude", "foo", true);
  assert.equal(existing.hooks.UserPromptSubmit.length, 2);
  assert.deepEqual(changeHooks(existing, "claude", "foo", false), saved);
});
test("bundled prompt guard blocks new turns and switches with local state only", () => {
  const home = mkdtempSync(join(tmpdir(), "workshop-guard-")),
    dir = join(home, "Workshop Usage");
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  const run = (provider, event) =>
    spawnSync(
      process.execPath,
      [resolve("build/Workshop/workshop.cjs"), "--guard", provider],
      {
        input: JSON.stringify({
          session_id: "test",
          prompt: "DO_NOT_SAVE",
          ...event,
        }),
        env,
        encoding: "utf8",
      },
    );
  try {
    mkdirSync(dir);
    writeFileSync(
      join(dir, "limits.json"),
      JSON.stringify({
        providers: ["claude", "gpt"],
        models: ["claude-opus-5", "gpt-6.3-astra"],
        caps: { gpt: 5 },
      }),
    );
    writeFileSync(
      join(dir, "weekly.json"),
      JSON.stringify([
        {
          key: "gpt",
          estimate: 6,
          fresh: true,
          checked: Date.now(),
          end: Date.now() + 86400000,
        },
      ]),
    );
    assert.equal(
      run("claude", { hook_event_name: "SessionStart", model: "claude-opus-5" })
        .status,
      0,
    );
    assert.equal(
      run("claude", { hook_event_name: "UserPromptSubmit" }).status,
      0,
    );
    assert.equal(
      run("claude", {
        hook_event_name: "PreModelSwitch",
        to_model: "claude-fable-5-2",
      }).status,
      2,
    );
    assert.equal(
      run("claude", {
        hook_event_name: "PostModelSwitch",
        to_model: "claude-fable-5-2",
      }).status,
      0,
    );
    assert.equal(
      run("claude", { hook_event_name: "UserPromptSubmit" }).status,
      2,
    );
    const blocked = run("gpt", {
      hook_event_name: "UserPromptSubmit",
      model: "gpt-6.3-astra",
    });
    assert.equal(blocked.status, 2);
    assert.match(blocked.stderr, /5%/);
    assert.ok(!blocked.stderr.includes("DO_NOT_SAVE"));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("while learning use the reported upper bound and stop on stale data", () => {
  const p = { providers: ["gpt"], models: [], caps: { gpt: 5 } };
  const meter = {
    key: "gpt",
    fresh: true,
    checked: now,
    end,
    used: 3,
    estimate: null,
  };
  assert.ok(!check(p, "gpt", "gpt-6.3-astra", [meter], now));
  assert.match(
    check(p, "gpt", "gpt-6.3-astra", [{ ...meter, used: 5 }], now),
    /still learning/,
  );
  assert.match(check(p, "gpt", "gpt-6.3-astra", [], now), /fresh/);
  const h = {};
  for (let i = 0; i < 5; i++) {
    const v = calibrate(h, [host("mac", now + i, i / 2, 2 * i)], now + i)[0];
    if (i === 4) assert.equal(v.points, 2);
  }
});

import { launchModel } from "./guard.mjs";
test("recognizes explicit Claude model when print mode omits it, refuses ambiguous names", () => {
  assert.equal(
    launchModel("claude -p --model claude-fable-5-2 --output-format json"),
    "claude-fable-5-2",
  );
  assert.equal(
    launchModel('claude.exe --model="claude-opus-5-5"'),
    "claude-opus-5-5",
  );
  assert.equal(
    launchModel("claude -p --model claude-opus-5 --model claude-fable-5"),
    null,
  );
  assert.equal(launchModel("claude -p"), null);
});

test("weekly token limits count local tokens independently of percentage learning", () => {
  const policy = validatePolicy({
    providers: ["gpt", "claude"],
    models: [],
    caps: {},
    tokenCaps: { gpt: 1000, claude: 2000, fable: 500 },
  });
  const meter = {
    key: "gpt",
    fresh: false,
    tokensFresh: true,
    tokenChecked: now,
    end,
    tokens: 999,
  };
  assert.equal(check(policy, "gpt", "gpt-6", [meter], now), undefined);
  assert.match(
    check(policy, "gpt", "gpt-6", [{ ...meter, tokens: 1000 }], now),
    /1,000 tokens/,
  );
  assert.match(
    check(policy, "gpt", "gpt-6", [{ ...meter, tokensFresh: false }], now),
    /fresh/,
  );
  assert.match(check(policy, "gpt", "gpt-6", [meter], now + 1200001), /fresh/);
  const both = [
    { ...meter, key: "claude" },
    { ...meter, key: "fable", tokens: 501 },
  ];
  assert.match(
    check(policy, "claude", "claude-fable-5-2", both, now),
    /500 tokens/,
  );
  assert.equal(check(policy, "claude", "claude-opus-5", both, now), undefined);
  both[0].tokens = 2000;
  assert.match(
    check(policy, "claude", "claude-fable-5-2", both, now),
    /2,000 tokens/,
  );
  assert.throws(() => validatePolicy({ ...policy, tokenCaps: { gpt: -1 } }));
  assert.throws(() => validatePolicy({ ...policy, tokenCaps: { gpt: 1.2 } }));
});
