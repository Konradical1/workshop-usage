import {
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  mkdirSync,
  unlinkSync,
  copyFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { digest, keys } from "./calibration.mjs";
import { providerHome, t3Settings } from "./t3.mjs";
import { execFileSync } from "node:child_process";
// Noninteractive Claude Code can omit model on SessionStart. Accept one explicit
// --model on the launching Claude process. Never persist command lines or prompt text.
export function launchModel(command) {
  const found = [
    ...command.matchAll(
      /(?:^|\s)"?--model"?(?:=|\s+)"?((?:claude-[a-z0-9.-]+|opus|sonnet|haiku|fable)(?:\[1m\])?)"?(?=\s|$)/gi,
    ),
  ];
  return found.length === 1 ? canonical(found[0][1]) : null;
}
function claudeStartModel() {
  const options = {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 2500,
    maxBuffer: 512000,
    windowsHide: true,
  };
  try {
    let pid = process.ppid;
    if (process.platform === "win32") {
      const script =
        "$parent=" +
        pid +
        '; for($i=0;$i -lt 4;$i++){ $proc=Get-CimInstance Win32_Process -Filter ("ProcessId="+$parent); if($proc.Name -eq "claude.exe"){ [Console]::Write($proc.CommandLine); break }; if($proc.Name -notin @("bash.exe","sh.exe","cmd.exe","powershell.exe","pwsh.exe")){break}; $parent=$proc.ParentProcessId }';
      return launchModel(
        execFileSync(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-Command", script],
          options,
        ),
      );
    }
    for (let i = 0; i < 4 && pid > 1; i++) {
      const ps = (field) =>
        execFileSync(
          "/bin/ps",
          ["-ww", "-p", String(pid), "-o", field + "="],
          options,
        ).trim();
      const program = ps("comm").split("/").pop();
      if (/^claude(?:\.exe)?$/i.test(program)) return launchModel(ps("args"));
      if (!["sh", "bash", "zsh", "dash"].includes(program)) break;
      pid = Number(ps("ppid"));
    }
  } catch {}
  return null;
}

function read(file, fallback) {
  return existsSync(file)
    ? JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""))
    : fallback;
}
function write(file, value) {
  const tmp = file + "." + process.pid + ".tmp";
  writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", {
    mode: 0o600,
    flag: "wx",
  });
  renameSync(tmp, file);
}
function canonical(model) {
  return String(model || "")
    .toLowerCase()
    .replace(/\[1m\]$/, "")
    .replace(/(claude-[a-z]+-\d+)\.(\d+)/, "$1-$2");
}
export function check(policy, provider, model, weekly, now = Date.now()) {
  if (!policy) return;
  if (!policy.providers.includes(provider))
    return "This provider is disabled on this computer.";
  model = canonical(model);
  if (policy.models.length && (!model || !policy.models.includes(model)))
    return (
      (model || "Unidentified model") +
      " is outside the model list for this computer."
    );
  const limits = provider === "gpt" ? ["gpt"] : ["claude"];
  if (provider === "claude" && (!model || model.includes("fable")))
    limits.push("fable");
  for (const key of limits) {
    const cap = policy.caps[key];
    const tokenCap = policy.tokenCaps?.[key];
    if (cap == null && tokenCap == null) continue;
    if (cap === 0 || tokenCap === 0)
      return key + " is paused on this computer.";
    const m = weekly.find((v) => v.key === key);
    const checked = cap == null ? (m?.tokenChecked ?? m?.checked) : m?.checked;
    if (
      !(cap == null ? (m?.tokensFresh ?? m?.fresh) : m?.fresh) ||
      !Number.isFinite(checked) ||
      !Number.isFinite(m.end) ||
      m.end <= now ||
      now - checked > 1200000 ||
      checked > now + 60000
    )
      return (
        key + " needs a fresh reading. Refresh Workshop or remove this cap."
      );
    if (tokenCap != null) {
      if (
        !Number.isSafeInteger(m.tokens) ||
        m.tokens < 0 ||
        m.tokensFresh === false ||
        Math.abs(now - (m.tokenChecked ?? checked)) > 1200000
      )
        return key + " needs a fresh token count. Refresh Workshop.";
      if (m.tokens >= tokenCap)
        return (
          key +
          " has reached its weekly limit of " +
          tokenCap.toLocaleString("en-US") +
          " tokens on this computer. Resets " +
          new Date(m.end).toLocaleString() +
          "."
        );
    }
    if (cap == null) continue;
    if (!Number.isFinite(m.estimate)) {
      // While learning, the whole account is a conservative upper bound.
      if (Number.isFinite(m.used) && m.used < cap) continue;
      return (
        key +
        " is still learning. Account usage is at or above this machine’s " +
        cap +
        "% cap."
      );
    }
    if (m.estimate >= cap)
      return (
        key +
        " has reached the " +
        cap +
        "% weekly limit for this machine. Resets " +
        new Date(m.end).toLocaleString() +
        "."
      );
  }
}
export function runGuard(out, provider) {
  try {
    const policy = read(join(out, "limits.json"), null);
    if (!policy) return;
    // Discard the message immediately. Only a model slug is retained per Claude session.
    const { session_id, hook_event_name, model, to_model } = JSON.parse(
      readFileSync(0, "utf8"),
    );
    const state = join(out, "sessions");
    const file = join(state, digest(String(session_id)) + ".json");
    if (provider === "claude" && session_id) {
      if (hook_event_name === "SessionEnd") {
        if (existsSync(file)) unlinkSync(file);
        return;
      }
      if (["SessionStart", "PostModelSwitch"].includes(hook_event_name)) {
        mkdirSync(state, { recursive: true, mode: 0o700 });
        const fallback =
          hook_event_name === "SessionStart" &&
          (policy.models.length || policy.caps.fable != null);
        write(file, {
          model: to_model || model || (fallback ? claudeStartModel() : null),
        });
        return;
      }
    }
    const active =
      to_model ||
      model ||
      (provider === "claude" && session_id ? read(file, {})?.model : null);
    const reason = check(
      policy,
      provider,
      active,
      read(join(out, "weekly.json"), []),
    );
    if (reason) {
      console.error("Workshop: " + reason);
      process.exitCode = 2;
    }
  } catch {
    console.error(
      "Workshop could not verify the local limits. Run Workshop Limits to repair or disable them.",
    );
    process.exitCode = 2;
  }
}
export function validatePolicy(p) {
  if (
    !Array.isArray(p.providers) ||
    !p.providers.every((v) => v === "gpt" || v === "claude") ||
    !Array.isArray(p.models) ||
    !p.models.every(
      (m) => typeof m === "string" && /^[a-z0-9._-]{1,128}$/.test(m),
    ) ||
    (p.tokenCaps !== undefined &&
      (!p.tokenCaps ||
        typeof p.tokenCaps !== "object" ||
        Array.isArray(p.tokenCaps) ||
        !Object.entries(p.tokenCaps).every(
          ([k, v]) => keys.includes(k) && Number.isSafeInteger(v) && v >= 0,
        ))) ||
    !p.caps ||
    typeof p.caps !== "object" ||
    Array.isArray(p.caps) ||
    !Object.entries(p.caps).every(
      ([k, v]) => keys.includes(k) && Number.isFinite(v) && v >= 0 && v <= 100,
    )
  )
    throw Error("Use gpt or claude, model IDs and percentages from 0 to 100.");
  return {
    providers: p.providers,
    models: p.models.map(canonical),
    caps: p.caps,
    ...(p.tokenCaps && { tokenCaps: p.tokenCaps }),
  };
}
export function changeHooks(data, provider, command, enable) {
  const events =
    provider === "gpt"
      ? ["UserPromptSubmit"]
      : [
          "UserPromptSubmit",
          "SessionStart",
          "SessionEnd",
          "PreModelSwitch",
          "PostModelSwitch",
        ];
  data.hooks ??= {};
  for (const event of events) {
    const rules = data.hooks[event] ?? [];
    const kept = rules.filter(
      (r) => !(r.hooks?.length === 1 && r.hooks[0].command === command),
    );
    if (enable)
      kept.push({ hooks: [{ type: "command", command, timeout: 8 }] });
    if (kept.length) data.hooks[event] = kept;
    else delete data.hooks[event];
  }
  return data;
}
export function installPolicy(out, p) {
  mkdirSync(out, { recursive: true, mode: 0o700 });
  const policy = join(out, "limits.json");
  const bundle = join(out, "workshop-guard.cjs");
  if (p) validatePolicy(p);
  if (/["$`%\r\n]/.test(bundle + process.execPath))
    throw Error("Unsupported character in the install path");
  const settings = t3Settings();
  const configs = [
    [
      "gpt",
      join(providerHome(settings, "codex", "CODEX_HOME", ".codex"), "hooks.json"),
    ],
    [
      "claude",
      join(
        providerHome(settings, "claudeAgent", "CLAUDE_CONFIG_DIR", ".claude"),
        "settings.json",
      ),
    ],
  ];
  const changes = configs
    .map(([provider, file]) => {
      if (!p && !existsSync(file)) return null;
      const original = read(file, {});
      const command =
        '"' + process.execPath + '" "' + bundle + '" --guard ' + provider;
      const enabled =
        p &&
        (!p.providers.includes(provider) ||
          p.models.length > 0 ||
          p.caps[provider] != null ||
          p.tokenCaps?.[provider] != null ||
          (provider === "claude" &&
            (p.caps.fable != null || p.tokenCaps?.fable != null)));
      const before = JSON.stringify(original);
      if (!enabled && !original.hooks) return null;
      const updated = changeHooks(original, provider, command, enabled);
      if (before === JSON.stringify(updated) || (!enabled && !existsSync(file)))
        return null;
      return { file, updated };
    })
    .filter(Boolean);
  if (!p && existsSync(policy)) unlinkSync(policy);
  if (p) copyFileSync(resolve(process.argv[1]), bundle);
  for (const { file, updated } of changes) {
    mkdirSync(join(file, ".."), { recursive: true, mode: 0o700 });
    if (existsSync(file))
      copyFileSync(file, file + ".workshop-" + Date.now() + ".bak");
    write(file, updated);
  }
  if (p) write(policy, p);
}
export async function configure(out, remote = null) {
  const apply = async (p) => {
    if (!remote) return installPolicy(out, p);
    await remote.apply(p);
    console.log(
      "Queued for the next network refresh. Check the dashboard for confirmation.",
    );
  };
  const terminal = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  const ask = async (s) => (await terminal.question(s)).trim().toLowerCase();
  try {
    console.log(
      "Workshop | " +
        (remote?.name || process.env.COMPUTERNAME || "This computer") +
        " | New prompt limits",
    );
    console.log(
      "Current:",
      JSON.stringify(
        (remote ? remote.current : read(join(out, "limits.json"), null)) ||
          "unrestricted",
      ),
    );
    const mode = await ask(
      "Choose both, gpt, claude, pause, or off to remove all limits (Enter cancels): ",
    );
    if (!mode) return;
    if (mode === "off") {
      await apply(null);
      if (remote) return;
      console.log("Removed Workshop limits. Start fresh sessions.");
      return;
    }
    if (!["gpt", "claude", "both", "pause"].includes(mode))
      throw Error("Unknown option. Nothing changed.");
    const providers =
      mode === "pause" ? [] : mode === "both" ? ["gpt", "claude"] : [mode];
    const models = providers.length
      ? (
          await ask(
            "Allowed model IDs, comma separated (blank allows all). Examples: gpt-6.3-astra, claude-fable-5-2\n> ",
          )
        )
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean)
      : [];
    const caps = {},
      tokenCaps = {};
    for (const k of keys)
      if (providers.includes(k === "fable" ? "claude" : k)) {
        const raw = await ask(
          k + " weekly % cap (blank for no cap, 0 to block): ",
        );
        if (raw !== "") caps[k] = Number(raw);
        if (caps[k] !== 0) {
          const tokens = await ask(
            k + " weekly token limit including cached input (blank for none): ",
          );
          if (tokens) {
            if (!/^\d+$/.test(tokens))
              throw Error("Enter a whole number of tokens.");
            tokenCaps[k] = Number(tokens);
          }
        }
      }
    const p = validatePolicy({ providers, models, caps, tokenCaps });
    console.log(JSON.stringify(p));
    console.log(
      "Percentage caps use estimates. Token caps use local input, cached and output counts. Stale readings pause capped providers. During learning, the account percentage is used as an upper bound. Existing turns may finish. This installs local CLI hooks for affected providers.",
    );
    if ((await ask("Type apply to save, or Enter to cancel: ")) !== "apply")
      return;
    await apply(p);
    if (remote) return;
    console.log(
      "Start fresh sessions. In Codex, review and trust the Workshop hook in /hooks before relying on it. Approve Claude hooks if prompted.",
    );
  } finally {
    terminal.close();
  }
}
