import { hub, createInvite, parseCode, joinHub, exchange } from "./hub.mjs";
import {
  invite,
  receiver,
  manage,
  pair,
  sync,
  peers,
  disconnect,
  sendEstimates,
} from "./network.mjs";
import { createInterface } from "node:readline/promises";
import { dirname } from "node:path";
import { collect } from "./report.mjs";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  readdirSync,
  statSync,
  existsSync,
} from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { isAbsolute, join, resolve } from "node:path";
import { homedir } from "node:os";
import dashboard from "./dashboard.html";
import { calibrate, digest } from "./calibration.mjs";
import { runGuard, configure } from "./guard.mjs";
const out = join(homedir(), "Workshop Usage");
const appDir = dirname(process.argv[1]);
const controllerFile = join(appDir, "controller.json");
const controllerConfig = () => read(controllerFile, null);
const admin = (payload) => exchange(controllerConfig(), payload);
const ledger = join(out, "calibration.json"),
  weekly = join(out, "weekly.json");
function read(path, defaultValue) {
  return existsSync(path)
    ? JSON.parse(readFileSync(path, "utf8"))
    : defaultValue;
}
function forHost(views, host) {
  return views
    .filter((v) => v.shares.some((s) => s.host === host))
    .map(
      ({
        key,
        account,
        end,
        checked,
        used,
        points,
        tokensPerPoint,
        outputPerPoint,
        perPoint,
        shares,
        fresh,
      }) => ({
        key,
        account,
        end,
        checked,
        used,
        points,
        tokensPerPoint,
        outputPerPoint,
        perPoint,
        fresh,
        estimate: shares.find((s) => s.host === host).points,
        tokens: shares.find((s) => s.host === host).tokens,
      }),
    );
}

function save(path, content) {
  const tmp = path + "." + process.pid + ".tmp";
  writeFileSync(tmp, content, { encoding: "utf8", mode: 0o600, flag: "wx" });
  renameSync(tmp, path);
}
async function main(open) {
  const args = process.argv.slice(2);
  const controller = args.includes("--controller");
  const sshFile = join(dirname(process.argv[1]), "ssh-peer.txt");
  const sshHost =
    controller && existsSync(sshFile)
      ? readFileSync(sshFile, "utf8").trim()
      : "";
  if (sshHost && !/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(sshHost))
    throw Error("Invalid configured SSH host.");
  const sshReport = sshHost + ".workshop.json";
  const folderIndex = args.indexOf("--folder");
  if (folderIndex !== -1 && !args[folderIndex + 1])
    throw Error("Choose a folder for your machine reports.");

  const folder = folderIndex === -1 ? out : resolve(args[folderIndex + 1]);
  const current = await collect();
  current.id = digest(current.id);
  const policy = read(join(out, "limits.json"), null);
  current.policy = policy;
  if (args.includes("--json")) {
    process.stdout.write(JSON.stringify(current));
    return;
  }
  mkdirSync(out, { recursive: true, mode: 0o700 });
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const json = join(folder, current.id + ".workshop.json");

  const reports = new Map([[current.id, current]]);
  let offline = false,
    remote = null;
  if (sshHost) {
    if (folder !== out)
      throw Error("SSH reports are only pulled into your local folder.");
    try {
      const data = execFileSync(
        "ssh",
        [
          "-o",
          "BatchMode=yes",
          "-o",
          "ConnectTimeout=5",
          sshHost,
          'node "$HOME\\Workshop\\workshop.cjs" --json',
        ],
        {
          timeout: 35000,
          maxBuffer: 5000000,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      const report = JSON.parse(data);
      if (
        report.version !== 1 ||
        report.zone !== current.zone ||
        !/^([0-9a-f]{20})$/.test(report.id) ||
        !Array.isArray(report.rows) ||
        !Array.isArray(report.sources)
      )
        throw Error();
      remote = report;
      save(join(out, sshReport), JSON.stringify(report));
    } catch {
      offline = true;
      console.warn(
        "SSH peer unavailable. Using its previous snapshot when available.",
      );
    }
  }
  const importConfig = join(out, "report-folder.json");
  const importIndex = args.indexOf("--import-folder");
  if (importIndex !== -1) {
    const choice = args[importIndex + 1];
    if (
      choice !== "off" &&
      (!choice || !isAbsolute(choice) || !statSync(choice).isDirectory())
    )
      throw Error("Choose an existing folder or use off to disconnect it.");
    save(importConfig, JSON.stringify(choice === "off" ? null : choice));
  }
  // Additional folders are read-only. Never publish another machine's report.
  const folders = new Set([out, folder]);
  try {
    const extra = read(importConfig, null);
    if (typeof extra === "string" && isAbsolute(extra)) folders.add(extra);
  } catch {
    console.warn("Could not read the saved report folder.");
  }
  for (const source of folders) {
    let files;
    try {
      files = readdirSync(source, { withFileTypes: true });
    } catch {
      console.warn("Report folder unavailable. Refresh after it reconnects.");
      continue;
    }
    for (const item of files) {
      if (!item.isFile() || !item.name.endsWith(".workshop.json")) continue;
      const path = join(source, item.name);
      try {
        if (statSync(path).size > 5000000) throw Error();
        const r = JSON.parse(readFileSync(path, "utf8"));
        if (
          r.version !== 1 ||
          typeof r.id !== "string" ||
          !r.id ||
          typeof r.name !== "string" ||
          !Number.isFinite(Date.parse(r.readAt)) ||
          ![r.since, r.until].every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)) ||
          r.zone !== current.zone ||
          !Array.isArray(r.sources) ||
          !Array.isArray(r.rows) ||
          !r.sources.every((s) => s && typeof s.provider === "string") ||
          !r.rows.every(
            (b) =>
              b &&
              typeof b.day === "string" &&
              typeof b.model === "string" &&
              ["claude", "codex"].includes(b.provider) &&
              Number.isSafeInteger(b.input) &&
              Number.isSafeInteger(b.output) &&
              b.input >= 0 &&
              b.output >= 0,
          )
        )
          throw Error();
        if (source === out && item.name === sshReport && offline)
          r.offline = true;
        if (
          r.id !== current.id &&
          (!reports.has(r.id) ||
            Date.parse(r.readAt) > Date.parse(reports.get(r.id).readAt))
        )
          reports.set(r.id, r);
      } catch {
        console.warn("Skipped invalid report:", item.name);
      }
    }
  }
  const doc = join(out, "Machine usage.html");
  // Only live local, paired network and configured SSH sources contribute to calibration.
  // Loose JSON imports are display-only.
  const history = read(ledger, {});
  if (offline) {
    const cached = read(join(out, sshReport), null);
    if (cached) remote = { ...cached, offline: true };
  }
  const direct = remote ? [current, remote] : [current];
  let network = controller ? peers(out) : [];
  const useHub = controller && existsSync(controllerFile);
  const updates = [];
  if (useHub) {
    const cache = join(out, "hub-reports.json");
    try {
      network = await admin({ op: "list" });
      save(cache, JSON.stringify(network));
    } catch (e) {
      console.warn(
        "Network hub unavailable. Showing cached reports.",
        e.message,
      );
      network = read(cache, []);
      for (const d of network) if (d.report) d.report.offline = true;
    }
  }
  for (const d of network) {
    const r = d.report;
    if (!r || direct.some((x) => x.id === r.id)) continue;
    r.network = true;
    r.pending = !!d.rule && d.rule.revision !== r.revision;
    reports.set(r.id, r);
    if (r.offline || Math.abs(Date.now() - Date.parse(r.readAt)) > 1200000)
      continue;
    const meters = r.meters.filter(
      (m) =>
        m.valid &&
        !m.missing &&
        Math.abs(m.checked - Date.now()) <= 1200000 &&
        current.meters.some(
          (local) =>
            local.key === m.key &&
            local.account === m.account &&
            Math.abs(local.end - m.end) < 60000,
        ),
    );
    if (meters.length) direct.push({ ...r, meters });
  }
  const views = calibrate(history, direct);
  for (const d of network) {
    const r = direct.find((x) => x.id === d.id && x.network);
    if (!r) continue;
    const combined = forHost(views, r.id).map((v) => ({
      ...v,
      units: r.meters.find((m) => m.key === v.key).units,
    }));
    if (useHub) updates.push({ id: d.id, values: combined });
    else sendEstimates(d.dir, combined);
    for (const v of combined) {
      const estimate = d.report.estimates.find((e) => e.key === v.key);
      if (estimate && v.fresh && v.estimate != null)
        estimate.estimate = v.estimate;
    }
  }
  if (updates.length)
    await admin({ op: "estimates", updates }).catch((e) =>
      console.warn("Estimates could not be sent:", e.message),
    );
  save(ledger, JSON.stringify(history));
  let result = forHost(views, current.id);
  const combined = read(join(out, "combined.json"), []);
  if (!controller) {
    for (const v of result) {
      const match = combined.find(
        (m) =>
          m.key === v.key &&
          m.account === v.account &&
          m.end === v.end &&
          m.fresh &&
          Date.now() - m.checked < 1200000,
      );
      if (match) {
        const mine = current.meters.find((m) => m.key === v.key);
        const share = views.find((m) => m.key === v.key);
        Object.assign(v, {
          points: match.points,
          perPoint: match.perPoint,
          tokensPerPoint: match.tokensPerPoint,
          outputPerPoint: match.outputPerPoint,
          estimate: match.estimate,
        });
        if (v.fresh && v.perPoint && match.estimate != null)
          v.estimate = Math.min(
            v.used,
            Math.max(
              0,
              match.estimate + (mine.units - match.units) / v.perPoint,
            ),
          );
        Object.assign(share, {
          points: v.points,
          perPoint: v.perPoint,
          tokensPerPoint: v.tokensPerPoint,
          outputPerPoint: v.outputPerPoint,
        });
        share.shares[0].points = v.fresh ? v.estimate : null;
      }
    }
  }
  for (const v of result) {
    const m = current.meters.find(
      (m) => m.key === v.key && m.account === v.account,
    );
    if (m) {
      v.tokensFresh =
        m.valid === true &&
        m.end > Date.now() &&
        Math.abs(m.checked - Date.now()) < 1200000 &&
        Math.abs(m.end - v.end) < 60000 &&
        Math.abs(Date.parse(current.readAt) - Date.now()) < 1200000;
      v.tokenChecked = m.checked;
    }
  }
  save(weekly, JSON.stringify(result));
  if (remote && !offline && remote.meters?.length) {
    const estimates = forHost(views, remote.id).map((s) => ({
      ...s,
      units: remote.meters.find((m) => m.key === s.key).units,
    }));
    try {
      execFileSync(
        "ssh",
        [
          "-o",
          "BatchMode=yes",
          "-o",
          "ConnectTimeout=5",
          sshHost,
          'node "$HOME\\Workshop\\workshop.cjs" --receive',
        ],
        {
          input: JSON.stringify(estimates),
          timeout: 12000,
          stdio: ["pipe", "ignore", "pipe"],
        },
      );
    } catch {
      console.warn("Could not send the combined estimates to the SSH peer.");
    }
  }
  // Only publish this computer's estimates, never other machines' history.
  current.estimates = result.map(
    ({
      key,
      checked,
      end,
      fresh,
      estimate,
      used,
      tokens,
      tokensFresh,
      tokenChecked,
    }) => ({
      tokens,
      tokensFresh,
      tokenChecked,
      key,
      checked,
      end,
      fresh,
      estimate,
      used,
    }),
  );
  if (args.includes("--join")) {
    const receiverFile = join(dirname(process.argv[1]), "receiver.txt");
    const terminal = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    try {
      const preset = existsSync(receiverFile)
        ? readFileSync(receiverFile, "utf8").trim()
        : null;
      console.log("Pair " + current.name + " for usage reporting.");
      console.log(
        "Send usage totals, device and model names, account meter fingerprints and limits. Allow this Mac to update local Workshop prompt rules. No chats or remote shell.",
      );
      const code = (
        await terminal.question(
          "Enter the code from Workshop Pair on the Mac to agree (Enter cancels): ",
        )
      ).trim();
      if (!code) throw Error("Pairing cancelled.");
      if (
        preset &&
        new URL(preset).hostname.endsWith(".ts.net") &&
        !code.includes("@")
      ) {
        await pair(out, current, preset, code);
      } else if (code.toUpperCase().startsWith("V1:")) {
        const [secret, host] = code.slice(3).split("@");
        await pair(out, current, "https://" + host + ":10000", secret);
      } else {
        await joinHub(out, current, parseCode(code, preset), exchange);
      }
    } finally {
      terminal.close();
    }
  }
  if (
    args.includes("--network") ||
    args.includes("--join") ||
    (!controller &&
      args.includes("--auto") &&
      existsSync(join(out, "reporter.json")))
  ) {
    await sync(out, current, exchange);
    console.log("Usage report accepted by Workshop.");
  }
  save(json, JSON.stringify(current));
  current.weekly = views;
  current.auto = args.includes("--auto");

  save(
    doc,
    dashboard.replace("__DATA__", () =>
      JSON.stringify([...reports.values()]).replaceAll("<", "\\u003c"),
    ),
  );
  console.log("Dashboard:", doc, "\nPortable report:", json);
  if (open && !args.includes("--no-open")) {
    if (process.platform === "win32")
      execFileSync(
        "powershell.exe",
        [
          "-NoProfile",
          "-Command",
          "Start-Process -FilePath $env:WORKSHOP_DASHBOARD",
        ],
        { windowsHide: true, env: { ...process.env, WORKSHOP_DASHBOARD: doc } },
      );
    else
      execFileSync(process.platform === "darwin" ? "open" : "xdg-open", [doc]);
  }
}
const watch = process.argv.includes("--watch");
async function refresh(open) {
  try {
    await main(open);
  } catch (err) {
    console.error(
      "Workshop:",
      err.stderr
        ? "Check that T3 Code is running and its t3 command is installed."
        : err.message,
    );
    if (!watch) process.exitCode = 1;
  }
  if (watch) {
    console.log(
      "Refreshing every five minutes. Close this window or press Ctrl+C to stop.",
    );
    setTimeout(() => refresh(false), 300000);
  }
}
if (process.argv[2] === "--sync-hub") {
  hub(join(appDir, "data"), controllerConfig()).listen(41784, "127.0.0.1");
} else if (process.argv[2] === "--hub") {
  const server = receiver(out, () => {
    const child = spawn(
      process.execPath,
      [process.argv[1], "--auto", "--controller", "--no-open"],
      { stdio: "ignore" },
    );
    child.unref();
  });
  server.listen(41783, "127.0.0.1");
} else if (process.argv[2] === "--invite") {
  (async () => {
    const config = controllerConfig();
    console.log(
      "Run Join Workshop.cmd on the other computer. This one-time code expires in 15 minutes. Keep it private.",
    );
    if (config) {
      const code = await createInvite(config);
      console.log(
        "\nYour personal ZIP    " +
          code +
          "\n\nPublic ZIP          " +
          code +
          "@" +
          new URL(config.url).hostname +
          "\n",
      );
    } else {
      const address = join(appDir, "receiver.txt");
      if (!existsSync(address)) throw Error("Set up the receiver first.");
      const host = new URL(readFileSync(address, "utf8").trim()).hostname;
      console.log("V1:" + invite(out) + "@" + host);
    }
  })().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
} else if (process.argv[2] === "--devices")
  manage(out, existsSync(controllerFile) ? admin : null).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
else if (process.argv[2] === "--disconnect") disconnect(out);
else if (process.argv[2] === "--guard") runGuard(out, process.argv[3]);
else if (process.argv[2] === "--limits")
  configure(out).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
else if (process.argv[2] === "--receive") {
  const data = JSON.parse(readFileSync(0, "utf8"));
  if (!Array.isArray(data) || data.length > 3) throw Error("Invalid summary");
  mkdirSync(out, { recursive: true, mode: 0o700 });
  save(join(out, "combined.json"), JSON.stringify(data));
} else refresh(true);
