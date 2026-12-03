// Side panel part of the license gate: the "License" block in Settings and the activation card at the top of the main view.
// Self-contained: main.ts only calls refresh(), settingsSection(), prompt() and blocks(). The key typed here goes
// to the service worker in one message and is never kept after Activate, rendered, or logged.
import type { LicenseInfo } from "../lib/license-gate";
import type { Request, Response } from "../lib/messages";
import { h } from "./dom";

type Call = (req: Request) => Promise<Response>;

const date = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

const PILL: Record<LicenseInfo["state"], { text: string; tone: "good" | "warn" | "bad" | "idle" }> = {
  none: { text: "Not activated", tone: "idle" },
  active: { text: "Active", tone: "good" },
  grace: { text: "Active, offline grace", tone: "warn" },
  "needs-check": { text: "Needs a check", tone: "bad" },
  invalid: { text: "Not valid", tone: "bad" },
};

export function createLicenseUi(call: Call, rerender: () => void) {
  let info: LicenseInfo | null = null;
  let busy = "";
  let error = "";
  let notice = "";
  let confirmDeactivate = false;
  let lastKey = "";

  async function load(req: Request): Promise<void> {
    const r = await call(req);
    if (r.ok && "license" in r) {
      info = r.license;
      error = "";
    } else if (!r.ok) error = r.error;
  }

  /** Polls cheaply; re-renders only when something visible changed. */
  async function refresh(): Promise<void> {
    if (busy) return;
    await load({ type: "get-license" });
    const key = JSON.stringify([info, error]);
    if (key !== lastKey) {
      lastKey = key;
      rerender();
    }
  }

  async function run(label: string, req: Request, after?: () => void): Promise<void> {
    busy = label;
    error = "";
    notice = "";
    rerender();
    const r = await call(req);
    busy = "";
    if (r.ok && "license" in r) info = r.license;
    else if (!r.ok) error = r.error;
    if (r.ok && "notice" in r && r.notice) notice = r.notice;
    after?.();
    if (!r.ok) {
      const shown = error;
      await load({ type: "get-license" }).catch(() => {});
      error = shown;
    }
    lastKey = JSON.stringify([info, error]);
    rerender();
  }

  /** True when pressing Start would be refused, so the caller can send people to the prompt instead. */
  const blocks = () => !!info && info.gated && !info.licensed;

  function keyField(id: string): { input: HTMLInputElement; row: HTMLElement } {
    const input = h("input", {
      class: "input",
      type: "text",
      id,
      placeholder: "Paste your license key",
      autocomplete: "off",
      spellcheck: "false",
      "aria-label": "License key",
      disabled: !!busy,
    }) as HTMLInputElement;
    const activate = () => {
      const typed = input.value;
      input.value = "";
      void run("Activating…", { type: "activate-license", key: typed });
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") activate();
    });
    const button = h("button", { class: "btn primary", type: "button", disabled: !!busy, onclick: activate }, busy === "Activating…" ? "Activating…" : "Activate");
    return { input, row: h("div", { class: "license-row" }, input, button) };
  }

  const errorLine = () => (error ? h("p", { class: "error", role: "alert" }, error) : null);
  const buyLink = () => (info?.purchaseUrl ? h("a", { class: "license-link", href: info.purchaseUrl, target: "_blank", rel: "noopener noreferrer" }, "Buy a license") : null);
  /** "No key yet? Buy a license" with the Polar checkout link. */
  const buyLine = () => (info?.purchaseUrl ? h("p", { class: "license-buy" }, "No key yet? ", buyLink(), h("span", { class: "hint" }, " The key arrives by email right after checkout.")) : null);

  /** The activation card, shown first on the main view until a key is active. Null when nothing needs doing. */
  function prompt(): Node | null {
    if (!info || !info.gated || info.licensed) return null;
    const hasKey = info.state !== "none";
    const field = keyField("license-key-prompt");
    return h(
      "section",
      { class: "license-card", "aria-labelledby": "license-prompt-title" },
      h("h2", { id: "license-prompt-title" }, hasKey ? "Your license needs attention" : "Activate your license"),
      h("p", { class: "license-lead" }, hasKey ? info.message : "You need a license key to download. Paste it below. You only do this once on each computer."),
      hasKey
        ? h(
            "div",
            { class: "actions-row" },
            h("button", { class: "btn small", type: "button", disabled: !!busy, onclick: () => void run("Checking…", { type: "check-license" }) }, busy === "Checking…" ? "Checking…" : "Check again"),
          )
        : null,
      field.row,
      errorLine(),
      buyLine(),
    );
  }

  /** The License block in Settings. */
  function settingsSection(): HTMLElement {
    const i = info;
    const head = (pill?: Node) => h("div", { class: "license-head" }, h("h2", null, "License"), pill ?? null);
    if (!i) return h("section", { class: "license" }, head(), h("p", { class: "hint" }, error || "Loading…"));

    if (!i.gated) {
      return h(
        "section",
        { class: "license" },
        head(h("span", { class: "pill idle" }, "Off")),
        h("p", { class: "hint" }, !i.required ? "Licensing is turned off in this build (a test build), so downloads are not blocked." : "Licensing is not set up in this build yet (no Polar organization or benefit ID), so downloads are not blocked."),
      );
    }

    const pill = PILL[i.state];
    const facts: Node[] = [];
    const fact = (label: string, value: string) => facts.push(h("div", null, h("dt", null, label), h("dd", { class: "num" }, value)));
    if (i.maskedKey) fact("Key", i.maskedKey);
    if (i.limitActivations) fact("Computers allowed", `up to ${i.limitActivations}`);
    if (i.verifiedAt) fact("Last checked", date(i.verifiedAt));
    if (i.state === "active" && i.nextCheckAt) fact("Next check", date(i.nextCheckAt));
    if (i.state === "grace" && i.graceEndsAt) fact("Works offline until", date(i.graceEndsAt));

    const has = i.state !== "none";
    const field = keyField("license-key-settings");
    return h(
      "section",
      { class: "license" },
      head(h("span", { class: `pill ${pill.tone}` }, pill.text)),
      h("p", { class: i.licensed ? "banner good" : "banner bad", role: "status" }, i.message),
      notice ? h("p", { class: "hint", role: "status" }, notice) : null,
      facts.length ? h("dl", { class: "license-facts" }, ...facts) : null,
      has
        ? confirmDeactivate
          ? h(
              "div",
              { class: "confirm" },
              h("p", null, "Deactivate on this computer? Downloads stop here until you activate again, and this computer's place on the key is freed at Polar when it can be reached."),
              h(
                "div",
                { class: "actions" },
                h("button", { class: "btn danger", type: "button", onclick: () => void run("Deactivating…", { type: "deactivate-license" }, () => (confirmDeactivate = false)) }, "Deactivate"),
                h("button", { class: "btn", type: "button", onclick: () => { confirmDeactivate = false; rerender(); } }, "Keep it"),
              ),
            )
          : h(
              "div",
              { class: "actions-row" },
              h("button", { class: "btn small", type: "button", disabled: !!busy, onclick: () => void run("Checking…", { type: "check-license" }) }, busy === "Checking…" ? "Checking…" : "Check again"),
              h("button", { class: "btn small danger", type: "button", disabled: !!busy, onclick: () => { confirmDeactivate = true; rerender(); } }, "Deactivate"),
            )
        : null,
      has ? h("p", { class: "hint" }, "Use a different key:") : h("p", { class: "hint" }, "Paste the license key from your Polar receipt or email."),
      field.row,
      errorLine(),
      !has ? buyLine() : null,
      h("p", { class: "hint" }, "One key works on up to 2 computers. It is checked with Polar when you activate and about once a day. If you are offline it keeps working for up to 3 days, and a download that is already running is never interrupted. Your key stays on this computer and is never included in diagnostics."),
    );
  }

  return {
    refresh,
    prompt,
    settingsSection,
    blocks,
    info: () => info,
    /** Moves the cursor to the activation box (used when Start is pressed without a license). */
    focusPrompt() {
      const box = document.getElementById("license-key-prompt");
      box?.scrollIntoView({ block: "center" });
      box?.focus();
    },
  };
}
