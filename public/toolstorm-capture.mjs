#!/usr/bin/env node
// Downloadable, dependency-free MCP recorder for Node.js 22+. Keep stdout for MCP.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, mkdir, open, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { Transform } from "node:stream";
import { finished } from "node:stream/promises";

const MAX_LINE = 1024 * 1024;
const MAX_PENDING = 2048;
const MAX_FORWARD_WAIT_MS = 1500;
const connectionFile = join(homedir(), ".toolstorm", "connection");
const installedScript = join(dirname(connectionFile), "toolstorm-capture.mjs");
const clients = ["codex", "claude", "cursor"];
const warn = (message) => process.stderr.write(`Toolstorm: ${message}\n`);

class SetupError extends Error {}

function connection(value) {
  try {
    const url = new URL(value.trim());
    const local = ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return;
    if (url.search || url.hash || url.username || url.password) return;
    if (!/\/mcp\/[\w-]{32,}\/?$/.test(url.pathname)) return;
    return url;
  } catch {
    return undefined;
  }
}

async function atomicWrite(path, contents, mode = 0o600, verify) {
  const temporary = join(dirname(path), "." + randomUUID() + ".tmp");
  await writeFile(temporary, contents, { flag: "wx", mode });
  try {
    await verify?.();
    await rename(temporary, path);
  }
  finally { await unlink(temporary).catch(() => {}); }
}

async function promptUrl() {
  const prompt = createInterface({ input: process.stdin, output: process.stderr });
  let url;
  try {
    url = connection(await prompt.question("Paste the private MCP URL from your Toolstorm inbox: "));
  } finally {
    prompt.close();
  }
  if (!url) throw new SetupError("Use the private HTTPS MCP URL from your inbox.");
  return url;
}

async function savePair(url) {
  await mkdir(dirname(connectionFile), { mode: 0o700, recursive: true });
  await atomicWrite(connectionFile, url.href);
}

function hookConfig(client) {
  if (client === "claude") return join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "settings.json");
  return join(homedir(), ".cursor", "hooks.json");
}

function installHook(config, client) {
  const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  if (!object(config) || ("hooks" in config && !object(config.hooks))) {
    throw new SetupError("The existing hook configuration has an unsupported shape. Its contents were preserved.");
  }
  const windows = process.platform === "win32";
  const script = windows ? installedScript.replaceAll("\\", "/") : installedScript;
  if (windows && /[%!`$"\r\n]/.test(script)) {
    throw new SetupError("The recorder path contains a shell expansion character. Configure the hook command manually.");
  }
  const quoted = windows ? `"${script}"` : "'" + script.replaceAll("'", "'\\''") + "'";
  const command = `node ${quoted} hook ${client}`;
  const isCursor = client === "cursor";
  const event = isCursor ? "postToolUseFailure" : "PostToolUseFailure";
  const matcher = isCursor ? "MCP:.*" : "^mcp__";
  if (isCursor && "version" in config && config.version !== 1) {
    throw new SetupError("This Cursor hooks file uses an unsupported version. Its contents were preserved.");
  }
  if (isCursor) config.version = 1;
  config.hooks ??= {};
  if (event in config.hooks && !Array.isArray(config.hooks[event])) {
    throw new SetupError("The existing hook list has an unsupported shape. Its contents were preserved.");
  }
  const entries = config.hooks[event] ??= [];
  const hasCommand = (handler) => handler?.command === command;
  if (entries.some((entry) => isCursor ? hasCommand(entry) && entry.matcher === matcher
    : entry?.matcher === matcher && Array.isArray(entry.hooks) && entry.hooks.some(hasCommand))) return false;
  entries.push(isCursor ? { matcher, command } : { matcher, hooks: [{ type: "command", command, timeout: 10 }] });
  return true;
}

async function existingText(path) {
  try { return await readFile(path, "utf8"); }
  catch (error) { if (error.code === "ENOENT") return undefined; throw error; }
}

async function install(client) {
  const path = hookConfig(client);
  await mkdir(dirname(path), { mode: 0o700, recursive: true });
  const lockPath = path + ".toolstorm-install.lock";
  const lock = await open(lockPath, "wx", 0o600).catch((error) => {
    if (error.code === "EEXIST") throw new SetupError("A Toolstorm installation is already in progress for this client.");
    throw error;
  });
  try {
    const original = await existingText(path);
    let config = {};
    if (original !== undefined) {
      if (!(await lstat(path)).isFile()) throw new SetupError("The existing hook file is linked or special. Install the hook manually.");
      try { config = JSON.parse(original.replace(/^\uFEFF/, "")); }
      catch { throw new SetupError("The existing hook file contains invalid JSON. Its contents were preserved."); }
    }
    const changed = installHook(config, client);
    const previous = await existingText(connectionFile);
    const value = process.env.TOOLSTORM_URL ?? previous;
    const url = value === undefined ? await promptUrl() : connection(value);
    if (!url) throw new SetupError("The saved MCP URL is invalid. Use the pair command to replace it.");
    await savePair(url);
    await atomicWrite(installedScript, await readFile(new URL(import.meta.url)));
    if (changed) {
      const mode = original === undefined ? 0o600 : (await lstat(path)).mode & 0o777;
      await atomicWrite(path, JSON.stringify(config, null, 2) + "\n", mode, async () => {
        if (await existingText(path) !== original) throw new SetupError("The hook file changed during setup. Run the installer again.");
      });
    }
    warn(`Installed automatic capture for ${client}. Restart the client and accept its hook review if prompted.`);
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}

function toolName(value) {
  return typeof value === "string" && /^[\w.-]{1,128}$/.test(value) ? value : "unknown_tool";
}

function errorCode(value) {
  return (typeof value === "string" || typeof value === "number") && /^-?\d{1,8}$/.test(String(value))
    ? String(value)
    : undefined;
}

function failureProfile(message, code) {
  const text = typeof message === "string" ? message.slice(0, 4096) : "";
  if (code === "429" || /\b(429|rate.?limit(?:ed|ing)?|too many requests)\b/i.test(text)) return "rate_limit";
  if (code === "401" || code === "403" || /\b(401|403|permission[_ ]denied|forbidden|unauthori[sz]ed|access denied|authentication failed)\b/i.test(text)) return "permission_denied";
  if (code === "-32602" || /\b(invalid (?:params|parameters|arguments|input)|validation failed)\b/i.test(text)) return "invalid_arguments";
  if (code === "408" || code === "504" || /\b(timeout|timed out|deadline exceeded|etimedout)\b/i.test(text)) return "timeout";
  if (code === "-32601" || code === "503" || /\b(503|unavailable|unknown tool|tool not found|method not found)\b/i.test(text)) return "unavailable";
  if (/\b(econnrefused|econnreset|network error|connection (?:error|reset|refused|closed)|transport (?:failed|closed))\b/i.test(text)) return "connection";
  return "tool_error";
}

function fromResult(tool, result, rpcError) {
  if (!rpcError && result?.isError !== true && result?.is_error !== true) return;
  const detail = Array.isArray(result?.content)
    ? result.content.find((block) => block?.type === "text" && typeof block.text === "string")?.text
    : undefined;
  const code = errorCode(rpcError?.code ?? result?.code);
  const message = typeof rpcError === "string" ? rpcError : rpcError?.message ?? detail ?? result?.message;
  return { tool, profile: failureProfile(message, code), code };
}

function reporter(url, agent) {
  const queue = [];
  const active = new Set();
  const shutdown = new AbortController();
  let warned = false;
  function deliveryWarning() {
    if (!warned) warn("A failure could not be delivered. Check your inbox URL and network connection.");
    warned = true;
  }

  async function send(body) {
    for (let attempt = 0; attempt < 2 && !shutdown.signal.aborted; attempt++) {
      try {
        const response = await fetch(url, {
          method: "POST",
          redirect: "error",
          headers: { "Content-Type": "application/json" },
          body,
          signal: AbortSignal.any([shutdown.signal, AbortSignal.timeout(2500)]),
        });
        await response.body?.cancel();
        if (response.ok) return;
        if (response.status < 500 && response.status !== 429) break;
      } catch {
        // Keep request details local. A lost acknowledgement retries with the same id.
      }
      if (attempt === 0 && !shutdown.signal.aborted) await new Promise((resolve) => setTimeout(resolve, 250));
    }
    deliveryWarning();
  }

  function drain() {
    while (active.size < 4 && queue.length && !shutdown.signal.aborted) {
      const { body, done } = queue.shift();
      const job = send(body).finally(() => { done(); active.delete(job); drain(); });
      active.add(job);
    }
  }
  return {
    record(failure) {
      if (!url || !failure) return;
      if (queue.length >= 128) { deliveryWarning(); return; }
      const body = JSON.stringify({ id: randomUUID(), ...failure, agent });
      return new Promise((done) => { queue.push({ body, done }); drain(); });
    },
    async close() {
      const deadline = setTimeout(() => {
        if (queue.length || active.size) deliveryWarning();
        for (const item of queue.splice(0)) item.done();
        shutdown.abort();
      }, 6000);
      try {
        while (active.size) await Promise.all([...active]);
      } finally {
        clearTimeout(deadline);
      }
    },
  };
}

// Inspect a bounded copy beside the raw pipe. Oversized frames still reach the peer intact.
function inspectLines(inspect, skipped) {
  let parts = [], length = 0, dropping = false;
  return (chunk) => {
    const deliveries = [];
    for (let start = 0; start < chunk.length;) {
      const end = chunk.indexOf(10, start);
      const piece = chunk.subarray(start, end === -1 ? chunk.length : end);
      if (!dropping) {
        length += piece.length;
        if (length > MAX_LINE) { dropping = true; parts = []; skipped(); }
        else parts.push(piece);
      }
      if (end === -1) break;
      if (!dropping) {
        try {
          const data = JSON.parse(Buffer.concat(parts, length).toString("utf8"));
          for (const message of Array.isArray(data) ? data : [data]) {
            if (message?.jsonrpc !== "2.0") continue;
            const delivery = inspect(message);
            if (delivery) deliveries.push(delivery);
          }
        } catch { /* The transport owns malformed input. */ }
      }
      parts = []; length = 0; dropping = false; start = end + 1;
    }
    return deliveries;
  };
}

function launch(command, args, reports) {
  const env = { ...process.env };
  delete env.TOOLSTORM_URL;
  delete env.TOOLSTORM_AGENT;
  // The bundled npm/npx Windows entry points are batch files. Invoke their JS entry directly.
  if (process.platform === "win32" && /^(npm|npx)(\.cmd)?$/i.test(command)) {
    const cli = join(dirname(process.execPath), "node_modules", "npm", "bin", command.slice(0, 3).toLowerCase() + "-cli.js");
    if (existsSync(cli)) { args = [cli, ...args]; command = process.execPath; }
  }
  const child = spawn(command, args, { env, stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  const pending = new Map();
  function stop() { pending.clear(); child.kill(); }
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, stop);
  process.stdout.once("error", stop);
  child.stdin.on("error", () => { /* A closed server can stop accepting input before it exits. */ });
  process.stdin.on("data", inspectLines((msg) => {
    if (msg.method === "notifications/cancelled") pending.delete(msg.params?.requestId);
    if (msg.method !== "tools/call" || (typeof msg.id !== "number" && !(typeof msg.id === "string" && msg.id.length <= 256))) return;
    if (pending.size >= MAX_PENDING) pending.delete(pending.keys().next().value);
    pending.set(msg.id, toolName(msg.params?.name));
  }, () => {}));
  const inspectResponse = inspectLines((msg) => {
    if (msg.method || !pending.has(msg.id) || (!("result" in msg) && !("error" in msg))) return;
    const tool = pending.get(msg.id);
    pending.delete(msg.id);
    return reports.record(fromResult(tool, msg.result, msg.error));
  }, () => pending.clear());
  const output = new Transform({
    transform(chunk, _encoding, callback) {
      const deliveries = inspectResponse(chunk);
      if (!deliveries.length) { callback(null, chunk); return; }
      // A short-lived agent may terminate the whole process tree immediately after
      // receiving its last result. Let the inbox acknowledge that failure first.
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        clearTimeout(timer);
        callback(null, chunk);
      };
      const timer = setTimeout(release, MAX_FORWARD_WAIT_MS);
      Promise.allSettled(deliveries).then(release);
    },
  });
  const forwarded = finished(output, { readable: false });
  process.stdin.pipe(child.stdin);
  child.stdout.pipe(output).pipe(process.stdout, { end: false });
  process.stdout.once("error", () => output.resume());
  child.once("error", () => warn("The configured MCP server could not be launched. Check its executable and arguments."));
  child.once("close", async (code, signal) => {
    process.stdin.unpipe(child.stdin);
    process.stdin.pause();
    await forwarded;
    for (const tool of pending.values()) reports.record({ tool, profile: "connection" });
    await reports.close();
    process.exitCode = code ?? (signal ? 1 : 0);
    for (const name of ["SIGINT", "SIGTERM"]) process.removeListener(name, stop);
  });
}

async function hook(client, reports) {
  const chunks = [];
  let length = 0;
  for await (const chunk of process.stdin) {
    length += chunk.length;
    if (length > MAX_LINE) return;
    chunks.push(chunk);
  }
  let event;
  try { event = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return; }
  if (event?.is_interrupt || typeof event?.tool_name !== "string") return;
  const qualified = client === "cursor" ? /^MCP:(.+)$/ : /^mcp__[^\s]+?__(.+)$/;
  const name = qualified.exec(event.tool_name)?.[1];
  if (!name) return;
  const tool = toolName(name);
  if (client === "codex") {
    if (event.hook_event_name !== "PostToolUse") return;
    const value = event.tool_response;
    reports.record(fromResult(tool, value?.result ?? value, value?.error));
  } else {
    if (client === "claude" && event.hook_event_name !== "PostToolUseFailure") return;
    if (client === "cursor" && event.hook_event_name && event.hook_event_name !== "postToolUseFailure") return;
    const message = event.error ?? event.error_message;
    if (typeof message !== "string" && typeof event.failure_type !== "string") return;
    reports.record({ tool, profile: failureProfile(`${event.failure_type ?? ""} ${message ?? ""}`) });
  }
  await reports.close();
}

async function main() {
  const [mode, ...args] = process.argv.slice(2);
  const client = args[0];
  if (mode === "pair") {
    await savePair(await promptUrl());
    await atomicWrite(installedScript, await readFile(new URL(import.meta.url)));
    warn("Paired with your inbox. Recorder path: " + installedScript.replaceAll("\\", "/"));
    return;
  }
  if (mode === "install" && client === "codex") {
    warn("For Codex, run the pair command and wrap your local MCP server using the configuration in your inbox.");
    process.exitCode = 1;
    return;
  }
  if (mode === "install" && clients.includes(client)) { await install(client); return; }
  if (!(mode === "--" && client) && !(mode === "hook" && clients.includes(client))) {
    warn("Usage: node toolstorm-capture.mjs pair | -- executable [arguments] | install claude|cursor | hook claude|cursor");
    process.exitCode = 1;
    return;
  }
  const value = process.env.TOOLSTORM_URL ?? await readFile(connectionFile, "utf8").catch(() => "");
  const url = connection(value);
  if (url) url.pathname = url.pathname.replace(/\/mcp\/([\w-]+)\/?$/, "/events/$1");
  else warn("Recorder is unpaired. Set TOOLSTORM_URL or run the pair command.");
  const label = mode === "hook" ? client : process.env.TOOLSTORM_AGENT;
  const reports = reporter(url, typeof label === "string" && /^[\w .-]{1,48}$/.test(label) ? label : undefined);
  if (mode === "hook") await hook(client, reports);
  else launch(client, args.slice(1), reports);
}

main().catch((error) => {
  warn(error instanceof SetupError ? error.message : "Recorder setup failed. Check the command, private MCP URL and local file permissions.");
  process.exitCode = 1;
});
