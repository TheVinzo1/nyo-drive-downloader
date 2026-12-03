import { DEFAULT_FILTER, FILE_GROUPS, dayToMs, filterIsActive, hasModifiedDates, hasUnknownSizes, mbToBytes, type FileFilter } from "../lib/filters";
import type { SelectionModel } from "../lib/selection-model";
import type { FileKind } from "../lib/types";
import { h } from "./dom";

export interface FiltersView {
  el: HTMLElement;
  /** Refresh the "N of M files match" line after the selection changed from elsewhere. */
  update(): void;
  /** For the page panel, whose own tabs and search box drive the file types and the name. */
  setGroups(kinds: FileKind[]): void;
  setQuery(text: string): void;
}

export interface FiltersOptions {
  /** Leave out the type chips and the search box (the page panel has its own). */
  compact?: boolean;
  /** Called after "Reset filters" cleared everything, so the caller can clear its own controls. */
  onReset?: () => void;
}

/** Typing is applied at once on ordinary folders; only huge ones wait for a pause in typing. */
export const LARGE_FOLDER = 5000;
const SEARCH_DELAY_MS = 120;

/**
 * The filter box above the file tree. The element is built once per scan and reused across renders,
 * so typing in the search box keeps its focus.
 */
export function createFiltersView(model: SelectionModel, onChange: () => void, opts: FiltersOptions = {}): FiltersView {
  const files = model.files;
  const counts: Record<FileKind, number> = { video: 0, image: 0, audio: 0, doc: 0, other: 0 };
  for (const f of files) counts[f.kind]++;
  const dated = hasModifiedDates(files);
  const unknown = hasUnknownSizes(files);

  const groups = new Set<FileKind>();
  let dropUnknown = false;

  const query = h("input", { class: "input", type: "search", placeholder: "Search file names", "aria-label": "Search file names", autocomplete: "off", spellcheck: "false" }) as HTMLInputElement;
  const minMb = h("input", { class: "input num", type: "number", min: "0", step: "any", placeholder: "0", "aria-label": "Smallest file size in megabytes" }) as HTMLInputElement;
  const maxMb = h("input", { class: "input num", type: "number", min: "0", step: "any", placeholder: "no limit", "aria-label": "Largest file size in megabytes" }) as HTMLInputElement;
  const from = h("input", { class: "input", type: "date", "aria-label": "Modified on or after" }) as HTMLInputElement;
  const to = h("input", { class: "input", type: "date", "aria-label": "Modified on or before" }) as HTMLInputElement;
  const skipUnknown = h("input", { type: "checkbox", "aria-label": "Leave out files with an unknown size" }) as HTMLInputElement;

  const summary = h("span", { class: "match num", role: "status" });
  const reset = h("button", { class: "btn small", onclick: () => resetAll() }, "Reset filters") as HTMLButtonElement;
  const sizeHint = h("p", { class: "hint hidden" }, "Size limits skip files whose size is not known yet (cookie mode). They stay ticked unless you leave them out below.");

  const chips = FILE_GROUPS.filter((g) => counts[g.id] > 0).map((g) => {
    const b = h("button", {
      class: "chip",
      type: "button",
      "aria-pressed": "false",
      onclick: () => {
        if (groups.has(g.id)) groups.delete(g.id);
        else groups.add(g.id);
        b.setAttribute("aria-pressed", String(groups.has(g.id)));
        apply();
      },
    }, g.label, h("span", { class: "num" }, counts[g.id].toLocaleString()));
    return b;
  });

  function current(): FileFilter {
    const f: FileFilter = {
      groups: [...groups],
      minBytes: mbToBytes(minMb.value),
      maxBytes: mbToBytes(maxMb.value),
      query: query.value,
      unknownSize: dropUnknown ? "exclude" : "include",
    };
    const a = dated ? dayToMs(from.value) : undefined;
    const b = dated ? dayToMs(to.value, true) : undefined;
    if (a !== undefined) f.modifiedFrom = a;
    if (b !== undefined) f.modifiedTo = b;
    return f;
  }

  function update(): void {
    const total = files.length;
    let passing = 0;
    for (const f of files) if (model.passes(f.id)) passing++;
    const active = filterIsActive(model.filter);
    summary.textContent = active ? `${passing.toLocaleString()} of ${total.toLocaleString()} files match` : `${total.toLocaleString()} files`;
    reset.disabled = !active;
    sizeHint.classList.toggle("hidden", !(unknown && (model.filter.minBytes > 0 || model.filter.maxBytes > 0)));
  }

  function apply(): void {
    model.setFilter(current());
    update();
    onChange();
  }

  function resetAll(): void {
    groups.clear();
    for (const c of chips) c.setAttribute("aria-pressed", "false");
    query.value = "";
    minMb.value = "";
    maxMb.value = "";
    from.value = "";
    to.value = "";
    skipUnknown.checked = false;
    dropUnknown = false;
    model.setFilter(DEFAULT_FILTER);
    update();
    opts.onReset?.();
    onChange();
  }

  function setGroups(kinds: FileKind[]): void {
    groups.clear();
    for (const k of kinds) groups.add(k);
    FILE_GROUPS.filter((g) => counts[g.id] > 0).forEach((g, i) => chips[i]?.setAttribute("aria-pressed", String(groups.has(g.id))));
    apply();
  }

  function setQuery(text: string): void {
    query.value = text;
    apply();
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  query.addEventListener("input", () => {
    clearTimeout(timer);
    if (files.length > LARGE_FOLDER) timer = setTimeout(apply, SEARCH_DELAY_MS);
    else apply();
  });
  for (const el of [minMb, maxMb, from, to]) el.addEventListener("change", apply);
  skipUnknown.addEventListener("change", () => {
    dropUnknown = skipUnknown.checked;
    apply();
  });

  const field = (label: string, el: HTMLElement, unit?: string) => h("label", { class: "ffield" }, h("span", null, label), h("span", { class: "fbox" }, el, unit ? h("span", { class: "unit" }, unit) : null));

  const limits = [
    h("div", { class: "frow" }, field("Smallest", minMb, "MB"), field("Largest", maxMb, "MB")),
    dated ? h("div", { class: "frow" }, field("Modified from", from), field("to", to)) : null,
    unknown ? h("label", { class: "check" }, skipUnknown, " Leave out files with an unknown size") : null,
    sizeHint,
  ];
  const el = h(
    "section",
    { class: "filters", "aria-label": "Filters" },
    opts.compact ? null : h("div", { class: "chips", role: "group", "aria-label": "File types" }, ...chips),
    opts.compact ? null : query,
    ...(opts.compact ? limits : [h("details", { class: "morefilters" }, h("summary", null, dated ? "Size and date" : "Size"), ...limits)]),
    h("div", { class: "fsum" }, summary, reset),
  );
  update();
  return { el, update, setGroups, setQuery };
}
