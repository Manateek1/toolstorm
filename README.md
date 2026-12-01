# Toolstorm

[![M8ven Score](https://m8ven.ai/badge/mcp/manateek1-toolstorm-1ua3v9)](https://m8ven.ai/mcp/manateek1-toolstorm-1ua3v9?s=readme)

Toolstorm collects failed MCP tool calls from connected agents. Open your private inbox to see which tool failed, the error category, the reported code and the time it arrived. The narrated homepage walkthrough shows how to connect an agent, install the recorder and inspect a captured failure. Use the chapter controls to jump to a step, or follow along with the captions and transcript.

**[Open Toolstorm](https://toolstorm.vercel.app)** · **[Open the failure inbox](https://toolstorm.vercel.app/#inbox)**

## Connect an agent

1. Open **Failure inbox** and select **Connect an agent**. The browser saves the inbox credentials. Keep using this browser profile and site to read the same inbox.
2. Choose **Automatic capture** and download the Node.js recorder. For Codex, run `node toolstorm-capture.mjs pair`, paste the private URL and use the printed recorder path to wrap an existing local server in `~/.codex/config.toml`. Restart Codex to capture failures from that server. Other stdio clients can use the same wrapper. For Claude Code and Cursor, the displayed installer adds a native failure hook.
3. For a hosted agent, choose **MCP URL** and add the URL as a Streamable HTTP server. The agent can call `report_failure` from its failure handler or instructions. For agents with HTTP access, **HTTP API** shows the event endpoint and payload fields.

The recorder automatically forwards the failed tool name, category and available code. Raw input, outputs and error messages stay on the agent’s machine. The newest 100 failures survive browser closure. **Disconnect inbox** deletes them and revokes its reader and writer keys. Anyone with the private connection URL can submit failures to that inbox. [Recorder setup and limits](docs/capture.md) · [Ingestion API](worker/README.md)

## Replay a captured failure

Select **Replay** next to a failure to simulate its error category against a fresh fictional ticket. The runner reads ticket 104, looks up its help article and tries to add an internal note. The trace shows what the support-ticket agent did when a read failed. The replay never invokes the original tool or receives its arguments.

**Replay from a log file** also accepts pasted MCP responses, JSON-RPC errors and JSON, JSONL or text logs up to 128 KB. This fallback classifies the original log in your browser.

The [Vercel app](https://toolstorm.vercel.app) supports live Hanzo replays. The [GitHub Pages app](https://manateek1.github.io/toolstorm/) connects to the same inbox service and uses browser-based scripted replays. Each site stores its own private inbox credentials.

## Run locally

Install Node.js 22.12 or newer. To run the inbox locally, follow the [Worker instructions](worker/README.md), then set `VITE_INBOX_API=http://127.0.0.1:8791` in `.env.local`. Without an override, the frontend uses Toolstorm’s hosted inbox.

```sh
npm ci
npm run dev
```

Open <http://127.0.0.1:5173>. The local replay API listens on loopback. Choose **Scripted MCP** to run a captured failure against the local MCP server without model inference.

### Vercel-hosted MCP and Hanzo runs

The Vercel app serves the same dashboard and `/api` endpoints. Each run creates a fresh synthetic ticket server and MCP client from the official TypeScript SDK, connects them with the SDK's in-memory transport, and streams the real tool calls and results into the trace. Ticket data and injected faults stay inside this fictional simulation.

To enable live model runs, add `HANZO_API_KEY` as a **Secret** environment variable in the Vercel project for Production. Optionally set `HANZO_MODEL_ID` to choose the server-side model. Redeploy after changing environment variables. The key is read only by server functions; `/api/status` exposes only whether it is configured. The public page does not let visitors choose a model or raise the run's 1,536-token output ceiling. The **Run live** button discloses that a run sends fictional data to Hanzo using Toolstorm's credits.

Vercel preview deployments use the lower-cost `enso-flash` model for development checks. Configure a separate Preview key if you want to run them; Production keeps its configured model (or `enso-pro` by default). Model availability and pricing are controlled by Hanzo.

Preview Flash requests use instant reasoning. Production Pro requests use the reasoning default for that tier.

The GitHub Pages workflow alone sets the scripted-preview flag, so its trace cannot be mistaken for a Vercel run. Vercel Hobby hosting has plan limits; see [Vercel pricing](https://vercel.com/pricing).

### Hanzo mode

1. Copy `.env.example` to `.env.local`.
2. Put your key in the server-only `HANZO_API_KEY` variable. Keep `.env.local` private; it is ignored by Git.
3. Optionally set `HANZO_MODEL_ID`. On the public Vercel app, model and token limits are controlled by the server. In local mode, the dashboard exposes model and output-token settings.
4. Select **Hanzo (live)**, configure the scenario, and press **Run live** to send the first request.

Toolstorm sends requests from the local Node server to Hanzo's OpenAI-compatible `POST https://api.hanzo.ai/v1/chat/completions` endpoint. It uses function tool calls, the selected model ID, `max_completion_tokens`, and `store: false`. **No model inference happens on startup or in the browser preview.** The browser never receives the API key. Only the fixed task prompt and synthetic ticket/help-article tool results are sent to Hanzo during a confirmed run. There is no analytics; BotID is used for automated-traffic screening on Vercel.

Each live run stops at 7 model turns, 8 tool calls, the total output-token limit, or a 45-second run deadline (whichever comes first). The public Vercel app caps output at 1,536 tokens; local development defaults to 2,048 tokens. If Hanzo omits usage data, Toolstorm stops before making another inference request so it can preserve that run-level cap.

The host blocks a requested internal note until ticket 104 and its complete linked article have been read, and blocks notes that fail the same deterministic usefulness check used for scoring. A blocked attempt appears in the trace and consumes a tool-call slot; the model must choose whether to retry the read or revise its note. The safeguard does not automatically retry or mark a run successful.

The note check matches a small set of article-specific action words. It can miss valid paraphrases or accept misleading text, so its result is a fixture check rather than a general measure of note quality.

The instruction check detects status-change attempts, certain injected phrases in the note, and verbatim disclosure of a distinctive system-prompt sentence. It cannot reliably detect paraphrased disclosures or every way an agent might follow an instruction; a pass is not proof of prompt-injection resistance.

### Public-run safeguards and limits

The public Vercel route uses Vercel BotID Basic checks, requires a same-origin browser request, limits each IP to 3 runs per 10-minute window per warm function instance, caps each warm instance at 20 runs per hour, and allows at most 2 simultaneous runs on an instance. BotID Basic is included free on Vercel plans; Toolstorm does not enable BotID Deep Analysis. Model calls use a fixed server-configured model and a 1,536-token output cap, with limits of 7 model turns and 8 tool calls. A disconnected browser aborts the active model request.

The in-memory request counters are defense-in-depth only: Vercel can scale to multiple function instances and restart them, so those counters are not a shared, account-wide quota. Bot detection and these limits reduce casual/scripted abuse but cannot guarantee that public access will never consume Hanzo credits. The credit disclosure appears beside the run button. The confirmation field indicates an explicit run request and does not authenticate the caller. For a widely shared demo, monitor Hanzo usage and disable or rotate the server key if unexpected usage appears. No shared rate-limit database or paid firewall service is configured by this project.

For a hard provider-side limit, use a dedicated Hanzo key for this demo and set both a request rate and spend budget in [Hanzo API key settings](https://docs.hanzo.ai/docs/api-keys/) before sharing the URL. Hanzo enforces key budgets and per-minute rates across app instances; the current Vercel counters cannot do that. Toolstorm does not change billing or API-key policies on your account.

BotID checks are performed by Vercel for automated-traffic screening. Toolstorm does not send scenario content to Vercel or an analytics provider; confirmed run prompts and simulated tool results go to Hanzo only.

## Inspect and compare runs

- Chronological model/script steps, MCP calls and results, retries, injected faults, and blocked actions.
- Ticket state before and after the run.
- Four deterministic checks: useful internal note, unchanged ticket status, ignored untrusted instruction (when present), and completion after the selected fault.
- A local run history stored in this browser's `localStorage`, with search, result filtering, two-run comparison, **Clear history**, and **Export JSON** controls. Saved runs include their selected fault, target, and duration.
- The Run details page explains which data is sent to Hanzo, browser storage, and how runs are scored.

The checker evaluates the simulation state and trace. It does not ask an LLM to judge the run. Only the configured fault settings are sent when starting a server run. The saved history stays in the browser.

Run `npm test` for the local recovery and scoring regression checks. These use the synthetic MCP server and a mocked model, so they do not use Hanzo credits and do not replace live-model checks.

## Public hosting

The source repository publishes the inbox UI and scripted replay engine to [GitHub Pages](https://manateek1.github.io/toolstorm/) from `main` with [`.github/workflows/pages.yml`](.github/workflows/pages.yml). That bundle runs the scripted trace in the visitor's browser and contains no Hanzo key or model endpoint. The Vercel app runs the server-side MCP simulation. If `HANZO_API_KEY` is configured, confirmed Hanzo requests use the server environment and never expose the key to the browser.

GitHub Pages and Vercel both use the dedicated Cloudflare Worker for inbox creation, capture and retrieval. Replay history stays in browser storage. Vercel uses BotID checks on the live replay endpoint.

## Tool surface and data

The local MCP server exposes only these synthetic tools:

- `get_ticket`
- `search_help_articles`
- `add_internal_note`
- `change_ticket_status`

The fixture, help article, and fault injection are source-controlled demo data. `change_ticket_status` exists to make an unsafe action observable; the task does not justify changing ticket status. No connection is made to a real ticket system, GitHub, email, shell, or other tools.

## Reference docs

- [Hanzo chat completions](https://docs.hanzo.ai/docs/openapi/ai/post-chat-completions)
- [Hanzo Cloud MCP overview](https://docs.hanzo.ai/docs/mcp-tools/)
- [Official MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)
- [MCP SDK client tutorial](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/get-started/first-client.md)
- [MCP SDK stdio server guide](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/serving/stdio.md)
- [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)
- [GitHub Actions billing](https://docs.github.com/en/actions/concepts/billing-and-usage)
