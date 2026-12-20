import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

function expandHome(path) {
  if (path === "~") return homedir();
  if (/^~[/\\]/.test(path)) return join(homedir(), path.slice(2));
  return path;
}

export function t3Home() {
  return expandHome(process.env.T3CODE_HOME?.trim() || join(homedir(), ".t3"));
}

export function t3Settings() {
  const path = join(t3Home(), "userdata", "settings.json");
  if (!existsSync(path)) return {};
  return JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
}

export function providerHome(settings, instanceId, variable, fallback) {
  const instance = settings.providerInstances?.[instanceId];
  const configured = instance?.config?.homePath?.trim();
  const entry = instance?.environment?.find(({ name }) => name === variable);
  if (!configured && entry && (entry.sensitive || entry.secret || entry.valueRedacted))
    throw Error(`Set an explicit T3 home path for ${instanceId} before applying Workshop limits.`);
  const home = expandHome(
    configured || entry?.value?.trim() || process.env[variable] || join(homedir(), fallback),
  );
  if (!isAbsolute(home))
    throw Error(`Use an absolute T3 home path for ${instanceId} before applying Workshop limits.`);
  return home;
}
