import type { FieldRecord, Kind, Value } from "./shared";
export type Control =
  HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
export interface Entry {
  element: Control;
  kind: Kind;
  key: string;
}
const latinHints = new RegExp(
  [
    // Long words are matched anywhere, short ones only as whole words.
    "(?<!com)passcode|(?<!com)password|passwd|passphrase|pwd|\\bpass (?:code|word|phrase)",
    "^(?:pass ?)+$|\\b(?:admin|db|login|user|wifi) ?pass\\b|\\bpw\\b|\\b(?:api|private) ?keys?\\b",
    "secret(?!ar)|token|\\bone ?time ?(?:\\d+ digit )?(?:code|key|pass|pin|pw)",
    "\\bt?otp|otp\\b",
    "\\bpin\\b|\\bpin(?:code|number|num|no)\\b|\\b(?:atm|card|login|new|old|sms|user)pin\\b",
    "(?:cv[cnv]|ccv)\\b|\\b(?:cv[cnv]|ccv)(?:code|number|num|no)\\b|\\bcsc\\b|card ?verification",
    "\\b(?:mfa|2 ?fa|two ?factor)(?: ?code)?\\b",
    "(?:security|verification|verify|confirmation|confirm|auth|authentication|authenticator|authorization|login|sms|recovery|backup) ?code",
    "(?:credit|debit) ?card",
    "(?<!dis|post)card ?(?:number|num\\b|no\\b|code|exp(?![elo])|csc)",
    "(?<!a)cc ?(?:number|exp|csc)|\\bcc ?(?:num|no)\\b",
  ].join("|"),
);
const japaneseHints =
  /認証|暗証|パスワード|パスコード|ワンタイム|トークン|カードの?(?:(?:確認)?番号|no(?![a-z])|有効期限)|セキュリティー?(?:コード|番号)|(?:確認|検証)コード/;
// For a choice, "no" and "pass" are answers rather than a number or password.
function namesSecret(text: string, choice: boolean): boolean {
  const normalized = text.normalize("NFKC");
  const words = (value: string) =>
    value
      .toLowerCase()
      .replace(/(?<=[a-z])(?=\d)|(?<=\d)(?=[a-z])|[^a-z\d]+/g, " ")
      .replace(choice ? /no\b|\bpass\b/g : /$^/, "")
      .trim();
  const camel = normalized
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2");
  return (
    latinHints.test(words(normalized)) ||
    latinHints.test(words(camel)) ||
    japaneseHints.test(normalized.toLowerCase().replace(/\s/g, ""))
  );
}
// Frameworks may reuse an element for another field, so keep its id and name.
const passwords = new WeakMap<Element, string>();
const identity = (el: Element) =>
  JSON.stringify([el.getAttribute("id"), el.getAttribute("name")]);
const wasPassword = (el: Element) => passwords.get(el) === identity(el);
export function rememberPasswords(records: MutationRecord[]): void {
  const before = new Map<Element, Record<string, string | null>>();
  for (const { type, target, attributeName, oldValue } of records) {
    if (type !== "attributes") continue;
    const el = target as Element,
      old = before.get(el) ?? {};
    if (!(attributeName! in old)) old[attributeName!] = oldValue;
    if (attributeName === "type" && oldValue?.toLowerCase() === "password")
      old.password = "";
    before.set(el, old);
  }
  for (const [el, old] of before)
    if (
      "password" in old &&
      ["id", "name"].every((a) => !(a in old) || old[a] === el.getAttribute(a))
    )
      passwords.set(el, identity(el));
}
function textOf(node: Node): string {
  if (node.nodeType === 3) return node.nodeValue ?? "";
  if (/^(?:SELECT|OPTION|TEXTAREA)$/.test(node.nodeName)) return "";
  return Array.from(node.childNodes, textOf).join("");
}
const isChoice = (type: string) => ["radio", "checkbox"].includes(type);
export function isPrivate(el: Control): boolean {
  if (el.type === "password") passwords.set(el, identity(el));
  const ac = (el.getAttribute("autocomplete") ?? "").toLowerCase();
  return (
    wasPassword(el) ||
    /(?:^|\s)(?:cc-|one-time-code|current-password|new-password)/.test(ac) ||
    [
      `${el.id} ${el.name}`,
      el.tagName === "TEXTAREA" ? "" : el.getAttribute("placeholder"),
      el.getAttribute("aria-label"),
      ac,
      ...Array.from(el.labels ?? [], textOf),
    ].some((text) => text && namesSecret(text, isChoice(el.type)))
  );
}
export function kindOf(el: Control): Kind | null {
  if (
    el.matches(":disabled") ||
    (el as HTMLInputElement).readOnly ||
    el.closest("[inert]") ||
    el.getAttribute("autocomplete")?.toLowerCase() === "off" ||
    el.form?.getAttribute("autocomplete")?.toLowerCase() === "off" ||
    isPrivate(el)
  )
    return null;
  if (el.tagName === "TEXTAREA") return "textarea";
  if (el.tagName === "SELECT") return "select";
  const type = (el as HTMLInputElement).type;
  if (isChoice(type)) return "check";
  return [
    "text",
    "email",
    "tel",
    "url",
    "search",
    "number",
    "date",
    "datetime-local",
    "month",
    "week",
    "time",
  ].includes(type)
    ? "text"
    : null;
}
function descriptor(el: Control): string {
  return JSON.stringify([
    el.tagName,
    // Showing a password must not change the identity of the surrounding form.
    wasPassword(el) ? "password" : el.type,
    el.id,
    el.name,
    isChoice(el.type) ? el.value : "",
    el.tagName === "SELECT" ? (el as HTMLSelectElement).multiple : false,
  ]);
}
function actionOf(form: HTMLFormElement, doc: Document): string {
  const action = form.getAttribute("action") || doc.URL;
  try {
    const url = new URL(action, doc.URL);
    return url.origin + url.pathname;
  } catch {
    return action.split(/[?#]/, 1)[0];
  }
}
function identified(doc: Document): { element: Control; key: string }[] {
  const controls = Array.from(
    doc.querySelectorAll<Control>("input,textarea,select"),
  );
  const groups = new Map<HTMLFormElement | null, Control[]>();
  for (const el of controls) {
    const group = groups.get(el.form) ?? [];
    group.push(el);
    groups.set(el.form, group);
  }
  const forms = Array.from(groups, ([form, elements]) => {
    const signature = JSON.stringify([
      form
        ? [
            form.getAttribute("id") ?? "",
            form.getAttribute("name") ?? "",
            actionOf(form, doc),
            (form.getAttribute("method") || "get").toLowerCase(),
          ]
        : ["outside-form"],
      elements.map(descriptor).sort(),
    ]);
    return { signature, elements };
  });
  const result: { element: Control; key: string }[] = [];
  for (const group of forms) {
    if (forms.filter((f) => f.signature === group.signature).length !== 1)
      continue;
    for (const element of group.elements) {
      if (!element.id && !element.name) continue;
      const d = descriptor(element);
      if (group.elements.filter((el) => descriptor(el) === d).length !== 1)
        continue;
      result.push({ element, key: JSON.stringify([group.signature, d]) });
    }
  }
  return result;
}
export function entries(doc: Document): Entry[] {
  return identified(doc).flatMap(({ element, key }) => {
    const kind = kindOf(element);
    return kind ? [{ element, kind, key }] : [];
  });
}
export function hasPrivateName(key: string): boolean {
  try {
    const [, type, id, name] = JSON.parse(JSON.parse(key)[1]);
    return namesSecret(`${id} ${name}`, isChoice(type));
  } catch {
    return false;
  }
}
// A record made while a password was shown as text has "text" in its key.
function asText(key: string): string {
  try {
    const [signature, own] = JSON.parse(key);
    const [form, controls] = JSON.parse(signature);
    const convert = (descriptor: string) => {
      const [tag, type, ...rest] = JSON.parse(descriptor);
      return JSON.stringify([
        tag,
        type === "password" ? "text" : type,
        ...rest,
      ]);
    };
    return JSON.stringify([form, controls.map(convert).sort(), convert(own)]);
  } catch {
    return key;
  }
}
/** Stored keys that belong to controls on this page which must not be kept. */
export function privateKeys(doc: Document, stored: string[]): string[] {
  if (!stored.length) return [];
  const found = new Set<string>(),
    kept = new Set<string>();
  for (const { element, key } of identified(doc))
    (isPrivate(element) ? found : kept).add(asText(key));
  return stored.filter((key) => {
    const normalized = asText(key);
    return found.has(normalized) && !kept.has(normalized);
  });
}
export function valueOf(el: Control, kind: Kind): Value {
  if (kind === "check") return (el as HTMLInputElement).checked;
  if (kind === "select")
    return Array.from(
      (el as HTMLSelectElement).selectedOptions,
      (o) => o.value,
    );
  return el.value;
}
export function equal(a: Value, b: Value): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
export function pristine(el: Control, kind: Kind): boolean {
  if (kind === "text" || kind === "textarea") return el.value === "";
  if (kind === "check")
    return (
      (el as HTMLInputElement).checked ===
      (el as HTMLInputElement).defaultChecked
    );
  const select = el as HTMLSelectElement;
  const opts = Array.from(select.options);
  let expected = opts.filter((o) => o.defaultSelected).map((o) => o.value);
  if (!select.multiple) {
    expected = expected.length
      ? expected.slice(-1)
      : opts
          .filter(
            (o) =>
              !o.disabled &&
              !(
                o.parentElement instanceof HTMLOptGroupElement &&
                o.parentElement.disabled
              ),
          )
          .slice(0, 1)
          .map((o) => o.value);
  }
  return equal(valueOf(el, kind), expected);
}
export function compatible(el: Control, record: FieldRecord): boolean {
  if (record.kind !== kindOf(el)) return false;
  if (record.kind !== "select") return true;
  const select = el as HTMLSelectElement,
    values = record.value as string[];
  const options = Array.from(select.options);
  return (
    (select.multiple || values.length <= 1) &&
    new Set(values).size === values.length &&
    values.every(
      (value) =>
        options.filter((o) => o.value === value).length === 1 &&
        options.some(
          (o) =>
            o.value === value &&
            !o.disabled &&
            !(
              o.parentElement instanceof HTMLOptGroupElement &&
              o.parentElement.disabled
            ),
        ),
    )
  );
}
export function apply(el: Control, record: FieldRecord): boolean {
  const before = valueOf(el, record.kind);
  if (record.kind === "check")
    (el as HTMLInputElement).checked = record.value as boolean;
  else if (record.kind === "select") {
    const selected = new Set(record.value as string[]);
    for (const option of (el as HTMLSelectElement).options)
      option.selected = selected.has(option.value);
    if (!selected.size) (el as HTMLSelectElement).selectedIndex = -1;
  } else el.value = record.value as string;
  return !equal(before, valueOf(el, record.kind));
}
