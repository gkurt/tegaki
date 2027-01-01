// Compare published builds, including font files as separate HTTP responses.
// Use Node's zlib for both builds and the same Bun to minify both sets of JS.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import type { TegakiBundle } from 'tegaki';

type Size = { br: number; gzip: number };
type Report = Map<string, Size>;
type Cache = Map<string, { bytes: Buffer; size: Size }>;

function add(a: Size, b: Size): Size {
  return { br: a.br + b.br, gzip: a.gzip + b.gzip };
}

export function compressed(bytes: Buffer): Size {
  // WOFF2 already uses Brotli internally. Count its on-disk size for both encodings.
  if (bytes.toString('latin1', 0, 4) === 'wOF2') return { br: bytes.length, gzip: bytes.length };
  return {
    br: brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length,
    gzip: gzipSync(bytes, { level: 6 }).length,
  };
}

async function measure(dist: string, cache: Cache) {
  const initial: Report = new Map();
  const fallback: Report = new Map();
  const root = join(dist, 'fonts');
  // The same large font files often occur in both builds. Only compress them once.
  function asset(id: string, bytes: Buffer) {
    const previous = cache.get(id);
    if (previous?.bytes.equals(bytes)) return previous.size;
    const size = compressed(bytes);
    cache.set(id, { bytes, size });
    return size;
  }
  for (const dir of readdirSync(root, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const entry = join(root, dir.name, 'bundle.mjs');
    const { default: bundle }: { default: TegakiBundle } = await import(pathToFileURL(entry).href);
    const js = execFileSync('bun', ['build', entry, '--minify', '--target', 'browser'], { maxBuffer: 64 * 1024 * 1024 });
    let total = asset(`${dir.name}/js`, js);
    const urls = new Set([bundle.fontUrl, ...(bundle.extraFontUrls ?? [])]);
    let index = 0;
    for (const url of urls) total = add(total, asset(`${dir.name}/${index++}`, readFileSync(new URL(url))));
    initial.set(dir.name, total);
    if (bundle.fullFontUrl && !urls.has(bundle.fullFontUrl)) {
      fallback.set(dir.name, asset(`${dir.name}/fallback`, readFileSync(new URL(bundle.fullFontUrl))));
    }
  }
  if (!initial.size) throw new Error(`No font bundles found in ${root}`);
  return { initial, fallback };
}

function kib(bytes: number) {
  return (bytes / 1024).toFixed(1);
}

function comparison(before?: number, after?: number) {
  if (before === undefined) return `— | ${kib(after!)} | Added`;
  if (after === undefined) return `${kib(before)} | — | Removed`;
  const delta = after - before;
  const amount = Math.abs(delta) < 1024 ? `${Math.abs(delta)} B` : kib(Math.abs(delta));
  const change = delta === 0 ? '—' : `${delta > 0 ? '+' : '−'}${amount}${before ? ` (${((100 * delta) / before).toFixed(1)}%)` : ''}`;
  return `${kib(before)} | ${kib(after)} | ${change}`;
}

export function sizeTable(base: Report, current: Report): string {
  const names = [...new Set([...base.keys(), ...current.keys()])].sort();
  const sum = (report: Report) => [...report.values()].reduce(add, { br: 0, gzip: 0 });
  const row = (label: string, a?: Size, b?: Size) => `| ${label} | ${comparison(a?.br, b?.br)} | ${comparison(a?.gzip, b?.gzip)} |`;
  return [
    '| Font | Brotli base | PR | Change | Gzip base | PR | Change |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...names.map((name) => row(name, base.get(name), current.get(name))),
    row('**Total**', sum(base), sum(current)),
  ].join('\n');
}

if (import.meta.main) {
  const [base, current] = process.argv.slice(2);
  if (!base || !current) throw new Error('Usage: node scripts/font-sizes.mts <base dist> <PR dist>');
  const cache: Cache = new Map();
  const before = await measure(base, cache);
  const after = await measure(current, cache);
  console.log(`## Font downloads

Minified JavaScript and subset fonts, compressed separately. Sizes in KiB unless marked B. Brotli 11 and gzip 6. WOFF2 files count at their stored size.

${sizeTable(before.initial, after.initial)}

## On-demand fallback fonts

These downloads are excluded from the initial totals.

${sizeTable(before.fallback, after.fallback)}`);
}
