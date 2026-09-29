import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { entries, valueOf, pristine, apply, compatible } from "../src/fields";
import {
  defaults,
  initialDB,
  mergeFields,
  pageKey,
  sameToken,
  tokenFor,
} from "../src/shared";
function dom(html: string) {
  const d = new JSDOM(html, { url: "https://example.test/edit?q=1" });
  Object.assign(globalThis, {
    HTMLOptGroupElement: d.window.HTMLOptGroupElement,
  });
  return d.window.document;
}
test("keys share queries but separate origins and paths", () => {
  assert.equal(
    pageKey("https://x.test/a?q=1#x"),
    pageKey("https://x.test/a?q=2#y"),
  );
  assert.notEqual(pageKey("https://x.test/a"), pageKey("http://x.test/a"));
  assert.notEqual(pageKey("https://x.test/a"), pageKey("https://x.test/b"));
});
test("blank text retains previous data but false and empty selection persist", () => {
  const old = { text: { kind: "text" as const, value: "old" } };
  assert.deepEqual(
    mergeFields(
      old,
      {
        text: { kind: "text", value: "" },
        check: { kind: "check", value: false },
        select: { kind: "select", value: [] },
      },
      defaults,
    ),
    {
      ...old,
      check: { kind: "check", value: false },
      select: { kind: "select", value: [] },
    },
  );
});
test("disabled kind preserves old data", () => {
  const s = structuredClone(defaults);
  s.kinds.text = false;
  assert.deepEqual(
    mergeFields({}, { x: { kind: "text", value: "new" } }, s),
    {},
  );
});
test("deletion and setting revision invalidate queued writes", () => {
  const db = initialDB();
  const t = tokenFor(db, "x");
  db.revisions.x = 1;
  assert.equal(sameToken(t, tokenFor(db, "x")), false);
  db.revisions = {};
  db.epoch++;
  assert.equal(sameToken(t, tokenFor(db, "x")), false);
  const t2 = tokenFor(db, "x");
  db.settingsRevision++;
  assert.equal(sameToken(t2, tokenFor(db, "x")), false);
});
test("sensitive fields, disabled fieldsets and form autocomplete off excluded", () => {
  const d = dom(
    '<form><input id="safe"><input id="password" type="password"><input id="card" autocomplete="cc-number"><input id="otp" autocomplete="one-time-code"><input id="file" type="file"><input id="h" type="hidden"><input id="ro" readonly><input id="off" autocomplete="OFF"><fieldset disabled><input id="d"></fieldset></form><form autocomplete="off"><input id="f"></form>',
  );
  assert.deepEqual(
    entries(d).map((e) => e.element.id),
    ["safe"],
  );
});
test("ambiguous fields/forms are not position matched", () => {
  assert.equal(
    entries(dom('<form><input name="x"><input name="x"></form>')).length,
    0,
  );
  assert.equal(
    entries(dom('<form><input name="x"></form><form><input name="x"></form>'))
      .length,
    0,
  );
});
test("reordered controls preserve identity; changed structure does not", () => {
  const a = entries(
    dom('<form id="f"><input id="a"><textarea id="b"></textarea></form>'),
  );
  const b = entries(
    dom('<form id="f"><textarea id="b"></textarea><input id="a"></form>'),
  );
  assert.equal(a[0].key, b[1].key);
  const c = entries(
    dom('<form id="f"><input id="a"><textarea id="c"></textarea></form>'),
  );
  assert.notEqual(a[0].key, c[0].key);
});
test("select supports empty and multiple selection, missing/duplicate options refused", () => {
  const d = dom(
    '<select id="s" multiple><option value="a">A</option><option value="b">B</option></select>',
  );
  const e = entries(d)[0];
  assert.equal(pristine(e.element, e.kind), true);
  assert.equal(
    compatible(e.element, { kind: "select", value: ["missing"] }),
    false,
  );
  apply(e.element, { kind: "select", value: ["a", "b"] });
  assert.deepEqual(valueOf(e.element, e.kind), ["a", "b"]);
  apply(e.element, { kind: "select", value: [] });
  assert.deepEqual(valueOf(e.element, e.kind), []);
  e.element.innerHTML =
    '<option value="a">A</option><option value="a">A2</option>';
  assert.equal(compatible(e.element, { kind: "select", value: ["a"] }), false);
});
test("text default is not overwritten, radio identities include values", () => {
  const a = entries(
    dom(
      '<form><input id="x" value="server"><input type="radio" name="r" value="a"><input type="radio" name="r" value="b"></form>',
    ),
  );
  assert.equal(pristine(a[0].element, "text"), false);
  assert.notEqual(a[1].key, a[2].key);
});
test("native restoration does not dispatch events or submit", () => {
  const d = dom(
    '<form><input id="x"><select id="s"><option value="a">A</option><option value="b">B</option></select></form>',
  );
  const seen: string[] = [];
  for (const name of ["input", "change", "submit", "focus", "click"])
    d.addEventListener(name, () => seen.push(name), true);
  for (const e of entries(d))
    apply(e.element, {
      kind: e.kind,
      value: e.kind === "select" ? ["b"] : "restored",
    });
  assert.deepEqual(seen, []);
});
