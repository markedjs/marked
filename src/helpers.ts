import { other } from './rules.ts';

/**
 * Helpers
 */
const escapeReplacements: { [index: string]: string } = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
const getEscapeReplacement = (ch: string) => escapeReplacements[ch];

export function escapeHtmlEntities(html: string, encode?: boolean) {
  if (encode) {
    if (other.escapeTest.test(html)) {
      return html.replace(other.escapeReplace, getEscapeReplacement);
    }
  } else {
    if (other.escapeTestNoEncode.test(html)) {
      return html.replace(other.escapeReplaceNoEncode, getEscapeReplacement);
    }
  }

  return html;
}

/**
 * Numeric character references are recognized outside code and are equivalent to the
 * character they name. Values that are zero, out of range, or a surrogate become the
 * replacement character.
 */
export function decodeNumericCharacterReferences(text: string) {
  if (!other.numericCharacterReference.test(text)) {
    return text;
  }
  // A decoded character must not join its neighbours into a new reference,
  // so every `&` that is not already one is escaped here.
  return text.replace(other.numericCharacterReferenceOrAmpersand, (ref: string, dec?: string, hex?: string) => {
    if (dec === undefined && hex === undefined) {
      return '&amp;';
    }
    const code = dec === undefined ? Number.parseInt(hex!, 16) : Number.parseInt(dec, 10);
    if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
      return '�';
    }
    return code === 38 ? '&amp;' : String.fromCodePoint(code);
  });
}

export function cleanUrl(href: string) {
  try {
    href = encodeURI(href).replace(other.percentDecode, '%');
  } catch {
    return null;
  }
  return href;
}

export function splitCells(tableRow: string, count?: number) {
  // ensure that every cell-delimiting pipe has a space
  // before it to distinguish it from an escaped pipe
  const row = tableRow.replace(other.findPipe, (match, offset, str) => {
      let escaped = false;
      let curr = offset;
      while (--curr >= 0 && str[curr] === '\\') escaped = !escaped;
      if (escaped) {
        // odd number of slashes means | is escaped
        // so we leave it alone
        return '|';
      } else {
        // add space before unescaped |
        return ' |';
      }
    }),
    cells = row.split(other.splitPipe);
  let i = 0;

  // First/last cell in a row cannot be empty if it has no leading/trailing pipe
  if (!other.tableContent.test(cells[0])) {
    cells.shift();
  }
  if (cells.length > 0 && !other.tableContent.test(cells[cells.length - 1])) {
    cells.pop();
  }

  if (count) {
    if (cells.length > count) {
      cells.splice(count);
    } else {
      while (cells.length < count) cells.push('');
    }
  }

  for (; i < cells.length; i++) {
    // Trim table padding while preserving Unicode whitespace in the cell.
    const cell = cells[i];
    const start = cell.search(other.tableContent);
    if (start === -1) {
      cells[i] = '';
      continue;
    }
    let end = cell.length;
    while (!other.tableContent.test(cell[end - 1])) {
      end--;
    }
    cells[i] = cell.slice(start, end).replace(other.slashPipe, '|');
  }
  return cells;
}

/**
 * Remove trailing 'c's. Equivalent to str.replace(/c*$/, '').
 * /c*$/ is vulnerable to REDOS.
 *
 * @param str
 * @param c
 * @param invert Remove suffix of non-c chars instead. Default falsey.
 */
export function rtrim(str: string, c: string, invert?: boolean) {
  const l = str.length;
  if (l === 0) {
    return '';
  }

  // Length of suffix matching the invert condition.
  let suffLen = 0;

  // Step left until we fail to match the invert condition.
  while (suffLen < l) {
    const currChar = str.charAt(l - suffLen - 1);
    if (currChar === c && !invert) {
      suffLen++;
    } else if (currChar !== c && invert) {
      suffLen++;
    } else {
      break;
    }
  }

  return str.slice(0, l - suffLen);
}

export function trimTrailingBlankLines(str: string) {
  const lines = str.split('\n');
  let end = lines.length - 1;
  while (end >= 0 && other.blankLine.test(lines[end])) {
    end--;
  }
  if (lines.length - end <= 2) {
    // we want to keep single trailing blank lines
    return str;
  }

  return lines.slice(0, end + 1).join('\n');
}

/**
 * Normalizes a link label so definitions and references can be matched.
 * CommonMark asks for a Unicode case fold, which `toLowerCase()` does not
 * reach: `ẞ` lowercases to `ß` and so never meets `SS`. Round-tripping
 * through upper case does, as in commonmark.js; the final `toLowerCase()`
 * keeps the folded label lower case, the form `def.tag` has always used.
 */
export function normalizeLabel(label: string, pedantic = false) {
  // The spec also asks for leading and trailing spaces, tabs and line endings
  // to be stripped, and for internal runs of them to collapse to one space.
  // Modern modes preserve other whitespace as label content.
  // Doing it here keeps every call site in agreement: the definition and the
  // reference have to normalize to the same key.
  // Keep the legacy pedantic whitespace handling unchanged.
  const spaces = pedantic ? other.multipleSpaceGlobal : other.multipleSpaceTabGlobal;
  return label.trim().replace(spaces, ' ').toLowerCase().toUpperCase().toLowerCase();
}

export function findClosingBracket(str: string, b: string) {
  // an opening bracket on its own is still unbalanced, so both have to be absent
  if (str.indexOf(b[0]) === -1 && str.indexOf(b[1]) === -1) {
    return -1;
  }

  let level = 0;
  for (let i = 0; i < str.length; i++) {
    if (str[i] === '\\') {
      i++;
    } else if (str[i] === b[0]) {
      level++;
    } else if (str[i] === b[1]) {
      level--;
      if (level < 0) {
        return i;
      }
    }
  }
  if (level > 0) {
    return -2;
  }

  return -1;
}

interface LastPossibleEmStrongCloserIndex {
  /** Last `*` run that can close emphasis or strong. `-1` if none. */
  '*': number;
  /** Last `_` run that can close emphasis or strong. `-1` if none. */
  _: number;
}

/**
 * Closer hints for one inline `maskedSrc`. Held only while that pass runs.
 */
interface EmStrongDelCloserHintFrame {
  maskedSrc: string;
  lastPossibleEmStrongCloserIndex: LastPossibleEmStrongCloserIndex;
  /** Last `~` run that can close strikethrough. `-1` if none. */
  lastPossibleDelCloserIndex: number;
  /** End index of the most recent `[A-Za-z0-9._+-]+` run that failed GFM email autolink matching. */
  noEmailBefore: number;
}

/**
 * Hint stacks for inline passes currently running. Keyed by the tokenizer
 * instance so parses do not share frames. Nested `inlineTokens` calls push
 * a frame. The entry is removed when the outermost pass ends, so
 * `maskedSrc` is not retained once parsing returns (#4099).
 */
const emStrongDelCloserHintStacks = new WeakMap<object, EmStrongDelCloserHintFrame[]>();

/**
 * Last indexes of `*` / `_` runs that can close emphasis or strong, and of
 * a `~` run that can close strikethrough.
 *
 * A run can close only when it is not preceded by ASCII whitespace or the
 * start of the string. The right-delim regexes accept a closer only in
 * groups 1, 2, 5, and 6, and each of those requires that predecessor. When
 * the opener's window has no such run, the regex scan cannot succeed.
 * Finding one only means "keep looking": CommonMark rules 9–10 and mid-run
 * openers are still applied in the loop (#4099).
 */
function scanLastPossibleEmStrongDelClosers(src: string): EmStrongDelCloserHintFrame {
  const lastPossibleEmStrongCloserIndex: LastPossibleEmStrongCloserIndex = { '*': -1, _: -1 };
  let lastPossibleDelCloserIndex = -1;
  const len = src.length;
  for (let i = 0; i < len; i++) {
    const ch = src[i];
    if (ch !== '*' && ch !== '_' && ch !== '~') {
      continue;
    }
    // A leading run has no predecessor, same as one after a line break.
    const prev = i === 0 ? '\n' : src[i - 1];
    let j = i + 1;
    while (j < len && src[j] === ch) {
      j++;
    }
    if (prev !== ' ' && prev !== '\t' && prev !== '\n' && prev !== '\r' && prev !== '\f') {
      if (ch === '~') {
        lastPossibleDelCloserIndex = i;
      } else {
        lastPossibleEmStrongCloserIndex[ch] = i;
      }
    }
    i = j - 1;
  }
  return {
    maskedSrc: src,
    lastPossibleEmStrongCloserIndex,
    lastPossibleDelCloserIndex,
    noEmailBefore: -1,
  };
}

/**
 * Scan `maskedSrc` once for the last `*` / `_` run that can close emphasis
 * or strong and the last `~` run that can close strikethrough.
 * `endEmStrongDelCloserScan` drops this frame when the inline pass ends.
 */
export function beginEmStrongDelCloserScan(tokenizer: object, maskedSrc: string): void {
  const frame = scanLastPossibleEmStrongDelClosers(maskedSrc);
  const stack = emStrongDelCloserHintStacks.get(tokenizer);
  if (stack) {
    stack.push(frame);
  } else {
    emStrongDelCloserHintStacks.set(tokenizer, [frame]);
  }
}

/**
 * Drop the closer-hint frame for the inline pass that just finished.
 * Removing the last frame drops the tokenizer's `maskedSrc` reference.
 */
export function endEmStrongDelCloserScan(tokenizer: object): void {
  const stack = emStrongDelCloserHintStacks.get(tokenizer);
  if (!stack) {
    return;
  }
  stack.pop();
  if (stack.length === 0) {
    emStrongDelCloserHintStacks.delete(tokenizer);
  }
}

/**
 * Index in `maskedSrc` of the last `*` or `_` run that can close emphasis
 * or strong. Uses the active inline-pass scan when `maskedSrc` is that
 * pass's source; otherwise scans this string and discards the result.
 */
export function cachedLastPossibleEmStrongCloserIndex(tokenizer: object, maskedSrc: string, delim: '*' | '_'): number {
  const frame = emStrongDelCloserHintStacks.get(tokenizer)?.at(-1);
  if (frame && frame.maskedSrc === maskedSrc) {
    return frame.lastPossibleEmStrongCloserIndex[delim];
  }
  return scanLastPossibleEmStrongDelClosers(maskedSrc).lastPossibleEmStrongCloserIndex[delim];
}

/**
 * Index in `maskedSrc` of the last `~` run that can close strikethrough.
 * Uses the active inline-pass scan when `maskedSrc` is that pass's
 * source; otherwise scans this string and discards the result.
 */
export function cachedLastPossibleDelCloserIndex(tokenizer: object, maskedSrc: string): number {
  const frame = emStrongDelCloserHintStacks.get(tokenizer)?.at(-1);
  if (frame && frame.maskedSrc === maskedSrc) {
    return frame.lastPossibleDelCloserIndex;
  }
  return scanLastPossibleEmStrongDelClosers(maskedSrc).lastPossibleDelCloserIndex;
}

function isAsciiAlphaNum(c: number): boolean {
  return (c > 47 && c < 58) || (c > 64 && c < 91) || (c > 96 && c < 123);
}

/**
 * Return true when `src` lies inside a `[A-Za-z0-9._+-]+` run that already
 * failed GFM email autolink matching in this inline pass and does not start
 * with a protocol or `www.` autolink prefix.
 */
export function skipGfmEmail(tokenizer: object, src: string): boolean {
  const frame = emStrongDelCloserHintStacks.get(tokenizer)?.at(-1);
  if (!frame) return false;
  const pos = frame.maskedSrc.length - src.length;
  if (pos < 0 || pos >= frame.noEmailBefore) return false;
  const p = src.slice(0, 8).toLowerCase();
  return !p.startsWith('http://') && !p.startsWith('https://') && !p.startsWith('ftp://')
    && !src.startsWith('www.') && !src.startsWith('mailto:') && !src.startsWith('xmpp:');
}

/**
 * Record the maximal `[A-Za-z0-9._+-]+` run at the start of `src` as containing
 * no GFM email autolink so subsequent positions in the same run skip rescanning.
 */
export function markGfmEmailMiss(tokenizer: object, src: string): void {
  const frame = emStrongDelCloserHintStacks.get(tokenizer)?.at(-1);
  if (!frame) return;
  const pos = frame.maskedSrc.length - src.length;
  if (pos < 0 || pos < frame.noEmailBefore) return;
  let k = 0;
  for (; k < src.length; k++) {
    const c = src.charCodeAt(k);
    if (!isAsciiAlphaNum(c) && c !== 46 && c !== 95 && c !== 43 && c !== 45) break;
  }
  if (k > 1) frame.noEmailBefore = pos + k;
}

/**
 * Linear-time equivalent of repeatedly applying `inline.gfm._backpedal` until
 * convergence, stripping trailing punctuation, unmatched parentheses, and
 * trailing HTML entity references in a single O(n) pass.
 */
export function backpedalUrl(url: string): string {
  let end = 0;
  for (let i = 0, len = url.length; i < len;) {
    const ch = url[i];
    if (ch === '(') {
      const close = url.indexOf(')', i + 1);
      if (close === -1) break;
      end = i = close + 1;
    } else if ('?!.,:;*_\'"~)'.includes(ch)) {
      i++;
    } else if (ch === '&') {
      let j = i + 1;
      while (j < len && isAsciiAlphaNum(url.charCodeAt(j))) j++;
      if (j > i + 1 && url[j] === ';') i = j + 1;
      else end = ++i;
    } else {
      end = ++i;
    }
  }
  return url.slice(0, end);
}

export function expandTabs(line: string, indent = 0) {
  let col = indent;
  let expanded = '';
  for (const char of line) {
    if (char === '\t') {
      const added = 4 - (col % 4);
      expanded += ' '.repeat(added);
      col += added;
    } else {
      expanded += char;
      col++;
    }
  }

  return expanded;
}

/**
 * Expands the tabs in block quote markers and the indentation after them to spaces, with tab
 * stops measured from the start of the line. Inside fenced code the indentation is code content,
 * so a tab there stays literal. Lines from the first list item on are returned as is, because
 * the item's columns and the fences inside it are not tracked here.
 */
export function expandBlockquoteTabs(lines: string[]) {
  let fence: { marker: string, depth: number } | undefined;
  let inListItem = false;
  return lines.map((line) => {
    if (inListItem) {
      return line;
    }
    const { depth, expanded, keptIndent, content } = splitBlockquoteLine(line, fence?.depth ?? Infinity);
    if (fence?.depth !== depth) {
      fence = undefined;
    }
    if (fence) {
      const close = other.blockquoteFenceClose.exec(content)?.[1];
      if (!close || close[0] !== fence.marker[0] || close.length < fence.marker.length) {
        return keptIndent;
      }
      fence = undefined;
      return expanded;
    }
    inListItem = other.blockquoteListItemStart.test(content);
    if (inListItem) {
      return line;
    }
    const open = other.blockquoteFenceOpen.exec(content)?.[1];
    if (open) {
      fence = { marker: open, depth };
    }
    return expanded;
  }).join('\n');
}

/**
 * Reads the `>` markers at the start of a line. `expanded` has the tabs in them and in the
 * content's first four columns of indentation expanded, `keptIndent` only the tab that the
 * optional space after the last marker cuts into, and `content` is what follows the markers.
 */
function splitBlockquoteLine(line: string, maxDepth: number) {
  let i = 0;
  let col = 0;
  let depth = 0;
  let contentCol = 0;
  let prefix = '';

  while (depth < maxDepth) {
    let j = i;
    let markerCol = col;
    while (line[j] === ' ' || line[j] === '\t') {
      markerCol += tabWidth(line[j], markerCol);
      j++;
    }
    if (line[j] !== '>' || markerCol - contentCol > 3) {
      break;
    }
    prefix += ' '.repeat(markerCol - col) + '>';
    depth++;
    i = j + 1;
    col = markerCol + 1;
    contentCol = line[i] === ' ' || line[i] === '\t' ? col + 1 : col;
  }

  if (depth === 0) {
    return { depth, expanded: line, keptIndent: line, content: line };
  }

  let indent = '';
  let keptIndent = '';
  while ((line[i] === ' ' || line[i] === '\t') && col < contentCol + 4) {
    const added = tabWidth(line[i], col);
    indent += ' '.repeat(added);
    keptIndent += col < contentCol && added > 1 ? ' '.repeat(added) : line[i];
    col += added;
    i++;
  }

  const rest = line.slice(i);
  return {
    depth,
    expanded: prefix + indent + rest,
    keptIndent: prefix + keptIndent + rest,
    content: ' '.repeat(Math.max(0, col - contentCol)) + rest,
  };
}

function tabWidth(char: string, col: number) {
  return char === '\t' ? 4 - (col % 4) : 1;
}
