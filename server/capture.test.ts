import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const recorder = fileURLToPath(new URL("../public/toolstorm-capture.mjs", import.meta.url));
const token = "A".repeat(43);
type Metadata = { id: string; tool: string; profile: string; code?: string; agent?: string };

async function collector(retry = false, beforeCommit?: () => Promise<void>) {
  const events: Metadata[] = [];
  const paths: string[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    await beforeCommit?.();
    events.push(JSON.parse(body));
    paths.push(request.url!);
    response.writeHead(retry && events.length === 1 ? 503 : 200).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return {
    url: `http://127.0.0.1:${address.port}/prefix/mcp/${token}`,
    events, paths,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function run(args: string[], input: string, url?: string, testHome?: string) {
  const env = { ...process.env, TOOLSTORM_URL: url, TOOLSTORM_AGENT: "fixture" };
  const nodeArgs: string[] = [];
  if (testHome) {
    // Isolate the installer's native homedir lookup, including on Windows.
    const mock = "import os from 'node:os'; import {syncBuiltinESMExports} from 'node:module'; os.homedir=()=>" + JSON.stringify(testHome) + ";syncBuiltinESMExports();";
    nodeArgs.push("--import", "data:text/javascript," + encodeURIComponent(mock));
    Reflect.deleteProperty(env, "CODEX_HOME");
    Reflect.deleteProperty(env, "CLAUDE_CONFIG_DIR");
  }
  const child = spawn(process.execPath, [...nodeArgs, recorder, ...args], { env });
  let stdout = "", stderr = "";
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  child.stdin.end(input);
  const [code] = await once(child, "close");
  return { code, stdout, stderr };
}

test("stdio proxy preserves bytes and reports only correlated failures and unfinished calls", async (t) => {
  const inbox = await collector();
  t.after(inbox.close);
  const toolCall = (id: number | string, name: string) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: { password: "private-arg" } } });
  const requests = [
    toolCall(1, "list"), toolCall("1", "write"), toolCall(3, "read"), toolCall(4, "lost"), toolCall(5, "cancelled"),
    { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 5 } },
  ];
  const responses = [
    { jsonrpc: "2.0", method: "notifications/message", params: { data: "hello" } },
    { jsonrpc: "2.0", id: 3, error: { code: -32602, message: "private-rpc" } },
    { jsonrpc: "2.0", id: "1", result: { isError: true, content: [{ type: "text", text: "private-token: timed out" }] } },
    { jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "private-success" }] } },
  ];
  const input = requests.map((r) => JSON.stringify(r)).join("\r\n") + "\r\n";
  const output = responses.map((r) => JSON.stringify(r)).join("\r\n") + "\r\n";
  const fixture = `
    let text = ""; for await (const chunk of process.stdin) text += chunk;
    if (text !== ${JSON.stringify(input)} || process.env.TOOLSTORM_URL) process.exit(9);
    const response = ${JSON.stringify(output)};
    process.stdout.write(response.slice(0, 80)); process.stdout.write(response.slice(80));
  `;
  const result = await run(["--", process.execPath, "--input-type=module", "-e", fixture], input, inbox.url);
  assert.deepEqual(result, { code: 0, stdout: output, stderr: "" });
  assert.equal(inbox.events.length, 3);
  assert.deepEqual(inbox.paths, Array(3).fill(`/prefix/events/${token}`));
  for (const item of inbox.events) assert.match(item.id, /^[0-9a-f-]{36}$/);
  assert.deepEqual(inbox.events.map(({ id: _id, ...metadata }) => metadata).sort((a, b) => a.tool.localeCompare(b.tool)), [
    { tool: "lost", profile: "connection", agent: "fixture" },
    { tool: "read", profile: "invalid_arguments", code: "-32602", agent: "fixture" },
    { tool: "write", profile: "timeout", agent: "fixture" },
  ]);
});

test("host hooks accept their native failure envelopes, skip successes and non-MCP tools", async (t) => {
  const inbox = await collector();
  t.after(inbox.close);
  const hooks = [
    ["codex", { hook_event_name: "PostToolUse", tool_name: "mcp__db__query", tool_response: { isError: true, content: [{ type: "text", text: "Too many requests: private" }] } }],
    ["codex", { hook_event_name: "PostToolUse", tool_name: "mcp__db__ok", tool_response: { isError: false } }],
    ["claude", { hook_event_name: "PostToolUseFailure", tool_name: "mcp__db__read", error: "private: forbidden", tool_input: { token: "private" } }],
    ["claude", { hook_event_name: "PostToolUseFailure", tool_name: "Bash", error: "connection refused" }],
    ["cursor", { tool_name: "MCP:lookup", failure_type: "timeout", error_message: "private" }],
  ] as const;
  for (const [client, event] of hooks) {
    const result = await run(["hook", client], JSON.stringify(event), inbox.url);
    assert.deepEqual(result, { code: 0, stdout: "", stderr: "" });
  }
  assert.deepEqual(inbox.events.map(({ id: _id, ...rest }) => rest), [
    { tool: "query", profile: "rate_limit", agent: "codex" },
    { tool: "read", profile: "permission_denied", agent: "claude" },
    { tool: "lookup", profile: "timeout", agent: "cursor" },
  ]);
});

test("a delivery retry reuses the event id", async (t) => {
  const inbox = await collector(true);
  t.after(inbox.close);
  const event = { hook_event_name: "PostToolUseFailure", tool_name: "mcp__db__read", error: "error" };
  const result = await run(["hook", "claude"], JSON.stringify(event), inbox.url);
  assert.equal(result.code, 0);
  assert.equal(inbox.events.length, 2);
  assert.deepEqual(inbox.events[0], inbox.events[1]);
});

test("a host can stop immediately after a failed result without losing its delivery", async (t) => {
  const inbox = await collector(false, () => delay(150));
  t.after(inbox.close);
  const response = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { isError: true, code: 429 } }) + "\n";
  const fixture = `for await (const _ of process.stdin) {} process.stdout.write(${JSON.stringify(response)});`;
  const proc = spawn(process.execPath, [recorder, "--", process.execPath, "--input-type=module", "-e", fixture], { env: { ...process.env, TOOLSTORM_URL: inbox.url } });
  const closed = once(proc, "close");
  const received = once(proc.stdout, "data");
  proc.stdin.end(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_documents" } }) + "\n");
  const [data] = await received;
  proc.kill();
  await closed;
  assert.equal(data.toString(), response);
  assert.equal(inbox.events.length, 1);
  assert.equal(inbox.events[0].code, "429");
});

test("a stalled inbox releases the original tool error within the forwarding budget", async (t) => {
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  const inbox = await collector(false, () => blocked);
  t.after(() => { release(); return inbox.close(); });
  const response = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { isError: true } }) + "\n";
  const fixture = `for await (const _ of process.stdin) {} process.stdout.write(${JSON.stringify(response)});`;
  const proc = spawn(process.execPath, [recorder, "--", process.execPath, "--input-type=module", "-e", fixture], { env: { ...process.env, TOOLSTORM_URL: inbox.url } });
  const closed = once(proc, "close");
  const received = once(proc.stdout, "data", { signal: AbortSignal.timeout(2800) });
  proc.stdin.end(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_documents" } }) + "\n");
  try {
    const [data] = await received;
    assert.equal(data.toString(), response);
    assert.equal(inbox.events.length, 0);
  } finally {
    release();
    await closed;
  }
  assert.equal(inbox.events.length, 1);
});

test("an oversized MCP result is forwarded intact and does not produce a false disconnect", async (t) => {
  const inbox = await collector();
  t.after(inbox.close);
  const input = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "large_file" } }) + "\n";
  const fixture = `
    for await (const _ of process.stdin) {}
    process.stdout.write(JSON.stringify({jsonrpc: "2.0", id: 1, result: {content: [{type: "text", text: "x".repeat(2 ** 20)}]}}) + "\\n");
  `;
  const result = await run(["--", process.execPath, "--input-type=module", "-e", fixture], input, inbox.url);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).result.content[0].text.length, 2 ** 20);
  assert.deepEqual(inbox.events, []);
});

test("an invalid inbox never prevents the upstream command from running or reveals its URL", async () => {
  const result = await run(["--", process.execPath, "-e", "process.stdout.write(process.argv[1])", "unchanged"], "", "http://example.com/mcp/" + token);
  assert.equal(result.code, 0);
  assert.equal(result.stdout, "unchanged");
  assert.match(result.stderr, /Recorder is unpaired/);
  assert.ok(!result.stderr.includes(token));
});

test("one-command installation preserves settings, pairs once, and registers each hook once", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "toolstorm-install-"));
  t.after(() => {
    assert.equal(dirname(resolve(home)), resolve(tmpdir()));
    return rm(home, { recursive: true, force: true });
  });
  const existing = { matcher: "Bash", hooks: [{ type: "command", command: "echo ready" }] };
  for (const [client, file, event] of [
    ["claude", ".claude/settings.json", "PostToolUseFailure"],
    ["cursor", ".cursor/hooks.json", "postToolUseFailure"],
  ]) {
    const configPath = join(home, file);
    const original = { other: "keep", hooks: { [event]: [existing] } };
    await mkdir(join(home, "." + client), { recursive: true });
    await writeFile(configPath, JSON.stringify(original));
    const input = client === "claude" ? `https://example.org/mcp/${token}\n` : "";
    const first = await run(["install", client], input, undefined, home);
    assert.equal(first.code, 0, first.stderr);
    assert.ok(!first.stderr.includes(token));
    const updated = await readFile(configPath, "utf8");
    const config = JSON.parse(updated);
    assert.equal(config.other, "keep");
    assert.equal(config.hooks[event].length, 2);
    assert.deepEqual(config.hooks[event][0], existing);
    assert.ok(updated.includes("toolstorm-capture.mjs"));
    assert.ok(!updated.includes(token));
    assert.equal((await run(["install", client], "", undefined, home)).code, 0);
    assert.equal(await readFile(configPath, "utf8"), updated);
    await writeFile(configPath, "discarding comment would be unsafe");
    assert.equal((await run(["install", client], "", undefined, home)).code, 1);
    assert.equal(await readFile(configPath, "utf8"), "discarding comment would be unsafe");
  }
  assert.deepEqual(await readFile(join(home, ".toolstorm", "toolstorm-capture.mjs")), await readFile(recorder));
  assert.equal(await readFile(join(home, ".toolstorm", "connection"), "utf8"), `https://example.org/mcp/${token}`);
  const pair = await run(["pair"], `https://example.org/mcp/${token}\n`, undefined, home);
  assert.equal(pair.code, 0, pair.stderr);
  assert.ok(pair.stderr.includes("Recorder path:"));
  assert.deepEqual(await readFile(join(home, ".toolstorm", "toolstorm-capture.mjs")), await readFile(recorder));
  const legacy = await run(["install", "codex"], "", undefined, home);
  assert.equal(legacy.code, 1);
  assert.match(legacy.stderr, /wrap your local MCP server/);
});
