import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
  existsSync,
  readdirSync,
} from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { day, shift } from "./report.mjs";

test("Eastern dates across DST and year boundaries", () => {
  assert.equal(day(Date.parse("2026-12-20T03:20:00Z")), "2026-12-19");
  assert.equal(shift("2026-01-01", -1), "2025-12-31");
  assert.equal(shift("2026-03-09", -1), "2026-03-08");
});
test("two isolated T3 hosts report separate model totals and refresh without duplicates", async () => {
  const base = mkdtempSync(join(tmpdir(), "workshop-"));
  const bundle = resolve("build/Workshop/workshop.cjs");
  const shared = join(base, "reports");
  const timestamp = new Date().toISOString();
  try {
    for (const [index, port] of [47883, 47884].entries()) {
      const name = "Test " + index,
        home = join(base, "host" + index),
        config = join(home, ".t3"),
        claude = join(home, ".claude"),
        codex = join(home, ".codex");
      const env = {
        ...process.env,
        HOME: home,
        ...(process.platform === "win32" && {
          USERPROFILE: home,
          APPDATA: join(home, "AppData", "Roaming"),
        }),
        T3CODE_HOME: config,
        T3CODE_HOST_ID: name,
        CLAUDE_CONFIG_DIR: claude,
        CODEX_HOME: codex,
      };
      const write = (path, records) =>
        writeFileSync(
          path,
          records.map((r) => JSON.stringify({ timestamp, ...r })).join("\n") +
            "\n",
        );
      const date = timestamp.slice(0, 10),
        dir = join(codex, "sessions", ...date.split("-"));
      for (const p of [
        join(config, "userdata"),
        join(claude, "projects", "test"),
        dir,
      ])
        mkdirSync(p, { recursive: true });
      writeFileSync(
        join(config, "userdata/settings.json"),
        JSON.stringify({
          environmentName: name,
          providerInstances: {
            claudeAgent: { driver: "claudeAgent", usageAccess: "allowed" },
            codex: { driver: "codex", usageAccess: "allowed" },
          },
        }),
      );
      write(join(claude, "projects/test", randomUUID() + ".jsonl"), [
        {
          type: "assistant",
          requestId: "r",
          sessionId: "s",
          message: {
            id: "msg",
            model: "claude-fable-5-2",
            usage: { input_tokens: 10, output_tokens: 40 + index },
          },
        },
      ]);
      const id = randomUUID();
      write(join(dir, "rollout-" + date + "T12-00-00-" + id + ".jsonl"), [
        { type: "session_meta", payload: { id } },
        {
          type: "turn_context",
          payload: { model: "gpt-6.3-astra", turn_id: "one" },
        },
        {
          type: "token_usage_record",
          payload: {
            response_id: "resp_1",
            usage: {
              input_tokens: 120,
              cached_input_tokens: 20,
              output_tokens: 7 + index,
            },
          },
        },
      ]);
      const child = spawn(
        "t3",
        [
          "serve",
          "--host",
          "127.0.0.1",
          "--port",
          String(port),
          "--base-dir",
          config,
        ],
        { cwd: home, env, stdio: "ignore" },
      );
      try {
        for (
          let retry = 0;
          retry < 150 &&
          !existsSync(join(config, "userdata/server-runtime.json")) &&
          child.exitCode === null;
          retry++
        )
          await delay(100);
        assert.equal(child.exitCode, null);
        for (let n = 0; n < 2; n++)
          execFileSync(
            process.execPath,
            [bundle, "--folder", shared, "--no-open"],
            { env, cwd: home, timeout: 100000 },
          );
        const reports = readdirSync(shared).map((f) =>
          JSON.parse(readFileSync(join(shared, f), "utf8")),
        );
        assert.equal(reports.length, index + 1);
        const report = reports.find((x) => x.name === name);
        assert.equal(
          report.rows.find((b) => b.provider === "claude")?.output,
          40 + index,
        );
        assert.equal(
          report.rows.find((b) => b.provider === "codex")?.output,
          7 + index,
        );
        assert.equal(
          report.rows.find((b) => b.provider === "codex")?.input,
          120,
        );
        assert.equal(JSON.stringify(report).includes(home), false);
        assert.equal(report.policy, null);
        assert.ok(Array.isArray(report.estimates));
        if (index === 1) {
          const dataDir = join(home, "Workshop Usage");
          const doc = join(dataDir, "Machine usage.html");
          const before = readdirSync(shared).map((f) =>
            readFileSync(join(shared, f), "utf8"),
          );
          const run = (...args) =>
            execFileSync(process.execPath, [bundle, "--no-open", ...args], {
              env,
              cwd: home,
              timeout: 60000,
            });
          writeFileSync(
            join(dataDir, "limits.json"),
            JSON.stringify({
              providers: ["gpt"],
              models: ["gpt-6.2-sol"],
              caps: { gpt: 20 },
            }),
          );
          run("--import-folder", shared);
          run("--auto");
          assert.match(readFileSync(doc, "utf8"), /"name":"Test 0"/);
          assert.match(readFileSync(doc, "utf8"), /"caps":\{"gpt":20\}/);
          assert.deepEqual(
            readdirSync(shared).map((f) =>
              readFileSync(join(shared, f), "utf8"),
            ),
            before,
          );
          run("--import-folder", "off");
          assert.doesNotMatch(readFileSync(doc, "utf8"), /"name":"Test 0"/);
          run("--folder", shared);
        }
        assert.ok(
          readFileSync(
            join(home, "Workshop Usage", "Machine usage.html"),
            "utf8",
          ).includes("Test 0"),
        );
        assert.ok(
          !execFileSync("t3", ["auth", "session", "list", "--json"], {
            env,
            encoding: "utf8",
          }).includes("Workshop-usage"),
        );
      } finally {
        if (child.exitCode === null) {
          const exited = once(child, "exit");
          child.kill();
          await exited;
        }
      }
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
