/** The About panel: what the app is, where to send feedback, and the licences. Escape closes it
 * (the browser does that for a modal dialog), and so do its button and a click beside it. */
export function bindAbout(): void {
  const dialog = document.getElementById("about") as HTMLDialogElement;
  for (const b of document.querySelectorAll<HTMLButtonElement>(".open-about")) b.addEventListener("click", () => dialog.showModal());
  dialog.querySelector<HTMLButtonElement>(".close")!.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => {
    if (e.target !== dialog) return; // the dialog itself is hit only on its padding or the backdrop
    const r = dialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
  });
}
