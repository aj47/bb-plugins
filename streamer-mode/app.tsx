// bb-plugin-streamer-mode — masks email addresses in the bb app shell.
//
// A content script watches the DOM and rewrites any email in visible text or
// in title/aria-label attributes, e.g. "email@example.com" -> "em•••@ex•••.com".
// Editable regions are skipped so typing is never altered. Clicking a masked
// email reveals it; clicking it again masks it. Disabling the plugin restores
// every original value.
import { definePluginApp } from "@get-bb/plugin-sdk/app";

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const ATTRIBUTES = ["title", "aria-label", "placeholder", "alt"];
const SKIP = "input, textarea, [contenteditable=''], [contenteditable='true'], script, style";
// What maskEmail produces, so a click can tell whether it landed on one.
const MASKED = /[A-Za-z0-9._%+-]{0,2}•••@[A-Za-z0-9.-]{0,2}•••\.[A-Za-z]{2,}/g;
const HOVER_CLASS = "bb-streamer-mode-email-hover";

function maskPart(part: string): string {
  return `${part.slice(0, 2)}•••`;
}

export function maskEmail(email: string): string {
  const [name, domain] = email.split("@");
  const dot = domain.lastIndexOf(".");
  return `${maskPart(name)}@${maskPart(domain.slice(0, dot))}${domain.slice(dot)}`;
}

function maskText(text: string): string {
  return text.replace(EMAIL, maskEmail);
}

function mountMasking(): () => void {
  const originalText = new Map<Text, string>();
  const originalAttrs = new Map<Element, Map<string, string>>();
  // Text nodes the user clicked to reveal, with the value they revealed. If the
  // app later changes the text, the new value is masked again.
  const revealed = new Map<Text, string>();

  const skipped = (element: Element | null) => element?.closest(SKIP) != null;

  const maskTextNode = (node: Text) => {
    if (skipped(node.parentElement)) return;
    const value = node.nodeValue ?? "";
    if (!value.includes("@")) return;
    if (revealed.get(node) === value) return;
    revealed.delete(node);
    const masked = maskText(value);
    if (masked === value) return;
    originalText.set(node, value);
    node.nodeValue = masked;
  };

  const maskAttrs = (element: Element) => {
    if (skipped(element)) return;
    for (const name of ATTRIBUTES) {
      const value = element.getAttribute(name);
      if (value === null || !value.includes("@")) continue;
      const masked = maskText(value);
      if (masked === value) continue;
      let saved = originalAttrs.get(element);
      if (saved === undefined) originalAttrs.set(element, (saved = new Map()));
      saved.set(name, value);
      element.setAttribute(name, masked);
    }
  };

  const scan = (root: Node) => {
    if (root instanceof Text) return maskTextNode(root);
    if (!(root instanceof Element)) return;
    maskAttrs(root);
    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT,
    );
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      if (node instanceof Text) maskTextNode(node);
      else maskAttrs(node as Element);
    }
  };

  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "characterData") scan(record.target);
      else if (record.type === "attributes") maskAttrs(record.target as Element);
      else record.addedNodes.forEach(scan);
    }
  });
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ATTRIBUTES,
  });
  scan(document.body);

  // Find the text node and character offset under the pointer, and whether
  // that offset sits inside a masked or a revealed email.
  const hitTest = (x: number, y: number): { node: Text; masked: boolean } | null => {
    let node: Node | null = null;
    let offset = 0;
    const doc = document as Document & {
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    };
    if (doc.caretPositionFromPoint) {
      const pos = doc.caretPositionFromPoint(x, y);
      if (pos) ({ offsetNode: node, offset } = pos);
    } else {
      const range = document.caretRangeFromPoint?.(x, y);
      if (range) ({ startContainer: node, startOffset: offset } = range);
    }
    if (!(node instanceof Text)) return null;
    const text = node;
    // The caret lands on the nearest character even past the end of a line,
    // so confirm the pointer is really over the text.
    const range = document.createRange();
    range.selectNodeContents(text);
    const over = [...range.getClientRects()].some(
      (r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom,
    );
    if (!over) return null;
    const value = text.nodeValue ?? "";
    const within = (pattern: RegExp) =>
      [...value.matchAll(pattern)].some(
        (m) => offset >= m.index && offset <= m.index + m[0].length,
      );
    if (originalText.has(text) && within(MASKED)) return { node: text, masked: true };
    if (revealed.get(text) === value && within(EMAIL)) return { node: text, masked: false };
    return null;
  };

  const toggle = (hit: { node: Text; masked: boolean }) => {
    const { node } = hit;
    if (hit.masked) {
      const original = originalText.get(node)!;
      originalText.delete(node);
      revealed.set(node, original);
      node.nodeValue = original;
    } else {
      revealed.delete(node);
      maskTextNode(node);
    }
  };

  // Swallow the whole press on an email so a row or button around it does not
  // also act on it; toggle on click.
  const swallow = (event: MouseEvent) => {
    if (event.button !== 0 || !hitTest(event.clientX, event.clientY)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const onClick = (event: MouseEvent) => {
    if (event.button !== 0) return;
    const hit = hitTest(event.clientX, event.clientY);
    if (!hit) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    toggle(hit);
  };

  // Show a pointer cursor over clickable emails.
  const style = document.createElement("style");
  style.textContent = `html.${HOVER_CLASS}, html.${HOVER_CLASS} * { cursor: pointer !important; }`;
  document.head.append(style);
  let frame = 0;
  const onMove = (event: MouseEvent) => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const hovering = hitTest(event.clientX, event.clientY) !== null;
      document.documentElement.classList.toggle(HOVER_CLASS, hovering);
    });
  };

  const pressEvents = ["pointerdown", "mousedown", "pointerup", "mouseup"] as const;
  for (const type of pressEvents) document.addEventListener(type, swallow, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("mousemove", onMove, { passive: true });

  return () => {
    for (const type of pressEvents) document.removeEventListener(type, swallow, true);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("mousemove", onMove);
    cancelAnimationFrame(frame);
    document.documentElement.classList.remove(HOVER_CLASS);
    style.remove();
    revealed.clear();
    observer.disconnect();
    for (const [node, value] of originalText) {
      if (node.isConnected && node.nodeValue === maskText(value)) node.nodeValue = value;
    }
    for (const [element, saved] of originalAttrs) {
      if (!element.isConnected) continue;
      for (const [name, value] of saved) {
        if (element.getAttribute(name) === maskText(value)) element.setAttribute(name, value);
      }
    }
    originalText.clear();
    originalAttrs.clear();
  };
}

export default definePluginApp((app) => {
  app.contentScripts.register({
    id: "mask-emails",
    mount: () => mountMasking(),
  });
});
