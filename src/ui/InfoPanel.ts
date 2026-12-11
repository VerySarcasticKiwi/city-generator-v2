/** The info panel for click to inspect: title, what it is, and a table of facts. Closed by its
 * button, by Escape, or by clicking empty ground. */

import type { InspectInfo } from "../render/inspect";

export function bindInfoPanel(host: HTMLElement, close: () => void): (info: InspectInfo | null) => void {
  const panel = document.createElement("aside");
  panel.id = "inspect";
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Details");
  panel.innerHTML = `<header><div><h2 class="title"></h2><p class="sub"></p></div><button type="button" class="close" aria-label="Close" title="Close (Esc)">×</button></header><table><tbody></tbody></table>`;
  host.append(panel);
  panel.querySelector<HTMLButtonElement>(".close")!.addEventListener("click", close);
  // Clicks and drags on the panel do not reach the map.
  for (const ev of ["pointerdown", "wheel", "dblclick"]) panel.addEventListener(ev, (e) => e.stopPropagation());
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !panel.hidden) close();
  });
  return (info) => {
    panel.hidden = !info;
    if (!info) return;
    panel.dataset.kind = info.kind;
    panel.querySelector(".title")!.textContent = info.title;
    const sub = panel.querySelector<HTMLParagraphElement>(".sub")!;
    sub.textContent = info.subtitle ?? "";
    sub.hidden = !info.subtitle;
    const body = panel.querySelector("tbody")!;
    body.replaceChildren(...info.rows.map(([k, v]) => {
      const tr = document.createElement("tr");
      const th = document.createElement("th");
      const td = document.createElement("td");
      th.textContent = k;
      td.textContent = v;
      tr.append(th, td);
      return tr;
    }));
  };
}
