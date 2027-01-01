import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { FONTS } from './bundled-fonts.ts';
import { fontPacking, inlineGlyphData } from './inline-glyph-data.ts';

function loadModule(source: string) {
  return import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
}

test('shares only identical strokes across letters, accents and shaped variants', async () => {
  const base = { p: [[1, 2, 3]], d: 0, a: 1 };
  const accent = { p: [[4, 5, 6]], d: 1, a: 0.2 };
  const glyphData = {
    a: { w: 20, t: 1, s: [base] },
    á: { w: 21, t: 1.2, s: [base, accent] },
    '”': { w: 10, t: 0, s: [] },
  };
  const glyphDataById = {
    42: { w: 22, t: 3, s: [base, { ...base, d: 1 }, { ...base, n: [[0, 0, 0, 3, 2, 1]] }] },
  };
  const source = inlineGlyphData(
    `import glyphData from './glyphData.json' with { type: 'json' };
     import glyphDataById from './glyphDataById.json' with { type: 'json' };
     export default { glyphData, glyphDataById };`,
    (path) => JSON.stringify(path === './glyphData.json' ? glyphData : glyphDataById),
  );
  const { default: bundle } = await loadModule(source);
  expect(bundle).toEqual({ glyphData, glyphDataById });
  expect(bundle.glyphData.á.s[0]).toBe(bundle.glyphData.a.s[0]);
  expect(bundle.glyphDataById[42].s[0]).toBe(bundle.glyphData.a.s[0]);
});

test('restores signed point and nib deltas exactly, including across strokes and Unicode keys', async () => {
  const stroke = {
    p: [
      [-0.29, 57.11, 10.02],
      [12.56, -2.9, 0],
      [12.56, -2.9, 0],
    ],
    d: 0.413,
    a: 1.079,
    r: 2,
    n: [
      [2, -7.99, 3.14, 12.9, 2.02, 1.234],
      [0, 0, -2.5, 8.9, 0, -2.997],
    ],
  };
  const glyphData = {
    𠮷: { w: 600, t: 1.492, s: [stroke, { ...stroke, d: 2 }] },
    が: { w: 500, t: 0, s: [{ p: [], n: [], d: 0, a: 0 }] },
    '"': { w: 10, t: 1, s: [{ p: [[1.2345, 0, 1]], d: 0, a: 1, n: [[0, 0, 0, 1, 1, 0.12345]] }] },
  };
  const source = inlineGlyphData(`import glyphData from './glyphData.json' with { type: 'json' }; export default glyphData;`, () =>
    JSON.stringify(glyphData),
  );
  expect(source).toContain('[-29,5711,1002,1285,-6001,-1002,0,0,0]');
  const { default: decoded } = await loadModule(source);
  expect(decoded).toEqual(glyphData);
});

test('second differences predict x and y only and fall back to unmodified rows on overflow or precision loss', async () => {
  const points = [
    [
      [1, 2, 3],
      [3, 1, 5],
      [6, -1, 4],
      [8, -2, 6],
    ],
    [
      [0, 0, 1],
      [50_000_000_000_000, 1, 1],
      [0, 2, 1],
    ],
    [
      [1, 0, 0],
      [1.2345, 1, 0],
      [2, 2, 0],
    ],
  ];
  const glyphData = { a: { w: 10, t: 1, s: points.map((p) => ({ p, d: 0, a: 1 })) } };
  const source = inlineGlyphData(
    `import glyphData from './glyphData.json' with { type: 'json' }; export default glyphData;`,
    () => JSON.stringify(glyphData),
    { secondDifferences: true },
  );
  expect(source).toContain('[100,200,300,200,-100,200,100,-100,-100,-100,100,200]');
  expect(source).toContain(JSON.stringify(points[1]));
  expect((await loadModule(source)).default).toEqual(glyphData);
});

for (const { dir } of FONTS) {
  test(`${dir} restores every glyph and variant without rounding`, async () => {
    const root = new URL(`../fonts/${dir}/`, import.meta.url);
    const names = ['glyphData', 'glyphDataById'].filter((name) => existsSync(new URL(`${name}.json`, root)));
    const imports = names.map((name) => `import ${name} from './${name}.json' with { type: 'json' };`);
    const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
    const source = inlineGlyphData(`${imports.join('\n')} export { ${names.join(',')} };`, read, fontPacking[dir]);
    const decoded = await loadModule(source);
    for (const name of names) expect(decoded[name]).toEqual(JSON.parse(read(`${name}.json`)));
  });
}
