import { restoreScanState, scanLink } from "./scan-runner";

void restoreScanState();

/** Stage 1 helper: in the service-worker console run `await nyo.scan("<folder link>")`. */
(globalThis as unknown as { nyo: unknown }).nyo = {
  async scan(link: string) {
    const r = await scanLink(link);
    console.table(r.files.slice(0, 50).map((f) => ({ path: f.path, size: f.size, kind: f.kind })));
    return { files: r.files.length, blocked: r.blocked.length, skipped: r.skipped.length };
  },
};
