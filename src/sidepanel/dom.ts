type Child = Node | string | number | null | undefined | false;
type Props = Record<string, unknown>;

/** Tiny element builder. `onclick`-style props become listeners; `class` sets className. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props | null = null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = String(v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v as EventListener);
    else if (k === "value" || k === "checked" || k === "disabled" || k === "indeterminate") (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === "object" ? c : String(c));
  }
  return el;
}

const NS = "http://www.w3.org/2000/svg";
export function svg(markup: string, className?: string): SVGElement {
  const wrap = document.createElementNS(NS, "svg");
  wrap.innerHTML = markup;
  const el = wrap.firstElementChild as SVGElement;
  if (className) el.setAttribute("class", className);
  return el;
}
