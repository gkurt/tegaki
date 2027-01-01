import type { TegakiGlyphData } from '../src/types.ts';

type Stroke = TegakiGlyphData['s'][number];
const pointScales = [100, 100, 100];
const nibScales = [1, 100, 100, 100, 100, 1000];

/** Delta each column independently, resetting at each stroke. Leave higher-precision rows intact. */
function encodeRows(rows: number[][], scales: number[]) {
  const previous = scales.map(() => 0);
  const deltas: number[] = [];
  for (const row of rows) {
    if (row.length !== scales.length) return rows;
    for (let i = 0; i < row.length; i++) {
      const scale = scales[i]!;
      const value = Math.round(row[i]! * scale);
      const delta = value - previous[i]!;
      if (!Number.isSafeInteger(value) || !Number.isSafeInteger(delta) || value / scale !== row[i]) return rows;
      deltas.push(delta);
      previous[i] = value;
    }
  }
  return deltas;
}

// Each published bundle stays self-contained. Parse one JSON payload instead of
// compiling thousands of array literals, and restore the public shape at import.
const decoder = `
function decodeGlyphData(json) {
  const [strokes, ...tables] = JSON.parse(json);
  function rows(data, scales) {
    if (!data.length || Array.isArray(data[0])) return data;
    const previous = scales.map(() => 0);
    const result = new Array(data.length / scales.length);
    for (let i = 0, k = 0; i < result.length; i++) {
      const row = new Array(scales.length);
      for (let j = 0; j < scales.length; j++) {
        previous[j] += data[k++];
        row[j] = previous[j] / scales[j];
      }
      result[i] = row;
    }
    return result;
  }
  const pointScales = ${JSON.stringify(pointScales)};
  const nibScales = ${JSON.stringify(nibScales)};
  for (const stroke of strokes) {
    stroke.p = rows(stroke.p, pointScales);
    if (stroke.n) stroke.n = rows(stroke.n, nibScales);
  }
  for (const table of tables) {
    for (const glyph of Object.values(table)) glyph.s = glyph.s.map(index => strokes[index]);
  }
  return tables;
}
`;

/** Share exact strokes across character and shaped glyph tables before encoding their geometry. */
export function inlineGlyphData(code: string, read: (path: string) => string): string {
  const imports = /import\s+(\w+)\s+from\s+['"](\.\/[^'"]+\.json)['"]\s+with\s+\{[^}]*\}\s*;?/g;
  const indices = new Map<string, number>();
  const strokes: Stroke[] = [];
  function indexOfStroke(stroke: Stroke) {
    const key = JSON.stringify(stroke);
    const index = indices.get(key);
    if (index !== undefined) return index;
    indices.set(key, strokes.length);
    strokes.push(stroke);
    return strokes.length - 1;
  }

  const names: string[] = [];
  const tables: Record<string, Omit<TegakiGlyphData, 's'> & { s: number[] }>[] = [];
  const body = code.replace(imports, (_, name: string, path: string) => {
    const table: Record<string, TegakiGlyphData> = JSON.parse(read(path));
    names.push(name);
    tables.push(Object.fromEntries(Object.entries(table).map(([key, glyph]) => [key, { ...glyph, s: glyph.s.map(indexOfStroke) }])));
    return '';
  });
  if (!tables.length) return code;
  const packed = strokes.map((stroke) => ({
    ...stroke,
    p: encodeRows(stroke.p, pointScales),
    n: stroke.n && encodeRows(stroke.n, nibScales),
  }));
  // Keep the large numeric payload in a one-byte string even for non-Latin glyph keys.
  const json = JSON.stringify([packed, ...tables]).replace(
    /[\u0100-\uffff]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
  return `${decoder}const [${names.join(',')}] = /* @__PURE__ */ decodeGlyphData(${JSON.stringify(json)});\n${body}`;
}
