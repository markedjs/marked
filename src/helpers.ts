import { other } from './rules.ts';

/**
 * Helpers
 */
const escapeReplacements: Record<string, string> = {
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
  });
  const cells = row.split(other.splitPipe);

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

  for (let i = 0; i < cells.length; i++) {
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

/**
 * Removes trailing spaces, tabs and newlines. Only spaces and tabs make a line
 * blank (CommonMark §2.1), so other Unicode whitespace is content that
 * `trimEnd()` would remove. `Lexer.lex()` has already turned CR and CRLF into
 * `\n`. Scanning back keeps this linear, where a `/[ \t\n]+$/` replace is
 * quadratic on a long run that is not at the end.
 */
export function trimTrailingSpaceTabNewline(str: string) {
  let end = str.length;
  while (end > 0) {
    const c = str.charCodeAt(end - 1);
    if (c !== 32 && c !== 9 && c !== 10) {
      break;
    }
    end--;
  }
  return str.slice(0, end);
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

const autolinkTrailingPunctuation = '?!.,:*_\'"~';

function isAsciiAlphanumeric(code: number) {
  return (code >= 48 && code <= 57) // 0-9
    || (code >= 65 && code <= 90) // A-Z
    || (code >= 97 && code <= 122); // a-z
}

/**
 * Finds where a GFM extended autolink ends. Trailing punctuation and a
 * trailing entity reference are not part of the link. Neither is a trailing
 * `)`, unless the link as a whole has an opening parenthesis left to match it.
 */
export function findAutolinkEnd(link: string) {
  let end = link.length;

  // Closing parentheses that no opening parenthesis in the link accounts for.
  // Only counted once a trailing `)` is found: what is removed before that
  // (punctuation and entity references) has no parentheses, so counting up
  // to `end` then is the same as counting the whole link.
  let unmatchedClosing: number | undefined;

  while (end > 0) {
    const char = link[end - 1];
    if (char === ')') {
      if (unmatchedClosing === undefined) {
        unmatchedClosing = 0;
        for (let i = 0; i < end; i++) {
          if (link[i] === '(') {
            unmatchedClosing--;
          } else if (link[i] === ')') {
            unmatchedClosing++;
          }
        }
      }
      if (unmatchedClosing <= 0) {
        break;
      }
      unmatchedClosing--;
      end--;
    } else if (char === ';') {
      // an entity reference ends the link before its `&`, any other `;` is punctuation
      let start = end - 2;
      while (start >= 0 && isAsciiAlphanumeric(link.charCodeAt(start))) {
        start--;
      }
      end = start >= 0 && start < end - 2 && link[start] === '&' ? start : end - 1;
    } else if (autolinkTrailingPunctuation.includes(char)) {
      end--;
    } else {
      break;
    }
  }

  return end;
}

interface LastPossibleEmStrongCloserIndex {
  /** Last `*` run that can close emphasis or strong. `-1` if none. */
  '*': number;
  /** Last `_` run that can close emphasis or strong. `-1` if none. */
  _: number;
}

/**
 * Lazily computed last closing-delimiter indexes for inline HTML tags in one
 * source string. Held only while that inline pass runs.
 */
export interface TagCloserHintFrame {
  src: string;
  currentSrc: string;
  lastGt?: number;
  lastCommentEnd?: number;
  lastPiEnd?: number;
  lastCdataEnd?: number;
}

/**
 * A `*` / `_` closer-run index for one `maskedSrc`. Only the surplus-delimiter
 * fast path reads it, so it is built on demand (see `buildCloserRunIndex`):
 * most inline passes carry delimiters that never reach that path and so never
 * pay for the index.
 */
interface CloserRunIndex {
  /** Ascending start indices of `*` / `_` runs that can close. */
  closerRunStarts: { '*': number[]; _: number[] };
  /**
   * Suffix sums aligned to `closerRunStarts`: `closerCharSuffix[c][k]` is the
   * total number of closing `c` characters in run `k` and every later run.
   * Lets the lexer bound how many leading delimiters of an opener run cannot
   * reach a closer and so must be literal text.
   */
  closerCharSuffix: { '*': number[]; _: number[] };
}

/**
 * Closer hints for one inline `maskedSrc`. Held only while that pass runs.
 */
interface EmStrongDelCloserHintFrame {
  maskedSrc: string;
  lastPossibleEmStrongCloserIndex: LastPossibleEmStrongCloserIndex;
  /** Last `~` run that can close strikethrough. `-1` if none. */
  lastPossibleDelCloserIndex: number;
  /** `*` / `_` closer-run index, built on the first surplus-run lookup. */
  closerRunIndex?: CloserRunIndex;
}

type InlineCloserHintFrame = (EmStrongDelCloserHintFrame | { maskedSrc?: undefined }) & { tag?: TagCloserHintFrame };

/**
 * Hint stacks for inline passes currently running. Keyed by the tokenizer
 * instance so parses do not share frames. Nested `inlineTokens` calls push
 * a frame. The entry is removed when the outermost pass ends, so
 * source strings are not retained once parsing returns (#4099).
 */
const inlineCloserHintStacks = new WeakMap<object, InlineCloserHintFrame[]>();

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
  };
}

/**
 * Build the `*` / `_` closer-run index for `src`: for each delimiter, the
 * ascending start indices of runs that can close and the suffix sums of their
 * lengths. Only `cachedCloseableEmStrongCharsAfter` needs this, and only for a
 * surplus run with a reachable closer, so it is built on demand rather than in
 * the per-pass scan above.
 */
function buildCloserRunIndex(src: string): CloserRunIndex {
  const closerRunStarts: { '*': number[]; _: number[] } = { '*': [], _: [] };
  const closerRunLengths: { '*': number[]; _: number[] } = { '*': [], _: [] };
  const len = src.length;
  for (let i = 0; i < len; i++) {
    const ch = src[i];
    if (ch !== '*' && ch !== '_') {
      continue;
    }
    // A leading run has no predecessor, same as one after a line break.
    const prev = i === 0 ? '\n' : src[i - 1];
    let j = i + 1;
    while (j < len && src[j] === ch) {
      j++;
    }
    if (prev !== ' ' && prev !== '\t' && prev !== '\n' && prev !== '\r' && prev !== '\f') {
      closerRunStarts[ch].push(i);
      closerRunLengths[ch].push(j - i);
    }
    i = j - 1;
  }
  // Suffix sums of closing characters, so a lookup can report how many closing
  // delimiters lie at or after a given index in O(log n).
  const closerCharSuffix: { '*': number[]; _: number[] } = { '*': [], _: [] };
  for (const ch of ['*', '_'] as const) {
    const lengths = closerRunLengths[ch];
    const suffix = new Array<number>(lengths.length);
    let acc = 0;
    for (let k = lengths.length - 1; k >= 0; k--) {
      acc += lengths[k];
      suffix[k] = acc;
    }
    closerCharSuffix[ch] = suffix;
  }
  return { closerRunStarts, closerCharSuffix };
}

/**
 * Push closer hints for one inline pass onto `tokenizer`'s stack.
 * `endInlineCloserScan` drops this frame when the inline pass ends.
 */
export function beginInlineCloserScan(tokenizer: object, maskedSrc?: string, tag?: TagCloserHintFrame): void {
  const frame: InlineCloserHintFrame = maskedSrc === undefined ? {} : scanLastPossibleEmStrongDelClosers(maskedSrc);
  if (tag) frame.tag = tag;
  const stack = inlineCloserHintStacks.get(tokenizer);
  if (stack) {
    stack.push(frame);
  } else {
    inlineCloserHintStacks.set(tokenizer, [frame]);
  }
}

/**
 * Drop the closer-hint frame for the inline pass that just finished.
 * Removing the last frame drops the tokenizer's source references.
 */
export function endInlineCloserScan(tokenizer: object): void {
  const stack = inlineCloserHintStacks.get(tokenizer);
  if (!stack) {
    return;
  }
  stack.pop();
  if (stack.length === 0) {
    inlineCloserHintStacks.delete(tokenizer);
  }
}

/**
 * Index in `maskedSrc` of the last `*` or `_` run that can close emphasis
 * or strong. Uses the active inline-pass scan when `maskedSrc` is that
 * pass's source; otherwise scans this string and discards the result.
 */
export function cachedLastPossibleEmStrongCloserIndex(tokenizer: object, maskedSrc: string, delim: '*' | '_'): number {
  const frame = inlineCloserHintStacks.get(tokenizer)?.at(-1);
  if (frame?.maskedSrc === maskedSrc) {
    return frame.lastPossibleEmStrongCloserIndex[delim];
  }
  return scanLastPossibleEmStrongDelClosers(maskedSrc).lastPossibleEmStrongCloserIndex[delim];
}

/**
 * Number of `delim` characters in runs that can close emphasis or strong and
 * start at or after `index` in `maskedSrc`. A run of `L` openers can be paired
 * by at most this many closing characters, so its leading `L - count`
 * delimiters cannot be matched and are literal text. Uses the active
 * inline-pass scan when `maskedSrc` is that pass's source; otherwise scans this
 * string and discards the result.
 */
export function cachedCloseableEmStrongCharsAfter(tokenizer: object, maskedSrc: string, delim: '*' | '_', index: number): number {
  const frame = inlineCloserHintStacks.get(tokenizer)?.at(-1);
  let runIndex: CloserRunIndex;
  if (frame && frame.maskedSrc === maskedSrc) {
    // Build once per active pass, on the first surplus-run lookup, and cache it
    // on the frame so later lookups in the same pass reuse it.
    if (!frame.closerRunIndex) {
      frame.closerRunIndex = buildCloserRunIndex(maskedSrc);
    }
    runIndex = frame.closerRunIndex;
  } else {
    runIndex = buildCloserRunIndex(maskedSrc);
  }
  const starts = runIndex.closerRunStarts[delim];
  // First run whose start is >= index (starts are ascending).
  let lo = 0;
  let hi = starts.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (starts[mid] < index) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo < starts.length ? runIndex.closerCharSuffix[delim][lo] : 0;
}

/**
 * Index in `maskedSrc` of the last `~` run that can close strikethrough.
 * Uses the active inline-pass scan when `maskedSrc` is that pass's
 * source; otherwise scans this string and discards the result.
 */
export function cachedLastPossibleDelCloserIndex(tokenizer: object, maskedSrc: string): number {
  const frame = inlineCloserHintStacks.get(tokenizer)?.at(-1);
  if (frame?.maskedSrc === maskedSrc) {
    return frame.lastPossibleDelCloserIndex;
  }
  return scanLastPossibleEmStrongDelClosers(maskedSrc).lastPossibleDelCloserIndex;
}

export function activeTagCloserHintFrame(tokenizer: object, src: string): TagCloserHintFrame | undefined {
  const tag = inlineCloserHintStacks.get(tokenizer)?.at(-1)?.tag;
  return tag && tag.currentSrc === src ? tag : undefined;
}

/**
 * Return false when the built-in `inline.tag` rule cannot match at `pos` in
 * `frame.src` because its required closing delimiter does not occur ahead.
 */
export function hasPossibleTagCloser(frame: TagCloserHintFrame, pos: number): boolean {
  const lastGt = frame.lastGt ??= frame.src.lastIndexOf('>');
  if (lastGt <= pos) {
    return false;
  }
  const src = frame.src;
  const next = src.charCodeAt(pos + 1);
  if (next === 63) { // ?
    const lastPiEnd = frame.lastPiEnd ??= src.lastIndexOf('?>');
    return lastPiEnd >= pos + 2;
  }
  if (next === 33) { // !
    if (src.charCodeAt(pos + 2) === 45 && src.charCodeAt(pos + 3) === 45) { // <!--
      // Both `<!-->` and `<!--->` contain `-->` starting at pos + 2 or pos + 3.
      const lastCommentEnd = frame.lastCommentEnd ??= src.lastIndexOf('-->');
      return lastCommentEnd >= pos + 2;
    }
    if (src.startsWith('<![CDATA[', pos)) {
      const lastCdataEnd = frame.lastCdataEnd ??= src.lastIndexOf(']]>');
      return lastCdataEnd >= pos + 9;
    }
    return lastGt >= pos + 4;
  }
  return true;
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
