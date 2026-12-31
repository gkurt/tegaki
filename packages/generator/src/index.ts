export {
  ARABIC_CHARS,
  BENGALI_CHARS,
  CHARSET_PRESETS,
  DEVANAGARI_CHARS,
  HEBREW_CHARS,
  JAPANESE_CHARS,
  KOREAN_CHARS,
  LATIN_EXTENDED_CHARS,
  SIMPLIFIED_CHINESE_CHARS,
} from './charsets.ts';
export {
  type CoverageSummary,
  formatCoverageSummary,
  type GlyphCoverageReport,
  type InkBitmap,
  runCoverageReport,
  summarizeCoverageReports,
  unpaintedShare,
} from './commands/coverage-report.ts';
export {
  type BundleFile,
  combineWeightBundles,
  DEFAULT_OPTIONS,
  type ExtractBundleInput,
  extractTegakiBundle,
  generateArgsSchema,
  type ParsedFontInfo,
  type PipelineOptions,
  type PipelineResult,
  parseFont,
  processGlyph,
  processGlyphById,
  processGlyphGeometry,
  processGlyphGeometryById,
  type TegakiBundleOutput,
  toCompactStroke,
  type VariantComponent,
  type VariantLetter,
} from './commands/generate.ts';
export {
  compareScoreboards,
  DEFAULT_SCOREBOARD_THRESHOLDS,
  formatScoreboardComparison,
  parseScoreboard,
  runScoreboard,
  type Scoreboard,
  type ScoreboardComparison,
  type ScoreboardGlyph,
  type ScoreboardSummary,
  type ScoreboardThresholds,
  serializeScoreboard,
  summarizeScoreboard,
} from './commands/scoreboard.ts';
export {
  formatStrokeOrderSummary,
  type GlyphStrokeOrderReport,
  runStrokeOrderReport,
  type StrokeOrderSummary,
  summarizeStrokeOrderReports,
} from './commands/stroke-order-report.ts';
export { DEFAULT_CHARS, EXAMPLE_FONTS, type SkeletonMethod } from './constants.ts';
export { enumerateVariantGlyphIds, type VariantGlyph } from './font/enumerate-variants.ts';
export {
  buildGsubGraph,
  type FindExamplesOptions,
  type FormExample,
  findFormExamples,
  type GlyphForm,
  type GlyphFormKind,
  type GsubGraph,
  glyphFormsOf,
  type ShapeFn,
} from './font/glyph-forms.ts';
export { createHbShaper, type HbShaper, type ShapedGlyph } from './font/hb-shaper.ts';
export { enumerateFontChars } from './font/parse.ts';
export {
  buildProgressFont,
  PROGRESS_AXIS_TAG,
  type ProgressFont,
  type ProgressFontInput,
  progressAt,
  progressDuration,
  readSourceFont,
} from './font/progress-font.ts';
export { subsetUnicodeRanges } from './font/unicode-range.ts';
export { initStraightSkeleton, isStraightSkeletonReady } from './geometry/face-straight-skeleton.ts';
export { findHeadlines, isHeadlineScriptChar } from './geometry/ordering.ts';
export type { GeometryPipelineInput, LigatureComponent } from './geometry/pipeline.ts';
export {
  type AxisEnd,
  type AxisPoint,
  type Contour,
  type Corner,
  type Cut,
  DEFAULT_GEOMETRY_OPTIONS,
  type Face,
  type GeometryOptions,
  type GeometryPipelineResult,
  type GeoStroke,
  type JunctionInfo,
  type SegmentInfo,
} from './geometry/types.ts';
export { type GeometryStage, renderGeometryStage } from './geometry/visualize.ts';
export { glyphToAnimatedSVG } from './processing/animated-svg.ts';
export { isRtlChar, isRtlCodepoint } from './processing/rtl.ts';
export { renderStage, STROKE_COLORS, type VisualizationStage } from './processing/visualize.ts';
export {
  DEFAULT_STROKE_FONT_OPTIONS,
  parseStrokeFont,
  type StrokeFontInfo,
  strokeFontBundle,
  strokeFontChars,
  strokeFontGlyphData,
  synthesizeStrokeFontFile,
} from './stroke-font/bundle.ts';
export { drawnStrokeFont, parseJhfFont, parseStrokeFontFile, parseSvgFont } from './stroke-font/parse.ts';
export type { StrokeFont, StrokeFontGlyph, StrokeFontOptions } from './stroke-font/types.ts';
export {
  DEFAULT_REFERENCE_DATASETS,
  isReferenceDatasetId,
  REFERENCE_DATASET_IDS,
  REFERENCE_DATASETS,
  type ReferenceDataset,
  type ReferenceDatasetId,
} from './stroke-order/datasets.ts';
export {
  createDrawnDataset,
  createDrawnDatasetProvider,
  DRAWN_DATASET_FORMAT,
  DRAWN_UNITS_PER_EM,
  type DrawnDataset,
  parseDrawnDataset,
} from './stroke-order/drawn.ts';
export { createHangulProvider, decomposeHangul, HANGUL_LICENSE } from './stroke-order/hangul.ts';
export {
  createHersheyGreekProvider,
  createHersheyProvider,
  createHersheySimplexProvider,
  HERSHEY_LICENSE,
} from './stroke-order/hershey.ts';
export {
  createKanjiVGProvider,
  KANJIVG_LICENSE,
  KANJIVG_RELEASE,
  kanjiVGFilename,
  kanjiVGUrl,
  parseKanjiVGSvg,
} from './stroke-order/kanjivg.ts';
export {
  createMakeMeAHanziProvider,
  HANZI_WRITER_DATA_VERSION,
  MAKEMEAHANZI_LICENSE,
  makeMeAHanziUrl,
  parseMakeMeAHanziJson,
} from './stroke-order/makemeahanzi.ts';
export { matchStrokes, type StrokeMatchPair, type StrokeMatchResult } from './stroke-order/match.ts';
export {
  collectReferences,
  createReferenceSet,
  firstMatchProvider,
  type HanReferenceProviders,
} from './stroke-order/providers.ts';
export { referenceBBox, registerReference } from './stroke-order/register.ts';
export type {
  ReferenceGlyph,
  ReferenceStroke,
  ReferenceTransform,
  RegisteredReference,
  StrokeOrderProvider,
} from './stroke-order/types.ts';
