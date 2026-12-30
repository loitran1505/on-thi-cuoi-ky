/* ============================================================================
   Academic Content Renderer
   Collision-free pipeline:
     1. Extract fenced code blocks (```lang ... ```) -> Highlight.js or escaped
     2. Extract inline code (`...`)
     3. Extract display LaTeX ($$...$$, \[...\]) & inline LaTeX ($...$, \(...\))
        -> KaTeX if loaded, clean math fallback if completely offline
     4. Escape raw <, >, & in remaining prose (preserving blockquote '>' starts)
        so CS terms like vector<int> or a < b never vanish and XSS is impossible
     5. Parse Markdown via marked.js if loaded, or built-in offline fallback
     6. Restore math & code placeholders via function replacers (safe for '$&')
   ============================================================================ */
(function (global) {
  "use strict";

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function escapeProseKeepBlockquotes(str) {
    return str
      .split("\n")
      .map(function (line) {
        const m = line.match(/^(\s{0,3}(?:>\s?)+)(.*)$/);
        if (m) {
          return (
            m[1] +
            m[2].replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
          );
        }
        return line.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      })
      .join("\n");
  }

  function renderCodeBlock(code, lang) {
    const cleanLang = (lang || "").trim().toLowerCase();
    const displayLang = cleanLang || "code";
    let highlightedHtml = "";

    if (global.hljs && typeof global.hljs.highlight === "function") {
      try {
        if (cleanLang && global.hljs.getLanguage && global.hljs.getLanguage(cleanLang)) {
          highlightedHtml = global.hljs.highlight(code, { language: cleanLang }).value;
        } else if (typeof global.hljs.highlightAuto === "function") {
          highlightedHtml = global.hljs.highlightAuto(code).value;
        }
      } catch (_) {
        highlightedHtml = "";
      }
    }

    if (!highlightedHtml) {
      highlightedHtml = escapeHtml(code);
    }

    const encodedCopy = encodeURIComponent(code);
    return (
      '<div class="code-block-wrap">' +
        '<div class="code-block-header">' +
          '<span class="code-lang-label">' + escapeHtml(displayLang) + '</span>' +
          '<button type="button" class="code-copy-btn" data-copy-code="' + encodedCopy + '">Sao chép</button>' +
        '</div>' +
        '<pre><code class="hljs' + (cleanLang ? " language-" + escapeHtml(cleanLang) : "") + '">' +
          highlightedHtml +
        '</code></pre>' +
      '</div>'
    );
  }

  function renderMath(tex, displayMode) {
    const trimmed = tex.trim();
    if (!trimmed) return "";

    if (global.katex && typeof global.katex.renderToString === "function") {
      try {
        const rendered = global.katex.renderToString(trimmed, {
          displayMode: Boolean(displayMode),
          throwOnError: false,
          strict: false,
          trust: false
        });
        return displayMode
          ? '<div class="katex-display-wrap">' + rendered + "</div>"
          : rendered;
      } catch (_) {
        // fall through to clean fallback
      }
    }

    return displayMode
      ? '<div class="math-fallback display">' + escapeHtml(trimmed) + "</div>"
      : '<span class="math-fallback">' + escapeHtml(trimmed) + "</span>";
  }

  /* Lightweight offline Markdown parser (used only if marked CDN unavailable) */
  function formatInlineMdFallback(text) {
    return text
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/__([^_]+)__/g, "<strong>$1</strong>")
      .replace(/\*([^*\n]+)\*/g, "<em>$1</em>")
      .replace(/_([^_\n]+)_/g, "<em>$1</em>")
      .replace(/~~([^~]+)~~/g, "<del>$1</del>");
  }

  function parseMarkdownFallback(src, inlineOnly) {
    if (inlineOnly) {
      return formatInlineMdFallback(src).replace(/\n/g, "<br>");
    }

    const lines = src.split("\n");
    const out = [];
    let inUl = false;
    let inOl = false;
    let inBlockquote = false;
    let paraLines = [];

    function flushPara() {
      if (paraLines.length > 0) {
        out.push("<p>" + paraLines.map(formatInlineMdFallback).join("<br>") + "</p>");
        paraLines = [];
      }
    }
    function closeLists() {
      if (inUl) { out.push("</ul>"); inUl = false; }
      if (inOl) { out.push("</ol>"); inOl = false; }
    }
    function closeQuote() {
      if (inBlockquote) { out.push("</blockquote>"); inBlockquote = false; }
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        flushPara();
        closeLists();
        closeQuote();
        continue;
      }

      // Placeholder block token on its own line
      if (/^%%ACADTOK\d+%%$/.test(trimmed)) {
        flushPara();
        closeLists();
        closeQuote();
        out.push(trimmed);
        continue;
      }

      if (/^---+$/.test(trimmed) || /^\*\*\*+$/.test(trimmed)) {
        flushPara();
        closeLists();
        closeQuote();
        out.push("<hr>");
        continue;
      }

      const hMatch = line.match(/^(#{1,4})\s+(.*)$/);
      if (hMatch) {
        flushPara();
        closeLists();
        closeQuote();
        const lvl = hMatch[1].length;
        out.push("<h" + (lvl + 1) + ">" + formatInlineMdFallback(hMatch[2]) + "</h" + (lvl + 1) + ">");
        continue;
      }

      const qMatch = line.match(/^\s*>\s?(.*)$/);
      if (qMatch) {
        flushPara();
        closeLists();
        if (!inBlockquote) {
          out.push("<blockquote>");
          inBlockquote = true;
        }
        out.push("<p>" + formatInlineMdFallback(qMatch[1]) + "</p>");
        continue;
      } else {
        closeQuote();
      }

      const ulMatch = line.match(/^\s*[-*+]\s+(.*)$/);
      if (ulMatch) {
        flushPara();
        if (inOl) { out.push("</ol>"); inOl = false; }
        if (!inUl) { out.push("<ul>"); inUl = true; }
        out.push("<li>" + formatInlineMdFallback(ulMatch[1]) + "</li>");
        continue;
      }

      const olMatch = line.match(/^\s*\d+[.)]\s+(.*)$/);
      if (olMatch) {
        flushPara();
        if (inUl) { out.push("</ul>"); inUl = false; }
        if (!inOl) { out.push("<ol>"); inOl = true; }
        out.push("<li>" + formatInlineMdFallback(olMatch[1]) + "</li>");
        continue;
      }

      closeLists();
      paraLines.push(line);
    }

    flushPara();
    closeLists();
    closeQuote();
    return out.join("\n");
  }

  function processText(rawText, inlineOnly) {
    if (rawText === null || rawText === undefined) return "";
    let text = String(rawText).replace(/\r\n/g, "\n");
    if (!text.trim()) return "";

    const tokens = [];
    function stash(html) {
      const key = "%%ACADTOK" + tokens.length + "%%";
      tokens.push({ key: key, html: html });
      return key;
    }

    // 1. Fenced code blocks: ```lang\n...\n```
    text = text.replace(/```([a-zA-Z0-9_+#.-]*)\n([\s\S]*?)```/g, function (_, lang, code) {
      const cleanCode = code.replace(/\n$/, "");
      return "\n\n" + stash(renderCodeBlock(cleanCode, lang)) + "\n\n";
    });

    // 2. Inline code: `...`
    text = text.replace(/`([^`\n]+)`/g, function (_, code) {
      return stash('<code class="inline-code">' + escapeHtml(code) + "</code>");
    });

    // 3. Display LaTeX: $$...$$ and \[...\]
    text = text.replace(/\$\$([\s\S]+?)\$\$/g, function (_, tex) {
      const block = renderMath(tex, true);
      return inlineOnly ? stash(block) : "\n\n" + stash(block) + "\n\n";
    });
    text = text.replace(/\\\[([\s\S]+?)\\\]/g, function (_, tex) {
      const block = renderMath(tex, true);
      return inlineOnly ? stash(block) : "\n\n" + stash(block) + "\n\n";
    });

    // 4. Inline LaTeX: \(...\) and $...$ (avoid matching currency like "$100 và $200")
    text = text.replace(/\\\(([\s\S]+?)\\\)/g, function (_, tex) {
      return stash(renderMath(tex, false));
    });
    text = text.replace(/\$([^\s$](?:[^$]*?[^\s$])?)\$/g, function (match, tex) {
      // Skip if it looks like a plain price number followed by space/text inside
      if (/^\d+(?:[.,]\d+)?\s+[A-Za-zÀ-ỹ]/.test(tex)) {
        return match;
      }
      return stash(renderMath(tex, false));
    });

    // 5. Escape raw HTML in prose (preserving blockquote markers)
    const escaped = inlineOnly
      ? text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      : escapeProseKeepBlockquotes(text);

    // 6. Render Markdown
    let html = "";
    if (global.marked && typeof global.marked.parse === "function") {
      try {
        const opts = { breaks: true, gfm: true };
        if (inlineOnly && typeof global.marked.parseInline === "function") {
          html = global.marked.parseInline(escaped, opts);
        } else {
          html = global.marked.parse(escaped, opts);
        }
      } catch (_) {
        html = parseMarkdownFallback(escaped, inlineOnly);
      }
    } else {
      html = parseMarkdownFallback(escaped, inlineOnly);
    }

    // 7. Restore placeholders in reverse order safely (no regex $& expansion)
    for (let i = tokens.length - 1; i >= 0; i--) {
      const t = tokens[i];
      html = html.split("<p>" + t.key + "</p>").join(t.html);
      html = html.split(t.key).join(t.html);
    }

    return html;
  }

  /* Global copy-code handler */
  function copyTextFallback(str) {
    const ta = document.createElement("textarea");
    ta.value = str;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try {
      document.execCommand("copy");
    } catch (_) {
      // ignore
    }
    document.body.removeChild(ta);
  }

  document.addEventListener("click", function (e) {
    const btn = e.target && e.target.closest ? e.target.closest(".code-copy-btn") : null;
    if (!btn) return;
    const encoded = btn.getAttribute("data-copy-code") || "";
    let decoded = "";
    try {
      decoded = decodeURIComponent(encoded);
    } catch (_) {
      decoded = encoded;
    }

    function markCopied() {
      const orig = btn.textContent;
      btn.textContent = "Đã chép!";
      setTimeout(function () {
        btn.textContent = orig;
      }, 1400);
    }

    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      navigator.clipboard.writeText(decoded).then(markCopied).catch(function () {
        copyTextFallback(decoded);
        markCopied();
      });
    } else {
      copyTextFallback(decoded);
      markCopied();
    }
  });

  global.AcademicRenderer = {
    render: function (text) {
      return processText(text, false);
    },
    renderInline: function (text) {
      return processText(text, true);
    },
    escapeHtml: escapeHtml
  };
})(window);
