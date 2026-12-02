/**
 * Access tokens come from chrome.identity and are cached by Chrome. They are only
 * ever held in local variables and request headers: never logged, never stored.
 */
import { E2E } from "../lib/config";

export class AuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthError";
  }
}

async function fetchToken(interactive: boolean): Promise<string> {
  let result: chrome.identity.GetAuthTokenResult;
  try {
    result = await chrome.identity.getAuthToken({ interactive });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/OAuth2 not granted or revoked|did not approve|user.*(closed|denied)/i.test(msg)) {
      throw new AuthError("Google sign-in was cancelled or access was not granted.");
    }
    if (/bad client id|invalid_client|OAuth2 request failed/i.test(msg)) {
      throw new AuthError(
        "Google rejected the OAuth client ID. Check the client_id in manifest.json against SETUP.md, then reload the extension.",
      );
    }
    throw new AuthError(`Google sign-in failed: ${msg}`);
  }
  if (!result?.token) throw new AuthError("Google sign-in returned no access token.");
  return result.token;
}

/**
 * Get a token. `forceRefresh` throws away Chrome's cached token first (used after a 401).
 * `interactive` may open Google's sign-in window; background retries pass false.
 */
export async function getToken(forceRefresh = false, interactive = true): Promise<string> {
  if (E2E) return "e2e-fake-token";
  if (forceRefresh) {
    try {
      const old = await chrome.identity.getAuthToken({ interactive: false });
      if (old?.token) await chrome.identity.removeCachedAuthToken({ token: old.token });
    } catch {
      /* nothing cached - fine */
    }
  }
  try {
    return await fetchToken(false);
  } catch (e) {
    if (!interactive) throw e;
  }
  return fetchToken(true);
}

export async function signOut(): Promise<void> {
  try {
    const t = await chrome.identity.getAuthToken({ interactive: false });
    if (t?.token) await chrome.identity.removeCachedAuthToken({ token: t.token });
  } catch {
    /* already signed out */
  }
}
