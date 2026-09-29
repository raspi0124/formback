import { test } from "node:test";
import assert from "node:assert/strict";
import { targetTabId, isExtensionUI } from "../src/ui-context";
test("settings preserves an explicit tab, including zero", () => {
  assert.equal(targetTabId("#tab=42"), 42);
  assert.equal(targetTabId("#tab=0"), 0);
});
test("invalid settings context does not fall back to an arbitrary tab", () => {
  for (const hash of [
    "",
    "#tab=-1",
    "#tab=NaN",
    "#tab=1.5",
    "#tab=999999999999999999999",
    "#tab=https://example.test",
  ])
    assert.equal(targetTabId(hash), undefined);
});
test("UI fragments are accepted without accepting foreign pages", () => {
  const root = "moz-extension://id/";
  assert.equal(isExtensionUI(root + "options.html#tab=42", root), true);
  assert.equal(isExtensionUI(root + "popup.html", root), true);
  for (const url of [
    "https://evil.test/options.html",
    root + "other.html",
    root + "options.html/extra",
    root + "options.html.evil",
  ])
    assert.equal(isExtensionUI(url, root), false);
});
