import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import hljs from 'highlight.js';
import katex from 'katex';
import { Marked } from 'marked';
import { defineConfig } from 'vite';

const POSTS_DIR = resolve('posts');

function escapeHtml(str) {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function parseFrontmatter(raw) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return { data: {}, body: raw };
  const data = {};
  for (const line of match[1].split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (val === 'true') val = true;
    else if (val === 'false') val = false;
    data[key] = val;
  }
  return { data, body: raw.slice(match[0].length) };
}

function normalizeAssetUrl(href) {
  if (!href || /^(?:https?:|data:|mailto:|\/|\.|#)/i.test(href)) return href;
  return `./${href}`;
}

function createMarkdownRenderer() {
  const marked = new Marked({ gfm: true, breaks: false });

  // Block & inline LaTeX rendered at build time with KaTeX (no client JS needed).
  marked.use({
    extensions: [
      {
        name: 'blockMath',
        level: 'block',
        start: (src) => src.indexOf('$$'),
        tokenizer(src) {
          const match = src.match(/^\$\$(?:\r?\n)?([\s\S]+?)(?:\r?\n)?\$\$(?:\r?\n|$)/);
          if (!match) return undefined;
          return { type: 'blockMath', raw: match[0], text: match[1].trim() };
        },
        renderer(token) {
          return katex.renderToString(token.text, { displayMode: true, throwOnError: false });
        },
      },
      {
        name: 'inlineMath',
        level: 'inline',
        start: (src) => src.indexOf('$'),
        tokenizer(src) {
          if (src.startsWith('$$')) return undefined;
          const match = src.match(/^\$([^\s$](?:[^$\n]*?[^\s$])?)\$(?!\d)/);
          if (!match) return undefined;
          return { type: 'inlineMath', raw: match[0], text: match[1] };
        },
        renderer(token) {
          return katex.renderToString(token.text, { displayMode: false, throwOnError: false });
        },
      },
    ],
    renderer: {
      code({ text, lang }) {
        const cleanLang = (lang || '').trim().split(/\s+/)[0];
        const validLang = cleanLang && hljs.getLanguage(cleanLang) ? cleanLang : '';
        const highlighted = validLang ? hljs.highlight(text, { language: validLang }).value : escapeHtml(text);
        const langAttr = validLang ? ` data-lang="${escapeHtml(validLang)}"` : '';
        const langClass = validLang ? ` language-${escapeHtml(validLang)}` : '';
        return `<pre class="codeBlock"${langAttr}><code class="hljs${langClass}">${highlighted}</code></pre>\n`;
      },
      paragraph({ tokens }) {
        // Unwrap standalone images into semantic <figure> elements with optional captions.
        if (tokens.length === 1 && tokens[0].type === 'image') {
          const img = tokens[0];
          const src = escapeHtml(normalizeAssetUrl(img.href));
          const alt = escapeHtml(img.text || '');
          const caption = img.title || img.text;
          const figcaption = caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : '';
          return `<figure class="figure"><img src="${src}" alt="${alt}" loading="lazy" />${figcaption}</figure>\n`;
        }
        return `<p>${this.parser.parseInline(tokens)}</p>\n`;
      },
      image({ href, title, text }) {
        const src = escapeHtml(normalizeAssetUrl(href));
        const alt = escapeHtml(text || '');
        const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
        return `<img src="${src}" alt="${alt}"${titleAttr} loading="lazy" />`;
      },
    },
  });

  return marked;
}

const markdown = createMarkdownRenderer();

// Discover posts from both posts/<slug>.md and posts/<slug>/index.md.
function loadPosts(includeDrafts) {
  if (!existsSync(POSTS_DIR)) return [];
  const posts = [];

  for (const entry of readdirSync(POSTS_DIR, { withFileTypes: true })) {
    let mdPath = null;
    let slug = null;

    if (entry.isFile() && entry.name.endsWith('.md')) {
      slug = entry.name.slice(0, -3);
      mdPath = resolve(POSTS_DIR, entry.name);
    } else if (entry.isDirectory()) {
      const candidate = resolve(POSTS_DIR, entry.name, 'index.md');
      if (existsSync(candidate)) {
        slug = entry.name;
        mdPath = candidate;
      }
    }

    if (!mdPath || !slug) continue;

    const { data, body } = parseFrontmatter(readFileSync(mdPath, 'utf8'));
    const draft = Boolean(data.draft);
    if (draft && !includeDrafts) continue;

    posts.push({
      slug,
      mdPath,
      title: String(data.title || slug.replace(/-/g, ' ')),
      date: data.date ? String(data.date) : '',
      description: data.description ? String(data.description) : '',
      draft,
      html: markdown.parse(body),
    });
  }

  return posts.sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
}

function pageShell({ title, description, extraStyles = '', content }) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(title)}</title>
    <meta name="description" content="${escapeHtml(description)}" />
    <link rel="icon" href="/favicon.ico" sizes="any" />
    <link rel="icon" href="/favicon-32x32.png" sizes="32x32" type="image/png" />
    <link rel="icon" href="/favicon-16x16.png" sizes="16x16" type="image/png" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
    <link rel="preload" href="/fonts/IosevkaTerm-Regular.woff2" as="font" type="font/woff2" crossorigin />
    <link rel="preload" href="/fonts/IosevkaTerm-Bold.woff2" as="font" type="font/woff2" crossorigin />
    <link rel="stylesheet" href="/src/style.css" />${extraStyles}
  </head>
  <body>
    <main class="page">
${content}
    </main>
  </body>
</html>
`;
}

function renderPostsIndex(posts) {
  const list = posts.length
    ? `      <ul class="postList">
${posts
  .map((p) => {
    const date = p.date ? `<time datetime="${escapeHtml(p.date)}">${escapeHtml(p.date)}</time>` : '';
    const draftTag = p.draft ? ' <span class="draftTag">(draft)</span>' : '';
    return `        <li>${date}<a href="/posts/${encodeURIComponent(p.slug)}/">${escapeHtml(p.title)}</a>${draftTag}</li>`;
  })
  .join('\n')}
      </ul>`
    : `      <p class="empty">nothing here yet.</p>`;

  return pageShell({
    title: 'posts — noaho',
    description: "noaho's posts",
    content: `      <header class="pageHeader">
        <a class="back" href="/">&lt;- home</a>
        <h1 class="name">posts</h1>
      </header>
${list}`,
  });
}

function renderPostPage(post) {
  const dateLine = post.date ? `\n        <time class="postDate" datetime="${escapeHtml(post.date)}">${escapeHtml(post.date)}</time>` : '';
  const draftTag = post.draft ? ' <span class="draftTag">(draft)</span>' : '';

  return pageShell({
    title: `${post.title} — noaho`,
    description: post.description || post.title,
    extraStyles: `\n    <link rel="stylesheet" href="/src/post.css" />`,
    content: `      <header class="pageHeader">
        <a class="back" href="/posts/">&lt;- posts</a>
        <h1 class="name">${escapeHtml(post.title)}${draftTag}</h1>${dateLine}
      </header>
      <article class="prose">
${post.html}
      </article>`,
  });
}

function postsPlugin() {
  const virtualPages = new Map();
  let isBuild = false;

  const rebuildVirtualMap = (includeDrafts) => {
    virtualPages.clear();
    const posts = loadPosts(includeDrafts);
    virtualPages.set(resolve(POSTS_DIR, 'index.html'), renderPostsIndex(posts));
    for (const post of posts) {
      virtualPages.set(resolve(POSTS_DIR, post.slug, 'index.html'), renderPostPage(post));
    }
    return posts;
  };

  return {
    name: 'markdown-posts',

    config(_, { command }) {
      isBuild = command === 'build';
      if (!isBuild) return;
      rebuildVirtualMap(false);
      return {
        build: {
          rollupOptions: {
            input: [resolve('index.html'), ...virtualPages.keys()],
          },
        },
      };
    },

    resolveId(id) {
      if (isBuild && virtualPages.has(resolve(id))) {
        return resolve(id);
      }
      return null;
    },

    load(id) {
      if (isBuild && virtualPages.has(id)) {
        return virtualPages.get(id);
      }
      return null;
    },

    configureServer(server) {
      server.watcher.add(POSTS_DIR);
      const reloadIfPost = (file) => {
        if (file.endsWith('.md') && !relative(POSTS_DIR, file).startsWith('..')) {
          server.ws.send({ type: 'full-reload' });
        }
      };
      server.watcher.on('add', reloadIfPost);
      server.watcher.on('change', reloadIfPost);
      server.watcher.on('unlink', reloadIfPost);

      server.middlewares.use(async (req, res, next) => {
        const urlPath = (req.url || '').split('?')[0];

        if (urlPath === '/posts') {
          res.writeHead(302, { Location: '/posts/' });
          res.end();
          return;
        }

        if (urlPath === '/posts/' || urlPath === '/posts/index.html') {
          const html = await server.transformIndexHtml(urlPath, renderPostsIndex(loadPosts(true)));
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(html);
          return;
        }

        const postMatch = urlPath.match(/^\/posts\/([^/]+)(\/?|\/index\.html)$/);
        if (postMatch) {
          const slug = decodeURIComponent(postMatch[1]);
          const post = loadPosts(true).find((p) => p.slug === slug);
          if (post) {
            if (postMatch[2] === '') {
              res.writeHead(302, { Location: `/posts/${encodeURIComponent(slug)}/` });
              res.end();
              return;
            }
            const html = await server.transformIndexHtml(`/posts/${slug}/index.html`, renderPostPage(post));
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.end(html);
            return;
          }
        }

        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [postsPlugin()],
});
