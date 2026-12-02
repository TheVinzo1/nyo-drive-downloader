import { DriveClient } from "../lib/drive-client";
import { getToken } from "./auth";

/** Drive client for UI-triggered work (scanning): may show the sign-in window. */
export function createInteractiveClient(): DriveClient {
  return new DriveClient({
    fetch: (input, init) => fetch(input, init),
    getToken: (force) => getToken(!!force, true),
  });
}
