import { describe, expect, it, vi } from "vitest";
import { LICENSE_CONFIG, isLicenseConfigured, type LicenseConfig } from "../src/lib/license-config";
import {
  createLicenseService,
  evaluateLicense,
  maskKey,
  normalizeKey,
  parseActivation,
  parseCheck,
  type LicenseStore,
  type StoredLicense,
} from "../src/lib/license";

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const T0 = Date.UTC(2027, 0, 10, 12, 0, 0);
const KEY = "ACME-1C285B2D-6CE6-4BC7-B8BE-ADB6A7E304DA";
const ORG = "00000000-0000-4000-8000-0000000000aa";
const BENEFIT = "00000000-0000-4000-8000-0000000000bb";
const ACT = "11111111-2222-4333-8444-555555555555";
const CFG: LicenseConfig = {
  ...LICENSE_CONFIG,
  organizationId: ORG,
  benefitId: BENEFIT,
  apiBase: "https://polar.test",
  checkIntervalMs: 7 * DAY,
  graceMs: 14 * DAY,
  retryAfterFailureMs: HOUR,
  timeoutMs: 1000,
};

const granted = (over: Record<string, unknown> = {}) => ({
  id: "lk_1",
  status: "granted",
  key: KEY,
  display_key: "ACME-…4DA",
  limit_activations: 3,
  usage: 0,
  limit_usage: null,
  expires_at: null,
  ...over,
});

class MemoryStore implements LicenseStore {
  record: StoredLicense | null = null;
  async load() {
    return this.record;
  }
  async save(r: StoredLicense) {
    this.record = r;
  }
  async clear() {
    this.record = null;
  }
}

type Reply = { status: number; body?: unknown } | Error;
type Routes = Partial<Record<"validate" | "activate" | "deactivate", (body: Record<string, unknown>) => Reply>>;

function setup(routes: Routes, start = T0) {
  const store = new MemoryStore();
  const calls: { path: string; url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  const clock = { now: start };
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const path = u.split("/").pop() ?? "";
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    calls.push({ path, url: u, headers: init?.headers as Record<string, string>, body });
    const handler = routes[path as keyof Routes];
    const r: Reply = handler ? handler(body) : { status: 500 };
    if (r instanceof Error) throw r;
    const text = r.body === undefined ? null : JSON.stringify(r.body);
    return new Response(r.status === 204 ? null : text, { status: r.status });
  }) as typeof fetch;
  const service = createLicenseService({ store, fetch: fetchImpl, now: () => clock.now, config: CFG });
  return { store, calls, clock, service };
}

const ok200 = (over?: Record<string, unknown>) => () => ({ status: 200, body: granted(over) });
const activated = () => ({ status: 200, body: { id: ACT, license_key: KEY } });

describe("normalizeKey / maskKey", () => {
  it("trims and drops inner whitespace; rejects empty or absurd input", () => {
    expect(normalizeKey(`  ${KEY}\n`)).toBe(KEY);
    expect(normalizeKey("ACME-1C28 5B2D")).toBe("ACME-1C285B2D");
    expect(normalizeKey("   ")).toBeNull();
    expect(normalizeKey("x".repeat(300))).toBeNull();
  });
  it("masks all but the last four characters", () => {
    expect(maskKey(KEY)).toBe("••••-04DA");
    expect(maskKey(KEY)).not.toContain("ACME");
  });
});

describe("parseCheck (POST /validate)", () => {
  const now = T0;
  it("accepts a granted key and reads the device limit", () => {
    expect(parseCheck(200, granted(), now)).toEqual({ kind: "valid", limitActivations: 3 });
  });
  it("treats no limit as null", () => {
    expect(parseCheck(200, granted({ limit_activations: null }), now)).toEqual({ kind: "valid", limitActivations: null });
  });
  it("a 404 is Polar saying no (refunded, disabled, expired, or device removed)", () => {
    expect(parseCheck(404, { error: "ResourceNotFound", detail: "License key not found" }, now)).toEqual({ kind: "invalid", reason: "not-valid" });
  });
  it("a status other than granted is invalid", () => {
    expect(parseCheck(200, granted({ status: "disabled" }), now)).toEqual({ kind: "invalid", reason: "not-granted" });
  });
  it("an expires_at in the past is invalid, in the future is valid, garbage is not a reason to lock out", () => {
    expect(parseCheck(200, granted({ expires_at: new Date(now - DAY).toISOString() }), now)).toEqual({ kind: "invalid", reason: "expired" });
    expect(parseCheck(200, granted({ expires_at: new Date(now + DAY).toISOString() }), now)).toMatchObject({ kind: "valid" });
    expect(parseCheck(200, granted({ expires_at: "not-a-date" }), now)).toMatchObject({ kind: "valid" });
  });
  it.each([
    [429, "rate-limited"],
    [500, "server-error"],
    [503, "server-error"],
    [400, "rejected"],
    [401, "rejected"],
    [422, "rejected"],
  ])("HTTP %i is unreachable (%s), never a verdict on the key", (status, reason) => {
    expect(parseCheck(status, { detail: "x" }, now)).toEqual({ kind: "unreachable", reason });
  });
  it("a 200 without a JSON object is unreachable", () => {
    expect(parseCheck(200, "<html>maintenance</html>", now)).toEqual({ kind: "unreachable", reason: "bad-response" });
    expect(parseCheck(200, null, now)).toEqual({ kind: "unreachable", reason: "bad-response" });
  });
});

describe("parseActivation (POST /activate)", () => {
  it("returns the activation id on success", () => {
    expect(parseActivation(200, { id: ACT })).toEqual({ kind: "activated", id: ACT });
  });
  it("403 means not allowed right now (revoked, or device limit reached)", () => {
    expect(parseActivation(403, { detail: "limit" })).toEqual({ kind: "not-allowed" });
  });
  it("404 means the key is unknown", () => {
    expect(parseActivation(404, {})).toEqual({ kind: "invalid", reason: "not-valid" });
  });
  it("422 and 400 mean our request is wrong (rejected), 429 and 5xx mean try later", () => {
    expect(parseActivation(422, {})).toMatchObject({ kind: "rejected" });
    expect(parseActivation(400, {})).toMatchObject({ kind: "rejected" });
    expect(parseActivation(429, {})).toMatchObject({ kind: "unreachable", reason: "rate-limited" });
    expect(parseActivation(502, {})).toMatchObject({ kind: "unreachable", reason: "server-error" });
  });
  it("a 200 without an id is unreachable, never a success", () => {
    expect(parseActivation(200, { nope: true })).toMatchObject({ kind: "unreachable" });
  });
});

describe("evaluateLicense (the 7-day check and 14-day grace)", () => {
  const rec = (verifiedAt: number, over: Partial<StoredLicense> = {}): StoredLicense => ({ key: KEY, verdict: "active", verifiedAt, checkedAt: verifiedAt, ...over });
  it("none, invalid", () => {
    expect(evaluateLicense(null, T0, CFG)).toMatchObject({ state: "none", licensed: false });
    expect(evaluateLicense(rec(T0, { verdict: "invalid" }), T0, CFG)).toMatchObject({ state: "invalid", licensed: false });
  });
  it("active until the check is due, then grace, then needs-check", () => {
    expect(evaluateLicense(rec(T0), T0 + 6 * DAY, CFG)).toMatchObject({ state: "active", licensed: true });
    expect(evaluateLicense(rec(T0), T0 + 7 * DAY, CFG)).toMatchObject({ state: "grace", licensed: true });
    expect(evaluateLicense(rec(T0), T0 + 21 * DAY, CFG)).toMatchObject({ state: "grace", licensed: true });
    expect(evaluateLicense(rec(T0), T0 + 21 * DAY + 1, CFG)).toMatchObject({ state: "needs-check", licensed: false });
  });
  it("a clock that goes backwards does not break the grace period", () => {
    expect(evaluateLicense(rec(T0), T0 - DAY, CFG)).toMatchObject({ state: "active", licensed: true });
  });
});

describe("activate", () => {
  it("empty input is refused without any network call", async () => {
    const { calls, service } = setup({});
    expect(await service.activate("   ")).toMatchObject({ ok: false, code: "empty" });
    expect(calls).toHaveLength(0);
  });

  it("refuses to call Polar while the organization or benefit ID is still the placeholder", async () => {
    const store = new MemoryStore();
    const calls: string[] = [];
    const svc = createLicenseService({
      store,
      fetch: (async (url: string | URL | Request) => { calls.push(String(url)); return new Response("{}", { status: 200 }); }) as typeof fetch,
      now: () => T0,
      config: { ...CFG, organizationId: "REPLACE_WITH_POLAR_ORGANIZATION_ID" },
    });
    expect(await svc.activate(KEY)).toMatchObject({ ok: false, code: "misconfigured" });
    expect(calls).toHaveLength(0);
  });

  it("happy path: one activation, one confirming check with the activation id, no counted increment anywhere", async () => {
    const { calls, store, service } = setup({ activate: activated, validate: ok200() });
    const r = await service.activate(` ${KEY} `);
    expect(r).toMatchObject({ ok: true, view: { state: "active", licensed: true, limitActivations: 3 } });
    expect(calls.map((c) => c.path)).toEqual(["activate", "validate"]);
    expect(calls[1]?.body).toMatchObject({ key: KEY, organization_id: ORG, benefit_id: BENEFIT, activation_id: ACT });
    expect(store.record).toMatchObject({ key: KEY, activationId: ACT, verdict: "active", limitActivations: 3 });
    expect(JSON.stringify(calls.map((c) => c.body))).not.toContain("increment");
  });

  it("sends the Polar-Version header and posts only to the customer-portal endpoints (no access token)", async () => {
    const { calls, service } = setup({ activate: activated, validate: ok200() });
    await service.activate(KEY);
    for (const c of calls) {
      expect(c.url).toMatch(/^https:\/\/polar\.test\/v1\/customer-portal\/license-keys\//);
      expect(c.headers["Polar-Version"]).toBe("2026-10");
      expect(c.headers).not.toHaveProperty("Authorization");
    }
  });

  it("limit reached (403, then the probe shows the limit): refused, and nothing is stored", async () => {
    const { store, service } = setup({
      activate: () => ({ status: 403, body: { detail: "limit" } }),
      validate: () => ({ status: 200, body: granted({ limit_activations: 3 }) }),
    });
    const r = await service.activate(KEY);
    expect(r).toMatchObject({ ok: false, code: "limit" });
    expect(r.ok === false && r.error).toMatch(/3 computers/);
    expect(store.record).toBeNull();
  });

  it("403 for a key with no activation limit: works without an activation id", async () => {
    const { store, service } = setup({
      activate: () => ({ status: 403, body: {} }),
      validate: () => ({ status: 200, body: granted({ limit_activations: null }) }),
    });
    expect(await service.activate(KEY)).toMatchObject({ ok: true, view: { state: "active" } });
    expect(store.record).toMatchObject({ key: KEY, verdict: "active", limitActivations: null });
    expect(store.record?.activationId).toBeUndefined();
  });

  it("a refunded, disabled or expired key (404) is refused with the 'not accepted' message", async () => {
    const { store, service } = setup({ activate: () => ({ status: 404, body: {} }) });
    const r = await service.activate(KEY);
    expect(r).toMatchObject({ ok: false, code: "invalid" });
    expect(r.ok === false && r.error).toMatch(/refunded, disabled or expired/);
    expect(store.record).toBeNull();
  });

  it("403 then a 404 on the probe (revoked key) is refused as invalid", async () => {
    const { service } = setup({
      activate: () => ({ status: 403, body: {} }),
      validate: () => ({ status: 404, body: {} }),
    });
    expect(await service.activate(KEY)).toMatchObject({ ok: false, code: "invalid" });
  });

  it("Polar busy (429 / 5xx) says try again, not 'invalid'; a network failure says check your connection", async () => {
    const busy = setup({ activate: () => ({ status: 429, body: {} }) });
    const r1 = await busy.service.activate(KEY);
    expect(r1).toMatchObject({ ok: false, code: "unreachable" });
    expect(r1.ok === false && r1.error).toMatch(/busy/);

    const offline = setup({ activate: () => new TypeError("Failed to fetch") });
    const r2 = await offline.service.activate(KEY);
    expect(r2).toMatchObject({ ok: false, code: "unreachable" });
    expect(r2.ok === false && r2.error).toMatch(/internet connection/);
    expect(offline.store.record).toBeNull();
  });

  it("a 422 from Polar is a setup problem (misconfigured), not a bad key", async () => {
    const { service } = setup({ activate: () => ({ status: 422, body: {} }) });
    expect(await service.activate(KEY)).toMatchObject({ ok: false, code: "misconfigured" });
  });

  it("pasting the same key again on the same computer does not burn a second activation", async () => {
    const { calls, service } = setup({ activate: activated, validate: ok200() });
    await service.activate(KEY);
    calls.length = 0;
    const r = await service.activate(KEY);
    expect(r).toMatchObject({ ok: true });
    expect(calls.map((c) => c.path)).toEqual(["validate"]);
  });

  it("if the stored activation was removed in Polar, a new activation is made", async () => {
    const { store, calls, service } = setup({
      activate: activated,
      validate: (body) => (body.activation_id === "old" ? { status: 404, body: {} } : { status: 200, body: granted() }),
    });
    await store.save({ key: KEY, activationId: "old", verdict: "active", verifiedAt: T0, checkedAt: T0 });
    expect(await service.activate(KEY)).toMatchObject({ ok: true });
    expect(calls.map((c) => c.path)).toEqual(["validate", "activate", "validate"]);
    expect(store.record?.activationId).toBe(ACT);
  });

  it("switching to another key releases this computer's old activation (best effort)", async () => {
    const OTHER = "OTHER-KEY-0001";
    const { store, calls, service } = setup({ activate: activated, validate: ok200(), deactivate: () => ({ status: 204 }) });
    await store.save({ key: OTHER, activationId: "old-act", verdict: "active", verifiedAt: T0, checkedAt: T0 });
    await service.activate(KEY);
    const dead = calls.find((c) => c.path === "deactivate");
    expect(dead?.body).toMatchObject({ key: OTHER, activation_id: "old-act" });
  });
});

describe("refresh (the 7-day re-check)", () => {
  const stored = (verifiedAt: number, over: Partial<StoredLicense> = {}): StoredLicense => ({
    key: KEY,
    activationId: ACT,
    verdict: "active",
    verifiedAt,
    checkedAt: verifiedAt,
    limitActivations: 3,
    ...over,
  });

  it("does nothing while the last check is fresh (no network at all)", async () => {
    const { calls, store, service } = setup({ validate: ok200() });
    await store.save(stored(T0));
    await service.refresh();
    expect(calls).toHaveLength(0);
  });

  it("when due, re-checks with the activation id and NEVER asks Polar to count a use", async () => {
    const { calls, store, clock, service } = setup({ validate: ok200() });
    await store.save(stored(T0));
    clock.now = T0 + 8 * DAY;
    const v = await service.refresh();
    expect(v).toMatchObject({ state: "active", licensed: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.path).toBe("validate");
    expect(calls[0]?.body).toMatchObject({ activation_id: ACT });
    expect(calls[0]?.body).not.toHaveProperty("increment_usage");
    expect(store.record?.verifiedAt).toBe(T0 + 8 * DAY);
  });

  it("a refund or disable (404) marks the key invalid, so downloads are blocked", async () => {
    const { store, clock, service } = setup({ validate: () => ({ status: 404, body: {} }) });
    await store.save(stored(T0));
    clock.now = T0 + 8 * DAY;
    const v = await service.refresh();
    expect(v).toMatchObject({ state: "invalid", licensed: false });
    expect(store.record?.verdict).toBe("invalid");
  });

  it("an expired key (expires_at passed) is invalid on the next check", async () => {
    const { store, clock, service } = setup({ validate: () => ({ status: 200, body: granted({ expires_at: new Date(T0 + 1).toISOString() }) }) });
    await store.save(stored(T0));
    clock.now = T0 + 8 * DAY;
    expect(await service.refresh()).toMatchObject({ state: "invalid", reason: "expired" });
  });

  it("offline during a due check: still licensed in grace, and the grace date is shown", async () => {
    const { store, clock, service } = setup({ validate: () => new TypeError("offline") });
    await store.save(stored(T0));
    clock.now = T0 + 8 * DAY;
    const v = await service.refresh();
    expect(v).toMatchObject({ state: "grace", licensed: true });
    expect(v.graceEndsAt).toBe(T0 + 21 * DAY);
    expect(v.message).toMatch(/keeps working until/);
  });

  it("the grace period ends after 21 days without a successful check", async () => {
    const { store, clock, service } = setup({ validate: () => new TypeError("offline") });
    await store.save(stored(T0));
    clock.now = T0 + 22 * DAY;
    const v = await service.refresh();
    expect(v).toMatchObject({ state: "needs-check", licensed: false });
    expect(v.message).toMatch(/Check again/);
  });

  it("a Polar rate limit (429) in grace never locks a paying user out", async () => {
    const { store, clock, service } = setup({ validate: () => ({ status: 429, body: {} }) });
    await store.save(stored(T0));
    clock.now = T0 + 8 * DAY;
    expect(await service.refresh()).toMatchObject({ state: "grace", licensed: true });
  });

  it("a 5xx or garbage reply is treated as unreachable, not as a refund", async () => {
    const { store, clock, service } = setup({ validate: () => ({ status: 502, body: "<html>" }) });
    await store.save(stored(T0));
    clock.now = T0 + 8 * DAY;
    expect(await service.refresh()).toMatchObject({ state: "grace", licensed: true });
    expect(store.record?.verdict).toBe("active");
  });

  it("does not hammer Polar while it keeps failing (one attempt per retry window)", async () => {
    const { store, calls, clock, service } = setup({ validate: () => ({ status: 503, body: {} }) });
    await store.save(stored(T0));
    clock.now = T0 + 8 * DAY;
    await service.refresh();
    await service.refresh();
    expect(calls).toHaveLength(1);
    clock.now += HOUR + 1;
    await service.refresh();
    expect(calls).toHaveLength(2);
  });

  it("recovers by itself as soon as Polar answers again", async () => {
    let up = false;
    const { store, clock, service } = setup({ validate: () => (up ? { status: 200, body: granted() } : { status: 503, body: {} }) });
    await store.save(stored(T0));
    clock.now = T0 + 8 * DAY;
    expect((await service.refresh()).state).toBe("grace");
    up = true;
    clock.now += HOUR + 1;
    expect(await service.refresh()).toMatchObject({ state: "active", licensed: true });
    expect(store.record?.lastError).toBeUndefined();
  });

  it("a revoked-but-then-restored key (Polar re-enabled it) becomes active on the next check", async () => {
    let status = 404;
    const { store, clock, service } = setup({ validate: () => (status === 404 ? { status: 404, body: {} } : { status: 200, body: granted() }) });
    await store.save(stored(T0));
    clock.now = T0 + 8 * DAY;
    expect((await service.refresh()).state).toBe("invalid");
    status = 200;
    clock.now += HOUR + 1;
    expect((await service.refresh({ force: true })).state).toBe("active");
  });

  it("with no stored key there is nothing to check", async () => {
    const { calls, service } = setup({ validate: ok200() });
    expect(await service.refresh({ force: true })).toMatchObject({ state: "none", licensed: false });
    expect(calls).toHaveLength(0);
  });
});

describe("deactivate", () => {
  it("frees this computer's activation at Polar and forgets the key here", async () => {
    const { store, calls, service } = setup({ deactivate: () => ({ status: 204 }) });
    await store.save({ key: KEY, activationId: ACT, verdict: "active", verifiedAt: T0, checkedAt: T0 });
    expect(await service.deactivate()).toEqual({ hadActivation: true, released: true });
    expect(calls[0]?.path).toBe("deactivate");
    expect(calls[0]?.body).toMatchObject({ key: KEY, activation_id: ACT, organization_id: ORG });
    expect(store.record).toBeNull();
  });

  it("still forgets the key when Polar cannot be reached, and says the slot was not freed", async () => {
    const { store, service } = setup({ deactivate: () => new TypeError("offline") });
    await store.save({ key: KEY, activationId: ACT, verdict: "active", verifiedAt: T0, checkedAt: T0 });
    expect(await service.deactivate()).toEqual({ hadActivation: true, released: false });
    expect(store.record).toBeNull();
  });

  it("a key with no activation (validate-only) needs no network call", async () => {
    const { calls, store, service } = setup({});
    await store.save({ key: KEY, verdict: "active", verifiedAt: T0, checkedAt: T0 });
    expect(await service.deactivate()).toEqual({ hadActivation: false, released: false });
    expect(calls).toHaveLength(0);
  });
});

describe("privacy: the key only goes to Polar's API", () => {
  it("never appears in the rendered view, and nothing is logged", async () => {
    const spies = [vi.spyOn(console, "log"), vi.spyOn(console, "warn"), vi.spyOn(console, "error"), vi.spyOn(console, "info"), vi.spyOn(console, "debug")];
    const { store, clock, service } = setup({ activate: activated, validate: ok200() });
    const r = await service.activate(KEY);
    clock.now = T0 + 8 * DAY;
    const v = await service.refresh({ force: true });
    expect(JSON.stringify(r)).not.toContain(KEY);
    expect(JSON.stringify(v)).not.toContain(KEY);
    expect(JSON.stringify(store.record)).toContain(KEY);
    for (const s of spies) {
      expect(s).not.toHaveBeenCalled();
      s.mockRestore();
    }
  });
});

describe("configuration", () => {
  it("the placeholder IDs count as not configured", () => {
    expect(isLicenseConfigured("REPLACE_WITH_POLAR_ORGANIZATION_ID", BENEFIT)).toBe(false);
    expect(isLicenseConfigured(ORG, "REPLACE_WITH_POLAR_LICENSE_BENEFIT_ID")).toBe(false);
    expect(isLicenseConfigured(" ", BENEFIT)).toBe(false);
    expect(isLicenseConfigured(ORG, BENEFIT)).toBe(true);
  });
});
