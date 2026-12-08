// SPDX-License-Identifier: GPL-3.0-only
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

function assertSafeKey(key: string, lineNo: number): void {
  if (FORBIDDEN_KEYS.has(key)) {
    throw new Error(`Forbidden prototype key '${key}' at frontmatter line ${lineNo}`);
  }
}

function makeSafeRecord(): Record<string, unknown> {
  const obj: Record<string, unknown> = Object.create(null);
  return obj;
}

function setUniqueKey(
  obj: Record<string, unknown>,
  key: string,
  value: unknown,
  lineNo: number,
): void {
  assertSafeKey(key, lineNo);
  if (Object.hasOwn(obj, key)) {
    throw new Error(`Duplicate YAML key '${key}' at frontmatter line ${lineNo}`);
  }
  obj[key] = value;
}

function isSeqItemText(text: string): boolean {
  return text === "-" || text.startsWith("- ");
}

function stripInlineComment(raw: string): string {
  let quote: '"' | "'" | null = null;
  let escaped = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw.charAt(i);
    if (quote !== null) {
      if (escaped) {
        escaped = false;
      } else if (quote === '"' && ch === "\\") {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "#" && (i === 0 || /\s/.test(raw.charAt(i - 1)))) {
      return raw.slice(0, i).trimEnd();
    }
  }
  return raw.trimEnd();
}

function splitTopLevelCsv(inner: string): string[] {
  const parts: string[] = [];
  let quote: '"' | "'" | null = null;
  let escaped = false;
  let depth = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner.charAt(i);
    if (quote !== null) {
      if (escaped) {
        escaped = false;
      } else if (quote === '"' && ch === "\\") {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "[" || ch === "{") {
      depth += 1;
    } else if (ch === "]" || ch === "}") {
      depth -= 1;
    } else if (ch === "," && depth === 0) {
      parts.push(inner.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = inner.slice(start).trim();
  if (tail.length > 0) {
    parts.push(tail);
  }
  return parts;
}

function findUnquotedColon(text: string): number {
  let quote: '"' | "'" | null = null;
  let escaped = false;
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charAt(i);
    if (quote !== null) {
      if (escaped) {
        escaped = false;
      } else if (quote === '"' && ch === "\\") {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "[" || ch === "{") {
      depth += 1;
    } else if (ch === "]" || ch === "}") {
      depth -= 1;
    } else if (ch === ":" && depth === 0) {
      const next = text.charAt(i + 1);
      if (next === "" || next === " " || next === "\t") {
        return i;
      }
    }
  }
  return -1;
}

function parseScalarOrInline(raw: string, lineNo: number): unknown {
  const trimmed = stripInlineComment(raw).trim();
  if (trimmed.length === 0) {
    return "";
  }
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    const parsed: unknown = JSON.parse(trimmed);
    return parsed;
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replaceAll("''", "'");
  }
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    const inner = trimmed.slice(1, -1).trim();
    if (inner.length === 0) {
      return [];
    }
    return splitTopLevelCsv(inner).map((part) => parseScalarOrInline(part, lineNo));
  }
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    const inner = trimmed.slice(1, -1).trim();
    const obj = makeSafeRecord();
    if (inner.length === 0) {
      return obj;
    }
    for (const pair of splitTopLevelCsv(inner)) {
      const colon = findUnquotedColon(pair);
      if (colon <= 0) {
        throw new Error(`Invalid inline mapping entry '${pair}' at frontmatter line ${lineNo}`);
      }
      const key = pair.slice(0, colon).trim();
      setUniqueKey(obj, key, parseScalarOrInline(pair.slice(colon + 1), lineNo), lineNo);
    }
    return obj;
  }
  return trimmed;
}

interface RawLine {
  readonly indent: number;
  readonly text: string;
  readonly lineNo: number;
}

function parseBlock(
  lines: readonly RawLine[],
  startIdx: number,
  minIndent: number,
): { readonly value: unknown; readonly nextIdx: number } {
  const first = lines[startIdx];
  if (first === undefined) {
    return { value: makeSafeRecord(), nextIdx: startIdx };
  }
  if (isSeqItemText(first.text)) {
    return parseSequenceBlock(lines, startIdx, first.indent);
  }
  return parseMappingBlock(lines, startIdx, minIndent);
}

function parseSequenceBlock(
  lines: readonly RawLine[],
  startIdx: number,
  seqIndent: number,
): { readonly value: readonly unknown[]; readonly nextIdx: number } {
  const items: unknown[] = [];
  let idx = startIdx;
  while (idx < lines.length) {
    const line = lines[idx];
    if (line === undefined || line.indent < seqIndent) {
      break;
    }
    if (line.indent !== seqIndent || !isSeqItemText(line.text)) {
      break;
    }
    const afterDash = line.text === "-" ? "" : line.text.slice(2).trim();
    if (afterDash.length === 0) {
      const next = lines[idx + 1];
      if (next !== undefined && next.indent > seqIndent) {
        const nested = parseBlock(lines, idx + 1, next.indent);
        items.push(nested.value);
        idx = nested.nextIdx;
      } else {
        items.push("");
        idx += 1;
      }
      continue;
    }
    const colon = findUnquotedColon(afterDash);
    if (colon > 0 && !afterDash.startsWith("{") && !afterDash.startsWith("[")) {
      const obj = makeSafeRecord();
      const firstKey = afterDash.slice(0, colon).trim();
      const firstRest = afterDash.slice(colon + 1).trim();
      const keyIndent = seqIndent + 2;
      if (firstRest.length > 0) {
        setUniqueKey(obj, firstKey, parseScalarOrInline(firstRest, line.lineNo), line.lineNo);
        idx += 1;
      } else {
        const next = lines[idx + 1];
        if (
          next !== undefined &&
          (next.indent > keyIndent || (next.indent >= keyIndent && isSeqItemText(next.text)))
        ) {
          const nested = parseBlock(lines, idx + 1, next.indent);
          setUniqueKey(obj, firstKey, nested.value, line.lineNo);
          idx = nested.nextIdx;
        } else {
          setUniqueKey(obj, firstKey, [], line.lineNo);
          idx += 1;
        }
      }
      while (idx < lines.length) {
        const cont = lines[idx];
        if (cont === undefined || cont.indent <= seqIndent) {
          break;
        }
        const subColon = findUnquotedColon(cont.text);
        if (subColon <= 0) {
          throw new Error(`Invalid nested mapping line at frontmatter line ${cont.lineNo}`);
        }
        const subKey = cont.text.slice(0, subColon).trim();
        const subRest = cont.text.slice(subColon + 1).trim();
        if (subRest.length > 0) {
          setUniqueKey(obj, subKey, parseScalarOrInline(subRest, cont.lineNo), cont.lineNo);
          idx += 1;
        } else {
          const next = lines[idx + 1];
          if (
            next !== undefined &&
            (next.indent > cont.indent || (next.indent >= cont.indent && isSeqItemText(next.text)))
          ) {
            const nested = parseBlock(lines, idx + 1, next.indent);
            setUniqueKey(obj, subKey, nested.value, cont.lineNo);
            idx = nested.nextIdx;
          } else {
            setUniqueKey(obj, subKey, [], cont.lineNo);
            idx += 1;
          }
        }
      }
      items.push(obj);
      continue;
    }
    items.push(parseScalarOrInline(afterDash, line.lineNo));
    idx += 1;
  }
  return { value: items, nextIdx: idx };
}

function parseMappingBlock(
  lines: readonly RawLine[],
  startIdx: number,
  mapIndent: number,
): { readonly value: Record<string, unknown>; readonly nextIdx: number } {
  const out = makeSafeRecord();
  let idx = startIdx;
  while (idx < lines.length) {
    const line = lines[idx];
    if (line === undefined || line.indent < mapIndent) {
      break;
    }
    if (line.indent > mapIndent) {
      throw new Error(`Unexpected indentation at frontmatter line ${line.lineNo}`);
    }
    const colon = findUnquotedColon(line.text);
    if (colon <= 0) {
      throw new Error(`Expected 'key: value' at frontmatter line ${line.lineNo}`);
    }
    const key = line.text.slice(0, colon).trim();
    const rest = line.text.slice(colon + 1).trim();
    if (rest.length > 0) {
      setUniqueKey(out, key, parseScalarOrInline(rest, line.lineNo), line.lineNo);
      idx += 1;
    } else {
      const next = lines[idx + 1];
      if (
        next !== undefined &&
        (next.indent > mapIndent || (next.indent === mapIndent && isSeqItemText(next.text)))
      ) {
        const nested = parseBlock(lines, idx + 1, next.indent);
        setUniqueKey(out, key, nested.value, line.lineNo);
        idx = nested.nextIdx;
      } else {
        setUniqueKey(out, key, makeSafeRecord(), line.lineNo);
        idx += 1;
      }
    }
  }
  return { value: out, nextIdx: idx };
}

export interface ParsedCookbookMarkdown {
  readonly frontmatter: Record<string, unknown>;
  readonly body: string;
}

export function parseCookbookMarkdown(markdown: string): ParsedCookbookMarkdown {
  const clean = markdown.charCodeAt(0) === 0xfeff ? markdown.slice(1) : markdown;
  const normalized = clean.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const allLines = normalized.split("\n");
  if (allLines[0]?.trim() !== "---") {
    throw new Error("Cookbook markdown must start with YAML frontmatter delimiter '---'.");
  }
  let closeIdx = -1;
  for (let i = 1; i < allLines.length; i += 1) {
    if (allLines[i]?.trim() === "---") {
      closeIdx = i;
      break;
    }
  }
  if (closeIdx === -1) {
    throw new Error("Cookbook markdown is missing closing frontmatter delimiter '---'.");
  }

  const parsedLines: RawLine[] = [];
  for (let i = 1; i < closeIdx; i += 1) {
    const raw = allLines[i] ?? "";
    const stripped = stripInlineComment(raw);
    if (stripped.trim().length === 0) {
      continue;
    }
    let indent = 0;
    while (indent < stripped.length && stripped.charAt(indent) === " ") {
      indent += 1;
    }
    if (stripped.charAt(indent) === "\t") {
      throw new Error(`Tabs are forbidden in YAML frontmatter (line ${i + 1}).`);
    }
    parsedLines.push({ indent, text: stripped.slice(indent).trimEnd(), lineNo: i + 1 });
  }

  const { value } = parseMappingBlock(parsedLines, 0, 0);
  const body = allLines
    .slice(closeIdx + 1)
    .join("\n")
    .trim();
  return { frontmatter: value, body };
}
