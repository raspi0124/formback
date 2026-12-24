import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { build } from "esbuild";
import { defaults, initialDB } from "../src/shared";
const bundle = await build({
  entryPoints: ["src/background.ts"],
  bundle: true,
  write: false,
  format: "iife",
});
function harness(database?: any) {
  let lastError: any,
    listener: any,
    failWrites = false;
  const chrome: any = {
    tabs: {
      get(_id: any, cb: any) {
        cb({ url: "https://example.test/edit", incognito: false });
      },
    },
    runtime: {
      id: "test-id",
      getURL: () => "chrome-extension://test-id/",
      get lastError() {
        return lastError;
      },
      onMessage: {
        addListener(fn: any) {
          listener = fn;
        },
      },
    },
    storage: {
      local: {
        get(_key: any, cb: any) {
          queueMicrotask(() =>
            cb(database ? { database: structuredClone(database) } : {}),
          );
        },
        set(value: any, cb: any) {
          queueMicrotask(() => {
            if (failWrites) lastError = { message: "disk unavailable" };
            else database = structuredClone(value.database);
            cb();
            lastError = undefined;
          });
        },
      },
    },
  };
  vm.runInNewContext(bundle.outputFiles[0].text, {
    chrome,
    URL,
    TextEncoder,
    structuredClone,
    Promise,
    Error,
    Date,
  });
  const sender = {
    id: "test-id",
    url: "https://example.test/edit",
    tab: { id: 1, incognito: false },
    frameId: 0,
  };
  const ui = { id: "test-id", url: "chrome-extension://test-id/options.html" };
  const send = (payload: any, from: any = sender) =>
    new Promise<any>((resolve) => listener(payload, from, resolve));
  return {
    send,
    ui,
    sender,
    get db() {
      return database;
    },
    set db(x) {
      database = x;
    },
    set fail(x: boolean) {
      failWrites = x;
    },
  };
}
test("real background bundle rejects stale writes after deletion", async () => {
  const h = harness();
  const s = await h.send({ type: "read", key: h.sender.url });
  await h.send({ type: "delete", url: h.sender.url }, h.ui);
  const result = await h.send({
    type: "save",
    key: h.sender.url,
    token: s.data.token,
    fields: { x: { kind: "text", value: "stale" } },
  });
  assert.equal(result.data.stale, true);
  assert.equal(h.db.pages[h.sender.url], undefined);
});
test("background serializes concurrent writes without losing other fields", async () => {
  const h = harness();
  const s = await h.send({ type: "read", key: h.sender.url });
  await Promise.all(
    ["a", "b"].map((x) =>
      h.send({
        type: "save",
        key: h.sender.url,
        token: s.data.token,
        fields: { [x]: { kind: "text", value: x } },
      }),
    ),
  );
  assert.deepEqual(Object.keys(h.db.pages[h.sender.url].fields).sort(), [
    "a",
    "b",
  ]);
});
test("failed storage reports failure and preserves previous data", async () => {
  const h = harness();
  let s = await h.send({ type: "read", key: h.sender.url });
  await h.send({
    type: "save",
    key: h.sender.url,
    token: s.data.token,
    fields: { x: { kind: "text", value: "old" } },
  });
  h.fail = true;
  const r = await h.send({
    type: "save",
    key: h.sender.url,
    token: s.data.token,
    fields: { x: { kind: "text", value: "new" } },
  });
  assert.equal(r.ok, false);
  assert.match(r.error, /disk unavailable/);
  assert.equal(h.db.pages[h.sender.url].fields.x.value, "old");
});
test("an oversized field is skipped without affecting other fields", async () => {
  const h = harness();
  const s = await h.send({ type: "read", key: h.sender.url });
  await h.send({
    type: "save",
    key: h.sender.url,
    token: s.data.token,
    fields: { x: { kind: "text", value: "keep" } },
  });
  const r = await h.send({
    type: "save",
    key: h.sender.url,
    token: s.data.token,
    fields: {
      large: { kind: "text", value: "あ".repeat(400 * 1024) },
      small: { kind: "text", value: "also kept" },
    },
  });
  assert.equal(r.ok, true);
  assert.equal(h.db.pages[h.sender.url].fields.small.value, "also kept");
  assert.match(r.data.error, /1 MiB/);
  assert.equal(h.db.pages[h.sender.url].fields.x.value, "keep");
  assert.equal(h.db.pages[h.sender.url].fields.large, undefined);
});
const filled = (sites: Record<string, number>) => {
  const db = initialDB();
  for (const [origin, mib] of Object.entries(sites))
    for (let i = 0; i < mib; i++)
      db.pages[`${origin}/${i}`] = {
        fields: { x: { kind: "text", value: "x".repeat(1024 * 1024 - 1024) } },
        updated: 1,
      };
  return db;
};
async function saveText(h: ReturnType<typeof harness>, value: string) {
  const s = await h.send({ type: "read", key: h.sender.url });
  return h.send({
    type: "save",
    key: h.sender.url,
    token: s.data.token,
    fields: { x: { kind: "text", value } },
  });
}
test("a long manuscript in one field is saved", async () => {
  const h = harness();
  const text = "あ".repeat(300_000);
  assert.equal((await saveText(h, text)).data.error, "");
  assert.equal(h.db.pages[h.sender.url].fields.x.value, text);
});
test("one site leaves room for others and keeps its existing drafts", async () => {
  const text = "x".repeat(100 * 1024);
  const own = harness(filled({ "https://example.test": 6 }));
  const r = await saveText(own, text);
  assert.equal(r.ok, false);
  assert.match(r.error, /6 MiB/);
  assert.equal(Object.keys(own.db.pages).length, 6);
  const other = harness(filled({ "https://other.test": 6 }));
  assert.equal((await saveText(other, text)).ok, true);
});
test("settings and deletion still work when storage is full", async () => {
  const h = harness(
    filled({ "https://a.test": 4, "https://b.test": 4, "https://c.test": 1 }),
  );
  const r = await saveText(h, "new");
  assert.equal(r.ok, false);
  assert.match(r.error, /8 MiB/);
  const settings = {
    ...structuredClone(defaults),
    excluded: ["https://a.test"],
  };
  assert.equal((await h.send({ type: "settings", settings }, h.ui)).ok, true);
  assert.deepEqual([...h.db.settings.excluded], ["https://a.test"]);
  assert.equal(
    (await h.send({ type: "delete", url: "https://c.test/0" }, h.ui)).ok,
    true,
  );
  assert.equal(h.db.pages["https://c.test/0"], undefined);
});
const fieldKey = (id: string) =>
  JSON.stringify([
    "form",
    JSON.stringify(["INPUT", "text", id, "", "", false]),
  ]);
test("startup removes only stored fields that must not be kept", async () => {
  const text = (value: string) => ({ kind: "text" as const, value });
  const db = initialDB();
  db.pages["https://example.test/edit"] = {
    fields: {
      [fieldKey("otp_code")]: text("a"),
      [fieldKey("shipping")]: text("b"),
      x: text("c"),
    },
    updated: 5,
  };
  db.pages["https://other.test/pay"] = {
    fields: { [fieldKey("cardCvv")]: text("d") },
    updated: 6,
  };
  const h = harness(db);
  const r = await h.send({ type: "read", key: h.sender.url });
  assert.deepEqual(Object.keys(h.db.pages), ["https://example.test/edit"]);
  assert.deepEqual(Object.keys(r.data.record.fields), [
    fieldKey("shipping"),
    "x",
  ]);
  assert.equal(h.db.pages[h.sender.url].updated, 5);
  assert.deepEqual({ ...r.data.token }, { epoch: 0, page: 0, settings: 0 });
});
test("a page can drop its own stored fields and no others", async () => {
  const db = initialDB();
  for (const url of ["https://example.test/edit", "https://other.test/"])
    db.pages[url] = {
      fields: {
        a: { kind: "text", value: "a" },
        b: { kind: "text", value: "b" },
      },
      updated: 1,
    };
  const h = harness(db);
  const forget = (key: string) =>
    h.send({ type: "forget", key, fields: ["a"] });
  assert.equal((await forget(h.sender.url)).ok, true);
  assert.equal((await forget("https://other.test/")).ok, false);
  assert.deepEqual(Object.keys(h.db.pages[h.sender.url].fields), ["b"]);
  assert.equal(Object.keys(h.db.pages["https://other.test/"].fields).length, 2);
});
test("pages receive only the settings that apply to them", async () => {
  const db = initialDB();
  db.settings.excluded = ["https://hidden.test"];
  db.settings.siteEvents = { "https://example.test": true };
  const h = harness(db);
  const r = await h.send({ type: "read", key: h.sender.url });
  assert.deepEqual(JSON.parse(JSON.stringify(r.data.settings)), {
    active: true,
    kinds: defaults.kinds,
    autoRestore: true,
    events: true,
  });
});
test("page scripts, child frames, private tabs and forged page keys cannot read drafts", async () => {
  const h = harness();
  for (const sender of [
    { ...h.sender, id: "other" },
    { ...h.sender, frameId: 1 },
    { ...h.sender, tab: { incognito: true } },
    { ...h.sender, url: "https://other.test/edit" },
  ]) {
    assert.equal(
      (await h.send({ type: "read", key: h.sender.url }, sender)).ok,
      false,
    );
  }
  assert.equal((await h.send({ type: "uiState" })).ok, false);
});
test("disabled kind, exclusion and settings revision block saving", async () => {
  const h = harness();
  const s = await h.send({ type: "read", key: h.sender.url });
  await h.send(
    {
      type: "settings",
      settings: { ...structuredClone(defaults), enabled: false },
    },
    h.ui,
  );
  assert.equal(
    (
      await h.send({
        type: "save",
        key: h.sender.url,
        token: s.data.token,
        fields: { x: { kind: "text", value: "blocked" } },
      })
    ).data.stale,
    true,
  );
  assert.equal(h.db.pages[h.sender.url], undefined);
});
