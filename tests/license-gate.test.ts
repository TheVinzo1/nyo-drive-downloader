import { describe, expect, it } from "vitest";
import { LICENSE_REQUIRED, LICENSE_REQUIRED_CODE, gateDenial, isGated } from "../src/lib/license-gate";
import { LICENSE_CONFIG } from "../src/lib/license-config";
import { evaluateLicense, describeLicense, type StoredLicense } from "../src/lib/license";

const DAY = 24 * 60 * 60 * 1000;
const view = (record: StoredLicense | null, now: number) => describeLicense(evaluateLicense(record, now, LICENSE_CONFIG), record, LICENSE_CONFIG);
const T0 = Date.UTC(2027, 0, 10);
const ORG = "00000000-0000-4000-8000-0000000000aa";
const BENEFIT = "00000000-0000-4000-8000-0000000000bb";
const active: StoredLicense = { key: "ACME-1C285B2D-6CE6-4BC7-B8BE-ADB6A7E304DA", activationId: "act_1", verdict: "active", verifiedAt: T0, checkedAt: T0, limitActivations: 3 };

describe("isGated", () => {
  it("is on only when licenses are required AND real Polar IDs are configured", () => {
    expect(isGated(ORG, BENEFIT, true)).toBe(true);
    expect(isGated(ORG, BENEFIT, false)).toBe(false);
    expect(isGated("REPLACE_WITH_POLAR_ORGANIZATION_ID", BENEFIT, true)).toBe(false);
    expect(isGated(ORG, "REPLACE_WITH_POLAR_LICENSE_BENEFIT_ID", true)).toBe(false);
    expect(isGated("", BENEFIT, true)).toBe(false);
  });
  it("defaults to required when no build flag is defined (tests, plain builds)", () => {
    expect(LICENSE_REQUIRED).toBe(true);
  });
});

describe("gateDenial", () => {
  it("allows everything when the gate is off", () => {
    expect(gateDenial(view(null, T0), false)).toBeNull();
  });
  it("blocks starting downloads without a license, with a friendly message that says scanning is free", () => {
    const d = gateDenial(view(null, T0), true);
    expect(d).toMatchObject({ ok: false, code: LICENSE_REQUIRED_CODE });
    expect(d?.error).toMatch(/scanning is free/i);
    expect(d?.error).toMatch(/license/i);
  });
  it("allows an active license and one inside the offline grace period", () => {
    expect(gateDenial(view(active, T0 + 1), true)).toBeNull();
    expect(gateDenial(view(active, T0 + 3 * DAY), true)).toBeNull(); // 1 day interval + 3 days grace
    expect(gateDenial(view(active, T0 + 5 * DAY), true)).not.toBeNull();
  });
  it("blocks after grace, and for invalid keys (refunded, disabled, removed), naming the reason", () => {
    expect(gateDenial(view(active, T0 + 30 * DAY), true)?.error).toMatch(/connect/i);
    expect(gateDenial(view({ ...active, verdict: "invalid", reason: "not-valid" }, T0), true)?.error).toMatch(/no longer accepts|refunded/i);
  });
});
