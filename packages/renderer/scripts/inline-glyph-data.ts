import type { TegakiGlyphData } from '../src/types.ts';

type Stroke = TegakiGlyphData['s'][number];
const pointScale = 100;
const pointScales = [pointScale, pointScale, pointScale];
const nibScales = [1, 100, 100, 100, 100, 1000];

type Packing = {
  order?: 'group' | 'sort';
  secondDifferences?: boolean;
};

// Measured with scripts/font-sizes.mts. Keep the choices out of the hot build
// path: trying each order with Brotli 11 on every build is expensive. Unlisted
// fonts keep the original encoding, including the decoder.
export const fontPacking: Record<string, Packing> = {
  amiri: { order: 'group', secondDifferences: true },
  atma: { order: 'sort', secondDifferences: true },
  caveat: { order: 'group', secondDifferences: true },
  'ems-allure': { order: 'group', secondDifferences: true },
  italianno: { order: 'sort', secondDifferences: true },
  'klee-one': { secondDifferences: true },
  'nanum-pen-script': { secondDifferences: true },
  parisienne: { order: 'sort', secondDifferences: true },
  'suez-one': { secondDifferences: true },
  tangerine: { order: 'group', secondDifferences: true },
  tillana: { order: 'sort' },
};

/** Delta each column independently, resetting at each stroke. Leave higher-precision rows intact. */
function encodeRows(rows: number[][], scales: number[], secondDifferences = false) {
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
  // Keep the starting position and first step. For later points, store
  // the change in the x/y step. Walk backwards so the previous step is intact.
  if (secondDifferences) {
    for (let i = deltas.length - 1; i >= 6; i--) {
      if (i % 3 === 2) continue; // width
      const change = deltas[i]! - deltas[i - 3]!;
      if (!Number.isSafeInteger(change)) return rows;
      deltas[i] = change;
    }
  }
  return deltas;
}

type PackedRows = number[] | number[][];

// Omit the starting position from the sort key so translated shapes land
// together in the compressor's window. Only the dictionary moves, never pen order.
function orderStrokes<T extends { p: PackedRows; n?: PackedRows }>(
  packed: T[],
  tables: Record<string, { s: number[] }>[],
  order: 'group' | 'sort',
) {
  const groups = new Map<string, number[]>();
  for (const [index, stroke] of packed.entries()) {
    const key = JSON.stringify([stroke.p.slice(2), stroke.n]);
    const group = groups.get(key);
    if (group) group.push(index);
    else groups.set(key, [index]);
  }
  const keys = [...groups.keys()];
  if (order === 'sort') keys.sort();
  const remap: number[] = [];
  const result: T[] = [];
  for (const key of keys) {
    for (const index of groups.get(key)!) {
      remap[index] = result.length;
      result.push(packed[index]!);
    }
  }
  for (const table of tables) {
    for (const glyph of Object.values(table)) glyph.s = glyph.s.map((index) => remap[index]!);
  }
  return result;
}

// Reconstruct positions and steps in the same pass, without mutating the
// packed array. The first x/y pair is absolute and the initial step is zero.
const decodePoints = `
  function points(data) {
    if (!data.length || Array.isArray(data[0])) return data;
    const result = new Array(data.length / 3);
    let x = data[0], y = data[1], width = data[2], dx = 0, dy = 0;
    result[0] = [x / ${pointScale}, y / ${pointScale}, width / ${pointScale}];
    for (let i = 3; i < data.length; i += 3) {
      dx += data[i];
      dy += data[i + 1];
      x += dx;
      y += dy;
      width += data[i + 2];
      result[i / 3] = [x / ${pointScale}, y / ${pointScale}, width / ${pointScale}];
    }
    return result;
  }`;

// Each published bundle stays self-contained. Parse one JSON payload instead of
// compiling thousands of array literals, and restore the public shape at import.
const decoder = (secondDifferences: boolean) => `
function decodeGlyphData(json) {
  const [strokes, ...tables] = JSON.parse(json);${secondDifferences ? decodePoints : ''}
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
  ${secondDifferences ? '' : `const pointScales = ${JSON.stringify(pointScales)};`}
  const nibScales = ${JSON.stringify(nibScales)};
  for (const stroke of strokes) {
    stroke.p = ${secondDifferences ? 'points(stroke.p)' : 'rows(stroke.p, pointScales)'};
    if (stroke.n) stroke.n = rows(stroke.n, nibScales);
  }
  for (const table of tables) {
    for (const glyph of Object.values(table)) glyph.s = glyph.s.map(index => strokes[index]);
  }
  return tables;
}
`;

/** Share exact strokes across character and shaped glyph tables before encoding their geometry. */
export function inlineGlyphData(code: string, read: (path: string) => string, packing: Packing = {}): string {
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
    p: encodeRows(stroke.p, pointScales, packing.secondDifferences),
    n: stroke.n && encodeRows(stroke.n, nibScales),
  }));

  const dictionary = packing.order ? orderStrokes(packed, tables, packing.order) : packed;
  // Keep the large numeric payload in a one-byte string even for non-Latin glyph keys.
  const json = JSON.stringify([dictionary, ...tables]).replace(
    /[\u0100-\uffff]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
  return `${decoder(!!packing.secondDifferences)}const [${names.join(',')}] = /* @__PURE__ */ decodeGlyphData(${JSON.stringify(json)});\n${body}`;
}
