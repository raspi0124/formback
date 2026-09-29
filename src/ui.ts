import { targetTabId } from "./ui-context";
import {
  message,
  pageKey,
  type Settings,
  type Kind,
  type Status,
} from "./shared";
const get = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;
let settings: Settings,
  tab: chrome.tabs.Tab | undefined,
  url = "",
  origin = "";
const notice = (text: string) => {
  get("notice").textContent = text;
};
const warn = () =>
  confirm(
    "復元イベントにより、サイトが自動送信・画面遷移する場合があります。イベント発火を有効にしますか？",
  );
const tabsQuery = (query: chrome.tabs.QueryInfo) =>
  new Promise<chrome.tabs.Tab[]>((resolve) =>
    chrome.tabs.query(query, resolve),
  );
async function syncTarget() {
  const current =
    tab?.id === undefined
      ? undefined
      : await new Promise<chrome.tabs.Tab | undefined>((resolve) =>
          chrome.tabs.get(tab!.id!, (t) => {
            const error = chrome.runtime.lastError;
            resolve(error ? undefined : t);
          }),
        );
  tab = current;
  url =
    current?.url && /^https?:/.test(current.url) && !current.incognito
      ? pageKey(current.url)
      : "";
  origin = url ? new URL(url).origin : "";
  get("page").textContent = url || "対象のWebページがありません";
  for (const id of ["restore", "excluded", "siteEvents", "deletePage"])
    (get(id) as HTMLInputElement).disabled = !url;
  if (settings) {
    get<HTMLInputElement>("excluded").checked =
      settings.excluded.includes(origin);
    get<HTMLSelectElement>("siteEvents").value =
      settings.siteEvents[origin] === undefined
        ? "inherit"
        : settings.siteEvents[origin]
          ? "on"
          : "off";
  }
}
async function status() {
  await syncTarget();
  if (tab?.id === undefined || !url) {
    get("status").textContent =
      "ページ別の操作は、対象のWebページを開いて拡張メニューからFormbackを選んでください。";
    return;
  }
  chrome.tabs.sendMessage(
    tab.id,
    { type: "status" },
    { frameId: 0 },
    (response) => {
      const error = chrome.runtime.lastError;
      if (error || !response?.ok) {
        get("status").textContent =
          "ページを再読み込みするか、サイトへのアクセス許可を確認してください。";
        return;
      }
      const s = response.data as Status;
      get("status").textContent =
        `${s.saved ? "最終保存 " + new Date(s.saved).toLocaleTimeString("ja-JP") : "このタブではまだ保存していません"} · 復元 ${s.restored}件 · スキップ ${s.skipped}件${s.error ? " · 保存・復元エラー: " + s.error : ""}`;
    },
  );
}
async function load() {
  const state = await message({ type: "uiState" });
  settings = state.settings;
  await syncTarget();
  for (const key of ["enabled", "autoRestore", "events"] as const)
    get<HTMLInputElement>(key).checked = settings[key];
  for (const kind of ["text", "textarea", "select", "check"] as Kind[])
    get<HTMLInputElement>("kind-" + kind).checked = settings.kinds[kind];
  get<HTMLInputElement>("excluded").checked =
    settings.excluded.includes(origin);
  get<HTMLSelectElement>("siteEvents").value =
    settings.siteEvents[origin] === undefined
      ? "inherit"
      : settings.siteEvents[origin]
        ? "on"
        : "off";
  get("usage").textContent =
    `${state.pages.length}ページ · ${(state.bytes / 1024).toFixed(1)} KiB / 8 MiB`;
  get("pages").replaceChildren();
  if (location.pathname.endsWith("options.html"))
    for (const page of state.pages) {
      const row = document.createElement("div");
      row.className = "saved-page";
      const label = document.createElement("div");
      label.textContent = `${page.url} · ${page.count}項目 · ${new Date(page.updated).toLocaleString("ja-JP")}`;
      const button = document.createElement("button");
      button.className = "danger secondary";
      button.textContent = "削除";
      button.onclick = () => void remove(page.url);
      row.append(label, button);
      get("pages").append(row);
    }
  await status();
}
async function update(edit: (draft: Settings) => void) {
  const before = structuredClone(settings);
  edit(settings);
  try {
    await message({ type: "settings", settings });
    notice("設定を保存しました。");
    await load();
  } catch (e) {
    settings = before;
    notice(String(e));
    await load();
  }
}
async function remove(target?: string) {
  if (
    !confirm(
      target
        ? "このページの保存データを削除しますか？ 現在の入力欄の内容は消しません。"
        : "すべての保存データを削除しますか？ この操作は元に戻せません。",
    )
  )
    return;
  try {
    await message({ type: "delete", url: target });
    notice("保存データを削除しました。");
    await load();
  } catch (e) {
    notice(String(e));
  }
}
async function refreshPermission() {
  chrome.permissions.contains(
    { origins: ["http://*/*", "https://*/*"] },
    (granted) => {
      const error = chrome.runtime.lastError;
      get("accessNotice").hidden = !error && granted;
    },
  );
}
async function resolveTarget() {
  tab = undefined;
  const requestedTab = targetTabId(location.hash);
  if (requestedTab !== undefined) {
    tab = await new Promise<chrome.tabs.Tab | undefined>((resolve) =>
      chrome.tabs.get(requestedTab, (current) => {
        const error = chrome.runtime.lastError;
        resolve(error ? undefined : current);
      }),
    );
  } else if (!location.pathname.endsWith("options.html")) {
    tab = (await tabsQuery({ active: true, currentWindow: true }))[0];
  }
  // A settings tab must never guess another page from tabs.query's Android subset.
}
async function init() {
  if (location.pathname.endsWith("popup.html"))
    document.body.classList.add("popup");
  await resolveTarget();
  if (tab?.url && /^https?:/.test(tab.url) && !tab.incognito) {
    url = pageKey(tab.url);
    origin = new URL(url).origin;
  }
  get("page").textContent = url || "対象のWebページがありません";
  for (const id of ["restore", "excluded", "siteEvents", "deletePage"])
    (get(id) as HTMLInputElement).disabled = !url;
  await load();
  await refreshPermission();
  get("grantAccess").onclick = () => {
    // Invoke directly from a user gesture; Android does not expose desktop site-access controls.
    chrome.permissions.request(
      { origins: ["http://*/*", "https://*/*"] },
      (granted) => {
        const error = chrome.runtime.lastError;
        notice(
          error
            ? error.message || "権限を許可できませんでした。"
            : granted
              ? "サイトへのアクセスを許可しました。対象ページを再読み込みしてください。"
              : "権限は変更されませんでした。",
        );
        void refreshPermission();
      },
    );
  };
  chrome.permissions.onAdded.addListener(() => void refreshPermission());
  chrome.permissions.onRemoved.addListener(() => void refreshPermission());
  for (const key of ["enabled", "autoRestore", "events"] as const)
    get(key).onchange = () => {
      const checked = get<HTMLInputElement>(key).checked;
      if (key === "events" && checked && !warn()) {
        get<HTMLInputElement>(key).checked = false;
        return;
      }
      void update((s) => {
        s[key] = checked;
      });
    };
  for (const kind of ["text", "textarea", "select", "check"] as Kind[])
    get("kind-" + kind).onchange = () => {
      const checked = get<HTMLInputElement>("kind-" + kind).checked;
      void update((s) => {
        s.kinds[kind] = checked;
      });
    };
  get("excluded").onchange = () => {
    const checked = get<HTMLInputElement>("excluded").checked;
    void update((s) => {
      s.excluded = checked
        ? [...s.excluded, origin]
        : s.excluded.filter((o) => o !== origin);
    });
  };
  get("siteEvents").onchange = () => {
    const choice = get<HTMLSelectElement>("siteEvents").value;
    if (choice === "on" && !warn()) {
      void load();
      return;
    }
    void update((s) => {
      if (choice === "inherit") delete s.siteEvents[origin];
      else s.siteEvents[origin] = choice === "on";
    });
  };
  get("restore").onclick = () =>
    chrome.tabs.sendMessage(
      tab!.id!,
      { type: "restore" },
      { frameId: 0 },
      (response) => {
        const error = chrome.runtime.lastError;
        notice(
          error
            ? "このページでは復元できません。再読み込みと権限を確認してください。"
            : response?.ok
              ? "復元処理が完了しました。"
              : "復元できませんでした。",
        );
        void status();
      },
    );
  get("deletePage").onclick = () => void remove(url);
  get("deleteAll").onclick = () => void remove();
  get("settingsPage").onclick = () => {
    const hash = tab?.id !== undefined ? `#tab=${tab.id}` : "";
    chrome.tabs.create(
      { url: chrome.runtime.getURL("options.html") + hash },
      () => {
        const error = chrome.runtime.lastError;
        if (error) notice(error.message || "設定を開けませんでした。");
      },
    );
  };
  if (location.pathname.endsWith("options.html"))
    get("settingsPage").hidden = true;
  window.addEventListener("hashchange", () => {
    void resolveTarget()
      .then(load)
      .catch((e) => notice(String(e)));
  });
  setInterval(status, 1500);
  chrome.storage.onChanged.addListener((_changes, area) => {
    if (area === "local") void load().catch((e) => notice(String(e)));
  });
}
void init().catch((e) => notice(String(e)));
