import {
  message,
  pageKey,
  type Snapshot,
  type Status,
  type FieldRecord,
  type Token,
} from "./shared";
import {
  apply,
  compatible,
  entries,
  equal,
  pristine,
  privateKeys,
  isPrivate,
  rememberPasswords,
  valueOf,
  type Control,
  type Entry,
} from "./fields";
// A document with an opaque origin does not share drafts with its URL's origin.
if (
  window.top === window &&
  /^https?:$/.test(location.protocol) &&
  window.origin !== "null"
)
  start();
function start() {
  let key = pageKey(location.href),
    generation = 0,
    snapshot: Snapshot | undefined;
  let touched = new WeakSet<Element>(),
    restored = new WeakSet<Element>(),
    composing = new WeakSet<Element>();
  let dirty = new Set<Control>();
  let pendingToken: Token | undefined;
  let debounce: ReturnType<typeof setTimeout> | undefined,
    maxWait: ReturnType<typeof setTimeout> | undefined;
  let restoring = false,
    busy = false,
    rerun = false,
    // Not every key or IME counts as activation in every browser.
    interacted = false;
  const status: Status = {
    saved: 0,
    restored: 0,
    skipped: 0,
    error: "",
    eligible: 0,
  };
  function fail(error: unknown) {
    status.error = error instanceof Error ? error.message : String(error);
  }
  function cancel() {
    clearTimeout(debounce);
    clearTimeout(maxWait);
    debounce = maxWait = undefined;
    dirty.clear();
    pendingToken = undefined;
  }
  function changePage() {
    const next = pageKey(location.href);
    if (key === next) return false;
    generation++;
    key = next;
    snapshot = undefined;
    cancel();
    touched = new WeakSet();
    restored = new WeakSet();
    composing = new WeakSet();
    Object.assign(status, {
      saved: 0,
      restored: 0,
      skipped: 0,
      error: "",
      eligible: 0,
    });
    void refresh();
    return true;
  }
  function forgetPrivate() {
    const stored = snapshot?.record?.fields ?? {};
    const fields = privateKeys(document, Object.keys(stored));
    if (!fields.length) return;
    for (const field of fields) delete stored[field];
    message({ type: "forget", key, fields }).catch(fail);
  }
  async function refresh() {
    const gen = generation,
      requestKey = key;
    try {
      const next = await message<Snapshot>({ type: "read", key: requestKey });
      if (generation !== gen || pageKey(location.href) !== requestKey) return;
      if (
        snapshot &&
        (next.token.epoch !== snapshot.token.epoch ||
          next.token.page !== snapshot.token.page ||
          next.token.settings !== snapshot.token.settings)
      )
        cancel();
      snapshot = next;
      forgetPrivate();
      if (next.settings.autoRestore) await restore(false);
    } catch (e) {
      fail(e);
    }
  }
  async function restore(manual: boolean): Promise<Status> {
    if (changePage()) return status;
    if (busy) {
      rerun = true;
      return status;
    }
    busy = true;
    const gen = generation;
    try {
      // Capture live state before the asynchronous read, protecting edits and page updates during it.
      const captured = new Map(
        entries(document).map((e) => [e.element, valueOf(e.element, e.kind)]),
      );
      const next = await message<Snapshot>({ type: "read", key });
      if (gen !== generation || pageKey(location.href) !== key) return status;
      snapshot = next;
      if (!next.settings.active || (!manual && !next.settings.autoRestore))
        return status;
      const all = entries(document);
      status.eligible = all.filter((e) => next.settings.kinds[e.kind]).length;
      let skipped = 0;
      const pending: { entry: Entry; record: FieldRecord }[] = [];
      for (const entry of all) {
        const { element, kind } = entry,
          record = next.record?.fields[entry.key];
        if (!record || !next.settings.kinds[kind] || restored.has(element))
          continue;
        if (
          touched.has(element) ||
          composing.has(element) ||
          !captured.has(element) ||
          !equal(captured.get(element)!, valueOf(element, kind)) ||
          !pristine(element, kind) ||
          !compatible(element, record)
        ) {
          skipped++;
          continue;
        }
        pending.push({ entry, record });
      }
      // Radio groups are atomic: never change an already touched sibling indirectly.
      const blocked = new Set<string>();
      for (const { entry } of pending) {
        const el = entry.element;
        if (el.type !== "radio" || !el.name) continue;
        const siblings = all.filter(
          (e) =>
            e.element.type === "radio" &&
            e.element.form === el.form &&
            e.element.name === el.name,
        );
        if (
          siblings.some(
            (e) => !pending.some((p) => p.entry.element === e.element),
          ) ||
          pending.filter(
            (p) =>
              siblings.some((e) => e.element === p.entry.element) &&
              p.record.value === true,
          ).length > 1
        ) {
          for (const sibling of siblings) blocked.add(sibling.key);
        }
      }
      restoring = true;
      const changed: Control[] = [];
      const before = new Map(
        pending.map((p) => [
          p.entry.element,
          valueOf(p.entry.element, p.entry.kind),
        ]),
      );
      for (const { entry, record } of pending) {
        if (blocked.has(entry.key)) {
          skipped++;
          continue;
        }
        apply(entry.element, record);
        restored.add(entry.element);
      }
      for (const { entry } of pending) {
        if (
          !blocked.has(entry.key) &&
          !equal(before.get(entry.element)!, valueOf(entry.element, entry.kind))
        )
          changed.push(entry.element);
      }
      status.restored += changed.length;
      status.skipped = skipped;
      if (next.settings.events)
        for (const el of changed) {
          if (pageKey(location.href) !== key || !el.isConnected) break;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        }
    } catch (e) {
      fail(e);
    } finally {
      restoring = false;
      busy = false;
      if (rerun) {
        rerun = false;
        void restore(false);
      }
    }
    return status;
  }
  async function save() {
    clearTimeout(debounce);
    clearTimeout(maxWait);
    debounce = maxWait = undefined;
    // Keep changes pending until the user has interacted with the page.
    if (!interacted && navigator.userActivation?.hasBeenActive === false)
      return;
    if (changePage()) return;
    if (!snapshot) await refresh();
    if (!snapshot || !snapshot.settings.active) {
      dirty.clear();
      pendingToken = undefined;
      return;
    }
    const captureToken = pendingToken ?? snapshot.token;
    pendingToken = undefined;
    const gen = generation,
      fields: Record<string, FieldRecord> = {};
    for (const e of entries(document)) {
      if (
        !dirty.has(e.element) ||
        composing.has(e.element) ||
        !snapshot.settings.kinds[e.kind]
      )
        continue;
      const value = valueOf(e.element, e.kind);
      if ((e.kind === "text" || e.kind === "textarea") && value === "")
        continue;
      fields[e.key] = { kind: e.kind, value };
    }
    dirty.clear();
    if (!Object.keys(fields).length) return;
    try {
      const result = await message({
        type: "save",
        key,
        fields,
        token: captureToken,
      });
      if (gen !== generation) return;
      if (result.stale) {
        await refresh();
        return;
      }
      if (result.saved) status.saved = result.saved;
      status.error = result.error;
    } catch (e) {
      fail(e);
    }
  }
  function schedule(el: Control) {
    if (isPrivate(el)) return;
    if (!dirty.size) pendingToken = snapshot?.token;
    dirty.add(el);
    clearTimeout(debounce);
    debounce = setTimeout(save, 300);
    if (!maxWait) maxWait = setTimeout(save, 1000);
  }
  function onEdit(event: Event) {
    if (!event.isTrusted || restoring) return;
    changePage();
    const el = event.target;
    if (!(
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      el instanceof HTMLSelectElement
    ))
      return;
    touched.add(el);
    if (el.type === "radio" && el.name)
      for (const e of entries(document)) {
        if (
          e.element.type === "radio" &&
          e.element.name === el.name &&
          e.element.form === el.form
        ) {
          touched.add(e.element);
          schedule(e.element);
        }
      }
    if (!composing.has(el)) schedule(el);
  }
  document.addEventListener("input", onEdit, true);
  document.addEventListener("change", onEdit, true);
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.isTrusted) interacted = true;
    },
    true,
  );
  document.addEventListener(
    "compositionstart",
    (e) => {
      if (e.isTrusted && e.target instanceof Element) {
        interacted = true;
        composing.add(e.target);
        touched.add(e.target);
      }
    },
    true,
  );
  document.addEventListener(
    "compositionend",
    (e) => {
      // Chrome can report isTrusted=false for this event, so rely on the start.
      if (e.target instanceof Element && composing.delete(e.target))
        schedule(e.target as Control);
    },
    true,
  );
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && dirty.size) void save();
  });
  window.addEventListener("pagehide", () => {
    if (dirty.size) void save();
  });
  let mutationTimer: ReturnType<typeof setTimeout> | undefined;
  new MutationObserver((records) => {
    rememberPasswords(records);
    if (records.every((r) => r.type === "attributes")) return;
    clearTimeout(mutationTimer);
    mutationTimer = setTimeout(() => {
      if (changePage()) return;
      forgetPrivate();
      if (snapshot?.settings.autoRestore) void restore(false);
    }, 100);
  }).observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributeFilter: ["type", "id", "name"],
    attributeOldValue: true,
  });
  setInterval(changePage, 200);
  window.addEventListener("popstate", changePage);
  window.addEventListener("hashchange", changePage);
  chrome.storage.onChanged.addListener((_changes, area) => {
    if (area === "local") void refresh();
  });
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return;
    if (msg.type === "status") {
      reply({ ok: true, data: status });
      return;
    }
    if (msg.type === "restore") {
      restore(true).then((data) => reply({ ok: true, data }));
      return true;
    }
  });
  void refresh();
}
