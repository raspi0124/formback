export type Kind = "text" | "textarea" | "select" | "check";
export type Value = string | string[] | boolean;
export interface Settings {
  enabled: boolean;
  kinds: Record<Kind, boolean>;
  autoRestore: boolean;
  events: boolean;
  excluded: string[];
  siteEvents: Record<string, boolean>;
}
export const defaults: Settings = {
  enabled: true,
  kinds: { text: true, textarea: true, select: true, check: true },
  autoRestore: true,
  events: false,
  excluded: [],
  siteEvents: {},
};
export interface FieldRecord {
  kind: Kind;
  value: Value;
}
export interface PageRecord {
  fields: Record<string, FieldRecord>;
  updated: number;
}
export interface Database {
  schema: 1;
  epoch: number;
  revisions: Record<string, number>;
  settingsRevision: number;
  settings: Settings;
  pages: Record<string, PageRecord>;
}
export interface Token {
  epoch: number;
  page: number;
  settings: number;
}
export interface SiteSettings {
  active: boolean;
  kinds: Settings["kinds"];
  autoRestore: boolean;
  events: boolean;
}
export interface Snapshot {
  settings: SiteSettings;
  record?: PageRecord;
  token: Token;
}
export interface Status {
  saved: number;
  restored: number;
  skipped: number;
  error: string;
  eligible: number;
}
export const LIMIT = 8 * 1024 * 1024;
export const SITE_LIMIT = 6 * 1024 * 1024;
export const FIELD_LIMIT = 1024 * 1024;
export function pageKey(url: string): string {
  const u = new URL(url);
  if (!["http:", "https:"].includes(u.protocol))
    throw Error("対象外のページです");
  return u.origin + u.pathname;
}
export function active(settings: Settings, url: string): boolean {
  return settings.enabled && !settings.excluded.includes(new URL(url).origin);
}
export function eventsEnabled(settings: Settings, url: string): boolean {
  return settings.siteEvents[new URL(url).origin] ?? settings.events;
}
export function siteSettings(settings: Settings, url: string): SiteSettings {
  return {
    active: active(settings, url),
    kinds: settings.kinds,
    autoRestore: settings.autoRestore,
    events: eventsEnabled(settings, url),
  };
}
export function initialDB(): Database {
  return {
    schema: 1,
    epoch: 0,
    revisions: {},
    settingsRevision: 0,
    settings: structuredClone(defaults),
    pages: {},
  };
}
export function tokenFor(db: Database, key: string): Token {
  return {
    epoch: db.epoch,
    page: db.revisions[key] ?? 0,
    settings: db.settingsRevision,
  };
}
export function sameToken(a: Token, b: Token): boolean {
  return (
    a?.epoch === b.epoch && a?.page === b.page && a?.settings === b.settings
  );
}
export function validRecord(record: unknown): record is FieldRecord {
  if (!record || typeof record !== "object") return false;
  const { kind, value } = record as FieldRecord;
  return (
    ((kind === "text" || kind === "textarea") && typeof value === "string") ||
    (kind === "select" &&
      Array.isArray(value) &&
      value.every((v) => typeof v === "string")) ||
    (kind === "check" && typeof value === "boolean")
  );
}
export function mergeFields(
  previous: Record<string, FieldRecord>,
  incoming: Record<string, FieldRecord>,
  settings: Settings,
) {
  const out = { ...previous };
  for (const [key, record] of Object.entries(incoming)) {
    if (!validRecord(record) || !settings.kinds[record.kind]) continue;
    if (
      (record.kind === "text" || record.kind === "textarea") &&
      record.value === ""
    )
      continue;
    Object.defineProperty(out, key, {
      value: record,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}
// Callback APIs work in Firefox and Chrome without relying on recent Promise API additions.
export function message<T = any>(payload: unknown): Promise<T> {
  return new Promise((resolve, reject) =>
    chrome.runtime.sendMessage(payload, (response) => {
      const err = chrome.runtime.lastError;
      if (err) reject(Error(err.message));
      else if (!response?.ok)
        reject(Error(response?.error || "拡張との通信に失敗しました"));
      else resolve(response.data);
    }),
  );
}
