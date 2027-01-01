---
packages:
  tegaki: patch
---

## Reduce the download size of bundled fonts

The bundled fonts store differences between successive stroke points and nib stamps as integers. Each font restores the original coordinates on import. Existing imports and glyph data keep the same API.
