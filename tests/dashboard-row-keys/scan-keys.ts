/**
 * The scanner behind `keyed-forms.test.ts` (T619). It reads source text, not
 * an AST: the dashboard's components are plain `export function` / `export
 * const` declarations and plain imports, and the test below plants each form
 * the scanner has to recognise so a regex that stops matching fails loudly.
 *
 * A component is *stateful* when:
 *  - it is exported by a `'use client'` module that holds state (`useState`,
 *    `useActionState`, `useFormAction`, `useReducer`, `defaultValue`,
 *    `defaultChecked`); or
 *  - it is exported by any module that renders a stateful component (a client
 *    wrapper with no state of its own, or a server component grouping forms);
 *  - or it is a re-export of one.
 * The shared primitives in `form.tsx` and `ui.tsx` and the learn-page editor
 * are left out on purpose: their parent is what gets keyed.
 *
 * A *render site* is any `<X` or `<Ns.X` of a stateful component in a file
 * that is not `'use client'` (a page, or a server wrapper). Client-in-client
 * renders are left to the outermost component, which a server file renders.
 */
import { dirname, join, resolve } from 'node:path';

export interface Site {
  file: string;
  component: string;
  line: number;
  /** The key expression's source, or null for no key or a literal key. */
  key: string | null;
}

export interface ScanResult {
  sites: Site[];
  /** Keys repeated within one file: `file: key` (React keeps the stale copies on screen). */
  duplicateKeys: string[];
}

const HOLDS_STATE = /defaultValue|defaultChecked|useState\(|useFormAction\(|useActionState\(|useReducer\(/;
const isClient = (s: string) => /^\s*['"]use client['"]/.test(s);

/** The text of `{...}` starting at `open` (index of '{'), braces balanced. */
function braced(s: string, open: number): string {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '{') depth++;
    else if (s[i] === '}' && --depth === 0) return s.slice(open + 1, i);
  }
  return s.slice(open + 1);
}

/** The opening tag starting at `at`, up to its closing '>' outside braces. */
function openingTag(s: string, at: number): string {
  let depth = 0;
  for (let i = at; i < s.length; i++) {
    const c = s[i];
    if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '>' && depth === 0) return s.slice(at, i + 1);
  }
  return s.slice(at);
}

export function scan(
  files: Map<string, string>,
  opts: { src: string; excluded: (rel: string) => boolean },
): ScanResult {
  const rel = (p: string) => p.slice(opts.src.length + 1);
  const resolveSpec = (from: string, spec: string): string | null => {
    const base = spec.startsWith('@/') ? join(opts.src, spec.slice(2)) : spec.startsWith('.') ? resolve(dirname(from), spec) : null;
    if (!base) return null;
    for (const ext of ['', '.tsx', '.ts', '/index.tsx', '/index.ts']) if (files.has(base + ext)) return base + ext;
    return null;
  };

  type Imp = { local: string; module: string; name: string | '*' | 'default' };
  const own = new Map<string, Set<string>>();
  const imports = new Map<string, Imp[]>();
  const reexports = new Map<string, { module: string; name: string; as: string }[]>();
  const starExports = new Map<string, string[]>();

  for (const [f, s] of files) {
    const names = new Set<string>();
    for (const m of s.matchAll(/export\s+(?:default\s+)?(?:async\s+)?function\s+([A-Z]\w*)/g)) names.add(m[1]);
    for (const m of s.matchAll(/export\s+const\s+([A-Z]\w*)\s*(?::[^=]+)?=\s*(?:\(|function|async|memo\(|React\.memo\(|forwardRef)/g)) names.add(m[1]);
    for (const m of s.matchAll(/export\s*\{([^}]*)\}\s*(?!from)/g)) {
      if (/^\s*from/.test(s.slice(m.index! + m[0].length))) continue;
      for (const part of m[1].split(',')) {
        const [, as] = part.trim().split(/\s+as\s+/).concat([part.trim()]);
        if (/^[A-Z]/.test(as ?? '')) names.add(as);
      }
    }
    own.set(f, names);

    const imps: Imp[] = [];
    for (const m of s.matchAll(/import\s+(?:type\s+)?([A-Z]\w*)?\s*,?\s*(?:\{([^}]*)\})?\s*from\s*['"]([^'"]+)['"]/g)) {
      const mod = resolveSpec(f, m[3]);
      if (!mod) continue;
      if (m[1]) imps.push({ local: m[1], module: mod, name: 'default' });
      for (const part of (m[2] ?? '').split(',')) {
        const p = part.trim().replace(/^type\s+/, '');
        if (!p) continue;
        const [name, local] = p.split(/\s+as\s+/);
        imps.push({ local: local ?? name, module: mod, name });
      }
    }
    for (const m of s.matchAll(/import\s+\*\s+as\s+(\w+)\s+from\s*['"]([^'"]+)['"]/g)) {
      const mod = resolveSpec(f, m[2]);
      if (mod) imps.push({ local: m[1], module: mod, name: '*' });
    }
    imports.set(f, imps);

    const re: { module: string; name: string; as: string }[] = [];
    for (const m of s.matchAll(/export\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) {
      const mod = resolveSpec(f, m[2]);
      if (!mod) continue;
      for (const part of m[1].split(',')) {
        const p = part.trim().replace(/^type\s+/, '');
        if (!p) continue;
        const [name, as] = p.split(/\s+as\s+/);
        re.push({ module: mod, name, as: as ?? name });
      }
    }
    reexports.set(f, re);
    starExports.set(
      f,
      [...s.matchAll(/export\s*\*\s*from\s*['"]([^'"]+)['"]/g)].map((m) => resolveSpec(f, m[1])).filter((x): x is string => !!x),
    );
  }

  // Which exports of each module are stateful, to a fixed point.
  const stateful = new Map<string, Set<string>>([...files.keys()].map((f) => [f, new Set<string>()]));
  const usable = (f: string) => !opts.excluded(rel(f));
  for (const [f, s] of files) if (usable(f) && isClient(s) && HOLDS_STATE.test(s)) for (const n of own.get(f)!) stateful.get(f)!.add(n);

  /** `<Tag` spellings in file f that render a stateful component, and that component's name. */
  const renderedStateful = (f: string): { tag: string; component: string }[] => {
    const out: { tag: string; component: string }[] = [];
    for (const imp of imports.get(f)!) {
      const exported = stateful.get(imp.module)!;
      if (imp.name === '*') for (const n of exported) out.push({ tag: `${imp.local}.${n}`, component: n });
      else if (imp.name === 'default') {
        if (exported.size) out.push({ tag: imp.local, component: imp.local });
      } else if (exported.has(imp.name)) out.push({ tag: imp.local, component: imp.name });
    }
    for (const n of stateful.get(f)!) out.push({ tag: n, component: n });
    return out;
  };
  const rendersAny = (f: string, s: string) =>
    renderedStateful(f).some(({ tag }) => new RegExp(`<${tag.replace('.', '\\.')}(?=[\\s/>])`).test(s));

  for (let changed = true; changed; ) {
    changed = false;
    for (const [f, s] of files) {
      if (!usable(f)) continue;
      const set = stateful.get(f)!;
      const before = set.size;
      if (rendersAny(f, s)) for (const n of own.get(f)!) set.add(n);
      for (const r of reexports.get(f)!) if (stateful.get(r.module)!.has(r.name)) set.add(r.as);
      for (const m of starExports.get(f)!) for (const n of stateful.get(m)!) set.add(n);
      if (set.size !== before) changed = true;
    }
  }

  const sites: Site[] = [];
  const duplicateKeys: string[] = [];
  for (const [f, s] of files) {
    if (!f.endsWith('.tsx') || isClient(s) || !usable(f)) continue;
    const mine: Site[] = [];
    for (const { tag, component } of renderedStateful(f)) {
      for (const m of s.matchAll(new RegExp(`<${tag.replace('.', '\\.')}(?=[\\s/>])`, 'g'))) {
        const t = openingTag(s, m.index!);
        const k = t.search(/\bkey=\{/);
        mine.push({
          file: rel(f),
          component,
          line: s.slice(0, m.index!).split('\n').length,
          key: k === -1 ? null : braced(t, k + 4).trim(),
        });
      }
    }
    sites.push(...mine);
    // Every key expression in the file; a stateful site sharing one is a duplicate.
    const counts = new Map<string, number>();
    for (const m of s.matchAll(/\bkey=\{/g)) {
      const k = braced(s, m.index! + 4).trim();
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    for (const site of mine) if (site.key && counts.get(site.key)! > 1) duplicateKeys.push(`${site.file}: key={${site.key}}`);
  }
  return { sites, duplicateKeys: [...new Set(duplicateKeys)] };
}
