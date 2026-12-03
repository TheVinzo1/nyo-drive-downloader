// A fake of Polar's public customer-portal license-key API for end-to-end smoke tests (not the real Polar).
// Models what the docs describe: validate (404 when unknown, refunded/revoked, disabled or expired; 404 when the
// activation does not match), activate (403 when revoked or the device limit is reached), deactivate (204, frees
// the slot). Failure modes for offline and rate-limit tests: "down" = 503, "ratelimit" = 429, "garbage" = HTML 200.
import http from "node:http";
import { randomUUID } from "node:crypto";

export const ORG_ID = "e2e-org";
export const BENEFIT_ID = "e2e-benefit";
export const KEYS = {
  OK: "E2EOKKEY-11111111-22222222-33333333",
  REFUNDED: "E2EREFUN-11111111-22222222-33333333",
  FULL: "E2EFULLK-11111111-22222222-33333333",
  DISABLED: "E2EDISAB-11111111-22222222-33333333",
};

export function startFakePolar(port = 8788) {
  const state = {
    mode: "up",
    limit: 3,
    keys: {
      [KEYS.OK]: { activations: new Map(), status: "granted" },
      [KEYS.REFUNDED]: { activations: new Map(), status: "revoked" },
      [KEYS.FULL]: { activations: new Map([["a1", "Other laptop"], ["a2", "Office PC"], ["a3", "Desktop"]]), status: "granted" },
      [KEYS.DISABLED]: { activations: new Map(), status: "disabled" },
    },
    calls: [],
  };

  const server = http.createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "content-type, polar-version");
    if (req.method === "OPTIONS") return res.writeHead(204).end();
    const json = (status, body) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    const path = req.url?.replace(/^\/v1\/customer-portal\/license-keys\//, "") ?? "";
    if (req.method !== "POST" || !/^\/v1\/customer-portal\/license-keys\/(validate|activate|deactivate)$/.test(req.url ?? "")) {
      return json(404, { error: "ResourceNotFound", detail: "no such route" });
    }
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      let body = {};
      try {
        body = JSON.parse(raw || "{}");
      } catch {
        return json(422, { detail: "bad json" });
      }
      state.calls.push({ path, body, polarVersion: req.headers["polar-version"] ?? null, auth: req.headers.authorization ?? null });
      if (state.mode === "down") return json(503, { detail: "Service unavailable" });
      if (state.mode === "ratelimit") return res.writeHead(429, { "Retry-After": "30", "Content-Type": "application/json" }).end(JSON.stringify({ detail: "rate limited" }));
      if (state.mode === "garbage") return res.writeHead(200, { "Content-Type": "text/html" }).end("<html>maintenance</html>");
      if (body.organization_id !== ORG_ID) return json(404, { error: "ResourceNotFound", detail: "organization" });
      if (body.benefit_id !== undefined && body.benefit_id !== BENEFIT_ID) return json(404, { error: "ResourceNotFound", detail: "benefit" });
      const rec = state.keys[body.key];
      const dead = !rec || rec.status !== "granted";

      if (path === "validate") {
        if (dead) return json(404, { error: "ResourceNotFound", detail: "License key not found, revoked, disabled, or expired." });
        if (body.activation_id && !rec.activations.has(body.activation_id)) return json(404, { error: "ResourceNotFound", detail: "activation not found" });
        return json(200, {
          id: "lk_e2e",
          organization_id: ORG_ID,
          benefit_id: BENEFIT_ID,
          key: body.key,
          status: "granted",
          limit_activations: state.limit,
          usage: 0,
          limit_usage: null,
          validations: 1,
          expires_at: null,
        });
      }

      if (path === "activate") {
        if (dead) return json(404, { error: "ResourceNotFound", detail: "License key not found." });
        if (rec.activations.size >= state.limit) return json(403, { error: "NotPermitted", detail: "activation limit reached" });
        const id = randomUUID();
        rec.activations.set(id, body.label ?? "");
        return json(200, { id, label: body.label ?? "", license_key: { id: "lk_e2e", key: body.key, limit_activations: state.limit } });
      }

      if (path === "deactivate") {
        if (!rec) return json(404, { error: "ResourceNotFound", detail: "not found" });
        if (!rec.activations.has(body.activation_id)) return json(404, { error: "ResourceNotFound", detail: "activation not found" });
        rec.activations.delete(body.activation_id);
        return res.writeHead(204).end();
      }
      return json(404, { detail: "unknown" });
    });
  });
  return new Promise((resolve) =>
    server.listen(port, "127.0.0.1", () =>
      resolve({
        state,
        server,
        activationsOf: (key) => state.keys[key]?.activations.size ?? 0,
        close: () => server.close(),
      }),
    ),
  );
}
