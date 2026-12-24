import { Builder, By, Key } from "selenium-webdriver";
import chrome from "selenium-webdriver/chrome.js";
import firefox from "selenium-webdriver/firefox.js";
import { Network } from "selenium-webdriver/bidi/network.js";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { startServer } from "./server.mjs";
const origin = process.env.FIXTURE_ORIGIN || "http://100.96.0.22:4173";
const paths = JSON.parse(
  await readFile("artifacts/browser-paths.json", "utf8").catch(() => "{}"),
);
const { version: packageVersion } = JSON.parse(
  await readFile("package.json", "utf8"),
);
const uuid = "1ce9338b-8333-4d55-b866-695248b838ae";
const baseSettings = {
  enabled: true,
  kinds: { text: true, textarea: true, select: true, check: true },
  autoRestore: true,
  events: false,
  excluded: [],
  siteEvents: {},
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = await startServer(
  new URL(origin).hostname,
  Number(new URL(origin).port),
);
const alternate = new URL(origin);
alternate.port = String(Number(alternate.port) + 1);
const secondServer = await startServer(
  alternate.hostname,
  Number(alternate.port),
);
const results = [];
const browsers = (process.env.BROWSERS || "firefox,chrome").split(",");
for (const browser of browsers) {
  const profile = resolve(`.test-profiles/${browser}-${Date.now()}`);
  await mkdir(profile, { recursive: true });
  let driver, main, ui, extensionURL, version;
  const traffic = [];
  const script = (fn, ...args) => driver.executeScript(fn, ...args);
  const asyncScript = (fn, ...args) => driver.executeAsyncScript(fn, ...args);
  async function launch(install) {
    const builder = new Builder().forBrowser(browser);
    if (browser === "firefox") {
      const opts = new firefox.Options()
        .enableBidi()
        .setAlertBehavior("ignore")
        .setBinary(process.env.FIREFOX_BINARY || paths.firefox)
        .addArguments("-headless", "-profile", profile)
        .setPreference("xpinstall.signatures.required", false)
        .setPreference(
          "extensions.webextensions.uuids",
          JSON.stringify({ "formback@local.invalid": uuid }),
        )
        .setPreference("extensions.update.enabled", false)
        .setPreference("app.update.auto", false)
        .setPreference("browser.shell.checkDefaultBrowser", false)
        .setPreference("datareporting.healthreport.uploadEnabled", false)
        .setPreference("toolkit.telemetry.enabled", false);
      builder
        .setFirefoxOptions(opts)
        .setFirefoxService(
          new firefox.ServiceBuilder(
            process.env.GECKODRIVER || paths.geckodriver,
          ).addArguments("--allow-system-access"),
        );
      extensionURL = `moz-extension://${uuid}/options.html`;
    } else {
      const extension = resolve("dist/chrome");
      const id = createHash("sha256")
        .update(extension)
        .digest("hex")
        .slice(0, 32)
        .replace(/[0-9a-f]/g, (x) => String.fromCharCode(97 + parseInt(x, 16)));
      extensionURL = `chrome-extension://${id}/options.html`;
      const opts = new chrome.Options()
        .enableBidi()
        .setAlertBehavior("ignore")
        .setChromeBinaryPath(process.env.CHROME_BINARY || paths.chrome)
        .addArguments(
          "--headless=new",
          "--no-sandbox",
          "--disable-dev-shm-usage",
          `--user-data-dir=${profile}`,
          `--load-extension=${extension}`,
          `--disable-extensions-except=${extension}`,
          "--no-first-run",
          "--disable-background-networking",
          "--disable-component-update",
        )
        .setLoggingPrefs({ performance: "ALL" });
      builder
        .setChromeOptions(opts)
        .setChromeService(
          new chrome.ServiceBuilder(
            process.env.CHROMEDRIVER || paths.chromedriver,
          ),
        );
    }
    driver = await builder.build();
    await driver
      .manage()
      .setTimeouts({ implicit: 0, pageLoad: 30000, script: 15000 });
    version = (await driver.getCapabilities()).get("browserVersion");
    const network = await Network(driver);
    await network.beforeRequestSent((event) =>
      traffic.push({
        url: event.request.url,
        method: event.request.method,
        context: event.context,
      }),
    );
    if (browser === "firefox" && install)
      await driver.installAddon(
        resolve(`artifacts/formback-firefox-${packageVersion}.xpi`),
        false,
      );
    await driver.get(origin + "/ready");
    main = await driver.getWindowHandle();
    await driver.switchTo().newWindow("tab");
    ui = await driver.getWindowHandle();
    await driver.get(extensionURL);
    const sourceTabId = await asyncScript(
      (originURL, done) =>
        chrome.tabs.query({}, (tabs) =>
          done(tabs.find((t) => t.url === originURL + "/ready")?.id),
        ),
      origin,
    );
    assert.notEqual(sourceTabId, undefined);
    await driver.get(extensionURL + "#tab=" + sourceTabId);

    await driver.wait(
      async () =>
        await script(() => document.querySelector("#enabled")?.checked),
      10000,
    );
    await driver.switchTo().window(main);
  }
  async function rpc(payload) {
    const prev = await driver.getWindowHandle();
    await driver.switchTo().window(ui);
    const response = await asyncScript(function (payload, done) {
      chrome.runtime.sendMessage(payload, (r) => done(r));
    }, payload);
    await driver.switchTo().window(prev);
    if (!response?.ok) throw Error(response?.error || "RPC failed");
    return response.data;
  }
  async function configure(patch = {}) {
    const s = structuredClone(baseSettings);
    Object.assign(s, patch);
    await rpc({ type: "settings", settings: s });
    await sleep(180);
  }
  async function go(path, mode = "") {
    await driver.get(origin + path + (mode ? "?mode=" + mode : ""));
    await sleep(mode === "late" ? 1200 : 450);
  }
  async function value(id) {
    return script((id) => {
      const e = document.getElementById(id);
      return e.type === "checkbox" || e.type === "radio"
        ? e.checked
        : e.tagName === "SELECT"
          ? Array.from(e.selectedOptions, (o) => o.value)
          : e.value;
    }, id);
  }
  async function type(id, text) {
    const el = await driver.findElement(By.id(id));
    await el.click();
    await el.clear();
    await el.sendKeys(text);
    assert.equal(await value(id), text === Key.BACK_SPACE ? "" : text);
  }
  // Trusted IME composition: "start" leaves the text uncommitted.
  async function compose(phase, text) {
    if (browser === "chrome") {
      await driver.sendDevToolsCommand(
        phase === "start" ? "Input.imeSetComposition" : "Input.insertText",
        phase === "start"
          ? { text, selectionStart: text.length, selectionEnd: text.length }
          : { text },
      );
      return;
    }
    await driver.setContext(firefox.Context.CHROME);
    try {
      await script(
        (phase, text) => {
          if (phase === "start") {
            const tip = Components.classes[
              "@mozilla.org/text-input-processor;1"
            ].createInstance(Components.interfaces.nsITextInputProcessor);
            if (!tip.beginInputTransactionForTests(window))
              throw Error("IME unavailable");
            tip.setPendingCompositionString(text);
            tip.appendClauseToPendingComposition(
              text.length,
              tip.ATTR_RAW_CLAUSE,
            );
            tip.setCaretInPendingComposition(text.length);
            tip.flushPendingComposition();
            window.formbackTestInput = tip;
          } else {
            window.formbackTestInput.commitCompositionWith(text);
            delete window.formbackTestInput;
          }
        },
        phase,
        text,
      );
    } finally {
      await driver.setContext(firefox.Context.CONTENT);
    }
  }
  // Fill a field the way the browser's own autofill does.
  async function fill(id, text) {
    if (browser === "chrome") {
      const { root } = await driver.sendAndGetDevToolsCommand(
        "DOM.getDocument",
        {},
      );
      const { nodeId } = await driver.sendAndGetDevToolsCommand(
        "DOM.querySelector",
        { nodeId: root.nodeId, selector: "#" + id },
      );
      const { node } = await driver.sendAndGetDevToolsCommand(
        "DOM.describeNode",
        { nodeId },
      );
      await driver.sendDevToolsCommand("Autofill.enable", {});
      await driver.sendDevToolsCommand("Autofill.trigger", {
        fieldId: node.backendNodeId,
        address: { fields: [{ name: "EMAIL_ADDRESS", value: text }] },
      });
      return;
    }
    await driver.setContext(firefox.Context.CHROME);
    try {
      await script(
        (id, text) => {
          const code = `content.document.getElementById(${JSON.stringify(id)}).setUserInput(${JSON.stringify(text)})`;
          window.gBrowser.selectedBrowser.messageManager.loadFrameScript(
            "data:," + encodeURIComponent(code),
            false,
          );
        },
        id,
        text,
      );
    } finally {
      await driver.setContext(firefox.Context.CONTENT);
    }
  }
  async function database() {
    const prev = await driver.getWindowHandle();
    await driver.switchTo().window(ui);
    const db = await asyncScript((done) =>
      chrome.storage.local.get("database", (r) => done(r.database)),
    );
    await driver.switchTo().window(prev);
    return db;
  }
  async function click(id) {
    await driver.findElement(By.id(id)).click();
  }
  async function choose(id, value) {
    const el = await driver.findElement(By.id(id));
    if (await el.getAttribute("multiple")) {
      const option = await el.findElement(By.css(`option[value="${value}"]`));
      await driver
        .actions()
        .keyDown(Key.CONTROL)
        .move({ origin: option })
        .click()
        .keyUp(Key.CONTROL)
        .perform();
    } else {
      const index = await script(
        (id, v) =>
          [...document.getElementById(id).options].findIndex(
            (o) => o.value === v,
          ),
        id,
        value,
      );
      await el.sendKeys(
        Key.HOME,
        ...Array(index).fill(Key.ARROW_DOWN),
        Key.TAB,
      );
    }
  }
  async function saved(path) {
    await driver.wait(async () => {
      const state = await rpc({ type: "uiState" });
      return state.pages.some((p) => p.url === origin + path);
    }, 8000);
    await sleep(400);
  }
  async function reload(mode) {
    const u = new URL(await driver.getCurrentUrl());
    await go(u.pathname, mode || "");
  }
  async function expectValue(id, expected) {
    await driver.wait(
      async () => JSON.stringify(await value(id)) === JSON.stringify(expected),
      6000,
      `${id}: expected ${JSON.stringify(expected)}`,
    );
  }
  async function resetMetrics() {
    await fetch(origin + "/metrics/reset");
  }
  async function metrics() {
    return (await fetch(origin + "/metrics")).json();
  }
  async function check(name, fn, reset = true) {
    if (
      process.env.TEST_FILTER &&
      !new RegExp(process.env.TEST_FILTER).test(name)
    )
      return;
    const t = Date.now();
    try {
      if (reset) await configure();
      await fn();
      results.push({ browser, version, name, ok: true, ms: Date.now() - t });
      console.log(`PASS ${browser} ${name}`);
    } catch (e) {
      results.push({
        browser,
        version,
        name,
        ok: false,
        error: String(e),
        ms: Date.now() - t,
      });
      console.error(`FAIL ${browser} ${name}: ${e}`);
      try {
        console.error(
          "DOM",
          await script(() => ({
            url: location.href,
            fields: [...document.querySelectorAll("input,textarea,select")].map(
              (e) => ({ id: e.id, value: e.value, checked: e.checked }),
            ),
            evidence: window.evidence,
          })),
        );
        await writeFile(
          `artifacts/${browser}-failure.png`,
          await driver.takeScreenshot(),
          "base64",
        );
        await driver.switchTo().window(ui);
        const db = await asyncScript((done) =>
          chrome.storage.local.get("database", (r) => done(r.database)),
        );
        await writeFile(
          `artifacts/${browser}-failure-database.json`,
          JSON.stringify(db, null, 2),
        );
        console.error("stored pages", Object.keys(db.pages));
        console.error("UI", await script(() => document.body.innerText));
      } catch {}
      throw e;
    }
  }

  try {
    await launch(true);
    console.log(`START ${browser} ${version}`);
    await check(
      "text, textarea, select, check and radio survive reload without events or sends",
      async () => {
        await go("/basic");
        await type("text", "日本語の下書き");
        await type("memo", "複数行\n次の行");
        await type("email", "test@example.test");
        await type("number", "42");
        await choose("select", "b");
        await choose("multi", "a");
        await choose("multi", "c");
        await click("check");
        await click("defaultcheck");
        await click("r2");
        await saved("/basic");
        await resetMetrics();
        await reload();
        await expectValue("text", "日本語の下書き");
        await expectValue("memo", "複数行\n次の行");
        assert.equal(await value("email"), "test@example.test");
        assert.equal(await value("number"), "42");
        assert.deepEqual(await value("select"), ["b"]);
        assert.deepEqual(await value("multi"), ["a", "c"]);
        assert.equal(await value("check"), true);
        assert.equal(await value("defaultcheck"), false);
        assert.equal(await value("r1"), false);
        assert.equal(await value("r2"), true);
        assert.deepEqual(await script(() => window.evidence), {
          input: 0,
          change: 0,
          click: 0,
          focus: 0,
          submit: 0,
          network: 0,
        });
        assert.deepEqual(await metrics(), []);
      },
    );
    await check(
      "empty text retains old draft; explicit deletion prevents resurrection",
      async () => {
        await go("/blank");
        await type("text", "残す文章");
        await saved("/blank");
        await type("text", Key.BACK_SPACE);
        await sleep(700);
        assert.equal(await value("text"), "");
        await reload();
        await expectValue("text", "残す文章");
        await rpc({ type: "delete", url: origin + "/blank" });
        await reload();
        assert.equal(await value("text"), "");
      },
    );
    await check("empty select and unchecked state persist", async () => {
      await go("/empty-selection");
      await choose("select", "b");
      await choose("multi", "a");
      await click("defaultcheck");
      await saved("/empty-selection");
      await choose("select", "");
      await choose("multi", "a");
      await sleep(700);
      await reload();
      assert.deepEqual(await value("select"), [""]);
      assert.deepEqual(await value("multi"), []);
      assert.equal(await value("defaultcheck"), false);
    });
    await check(
      "manual restore only, with the same overwrite protection",
      async () => {
        await go("/manual");
        await type("text", "manual draft");
        await saved("/manual");
        await configure({ autoRestore: false });
        await reload();
        assert.equal(await value("text"), "");
        await driver.switchTo().window(ui);
        await driver.navigate().refresh();
        await sleep(300);
        await click("restore");
        await driver.switchTo().window(main);
        await expectValue("text", "manual draft");
        await reload();
        await type("text", "new edit");
        await driver.switchTo().window(ui);
        await click("restore");
        await driver.switchTo().window(main);
        assert.equal(await value("text"), "new edit");
      },
    );
    await check(
      "each kind toggle prevents capture and restoration without deleting stored data",
      async () => {
        await go("/toggles");
        await type("text", "text");
        await type("memo", "memo");
        await choose("select", "b");
        await click("check");
        await saved("/toggles");
        for (const kind of ["text", "textarea", "select", "check"]) {
          const kinds = { ...baseSettings.kinds, [kind]: false };
          await configure({ kinds });
          await reload();
          const id = {
            text: "text",
            textarea: "memo",
            select: "select",
            check: "check",
          }[kind];
          assert.deepEqual(
            await value(id),
            kind === "select" ? [""] : kind === "check" ? false : "",
          );
          if (kind === "text" || kind === "textarea")
            await type(id, "should not save");
          else if (kind === "select") await choose(id, "a");
          else await click(id);
          await sleep(600);
          await configure();
          await reload();
          assert.deepEqual(
            await value(id),
            kind === "text"
              ? "text"
              : kind === "textarea"
                ? "memo"
                : kind === "select"
                  ? ["b"]
                  : true,
          );
        }
      },
    );
    await check(
      "excluded site and global pause stop capture and restore",
      async () => {
        await go("/exclude");
        await type("text", "keep");
        await saved("/exclude");
        for (const patch of [{ excluded: [origin] }, { enabled: false }]) {
          await configure(patch);
          await reload();
          assert.equal(await value("text"), "");
          await type("text", "ignored");
          await sleep(650);
          await configure();
          await reload();
          await expectValue("text", "keep");
        }
      },
    );
    await check(
      "event OFF prevents event-triggered fetch, XHR, beacon and navigation",
      async () => {
        await go("/events-off");
        await type("text", "safe");
        await choose("select", "b");
        await saved("/events-off");
        await resetMetrics();
        await reload("armed");
        await expectValue("text", "safe");
        assert.deepEqual(await metrics(), []);
        assert.equal(await script(() => location.hash), "");
        assert.equal((await script(() => window.evidence)).input, 0);
      },
    );
    await check(
      "event ON emits input/change once and exposes site side effects",
      async () => {
        await go("/events-on");
        await type("text", "events");
        await saved("/events-on");
        await configure({ events: true });
        await resetMetrics();
        await reload("armed");
        await expectValue("text", "events");
        await sleep(500);
        const ev = await script(() => window.evidence);
        assert.equal(ev.input, 1);
        assert.equal(ev.change, 1);
        assert.equal(ev.submit, 0);
        assert.equal(ev.click, 0);
        assert.equal((await metrics()).length, 6);
        assert.equal(await script(() => location.hash), "#event-triggered");
      },
    );
    await check(
      "radio restoration establishes the final group before emitting events",
      async () => {
        await go("/radio-events");
        await click("r2");
        await saved("/radio-events");
        await configure({ events: true });
        await reload();
        const events = await script(() =>
          window.eventDetails.filter(
            (e) => e.type === "input" || e.type === "change",
          ),
        );
        assert.deepEqual(
          events.map((e) => e.type),
          ["input", "change", "input", "change"],
        );
        for (const event of events)
          assert.deepEqual(event.radios, [false, true]);
      },
    );
    await check(
      "site event override wins over global setting in both directions",
      async () => {
        await go("/overrides");
        await type("text", "override");
        await saved("/overrides");
        await configure({ events: true, siteEvents: { [origin]: false } });
        await resetMetrics();
        await reload("armed");
        assert.equal((await script(() => window.evidence)).input, 0);
        assert.deepEqual(await metrics(), []);
        await configure({ events: false, siteEvents: { [origin]: true } });
        await resetMetrics();
        await reload("armed");
        assert.equal((await script(() => window.evidence)).input, 1);
        assert.equal((await metrics()).length, 6);
      },
    );
    await check("explicit user submission still reaches server", async () => {
      await go("/explicit-submit");
      await type("text", "submit me");
      await saved("/explicit-submit");
      await resetMetrics();
      await reload();
      await click("submit");
      await sleep(400);
      assert.equal(
        (await metrics()).filter((x) => x.path === "/effect/submit").length,
        1,
      );
    });
    await check(
      "pre-existing values, changed structure and ambiguous fields are protected",
      async () => {
        await go("/matching");
        await type("text", "saved");
        await saved("/matching");
        await reload("preset");
        assert.equal(await value("text"), "サーバーの値");
        await reload("changed");
        assert.equal(await value("text"), "");
        await reload("ambiguous");
        assert.equal(await value("text"), "");
        await reload("reorder");
        await expectValue("text", "saved");
      },
    );
    await check(
      "delayed forms restore and missing select option is skipped",
      async () => {
        await go("/late");
        await type("text", "late draft");
        await choose("select", "b");
        await saved("/late");
        await reload("late");
        await expectValue("text", "late draft");
        assert.deepEqual(await value("select"), ["b"]);
        await reload("missing-option");
        assert.deepEqual(await value("select"), [""]);
      },
    );
    await check(
      "sensitive controls never enter extension storage",
      async () => {
        await go("/sensitive");
        for (const id of ["password", "card", "otp", "off", "formoff"])
          await type(id, "secret-" + id);
        await type("text", "ordinary");
        await saved("/sensitive");
        const prev = await driver.getWindowHandle();
        await driver.switchTo().window(ui);
        const database = await asyncScript((done) =>
          chrome.storage.local.get("database", (r) => done(r.database)),
        );
        await driver.switchTo().window(prev);
        const raw = JSON.stringify(database.pages[origin + "/sensitive"]);
        for (const id of ["password", "card", "otp", "off", "formoff"])
          assert.equal(raw.includes("secret-" + id), false);
        assert.equal(raw.includes("ordinary"), true);
      },
    );
    await check(
      "query/hash share drafts; different path and origin do not",
      async () => {
        await go("/urls");
        await type("text", "same path");
        await saved("/urls");
        await driver.get(origin + "/urls?record=2#other");
        await expectValue("text", "same path");
        await go("/different");
        assert.equal(await value("text"), "");
        await driver.get(alternate.origin + "/urls");
        await sleep(500);
        assert.equal(await value("text"), "");
      },
    );
    await check("SPA navigation changes storage scope", async () => {
      await go("/spa-a");
      await type("text", "SPA A");
      await saved("/spa-a");
      await script(() => window.route("/spa-b"));
      await sleep(550);
      assert.equal(await value("text"), "");
      await type("text", "SPA B");
      await saved("/spa-b");
      await script(() => window.route("/spa-a"));
      await expectValue("text", "SPA A");
    });
    await check(
      "tab recreation and concurrent tab updates preserve other fields",
      async () => {
        await go("/tabs");
        await type("text", "first tab");
        await saved("/tabs");
        await driver.switchTo().newWindow("tab");
        const second = await driver.getWindowHandle();
        await go("/tabs");
        await expectValue("text", "first tab");
        await type("memo", "second tab");
        await saved("/tabs");
        await driver.close();
        await driver.switchTo().window(main);
        await reload();
        await expectValue("memo", "second tab");
        await expectValue("text", "first tab");
      },
    );
    await check("deletion invalidates pending debounced capture", async () => {
      await go("/delete-race");
      await type("text", "old");
      await saved("/delete-race");
      await type("text", "new pending");
      await rpc({ type: "delete", url: origin + "/delete-race" });
      await sleep(800);
      await reload();
      assert.equal(await value("text"), "");
    });
    await check("composition guard saves only committed text", async () => {
      await go("/composition");
      // Switching tabs would end the composition, so record writes meanwhile.
      await driver.switchTo().window(ui);
      await script((url) => {
        window.savedTexts = [];
        chrome.storage.onChanged.addListener(({ database }) => {
          const page = database?.newValue?.pages[url];
          for (const field of Object.values(page?.fields ?? {}))
            window.savedTexts.push(field.value);
        });
      }, origin + "/composition");
      await driver.switchTo().window(main);
      await click("text");
      await compose("start", "変換途中");
      await expectValue("text", "変換途中");
      await sleep(1500);
      await compose("commit", "変換確定");
      await expectValue("text", "変換確定");
      await saved("/composition");
      await driver.switchTo().window(ui);
      const texts = await script(() => window.savedTexts);
      await driver.switchTo().window(main);
      assert.deepEqual([...new Set(texts)], ["変換確定"]);
      await reload();
      await expectValue("text", "変換確定");
    });
    await check("only user input starts saving", async () => {
      await go("/scripted");
      await script(() => {
        const field = document.getElementById("text");
        field.value = "scripted";
        for (const name of ["compositionstart", "compositionend"])
          field.dispatchEvent(new CompositionEvent(name, { bubbles: true }));
      });
      await sleep(1200);
      assert.equal((await database()).pages[origin + "/scripted"], undefined);
      await type("text", "typed");
      await saved("/scripted");
    });
    await check("edits made by the page wait for the user", async () => {
      await go("/self-edit", "self-edit");
      await sleep(2500);
      const early = (await database()).pages[origin + "/self-edit"];
      const seen = await script(() => [window.selfEdits, window.activeBefore]);
      assert.deepEqual(seen, [
        [
          ["check", true],
          ["text", true],
        ],
        false,
      ]);
      assert.equal(await value("check"), true);
      assert.equal(early, undefined);
      await type("memo", "by user");
      await saved("/self-edit");
      await reload();
      await expectValue("memo", "by user");
    });
    await check(
      "a password is not kept when its element is reused",
      async () => {
        await go("/reused");
        await script(() => {
          const field = document.createElement("input");
          field.id = "step";
          field.type = "password";
          document.getElementById("main").append(field);
          field.addEventListener("input", () => {
            if (field.value !== "secret-step") return;
            field.type = "text";
            field.id = "phone";
          });
        });
        await driver.findElement(By.id("step")).sendKeys("secret-step");
        await sleep(1200);
        assert.equal(await value("phone"), "secret-step");
        assert.equal((await database()).pages[origin + "/reused"], undefined);
        await type("phone", "0123");
        await saved("/reused");
        const { fields } = (await database()).pages[origin + "/reused"];
        assert.deepEqual(
          Object.values(fields).map((f) => f.value),
          ["0123"],
        );
      },
    );
    await check("pasted text is saved", async () => {
      await go("/paste");
      if (browser === "chrome") {
        await type("memo", "copied");
        const memo = await driver.findElement(By.id("memo"));
        await memo.sendKeys(Key.chord(Key.CONTROL, "a"));
        await memo.sendKeys(Key.chord(Key.CONTROL, "x"));
        await click("text");
        const text = await driver.findElement(By.id("text"));
        await text.sendKeys(Key.chord(Key.CONTROL, "v"));
      } else {
        await click("text");
        await driver.setContext(firefox.Context.CHROME);
        try {
          await script(() => {
            Components.classes["@mozilla.org/widget/clipboardhelper;1"]
              .getService(Components.interfaces.nsIClipboardHelper)
              .copyString("copied");
            window.goDoCommand("cmd_paste");
          });
        } finally {
          await driver.setContext(firefox.Context.CONTENT);
        }
      }
      await expectValue("text", "copied");
      await saved("/paste");
      await reload();
      await expectValue("text", "copied");
    });
    await check("text entered before any click is not lost", async () => {
      await go("/no-click", "autofocus");
      await compose("start", "変換");
      await compose("commit", "確定");
      await expectValue("text", "確定");
      await saved("/no-click");
      await reload();
      await expectValue("text", "確定");
    });
    await check("text filled in by the browser is saved", async () => {
      await go("/autofill");
      await click("email");
      await fill("email", "filled@example.test");
      await expectValue("email", "filled@example.test");
      await saved("/autofill");
      await reload();
      await expectValue("email", "filled@example.test");
    });
    await check(
      "a password shown as text is not saved and other fields still restore",
      async () => {
        await go("/reveal");
        await script(() => {
          const field = document.createElement("input");
          field.id = "plain";
          field.type = "password";
          document.getElementById("main").append(field);
        });
        await type("plain", "secret-plain");
        await script(() => (document.getElementById("plain").type = "text"));
        await type("plain", "secret-shown");
        await type("text", "ordinary");
        await saved("/reveal");
        const raw = JSON.stringify(
          (await database()).pages[origin + "/reveal"],
        );
        assert.equal(raw.includes("secret-"), false);
        assert.equal(raw.includes("ordinary"), true);
        await reload();
        await script(() => {
          const field = document.createElement("input");
          field.id = "plain";
          field.type = "password";
          document.getElementById("main").append(field);
        });
        await expectValue("text", "ordinary");
      },
    );
    await check("a field that became ineligible is dropped alone", async () => {
      await go("/relabelled");
      await type("text", "first");
      await type("memo", "second");
      await saved("/relabelled");
      const kept = async () =>
        Object.values(
          (await database()).pages[origin + "/relabelled"].fields,
        ).map((f) => f.value);
      assert.deepEqual((await kept()).sort(), ["first", "second"]);
      await reload("code-label");
      await expectValue("memo", "second");
      assert.equal(await value("text"), "");
      await driver.wait(async () => (await kept()).length === 1, 5000);
      assert.deepEqual(await kept(), ["second"]);
    });
    await check("a form with an unusable action still restores", async () => {
      await go("/bad-action", "bad-action");
      await type("text", "kept");
      await saved("/bad-action");
      await reload("bad-action");
      await expectValue("text", "kept");
    });
    await check("sandboxed documents do not share drafts", async () => {
      await go("/isolated");
      await type("text", "own draft");
      await saved("/isolated");
      await reload("sandbox");
      assert.equal(await script(() => window.origin), "null");
      assert.equal(await value("text"), "");
      await type("text", "sandboxed");
      await sleep(1200);
      await reload();
      await expectValue("text", "own draft");
    });
    await check(
      "DOM changes do not restore into a field cleared during this visit",
      async () => {
        await go("/edited");
        await type("text", "old draft");
        await saved("/edited");
        await reload();
        await expectValue("text", "old draft");
        await type("text", Key.BACK_SPACE);
        await script(() => {
          const p = document.createElement("p");
          p.textContent = "dynamic update";
          document.body.append(p);
        });
        await sleep(700);
        assert.equal(await value("text"), "");
      },
    );
    await check(
      "polling site can send even with restoration events disabled",
      async () => {
        await go("/polling");
        await type("text", "observed");
        await saved("/polling");
        await resetMetrics();
        await reload("poll");
        await expectValue("text", "observed");
        await sleep(300);
        assert.equal((await script(() => window.evidence)).input, 0);
        assert.equal(
          (await metrics()).filter((x) => x.path === "/effect/poll").length,
          1,
        );
      },
    );
    await check(
      "React controlled state limitation is observed in both event modes",
      async () => {
        await go("/react", "react");
        await type("react-input", "react draft");
        await saved("/react");
        const states = [];
        for (const events of [false, true]) {
          await configure({ events });
          await reload("react");
          await expectValue("react-input", "react draft");
          states.push({
            events,
            dom: await value("react-input"),
            state: await driver.findElement(By.id("react-state")).getText(),
          });
        }
        assert.equal(states[0].state, "");
        await writeFile(
          `artifacts/${browser}-react.json`,
          JSON.stringify(states, null, 2),
        );
      },
    );
    await check(
      "real extension reports quota failure without erasing previous data",
      async () => {
        await go("/quota");
        await driver.switchTo().window(ui);
        const backup = await asyncScript((done) =>
          chrome.storage.local.get("database", (r) => done(r.database)),
        );
        await asyncScript((done) =>
          chrome.storage.local.get("database", (r) => {
            const db = r.database;
            const filler = {
              fields: { filler: { kind: "text", value: "" } },
              updated: Date.now(),
            };
            db.pages["https://quota.test/filler"] = filler;
            const overhead = new TextEncoder().encode(
              JSON.stringify(db),
            ).length;
            filler.fields.filler.value = "x".repeat(
              8 * 1024 * 1024 - overhead - 1024,
            );
            chrome.storage.local.set({ database: db }, () =>
              done(chrome.runtime.lastError?.message || null),
            );
          }),
        );
        await driver.switchTo().window(main);
        await script(
          () => (document.getElementById("text").value = "q".repeat(4000)),
        );
        await driver.findElement(By.id("text")).sendKeys("z");
        await driver.switchTo().window(ui);
        await driver.wait(async () => {
          const actual = await asyncScript((done) =>
            chrome.tabs.query({}, (tabs) => {
              const t = tabs.find((t) => t.url?.endsWith("/quota"));
              chrome.tabs.sendMessage(t.id, { type: "status" }, done);
            }),
          );
          return /8 MiB/.test(actual.data.error);
        }, 15000);
        assert.equal(
          (await rpc({ type: "uiState" })).pages.some(
            (p) => p.url === origin + "/quota",
          ),
          false,
        );
        const preserved = await asyncScript((done) =>
          chrome.storage.local.get("database", (r) =>
            done(Object.keys(r.database.pages)),
          ),
        );
        for (const k of Object.keys(backup.pages))
          assert.ok(preserved.includes(k));
        await driver.switchTo().window(main);
        await configure({ excluded: [alternate.origin] });
        assert.deepEqual((await rpc({ type: "uiState" })).settings.excluded, [
          alternate.origin,
        ]);
        await driver.switchTo().window(ui);
        await asyncScript(
          (db, done) => chrome.storage.local.set({ database: db }, done),
          backup,
        );
        await driver.switchTo().window(main);
      },
    );
    await check(
      "settings UI toggles, confirmation and deletion operate on real extension pages",
      async () => {
        await go("/ui-delete");
        await type("text", "delete through UI");
        await saved("/ui-delete");
        await driver.switchTo().window(ui);
        await driver.navigate().refresh();
        await sleep(300);
        await click("events");
        await driver.switchTo().alert().dismiss();
        assert.equal(
          await driver.findElement(By.id("events")).isSelected(),
          false,
        );
        await click("events");
        await driver.switchTo().alert().accept();
        await sleep(400);
        assert.equal((await rpc({ type: "uiState" })).settings.events, true);
        await click("autoRestore");
        await sleep(300);
        assert.equal(
          (await rpc({ type: "uiState" })).settings.autoRestore,
          false,
        );
        await writeFile(
          `artifacts/${browser}-settings.png`,
          await driver.takeScreenshot(),
          "base64",
        );
        await click("deletePage");
        await driver.switchTo().alert().dismiss();
        assert.equal(
          (await rpc({ type: "uiState" })).pages.some(
            (p) => p.url === origin + "/ui-delete",
          ),
          true,
        );
        await click("deletePage");
        await driver.switchTo().alert().accept();
        await sleep(500);
        assert.equal(
          (await rpc({ type: "uiState" })).pages.some(
            (p) => p.url === origin + "/ui-delete",
          ),
          false,
        );
        await click("deleteAll");
        await driver.switchTo().alert().accept();
        await sleep(500);
        assert.equal((await rpc({ type: "uiState" })).pages.length, 0);
        await driver.switchTo().window(main);
      },
    );
    await check(
      "mobile-width popup and settings keep controls reachable",
      async () => {
        await driver.switchTo().window(ui);
        for (const page of ["popup.html", "options.html"]) {
          for (const width of [320, 360, 390]) {
            await asyncScript(
              (page, width, done) => {
                document.getElementById("mobile-frame")?.remove();
                const frame = document.createElement("iframe");
                frame.id = "mobile-frame";
                frame.style.cssText = `width:${width}px;height:620px;border:0;display:block`;
                frame.onload = () => done();
                frame.src = chrome.runtime.getURL(page) + location.hash;
                document.body.prepend(frame);
              },
              page,
              width,
            );
            await sleep(350);
            const layout = await script(() => {
              const doc =
                document.getElementById("mobile-frame").contentDocument;
              return {
                width: doc.documentElement.clientWidth,
                scroll: doc.documentElement.scrollWidth,
                buttonHeights: [...doc.querySelectorAll("button")]
                  .filter(
                    (e) => e.getClientRects().length && !e.closest("[hidden]"),
                  )
                  .map((e) => e.getBoundingClientRect().height),
              };
            });
            assert.ok(layout.scroll <= layout.width, JSON.stringify(layout));
            assert.ok(
              layout.buttonHeights.every((h) => h >= 44),
              JSON.stringify(layout),
            );
            if (width === 360)
              await writeFile(
                `artifacts/${browser}-mobile-${page}.png`,
                await driver
                  .findElement(By.id("mobile-frame"))
                  .takeScreenshot(),
                "base64",
              );
          }
        }
        await script(() => document.getElementById("mobile-frame")?.remove());
        await driver.switchTo().window(main);
      },
    );
    await check(
      "settings without an originating tab never restore into another tab",
      async () => {
        await driver.switchTo().window(ui);
        const original = await driver.getCurrentUrl();
        await driver.get(extensionURL);
        await sleep(400);
        assert.equal(
          await driver.findElement(By.id("restore")).isEnabled(),
          false,
        );
        assert.equal(
          await driver.findElement(By.id("deletePage")).isEnabled(),
          false,
        );
        assert.equal(
          await driver.findElement(By.id("enabled")).isEnabled(),
          true,
        );
        await driver.get(original);
        await sleep(350);
        assert.equal(
          await driver.findElement(By.id("restore")).isEnabled(),
          true,
        );
        await driver.switchTo().window(main);
      },
    );
    await configure();
    await go("/restart");
    await type("text", "ブラウザ再起動後の下書き");
    await choose("select", "b");
    await saved("/restart");
    // Drafts written by an earlier version are tidied on the next start.
    await driver.switchTo().window(ui);
    await asyncScript((done) =>
      chrome.storage.local.get("database", ({ database }) => {
        const key = (name) =>
          JSON.stringify([
            "form",
            JSON.stringify(["INPUT", "text", "", name, "", false]),
          ]);
        const record = { kind: "text", value: "earlier" };
        database.pages["https://earlier.test/"] = {
          fields: { [key("otp_code")]: record, [key("shipping")]: record },
          updated: 1,
        };
        chrome.storage.local.set({ database }, done);
      }),
    );
    await driver.switchTo().window(main);
    const restartSettings = {
      ...structuredClone(baseSettings),
      kinds: { ...baseSettings.kinds, textarea: false },
      siteEvents: { [origin]: false },
      excluded: [alternate.origin],
    };
    await rpc({ type: "settings", settings: restartSettings });
    await driver.quit();
    driver = undefined;
    await launch(false);
    await check(
      "full process restart retains extension, settings and form data",
      async () => {
        assert.deepEqual(
          (await rpc({ type: "uiState" })).settings,
          restartSettings,
        );
        const earlier = Object.keys(
          (await database()).pages["https://earlier.test/"].fields,
        );
        assert.equal(earlier.length, 1);
        assert.match(earlier[0], /shipping/);
        await go("/restart");
        await expectValue("text", "ブラウザ再起動後の下書き");
        assert.deepEqual(await value("select"), ["b"]);
        await writeFile(
          `artifacts/${browser}-restored.png`,
          await driver.takeScreenshot(),
          "base64",
        );
      },
      false,
    );
    if (browser === "chrome") {
      const logs = await driver.manage().logs().get("performance");
      await writeFile(
        "artifacts/chrome-network.json",
        JSON.stringify(
          logs
            .map((x) => JSON.parse(x.message).message)
            .filter((x) => x.method === "Network.requestWillBeSent"),
          null,
          2,
        ),
      );
    }
  } catch (e) {
    console.error(`${browser} stopped:`, e.stack);
    if (!results.some((r) => r.browser === browser && !r.ok))
      results.push({
        browser,
        version,
        name: "browser lifecycle",
        ok: false,
        error: String(e),
      });
  } finally {
    if (driver) await driver.quit().catch(() => {});
    await writeFile(
      "artifacts/e2e-results.json",
      JSON.stringify(results, null, 2),
    );
    await writeFile(
      `artifacts/${browser}-traffic.json`,
      JSON.stringify(traffic, null, 2),
    );
  }
}
server.close();
secondServer.close();
console.log(
  JSON.stringify(
    {
      passed: results.filter((x) => x.ok).length,
      failed: results.filter((x) => !x.ok).length,
      browsers,
    },
    null,
    2,
  ),
);
if (
  results.some((x) => !x.ok) ||
  browsers.some((b) => !results.some((x) => x.browser === b))
)
  process.exitCode = 1;
