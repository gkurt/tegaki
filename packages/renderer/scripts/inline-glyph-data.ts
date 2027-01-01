import type { TegakiGlyphData } from '../src/types.ts';

/**
 * Inline a bundle's glyph tables together so characters and shaped variants
 * can share strokes. Compare the entire serialized stroke, including timing,
 * widths and nib stamps. Only duplicates need a slot in the shared array.
 */
export function inlineGlyphData(code: string, read: (path: string) => string): string {
  const imports = /import\s+(\w+)\s+from\s+['"](\.\/[^'"]+\.json)['"]\s+with\s+\{[^}]*\}\s*;?/g;
  const seen = new Set<string>();
  const shared = new Map<string, number>();
  const tables = new Map<string, Record<string, TegakiGlyphData>>();

  for (const [, name, path] of code.matchAll(imports)) {
    const table: Record<string, TegakiGlyphData> = JSON.parse(read(path!));
    tables.set(name!, table);
    for (const glyph of Object.values(table)) {
      for (const stroke of glyph.s) {
        const key = JSON.stringify(stroke);
        if (seen.has(key) && !shared.has(key)) shared.set(key, shared.size);
        seen.add(key);
      }
    }
  }

  const body = code.replace(imports, (_, name: string) => {
    const entries = Object.entries(tables.get(name)!).map(([char, glyph]) => {
      const strokes = glyph.s.map((stroke) => {
        const key = JSON.stringify(stroke);
        const index = shared.get(key);
        return index === undefined ? key : `sharedStrokes[${index}]`;
      });
      return `${JSON.stringify(char)}:{w:${glyph.w},t:${glyph.t},s:[${strokes.join(',')}]}`;
    });
    return `const ${name} = {${entries.join(',')}};`;
  });
  return shared.size ? `const sharedStrokes = [${[...shared.keys()].join(',')}];\n${body}` : body;
}
