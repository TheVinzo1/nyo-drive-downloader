// THE gate. This is the only place that decides whether a license is needed, and the only thing the rest of the
// extension calls to enforce it:
//   - src/background/messages.ts calls gateDenial() once, in the "start" request (that covers both the side panel
//     and the in-page panel, which both start downloads through that request).
//   - the side panel shows its activation prompt when the license info says `gated`.
// To remove licensing entirely: delete that one gateDenial() call and the prompt. To test without a license: build
// with LICENSE_REQUIRED=false (see docs/LICENSING.md); then isGated() is false and nothing is blocked or shown.
import { ACTIVE_BENEFIT_ID, ACTIVE_ORGANIZATION_ID, PURCHASE_URL, isLicenseConfigured } from "./license-config";
import type { LicenseView } from "./license";

declare const __NYO_LICENSE_REQUIRED__: boolean | undefined;

/** Set at build time by LICENSE_REQUIRED=false|true (default true). Plain `tsc`/vitest runs see the default. */
export const LICENSE_REQUIRED: boolean = typeof __NYO_LICENSE_REQUIRED__ === "boolean" ? __NYO_LICENSE_REQUIRED__ : true;

export const LICENSE_REQUIRED_CODE = "license-required";

/**
 * A gated build blocks starting downloads without a license. With the placeholder Polar IDs the gate stays off:
 * no real key could be checked, and a build nobody can unlock helps nobody. `npm run package` refuses to build such a
 * release (see scripts/package.mjs), so this never ships by accident.
 */
export function isGated(
  organizationId: string = ACTIVE_ORGANIZATION_ID,
  benefitId: string = ACTIVE_BENEFIT_ID,
  required: boolean = LICENSE_REQUIRED,
): boolean {
  return required && isLicenseConfigured(organizationId, benefitId);
}

export interface GateDenial {
  ok: false;
  error: string;
  code: typeof LICENSE_REQUIRED_CODE;
}

/** null = go ahead. Otherwise the refusal to return to whoever pressed Start. Scanning never calls this. */
export function gateDenial(view: LicenseView, gated: boolean = isGated()): GateDenial | null {
  if (!gated || view.licensed) return null;
  const how = "Open the Nyo Drive Assistant side panel, then Settings, then License, and paste your key.";
  const error =
    view.state === "none"
      ? `Scanning is free, but downloading needs a Nyo Drive Assistant license. ${how}`
      : `Downloads are paused: ${view.message} ${view.state === "needs-check" ? "" : how}`.trim();
  return { ok: false, error, code: LICENSE_REQUIRED_CODE };
}

/** What the side panel gets: the license view plus whether this build enforces licenses at all. */
export interface LicenseInfo extends LicenseView {
  /** True when starting downloads needs a license in this build. */
  gated: boolean;
  /** False while the Polar organization or benefit ID is still a placeholder. */
  configured: boolean;
  /** False in an ungated test build (LICENSE_REQUIRED=false). */
  required: boolean;
  purchaseUrl: string;
}

export function toLicenseInfo(view: LicenseView): LicenseInfo {
  return {
    ...view,
    gated: isGated(),
    configured: isLicenseConfigured(),
    required: LICENSE_REQUIRED,
    purchaseUrl: PURCHASE_URL,
  };
}
