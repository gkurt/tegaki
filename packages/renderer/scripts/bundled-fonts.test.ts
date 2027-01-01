import { expect, test } from 'bun:test';
import { parse } from 'opentype.js';
import { DEFAULT_CHARS, LATIN_EXTENDED_CHARS } from 'tegaki-generator';
import { decompress } from 'wawoff2';
import caveat from '../fonts/caveat/bundle.ts';
import italianno from '../fonts/italianno/bundle.ts';
import parisienne from '../fonts/parisienne/bundle.ts';
import tangerine from '../fonts/tangerine/bundle.ts';
import type { TegakiBundle } from '../src/types.ts';

const bundles: TegakiBundle[] = [caveat, italianno, parisienne, tangerine];

for (const bundle of bundles) {
  test(`${bundle.fullFamily} ships outlines and strokes for its supported Latin Extended characters`, async () => {
    const font = parse(await Bun.file(bundle.fontUrl).arrayBuffer());
    const full = parse(new Uint8Array(await decompress(await Bun.file(bundle.fullFontUrl!).bytes())).buffer);
    for (const char of LATIN_EXTENDED_CHARS) {
      if (DEFAULT_CHARS.includes(char) || !full.charToGlyphIndex(char)) continue;
      expect(font.charToGlyphIndex(char), char).toBeGreaterThan(0);
      expect(bundle.glyphData[char]?.s.length, char).toBeGreaterThan(0);
    }
  });
}
