import { buildCsv, type ReportRow } from "../lib/report";
import type { Request, Response, StateResponse } from "../lib/messages";
import type { ItemStatus } from "../lib/types";
import { diagnose, listingPageFile } from "./diagnose";
import { licenseGate, licenseInfo, activateLicense, deactivateLicense, checkLicense } from "./license-runtime";
import { clearHistory, clearQueue, getQueue, maintain, recordNow, retryFromHistory, startFromScan } from "./queue-runtime";
import { history } from "./history-runtime";
import { cancelScan, getScanResult, getScanState, loadSettings, saveSettings, startScan } from "./scan-runner";

const PENDING_KEY = "pendingLink";

export async function setPendingLink(link: string): Promise<void> {
  await chrome.storage.local.set({ [PENDING_KEY]: link });
}

async function state(): Promise<StateResponse> {
  await maintain();
  const q = await getQueue();
  const items = q.getState().items;
  const got = await chrome.storage.local.get(PENDING_KEY);
  return {
    ok: true,
    scan: getScanState(),
    queue: items.length > 0 ? q.snapshot() : null,
    settings: await loadSettings(),
    pendingLink: (got[PENDING_KEY] as string | undefined) ?? null,
  };
}

async function report(): Promise<string> {
  const q = await getQueue();
  const scan = await getScanResult();
  const rows: ReportRow[] = q.getState().items.map((i) => ({
    path: i.path,
    size: i.size,
    status: i.status === "skipped" ? `skipped (${i.note ?? "skipped"})` : i.status,
    error: i.error,
  }));
  for (const b of scan?.blocked ?? []) rows.push({ path: b.path, size: 0, status: "blocked by owner", error: b.reason });
  for (const s of scan?.skipped ?? []) rows.push({ path: s.path, size: 0, status: "not downloaded", error: s.reason });
  return buildCsv(rows);
}

export async function handleMessage(req: Request): Promise<Response> {
  try {
    switch (req.type) {
      case "get-state":
        return await state();
      case "scan":
        startScan(req.link);
        return { ok: true };
      case "cancel-scan":
        cancelScan();
        return { ok: true };
      case "get-scan-result":
        return { ok: true, result: await getScanResult() };
      case "start": {
        const denied = await licenseGate();
        if (denied) return denied;
        const scan = await getScanResult();
        if (!scan) throw new Error("Scan a folder first.");
        const r = await startFromScan(scan, req.fileIds, await loadSettings());
        return { ok: true, queued: r.queued, skipped: r.skipped };
      }
      case "pause":
        await (await getQueue()).pause();
        await recordNow();
        return { ok: true };
      case "resume":
        await (await getQueue()).resume();
        await recordNow();
        return { ok: true };
      case "cancel":
        await (await getQueue()).cancel();
        await recordNow();
        return { ok: true };
      case "retry-failed":
        await (await getQueue()).retryFailed();
        await recordNow();
        return { ok: true };
      case "clear-queue":
        await clearQueue();
        return { ok: true };
      case "get-history":
        await maintain();
        return { ok: true, history: await history.list() };
      case "clear-history":
        await clearHistory();
        return { ok: true };
      case "history-retry-failed":
        return { ok: true, queued: (await retryFromHistory(req.id)).queued };
      case "open-downloads":
        await chrome.tabs.create({ url: `chrome://downloads/?q=${encodeURIComponent(req.query)}` });
        return { ok: true };
      case "save-settings": {
        const saved = await saveSettings(req.settings);
        (await getQueue()).setParallel(saved.parallel);
        return { ok: true };
      }
      case "get-report":
        return { ok: true, csv: await report() };
      case "take-pending-link": {
        const got = await chrome.storage.local.get(PENDING_KEY);
        await chrome.storage.local.remove(PENDING_KEY);
        return { ok: true, link: (got[PENDING_KEY] as string | undefined) ?? null };
      }
      case "get-item-statuses": {
        const statuses: Record<string, ItemStatus> = {};
        // Sizes cookie mode learned while downloading, so the file list can show them instead of "?".
        const sizes: Record<string, number> = {};
        for (const item of (await getQueue()).getState().items) {
          statuses[item.id] = item.status;
          if (!item.sizeUnknown && item.size > 0) sizes[item.id] = item.size;
        }
        return { ok: true, statuses, sizes };
      }
      case "diagnose":
        return { ok: true, ...(await diagnose(req.link, req.realDownload)) };
      case "save-listing-page":
        return { ok: true, listingFile: await listingPageFile(req.link) };
      case "get-license":
        return { ok: true, license: await licenseInfo() };
      case "activate-license":
        return await activateLicense(req.key);
      case "deactivate-license":
        return await deactivateLicense();
      case "check-license":
        return await checkLicense();
      case "open-folder":
      case "open-side-panel":
        return { ok: false, error: `${req.type} is handled by the service worker listener` };
    }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
