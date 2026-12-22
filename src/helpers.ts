import { other, type Rules } from './rules.ts';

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
  // Only pipes preceded by an even number of backslashes separate cells.
  const row = tableRow.replace(other.findPipe, (match, offset, str) => {
    let start = offset;
    while (str[start - 1] === '\\') start--;
    return (offset - start) % 2 ? '|' : ' |';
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
    if (cells.length > count) cells.length = count;
    while (cells.length < count) cells.push('');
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
export function rtrim(str: string, c: string, invert = false) {
  let end = str.length;
  while (end > 0 && (str[end - 1] === c) !== invert) end--;
  return str.slice(0, end);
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
 * Number of `delim` characters in runs that can close emphasis or strong and
 * start at or after `index` in `maskedSrc`. A run of `L` openers can be paired
 * by at most this many closing characters, so its leading `L - count`
 * delimiters cannot be matched and are literal text. Uses the active
 * inline-pass scan when `maskedSrc` is that pass's source; otherwise scans this
 * string and discards the result.
 */
export function cachedCloseableEmStrongCharsAfter(tokenizer: object, maskedSrc: string, delim: '*' | '_', index: number): number {
  const frame = emStrongDelCloserHintStacks.get(tokenizer)?.at(-1);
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
  const frame = emStrongDelCloserHintStacks.get(tokenizer)?.at(-1);
  if (frame && frame.maskedSrc === maskedSrc) {
    return frame.lastPossibleDelCloserIndex;
  }
  return scanLastPossibleEmStrongDelClosers(maskedSrc).lastPossibleDelCloserIndex;
}

// With a limit, stop at the first non-indent character or after consuming
// that many columns. Tabs straddling the limit leave their remaining spaces.
export function expandTabs(line: string, indent = 0, limit?: number) {
  if (!line.includes('\t')) return line;
  let i = 0;
  let col = indent;
  let expanded = '';
  for (const char of line) {
    if (limit !== undefined && (col - indent >= limit || (char !== ' ' && char !== '\t'))) {
      return expanded + line.slice(i);
    }
    i++;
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

export function closesFence(line: string, fence: string, rules: typeof other) {
  const close = rules.blockquoteFenceClose.exec(line)?.[1];
  return close && close[0] === fence[0] && close.length >= fence.length;
}

// In a list, look past the markers before classifying the last line.
export function startsNestedBlock(line: string, block: Rules['block'], beforeHtml = false) {
  const content = line.replace(other.nestedContainerMarkers, '');
  return block.fences.test(content) || block.heading.test(content) || block.hr.test(content)
    || (beforeHtml && (block.html.test(content) || block.hr.test(line)));
}

/**
 * Expand only the structural indentation of one container. A child quote
 * or list item will measure its own tabs after its marker is removed.
 */
export function expandBlockquoteTabs(lines: string[], columns: number[], block: Rules['block'], itemIndent = 0, lazyRows?: Set<number>) {
  let fence = '';
  let fenceIndent = 0;
  let paragraph = !!itemIndent;
  const source = lines.some(line => line.includes('<')) ? lines.join('\n') : '';
  let offset = 0;
  let htmlEnd = 0;
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n];
    const start = offset;
    offset += line.length + 1;
    if (lazyRows?.has(start)) columns[n] = -1;
    const column = columns[n] ?? 0;
    if (start < htmlEnd || column <= 0) continue;
    const limit = itemIndent || 4;
    const expanded = expandTabs(line, column, limit);
    if (fence) {
      if (closesFence(expanded, fence, other)) {
        lines[n] = expanded;
        fence = '';
      } else {
        lines[n] = expandTabs(line, column, fenceIndent);
      }
      continue;
    }
    lines[n] = expanded;
    const indent = expanded.search(other.nonSpaceChar);
    if (indent < 0) {
      paragraph = false;
      continue;
    }
    // A fence or HTML block indented into an item belongs to its child pass.
    if (indent >= limit) continue;
    const inList = itemIndent;
    itemIndent = 0;
    // A type 7 tag cannot interrupt paragraph text.
    if (expanded[indent] === '<' && (!paragraph || other.htmlBeginRegex(4).test(expanded)
      || (inList && startsNestedBlock(lines[n - 1].trimStart(), block, true)))) {
      // Let the HTML rule find the end of the block. Its body is literal.
      const tag = start + line.indexOf('<');
      const raw = block.html.exec(source.slice(tag))?.[0];
      if (raw) {
        htmlEnd = tag + raw.length;
        paragraph = false;
        continue;
      }
    }
    fence = other.blockquoteFenceOpen.exec(expanded)?.[1] ?? '';
    if (fence || block.hr.test(expanded) || block.heading.test(expanded) || other.blockquoteStart.test(expanded)
      || (paragraph && !inList && other.listSetextUnderline.test(expanded))) {
      fenceIndent = indent;
      paragraph = false;
      continue;
    }
    const marker = block.list.exec(expanded);
    if (!marker || (paragraph && !inList && !other.listInterruptsParagraph.test(expanded))) {
      paragraph = true;
      continue;
    }
    // Measure padding without replacing it. The list tokenizer only expands
    // it if the marker starts an item. Five columns already mean code.
    const width = marker[1].length;
    const rest = expandTabs(marker[2] ?? '', column + width, 5);
    const pad = rest.search(other.nonSpaceChar);
    paragraph = pad > 0 && pad <= 4;
    itemIndent = Math.min(4, width + (paragraph ? pad : 1));
    if (source && paragraph) paragraph = !startsNestedBlock(rest.slice(pad), block, true);
  }
  return itemIndent;
}
