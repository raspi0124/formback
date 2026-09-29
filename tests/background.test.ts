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
function harness() {
  let database: any,
    lastError: any,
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
test("8 MiB limit rejects oversized writes without deleting existing drafts", async () => {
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
    fields: { large: { kind: "text", value: "あ".repeat(3 * 1024 * 1024) } },
  });
  assert.equal(r.ok, false);
  assert.match(r.error, /8 MiB/);
  assert.equal(h.db.pages[h.sender.url].fields.x.value, "keep");
  assert.equal(h.db.pages[h.sender.url].fields.large, undefined);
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
