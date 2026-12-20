import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { hostname, homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { readings, tally } from "./calibration.mjs";
import { t3Home, t3Settings } from "./t3.mjs";
import WebSocket from "ws";

const home = t3Home();
const userdata = join(home, "userdata");
const file = (name) => join(userdata, name);
const windows = process.platform === "win32";
const locations = [join(homedir(), ".local", "bin"), join(home, "bin")];
if (windows) {
  if (process.env.APPDATA) locations.push(join(process.env.APPDATA, "npm"));
  locations.push(...(process.env.PATH ?? "").split(delimiter).filter(isAbsolute));
}
const cli = locations
  .flatMap((dir) =>
    (windows ? ["t3.exe", "t3.cmd"] : ["t3"]).map((name) => join(dir, name)),
  )
  .find((path) => existsSync(path));
function run(...args) {
  const options = {
    timeout: 10000,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  };
  if (windows && cli?.endsWith(".cmd")) {
    // Desktop, standalone, and npm installs may provide a cmd shim.
    // Pass only fixed switches and a validated opaque session id to cmd.
    if (!args.every((a) => /^[a-zA-Z0-9_.:-]+$/.test(a)))
      throw Error("Invalid CLI argument");
    return execFileSync(
      process.env.ComSpec || "cmd.exe",
      ["/d", "/c", "t3.cmd", ...args],
      { ...options, cwd: join(cli, "..") },
    );
  }
  return execFileSync(cli || "t3", args, options);
}
const zone = "America/New_York";
const dayFormat = new Intl.DateTimeFormat("sv-SE", {
  timeZone: zone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
export function day(t) {
  return dayFormat.format(t);
}
export function boundary(t, after) {
  const today = day(t);
  let lo = after ? t : t - 27 * 3600000,
    hi = after ? t + 27 * 3600000 : t;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (after ? day(mid) === today : day(mid) !== today) lo = mid;
    else hi = mid;
  }
  return hi;
}
export function shift(date, n) {
  let d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function clean(summary, id, name) {
  const rows = [];
  const sources = summary.sources.filter((s) =>
    ["claude", "codex"].includes(s.fingerprint.provider),
  );
  for (const b of summary.buckets) {
    if (!["claude", "codex"].includes(b.provider)) continue;
    const t = b.totals;
    const input =
      t.uncachedInputTokens + t.cacheCreationTokens + t.cachedInputTokens;
    if (
      !Number.isSafeInteger(input) ||
      input < 0 ||
      !Number.isSafeInteger(t.outputTokens) ||
      t.outputTokens < 0
    )
      throw Error("Unexpected usage format");
    rows.push({
      day: b.day,
      provider: b.provider,
      model: b.model,
      input,
      output: t.outputTokens,
    });
  }
  return {
    version: 1,
    id,
    name,
    readAt: summary.readAt,
    since: summary.sinceDay,
    until: summary.untilDay,
    zone: summary.timeZone,
    sources: sources.map((s) => ({
      provider: s.fingerprint.provider,
      status: s.status,
    })),
    rows,
  };
}
function query(url, token, payload, tag = "server.getUsageSummary") {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, {
      headers: { authorization: "Bearer " + token },
      handshakeTimeout: 5000,
    });
    const timer = setTimeout(() => {
      ws.terminate();
      reject(Error("Usage scan timed out. Open Usage in T3 and retry."));
    }, 90000);
    ws.on("open", () =>
      ws.send(
        JSON.stringify({
          _tag: "Request",
          id: "1",
          tag,
          payload,
          headers: [],
        }),
      ),
    );
    ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(String(raw));
        if (msg._tag === "Ping") {
          ws.send('{"_tag":"Pong"}');
          return;
        }
        if (msg._tag === "Exit" && msg.exit._tag === "Success")
          resolve(msg.exit.value);
        else
          reject(
            Error(
              "T3 could not complete its usage scan. Check Usage access and your T3 version.",
            ),
          );
      } catch {
        reject(Error("Unexpected T3 response"));
      }
      ws.close();
    });
    ws.on("error", () => reject(Error("Could not connect to local T3.")));
    ws.on("close", () => {
      clearTimeout(timer);
      reject(Error("Local T3 closed the connection."));
    });
  });
}
export async function collect() {
  if (!existsSync(file("server-runtime.json")))
    throw Error("Start T3 Code on this machine first.");
  const { origin } = JSON.parse(
    readFileSync(file("server-runtime.json"), "utf8"),
  );
  if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(origin))
    throw Error("Expected a loopback T3 server.");
  const id = readFileSync(file("environment-id"), "utf8").trim();
  if (!id) throw Error("Missing T3 environment identity.");
  const settings = t3Settings();
  const untilDay = day(Date.now());
  const url = origin.replace("http:", "ws:") + "/ws?orchestrationProtocol=2";
  const session = JSON.parse(
    run(
      "auth",
      "session",
      "issue",
      "--ttl",
      "2m",
      "--scope",
      "diagnostics:read",
      "--scope",
      "orchestration:read",
      "--label",
      "Workshop-usage",
      "--json",
    ),
  );
  try {
    const rpc = (args, tag) => query(url, session.token, args, tag);
    let config = await rpc({}, "server.getConfig").catch(() => null);
    if (
      config?.providers?.some(
        (p) =>
          ["codex", "claudeAgent"].includes(p.instanceId) &&
          p.auth?.status === "authenticated" &&
          !(Date.now() - Date.parse(p.usageLimits?.checkedAt) < 240000),
      )
    ) {
      try {
        await rpc(
          { limitsOnly: true, omitProviders: true },
          "server.refreshProviders",
        );
        config = await rpc({}, "server.getConfig");
      } catch {
        /* preserve the original timestamp if a provider is unavailable */
      }
    }
    const summary = await query(url, session.token, {
      sinceDay: shift(untilDay, -29),
      untilDay,
      timeZone: zone,
      awaitRefresh: true,
    });
    const report = clean(summary, id, settings.environmentName || hostname());
    report.meters = [];
    // The first calendar day is usually partial. Replace that day with an
    // exact RPC slice. Use the provider's checkedAt as the other boundary.
    const slices = new Map();
    for (const meter of readings(config ?? {}, id)) {
      try {
        const start = meter.end - 7 * 86400000,
          end = meter.checked;
        if (end <= start) continue;
        const iso = (t) => new Date(t).toISOString();
        const slice = async (a, b) => {
          const k = a + "-" + b;
          if (!slices.has(k)) {
            const summary = await rpc({
              sinceDay: day(a),
              untilDay: day(b - 1),
              timeZone: zone,
              resolution: "hour",
              sinceTime: iso(a),
              untilTime: iso(b),
              awaitRefresh: true,
            });
            slices.set(k, summary.buckets);
          }
          return slices.get(k);
        };
        const parts = async (a, b) => {
          const list = [];
          while (a < b) {
            const until = Math.min(b, a + 86400000);
            list.push(...(await slice(a, until)));
            a = until;
          }
          return list;
        };
        let buckets;
        if (end - start <= 86400000) buckets = await parts(start, end);
        else {
          const firstEnd = boundary(start, true);
          const lastStart = boundary(end, false);
          if (firstEnd > lastStart) buckets = await parts(start, end);
          else
            buckets = [
              ...(await parts(start, firstEnd)),
              ...summary.buckets.filter(
                (b) => b.day > day(start) && b.day < day(end),
              ),
              ...(await parts(lastStart, end)),
            ];
        }
        const source = report.sources.find(
          (s) => s.provider === (meter.key === "gpt" ? "codex" : "claude"),
        );
        report.meters.push({
          ...meter,
          ...tally(buckets, meter.key),
          valid: source?.status === "ok",
        });
      } catch {
        report.meterError = true;
      }
    }
    return report;
  } finally {
    try {
      run("auth", "session", "revoke", session.sessionId);
    } catch {
      console.error("The temporary read session will expire in two minutes.");
    }
  }
}
