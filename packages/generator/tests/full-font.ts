import { decompress } from 'wawoff2';

// The bundled full fonts are web fonts. Generator tests need their original
// SFNT tables, including names and GSUB entries omitted from the subsets.
export async function fullFontBytes(dir: string) {
  const file = Bun.file(new URL(`../../renderer/fonts/${dir}/${dir}.woff2`, import.meta.url));
  return new Uint8Array(await decompress(await file.bytes()));
}
