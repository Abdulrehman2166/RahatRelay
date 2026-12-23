# Fonts (Tide Ledger web)

This project uses local font files only (no CDN). The app must work with fallbacks when files are missing.

The required `.woff2` files are bundled in this folder (no download needed at runtime). Fallback stacks still work if they are missing. Expected files:

## Fraunces (display/headings)
- `Fraunces-Variable.woff2` (preferred) or `Fraunces-Variable.ttf`
- Source: https://fonts.google.com/specimen/Fraunces

## Bricolage Grotesque (body/UI)
- `BricolageGrotesque-Variable.woff2` (preferred) or `BricolageGrotesque-Variable.ttf`
- Source: https://fonts.google.com/specimen/Bricolage+Grotesque

## Martian Mono (data/logs/coordinates)
- `MartianMono-Variable.woff2` (preferred) or `MartianMono-Variable.ttf`
- Source: https://fonts.google.com/specimen/Martian+Mono

## Noto Nastaliq Urdu (Urdu/RTL)
- `NotoNastaliqUrdu-Regular.woff2` (preferred) or `NotoNastaliqUrdu-Regular.ttf`
- Optional: `NotoNastaliqUrdu-Bold.woff2/.ttf`
- Source: https://fonts.google.com/noto/specimen/Noto+Nastaliq+Urdu

## Notes
- License: OFL (Open Font License) from Google Fonts.
- `@font-face` uses `font-display: swap`.
- Fallback stacks are defined in `web/styles.css`.
- The Style Guide page should show `loaded` or `fallback` per font.
