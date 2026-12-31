import { expect, test } from 'bun:test';
import { inlineGlyphData } from './inline-glyph-data.ts';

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
  const { default: bundle } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  expect(bundle).toEqual({ glyphData, glyphDataById });
  expect(bundle.glyphData.á.s[0]).toBe(bundle.glyphData.a.s[0]);
  expect(bundle.glyphDataById[42].s[0]).toBe(bundle.glyphData.a.s[0]);
});
