# homepage

noaho's homepage. Next.js, with a terminal look built on parts of
[SRCL](https://github.com/internet-development/www-sacred) (sacred.computer).

```sh
npm install
npm run dev        # http://localhost:10000
npm run build
npm run typecheck
```

## Layout

| Path | What |
| --- | --- |
| `app/layout.tsx` | Root layout: global CSS, title, icons |
| `app/globals.css` | Font, theme variables (colors, `--font-size`), base styles |
| `app/page.tsx` | The homepage |
| `app/page.module.css` | Homepage layout |
| `components/Card.tsx` | Titled box (from SRCL) |
| `components/ASCIIBackground.tsx` | Interactive ASCII canvas behind the page; tuning constants at the top |
| `public/` | Iosevka Term fonts, favicons |

The theme lives in `:root` in `app/globals.css`; components read those variables,
so colors and sizes are changed there.

## License

Components adapted from SRCL are MIT licensed. See `LICENSE.md`.
