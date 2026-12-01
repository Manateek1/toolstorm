import { parseErrorProfile, type ErrorProfile } from "../domain/errorProfiles";

export const INBOX_API = (import.meta.env.VITE_INBOX_API || "https://toolstorm-inbox.dillonnagar.workers.dev").replace(/\/+$/, "");
export const INBOX_STORAGE = `toolstorm.inbox.v1:${INBOX_API}`;
export class RevokedInbox extends Error {}

export interface InboxKeys { readKey: string; writeKey: string }
export interface CapturedFailure {
  id: string;
  createdAt: string;
  tool: string;
  profile: ErrorProfile;
  code?: string;
  agent?: string;
}

function validKeys(value: unknown): value is InboxKeys {
  if (!value || typeof value !== "object") return false;
  const { readKey, writeKey } = value as Partial<InboxKeys>;
  return [readKey, writeKey].every(key => typeof key === "string" && /^[A-Za-z0-9_-]{32,256}$/.test(key)) && readKey !== writeKey;
}

export function savedInbox(): InboxKeys | null {
  try {
    const keys: unknown = JSON.parse(localStorage.getItem(INBOX_STORAGE) || "null");
    return validKeys(keys) ? keys : null;
  } catch { return null; }
}

async function request(path: string, options: RequestInit = {}) {
  const response = await fetch(INBOX_API + path, {
    cache: "no-store", referrerPolicy: "no-referrer", credentials: "omit",
    ...options, signal: options.signal ?? AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    if (response.status === 401) throw new RevokedInbox("This inbox was disconnected. Connect an agent to create a new inbox.");
    if (response.status === 429) throw new Error("Too many requests. Try again in a moment.");
    throw new Error(`The inbox service returned HTTP ${response.status}. Try again.`);
  }
  return response;
}

export async function createInbox(): Promise<InboxKeys> {
  const keys: unknown = await (await request("/inboxes", { method: "POST" })).json();
  if (!validKeys(keys)) throw new Error("The service returned an invalid connection.");
  return keys;
}

export async function readInbox(keys: InboxKeys, signal: AbortSignal): Promise<CapturedFailure[]> {
  const body = await (await request("/inbox", { headers: { Authorization: "Bearer " + keys.readKey }, signal })).json();
  if (!Array.isArray(body.events)) throw new Error("The inbox response could not be read.");
  return body.events.filter((row: CapturedFailure | null) => row && typeof row.id === "string" && typeof row.tool === "string" &&
    typeof row.createdAt === "string" && Number.isFinite(Date.parse(row.createdAt)) && parseErrorProfile(row.profile));
}

export async function deleteInbox(keys: InboxKeys) {
  await request("/inbox", { method: "DELETE", headers: { Authorization: "Bearer " + keys.readKey } });
}
