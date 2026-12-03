# Bundled fonts

These ship with the AddTextDialog so the user can stamp text into a project
without first locating a font on disk.

## DejaVuSans.ttf (filled-outline)

DejaVu Sans is a Vera-derivative font under the
[Bitstream Vera license](https://dejavu-fonts.github.io/License.html) — a
permissive BSD-style license that allows free redistribution and bundling.
Used for Profile / Pocket / Carve / Outline styles.

## osifont-lgpl3fe.ttf (single-line, bundled)

OSIFont is a free ISO 3098 CAD font built from single strokes rather than
filled outlines, so an Engrave op gets exactly one pass per stroke. It is
dual/tri-licensed by its authors; this copy is the
**LGPL-3.0-or-later with GPL font exception** variant, which is compatible
with ivaCAM's GPL-3.0-or-later. See `NOTICE-OSIFont.txt` and
<https://github.com/hikikomori82/osifont>.

The ISO 3098 SVG fonts stay bundled as well (useful for technical drawings
with the classic ISO look), and `is_single_line_font` still auto-detects any
user-supplied single-line TTF (RhSS, your own Hershey port, …).
