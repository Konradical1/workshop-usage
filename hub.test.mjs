import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import {
  exchange,
  hub,
  endpoint,
  joinHub,
  createInvite,
  parseCode,
} from "./hub.mjs";
import { read, sync } from "./network.mjs";

test("code-only setup, one-time use, encrypted reporting and per-device scope", async () => {
  const root = mkdtempSync(join(tmpdir(), "workshop-hub-")),
    dir = join(root, "data"),
    local = join(root, "client");
  const controller = {
    url: "https://example.org",
    id: "controller",
    token: randomBytes(32).toString("hex"),
  };
  const app = hub(dir, controller);
  try {
    app.listen(0, "127.0.0.1");
    await once(app, "listening");
    const url = "http://127.0.0.1:" + app.address().port;
    let previous;
    const send = (c, d) =>
      exchange(c, d, async (path, options) => {
        assert.equal(path, controller.url + endpoint);
        assert.ok(
          !options.body.includes("private-name") &&
            !options.body.includes(c.token),
        );
        previous = options;
        return fetch(url + endpoint, options);
      });
    const admin = (d) => send(controller, d);
    assert.equal((await fetch(url + "/")).status, 404);
    assert.equal((await fetch(url + "/usage", { method: "POST" })).status, 404);
    assert.equal((await fetch(url + endpoint, { method: "POST" })).status, 404);
    const code = await createInvite(controller, send);
    const auth = parseCode(code.toLowerCase(), controller.url);
    assert.deepEqual(auth, parseCode(code + "@example.org"));
    assert.throws(() => parseCode(code + "@different.org", controller.url));
    assert.throws(() => parseCode("bad code", controller.url));
    const report = {
      version: 1,
      id: "a".repeat(20),
      name: "private-name",
      zone: "America/New_York",
      since: "2026-12-19",
      until: "2026-12-20",
      readAt: new Date().toISOString(),
      rows: [],
      meters: [],
      sources: [],
      estimates: [],
      policy: null,
      prompt: "not for export",
    };
    await joinHub(local, report, auth, send);
    await assert.rejects(
      joinHub(
        join(root, "second"),
        { ...report, id: "b".repeat(20) },
        auth,
        send,
      ),
    );
    const client = read(join(local, "reporter.json"));
    await assert.rejects(send(client, { op: "list" }));
    await assert.rejects(send(client, { op: "remove", id: report.id }));
    await assert.rejects(
      send(client, { op: "report", report: { ...report, id: "b".repeat(20) } }),
    );
    await sync(local, report, send);
    const replay = await fetch(url + endpoint, previous);
    assert.equal(replay.status, 401);
    const devices = await admin({ op: "list" });
    assert.equal(devices.length, 1);
    assert.equal(devices[0].report.name, report.name);
    assert.ok(!JSON.stringify(devices).includes("not for export"));
    assert.ok(!JSON.stringify(devices).includes(client.token));
    const policy = {
      providers: ["gpt"],
      caps: {},
      models: [],
      tokenCaps: { gpt: 2000 },
    };
    await admin({ op: "rule", id: report.id, policy });
    const answer = await send(client, { op: "report", report });
    assert.deepEqual(answer.rule.policy, policy);
    await admin({ op: "remove", id: report.id });
    assert.deepEqual(await admin({ op: "list" }), []);
    await assert.rejects(send(client, { op: "report", report }));
    const expired = await createInvite(controller, send);
    const path = join(dir, "pair.json");
    writeFileSync(
      path,
      JSON.stringify({ ...JSON.parse(readFileSync(path)), expires: 1 }),
    );
    await assert.rejects(
      joinHub(
        join(root, "expired"),
        report,
        parseCode(expired, controller.url),
        send,
      ),
    );
  } finally {
    app.close();
    rmSync(root, { recursive: true, force: true });
  }
});
