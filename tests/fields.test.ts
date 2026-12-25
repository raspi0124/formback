import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import {
  entries,
  valueOf,
  pristine,
  apply,
  compatible,
  hasPrivateName,
  privateKeys,
  rememberPasswords,
} from "../src/fields";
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
const privateNames = [
  "otp_code",
  "sms_otp",
  "smsOTP",
  "OTPCode",
  "OTPcode",
  "otp1",
  "totp",
  "pin",
  "PIN",
  "pin_code",
  "pinCode",
  "pincode",
  "user-pin",
  "cvv",
  "cvv2",
  "card_cvv",
  "cardCvv",
  "cardcvc",
  "securityCode",
  "security_code",
  "card_code",
  "card_no",
  "cardNo",
  "ccnum",
  "cc_number",
  "billingccnumber",
  "card-number",
  "cardNumber2",
  "creditcard",
  "cardExpiry",
  "cc-exp",
  "pwd",
  "new_pwd",
  "user_password",
  "passWord",
  "PASSword",
  "pass-code",
  "clientSecret",
  "csrfToken",
  "one_time_code",
  "verificationCode",
  "confirmation_code",
  "auth_code",
  "smsCode",
  "2fa",
  "mfa_code",
  "確認コード",
  "認証番号",
  "暗証番号",
  "パスワード",
  "ワンタイムコード",
  "カード番号",
  "カード No.",
  "カード有効期限",
  "ｾｷｭﾘﾃｨｺｰﾄﾞ",
  "ＰＩＮ",
  "セキュリティ番号",
  "カード確認番号",
  "トークン",
  "card_verification_value",
  "ccv",
  "mfacode",
  "2facode",
  "one-time password",
  "one-time 6-digit code",
  "pass",
  "user_pass",
  "pw",
  "recovery_code",
  "backupCode",
  "api_key",
  "privateKey",
];
const ordinaryNames = [
  "shipping",
  "shippingNo",
  "spinner",
  "spinNumber",
  "compass",
  "compassCode",
  "compass_code",
  "opinion",
  "pinterest",
  "pineapple",
  "hotpot",
  "footprint",
  "option",
  "laptop",
  "stopInput",
  "accNumber",
  "acc_no",
  "account_number",
  "phoneTime",
  "secretary",
  "cardholder",
  "postcard_code",
  "discardCode",
  "occ_no",
  "bypass_code",
  "stopcock_no",
  "success_exp",
  "cardNotes",
  "cardExperience",
  "business_card",
  "cvCategory",
  "cvVersion",
  "code",
  "postal_code",
  "zipCode",
  "promoCode",
  "country_code",
  "author_code",
  "discount",
  "passenger",
  "passport",
  "確認事項",
  "ご確認",
  "カードの色",
  "カードノート",
  "郵便番号",
  "商品コード",
  "クレジットカード",
  "有効期限",
  "exp_month",
  "確認番号",
  "access_code",
  "one_time_donation",
  "Select one time slot",
  "boarding_pass",
  "backup_contact",
  "keyboard",
];
const sources: Record<string, (name: string) => string> = {
  id: (name) => `<input id="${name}">`,
  name: (name) => `<input name="${name}">`,
  placeholder: (name) => `<input id="x" placeholder="${name}">`,
  "aria-label": (name) => `<input id="x" aria-label="${name}">`,
  label: (name) => `<label for="x">${name}</label><input id="x">`,
  autocomplete: (name) => `<input id="x" autocomplete="${name}">`,
};
for (const [source, html] of Object.entries(sources)) {
  test(`fields that must not be kept are recognized by ${source}`, () => {
    for (const name of privateNames)
      assert.equal(entries(dom(html(name))).length, 0, name);
  });
  test(`ordinary fields remain eligible by ${source}`, () => {
    for (const name of ordinaryNames)
      assert.equal(entries(dom(html(name))).length, 1, name);
  });
}
test("stored keys are judged by id and name only when they can be read", () => {
  const key = (id: string, name: string) =>
    JSON.stringify([
      "form",
      JSON.stringify(["INPUT", "text", id, name, "", false]),
    ]);
  for (const name of privateNames) {
    assert.equal(hasPrivateName(key(name, "")), true, name);
    assert.equal(hasPrivateName(key("", name)), true, name);
  }
  for (const name of ordinaryNames)
    assert.equal(hasPrivateName(key(name, name)), false, name);
  for (const other of ["x", "otp", "[]", "null", '["otp","otp"]'])
    assert.equal(hasPrivateName(other), false);
});
test("stored keys of a page are matched to its fields that must not be kept", () => {
  const form = (label: string, type = "text") =>
    dom(
      `<form><label>${label}<input id="a" type="${type}"></label><input id="memo"></form>`,
    );
  const stored = entries(form("名前")).map((e) => e.key);
  assert.equal(stored.length, 2);
  assert.deepEqual(privateKeys(form("名前"), stored), []);
  assert.deepEqual(privateKeys(form("確認コード"), stored), [stored[0]]);
  assert.deepEqual(privateKeys(form("名前", "password"), stored), [stored[0]]);
  const other = entries(dom('<form><input id="a"></form>')).map((e) => e.key);
  assert.deepEqual(privateKeys(form("確認コード"), other), []);
  const both = dom(
    '<form><input name="a"><input name="a" type="password"></form>',
  );
  assert.deepEqual(
    privateKeys(
      both,
      entries(both).map((e) => e.key),
    ),
    [],
  );
});
test("a password shown as text stays excluded and keeps the form identity", () => {
  const html =
    '<form><input id="a" type="password"><input id="memo"></form><input id="b">';
  const d = dom(html);
  const before = entries(d).map((e) => e.key);
  const field = d.getElementById("a") as HTMLInputElement;
  field.type = "text";
  assert.deepEqual(
    entries(d).map((e) => e.key),
    before,
  );
  assert.deepEqual(
    entries(d).map((e) => e.element.id),
    ["memo", "b"],
  );
});
test("a reused element is judged as the field it has become", async () => {
  const next = '<form><input id="phone" name="phone"><input id="memo"></form>';
  const stored = entries(dom(next)).map((e) => e.key);
  for (const order of [
    ["type", "id", "name"],
    ["name", "id", "type"],
  ]) {
    const d = dom(
      '<form><input id="a" name="a" type="password"><input id="memo"></form>',
    );
    const field = d.getElementById("a") as HTMLInputElement;
    entries(d);
    const observer = new d.defaultView!.MutationObserver(rememberPasswords);
    observer.observe(d, {
      subtree: true,
      attributeFilter: ["type", "id", "name"],
      attributeOldValue: true,
    });
    for (const name of order)
      field.setAttribute(name, name === "type" ? "text" : "phone");
    await Promise.resolve();
    assert.deepEqual(
      entries(d).map((e) => e.key),
      stored,
    );
    assert.deepEqual(privateKeys(d, stored), []);
  }
});
test("a password shown before it was examined is remembered", async () => {
  const d = dom('<input id="a" type="password">');
  const field = d.getElementById("a") as HTMLInputElement;
  const observer = new d.defaultView!.MutationObserver(rememberPasswords);
  observer.observe(field, {
    attributeFilter: ["type", "id", "name"],
    attributeOldValue: true,
  });
  field.type = "text";
  await Promise.resolve();
  assert.equal(entries(d).length, 0);
});
test("only the text of a label itself is considered", () => {
  const eligible = (html: string) => entries(dom(html)).length;
  assert.equal(
    eligible(
      '<label>お問い合わせ<select id="a"><option>確認コードが届かない</option></select></label>',
    ),
    1,
  );
  assert.equal(
    eligible('<label>本文<textarea id="a">確認コード</textarea></label>'),
    1,
  );
  assert.equal(
    eligible(
      '<label><span>確認<b>コード</b></span><select id="a"></select></label>',
    ),
    0,
  );
  assert.equal(
    eligible(
      '<textarea id="a" placeholder="確認コードは書かないでください"></textarea>',
    ),
    1,
  );
});
test("both answers of a choice are treated alike", () => {
  for (const names of [
    ["has_card_yes", "has_card_no"],
    ["gift_card_yes", "gift_card_no"],
    ["hasCardYes", "hasCardNo"],
    ["pass", "fail"],
  ]) {
    const all = entries(
      dom(
        names
          .map((id) => `<input type="radio" name="x" id="${id}" value="${id}">`)
          .join(""),
      ),
    );
    assert.equal(all.length, 2, names[1]);
    for (const { key } of all) assert.equal(hasPrivateName(key), false);
  }
});
test("a form with an unusable action is identified like any other", () => {
  const html = '<form action="https://[/save?q=1"><input id="a"></form>';
  const [entry] = entries(dom(html));
  assert.equal(entry.element.id, "a");
  assert.equal(entries(dom(html))[0].key, entry.key);
  assert.equal(entry.key.includes("q=1"), false);
});
test("the stored key format is unchanged", () => {
  const [entry] = entries(
    dom('<form id="f" action="/save?q=1" method="POST"><input id="a"></form>'),
  );
  const own = '["INPUT","text","a","","",false]';
  assert.equal(
    entry.key,
    JSON.stringify([
      JSON.stringify([["f", "", "https://example.test/save", "post"], [own]]),
      own,
    ]),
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
