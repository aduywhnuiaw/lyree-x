// Bundled lyric fonts (all OFL-1.1, Cyrillic + Latin subsets).
// IBM Plex Sans / Mono and Unbounded are the core set; Oswald, Caveat and
// Playfair Display come from the content starter set in DESIGN.md.
//
// The actual @font-face declarations live in src/styles/fonts.css: only the
// weights listed in BUILT_IN_FONTS (fonts.ts), woff2-only, Cyrillic + Latin
// subsets with explicit unicode-range. Keeping this import here guarantees
// that importing fonts.ts (the initial preview path) registers the faces in
// the entry CSS; scripts/check-font-assets.mjs guards the built output.
import "../../styles/fonts.css";
