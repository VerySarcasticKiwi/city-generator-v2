/** Small "i" buttons that explain a setting. One pop-up is shared by all of them: it opens on
 * hover, on keyboard focus and on tap, and closes on Escape, on scrolling (unless it was opened from
 * the keyboard) and on a tap elsewhere.
 * It sits in the page itself, not in the panel, whose scrolling would cut it off. */

let tip: HTMLElement | null = null;
let owner: HTMLButtonElement | null = null;
let timer = 0;

const TIP_ID = "info-tip";
/** Room between the button and the pop-up, and round the edge of the window, px. */
const GAP = 8, MARGIN = 8;
/** How long the pointer may take to cross from the button to the pop-up, ms. */
const LINGER_MS = 140;

function hide(): void {
  clearTimeout(timer);
  owner?.removeAttribute("aria-describedby");
  owner = null;
  if (tip) tip.hidden = true;
}

function hideSoon(): void {
  clearTimeout(timer);
  timer = window.setTimeout(hide, LINGER_MS);
}

function create(): HTMLElement {
  const el = document.createElement("div");
  el.id = TIP_ID;
  el.setAttribute("role", "tooltip");
  el.hidden = true;
  el.addEventListener("pointerenter", () => clearTimeout(timer));
  el.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") hideSoon(); });
  document.body.append(el);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") hide(); });
  document.addEventListener("pointerdown", (e) => {
    if (owner && !owner.contains(e.target as Node) && !el.contains(e.target as Node)) hide();
  });
  // Moving on with the Tab key can scroll the panel under the button just reached: its pop-up stays.
  document.addEventListener("scroll", () => { if (owner?.matches(":focus-visible")) place(owner); else hide(); }, { capture: true, passive: true });
  window.addEventListener("resize", hide);
  return el;
}

function show(button: HTMLButtonElement, text: string): void {
  clearTimeout(timer);
  tip ??= create();
  if (owner !== button) hide();
  owner = button;
  tip.textContent = text;
  tip.hidden = false;
  button.setAttribute("aria-describedby", TIP_ID);
  place(button);
}

function place(button: HTMLButtonElement): void {
  if (!tip) return;
  // Above the button, so that the slider under it stays in view; below where there is no room.
  const b = button.getBoundingClientRect(), t = tip.getBoundingClientRect();
  const above = b.top - GAP - t.height;
  const below = above < MARGIN;
  const mid = b.left + b.width / 2;
  const left = Math.max(MARGIN, Math.min(window.innerWidth - MARGIN - t.width, mid - t.width / 2));
  tip.classList.toggle("below", below);
  tip.style.left = `${left}px`;
  tip.style.top = `${below ? b.bottom + GAP : above}px`;
  tip.style.setProperty("--arrow", `${mid - left}px`);
}

/** A button that explains the setting called `label`. The text is asked for each time it opens. */
export function infoButton(label: string, text: () => string): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "info";
  b.setAttribute("aria-label", `About ${label}`);
  b.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.6" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="8" cy="5" r=".95" fill="currentColor"/><path d="M8 7.4v3.8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;
  // Whether the press that is under way found the pop-up open: a second tap closes it.
  let wasOpen = false;
  b.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") show(b, text()); });
  b.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") hideSoon(); });
  b.addEventListener("pointerdown", (e) => { wasOpen = e.pointerType !== "mouse" && owner === b; });
  b.addEventListener("focus", () => { if (b.matches(":focus-visible")) show(b, text()); });
  b.addEventListener("blur", hide);
  b.addEventListener("click", () => {
    if (wasOpen) hide();
    else show(b, text());
    wasOpen = false;
  });
  return b;
}
