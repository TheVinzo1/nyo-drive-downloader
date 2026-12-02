/** Maximum length of the path relative to Chrome's download folder. */
export const MAX_RELATIVE_PATH = 240;

const ILLEGAL = /[<>:"/\\|?*\u0000-\u001f\u007f]/g;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MAX_EXT = 16;

function trimEnd(s: string): string {
  return s.replace(/[. ]+$/, "");
}

/** Make one file or folder name safe for Windows (and harmless elsewhere). */
export function sanitizeSegment(name: string): string {
  let s = name.replace(ILLEGAL, "");
  s = s.replace(/^\s+/, "");
  s = trimEnd(s);
  if (s === "") return "_";
  const dot = s.indexOf(".");
  const stem = dot === -1 ? s : s.slice(0, dot);
  if (RESERVED.test(trimEnd(stem))) s = `_${s}`;
  return s;
}

function splitExt(name: string): { base: string; ext: string } {
  const dot = name.lastIndexOf(".");
  if (dot > 0 && name.length - dot <= MAX_EXT) {
    return { base: name.slice(0, dot), ext: name.slice(dot) };
  }
  return { base: name, ext: "" };
}

function cut(s: string, len: number): string {
  let out = s.slice(0, Math.max(1, len));
  const last = out.charCodeAt(out.length - 1);
  if (last >= 0xd800 && last <= 0xdbff && out.length > 1) out = out.slice(0, -1);
  out = trimEnd(out);
  return out === "" ? "_" : out;
}

/**
 * Sanitize every segment, join with "/", and shorten the longest names until the
 * whole relative path fits in `max` characters. The file extension is kept.
 */
export function buildLocalPath(segments: string[], max: number = MAX_RELATIVE_PATH): string {
  const parts = segments.map(sanitizeSegment);
  const total = () => parts.reduce((n, p) => n + p.length, 0) + parts.length - 1;
  if (total() <= max) return parts.join("/");

  const last = parts.length - 1;
  const ext = splitExt(parts[last] ?? "").ext;
  const body = parts.map((p, i) => (i === last ? splitExt(p).base : p));
  const lens = () => body.map((b, i) => b.length + (i === last ? ext.length : 0));

  for (const minLen of [8, 3, 1]) {
    for (;;) {
      const excess = total() - max;
      if (excess <= 0) break;
      const l = lens();
      let idx = -1;
      for (let i = 0; i < body.length; i++) {
        if ((body[i] as string).length > minLen && (idx === -1 || (l[i] as number) > (l[idx] as number))) idx = i;
      }
      if (idx === -1) break;
      const cur = (body[idx] as string).length;
      const others = Math.max(0, ...l.filter((_, i) => i !== idx));
      const step = Math.max(1, Math.min(excess, (l[idx] as number) - others, cur - minLen));
      body[idx] = cut(body[idx] as string, cur - step);
      parts[idx] = (body[idx] as string) + (idx === last ? ext : "");
    }
    if (total() <= max) break;
  }
  return parts.join("/");
}

/** Hands out unique relative paths, case-insensitively, adding " (2)", " (3)"... */
export function createUniquifier() {
  const used = new Set<string>();
  return {
    claim(path: string): { path: string; renamed: boolean } {
      if (!used.has(path.toLowerCase())) {
        used.add(path.toLowerCase());
        return { path, renamed: false };
      }
      const slash = path.lastIndexOf("/");
      const dir = path.slice(0, slash + 1);
      const { base, ext } = splitExt(path.slice(slash + 1));
      for (let n = 2; ; n++) {
        const candidate = `${dir}${base} (${n})${ext}`;
        if (!used.has(candidate.toLowerCase())) {
          used.add(candidate.toLowerCase());
          return { path: candidate, renamed: true };
        }
      }
    },
  };
}
