import { useEffect, useRef, useState } from "react";
import { Inbox, Link2, ArrowRight, FileUp, Radio } from "lucide-react";
import { ERROR_PROFILES } from "./domain/errorProfiles";
import { Connection } from "./Connection";
import { ImportFailure } from "./ImportFailure";
import { LoadingLines } from "./LoadingLines";
import type { ImportedFailure } from "./lib/importMcpFailure";
import { createInbox, deleteInbox, INBOX_STORAGE, readInbox, RevokedInbox, savedInbox, type CapturedFailure } from "./lib/inbox";
import "./inbox.css";

function errorText(error: unknown) {
  return error instanceof Error && error.name === "Error" ? error.message : "Couldn’t reach the inbox. Check your connection and try again.";
}

export function FailureInbox({ onReplay, busy }: { onReplay: (failure: Pick<ImportedFailure, "tool" | "profile">) => void; busy: boolean }) {
  const [keys, setKeys] = useState(savedInbox);
  const [events, setEvents] = useState<CapturedFailure[]>([]);
  const [setup, setSetup] = useState(false);
  const [manual, setManual] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const active = useRef(true);

  useEffect(() => { setEvents([]); setLoaded(false); setError(""); }, [keys]);

  useEffect(() => {
    active.current = true;
    const synchronize = (e: StorageEvent) => {
      if (e.key !== INBOX_STORAGE && e.key !== null) return;
      setKeys(savedInbox()); setSetup(false); setConfirmDelete(false);
    };
    window.addEventListener("storage", synchronize);
    return () => { active.current = false; window.removeEventListener("storage", synchronize); };
  }, []);

  useEffect(() => {
    let disposed = false;
    let timer = 0;
    let inflight = false;
    let delay = 4000;
    const controller = new AbortController();
    if (!keys) return;
    const inbox = keys;
    async function poll() {
      window.clearTimeout(timer);
      if (disposed || inflight || document.hidden) return;
      inflight = true;
      try {
        const rows = await readInbox(inbox, AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]));
        if (disposed) return;
        setEvents(rows); setLoaded(true); setError(""); delay = 4000;
      } catch (cause) {
        if (disposed) return;
        if (cause instanceof RevokedInbox) {
          try { localStorage.removeItem(INBOX_STORAGE); } catch { /* Session-only storage. */ }
          setKeys(null); setSetup(false); setConfirmDelete(false); setWarning(cause.message);
          return;
        }
        setError(errorText(cause)); delay = Math.min(delay * 2, 60000);
      } finally {
        inflight = false;
        if (!disposed && !document.hidden) timer = window.setTimeout(poll, delay);
      }
    }
    void poll();
    document.addEventListener("visibilitychange", poll); window.addEventListener("online", poll);
    return () => {
      disposed = true; controller.abort(); window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", poll); window.removeEventListener("online", poll);
    };
  }, [keys, refresh]);

  async function connect() {
    if (keys) { setSetup(true); return; }
    if (working) return;
    setWorking(true); setError("");
    try {
      const connection = await createInbox();
      try { localStorage.setItem(INBOX_STORAGE, JSON.stringify(connection)); }
      catch { setWarning("Browser storage is unavailable. This inbox will only be accessible until you leave the page."); }
      if (active.current) { setKeys(connection); setSetup(true); }
    } catch (cause) { setError(errorText(cause)); }
    finally { setWorking(false); }
  }

  async function disconnect() {
    if (!keys) return;
    setWorking(true);
    try {
      await deleteInbox(keys);
      try { localStorage.removeItem(INBOX_STORAGE); } catch { /* Session-only storage. */ }
      setKeys(null); setConfirmDelete(false); setWarning("");
    } catch (cause) { setError(errorText(cause)); }
    finally { setWorking(false); }
  }

  const loading = Boolean(keys && !loaded && !error);

  return <section className="failure-inbox" aria-labelledby="inbox-title">
    <header className="inbox-heading"><div><h1 id="inbox-title">Failure inbox</h1><p>Failed MCP calls from your connected agents.</p></div>
      <button className="button button--primary" onClick={() => void connect()} disabled={working}>{working && !keys ? <span className="button-spinner" aria-hidden="true" /> : <Link2 aria-hidden="true" />}{working && !keys ? "Creating inbox…" : "Connect an agent"}</button>
    </header>
    {warning && <p className="inbox-warning" role="status">{warning}</p>}
    {error && <div className="inbox-alert" role="alert">{error} {keys && <button className="text-button" onClick={() => { setError(""); setRefresh(r => r + 1); }}>Retry</button>}</div>}
    <section className="inbox-stream" aria-labelledby="calls-heading">
      <header><h2 id="calls-heading">Recent failures</h2><span className="stream-state" role="status"><i aria-hidden="true" className={loading ? "connecting" : keys && loaded && !error ? "online" : ""} />{!keys ? "No connection" : error ? "Updates paused" : loaded ? "Listening" : "Connecting…"}</span></header>
      {events.length ? <div className="failure-rows">
        <div className="failure-columns" aria-hidden="true"><span>Tool</span><span>Failure</span><span>Received</span><span /></div>
        <ul>{events.map(ev => <li key={ev.id}>
          <div><strong className="inbox-tool">{ev.tool}</strong><small>{ev.agent || "MCP client"}</small></div>
          <div><span className="failure-category">{ERROR_PROFILES[ev.profile].label}</span>{ev.code && <small>{ev.code}</small>}</div>
          <time dateTime={ev.createdAt} title={new Date(ev.createdAt).toLocaleString()}>{new Date(ev.createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</time>
          <button className="replay-link" onClick={() => onReplay(ev)} disabled={busy} aria-label={`Replay ${ev.tool} failure`}>Replay <ArrowRight aria-hidden="true" /></button>
        </li>)}</ul>
      </div> : <div className="inbox-empty">{keys ? <Radio aria-hidden="true" /> : <Inbox aria-hidden="true" />}
        <h3>{!keys ? "Your inbox starts here" : error ? "Waiting for a connection" : loaded ? "Listening for your first failure" : "Loading your inbox…"}</h3>
        {loading ? <LoadingLines /> : <p>{!keys ? "Connect an agent to capture its failed tool calls automatically." : error ? "Your saved connection will retry automatically." : "When a connected tool fails, its name, error category and code appear here."}</p>}
      </div>}
    </section>
    <div className="inbox-controls"><button className="button button--quiet" disabled={busy} onClick={() => setManual(true)}><FileUp aria-hidden="true" />Replay from a log file</button>
      {keys && <button className="text-button" disabled={working} onClick={() => setConfirmDelete(v => !v)}>Disconnect inbox</button>}
    </div>
    {confirmDelete && <div className="disconnect-confirm"><p>Delete up to 100 stored failures and revoke this inbox’s connection links?</p>
      <button className="button button--quiet" onClick={() => setConfirmDelete(false)} disabled={working}>Cancel</button><button className="button button--quiet" disabled={working} onClick={() => void disconnect()}>{working && <span className="button-spinner" aria-hidden="true" />}{working ? "Deleting inbox…" : "Delete inbox"}</button></div>}
    {setup && keys && <Connection keys={keys} onClose={() => setSetup(false)} />}
    {manual && <ImportFailure onApply={onReplay} onClose={() => setManual(false)} />}
  </section>;
}
