# Toolstorm failure inbox

The HTTP service gives each inbox its own SQLite-backed Cloudflare Durable Object. The browser keeps the reader key. Agents and recorders get a separate write key. The database stores hashes of the two secrets and the latest 100 failure records. Deleting an inbox removes its data and revokes both keys.

## Local development

Use Node 22.12 or newer. From this directory run:

```sh
npm ci
npm run typecheck
npm test
npm run dev -- --ip 127.0.0.1 --port 8791 --log-level error
```

Wrangler runs the service and SQLite locally. Errors-only logging keeps capability URLs out of the normal development request log. The tests exercise the official MCP client, isolation between inboxes, revocation, SQLite persistence after eviction, idempotence, retention, origins and input validation.

## HTTP contract

| Request | Result |
| --- | --- |
| `GET /health` | Service health |
| `POST /inboxes` | Creates an empty inbox and returns `{readKey, writeKey}` |
| `GET /inbox` | Requires `Authorization: Bearer <readKey>`. Returns `{events}` in newest-first order |
| `DELETE /inbox` | Requires the reader key. Returns 204 after deletion |
| `POST /events/<writeKey>` | Stores recorder metadata and returns `{id, stored}` |
| `POST /mcp/<writeKey>` | Streamable HTTP MCP endpoint with one tool, `report_failure` |

An event contains `id` (UUID), `tool` and `profile`. It may include `code` and `agent`. The service assigns `createdAt`. The accepted profiles come from the app's error profile catalog. Use the same UUID on a recorder retry. Duplicate UUIDs in the retained inbox return `stored: false`. The MCP tool accepts the same fields and generates an ID when omitted. Unknown fields, unbounded messages and invalid identifiers are rejected.

## Deployment

The Worker configuration declares the SQLite migration and a per-location limit on inbox creation. It supports the [Workers Free plan with SQLite Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/). From this directory, `npm run deploy` publishes the Worker and its binding. The dashboard and capture clients use the HTTPS origin printed by Wrangler. The Worker accepts browser traffic from the Toolstorm production, project preview, GitHub Pages and loopback origins.

Workers observability is disabled because agent links contain write capabilities. Keep bearer keys and private connection links out of shared logs.
