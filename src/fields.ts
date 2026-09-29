import type { FieldRecord, Kind, Value } from "./shared";
export type Control =
  HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
export interface Entry {
  element: Control;
  kind: Kind;
  key: string;
}
const sensitive =
  /password|passwd|passcode|secret|token|one.?time|\botp\b|\bpin\b|\bcvv\b|\bcvc\b|credit.?card|card.?number|cc.?number|cc.?exp|cc.?csc|認証|暗証|パスワード|カード番号|セキュリティコード/i;
export function kindOf(el: Control): Kind | null {
  if (
    el.matches(":disabled") ||
    (el as HTMLInputElement).readOnly ||
    el.closest("[inert]")
  )
    return null;
  const ac = (el.getAttribute("autocomplete") ?? "").toLowerCase();
  if (
    ac === "off" ||
    el.form?.getAttribute("autocomplete")?.toLowerCase() === "off" ||
    /(?:^|\s)(?:cc-|one-time-code|current-password|new-password)/.test(ac)
  )
    return null;
  const labels = Array.from(el.labels ?? [])
    .map((l) => l.textContent)
    .join(" ");
  if (
    sensitive.test(
      [
        el.id,
        el.name,
        el.getAttribute("placeholder"),
        el.getAttribute("aria-label"),
        labels,
        ac,
      ].join(" "),
    )
  )
    return null;
  if (el.tagName === "TEXTAREA") return "textarea";
  if (el.tagName === "SELECT") return "select";
  const type = (el as HTMLInputElement).type;
  if (["checkbox", "radio"].includes(type)) return "check";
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
    el.type,
    el.id,
    el.name,
    ["radio", "checkbox"].includes(el.type) ? el.value : "",
    el.tagName === "SELECT" ? (el as HTMLSelectElement).multiple : false,
  ]);
}
export function entries(doc: Document): Entry[] {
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
            new URL(form.getAttribute("action") || doc.URL, doc.URL).origin +
              new URL(form.getAttribute("action") || doc.URL, doc.URL).pathname,
            (form.getAttribute("method") || "get").toLowerCase(),
          ]
        : ["outside-form"],
      elements.map(descriptor).sort(),
    ]);
    return { signature, elements };
  });
  const result: Entry[] = [];
  for (const group of forms) {
    if (forms.filter((f) => f.signature === group.signature).length !== 1)
      continue;
    for (const element of group.elements) {
      const kind = kindOf(element);
      if (!kind || (!element.id && !element.name)) continue;
      const d = descriptor(element);
      if (group.elements.filter((el) => descriptor(el) === d).length !== 1)
        continue;
      result.push({ element, kind, key: JSON.stringify([group.signature, d]) });
    }
  }
  return result;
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
