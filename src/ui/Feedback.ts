/** The feedback form in the About panel. The site has no server, so Web3Forms delivers the messages.
 * Its access key (VITE_FEEDBACK_KEY in .env) is public by design and hides the owner's address.
 * Without a key the panel keeps its link to the GitHub issues. */

const ENDPOINT = "https://api.web3forms.com/submit";
const KEY: string = import.meta.env.VITE_FEEDBACK_KEY ?? "";

/** `cityUrl` gives the link to the city on screen, which goes along with the message. */
export function bindFeedback(cityUrl: () => string): void {
  if (!KEY) return;
  const form = document.getElementById("feedback") as HTMLFormElement;
  const status = form.querySelector<HTMLParagraphElement>(".status")!;
  const button = form.querySelector<HTMLButtonElement>("button")!;
  form.hidden = false;
  document.getElementById("feedback-link")!.hidden = true;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const data = new FormData(form);
    const email = String(data.get("email")).trim();
    button.disabled = true;
    status.textContent = "Sending…";
    try {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          access_key: KEY,
          subject: "City Generator feedback",
          message: data.get("message"),
          ...(email && { email }),
          city: cityUrl(),
          botcheck: data.has("botcheck"),
        }),
      });
      if (!res.ok || !(await res.json()).success) throw new Error(String(res.status));
      form.reset();
      status.textContent = "Thank you, your message was sent.";
    } catch {
      // The text stays in the box, so nothing is lost.
      status.textContent = "Your message could not be sent. Please try again in a few minutes.";
    } finally {
      button.disabled = false;
      status.scrollIntoView({ block: "nearest" });
    }
  });
}
