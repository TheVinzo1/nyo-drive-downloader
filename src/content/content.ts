import { isFolderPageUrl } from "../lib/folder-link";
import { createPanel } from "./panel";

const panel = createPanel();

function sync(): void {
  if (isFolderPageUrl(location.href) && document.body) {
    panel.mount();
    panel.routeChanged();
  } else {
    panel.unmount();
  }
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
