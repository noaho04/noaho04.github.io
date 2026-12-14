# homepage

noaho's homepage. Static HTML/CSS with a Vite + TypeScript ASCII Game of Life background and Markdown-compiled posts.

```sh
npm install
npm run dev        # http://localhost:10000
npm run build      # outputs static files to dist/
npm run preview    # preview dist/ on http://localhost:10000
npm run typecheck
```

## Writing posts

Add either `posts/<slug>.md` or `posts/<slug>/index.md` (use a folder when co-locating images):

````md
---
title: My Post Title
date: 2026-12-15
description: Optional summary
draft: false
---

Inline math like $x^2 + y^2 = r^2$, or display math:

$$
\mathbf{x}_k = \mathbf{F}_k \mathbf{x}_{k-1} + \mathbf{w}_k
$$

```python
def hello():
    print("syntax highlighted at build time")
```

![Caption for a co-located image](./figure.png)
````

- `/posts/` and `/posts/<slug>/` are compiled automatically in both `npm run dev` (with live reload) and `npm run build` (pure static HTML, zero client JS).
- Posts with `draft: true` appear in `npm run dev` with a `(draft)` label and are excluded from `npm run build`.

## Layout

| Path | What |
| --- | --- |
| `index.html` | Homepage markup, metadata, favicons |
| `posts/` | Markdown posts (`<slug>.md` or `<slug>/index.md` + co-located images) |
| `src/style.css` | Font, theme variables (`:root`), homepage & posts index styles |
| `src/post.css` | Post prose, code block highlighting, KaTeX, and figure styles |
| `src/bg.ts` | ASCII Game of Life canvas behind the homepage (press to spawn); tuning constants at the top |
| `src/assets/` | SVG icons |
| `public/` | Iosevka Term fonts, favicons |
| `vite.config.js` | Markdown -> HTML compiler (Marked + KaTeX + highlight.js) and Vite plugin |

The theme lives in `:root` in `src/style.css`; `src/bg.ts` reads those variables,
so colors and sizes are changed there.
