// Decides whether a build enforces licenses. Shared by build.mjs and package.mjs.
//   default                       licenses required
//   LICENSE_REQUIRED=false        ungated test build (also 0 / no / off)
//   --no-license                  same, and works in Windows PowerShell without setting an env var (npm run build:ungated)
//   the e2e build (NYO_E2E)       ungated unless LICENSE_REQUIRED=true, so the older smoke tests need no license
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OFF = new Set(["false", "0", "no", "off"]);
const ON = new Set(["true", "1", "yes", "on"]);

export function licenseRequired({ e2e = false, argv = process.argv.slice(2), env = process.env } = {}) {
  if (argv.includes("--no-license")) return false;
  const v = String(env.LICENSE_REQUIRED ?? "").trim().toLowerCase();
  if (OFF.has(v)) return false;
  if (ON.has(v)) return true;
  return !e2e;
}

/** The Polar IDs currently in src/lib/license-config.ts (read as text so no TypeScript run is needed). */
export function configuredPolarIds() {
  const text = readFileSync(resolve(root, "src/lib/license-config.ts"), "utf8");
  const pick = (name) => (text.match(new RegExp(`export const ${name}\\s*=\\s*"([^"]*)"`)) ?? [])[1] ?? "";
  return { organizationId: pick("POLAR_ORGANIZATION_ID"), benefitId: pick("POLAR_BENEFIT_ID") };
}

export const PLACEHOLDER_ORGANIZATION_ID = "REPLACE_WITH_POLAR_ORGANIZATION_ID";
export const PLACEHOLDER_BENEFIT_ID = "REPLACE_WITH_POLAR_LICENSE_BENEFIT_ID";
export const polarIdsArePlaceholder = (ids = configuredPolarIds()) =>
  [ids.organizationId, ids.benefitId].some((id) => id.trim() === "" || id === PLACEHOLDER_ORGANIZATION_ID || id === PLACEHOLDER_BENEFIT_ID);
