// Everything the owner edits to sell Nyo Drive Assistant with Polar license keys. See docs/LICENSING.md.
// Nothing here is secret: these IDs ship inside every copy of the extension, and the Polar endpoints used here
// need no access token. Never put a Polar access token in this repo or in the extension.

/**
 * Your Polar organization ID (Polar: Settings, Identifiers, or `polar organizations list`). Stops a key from
 * another Polar organization unlocking Nyo Drive Assistant. While this is still the placeholder, the license gate
 * switches itself off, because no real key could be checked.
 */
export const POLAR_ORGANIZATION_ID = "76023dac-513a-4229-b6ab-72b39b4f9478";

/**
 * The ID of the License Keys benefit you attached to the Nyo Drive Assistant product (Polar: Catalog, Benefits, open it,
 * copy the ID from its page or URL). Stops a key for another product of yours unlocking Nyo Drive Assistant.
 */
export const POLAR_BENEFIT_ID = "4f9574e6-f04a-44ac-a98f-f4fda644e2dd";

/**
 * How many computers one key may be activated on is set in Polar, not here: open the benefit and turn on
 * "Limit Activations" (for example 3). This build reads that number back and shows it in the License section.
 */

/** Re-check the key with Polar this often (refunds, disabled keys and removed devices are noticed within about this long). */
export const CHECK_INTERVAL_DAYS = 1;

/**
 * If a re-check cannot reach Polar (offline, rate limited, Polar down), the license keeps working this many days
 * after the check became due. The longest a licensed user can work fully offline is
 * CHECK_INTERVAL_DAYS + OFFLINE_GRACE_DAYS days after their last successful check.
 */
export const OFFLINE_GRACE_DAYS = 3;

/** Do not hit Polar more than once per this many hours while it keeps failing (no hammering, no lock-out). */
export const RETRY_AFTER_FAILURE_HOURS = 1;

/** Shown as a "Get a license" link in the activation prompt when it is not empty. Put your Polar checkout URL here. */
export const PURCHASE_URL = "https://buy.polar.sh/polar_cl_wD7HXAo1756914YYCpbOkkc51swxXWKDxo5Hp0ps9jr";

/** Sent as the Polar-Version header. Pinned so a Polar API change cannot silently change what the extension sends. */
export const POLAR_API_VERSION = "2026-10";

export const PLACEHOLDER_ORGANIZATION_ID = "REPLACE_WITH_POLAR_ORGANIZATION_ID";
export const PLACEHOLDER_BENEFIT_ID = "REPLACE_WITH_POLAR_LICENSE_BENEFIT_ID";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

declare const __NYO_POLAR_API__: string | undefined;
declare const __NYO_ORGANIZATION_ID__: string | undefined;
declare const __NYO_BENEFIT_ID__: string | undefined;

/** The values in force: the ones above, except in the local end-to-end test build (fake Polar, fake IDs). */
export const ACTIVE_ORGANIZATION_ID: string =
  typeof __NYO_ORGANIZATION_ID__ === "string" ? __NYO_ORGANIZATION_ID__ : POLAR_ORGANIZATION_ID;
export const ACTIVE_BENEFIT_ID: string = typeof __NYO_BENEFIT_ID__ === "string" ? __NYO_BENEFIT_ID__ : POLAR_BENEFIT_ID;

/** Polar's public (no token) customer-portal API. Replaced only in the local end-to-end test build. */
export const POLAR_API_BASE: string = typeof __NYO_POLAR_API__ === "string" ? __NYO_POLAR_API__ : "https://api.polar.sh";

export interface LicenseConfig {
  organizationId: string;
  benefitId: string;
  apiBase: string;
  checkIntervalMs: number;
  graceMs: number;
  retryAfterFailureMs: number;
  timeoutMs: number;
}

export const LICENSE_CONFIG: LicenseConfig = {
  organizationId: ACTIVE_ORGANIZATION_ID,
  benefitId: ACTIVE_BENEFIT_ID,
  apiBase: POLAR_API_BASE,
  checkIntervalMs: CHECK_INTERVAL_DAYS * DAY_MS,
  graceMs: OFFLINE_GRACE_DAYS * DAY_MS,
  retryAfterFailureMs: RETRY_AFTER_FAILURE_HOURS * HOUR_MS,
  timeoutMs: 15_000,
};

export function isLicenseConfigured(
  organizationId: string = ACTIVE_ORGANIZATION_ID,
  benefitId: string = ACTIVE_BENEFIT_ID,
): boolean {
  const real = (v: string, placeholder: string) => v.trim() !== "" && v !== placeholder;
  return real(organizationId, PLACEHOLDER_ORGANIZATION_ID) && real(benefitId, PLACEHOLDER_BENEFIT_ID);
}
