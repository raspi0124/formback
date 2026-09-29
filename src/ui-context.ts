// Carry only the originating tab ID, never a page URL or form values.
export function targetTabId(hash: string): number | undefined {
  const raw = new URLSearchParams(hash.replace(/^#/, "")).get("tab");
  if (!raw || !/^\d+$/.test(raw)) return undefined;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id >= 0 ? id : undefined;
}
export function isExtensionUI(url: string | undefined, root: string): boolean {
  if (!url) return false;
  const page = url.split(/[?#]/, 1)[0];
  return page === root + "popup.html" || page === root + "options.html";
}
