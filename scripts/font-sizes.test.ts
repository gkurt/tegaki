import { expect, test } from 'bun:test';
import { compressed, sizeTable } from './font-sizes.mts';

test('reports per-font and total changes from bytes, including additions and removals', () => {
  const old = new Map([
    ['both', { br: 2048, gzip: 4096 }],
    ['gone', { br: 1024, gzip: 2048 }],
  ]);
  const next = new Map([
    ['both', { br: 1024, gzip: 4096 }],
    ['new', { br: 512, gzip: 3072 }],
  ]);
  const table = sizeTable(old, next);
  expect(table).toContain('| both | 2.0 | 1.0 | −1.0 (-50.0%) | 4.0 | 4.0 | — |');
  expect(table).toContain('| gone | 1.0 | — | Removed');
  expect(table).toContain('| new | — | 0.5 | Added');
  expect(table).toContain('| **Total** | 3.0 | 1.5 | −1.5 (-50.0%) | 6.0 | 7.0 | +1.0 (16.7%) |');
});

test('shows byte-level differences and handles the first fallback font', () => {
  const a = new Map([['small', { br: 1024, gzip: 1024 }]]);
  const b = new Map([['small', { br: 1025, gzip: 1023 }]]);
  expect(sizeTable(a, b)).toContain('+1 B (0.1%) | 1.0 | 1.0 | −1 B (-0.1%)');
  expect(sizeTable(new Map(), a)).not.toContain('Infinity');
});

test('counts an already compressed WOFF2 response once', () => {
  const file = Buffer.from('wOF2test');
  expect(compressed(file)).toEqual({ br: file.length, gzip: file.length });
});
