import { isFolderPageUrl } from "../lib/folder-link";
import type { Request, Response } from "../lib/messages";

const BUTTON_ID = "nyodrivedown-button";
const LABEL = "Download folder (no zip)";

function removeButton(): void {
  document.getElementById(BUTTON_ID)?.remove();
}

function setLabel(button: HTMLButtonElement, text: string, busy = false): void {
  button.textContent = text;
  button.disabled = busy;
}

function createButton(): HTMLButtonElement {
  const button = document.createElement("button");
  button.id = BUTTON_ID;
  button.type = "button";
  button.title = "Download this folder with NyoDriveDown. Files are saved one by one, not as a zip.";
  setLabel(button, LABEL);
  button.addEventListener("click", () => {
    const request: Request = { type: "open-folder", link: location.href };
    setLabel(button, "Opening NyoDriveDown...", true);
    chrome.runtime
      .sendMessage<Request, Response>(request)
      .then((response) => {
        setLabel(button, response?.ok ? LABEL : "Could not open. Click the toolbar icon", false);
        if (!response?.ok) window.setTimeout(() => setLabel(button, LABEL), 4000);
      })
      .catch(() => {
        // The extension was reloaded or updated while this page stayed open.
        setLabel(button, "Reload this page, then try again", false);
      });
    window.setTimeout(() => button.isConnected && setLabel(button, LABEL), 1500);
  });
  return button;
}

function sync(): void {
  const present = document.getElementById(BUTTON_ID);
  if (!isFolderPageUrl(location.href)) {
    if (present) removeButton();
    return;
  }
  if (!present && document.body) document.body.appendChild(createButton());
}

// Drive is a single-page app: the address changes without a page load, and it can rebuild the DOM.
let timer: number | undefined;
const schedule = () => {
  window.clearTimeout(timer);
  timer = window.setTimeout(sync, 150);
};
new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
// pushState fires no event and does not always change the DOM, so also check the address now and then.
window.setInterval(sync, 1000);
window.addEventListener("popstate", schedule);
window.addEventListener("hashchange", schedule);
sync();
