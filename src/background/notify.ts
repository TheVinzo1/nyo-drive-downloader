import { buildNotification, type HistoryBatch } from "../lib/history";

const PREFIX = "nyo-batch:";

export async function showBatchNotification(batch: HistoryBatch): Promise<void> {
  const { title, message } = buildNotification(batch);
  try {
    await chrome.notifications.create(`${PREFIX}${batch.id}:${Date.now()}`, {
      type: "basic",
      iconUrl: chrome.runtime.getURL("icons/icon128.png"),
      title,
      message,
      priority: 0,
    });
  } catch (e) {
    console.warn("[Nyo Drive Assistant] could not show the notification", e);
  }
}

/** Clicking the notification opens the side panel where Chrome allows it, else Chrome's downloads page. */
export function wireNotificationClicks(): void {
  chrome.notifications.onClicked.addListener((id) => {
    if (!id.startsWith(PREFIX)) return;
    void chrome.notifications.clear(id);
    void chrome.windows
      .getLastFocused()
      .then((w) => chrome.sidePanel.open({ windowId: w.id! }))
      .catch(() => chrome.tabs.create({ url: "chrome://downloads" }));
  });
}
