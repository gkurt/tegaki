import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import * as opentype from 'opentype.js';
import { createPadrone, padroneProgress } from 'padrone';
import * as z from 'zod/v4';
import { JAPANESE_CHARS } from '../charsets.ts';
import { formatCoverageSummary, runCoverageReport } from '../commands/coverage-report.ts';
import {
  type BundleFile,
  combineWeightBundles,
  extractTegakiBundle,
  generateArgsSchema,
  geometryOptionsSchema,
  type PipelineOptions,
  parseFont,
  parseWeights,
  pickGeometryOptions,
  type TegakiBundleOutput,
} from '../commands/generate.ts';
import {
  compareScoreboards,
  formatScoreboardComparison,
  parseScoreboard,
  runScoreboard,
  serializeScoreboard,
} from '../commands/scoreboard.ts';
import { formatStrokeOrderSummary, runStrokeOrderReport } from '../commands/stroke-order-report.ts';
import { DEFAULT_CHARS, DEFAULT_FONT_FAMILY } from '../constants.ts';
import { writeDebugOutput, writeGeometryDebugOutput } from '../debug/output.ts';
import { bundleFontFileName, downloadFont } from '../font/download.ts';
import { fontFileWeight, loadLocalFont } from '../font/local.ts';
import { enumerateFontChars } from '../font/parse.ts';
import { initStraightSkeleton } from '../geometry/face-straight-skeleton.ts';
import type { GeometryOptions } from '../geometry/types.ts';
import { DEFAULT_GEOMETRY_OPTIONS } from '../geometry/types.ts';
import { DEFAULT_STROKE_FONT_OPTIONS, strokeFontBundle } from '../stroke-font/bundle.ts';
import { parseStrokeFontFile } from '../stroke-font/parse.ts';
import { createDrawnDatasetProvider, parseDrawnDataset } from '../stroke-order/drawn.ts';
import { createKanjiVGProvider } from '../stroke-order/kanjivg.ts';
import { createKanjiVGFileLoader } from '../stroke-order/kanjivg-fetch.ts';
import { createMakeMeAHanziProvider } from '../stroke-order/makemeahanzi.ts';
import { createMakeMeAHanziFileLoader } from '../stroke-order/makemeahanzi-fetch.ts';
import { createReferenceSet } from '../stroke-order/providers.ts';

// Each command ends its own progress line (`progress.succeed(...)`); `success:
// null` stops Padrone from ending it again with the default "Working...".
const PROGRESS = { spinner: true, bar: true, time: true, eta: true, message: { success: null } } as const;

/**
 * Every stroke-order reference source, Han characters following `hanLocale`
 * (see createReferenceSet), plus the hand-drawn datasets in `files`.
 */
async function referenceProviders(
  hanLocale: GeometryOptions['hanLocale'],
  datasets: GeometryOptions['referenceDatasets'],
  files: readonly string[] = [],
) {
  const drawn = await Promise.all(
    files.map(async (file) => {
      try {
        return createDrawnDatasetProvider(parseDrawnDataset(await Bun.file(file).text()));
      } catch (e) {
        throw new Error(`--reference-file ${file}: ${(e as Error).message}`);
      }
    }),
  );
  return createReferenceSet(
    {
      kanjiVG: createKanjiVGProvider(createKanjiVGFileLoader()),
      makeMeAHanzi: createMakeMeAHanziProvider(createMakeMeAHanziFileLoader()),
    },
    hanLocale,
    datasets,
    drawn,
  );
}

const referenceFileArg = z
  .array(z.string())
  .default([])
  .describe('Also consult this hand-drawn stroke-order dataset (a JSON file downloaded from the Studio); repeat for more');

const fontFileArg = z
  .string()
  .optional()
  .describe('Read the font from this TTF/OTF file instead of Google Fonts (subset to the swept characters)');

/**
 * A command's font: a local `--font-file` (subset to `chars`; undefined keeps
 * the whole file) or a Google Fonts download (`&text=`-subset to `chars`, may
 * return several CJK subset files).
 */
async function resolveFont(
  source: { family?: string; fontFile?: string; force: boolean; weight?: number },
  chars: string | undefined,
  defaultFamily: string,
): Promise<{
  family: string;
  fontBuffer: ArrayBuffer;
  extraFontBuffers?: ArrayBuffer[];
  fontFileName: string;
  /** Set for a local font: the name its whole file takes in a bundle. */
  fullFontFileName?: string;
  local: boolean;
}> {
  if (source.fontFile) {
    if (source.family) throw new Error('Pass either a Google Fonts family or --font-file, not both');
    return { ...(await loadLocalFont(source.fontFile, chars)), local: true };
  }
  const family = source.family ?? defaultFamily;
  const fontPaths = await downloadFont(family, { force: source.force, chars, weight: source.weight });
  const fontBuffer = await Bun.file(fontPaths[0]!).arrayBuffer();
  const extraFontBuffers = fontPaths.length > 1 ? await Promise.all(fontPaths.slice(1).map((p) => Bun.file(p).arrayBuffer())) : undefined;
  return { family, fontBuffer, extraFontBuffers, fontFileName: bundleFontFileName(fontPaths[0]!, source.weight), local: false };
}

export const tegakiProgram = createPadrone('tegaki')
  .configure({
    description: 'Generate glyph data for handwriting animation',
  })
  .command('generate', (c) =>
    c
      .extend(padroneProgress(PROGRESS))
      .configure({
        title: 'Generate glyph data from a Google Font or a local font file',
        description:
          'Downloads a font (or reads --font-file), extracts glyph outlines, computes skeletons and stroke order, then writes a JSON file.',
      })
      .arguments(
        generateArgsSchema.extend({
          referenceFile: referenceFileArg,
          woff2Fallback: z
            .boolean()
            .default(false)
            .describe('Compress the full fallback font as WOFF2, keeping shaping subsets in their original format'),
          strokeFont: z
            .string()
            .optional()
            .describe(
              'Make the bundle from a stroke font instead — a single-line SVG font, a Hershey JHF file or a drawn stroke-order dataset (.strokes.json): its strokes as they are, no pipeline',
            ),
          penWidth: z
            .number()
            .default(DEFAULT_STROKE_FONT_OPTIONS.penWidth)
            .describe('Stroke font: the pen width, as a fraction of the em'),
        }),
        { positional: ['family'] },
      )
      .action(async (args, ctx) => {
        const progress = ctx.context.progress;
        const {
          family: familyArg,
          fontFile,
          fullFont,
          woff2Fallback,
          output,
          force,
          debug,
          chars,
          pipeline,
          referenceFile,
          strokeFont,
          penWidth,
          weights,
          weightFile,
          ...pipelineOptions
        } = args;

        if (strokeFont) {
          progress?.update(`Reading stroke font "${strokeFont}"...`);
          const font = parseStrokeFontFile(await Bun.file(strokeFont).text(), strokeFont);
          const { files, glyphCount } = strokeFontBundle(
            font,
            { penWidth, drawingSpeed: pipelineOptions.drawingSpeed, strokePause: pipelineOptions.strokePause },
            typeof chars === 'string' ? chars : undefined,
          );
          const outputDir = output ?? `output/${font.family.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-')}`;
          for (const file of files) {
            const filePath = resolve(outputDir, file.path);
            mkdirSync(dirname(filePath), { recursive: true });
            await Bun.write(filePath, file.content);
          }
          progress?.succeed(`Wrote ${glyphCount} glyphs of the stroke font ${font.family}. Output: ${outputDir}`);
          return { outputDir, processed: glyphCount, skipped: 0, variants: 0 };
        }

        // chars: true → all glyphs in the font (skip &text= subsetting)
        // chars: false → DEFAULT_CHARS
        // chars: string → use as-is
        const downloadChars = typeof chars === 'string' ? chars : chars === false ? DEFAULT_CHARS : undefined;
        const isSubset = chars !== true;
        const geometryOptions = pickGeometryOptions(args);
        const strokeOrderProviders =
          pipeline === 'geometry' ? await referenceProviders(args.hanLocale, args.referenceDatasets, referenceFile) : [];

        // The weights to bundle: a Google font's --weights, or --font-file and
        // each --weight-file at the weight its OS/2 table states. One source
        // with no weight asked for is a bundle as before, its weight unstated.
        const weightList = parseWeights(weights);
        if (weightFile.length > 0 && !fontFile) throw new Error('--weight-file adds a weight to --font-file');
        if (fontFile && weightList.length > 0)
          throw new Error('--weights is for Google fonts; add weights of a local font with --weight-file');
        const sources: { fontFile?: string; weight?: number }[] = fontFile
          ? await Promise.all(
              [fontFile, ...weightFile].map(async (file) => ({
                fontFile: file,
                weight: weightFile.length > 0 ? await fontFileWeight(file) : undefined,
              })),
            )
          : weightList.length > 0
            ? weightList.map((weight) => ({ weight }))
            : [{}];

        let family = familyArg ?? DEFAULT_FONT_FAMILY;
        let resolvedChars: string | undefined;
        const extracted: { weight?: number; bundle: TegakiBundleOutput }[] = [];
        for (const [index, source] of sources.entries()) {
          const label = source.weight === undefined ? '' : ` (weight ${source.weight})`;
          // Download or read the font (Google Fonts may return multiple subset files for CJK fonts)
          progress?.update(
            source.fontFile ? `Reading font "${source.fontFile}"...` : `Downloading font "${familyArg ?? DEFAULT_FONT_FAMILY}"${label}...`,
          );
          const resolved = await resolveFont(
            { family: familyArg, fontFile: source.fontFile, force, weight: source.weight },
            downloadChars,
            DEFAULT_FONT_FAMILY,
          );
          const { fontBuffer, extraFontBuffers, fontFileName, fullFontFileName: localFullFileName, local } = resolved;
          if (index === 0) family = resolved.family;

          // When generating a subset of a Google font, also download the full
          // font so the bundle can include it as a CSS fallback for
          // non-generated characters. A local font ships only its subset unless
          // --full-font asks for the file too: the fonts that need --font-file
          // (CJK) are tens of megabytes whole.
          let fullFontBuffer: ArrayBuffer | undefined;
          let fullFontFileName: string | undefined;
          if (isSubset && local && fullFont) {
            fullFontBuffer = await Bun.file(source.fontFile!).arrayBuffer();
            fullFontFileName = localFullFileName;
          } else if (isSubset && !local) {
            const fullPaths = await downloadFont(family, { force, weight: source.weight });
            fullFontBuffer = await Bun.file(fullPaths[0]!).arrayBuffer();
            fullFontFileName = bundleFontFileName(fullPaths[0]!, source.weight);
          }

          // Only the browser and SVG consume the fallback. HarfBuzz needs the raw subsets.
          if (woff2Fallback && fullFontBuffer && fullFontFileName) {
            const { compress } = await import('wawoff2');
            fullFontBuffer = new Uint8Array(await compress(new Uint8Array(fullFontBuffer))).buffer;
            fullFontFileName = fullFontFileName.replace(/\.(?:ttf|otf)$/i, '.woff2');
          }

          // Resolve the final char set once, from the first weight. When true,
          // enumerate every mapped codepoint from the downloaded font(s);
          // otherwise use the explicit string.
          if (resolvedChars === undefined) {
            if (chars === true) {
              const primary = opentype.parse(fontBuffer);
              const extras = extraFontBuffers?.map((b) => opentype.parse(b));
              resolvedChars = enumerateFontChars(primary, extras);
              progress?.update(`Resolved ${[...resolvedChars].length} glyphs from "${family}"`);
            } else {
              resolvedChars = downloadChars!;
            }
          }

          // Extract bundle (pure — no file I/O)
          progress?.update(`Processing font${label}...`);
          const bundle = await extractTegakiBundle({
            fontBuffer,
            fontFileName,
            chars: resolvedChars,
            options: pipelineOptions as PipelineOptions,
            extraFontBuffers,
            // Every weight takes the family the first one has.
            requestedFamily: family,
            subset: isSubset,
            fullFontBuffer,
            fullFontFileName,
            pipeline,
            geometryOptions,
            strokeOrderProviders,
            onProgress: (msg, p) => {
              const message = `${msg}${label}`;
              if (p !== undefined) {
                progress?.update({ message, progress: p });
              } else {
                progress?.update(message);
              }
            },
          });
          extracted.push({ weight: source.weight, bundle });
        }

        const bundle = extracted[0]!.bundle;
        const files: BundleFile[] =
          extracted.length > 1 || extracted[0]!.weight !== undefined
            ? combineWeightBundles(extracted.map(({ weight, bundle }) => ({ weight: weight!, bundle })))
            : bundle.files;
        const stats = {
          processed: extracted.reduce((n, e) => n + e.bundle.stats.processed, 0),
          skipped: extracted.reduce((n, e) => n + e.bundle.stats.skipped, 0),
          variants: extracted.reduce((n, e) => n + e.bundle.stats.variants, 0),
        };

        // Write bundle files to disk
        const outputDir = output ?? `output/${family.toLowerCase().replace(/\s+/g, '-')}`;
        for (const file of files) {
          const filePath = resolve(outputDir, file.path);
          mkdirSync(dirname(filePath), { recursive: true });
          await Bun.write(filePath, file.content);
        }

        // Write debug output if requested
        if (debug) {
          const debugDir = join(outputDir, 'debug');
          await Bun.write(join(debugDir, 'font.json'), JSON.stringify(bundle.fontOutput, null, 2));
          for (const [char, result] of Object.entries(bundle.glyphResults)) {
            await writeDebugOutput(debugDir, char, result);
          }
          for (const [char, result] of Object.entries(bundle.geometryResults ?? {})) {
            await writeGeometryDebugOutput(debugDir, char, result, bundle.fontOutput.font.lineCap);
          }
        }

        const weightNote = extracted.length > 1 ? ` in ${extracted.length} weights` : '';
        progress?.succeed(`Processed ${stats.processed} glyphs${weightNote} (${stats.skipped} skipped). Output: ${outputDir}`);
        return { outputDir, ...stats };
      }),
  )
  .command('stroke-order-report', (c) =>
    c
      .extend(padroneProgress(PROGRESS))
      .configure({
        title: 'Score dataset stroke-order matching over a character set',
        description:
          'Sweeps every character through the geometry pipeline with its stroke-order reference (KanjiVG or Make Me a Hanzi, Hershey, Hangul) and reports count agreement, match costs, how many glyphs the reference ordered without a 1:1 match, and the worst offenders. The regression scoreboard for matcher/pipeline changes.',
      })
      .arguments(
        z.object({
          family: z.string().optional().describe('Google Fonts family name (default: Klee One)'),
          fontFile: fontFileArg,
          chars: z.string().default(JAPANESE_CHARS).describe('Characters to sweep (default: the Japanese preset)').meta({ flags: 'c' }),
          hanLocale: z
            .enum(['ja', 'zh'])
            .default(DEFAULT_GEOMETRY_OPTIONS.hanLocale)
            .describe('Stroke-order convention for Han characters — `ja` (KanjiVG) or `zh` (Make Me a Hanzi, PRC order)'),
          referenceDatasets: geometryOptionsSchema.shape.referenceDatasets,
          referenceFile: referenceFileArg,
          json: z.string().optional().describe('Write the full per-glyph report to this JSON file').meta({ flags: 'j' }),
          force: z.boolean().default(false).describe('Re-download font even if cached').meta({ flags: 'f' }),
        }),
        { positional: ['family'] },
      )
      .action(async (args, ctx) => {
        const progress = ctx.context.progress;
        const { chars, hanLocale, referenceDatasets, referenceFile, json } = args;

        progress?.update(args.fontFile ? `Reading font "${args.fontFile}"...` : 'Downloading font...');
        const { family, fontBuffer, extraFontBuffers } = await resolveFont(args, chars, 'Klee One');
        const fontInfo = await parseFont(fontBuffer, extraFontBuffers, family);

        await initStraightSkeleton();
        const providers = await referenceProviders(hanLocale, referenceDatasets, referenceFile);

        const { summary, glyphs } = await runStrokeOrderReport(fontInfo, chars, providers, {
          onProgress: (done, total, char) => {
            progress?.update({ message: `Matching ${char || 'done'} (${done}/${total})`, progress: total > 0 ? done / total : 1 });
          },
        });

        if (json) {
          mkdirSync(dirname(resolve(json)), { recursive: true });
          await Bun.write(json, JSON.stringify({ family, summary, glyphs }, null, 2));
        }

        progress?.succeed(`Matched ${summary.withReference}/${summary.totalGlyphs} glyphs against their references`);
        console.log(`\n${formatStrokeOrderSummary(summary)}${json ? `\n\nfull report: ${json}` : ''}`);
        return summary;
      }),
  )
  .command('coverage-report', (c) =>
    c
      .extend(padroneProgress(PROGRESS))
      .configure({
        title: "Measure how much of each glyph's ink the strokes paint",
        description:
          "Sweeps a character set through the geometry and raster pipelines and reports the share of each glyph's rasterized ink no stroke pen or nib paints (within a tolerance in font units), with the worst offenders. The regression scoreboard for stroke-extraction changes; takes the same geometry flags as generate.",
      })
      .arguments(
        geometryOptionsSchema.extend({
          family: z.string().optional().describe(`Google Fonts family name (default: ${DEFAULT_FONT_FAMILY})`),
          fontFile: fontFileArg,
          chars: z
            .string()
            .default(DEFAULT_CHARS)
            .describe("Characters to sweep (default: the generator's default set)")
            .meta({ flags: 'c' }),
          tolerance: z
            .number()
            .default(2)
            .describe('Font units a pen may miss the ink by and still count as painting it')
            .meta({ flags: 't' }),
          worst: z.number().default(10).describe('How many of the worst glyphs to list'),
          referenceFile: referenceFileArg,
          json: z.string().optional().describe('Write the full per-glyph report to this JSON file').meta({ flags: 'j' }),
          force: z.boolean().default(false).describe('Re-download font even if cached').meta({ flags: 'f' }),
        }),
        { positional: ['family'] },
      )
      .action(async (args, ctx) => {
        const progress = ctx.context.progress;
        const { chars, tolerance, worst, json } = args;

        progress?.update(args.fontFile ? `Reading font "${args.fontFile}"...` : 'Downloading font...');
        const { family, fontBuffer, extraFontBuffers } = await resolveFont(args, chars, DEFAULT_FONT_FAMILY);
        const fontInfo = await parseFont(fontBuffer, extraFontBuffers, family);

        const geometryOptions = pickGeometryOptions(args);
        if (geometryOptions.extraction === 'partition' && geometryOptions.medialMethod === 'straight-skeleton')
          await initStraightSkeleton();
        const providers = await referenceProviders(geometryOptions.hanLocale, geometryOptions.referenceDatasets, args.referenceFile);

        const { summary, glyphs } = await runCoverageReport(fontInfo, chars, providers, {
          geometryOptions,
          tolerance,
          worstN: worst,
          onProgress: (done, total, char) => {
            progress?.update({ message: `Measuring ${char || 'done'} (${done}/${total})`, progress: total > 0 ? done / total : 1 });
          },
        });

        if (json) {
          mkdirSync(dirname(resolve(json)), { recursive: true });
          await Bun.write(json, JSON.stringify({ family, tolerance, geometryOptions, summary, glyphs }, null, 2));
        }

        progress?.succeed(`Measured ${summary.totalGlyphs} glyphs of ${family}`);
        // The table is the output (a returned summary would be printed again, raw).
        console.log(`\n${formatCoverageSummary(summary)}${json ? `\n\nfull report: ${json}` : ''}`);
      }),
  )
  .command('scoreboard', (c) =>
    c
      .extend(padroneProgress(PROGRESS))
      .configure({
        title: 'Score a character set against a committed baseline',
        description:
          'Scores every glyph once through both pipelines — the ink the geometry strokes leave unpainted, and how its strokes were ordered — and compares the run with a baseline file, glyph by glyph. Exits non-zero on a regression; `--update` writes the run as the new baseline. The CI gate over the shipped bundles (`bun --filter tegaki scoreboard`).',
      })
      .arguments(
        geometryOptionsSchema.extend({
          family: z.string().optional().describe(`Google Fonts family name (default: ${DEFAULT_FONT_FAMILY})`),
          fontFile: fontFileArg,
          chars: z
            .string()
            .default(DEFAULT_CHARS)
            .describe("Characters to sweep (default: the generator's default set)")
            .meta({ flags: 'c' }),
          baseline: z.string().describe('Baseline JSON file to compare with (or write, with --update)').meta({ flags: 'b' }),
          update: z.boolean().default(false).describe('Write this run as the baseline instead of comparing with it').meta({ flags: 'u' }),
          referenceFile: referenceFileArg,
          name: z.string().optional().describe("Heading for the comparison (default: the font's family)"),
          summary: z.string().optional().describe('Append the Markdown comparison to this file (default: $GITHUB_STEP_SUMMARY when set)'),
          force: z.boolean().default(false).describe('Re-download font even if cached').meta({ flags: 'f' }),
        }),
        { positional: ['family'] },
      )
      .action(async (args, ctx) => {
        const progress = ctx.context.progress;
        const { chars, baseline, update } = args;
        if (!update && !existsSync(baseline)) throw new Error(`No baseline at ${baseline}; run with --update to write one`);

        progress?.update(args.fontFile ? `Reading font "${args.fontFile}"...` : 'Downloading font...');
        const { family, fontBuffer, extraFontBuffers } = await resolveFont(args, chars, DEFAULT_FONT_FAMILY);
        const fontInfo = await parseFont(fontBuffer, extraFontBuffers, family);

        const geometryOptions = pickGeometryOptions(args);
        await initStraightSkeleton();
        const board = await runScoreboard(
          fontInfo,
          family,
          chars,
          await referenceProviders(geometryOptions.hanLocale, geometryOptions.referenceDatasets, args.referenceFile),
          {
            geometryOptions,
            onProgress: (done, total, char) => {
              progress?.update({ message: `Scoring ${char || 'done'} (${done}/${total})`, progress: total > 0 ? done / total : 1 });
            },
          },
        );

        if (update) {
          mkdirSync(dirname(resolve(baseline)), { recursive: true });
          await Bun.write(baseline, serializeScoreboard(board));
          progress?.succeed(`Wrote the baseline for ${Object.keys(board.glyphs).length} glyphs of ${family} to ${baseline}`);
          return;
        }

        const comparison = compareScoreboards(parseScoreboard(await Bun.file(baseline).text()), board);
        const report = formatScoreboardComparison(args.name ?? family, comparison);
        const summaryFile = args.summary ?? process.env.GITHUB_STEP_SUMMARY;
        if (summaryFile) appendFileSync(summaryFile, `${report}\n\n`);
        progress?.succeed(`Scored ${Object.keys(board.glyphs).length} glyphs of ${family}`);
        console.log(`\n${report}`);
        if (comparison.regressions.length > 0) {
          throw new Error(
            `${comparison.regressions.length} scoreboard regression(s) against ${baseline}. If they are intended, rerun with --update and commit the baseline.`,
          );
        }
      }),
  );

if (import.meta.main) await tegakiProgram.cli().drain();
