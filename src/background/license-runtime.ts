// Chrome wiring for the license service (src/lib/license.ts): storage, alarm, message handlers.
// The key is stored in chrome.storage.local (this PC only) and never logged: nothing in this file logs at all.
import { createLicenseService, type LicenseStore, type StoredLicense } from "../lib/license";
import { LICENSE_CONFIG } from "../lib/license-config";
import { gateDenial, isGated, toLicenseInfo, type GateDenial, type LicenseInfo } from "../lib/license-gate";
import type { Response } from "../lib/messages";

const RECORD_KEY = "license";
export const LICENSE_ALARM = "nyo-license";
const ALARM_EVERY_MINUTES = 60;

const store: LicenseStore = {
  async load() {
    const got = await chrome.storage.local.get(RECORD_KEY);
    return (got[RECORD_KEY] as StoredLicense | undefined) ?? null;
  },
  async save(record) {
    await chrome.storage.local.set({ [RECORD_KEY]: record });
  },
  async clear() {
    await chrome.storage.local.remove(RECORD_KEY);
  },
};

export const license = createLicenseService({ store, fetch: (input, init) => fetch(input, init), now: () => Date.now(), config: LICENSE_CONFIG });

export async function licenseInfo(): Promise<LicenseInfo> {
  return toLicenseInfo(license.view(await store.load()));
}

/** Called when someone presses Start. Re-checks first when the key is not plainly active, so a refund, a restored key or a long offline spell is seen. */
export async function licenseGate(): Promise<GateDenial | null> {
  if (!isGated()) return null;
  let view = license.view(await store.load());
  if (view.state === "grace") view = await license.refresh();
  // An invalid key is re-checked too: if the seller restored it at Polar, Start works again straight away.
  else if (view.state === "needs-check" || view.state === "invalid") view = await license.refresh({ force: true });
  return gateDenial(view);
}

export async function activateLicense(key: string): Promise<Response> {
  const r = await license.activate(key);
  return r.ok ? { ok: true, license: toLicenseInfo(r.view) } : { ok: false, error: r.error, code: r.code };
}

export async function deactivateLicense(): Promise<Response> {
  const { hadActivation, released } = await license.deactivate();
  const notice =
    hadActivation && !released
      ? "This key is removed from Nyo Drive Assistant on this computer, but Polar could not be reached, so this computer still counts toward the key's device limit. Free it in your Polar customer portal, or ask the seller."
      : undefined;
  return { ok: true, license: await licenseInfo(), ...(notice ? { notice } : {}) };
}

export async function checkLicense(): Promise<Response> {
  await license.refresh({ force: true });
  return { ok: true, license: await licenseInfo() };
}

/** One slow alarm re-checks the key when it is due (refresh does nothing until then). Only gated builds need it. */
export async function ensureLicenseAlarm(): Promise<void> {
  if (!isGated()) return;
  // Keep an alarm from an older build only if it already has today's period.
  if ((await chrome.alarms.get(LICENSE_ALARM))?.periodInMinutes === ALARM_EVERY_MINUTES) return;
  await chrome.alarms.create(LICENSE_ALARM, { delayInMinutes: 5, periodInMinutes: ALARM_EVERY_MINUTES });
}

export async function onLicenseAlarm(): Promise<void> {
  try {
    await license.refresh();
  } catch {
    // a failed background re-check must never surface or lock anything
  }
}
