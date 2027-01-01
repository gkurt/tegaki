---
packages:
  tegaki: patch
---

## Smaller fallback font downloads

The ten bundled Google Fonts now use WOFF2 for their full fallback fonts. The primary fonts and glyph data are unchanged. If you link directly to a full `.ttf` file, use the bundle’s `fullFontUrl` instead. Custom asset rules should include `.woff2`.
