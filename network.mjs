import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { createInterface } from "node:readline/promises";
import { validatePolicy, configure, installPolicy } from "./guard.mjs";
import { keys } from "./calibration.mjs";

const hash = (s) => createHash("sha256").update(s).digest("hex");
const identity = /^[a-f0-9]{20}$/;
export const read = (path, def = null) =>
  existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : def;
export function write(path, data) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = path + "." + process.pid + ".tmp";
  writeFileSync(tmp, JSON.stringify(data), { mode: 0o600, flag: "wx" });
  renameSync(tmp, path);
}
const invitePath = (out) => join(out, "network", "invite.json");
export const hostDir = (out, id) => {
  if (!identity.test(id)) throw Error("Invalid device ID");
  return join(out, "network", id);
};
export function invite(out) {
  const code = randomBytes(8).toString("hex").toUpperCase();
  write(invitePath(out), {
    verifier: hash(code),
    expires: Date.now() + 900000,
  });
  return code.match(/.{4}/g).join("-");
}
export function safeString(v, n = 128) {
  if (
    typeof v !== "string" ||
    !v.length ||
    v.length > n ||
    /[\x00-\x1f\x7f-\x9f]/.test(v)
  )
    throw Error("Invalid string");
  return v;
}
function count(n) {
  if (!Number.isSafeInteger(n) || n < 0) throw Error("Invalid count");
  return n;
}
function numeric(n) {
  if (!Number.isFinite(n) || n < 0) throw Error("Invalid reading");
  return n;
}
function date(s) {
  if (typeof s !== "string" || !/^\d{4}-\d\d-\d\d$/.test(s))
    throw Error("Invalid date");
  return s;
}
function meterKey(key) {
  if (!keys.includes(key)) throw Error("Unknown meter");
  return key;
}
function provider(p) {
  if (!["codex", "claude"].includes(p)) throw Error("Unknown provider");
  return p;
}
// Reconstruct on both ends. Never transfer raw T3 responses or extra report fields.
export function usageOnly(r) {
  if (
    r.version !== 1 ||
    !identity.test(r.id) ||
    r.zone !== "America/New_York" ||
    !Number.isFinite(Date.parse(r.readAt)) ||
    Math.abs(Date.now() - Date.parse(r.readAt)) > 1200000 ||
    !Array.isArray(r.rows) ||
    r.rows.length > 12000 ||
    !Array.isArray(r.meters) ||
    r.meters.length > 3 ||
    !Array.isArray(r.sources) ||
    r.sources.length > 20 ||
    !Array.isArray(r.estimates) ||
    r.estimates.length > 3
  )
    throw Error("Invalid or stale report");
  return {
    version: 1,
    id: r.id,
    name: safeString(r.name),
    readAt: new Date(r.readAt).toISOString(),
    since: date(r.since),
    until: date(r.until),
    zone: r.zone,
    sources: r.sources.map((s) => ({
      provider: provider(s.provider),
      status: safeString(s.status, 32),
    })),
    rows: r.rows.map((b) => ({
      day: date(b.day),
      provider: provider(b.provider),
      model: safeString(b.model),
      input: count(b.input),
      output: count(b.output),
    })),
    meters: r.meters.map((m) => {
      if (!identity.test(m.account) || m.used > 100)
        throw Error("Invalid meter");
      return {
        key: meterKey(m.key),
        account: m.account,
        checked: count(m.checked),
        end: count(m.end),
        used: numeric(m.used),
        tokens: count(m.tokens),
        output: count(m.output),
        units: numeric(m.units),
        missing: count(m.missing),
        valid: m.valid === true,
      };
    }),
    estimates: r.estimates.map((v) => ({
      key: meterKey(v.key),
      checked: count(v.checked),
      end: count(v.end),
      fresh: v.fresh === true,
      estimate: v.estimate == null ? null : numeric(v.estimate),
      used: numeric(v.used),
      tokens: count(v.tokens),
      tokensFresh: v.tokensFresh === true,
      tokenChecked: count(v.tokenChecked),
    })),
    policy: r.policy == null ? null : validatePolicy(r.policy),
    revision: count(r.revision ?? 0),
  };
}
export function peers(out) {
  const root = join(out, "network");
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .filter((id) => identity.test(id))
    .flatMap((id) => {
      const dir = hostDir(out, id),
        device = read(join(dir, "device.json"));
      if (!device) return [];
      const report = read(join(dir, "report.json")),
        rule = read(join(dir, "rule.json"));
      return [{ id, name: device.name, report, rule, dir }];
    });
}
export function receiver(out, onJoin = () => {}) {
  let attempts = 0,
    reset = 0;
  return createServer(
    { requestTimeout: 15000, headersTimeout: 10000 },
    async (req, res) => {
      const reply = (status, data = {}) => {
        res.writeHead(status, {
          "content-type": "application/json",
          "cache-control": "no-store",
        });
        res.end(JSON.stringify(data));
      };
      try {
        if (req.method !== "POST" || !["/join", "/usage"].includes(req.url))
          return reply(404);
        if (
          req.headers.origin ||
          req.headers["content-type"] !== "application/json"
        )
          return reply(403);
        const isJoin = req.url === "/join",
          id = req.headers["x-workshop-id"],
          auth = req.headers.authorization;
        if (
          typeof id !== "string" ||
          !identity.test(id) ||
          !/^Bearer [a-f0-9]{64}$/.test(auth || "")
        )
          return reply(401);
        const verifier = hash(auth.slice(7)),
          dir = hostDir(out, id);
        const devicePath = join(dir, "device.json"),
          device = read(devicePath);
        if (isJoin) {
          if (Date.now() > reset) {
            attempts = 0;
            reset = Date.now() + 60000;
          }
          if (++attempts > 20) return reply(429);
        } else if (!device || device.verifier !== verifier) return reply(401);
        const pieces = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > (isJoin ? 2048 : 2000000)) return reply(413);
          pieces.push(chunk);
        }
        const data = JSON.parse(Buffer.concat(pieces).toString("utf8"));
        if (isJoin) {
          const ticket = read(invitePath(out));
          if (
            !ticket ||
            ticket.expires <= Date.now() ||
            ticket.verifier !==
              hash(safeString(data.code, 32).replace(/[- ]/g, "").toUpperCase())
          )
            return reply(401);
          const name = safeString(data.name);
          if (existsSync(devicePath)) return reply(409);
          unlinkSync(invitePath(out));
          write(devicePath, { name, verifier });
          return reply(201);
        }
        const report = usageOnly(data);
        if (report.id !== id || read(devicePath)?.verifier !== verifier)
          return reply(403);
        const path = join(dir, "report.json"),
          prev = read(path);
        if (!prev || Date.parse(prev.readAt) <= Date.parse(report.readAt)) {
          report.name = device.name;
          write(path, report);
          if (!prev || report.revision !== prev.revision) onJoin();
        }
        return reply(200, {
          rule: read(join(dir, "rule.json")),
          combined: read(join(dir, "combined.json"), []),
        });
      } catch {
        return reply(400);
      }
    },
  );
}
export function sendEstimates(dir, values) {
  if (existsSync(join(dir, "device.json")))
    write(join(dir, "combined.json"), values);
}
export function saveRule(dir, policy) {
  if (!existsSync(join(dir, "device.json")))
    throw Error("Computer is no longer paired.");
  const path = join(dir, "rule.json");
  write(path, {
    revision: (read(path)?.revision ?? 0) + 1,
    policy: policy ? validatePolicy(policy) : null,
  });
}
export async function manage(out, remote = null) {
  const devices = remote ? await remote({ op: "list" }) : peers(out);
  if (!devices.length) {
    console.log(
      "No network computers yet. Open Workshop Pair on your Mac desktop.",
    );
    return;
  }
  const term = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  let selected;
  try {
    devices.forEach((d, i) =>
      console.log(
        i + 1,
        d.name,
        d.report?.readAt || "Waiting for first report",
        d.rule && d.rule.revision !== d.report?.revision
          ? "Limits pending"
          : "",
      ),
    );
    selected =
      devices[
        Number(await term.question("Computer number (Enter cancels): ")) - 1
      ];
    if (!selected) return;
    const action = (
      await term.question(
        "Enter to edit limits, or type disconnect to remove this pairing: ",
      )
    ).trim();
    if (action === "disconnect") {
      if (
        (
          await term.question(
            "Type remove to forget this device and its cached report. Existing local caps remain until removed there: ",
          )
        ).trim() === "remove"
      ) {
        if (remote) await remote({ op: "remove", id: selected.id });
        else rmSync(selected.dir, { recursive: true, force: true });
        console.log("Pairing removed.");
      }
      return;
    }
    if (action) return;
  } finally {
    term.close();
  }
  await configure(out, {
    name: selected.name,
    current: selected.rule ? selected.rule.policy : selected.report?.policy,
    apply: (p) =>
      remote
        ? remote({ op: "rule", id: selected.id, policy: p })
        : saveRule(selected.dir, p),
  });
}
const clientPath = (out) => join(out, "reporter.json");
export async function post(client, path, body) {
  const url = new URL(client.url);
  if (
    url.protocol !== "https:" ||
    !url.hostname.endsWith(".ts.net") ||
    url.port !== "10000" ||
    url.username ||
    url.password
  )
    throw Error("Expected a private Tailscale HTTPS address.");
  let res;
  try {
    res = await fetch(url.origin + path, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: "Bearer " + client.token,
        "X-Workshop-Id": client.id,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  } catch (e) {
    throw Error(
      "Cannot reach the Mac. Check Tailscale on both computers and keep the Mac awake. " +
        (e.cause?.code || ""),
    );
  }
  if (!res.ok)
    throw Error(
      res.status === 409
        ? "Already registered. Disconnect the old entry on the Mac before pairing again."
        : res.status === 401
          ? "Pairing expired or not authorized. Create a new code on the Mac."
          : "Workshop receiver returned " + res.status,
    );
  return res.json();
}
export async function pair(out, report, url, code) {
  if (existsSync(clientPath(out)))
    throw Error(
      "Already paired. Use the existing reporter or disconnect it first.",
    );
  const client = {
    url,
    id: report.id,
    token: randomBytes(32).toString("hex"),
    revision: 0,
  };
  await post(client, "/join", { code, name: report.name });
  write(clientPath(out), client);
}
export function disconnect(out) {
  if (existsSync(clientPath(out))) unlinkSync(clientPath(out));
}
export async function sync(out, report, exchange) {
  const client = read(clientPath(out));
  if (!client || client.id !== report.id)
    throw Error("Run Join Workshop on this machine first.");
  const publish = () => {
    const payload = usageOnly({ ...report, revision: client.revision });
    return client.protocol === 2
      ? exchange(client, { op: "report", report: payload })
      : post(client, "/usage", payload);
  };
  const data = await publish();
  if (Array.isArray(data.combined) && data.combined.length <= 3)
    write(join(out, "combined.json"), data.combined);
  if (
    data.rule &&
    Number.isSafeInteger(data.rule.revision) &&
    data.rule.revision > client.revision
  ) {
    const p =
      data.rule.policy === null ? null : validatePolicy(data.rule.policy);
    installPolicy(out, p);
    client.revision = data.rule.revision;
    write(clientPath(out), client);
    report.policy = p;
    await publish();
    console.log(
      "Updated Workshop limits. Check /hooks in Codex and start a fresh session if needed.",
    );
  }
}
