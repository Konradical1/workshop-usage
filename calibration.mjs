// A point is one percentage point of the displayed weekly meter. API-equivalent
// cost is only a relative weight, never a conversion from dollars to quota.
import { createHash } from "node:crypto";
export const keys = ["gpt", "claude", "fable"];
const week = 604800000,
  maxAge = 20 * 60000;
export const digest = (value) =>
  createHash("sha256")
    .update("workshop:" + value)
    .digest("hex")
    .slice(0, 20);
export function readings(config, host, now = Date.now()) {
  const result = [];
  for (const p of config.providers ?? []) {
    if (
      !["codex", "claudeAgent"].includes(p.instanceId) ||
      p.auth?.status !== "authenticated" ||
      p.usageLimits?.unavailable
    )
      continue;
    const checked = Date.parse(p.usageLimits?.checkedAt);
    if (!Number.isFinite(checked) || checked > now + 60000) continue;
    const account = digest(
      JSON.stringify([
        p.instanceId,
        p.auth.email?.trim().toLowerCase() || host,
        p.auth.workspaceId || "",
      ]),
    );
    for (const w of p.usageLimits?.windows ?? []) {
      if (
        w.kind !== "weekly" ||
        !Number.isFinite(w.usedPercent) ||
        w.usedPercent < 0 ||
        w.usedPercent > 100
      )
        continue;
      const end = Date.parse(w.resetsAt);
      if (!Number.isFinite(end) || end <= now || end - week > checked) continue;
      const key =
        p.instanceId === "codex"
          ? ["primary", "secondary"].includes(w.id)
            ? "gpt"
            : null
          : w.id === "seven_day"
            ? "claude"
            : w.id === "seven_day_fable"
              ? "fable"
              : null;
      if (key && !result.some((r) => r.key === key))
        result.push({ account, key, checked, end, used: w.usedPercent });
    }
  }
  return result;
}
export function tally(buckets, key) {
  let units = 0,
    input = 0,
    cached = 0,
    output = 0,
    missing = 0,
    premium = 0;
  for (const b of buckets) {
    if (
      b.provider !== (key === "gpt" ? "codex" : "claude") ||
      (key === "fable" && !/fable/i.test(b.model))
    )
      continue;
    const t = b.totals;
    input += t.uncachedInputTokens + t.cacheCreationTokens;
    cached += t.cachedInputTokens;
    output += t.outputTokens;
    missing += b.unpricedRecords || 0;
    if (!Number.isFinite(b.costUsd) || b.costUsd < 0) missing++;
    else units += b.costUsd;
    premium += b.speedPremiumUsd || 0;
  }
  return {
    units,
    input,
    cached,
    output,
    tokens: input + cached + output,
    missing,
    premium,
  };
}
// A reading can arrive twice from the same account. Always learn from the
// newest one, once, with each host's token counts paired to that same week.
export function calibrate(history, reports, now = Date.now()) {
  const groups = new Map(),
    views = [];
  for (const r of reports) {
    for (const m of r.meters ?? []) {
      if (
        !keys.includes(m.key) ||
        !Number.isFinite(m.end) ||
        m.end <= now ||
        !Number.isFinite(m.checked) ||
        !Number.isFinite(m.used) ||
        m.used < 0 ||
        m.used > 100 ||
        !Number.isFinite(m.units) ||
        !Number.isSafeInteger(m.tokens) ||
        !/^[0-9a-f]{20}$/.test(m.account)
      )
        continue;
      const id = m.key + "-" + m.account;
      const g = groups.get(id) ?? [];
      g.push({
        ...m,
        host: r.id,
        offline: !!r.offline || Math.abs(now - Date.parse(r.readAt)) > maxAge,
      });
      groups.set(id, g);
    }
  }
  for (const [id, g] of groups) {
    const latest = g.sort((a, b) => b.checked - a.checked)[0];
    const { key, used, end, checked, account } = latest;
    const same = g.filter((r) => Math.abs(r.end - end) < 60000);
    const cohort = same
      .map((r) => r.host)
      .sort()
      .join(",");
    const totals = same.reduce(
      (a, x) => ({
        units: a.units + x.units,
        tokens: a.tokens + x.tokens,
        output: a.output + x.output,
      }),
      { units: 0, tokens: 0, output: 0 },
    );
    const fresh =
      now - checked <= maxAge &&
      checked <= now + 60000 &&
      same.length === g.length &&
      same.every(
        (x) =>
          !x.offline &&
          !x.missing &&
          x.valid !== false &&
          now - x.checked <= maxAge,
      );
    const state = (history[id] ??= { samples: [] });
    state.samples = state.samples
      .filter((s) => s.at > now - 28 * 86400000)
      .slice(-100);
    const a = state.anchor,
      snap = { ...totals, cohort, end, checked, used };
    if (fresh && (!a || checked > a.checked)) {
      const newWindow =
        !a ||
        Math.abs(a.end - end) >= 60000 ||
        a.cohort !== cohort ||
        used < a.used ||
        totals.units < a.units ||
        totals.tokens < a.tokens;
      if (newWindow) {
        state.anchor = snap;
      } else if (used > a.used) {
        const points = used - a.used,
          units = totals.units - a.units,
          tokens = totals.tokens - a.tokens,
          output = totals.output - a.output;
        // A change with no local activity could be web or mobile usage.
        // Do not attribute it to the next machine to do work.
        if (points < 1 && units > 0.000001 && tokens > 0) {
          // Keep the earlier reference until fractional readings add to a full point.
          state.seen = now;
        } else {
          if (
            units > 0.000001 &&
            tokens > 0 &&
            output >= 0 &&
            checked - a.checked <= week &&
            points >= 1
          ) {
            state.samples.push({ at: checked, points, units, tokens, output });
          }
          state.anchor = snap;
        }
      }
      state.seen = now;
    }
    const learned = state.samples.reduce(
      (a, s) => ({
        points: a.points + s.points,
        units: a.units + s.units,
        tokens: a.tokens + s.tokens,
        output: a.output + s.output,
      }),
      { points: 0, units: 0, tokens: 0, output: 0 },
    );
    const ready = learned.points >= 2 && learned.units > 0;
    const perPoint = ready ? learned.units / learned.points : null;
    const estimated = ready ? totals.units / perPoint : 0;
    const scale = estimated > used ? used / estimated : 1;
    const shares = same.map((r) => ({
      host: r.host,
      points: ready && fresh ? (scale * r.units) / perPoint : null,
      units: r.units,
      tokens: r.tokens,
    }));
    views.push({
      key,
      account,
      used,
      checked,
      end,
      fresh,
      shares,
      points: learned.points,
      perPoint,
      tokensPerPoint: ready ? learned.tokens / learned.points : null,
      outputPerPoint: ready ? learned.output / learned.points : null,
    });
  }
  for (const [id, s] of Object.entries(history))
    if (s.seen && now - s.seen > 35 * 86400000) delete history[id];
  return views.sort((a, b) => keys.indexOf(a.key) - keys.indexOf(b.key));
}
