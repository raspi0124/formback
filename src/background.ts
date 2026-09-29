import { isExtensionUI } from "./ui-context";
import {
  active,
  initialDB,
  LIMIT,
  mergeFields,
  pageKey,
  sameToken,
  tokenFor,
  type Database,
  type Settings,
} from "./shared";
function storageGet(): Promise<Database> {
  return new Promise((resolve, reject) =>
    chrome.storage.local.get("database", (result) => {
      const error = chrome.runtime.lastError;
      if (error) reject(Error(error.message));
      else if (result.database && result.database.schema !== 1)
        reject(Error("未対応の保存形式です。データは変更していません。"));
      else resolve(result.database ?? initialDB());
    }),
  );
}
function storageSet(database: Database): Promise<void> {
  if (new TextEncoder().encode(JSON.stringify(database)).length > LIMIT)
    return Promise.reject(
      Error(
        "保存容量の上限（8 MiB）です。設定から不要なデータを削除してください。",
      ),
    );
  return new Promise((resolve, reject) =>
    chrome.storage.local.set({ database }, () => {
      const error = chrome.runtime.lastError;
      if (error) reject(Error(error.message));
      else resolve();
    }),
  );
}
const root = chrome.runtime.getURL("");
const isUI = (sender: chrome.runtime.MessageSender) =>
  sender.id === chrome.runtime.id && isExtensionUI(sender.url, root);
function checkedSettings(s: Settings): Settings {
  if (
    !s ||
    typeof s.enabled !== "boolean" ||
    typeof s.autoRestore !== "boolean" ||
    typeof s.events !== "boolean" ||
    !["text", "textarea", "select", "check"].every(
      (k) => typeof s.kinds?.[k as keyof Settings["kinds"]] === "boolean",
    ) ||
    !Array.isArray(s.excluded) ||
    !s.excluded.every(
      (x) =>
        typeof x === "string" && new URL(x).origin === x && /^https?:/.test(x),
    ) ||
    !s.siteEvents ||
    !Object.entries(s.siteEvents).every(
      ([k, v]) =>
        /^https?:/.test(k) && new URL(k).origin === k && typeof v === "boolean",
    )
  )
    throw Error("設定値が不正です");
  return {
    enabled: s.enabled,
    autoRestore: s.autoRestore,
    events: s.events,
    kinds: { ...s.kinds },
    excluded: [...new Set(s.excluded)],
    siteEvents: { ...s.siteEvents },
  };
}
async function handle(msg: any, sender: chrome.runtime.MessageSender) {
  const ui = isUI(sender);
  if (sender.id !== chrome.runtime.id) throw Error("不正な送信元です");
  if (!ui && (!sender.tab || sender.frameId !== 0 || sender.tab.incognito))
    throw Error("対象外です");
  const db = await storageGet();
  if (msg.type === "uiState" && ui)
    return {
      settings: db.settings,
      pages: Object.entries(db.pages).map(([url, p]) => ({
        url,
        count: Object.keys(p.fields).length,
        updated: p.updated,
      })),
      bytes: new TextEncoder().encode(JSON.stringify(db)).length,
    };
  if (msg.type === "settings" && ui) {
    db.settings = checkedSettings(msg.settings);
    db.settingsRevision++;
    await storageSet(db);
    return db.settings;
  }
  if (msg.type === "delete" && ui) {
    if (msg.url) {
      const key = pageKey(msg.url);
      delete db.pages[key];
      db.revisions[key] = (db.revisions[key] ?? 0) + 1;
    } else {
      db.pages = {};
      db.revisions = {};
      db.epoch++;
    }
    await storageSet(db);
    return true;
  }
  if (ui) throw Error("未対応の操作です");
  // Firefox can retain the initial document URL in MessageSender after pushState.
  // Validate against the browser's current top-level tab URL, not the supplied key.
  const tab = await new Promise<chrome.tabs.Tab>((resolve, reject) =>
    chrome.tabs.get(sender.tab!.id!, (current) => {
      const error = chrome.runtime.lastError;
      if (error) reject(Error(error.message));
      else resolve(current);
    }),
  );
  if (
    tab.incognito ||
    !tab.url ||
    new URL(tab.url).origin !== new URL(sender.url!).origin
  )
    throw Error("ページが切り替わりました");
  const key = pageKey(tab.url);
  if (msg.key !== key) throw Error("ページが切り替わりました");
  const token = tokenFor(db, key);
  if (msg.type === "read")
    return {
      settings: db.settings,
      record: active(db.settings, key) ? db.pages[key] : undefined,
      token,
    };
  if (msg.type === "save") {
    if (!sameToken(token, msg.token) || !active(db.settings, key))
      return { stale: true };
    if (
      !msg.fields ||
      typeof msg.fields !== "object" ||
      Array.isArray(msg.fields)
    )
      throw Error("保存データが不正です");
    const fields = mergeFields(
      db.pages[key]?.fields ?? {},
      msg.fields,
      db.settings,
    );
    if (!Object.keys(fields).length) return { saved: 0 };
    const updated = Date.now();
    db.pages[key] = { fields, updated };
    await storageSet(db);
    return { saved: updated };
  }
  throw Error("未対応の操作です");
}
let queue: Promise<unknown> = Promise.resolve();
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const task = queue.then(() => handle(msg, sender));
  queue = task.catch(() => {});
  task.then(
    (data) => reply({ ok: true, data }),
    (error) => reply({ ok: false, error: String(error.message ?? error) }),
  );
  return true;
});
// Prevent content scripts from reading the entire database where supported.
chrome.storage.local.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" });
