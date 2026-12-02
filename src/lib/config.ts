declare const __NYO_E2E__: boolean | undefined;
declare const __NYO_API_BASE__: string | undefined;

/** Drive API root. Replaced only in the local end-to-end test build (see scripts/smoke). */
export const API_BASE: string =
  typeof __NYO_API_BASE__ === "string" ? __NYO_API_BASE__ : "https://www.googleapis.com/drive/v3";

/** True only in the end-to-end test build, which uses a fake token and a local fake Drive. */
export const E2E: boolean = typeof __NYO_E2E__ === "boolean" && __NYO_E2E__;
