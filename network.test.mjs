import { test } from "node:test";
import { once } from "node:events";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { invite, peers, saveRule, usageOnly, receiver } from "./network.mjs";

test("device pairing scopes, usage-only payloads, rules and revocation", async () => {
  const out = mkdtempSync(join(tmpdir(), "workshop-api-"));
  const server = receiver(out);
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = "http://127.0.0.1:" + server.address().port;
    const host = "a".repeat(20),
      other = "b".repeat(20),
      token = "e".repeat(64);
    const call = (path, id, data, secret = token) =>
      fetch(base + path, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-workshop-id": id,
          authorization: "Bearer " + secret,
        },
        body: JSON.stringify(data),
      });
    const report = {
      id: host,
      name: "Windows Test",
      zone: "America/New_York",
      version: 1,
      readAt: new Date().toISOString(),
      since: "2026-12-01",
      until: "2026-12-20",
      sources: [
        { provider: "codex", status: "ok", email: "private@example.org" },
      ],
      rows: [
        {
          provider: "codex",
          day: "2026-12-10",
          model: "gpt-6",
          input: 123,
          output: 17,
          project: "private",
        },
      ],
      meters: [],
      estimates: [],
      policy: null,
      prompt: "private",
      threads: ["private"],
      token: "private",
    };
    assert.equal(JSON.stringify(usageOnly(report)).includes("private"), false);
    assert.equal((await call("/usage", host, report)).status, 401);
    assert.equal((await fetch(base + "/usage")).status, 404);
    const code = invite(out);
    assert.equal(
      (await call("/join", host, { name: "Win", code: "wrong" })).status,
      401,
    );
    assert.equal(
      (await call("/join", host, { name: "Win", code })).status,
      201,
    );
    assert.equal(
      (await call("/join", other, { name: "other", code })).status,
      401,
    );
    assert.equal(
      (await call("/usage", host, report, "f".repeat(64))).status,
      401,
    );
    assert.equal(
      (await call("/usage", host, { ...report, id: other })).status,
      403,
    );
    assert.equal((await call("/usage", host, report)).status, 200);
    const saved = peers(out)[0];
    assert.equal(saved.name, "Win");
    assert.equal(JSON.stringify(saved.report).includes("private"), false);
    assert.equal(
      readFileSync(join(saved.dir, "device.json"), "utf8").includes(token),
      false,
    );
    saveRule(saved.dir, {
      providers: ["gpt"],
      models: [],
      caps: {},
      tokenCaps: { gpt: 100 },
    });
    const reply = await (await call("/usage", host, report)).json();
    assert.equal(reply.rule.policy.tokenCaps.gpt, 100);
    assert.equal(reply.rule.revision, 1);
    assert.deepEqual(Object.keys(reply).sort(), ["combined", "rule"]);
    assert.equal(
      (
        await call(
          "/join",
          other,
          { name: "other", code: invite(out) },
          "f".repeat(64),
        )
      ).status,
      201,
    );
    assert.equal(
      (await call("/usage", other, { ...report, id: other })).status,
      401,
    );
    assert.equal(
      (
        await (
          await call("/usage", other, { ...report, id: other }, "f".repeat(64))
        ).json()
      ).rule,
      null,
    );
    rmSync(saved.dir, { recursive: true });
    assert.equal((await call("/usage", host, report)).status, 401);
    const expired = invite(out);
    const ticket = join(out, "network", "invite.json");
    writeFileSync(
      ticket,
      JSON.stringify({ ...JSON.parse(readFileSync(ticket)), expires: 1 }),
    );
    assert.equal(
      (await call("/join", host, { name: "Win", code: expired })).status,
      401,
    );
  } finally {
    server.close();
    rmSync(out, { recursive: true, force: true });
  }
});
