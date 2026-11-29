// LaTeX math (KaTeX) and Mermaid diagrams for the blog articles.
//
// Shared by the two ways the blog is served:
//   - in the browser (llrblog.vercel.app): article.js converts the markdown
//     with llrRich.markdownToHtml(), then calls llrRich.render() which loads
//     KaTeX / Mermaid from the CDN, only on pages that use them
//   - at build time (leonllr.ch/blog, .github/scripts/build-blog.mjs in the
//     website repo): the same markdownToHtml() runs in Node with KaTeX, so the
//     math is already HTML; render() only has the Mermaid diagrams left to draw
//
// Markdown syntax:
//   $$ ... $$  or  \[ ... \]     display math (own block when alone in a paragraph)
//   $ ... $    or  \( ... \)     inline math
//   \$                           a literal dollar sign
//   ```mermaid ... ```           Mermaid diagram
// An inline $...$ needs no space just inside the dollars and no digit right
// after the closing one, so "50$ ... 45$" or "$4016" stay plain text.
// Nothing inside `code` or fenced code blocks is touched.
(function (root, factory) {
   if (typeof module === "object" && module.exports) module.exports = factory();
   else root.llrRich = factory();
})(typeof self !== "undefined" ? self : this, function () {
   "use strict";

   // Keep in sync with the katex version in the website repo's .github/scripts/package.json
   const KATEX_VERSION = "0.16.47";
   const KATEX_CDN = `https://cdn.jsdelivr.net/npm/katex@${KATEX_VERSION}/dist`;
   const KATEX_CSS = `${KATEX_CDN}/katex.min.css`;
   const KATEX_JS = `${KATEX_CDN}/katex.min.js`;
   const MERMAID_JS = "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs";
   const KATEX_OPTIONS = { throwOnError: false, output: "htmlAndMathml" };

   const escapeHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/["]/g, "&quot;"); // ["] not a bare quote: rewrite-image-links.sh would prefix it

   // Splits markdown into prose and code (fenced blocks, `inline spans`),
   // so math is only looked for in prose.
   function splitCode(md) {
      const out = [];
      const push = (code, text) => text && out.push({ code, text });
      const inline = (text) => {
         let pos = 0;
         // `code` spans (not across a blank line)
         for (const m of text.matchAll(/(`+)(?:(?!\n[ \t]*\n)[\s\S])*?[^`]\1(?!`)/g)) {
            push(false, text.slice(pos, m.index));
            push(true, m[0]);
            pos = m.index + m[0].length;
         }
         push(false, text.slice(pos));
      };
      let pos = 0;
      // fenced blocks: ``` or ~~~ up to the same fence, or to the end when unclosed
      for (const m of md.matchAll(/^ {0,3}((`|~)\2{2,})[^\n]*(?:[\s\S]*?\n {0,3}\1\2*[ \t]*(?=\n|$(?![\s\S]))|[\s\S]*)/gm)) {
         inline(md.slice(pos, m.index));
         push(true, m[0]);
         pos = m.index + m[0].length;
      }
      inline(md.slice(pos));
      return out;
   }

   const MATH = new RegExp([
      String.raw`\\\$`,                                   // \$ literal dollar
      String.raw`\$\$([\s\S]+?)\$\$`,                      // $$ display $$
      String.raw`\\\[([\s\S]+?)\\\]`,                      // \[ display \]
      String.raw`\\\(([\s\S]+?)\\\)`,                      // \( inline \)
      // $inline$: no space inside the dollars, no blank line, no digit after
      String.raw`(?<![\w$\\])\$(?=[^\s$])((?:\\.|[^$\\\n]|\n(?![ \t]*\n))+?)(?<=[^\s\\])\$(?![\d$])`,
   ].join("|"), "g");

   // Markdown -> HTML with the converter given (a showdown.Converter), math
   // and Mermaid blocks included. `renderMath(tex, displayMode)` (optional)
   // returns the HTML of a formula: used at build time to pre-render with
   // KaTeX; without it the formulas are left for render() in the browser.
   function markdownToHtml(converter, md, { renderMath } = {}) {
      const formulas = [];
      const text = splitCode(String(md).replace(/\r\n?/g, "\n")).map(({ code, text }) => code ? text :
         text.replace(MATH, (all, d1, d2, i1, i2) => {
            if (all === "\\$") return "$";
            const display = d1 !== undefined || d2 !== undefined;
            formulas.push({ display, tex: (d1 ?? d2 ?? i1 ?? i2).trim() });
            return `LLRMATH${formulas.length - 1}X`;
         })).join("");

      // `block`: the formula fills its own paragraph (a <div> there, a <span> inside text)
      const mathHtml = ({ display, tex }, block = false) => {
         const tag = block ? "div" : "span";
         const cls = `math ${display ? "math-display" : "math-inline"}`;
         if (renderMath) return `<${tag} class="${cls} math-rendered">${renderMath(tex, display)}</${tag}>`;
         return `<${tag} class="${cls}">${escapeHtml(tex)}</${tag}>`;
      };

      return converter.makeHtml(text)
         // a display formula alone in its paragraph replaces the paragraph
         .replace(/<p>LLRMATH(\d+)X<\/p>/g, (all, i) => formulas[i].display ? mathHtml(formulas[i], true) : all)
         .replace(/LLRMATH(\d+)X/g, (all, i) => formulas[i] ? mathHtml(formulas[i]) : all)
         // ```mermaid fenced blocks -> <pre class="mermaid"> (what Mermaid looks for)
         .replace(/<pre><code class="(?:[^"]*\s)?(?:language-)?mermaid(?:\s[^"]*)?">([\s\S]*?)<\/code><\/pre>/g,
            '<pre class="mermaid">$1</pre>');
   }

   const hasMath = (html) => /class="math /.test(html);
   const hasMermaid = (html) => /<pre class="mermaid">/.test(html);

   // ---- browser side ----
   const loaded = {};
   function loadOnce(url, make) {
      return loaded[url] ??= new Promise((resolve, reject) => {
         const el = make(url);
         el.addEventListener("load", resolve);
         el.addEventListener("error", () => reject(new Error(`cannot load ${url}`)));
         document.head.appendChild(el);
      });
   }
   const loadCss = (url) => document.querySelector(`link[href="${url}"]`) ? Promise.resolve()
      : loadOnce(url, (href) => Object.assign(document.createElement("link"), { rel: "stylesheet", href }));
   const loadScript = (url) => loadOnce(url, (src) => Object.assign(document.createElement("script"), { src }));

   async function renderMathIn(container) {
      const els = [...container.querySelectorAll(".math")];
      if (!els.length) return;
      const pending = els.filter((el) => !el.classList.contains("math-rendered"));
      await loadCss(KATEX_CSS);
      if (!pending.length) return;
      if (typeof katex === "undefined") await loadScript(KATEX_JS);
      for (const el of pending) {
         katex.render(el.textContent, el, { ...KATEX_OPTIONS, displayMode: el.classList.contains("math-display") });
         el.classList.add("math-rendered");
      }
   }

   async function renderMermaidIn(container) {
      const nodes = [...container.querySelectorAll("pre.mermaid:not([data-processed])")];
      if (!nodes.length) return;
      const { default: mermaid } = await import(MERMAID_JS);
      if (!renderMermaidIn.ready) {
         const dark = document.body.classList.contains("is-dark");
         mermaid.initialize({ startOnLoad: false, theme: dark ? "dark" : "default", securityLevel: "strict" });
         renderMermaidIn.ready = true;
      }
      await mermaid.run({ nodes });
   }

   // Typesets the math and draws the diagrams found in `container`.
   function render(container = document) {
      return Promise.all([renderMathIn(container), renderMermaidIn(container)].map((p) => p.catch(console.error)));
   }

   // Pre-rendered pages (leonllr.ch) already hold the article HTML.
   if (typeof document !== "undefined") {
      const run = () => document.querySelector("#article-markdown") && render(document.querySelector("#article-markdown"));
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run);
      else run();
   }

   return { markdownToHtml, render, hasMath, hasMermaid, KATEX_CSS, KATEX_OPTIONS, KATEX_VERSION };
});
