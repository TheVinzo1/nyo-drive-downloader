import { API_BASE as API } from "./config";
import type { DriveFile, FolderRef } from "./types";


export const LIST_FIELDS =
  "nextPageToken,files(id,name,mimeType,size,md5Checksum,modifiedTime,resourceKey,shortcutDetails,capabilities/canDownload)";
export const FILE_FIELDS =
  "id,name,mimeType,size,md5Checksum,modifiedTime,resourceKey,shortcutDetails,capabilities/canDownload";

export class DriveApiError extends Error {
  constructor(
    public status: number,
    public reason: string,
    message: string,
  ) {
    super(message);
    this.name = "DriveApiError";
  }
}

export interface DriveClientDeps {
  fetch: typeof fetch;
  /** Returns a valid access token. `forceRefresh` drops the cached one first. */
  getToken: (forceRefresh?: boolean) => Promise<string>;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
}

const RATE_REASONS = new Set(["userRateLimitExceeded", "rateLimitExceeded", "sharingRateLimitExceeded", "backendError"]);

/** Read the Drive error reason ("downloadQuotaExceeded", ...) out of a failed response body. */
export function parseDriveError(status: number, bodyText: string): DriveApiError {
  let reason = "";
  let message = `HTTP ${status}`;
  try {
    const body = JSON.parse(bodyText);
    const err = body?.error;
    reason = err?.errors?.[0]?.reason ?? err?.details?.find?.((d: { reason?: string }) => d.reason)?.reason ?? err?.status ?? "";
    message = err?.message ?? message;
  } catch {
    /* not JSON */
  }
  return new DriveApiError(status, String(reason), message);
}

export function resourceKeyHeader(id: string, key?: string): Record<string, string> {
  return key ? { "X-Goog-Drive-Resource-Keys": `${id}/${key}` } : {};
}

export function backoffDelay(attempt: number, random: () => number = Math.random): number {
  return Math.min(32_000, 1000 * 2 ** attempt) + Math.floor(random() * 500);
}

export class DriveClient {
  private sleep: (ms: number) => Promise<void>;
  private maxRetries: number;

  constructor(private deps: DriveClientDeps) {
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.maxRetries = deps.maxRetries ?? 6;
  }

  private async request(url: string, headers: Record<string, string>): Promise<unknown> {
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        const token = await this.deps.getToken(false);
        res = await this.deps.fetch(url, { headers: { ...headers, Authorization: `Bearer ${token}` } });
      } catch (e) {
        if (e instanceof TypeError && attempt < this.maxRetries) {
          await this.sleep(backoffDelay(attempt));
          continue;
        }
        throw e;
      }
      if (res.ok) return res.json();

      const err = parseDriveError(res.status, await res.text().catch(() => ""));
      if (res.status === 401 && !refreshed) {
        refreshed = true;
        await this.deps.getToken(true);
        continue;
      }
      const retryable = res.status === 429 || res.status >= 500 || (res.status === 403 && RATE_REASONS.has(err.reason));
      if (retryable && attempt < this.maxRetries) {
        await this.sleep(backoffDelay(attempt));
        continue;
      }
      throw err;
    }
  }

  async getFile(ref: FolderRef, fields: string = FILE_FIELDS): Promise<DriveFile> {
    const url = `${API}/files/${encodeURIComponent(ref.id)}?fields=${encodeURIComponent(fields)}&supportsAllDrives=true`;
    return (await this.request(url, resourceKeyHeader(ref.id, ref.resourceKey))) as DriveFile;
  }

  /** Yields one page (up to 1000 entries) of a folder's children at a time. */
  async *listChildren(folder: FolderRef): AsyncGenerator<DriveFile[]> {
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        q: `'${folder.id}' in parents and trashed=false`,
        pageSize: "1000",
        fields: LIST_FIELDS,
        supportsAllDrives: "true",
        includeItemsFromAllDrives: "true",
        corpora: "allDrives",
      });
      if (pageToken) params.set("pageToken", pageToken);
      const data = (await this.request(`${API}/files?${params}`, resourceKeyHeader(folder.id, folder.resourceKey))) as {
        files?: DriveFile[];
        nextPageToken?: string;
      };
      yield data.files ?? [];
      pageToken = data.nextPageToken;
    } while (pageToken);
  }
}

export function mediaUrl(id: string): string {
  return `${API}/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`;
}

export function exportUrl(id: string, mimeType: string): string {
  return `${API}/files/${encodeURIComponent(id)}/export?mimeType=${encodeURIComponent(mimeType)}`;
}
