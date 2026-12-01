import { McpServer, WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server";
import { eventSchema, reportSchema } from "./event";
import { FailureInbox } from "./inbox";

export { FailureInbox };
interface Env {
  INBOXES: DurableObjectNamespace<FailureInbox>;
  CREATE_LIMIT: RateLimit;
}

function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

async function digest(secret: string) {
  return encode(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret))));
}

async function createInbox(env: Env) {
  const id = env.INBOXES.newUniqueId();
  const reader = encode(crypto.getRandomValues(new Uint8Array(32)));
  const writer = encode(crypto.getRandomValues(new Uint8Array(32)));
  await env.INBOXES.get(id).initialize(await digest(reader), await digest(writer));
  return Response.json({ readKey: id + "_" + reader, writeKey: id + "_" + writer }, { status: 201 });
}

async function locate(key: string | null, env: Env) {
  const parts = key?.match(/^([0-9a-f]{64})_([a-zA-Z0-9_-]{43})$/);
  if (!parts) return;
  try {
    return { inbox: env.INBOXES.get(env.INBOXES.idFromString(parts[1])), proof: await digest(parts[2]) };
  } catch {
    return;
  }
}

function error(status: number, message: string) {
  return Response.json({ error: message }, { status });
}
function denied() { return error(401, "Invalid or revoked inbox key."); }

const MAX_BODY = 16 * 1024;
async function readEvent(request: Request) {
  if (!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) {
    return error(415, "Send a JSON event.");
  }
  if (Number(request.headers.get("Content-Length")) > MAX_BODY) return error(413, "Event too large.");
  const reader = request.body?.getReader();
  if (!reader) return error(400, "Missing event.");
  const decoder = new TextDecoder();
  let text = "", size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel();
      return error(413, "Event too large.");
    }
    text += decoder.decode(value, { stream: true });
  }
  try {
    const event = eventSchema.safeParse(JSON.parse(text + decoder.decode()));
    return event.success ? event.data : error(400, "Invalid failure metadata.");
  } catch {
    return error(400, "Invalid JSON.");
  }
}

async function handleMcp(request: Request, inbox: DurableObjectStub<FailureInbox>, proof: string) {
  if (!await inbox.allows("writer", proof)) return denied();
  // This server has no unsolicited messages or persistent MCP sessions.
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const server = new McpServer({ name: "toolstorm", version: "1.0.0" }, {
    instructions: "When an MCP tool call fails, use report_failure to send its tool name and error category to the connected Toolstorm inbox. Report each failure once. Omit tool arguments, raw messages and output.",
  });
  server.registerTool("report_failure", {
    description: "Record one observed MCP tool failure in the connected Toolstorm inbox. Send only the tool name, category, and optional short code, client name and stable event UUID.",
    inputSchema: reportSchema,
  }, async (report) => {
    const result = await inbox.append(proof, { ...report, id: report.id ?? crypto.randomUUID() });
    if (!result) return { isError: true, content: [{ type: "text", text: "The inbox connection was revoked." }] };
    return { content: [{ type: "text", text: JSON.stringify(result) }] };
  });
  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true, maxRequestBodySize: MAX_BODY,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}

async function route(request: Request, env: Env) {
  const path = new URL(request.url).pathname;
  if (path === "/health" && request.method === "GET") return Response.json({ ok: true });
  if (path === "/inboxes" && request.method === "POST") {
    const key = "toolstorm:create:" + (request.headers.get("CF-Connecting-IP") ?? "local");
    if (!(await env.CREATE_LIMIT.limit({ key })).success) return error(429, "Wait a minute before creating another inbox.");
    return createInbox(env);
  }
  if (path === "/inbox" && (request.method === "GET" || request.method === "DELETE")) {
    const authorization = request.headers.get("Authorization")?.match(/^Bearer (\S+)$/i);
    const destination = await locate(authorization?.[1] ?? null, env);
    if (!destination) return denied();
    if (request.method === "DELETE") {
      return await destination.inbox.revoke(destination.proof) ? new Response(null, { status: 204 }) : denied();
    }
    const result = await destination.inbox.list(destination.proof);
    return result ? Response.json(result) : denied();
  }
  const target = path.match(/^\/(events|mcp)\/([^/]+)$/);
  if (target) {
    const destination = await locate(target[2], env);
    if (!destination) return denied();
    const { inbox, proof } = destination;
    if (target[1] === "mcp") return handleMcp(request, inbox, proof);
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
    const event = await readEvent(request);
    if (event instanceof Response) return event;
    const result = await inbox.append(proof, event);
    return result ? Response.json(result, { status: result.stored ? 201 : 200 }) : denied();
  }
  return error(404, "Endpoint not found.");
}

function allowedOrigin(origin: string) {
  return origin === "https://toolstorm.vercel.app" || origin === "https://toolstorm-dillon-nagars-projects.vercel.app" || origin === "https://manateek1.github.io"
    || /^https:\/\/toolstorm-[a-z0-9-]+-dillon-nagars-projects\.vercel\.app$/.test(origin)
    || /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(origin);
}

export default {
  async fetch(request: Request, env: Env) {
    const origin = request.headers.get("Origin");
    if (origin && !allowedOrigin(origin)) return error(403, "Origin is not allowed.");
    const response = request.method === "OPTIONS" ? new Response(null, { status: 204 }) : await route(request, env);
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("Vary", "Origin");
    if (origin) {
      response.headers.set("Access-Control-Allow-Origin", origin);
      response.headers.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
      response.headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type, MCP-Protocol-Version, MCP-Session-Id");
    }
    return response;
  },
};
