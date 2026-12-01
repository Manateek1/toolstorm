# Automatic MCP failure capture

Open your Toolstorm inbox, choose **Connect an agent**, and download the recorder. It runs on Node.js 22 or newer. Use one capture method per tool to avoid reporting the same call twice.

## Install a local agent hook

From your download directory, run the command for your client. Paste the inbox’s private MCP URL at the first prompt. Further installs reuse that pairing.

| Client | Install command | User configuration |
| --- | --- | --- |
| Codex | `node toolstorm-capture.mjs install codex` | `~/.codex/hooks.json` or the hooks file in the configured Codex home |
| Claude Code | `node toolstorm-capture.mjs install claude` | `~/.claude/settings.json` or the settings file in `CLAUDE_CONFIG_DIR` |
| Cursor | `node toolstorm-capture.mjs install cursor` | `~/.cursor/hooks.json` |

Restart the client. In Codex, review and trust the new hook in `/hooks`. The installer copies the recorder into `~/.toolstorm/toolstorm-capture.mjs` and adds a command to the client’s existing JSON settings. The agent must be able to launch `node`. To change inboxes, run `node toolstorm-capture.mjs pair` and paste the new private URL. To disconnect a client, remove its Toolstorm hook from the configuration file above.

Codex’s `PostToolUse` hook reads the MCP result. Claude Code’s `PostToolUseFailure` and Cursor’s `postToolUseFailure` hooks report execution failures. Capture starts after setup and covers the events each client exposes. A hosted agent runs its hooks on its own machine. [Codex hooks](https://developers.openai.com/codex/hooks) · [Claude Code hooks](https://code.claude.com/docs/en/hooks) · [Cursor hooks](https://cursor.com/docs/hooks)

## Wrap a stdio MCP server

Use the wrapper with clients that launch an MCP server as a local process. Save the recorder at a stable path and run `node toolstorm-capture.mjs pair` once. In your existing server entry, set the command to `node`. Set its argument list to the recorder’s absolute path, `--`, the original executable, then its original arguments. Keep the existing server environment and working directory.

For example, if the server launches as `node /srv/calendar/server.mjs --readonly` and the recorder is saved in `/home/alex/tools`, the configuration becomes:

```json
{
  "command": "node",
  "args": [
    "/home/alex/tools/toolstorm-capture.mjs",
    "--",
    "node",
    "/srv/calendar/server.mjs",
    "--readonly"
  ]
}
```

On Windows, use an executable such as `node.exe` or the original executable’s JavaScript entry point. The recorder supports the Windows `npm` and `npx` shims bundled with Node. Set `TOOLSTORM_URL` in the recorder’s environment for a per-server connection override. The optional `TOOLSTORM_AGENT` label appears in the inbox.

The wrapper forwards stdio in both directions. It correlates responses by JSON-RPC request ID and captures tool error results, protocol errors on tool calls, and calls interrupted by a server disconnect. The host’s cancellation notification removes a pending call from capture.

## What reaches the inbox

The recorder sends the tool name, error category, event ID, and available numeric error code and client label. It uses the error text locally to classify the failure. Tool arguments, returned content, prompts and connection credentials stay out of the event body. Anyone with the private MCP URL can submit events to that inbox.

Each event gets one retry for network errors, rate limiting, or server errors. Delivery runs alongside the stdio pipe. The recorder inspects frames and hook payloads up to 1 MiB, tracks up to 2,048 concurrent tool calls, and buffers up to 128 waiting deliveries in memory. A prolonged outage or a burst exceeding these limits can leave gaps in capture.
