// SPDX-License-Identifier: GPL-3.0-only
export function escapeHtml(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw.charAt(i);
    switch (ch) {
      case "&":
        out += "&amp;";
        break;
      case "<":
        out += "&lt;";
        break;
      case ">":
        out += "&gt;";
        break;
      case '"':
        out += "&quot;";
        break;
      case "'":
        out += "&#39;";
        break;
      default:
        out += ch;
        break;
    }
  }
  return out;
}

function hasControlOrWhitespace(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * Strictly permits `http://` and `https://` URLs with no embedded control characters.
 * Rejects `javascript:`, `data:`, `vbscript:`, protocol-relative URLs, and malformed strings.
 */
export function isSafeHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || hasControlOrWhitespace(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Linear O(n) inline Markdown renderer.
 * Every text fragment is HTML-escaped; ZERO raw HTML is ever passed through.
 */
function renderInlineMarkdown(line: string): string {
  const out: string[] = [];
  let i = 0;
  const len = line.length;

  while (i < len) {
    const ch = line.charAt(i);

    // Inline code: `code`
    if (ch === "`") {
      const close = line.indexOf("`", i + 1);
      if (close > i + 1) {
        out.push(`<code>${escapeHtml(line.slice(i + 1, close))}</code>`);
        i = close + 1;
        continue;
      }
    }

    // Bold: **text**
    if (ch === "*" && line.charAt(i + 1) === "*") {
      const close = line.indexOf("**", i + 2);
      if (close > i + 2) {
        out.push(`<strong>${renderInlineMarkdown(line.slice(i + 2, close))}</strong>`);
        i = close + 2;
        continue;
      }
    }

    // Markdown link: [label](url)
    if (ch === "[") {
      const closeBracket = line.indexOf("]", i + 1);
      if (closeBracket > i + 1 && line.charAt(closeBracket + 1) === "(") {
        const closeParen = line.indexOf(")", closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const label = line.slice(i + 1, closeBracket);
          const rawUrl = line.slice(closeBracket + 2, closeParen).trim();
          if (isSafeHttpUrl(rawUrl)) {
            out.push(
              `<a href="${escapeHtml(rawUrl)}" target="_blank" rel="noopener noreferrer nofollow">${escapeHtml(label)}</a>`,
            );
          } else {
            out.push(escapeHtml(label));
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    out.push(escapeHtml(ch));
    i += 1;
  }

  return out.join("");
}

function parseOrderedListItem(trimmed: string): string | null {
  let digits = 0;
  while (digits < trimmed.length && digits < 6) {
    const code = trimmed.charCodeAt(digits);
    if (code < 48 || code > 57) {
      break;
    }
    digits += 1;
  }
  if (digits === 0) {
    return null;
  }
  if (trimmed.charAt(digits) === "." && trimmed.charAt(digits + 1) === " ") {
    return trimmed.slice(digits + 2).trim();
  }
  return null;
}

function parseHeading(trimmed: string): { readonly level: number; readonly text: string } | null {
  let hashes = 0;
  while (hashes < trimmed.length && hashes < 6 && trimmed.charAt(hashes) === "#") {
    hashes += 1;
  }
  if (hashes === 0 || trimmed.charAt(hashes) !== " ") {
    return null;
  }
  const text = trimmed.slice(hashes + 1).trim();
  if (text.length === 0) {
    return null;
  }
  return { level: hashes, text };
}

/**
 * Strictly XSS-safe Markdown-to-HTML renderer for Cookbook entry bodies.
 * Escapes all HTML entities and only allows `http:`/`https:` links.
 */
export function renderSafeMarkdownToHtml(markdown: string): string {
  const normalized = markdown.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const lines = normalized.split("\n");
  const blocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (trimmed.length === 0) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith("```")) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length) {
        const nextLine = lines[i] ?? "";
        if (nextLine.trim().startsWith("```")) {
          i += 1;
          break;
        }
        codeLines.push(nextLine);
        i += 1;
      }
      blocks.push(`<pre class="md-code"><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
      continue;
    }

    // Heading (#..###### mapped to h3..h5 inside cards)
    const heading = parseHeading(trimmed);
    if (heading !== null) {
      const tag = heading.level <= 2 ? "h3" : heading.level === 3 ? "h4" : "h5";
      blocks.push(`<${tag} class="md-heading">${renderInlineMarkdown(heading.text)}</${tag}>`);
      i += 1;
      continue;
    }

    // Unordered list
    if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
      const items: string[] = [];
      while (i < lines.length) {
        const cur = (lines[i] ?? "").trim();
        if (cur.startsWith("- ") || cur.startsWith("* ")) {
          items.push(`<li>${renderInlineMarkdown(cur.slice(2).trim())}</li>`);
          i += 1;
        } else {
          break;
        }
      }
      blocks.push(`<ul class="md-list">${items.join("")}</ul>`);
      continue;
    }

    // Ordered list
    if (parseOrderedListItem(trimmed) !== null) {
      const items: string[] = [];
      while (i < lines.length) {
        const cur = (lines[i] ?? "").trim();
        const itemText = parseOrderedListItem(cur);
        if (itemText !== null) {
          items.push(`<li>${renderInlineMarkdown(itemText)}</li>`);
          i += 1;
        } else {
          break;
        }
      }
      blocks.push(`<ol class="md-list">${items.join("")}</ol>`);
      continue;
    }

    // Paragraph (consecutive non-blank, non-special lines)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = (lines[i] ?? "").trim();
      if (
        cur.length === 0 ||
        cur.startsWith("```") ||
        parseHeading(cur) !== null ||
        cur.startsWith("- ") ||
        cur.startsWith("* ") ||
        parseOrderedListItem(cur) !== null
      ) {
        break;
      }
      paraLines.push(renderInlineMarkdown(cur));
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push(`<p>${paraLines.join("<br>")}</p>`);
    }
  }

  return blocks.join("\n");
}
