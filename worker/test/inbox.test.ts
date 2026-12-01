import { env, exports } from "cloudflare:workers";
import { evictDurableObject } from "cloudflare:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { expect, test } from "vitest";
import { EVENT_LIMIT } from "../src/inbox";

const base = "https://test.local";
function request(path: string, init?: RequestInit) {
  return exports.default.fetch(new Request(base + path, init));
}
async function create() {
  const response = await request("/inboxes", { method: "POST" });
  expect(response.status).toBe(201);
  return await response.json() as { readKey: string; writeKey: string };
}
function open(key: string, method = "GET") {
  return request("/inbox", { method, headers: { Authorization: "Bearer " + key } });
}
function record(key: string, event: unknown) {
  return request("/events/" + key, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(event),
  });
}
const failure = () => ({ id: crypto.randomUUID(), tool: "calendar_search", profile: "rate_limit", code: "429" });

test("official MCP client initializes, discovers and reports a failure", async () => {
  const keys = await create();
  const client = new Client({ name: "sdk-test", version: "1" });
  const transport = new StreamableHTTPClientTransport(new URL(base + "/mcp/" + keys.writeKey), {
    fetch: (input, init) => exports.default.fetch(new Request(input, init)),
  });
  try {
    await client.connect(transport);
    expect((await client.listTools()).tools.map(t => t.name)).toEqual(["report_failure"]);
    const input = failure();
    const result = await client.callTool({ name: "report_failure", arguments: input });
    expect(result.isError).toBeFalsy();
    expect((await open(keys.readKey)).status).toBe(200);
    expect(await (await open(keys.readKey)).json()).toMatchObject({ events: [input] });
    expect((await client.callTool({ name: "report_failure", arguments: { ...input, profile: "invented" } })).isError).toBe(true);
  } finally {
    await client.close();
  }
});

test("inboxes isolate read and write capabilities and survive eviction", async () => {
  const a = await create(), b = await create();
  const event = failure();
  expect(await (await record(a.writeKey, event)).json()).toEqual({ id: event.id, stored: true });
  expect(await (await record(a.writeKey, event)).json()).toEqual({ id: event.id, stored: false });
  expect((await record(a.readKey, event)).status).toBe(401);
  expect((await open(a.writeKey)).status).toBe(401);
  const namespace = env.INBOXES;
  await evictDurableObject(namespace.get(namespace.idFromString(a.readKey.slice(0, 64))));
  expect(await (await open(a.readKey)).json()).toMatchObject({ events: [event] });
  expect(await (await open(b.readKey)).json()).toEqual({ events: [] });
  expect((await open(a.writeKey, "DELETE")).status).toBe(401);
  expect((await open(a.readKey, "DELETE")).status).toBe(204);
  expect((await open(a.readKey)).status).toBe(401);
  expect((await record(a.writeKey, event)).status).toBe(401);
  expect((await request("/mcp/" + a.writeKey, { method: "POST" })).status).toBe(401);
});

test("inbox accepts bounded metadata and retains the newest 100 unique events", async () => {
  const keys = await create();
  expect((await record(keys.writeKey, { ...failure(), arguments: { prompt: "private" } })).status).toBe(400);
  expect((await record(keys.writeKey, { ...failure(), tool: "https://host/path?token=private" })).status).toBe(400);
  expect((await record(keys.writeKey, { ...failure(), tool: "x".repeat(17000) })).status).toBe(413);
  const events = Array.from({ length: EVENT_LIMIT + 1 }, failure);
  for (const event of events) expect((await record(keys.writeKey, event)).status).toBe(201);
  const listed = await (await open(keys.readKey)).json() as { events: { id: string }[] };
  expect(listed.events.map(row => row.id)).toEqual(events.slice(1).reverse().map(row => row.id));
});

test("browser access allows Toolstorm and rejects unrelated origins", async () => {
  const origin = "https://toolstorm.vercel.app";
  const preflight = await request("/inbox", { method: "OPTIONS", headers: { Origin: origin } });
  expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe(origin);
  expect((await request("/inboxes", { method: "POST", headers: { Origin: "https://example.net" } })).status).toBe(403);
  expect((await open("bogus")).status).toBe(401);
});
