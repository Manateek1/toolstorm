import { useEffect, useRef, useState } from "react";
import { Check, Copy, Download, X } from "lucide-react";
import { INBOX_API, type InboxKeys } from "./lib/inbox";

const clients = ["Codex", "Claude Code", "Cursor", "Other"] as const;
type Client = typeof clients[number];
const hookClient = { "Claude Code": "claude", Cursor: "cursor" };
const base = import.meta.env.BASE_URL;
const codexExample = `[mcp_servers.documents]
command = "node"
args = [
  "/home/alex/.toolstorm/toolstorm-capture.mjs",
  "--", "node", "/srv/documents/server.mjs"
]`;

function CopyField({ value, label, secret = false }: { value: string; label: string; secret?: boolean }) {
  const [state, setState] = useState<"idle" | "copied" | "selected">("idle");
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { setState("idle"); }, [value]);
  async function copy() {
    try { await navigator.clipboard.writeText(value); setState("copied"); }
    catch { field.current?.focus(); field.current?.select(); setState("selected"); }
  }
  return <div className="copy-field">
    <div><strong>{label}</strong><button type="button" onClick={() => void copy()}>{state === "copied" ? <Check /> : <Copy />}<span aria-live="polite">{state === "copied" ? "Copied" : state === "selected" ? "Selected · copy now" : "Copy"}</span></button></div>
    <textarea aria-label={label} spellCheck={false} readOnly ref={field} rows={value.includes("\n") ? 6 : 2} value={value} className={secret ? "private-value" : undefined} />
  </div>;
}

export function Connection({ keys, onClose }: { keys: InboxKeys; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [client, setClient] = useState<Client>("Codex");
  const [method, setMethod] = useState<"auto" | "mcp" | "http">("auto");
  const url = `${INBOX_API}/mcp/${keys.writeKey}`;
  const wrapper = client === "Codex" || client === "Other";
  const config = client === "Codex" ? `codex mcp add toolstorm --url "${url}"`
    : client === "Claude Code" ? `claude mcp add --transport http toolstorm "${url}"`
    : client === "Cursor" ? JSON.stringify({ mcpServers: { toolstorm: { url } } }, null, 2) : url;

  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="failure-dialog connect-dialog" aria-labelledby="connect-title" onClose={onClose}>
    <header className="panel-heading"><h2 id="connect-title">Connect an agent</h2><button className="icon-button" aria-label="Close connection setup" onClick={() => dialog.current?.close()}><X /></button></header>
    <div className="connect-body">
      <div className="field"><label htmlFor="connection-agent">Agent</label><select id="connection-agent" value={client} onChange={e => setClient(e.target.value as Client)}>{clients.map(name => <option key={name}>{name}</option>)}</select></div>
      <div className="segmented connect-methods" aria-label="Connection method">
        <button aria-pressed={method === "auto"} onClick={() => setMethod("auto")}>Automatic capture</button>
        <button aria-pressed={method === "mcp"} onClick={() => setMethod("mcp")}>MCP URL</button>
        <button aria-pressed={method === "http"} onClick={() => setMethod("http")}>HTTP API</button>
      </div>
      {method === "auto" ? <>
        <p>{wrapper ? "Put the recorder in front of a local MCP server. It forwards failed tool calls to this inbox. Requires Node.js 22 or newer." : `Install a local hook to send failed MCP calls from ${client} to this inbox automatically. Requires Node.js 22 or newer.`}</p>
        <a className="button button--quiet recorder-download" href={base + "toolstorm-capture.mjs"} download="toolstorm-capture.mjs"><Download />Download recorder</a>
        <p>Run this command in the download folder. Paste the private URL below when prompted.</p>
        <CopyField label={wrapper ? "Pair recorder" : "Install hook"} value={wrapper ? "node toolstorm-capture.mjs pair" : `node toolstorm-capture.mjs install ${hookClient[client]}`} />
        <CopyField label="Private connection URL" value={url} secret />
        {client === "Codex" ? <>
          <p>Open <code>~/.codex/config.toml</code> and find the existing server. This example wraps <code>node /srv/documents/server.mjs</code>. Use the recorder path printed during pairing, followed by <code>--</code> and your server’s original command and arguments.</p>
          <CopyField label="Codex configuration example" value={codexExample} />
          <p>Keep the server’s name, working directory and environment settings. Restart Codex. Failures from that server will arrive here automatically. For a URL-only server, choose <b>MCP URL</b> for agent-reported failures.</p>
        </> : client === "Other" ? <p>Set the server command to <code>node</code>. Set its arguments to the recorder path printed during pairing, <code>--</code>, then the original command and its arguments. Keep the server’s environment settings and restart your client.</p>
          : <p>Restart {client} and enable the hook if prompted. Failures will appear here, including calls made while this page is closed.</p>}
        <small>Already paired with another inbox? Run <code>node toolstorm-capture.mjs pair</code> and enter this inbox’s URL.</small>
      </> : method === "mcp" ? <>
        <p>Add the private URL as a Streamable HTTP MCP server. It exposes <code>report_failure</code> for agents and workflows that can report errors.</p>
        <CopyField label="Private connection URL" value={url} secret />
        {client !== "Other" && <CopyField label={client === "Cursor" ? "Cursor mcp.json entry" : client + " command"} value={config} secret />}
        <p>Set your agent’s instructions to call <code>report_failure</code> when an MCP tool fails. For passive recording on supported local clients, use Automatic capture.</p>
      </> : <>
        <p>From a server-side error handler, send a JSON <code>POST</code> to this private URL. This works with agents that can make HTTP requests.</p>
        <CopyField label="Private event URL" value={`${INBOX_API}/events/${keys.writeKey}`} secret />
        <p>Include the tool name in <code>tool</code>, a UUID in <code>id</code>, and the category in <code>profile</code>. Reuse the UUID when retrying. Optional fields are <code>agent</code> and <code>code</code>.</p>
        <p>Accepted categories: <code>timeout</code>, <code>rate_limit</code>, <code>connection</code>, <code>invalid_arguments</code>, <code>permission_denied</code>, <code>unavailable</code>, and <code>tool_error</code>.</p>
      </>}
      <small>Anyone with this URL can submit failures to this inbox. Reading the inbox requires a separate key saved in this browser.</small>
    </div>
  </dialog>;
}
