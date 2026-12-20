// The public listener only accepts authenticated, encrypted sync envelopes.
// Never mount the legacy private-network receiver on a public tunnel.
import { createServer } from "node:http";
import { randomBytes, randomInt, hkdfSync } from "node:crypto";
import { join } from "node:path";
import { existsSync, unlinkSync, rmSync } from "node:fs";
import { CompactEncrypt, compactDecrypt } from "jose";
import {
  read,
  write,
  safeString,
  usageOnly,
  peers,
  hostDir,
  saveRule,
  sendEstimates,
} from "./network.mjs";
const idPattern = /^[a-f0-9]{20}$/;
const secretPattern = /^[a-f0-9]{64}$/;
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const lifetime = 15 * 60000,
  skew = 180000;
export const endpoint = "/v2/sync";
function codeKey(code) {
  const flat = code.toUpperCase().replace(/[\s-]/g, "");
  if (flat.length !== 20 || [...flat].some((c) => !alphabet.includes(c)))
    throw Error("Check the 5 groups of your Workshop code.");
  return Buffer.from(
    hkdfSync("sha256", flat, "Workshop v2", "invitation", 32),
  ).toString("hex");
}
function origin(value) {
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname)
  )
    throw Error("Expected the Workshop HTTPS hostname.");
  return url.origin;
}
export function parseCode(text, preset) {
  const parts = text.trim().split("@");
  if (parts.length > 2 || (!parts[1] && !preset))
    throw Error("Paste the full pairing code including the @host suffix.");
  const url = origin(parts[1] ? "https://" + parts[1] : preset);
  if (preset && url !== origin(preset))
    throw Error("This code is for a different Workshop hub.");
  return { id: "pair", url, token: codeKey(parts[0]) };
}
export async function createInvite(controller, send = exchange) {
  const code = Array.from(
    { length: 20 },
    () => alphabet[randomInt(alphabet.length)],
  )
    .join("")
    .match(/.{4}/g)
    .join("-");
  await send(controller, { op: "invite", token: codeKey(code) });
  return code;
}
const encoder = new TextEncoder();
async function seal(key, data) {
  return new CompactEncrypt(encoder.encode(JSON.stringify(data)))
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .encrypt(Buffer.from(key, "hex"));
}
async function open(key, encrypted) {
  const { plaintext } = await compactDecrypt(
    encrypted,
    Buffer.from(key, "hex"),
    {
      keyManagementAlgorithms: ["dir"],
      contentEncryptionAlgorithms: ["A256GCM"],
    },
  );
  return JSON.parse(new TextDecoder().decode(plaintext));
}
export async function exchange(client, data, transport = fetch) {
  const { id, token } = client;
  if (!secretPattern.test(token))
    throw Error("Invalid local Workshop credential.");
  const nonce = randomBytes(16).toString("hex");
  const encrypted = await seal(token, {
    type: "request",
    id,
    nonce,
    at: Date.now(),
    data,
  });
  let res;
  try {
    res = await transport(origin(client.url) + endpoint, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(20000),
      headers: { "content-type": "application/jose", "x-workshop-id": id },
      body: encrypted,
    });
  } catch (e) {
    throw Error(
      "Cannot reach the Workshop hub. Check the internet connection and the hub's tunnel. " +
        (e.cause?.code || ""),
    );
  }
  if (!res.ok)
    throw Error(
      res.status === 401
        ? id === "pair"
          ? "Invalid, expired or already used code. Generate a new code on the Mac."
          : "Workshop authorization failed. Check the clock and device pairing."
        : "Workshop sync unavailable (HTTP " + res.status + ").",
    );
  const reply = await open(token, await res.text());
  if (reply.type !== "reply" || reply.nonce !== nonce || reply.id !== id)
    throw Error("Unexpected Workshop response.");
  if (reply.error) throw Error(reply.error);
  return reply.data;
}
export async function joinHub(out, report, info, send = exchange) {
  const file = join(out, "reporter.json");
  if (existsSync(file))
    throw Error(
      "Already paired. Use Repair reporting or disconnect before pairing again.",
    );
  const client = {
    protocol: 2,
    url: info.url,
    id: report.id,
    token: randomBytes(32).toString("hex"),
    revision: 0,
  };
  await send(info, {
    op: "join",
    id: client.id,
    token: client.token,
    name: report.name,
  });
  write(file, client);
}
const inviteFile = (dir) => join(dir, "pair.json");
function devicePath(dir, id) {
  if (typeof id !== "string" || !idPattern.test(id))
    throw Error("Invalid device.");
  return join(hostDir(dir, id), "device.json");
}
function credential(dir, controller, id) {
  if (id === "controller") return controller.token;
  if (id === "pair") {
    const pending = read(inviteFile(dir));
    return pending?.expires > Date.now() ? pending.token : null;
  }
  return read(devicePath(dir, id))?.token;
}
function handle(dir, id, d) {
  if (id === "controller") {
    if (
      d.op === "invite" &&
      typeof d.token === "string" &&
      secretPattern.test(d.token)
    ) {
      write(inviteFile(dir), {
        token: d.token,
        expires: Date.now() + lifetime,
      });
      return {};
    }
    if (d.op === "list")
      return peers(dir).map(({ id, name, report, rule }) => ({
        id,
        name,
        report,
        rule,
      }));
    if (d.op === "estimates") {
      if (!Array.isArray(d.updates)) throw Error();
      for (const { id, values } of d.updates) {
        if (
          Array.isArray(values) &&
          values.length <= 3 &&
          existsSync(devicePath(dir, id))
        )
          sendEstimates(hostDir(dir, id), values);
      }
      return {};
    }
    if (!existsSync(devicePath(dir, d.id))) throw Error();
    const device = hostDir(dir, d.id);
    if (d.op === "remove") {
      rmSync(device, { recursive: true, force: true });
      return {};
    }
    if (d.op === "rule") {
      saveRule(device, d.policy);
      return {};
    }
    throw Error();
  }
  if (id === "pair") {
    if (
      d.op !== "join" ||
      typeof d.token !== "string" ||
      !secretPattern.test(d.token)
    )
      throw Error();
    const file = devicePath(dir, d.id),
      name = safeString(d.name);
    if (existsSync(file)) return { conflict: true };
    unlinkSync(inviteFile(dir));
    write(file, { name, token: d.token });
    return {};
  }
  if (d.op !== "report" || d.report?.id !== id) throw Error();
  const r = usageOnly(d.report),
    device = hostDir(dir, id),
    file = join(device, "report.json");
  r.name = read(devicePath(dir, id)).name;
  const prev = read(file);
  if (!prev || Date.parse(prev.readAt) <= Date.parse(r.readAt)) write(file, r);
  return {
    rule: read(join(device, "rule.json")),
    combined: read(join(device, "combined.json"), []),
  };
}
export function hub(dir, controller) {
  if (controller?.id !== "controller" || !secretPattern.test(controller.token))
    throw Error("Missing controller configuration.");
  const limits = new Map();
  const server = createServer(
    { requestTimeout: 15000, headersTimeout: 10000, maxHeaderSize: 8192 },
    async (req, res) => {
      const reply = (code, msg = "") => {
        res.writeHead(code, {
          "cache-control": "no-store",
          "content-type": "application/jose",
          "x-content-type-options": "nosniff",
        });
        res.end(msg);
      };
      try {
        if (
          req.url !== endpoint ||
          req.method !== "POST" ||
          req.headers.origin ||
          req.headers["content-type"] !== "application/jose"
        )
          return reply(404);
        const id = req.headers["x-workshop-id"];
        if (
          typeof id !== "string" ||
          !(id === "pair" || id === "controller" || idPattern.test(id))
        )
          return reply(401);
        const ip = String(
          req.headers["cf-connecting-ip"] || req.socket.remoteAddress,
        );
        const now = Date.now();
        if (limits.size > 4096) limits.clear();
        let rate = limits.get(ip);
        if (!rate || rate.until < now) {
          rate = { until: now + 60000, count: 0 };
          limits.set(ip, rate);
        }
        if (++rate.count > 120) return reply(429);
        const token = credential(dir, controller, id);
        if (!token) return reply(401);
        let size = 0;
        const chunks = [];
        for await (const chunk of req) {
          size += chunk.length;
          if (size > (id === "pair" ? 4096 : 3000000)) return reply(413);
          chunks.push(chunk);
        }
        const msg = await open(token, Buffer.concat(chunks).toString("utf8"));
        if (
          msg.type !== "request" ||
          msg.id !== id ||
          !Number.isSafeInteger(msg.at) ||
          Math.abs(Date.now() - msg.at) > skew ||
          typeof msg.nonce !== "string" ||
          !/^[a-f0-9]{32}$/.test(msg.nonce) ||
          credential(dir, controller, id) !== token
        )
          return reply(401);
        // From the credential recheck through committing the operation there is no await.
        const seenFile = join(dir, "seen.json");
        const seen = read(seenFile, []).filter(
          (item) => item.until > Date.now(),
        );
        if (seen.some((item) => item.nonce === msg.nonce)) return reply(401);
        seen.push({ nonce: msg.nonce, until: msg.at + skew + 1000 });
        write(seenFile, seen);
        const data = handle(dir, id, msg.data);
        const error = data.conflict
          ? "This computer is already paired. Disconnect its old entry on the Mac before pairing again."
          : undefined;
        return reply(
          200,
          await seal(token, {
            type: "reply",
            id,
            nonce: msg.nonce,
            data,
            error,
          }),
        );
      } catch {
        return reply(401);
      }
    },
  );
  server.maxConnections = 64;
  return server;
}
