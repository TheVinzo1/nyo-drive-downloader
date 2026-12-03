// License logic for the Polar license-key gate. Pure TypeScript with injected storage, fetch and clock, so it is
// unit-tested without Chrome. Nothing here logs. The key goes only to chrome.storage.local (this PC) and to Polar's
// public customer-portal endpoints, and never into diagnostics.
import { isLicenseConfigured, POLAR_API_VERSION, type LicenseConfig } from "./license-config";

export type LicenseState = "none" | "active" | "grace" | "needs-check" | "invalid";

export interface StoredLicense {
  key: string;
  /** The activation this computer holds for the key. Absent when the benefit has no activation limit. */
  activationId?: string;
  /** Polar's last definitive answer. A failed network check never changes it. */
  verdict: "active" | "invalid";
  reason?: string;
  /** Last time Polar said this key is valid. The offline grace period counts from here. */
  verifiedAt: number;
  /** Last time Polar gave a definitive answer of any kind. */
  checkedAt: number;
  /** Set only while checks keep failing (offline, rate limit, Polar down); cleared by the next success. */
  lastAttemptAt?: number;
  lastError?: string;
  /** How many computers the key may be activated on, as set in Polar. null = no limit. */
  limitActivations?: number | null;
}

export interface LicenseStore {
  load(): Promise<StoredLicense | null>;
  save(record: StoredLicense): Promise<void>;
  clear(): Promise<void>;
}

export interface Evaluation {
  state: LicenseState;
  /** True when downloads may start (active, or inside the offline grace period). */
  licensed: boolean;
  dueAt?: number;
  graceEndsAt?: number;
}

export interface LicenseView {
  state: LicenseState;
  licensed: boolean;
  message: string;
  /** "••••-9166": only the last four characters, safe to render and to put in a bug report. */
  maskedKey?: string;
  limitActivations?: number | null;
  verifiedAt?: number;
  nextCheckAt?: number;
  graceEndsAt?: number;
  reason?: string;
}

export type CheckOutcome =
  | { kind: "valid"; limitActivations: number | null }
  | { kind: "invalid"; reason: string }
  | { kind: "unreachable"; reason: string };

export type ActivationOutcome =
  | { kind: "activated"; id: string }
  | { kind: "not-allowed" }
  | { kind: "invalid"; reason: string }
  | { kind: "rejected"; reason: string }
  | { kind: "unreachable"; reason: string };

export type ActivateCode = "empty" | "invalid" | "limit" | "unreachable" | "misconfigured";
export type ActivateResult = { ok: true; view: LicenseView } | { ok: false; code: ActivateCode; error: string };

const MAX_KEY_LENGTH = 200;
const ACTIVATION_LABEL = "Nyo Drive Assistant";

export function normalizeKey(raw: string): string | null {
  const key = String(raw ?? "").replace(/\s+/g, "");
  if (key === "" || key.length > MAX_KEY_LENGTH) return null;
  return key;
}

export function maskKey(key: string): string {
  return `••••-${key.slice(-4)}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function formatDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Turns a validate response into a verdict. 404 is Polar saying no (unknown, refunded, disabled, expired, or this device was removed). */
export function parseCheck(status: number, body: unknown, now: number = Date.now()): CheckOutcome {
  if (status === 429) return { kind: "unreachable", reason: "rate-limited" };
  if (status >= 500) return { kind: "unreachable", reason: "server-error" };
  if (status === 404) return { kind: "invalid", reason: "not-valid" };
  if (status !== 200) return { kind: "unreachable", reason: "rejected" };
  if (!isObject(body)) return { kind: "unreachable", reason: "bad-response" };
  if (body.status !== "granted") return { kind: "invalid", reason: "not-granted" };
  if (typeof body.expires_at === "string" && body.expires_at !== "") {
    const t = Date.parse(body.expires_at);
    if (!Number.isNaN(t) && t <= now) return { kind: "invalid", reason: "expired" };
  }
  const limit = typeof body.limit_activations === "number" ? body.limit_activations : null;
  return { kind: "valid", limitActivations: limit };
}

/** Turns an activate response into an outcome. 403 means "not allowed right now": revoked, or the device limit is reached. */
export function parseActivation(status: number, body: unknown): ActivationOutcome {
  if (status === 429) return { kind: "unreachable", reason: "rate-limited" };
  if (status >= 500) return { kind: "unreachable", reason: "server-error" };
  if (status === 403) return { kind: "not-allowed" };
  if (status === 404) return { kind: "invalid", reason: "not-valid" };
  if (status === 400 || status === 401 || status === 422) return { kind: "rejected", reason: `http-${status}` };
  if ((status === 200 || status === 201) && isObject(body) && typeof body.id === "string" && body.id !== "") {
    return { kind: "activated", id: body.id };
  }
  return { kind: "unreachable", reason: "bad-response" };
}

export function evaluateLicense(record: StoredLicense | null, now: number, cfg: LicenseConfig): Evaluation {
  if (!record) return { state: "none", licensed: false };
  if (record.verdict !== "active") return { state: "invalid", licensed: false };
  const dueAt = record.verifiedAt + cfg.checkIntervalMs;
  const graceEndsAt = dueAt + cfg.graceMs;
  const age = Math.max(0, now - record.verifiedAt);
  if (age < cfg.checkIntervalMs) return { state: "active", licensed: true, dueAt, graceEndsAt };
  if (age <= cfg.checkIntervalMs + cfg.graceMs) return { state: "grace", licensed: true, dueAt, graceEndsAt };
  return { state: "needs-check", licensed: false, dueAt, graceEndsAt };
}

export function describeLicense(ev: Evaluation, record: StoredLicense | null, cfg: LicenseConfig): LicenseView {
  const base: LicenseView = {
    state: ev.state,
    licensed: ev.licensed,
    message: "",
    ...(record
      ? { maskedKey: maskKey(record.key), limitActivations: record.limitActivations, verifiedAt: record.verifiedAt, reason: record.reason }
      : {}),
  };
  switch (ev.state) {
    case "none":
      return { ...base, message: "No license activated yet. Scanning is free; downloading needs a license." };
    case "active":
      return { ...base, nextCheckAt: ev.dueAt, message: "License active." };
    case "grace":
      return {
        ...base,
        nextCheckAt: ev.dueAt,
        graceEndsAt: ev.graceEndsAt,
        message: `License active. Nyo Drive Assistant could not re-check it with Polar yet (offline or Polar busy). It keeps working until ${formatDate(ev.graceEndsAt as number)} and re-checks on its own as soon as it can.`,
      };
    case "needs-check":
      return {
        ...base,
        graceEndsAt: ev.graceEndsAt,
        message:
          "Nyo Drive Assistant has not been able to re-check your license for a while. Connect to the internet and press Check again. A download that is already running is not affected.",
      };
    case "invalid":
      return { ...base, message: record?.reason === "expired" ? INVALID_TEXT.expired : INVALID_TEXT.default };
  }
}

const INVALID_TEXT = {
  expired: "This license key has expired, so downloading is turned off. Buy or renew a license, then paste the key and press Activate.",
  default:
    "Polar no longer accepts this key on this computer. It may have been refunded, disabled or expired, or this computer was removed from the key. If you still have a valid key, paste it below and press Activate.",
} as const;

const ACTIVATE_TEXT = {
  empty: "Paste your license key first.",
  invalid:
    "Polar did not accept that key for Nyo Drive Assistant. Check you copied the whole key from your receipt or email. A refunded, disabled or expired key does not work.",
  misconfigured: "Licensing is not set up in this build of Nyo Drive Assistant (the Polar organization or benefit ID is missing). Please contact the seller.",
  rejected: "Polar rejected the license request, so this build may be set up wrong. Please contact the seller.",
  busy: "Polar is busy right now. Please try again in a minute.",
  offline: "Could not reach Polar to check the key. Check your internet connection and try again.",
} as const;

function limitText(limit: number): string {
  return `This key is already active on ${limit} computer${limit === 1 ? "" : "s"}, which is the limit. Free one of them in your Polar customer portal (or ask the seller), then press Activate again.`;
}

export interface LicenseDeps {
  store: LicenseStore;
  fetch: typeof fetch;
  now: () => number;
  config: LicenseConfig;
}

type RawResponse = { status: number; body: unknown } | { error: "timeout" | "network" };

export function createLicenseService(deps: LicenseDeps) {
  const { store, config: cfg } = deps;

  async function post(path: string, payload: Record<string, unknown>): Promise<RawResponse> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs);
    try {
      const res = await deps.fetch(`${cfg.apiBase}/v1/customer-portal/license-keys/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json", "Polar-Version": POLAR_API_VERSION },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
        credentials: "omit",
        cache: "no-store",
      });
      const text = await res.text();
      let body: unknown = null;
      if (text !== "") {
        try {
          body = JSON.parse(text);
        } catch {
          body = null;
        }
      }
      return { status: res.status, body };
    } catch (e) {
      return { error: e instanceof Error && e.name === "AbortError" ? "timeout" : "network" };
    } finally {
      clearTimeout(timer);
    }
  }

  const base = () => ({ organization_id: cfg.organizationId });

  async function check(key: string, activationId?: string): Promise<CheckOutcome> {
    const payload: Record<string, unknown> = { ...base(), key, benefit_id: cfg.benefitId };
    if (activationId) payload.activation_id = activationId;
    const r = await post("validate", payload);
    if ("error" in r) return { kind: "unreachable", reason: r.error };
    return parseCheck(r.status, r.body, deps.now());
  }

  async function activation(key: string): Promise<ActivationOutcome> {
    const r = await post("activate", { ...base(), key, label: ACTIVATION_LABEL });
    if ("error" in r) return { kind: "unreachable", reason: r.error };
    return parseActivation(r.status, r.body);
  }

  function view(record: StoredLicense | null, now: number = deps.now()): LicenseView {
    return describeLicense(evaluateLicense(record, now, cfg), record, cfg);
  }

  function failure(code: ActivateCode, error: string): Extract<ActivateResult, { ok: false }> {
    return { ok: false, code, error };
  }

  function unreachableText(reason: string): string {
    return reason === "rate-limited" || reason === "server-error" ? ACTIVATE_TEXT.busy : ACTIVATE_TEXT.offline;
  }

  async function saveActive(key: string, activationId: string | undefined, limit: number | null | undefined): Promise<LicenseView> {
    const now = deps.now();
    const record: StoredLicense = {
      key,
      ...(activationId ? { activationId } : {}),
      verdict: "active",
      verifiedAt: now,
      checkedAt: now,
      limitActivations: limit,
    };
    await store.save(record);
    return view(record, now);
  }

  async function activate(raw: string): Promise<ActivateResult> {
    if (String(raw ?? "").trim() === "") return failure("empty", ACTIVATE_TEXT.empty);
    const key = normalizeKey(raw);
    if (!key) return failure("invalid", ACTIVATE_TEXT.invalid);
    if (!isLicenseConfigured(cfg.organizationId, cfg.benefitId)) return failure("misconfigured", ACTIVATE_TEXT.misconfigured);

    const previous = await store.load();
    if (previous?.key === key && previous.activationId) {
      const again = await check(key, previous.activationId);
      if (again.kind === "valid") return { ok: true, view: await saveActive(key, previous.activationId, again.limitActivations) };
    }

    const act = await activation(key);
    switch (act.kind) {
      case "activated": {
        const confirmed = await check(key, act.id);
        const limit = confirmed.kind === "valid" ? confirmed.limitActivations : undefined;
        const view = await saveActive(key, act.id, limit);
        if (previous?.activationId && previous.key !== key) await release(previous.key, previous.activationId);
        return { ok: true, view };
      }
      case "not-allowed": {
        const probe = await check(key);
        if (probe.kind === "unreachable") return failure("unreachable", unreachableText(probe.reason));
        if (probe.kind === "invalid") return failure("invalid", ACTIVATE_TEXT.invalid);
        if (probe.limitActivations === null) return { ok: true, view: await saveActive(key, undefined, null) };
        return failure("limit", limitText(probe.limitActivations));
      }
      case "invalid":
        return failure("invalid", ACTIVATE_TEXT.invalid);
      case "rejected":
        return failure("misconfigured", ACTIVATE_TEXT.rejected);
      case "unreachable":
        return failure("unreachable", unreachableText(act.reason));
    }
  }

  async function release(key: string, activationId: string): Promise<boolean> {
    const r = await post("deactivate", { ...base(), key, activation_id: activationId });
    return !("error" in r) && (r.status === 200 || r.status === 204 || r.status === 404);
  }

  /** Removes the key from this PC and, when Polar can be reached, frees this computer's activation. */
  async function deactivate(): Promise<{ hadActivation: boolean; released: boolean }> {
    const record = await store.load();
    const hadActivation = !!record?.activationId;
    const released = record?.activationId ? await release(record.key, record.activationId) : false;
    await store.clear();
    return { hadActivation, released };
  }

  /** Re-checks the stored key with Polar if a check is due. Never throws, never locks anyone out on a failed attempt. */
  async function refresh(opts: { force?: boolean } = {}): Promise<LicenseView> {
    const record = await store.load();
    if (!record) return view(null);
    const now = deps.now();
    if (!opts.force) {
      const ev = evaluateLicense(record, now, cfg);
      if (record.verdict === "active" && ev.state === "active") return view(record, now);
      if (record.verdict === "invalid" && now - record.checkedAt < cfg.checkIntervalMs) return view(record, now);
      if (record.lastAttemptAt !== undefined && now - record.lastAttemptAt < cfg.retryAfterFailureMs) return view(record, now);
    }

    const outcome = await check(record.key, record.activationId);
    const at = deps.now();
    let next: StoredLicense;
    switch (outcome.kind) {
      case "valid":
        next = { ...record, verdict: "active", verifiedAt: at, checkedAt: at, limitActivations: outcome.limitActivations, reason: undefined, lastAttemptAt: undefined, lastError: undefined };
        break;
      case "invalid":
        next = { ...record, verdict: "invalid", reason: outcome.reason, checkedAt: at, lastAttemptAt: undefined, lastError: undefined };
        break;
      case "unreachable":
        next = { ...record, lastAttemptAt: at, lastError: outcome.reason };
        break;
    }
    await store.save(next);
    return view(next, at);
  }

  return { view, activate, deactivate, refresh, load: () => store.load() };
}
