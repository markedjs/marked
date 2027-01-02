import { _defaults } from './defaults.ts';
import {
  rtrim,
  splitCells,
  findClosingBracket,
  findAutolinkEnd,
  expandTabs,
  dedentColumns,
  closesFence,
  normalizeLabel,
  decodeNumericCharacterReferences,
  trimTrailingBlankLines,
  trimTrailingSpaceTabNewline,
  cachedLastPossibleEmStrongCloserIndex,
  cachedLastPossibleDelCloserIndex,
  activeCodeCloserHintFrame,
  activeTagCloserHintFrame,
  backtickRunLength,
  findCodeCloser,
  hasPossibleTagCloser,
} from './helpers.ts';
import { block, getParagraphRule, inline, type Rules } from './rules.ts';
import type { _Lexer } from './Lexer.ts';
import type { Links, Tokens, Token } from './Tokens.ts';
import type { MarkedOptions } from './MarkedOptions.ts';

// Snapshot the built-in regex instances so in-place mutations of `rules.inline`
// in CommonMark mode (which aliases `inline.normal`) bypass the closer guards.
export const defaultInlineTag = inline.normal.tag;
export const defaultInlineAutolink = inline.normal.autolink;
export const defaultInlineCode = inline.normal.code;
export const defaultInlineAnyPunctuationOutsideCode = inline.normal.anyPunctuationOutsideCode;

/**
 * Advance past a code span starting at `pos` (where `src[pos] === '`'`), or past
 * the entire backtick run when no matching closer exists. Returns the index of
 * the last character consumed so the caller's loop resumes right after it.
 */
function skipCodeSpan(src: string, pos: number, codeRule: RegExp, unclosed: Set<number>): number {
  if (codeRule === defaultInlineCode) {
    const runLength = backtickRunLength(src, pos);
    if (!unclosed.has(runLength)) {
      const closer = findCodeCloser(src, pos + runLength, runLength);
      if (closer !== -1) {
        return closer + runLength - 1;
      }
      unclosed.add(runLength);
    }
    return pos + runLength - 1;
  }
  const code = codeRule.exec(src.slice(pos));
  return code ? pos + code[0].length - 1 : pos;
}

/**
 * Remove the bracket escapes that the label match consumed, but leave code
 * spans untouched: their content is literal, so a `\[` or `\]` inside a
 * code span is not an escape.
 */
function unescapeLinkLabel(label: string, rules: Rules): string {
  if (!label.includes('\\') || (!label.includes('\\[') && !label.includes('\\]'))) {
    return label;
  }
  let result = '';
  let last = 0;
  let unclosedCode: Set<number> | undefined;
  for (let i = 0; i < label.length; i++) {
    // An escaped character (eg. \`) cannot start a code span.
    if (label[i] === '\\' && label[i + 1] !== undefined) {
      if (label[i + 1] === '[' || label[i + 1] === ']') {
        result += label.slice(last, i) + label[i + 1];
        last = i + 2;
      }
      i++;
      continue;
    }
    if (label[i] === '`') {
      i = skipCodeSpan(label, i, rules.inline.code, unclosedCode ??= new Set());
    }
  }
  return last === 0 ? label : result + label.slice(last);
}

function outputLink<ParserOutput = string, RendererOutput = string>(cap: string[], link: Pick<Tokens.Link, 'href' | 'title'>, raw: string, lexer: _Lexer<ParserOutput, RendererOutput>, rules: Rules): Tokens.Link | Tokens.Image | undefined {
  const href = link.href;
  const title = link.title || null;
  const text = unescapeLinkLabel(cap[1], rules);
  const isImage = cap[0].charAt(0) === '!';

  const outerInLink = lexer.state.inLink;
  const outerLinkEmitted = lexer.state.linkEmitted;
  const outerInRawBlock = lexer.state.inRawBlock;
  lexer.state.inLink = true;
  lexer.state.linkEmitted = false;
  let tokens: Token[];
  let textHasLink = false;
  let completed = false;
  try {
    // Lex the raw label so escaped brackets stay literal instead of forming
    // nested links/images, and literal backslashes in escapes/HTML/autolinks survive.
    tokens = lexer.inlineTokens(cap[1]);
    textHasLink = lexer.state.linkEmitted;
    completed = true;
  } finally {
    lexer.state.linkEmitted = outerLinkEmitted;
    lexer.state.inLink = outerInLink;
    if (isImage || !completed) {
      // Image alt text is flattened into an attribute, so raw HTML tags inside
      // it must not leave `inRawBlock` changed for the surrounding text.
      lexer.state.inRawBlock = outerInRawBlock;
    }
  }

  if (!isImage) {
    // CommonMark: "Links may not contain other links, at any level of nesting."
    // Bail so the caller falls through to text and the inner link is the one kept.
    // Images are exempt: their text is flattened into an alt attribute.
    if (textHasLink) {
      // these tokens are discarded, so undo the raw-block state they opened;
      // leaving it set would suppress escaping for the text that is re-scanned
      lexer.state.inRawBlock = outerInRawBlock;
      return;
    }
    lexer.state.linkEmitted = true;
  }

  return {
    type: isImage ? 'image' : 'link',
    raw,
    href,
    title,
    text,
    tokens,
  };
}

function indentCodeCompensation(raw: string, text: string, rules: Rules, canExpandTabs: boolean) {
  const matchIndentToCode = rules.other.indentCodeCompensation.exec(raw);

  if (matchIndentToCode === null) {
    return text;
  }

  const indent = matchIndentToCode[1].length;

  return text
    .split('\n')
    .map(node => {
      const matchIndentInNode = rules.other.beginningSpace.exec(node);
      if (matchIndentInNode === null) {
        return node;
      }

      const [indentInNode] = matchIndentInNode;
      const tab = indentInNode.indexOf('\t');
      if (tab !== -1 && tab < indent) {
        if (canExpandTabs) {
          // The fence indent is at most three spaces. A tab within that indent
          // reaches column four, leaving the remaining columns as code content.
          return ' '.repeat(4 - indent) + node.slice(tab + 1);
        }
        // Container tokens lack the original tab column. Keep their existing
        // behavior for lines whose indentation ends inside a tab.
        if (raw[indent] === '~') {
          return node;
        }
      }

      // Up to the fence's own indentation is removed from each line, so a line
      // indented less than the fence loses whatever indentation it has.
      return node.slice(Math.min(indentInNode.length, indent));
    })
    .join('\n');
}

// Key each row by its position in the expanded text. Keep its source for
// child lists and literal blocks, where only part of the indent is structural.
type Row = { column: number; line: string; extra: number };
type Column = NonNullable<_Lexer['state']['lineColumn']> & { row?: (remaining: number) => Row | undefined };

// Do not consume a child's indentation. Only the child knows how much
// of the remaining text is literal, especially after an empty nested item.
function mapLines(lines: string[], origins: number[], rows: Map<number, Row>, rules: Rules, offset = 0, itemIndent = 0, lazyRows?: Set<number>) {
  const { block, other } = rules;
  const source = itemIndent >= 0 && lines.some(line => line.includes('<')) ? lines.join('\n') : '';
  let htmlEnd = 0;
  let literal = false;
  let start = 0;
  let fence = '';
  let indent = itemIndent;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const column = lazyRows?.has(start) ? -1 : origins[i] ?? 0;
    let text = line;
    if (start < htmlEnd) {
      // A type 7 tag can stay inline. Leave its block boundaries to the
      // tokenizer and keep expanding indentation in the meantime.
      if (!literal && column > 0) text = expandTabs(line, column, 4);
    } else if (column > 0 && itemIndent >= 0) {
      const limit = fence ? 4 : indent || 4;
      text = expandTabs(line, column, limit);
      const spaces = text.search(other.nonSpaceChar);
      if (fence) {
        if (closesFence(text, fence, other)) {
          fence = '';
          indent = 0;
        } else {
          // A closer can have up to three spaces. In code, keep tabs past the opening indent.
          text = indent ? expandTabs(line, column, indent) : line;
        }
      } else if (spaces >= 0 && spaces < limit) {
        indent = 0;
        if (text[spaces] === '<') {
          literal = i === 0 || other.blankLine.test(lines[i - 1]) || other.htmlBeginRegex(4).test(text);
          const tag = start + line.indexOf('<');
          htmlEnd = tag + (block.html.exec(source.slice(tag))?.[0].length ?? 0);
        } else if ((fence = other.blockquoteFenceOpen.exec(text)?.[1] ?? '')) {
          indent = spaces;
        } else {
          const marker = block.list.exec(text);
          if (marker) {
            const width = marker[1].length;
            const pad = expandTabs(marker[2] ?? '', column + width, 5).search(other.nonSpaceChar);
            indent = Math.min(4, width + (pad > 0 && pad <= 4 ? pad : 1));
          }
        }
      }
    }
    rows.set(offset, { column, line, extra: text.length - line.length });
    start += line.length + 1;
    offset += text.length + 1;
    lines[i] = text;
  }
  return { offset, indent };
}

function columnLookup(rows: Map<number, Row>, length: () => number) {
  const row = (remaining: number) => rows.get(length() - remaining);
  const column = (remaining: number) => row(remaining)?.column ?? 0;
  column.row = row;
  return column;
}

// A final list item can lose trailing whitespace before it is tokenized.
// Restore only the source covered by this body, never the next line.
function literalTabs(src: string, text: string, column?: Column, fence?: string) {
  const row = column?.row;
  if (!row || !text) return text;
  const indent = fence ? src.indexOf(fence) : 0;
  let remaining = src.length - (fence ? src.indexOf('\n') + 1 : 0);
  return text.split('\n').map((line, i) => {
    const source = row(remaining);
    remaining -= line.length + 1;
    // Keep the structural indentation on the HTML opening tag.
    if (!line || !source || (!i && !fence)) return line;
    const original = source.line.slice(0, line.length - source.extra);
    return indent ? expandTabs(original, Math.max(0, source.column), indent) : original;
  }).join('\n');
}

// Lookahead and child tokenization must use the same columns. The last
// item's trailing whitespace may be trimmed before its children are lexed.
function prepareItemColumns(item: Pick<Tokens.ListItem, 'text'>, rules: Rules, indent: number, origins?: number[], lazyRows?: Set<number>) {
  if (!origins || !item.text.includes('\t')) {
    return (remaining: number) => lazyRows?.has(item.text.length - remaining) ? -1 : indent;
  }
  const lines = item.text.split('\n');
  const rows = new Map<number, Row>();
  mapLines(lines, origins, rows, rules, 0, 0, lazyRows);
  item.text = lines.join('\n');
  return columnLookup(rows, () => item.text.length);
}

function firstLine(src: string) {
  const end = src.indexOf('\n');
  return end < 0 ? src : src.slice(0, end);
}

// A pipe cannot interrupt a paragraph when the delimiter is lazy.
function isListText(text: string, other: Rules['other'], lazyTable?: boolean) {
  const interrupt = other.listTextInterrupt.exec(text);
  return !interrupt || (lazyTable && interrupt[0] === '|');
}

// The code fence left open after a line of a list item: '' if none, or '?' once the item
// holds a nested container or HTML, where a fence-like line may not be a fence
function trackFence(fence: string, line: string, { other }: Rules) {
  if (fence === '?') {
    return fence;
  }
  if (fence) {
    return closesFence(line, fence, other) ? '' : fence;
  }
  let i = 0;
  while (i < 3 && line[i] === ' ') {
    i++;
  }
  if (line[i] === '<' || line[i] === '>' || other.blockquoteListItemStart.test(line)) {
    return '?';
  }
  if (line[i] !== '`' && line[i] !== '~') return '';
  return other.blockquoteFenceOpen.exec(line)?.[1] ?? '';
}

// List item contents are lexed with leading tabs expanded to spaces, which
// shrinks a tab that is fenced code content to the spaces past the item
// indent. The item's raw source keeps continuation lines verbatim, line for
// line with the lexed contents (the first line holds the marker, so it is
// never fence content), so once blockTokens has resolved which lines are
// really fenced code (not HTML, a nested container, or paragraph text), the
// code text can be restored from it. Only fences at the top level of the
// item are restored: a fence inside a nested list or blockquote is lexed
// from the already-expanded contents, so its leading tabs stay expanded.
function restoreFenceTabs(tokens: Token[], text: string, itemRaw: string, itemIndent: number, other: Rules['other']) {
  const tabLines = itemRaw.split('\n');
  let cursor = 0;
  let cursorLine = 0;
  for (const token of tokens) {
    if (!text.startsWith(token.raw, cursor)) {
      return;
    }
    const startLine = cursorLine;
    const lines = token.raw.split('\n');
    cursor += token.raw.length;
    cursorLine += lines.length - 1;
    if (token.type !== 'code' || token.codeBlockStyle === 'indented') {
      continue;
    }
    const rawLines = lines.at(-1) ? lines : lines.slice(0, -1);
    const open = other.blockquoteFenceOpen.exec(rawLines[0])?.[1];
    if (!open) {
      continue;
    }
    const fenceIndent = other.indentCodeCompensation.exec(token.raw)?.[1].length ?? 0;
    const content = tabLines.slice(startLine + 1,
      startLine + rawLines.length - (closesFence(rawLines.at(-1)!, open, other) ? 1 : 0));
    if (!content.some(line => line.includes('\t'))) {
      continue;
    }
    const restored = content.map(line => dedentColumns(line, itemIndent + fenceIndent)).join('\n');
    token.text = !restored || restored.endsWith('\n') ? restored + '\n' : restored;
  }
}

// Drop the list item and blockquote markers that open nested blocks at the start of a line, and count the columns the
// nested list items among them take off a later line before it reaches the text after them. Spaces before the first
// marker, or before text with no markers, may be the indent of list items opened on earlier lines, so they count.
// A block quote passes its lazy lines on unchanged, so its marker and the indent after it do not count. Two or
// more spaces before a block quote make the count unsure (-1), but one is too few for the indent of a list item
function skipNestedMarkers(line: string, hr: RegExp, rules: Rules): [string, number] {
  let block = line;
  let indent = 0;
  let start = line.startsWith(' >') ? 1 : 0;
  let inList = true;
  let marker;
  while (!hr.test(block) && (marker = rules.other.nestedBlockMarker.exec(block))) {
    const markerCol = line.length - block.length + marker[0].search(rules.other.nonSpaceChar);
    if (inList) {
      indent += markerCol - start;
      start = markerCol;
    }
    inList = line[markerCol] !== '>';
    block = block.slice(marker[0].length);
    if (!inList) {
      start = line.length - block.length;
    }
  }
  const lineIndent = line.search(rules.other.nonSpaceChar);
  if (lineIndent > 1 && line[lineIndent] === '>') {
    return [block, -1];
  }
  return [block, inList ? indent + line.length - block.length + block.search(rules.other.nonSpaceChar) - start : indent];
}

// Whether a line starts with an ordered list item that cannot interrupt a paragraph
function isOrderedText(line: string, other: Rules['other']) {
  return other.orderedListText.test(line) && !other.listInterruptsParagraph.test(line);
}

// A list item's content is lexed from its own column 0, so a tab after a nested list item marker
// at its start would be measured from there. Expand those tabs from `col`, the column the content
// starts at in the line
function expandNestedListMarkerTabs(content: string, col: number, rules: Rules) {
  let expanded = '';
  let marker;
  while ((marker = rules.other.nestedListMarkerSpace.exec(content))) {
    const markerSpace = expandTabs(marker[0], col);
    expanded += markerSpace;
    col += markerSpace.length;
    content = content.slice(marker[0].length);
    // more than 4 columns of space after the marker start indented code
    if (markerSpace.length - marker[1].length > 4) {
      break;
    }
  }
  return expanded + content;
}

/**
 * CommonMark rules 9-10: runs of these lengths can pair when one of them can
 * both open and close only if their sum is not a multiple of 3, unless both are.
 */
function canPairRuns(openLength: number, closeLength: number) {
  return !!((openLength + closeLength) % 3 || !(openLength % 3 || closeLength % 3));
}

function isLabelEndInsideToken(src: string, label: string, labelStart: number, rules: Rules, tokenizer: object) {
  if (!label.includes('<')) {
    return false;
  }

  const defaultTag = rules.inline.tag === defaultInlineTag;
  const defaultAutolink = rules.inline.autolink === defaultInlineAutolink;
  const frame = defaultTag || defaultAutolink
    ? activeTagCloserHintFrame(tokenizer, src) ?? { src, currentSrc: src }
    : undefined;
  const baseOffset = frame ? frame.src.length - src.length : 0;
  const lastGt = frame ? (frame.lastGt ??= frame.src.lastIndexOf('>')) : 0;

  if (defaultTag && defaultAutolink && lastGt <= baseOffset + labelStart) {
    return false;
  }

  let unclosedCode: Set<number> | undefined;
  for (let i = 0; i < label.length; i++) {
    if (label[i] === '\\') {
      i++;
      continue;
    }

    if (label[i] === '`') {
      i = skipCodeSpan(label, i, rules.inline.code, unclosedCode ??= new Set());
      continue;
    }

    if (label[i] !== '<') {
      continue;
    }

    const pos = baseOffset + labelStart + i;
    if (defaultTag && defaultAutolink && lastGt <= pos) {
      return false;
    }

    const tokenSrc = src.slice(labelStart + i);
    const token = ((!defaultTag || hasPossibleTagCloser(frame!, pos)) ? rules.inline.tag.exec(tokenSrc) : null)
      || ((!defaultAutolink || lastGt > pos) ? rules.inline.autolink.exec(tokenSrc) : null);
    if (!token) {
      continue;
    }

    if (token[0].length > label.length - i) {
      return true;
    }
    i += token[0].length - 1;
  }
  return false;
}

// Whether the last block in tokens, looking into the last item of a list and
// into a blockquote, is a paragraph that a lazy continuation line can extend.
// A link reference definition with no blank line after it leaves the paragraph open.
function endsInParagraph(tokens: Token[] | undefined): boolean {
  if (!tokens) {
    return false;
  }
  let i = tokens.length - 1;
  while (i >= 0 && tokens[i].type === 'space') {
    // a blank line has already closed the paragraph
    if (tokens[i].raw.includes('\n')) {
      return false;
    }
    i--;
  }
  const token = tokens[i];
  // nested src has no trailing newline, so a trailing '\n' in raw is a single
  // blank line that the lexer or the def rule merged into this token
  if (!token || token.raw.endsWith('\n')) {
    return false;
  }
  if (token.type === 'paragraph' || token.type === 'text' || token.type === 'def') {
    return true;
  }
  if (token.type === 'list') {
    return endsInParagraph((token as Tokens.List).items.at(-1)?.tokens);
  }
  if (token.type === 'blockquote') {
    return endsInParagraph((token as Tokens.Blockquote).tokens);
  }
  return false;
}

/** What is left to lex ahead, and how many lookaheads are nested */
interface Lookahead {
  left: number;
  depth: number;
}
// Only the temporary state used while lexing ahead has a lookahead
type LookaheadState = _Lexer['state'] & { ahead?: Lookahead };

// What can still be lexed ahead for items that need more than their own share.
// The key is the inline queue, since a lexer starts a new one for each document.
const spareLookahead = new WeakMap<object, number>();

// Counts nested text that is lexed ahead, and stops when it is too much
function spendLookahead(state: LookaheadState, length: number) {
  if (state.ahead && (state.ahead.left -= length) < 0) {
    throw new Error(); // canContinue catches it
  }
}

// Whether a lazy line can continue a list item with this text. Lexes the text like the
// item's children are lexed later, but leaves nothing behind in the lexer.
function canContinue<P, R>(lexer: _Lexer<P, R>, text: string, ahead: Lookahead, lineColumn: _Lexer['state']['lineColumn']) {
  const { state, inlineQueue, tokens } = lexer;
  const { links } = tokens;
  ahead.left -= text.length;
  ahead.depth++;
  lexer.state = { ...state, top: false, lineColumn, ahead } as LookaheadState;
  lexer.inlineQueue = [];
  tokens.links = Object.create(null);
  try {
    return endsInParagraph(lexer.blockTokens(text, []));
  } catch {
    return true; // Out of lookahead, or custom rules that fail. Lexing the item reports those.
  } finally {
    lexer.state = state;
    lexer.inlineQueue = inlineQueue;
    tokens.links = links;
    ahead.depth--;
  }
}

// Whether a table row in a list item depends on the source columns of its tabs
function hasTabbedTable(text: string, other: Rules['other']) {
  return text.includes('\t') && text.split('\n').some(line =>
    other.tableDelimiterRow.test(line.trimStart().replace(other.nestedContainerMarkers, '')));
}

// Block tokenization consumes from the front. Use the remaining length to
// identify the next line, including repeated headers and delimiters.
function isLazyDelimiter(src: string, state: _Lexer['state']) {
  return state?.lineColumn?.(src.length - src.indexOf('\n') - 1) === -1;
}

function tableColumns(header: RegExpExecArray | null, rules: Rules) {
  // A plain row of dashes is a Setext underline.
  if (!header || !rules.other.tableDelimiter.test(header[2])) {
    return;
  }
  const headers = splitCells(header[1]);
  const aligns = splitCells(header[2]);
  if (headers.length === aligns.length) return [headers, aligns];
}

const quoteEnd = new Set(['code', 'heading', 'hr', 'html', 'table']);

/**
 * Tokenizer
 */
export class _Tokenizer<ParserOutput = string, RendererOutput = string> {
  options: MarkedOptions<ParserOutput, RendererOutput>;
  rules!: Rules; // set by the lexer
  lexer!: _Lexer<ParserOutput, RendererOutput>; // set by the lexer

  constructor(options?: MarkedOptions<ParserOutput, RendererOutput>) {
    this.options = options || _defaults;
  }

  space(src: string): Tokens.Space | undefined {
    const cap = this.rules.block.newline.exec(src);
    if (cap && cap[0].length > 0) {
      return {
        type: 'space',
        raw: cap[0],
      };
    }
  }

  code(src: string): Tokens.Code | undefined {
    // Indentation cannot start a code block while a paragraph is open.
    // Let a possible GFM table header reach the table and paragraph rules.
    const last = this.lexer?.state.lastToken?.type;
    if (!this.options.pedantic && (last === 'def' || (this.options.gfm && (last === 'paragraph' || last === 'text')))) {
      return;
    }
    const cap = this.rules.block.code.exec(src);
    if (cap) {
      // A whitespace-only last line at the end of input is a blank line too.
      const raw = this.options.pedantic
        ? cap[0]
        : trimTrailingBlankLines(cap[0]).replace(this.rules.other.codeTrailingBlankLine, '');
      const text = raw.replace(this.rules.other.codeRemoveIndent, '');
      return {
        type: 'code',
        raw,
        codeBlockStyle: 'indented',
        text,
      };
    }
  }

  fences(src: string): Tokens.Code | undefined {
    const cap = this.rules.block.fences.exec(src);
    if (cap) {
      const raw = cap[0];
      const { state } = this.lexer;
      const body = literalTabs(src, cap[3] || '', state.lineColumn, cap[1]);
      let text = indentCodeCompensation(raw, body, this.rules, state.top && !state.inBlockquote);
      // The fence pattern consumes the final content newline outside the capture.
      // Keep it when the captured content ends in a blank line.
      if (cap[3] !== undefined && (text === '' || text.endsWith('\n'))) {
        text += '\n';
      }

      let lang = cap[2];
      if (lang) {
        // Only spaces and tabs surround the info string; other whitespace is data.
        let start = 0;
        let end = lang.length;
        while (start < end && (lang[start] === ' ' || lang[start] === '\t')) start++;
        while (end > start && (lang[end - 1] === ' ' || lang[end - 1] === '\t')) end--;
        lang = lang.slice(start, end).replace(this.rules.inline.anyPunctuation, '$1');
      }

      return {
        type: 'code',
        raw,
        lang,
        text,
      };
    }
  }

  heading(src: string): Tokens.Heading | undefined {
    const cap = this.rules.block.heading.exec(src);
    if (cap) {
      let text: string;
      if (this.options.pedantic) {
        text = cap[2].trim();
        if (this.rules.other.endingHash.test(text)) {
          text = rtrim(text, '#').trim();
        }
      } else {
        // CommonMark strips only spaces and tabs around the heading content,
        // and requires a space or tab before an optional closing # sequence.
        text = trimTrailingSpaceTabNewline(cap[2]);
        if (this.rules.other.endingHash.test(text)) {
          const trimmed = rtrim(text, '#');
          if (!trimmed || this.rules.other.endingSpaceTabChar.test(trimmed)) {
            text = trimTrailingSpaceTabNewline(trimmed);
          }
        }
        text = text.replace(this.rules.other.leadingSpaceTab, '');
      }

      return {
        type: 'heading',
        raw: rtrim(cap[0], '\n'),
        depth: cap[1].length,
        text,
        tokens: this.lexer.inline(text),
      };
    }
  }

  hr(src: string): Tokens.Hr | undefined {
    const cap = this.rules.block.hr.exec(src);
    if (cap) {
      return {
        type: 'hr',
        raw: rtrim(cap[0], '\n'),
      };
    }
  }

  blockquote(src: string): Tokens.Blockquote | undefined;
  blockquote(src: string, partial = false): Tokens.Blockquote | undefined {
    const cap = this.rules.block.blockquote.exec(src);
    if (cap) {
      // Get the rest before lexing any children or modifying the inline queue.
      if (partial && cap[0].length === src.length) return;
      const lines = rtrim(cap[0], '\n').split('\n');
      const total = lines.length;
      const textParts: string[] = [];
      const tokens: Token[] = [];
      const { pedantic, gfm } = this.options;
      const tables = gfm && !pedantic;
      const { state } = this.lexer;
      const { other } = this.rules;
      const { top, lineColumn, inBlockquote, lastToken } = state;
      // Stripping an outer marker can consume the last tab in a nested quote.
      const columns = !pedantic && ((inBlockquote && lineColumn) || cap[0].includes('\t'))
        ? new Map<number, Row>()
        : undefined;
      // Advance in the stripped text independently from the raw source.
      // Only a prefix and the block replaying it share their column map.
      let end = 0;
      let lineStart = 0;
      let offset = 0;
      let itemIndent = 0;
      let lookahead = 0;
      let replay: Tokens.List | Tokens.Blockquote | undefined;
      let trailing = '';

      spendLookahead(state, cap[0].length);

      state.inBlockquote = true;
      state.lineColumn = columns && columnLookup(columns, () => end - 1);
      try {
        while (lineStart < total) {
          let i = lineStart;
          if (replay) {
            // A replayed container often ends at the next quoted block.
            // Only built-in scanners can ask for more input.
            if (!pedantic && this[replay.type] === defaultReplay[replay.type]
              && (replay.type === 'list' || this.rules.block.blockquote === defaultQuote)) {
              let budget = lookahead || Math.max(64, replay.raw.length);
              while (i < total && budget > 0) budget -= lines[i++].length + 1;
            } else {
              i = total;
            }
          } else {
            // A lazy delimiter cannot turn preceding text into a table.
            while (i < total && !other.blockquoteStart.test(lines[i])) {
              if (i > lineStart && tables && other.tableDelimiterRow.test(lines[i])) break;
              i++;
            }
            while (i < total && other.blockquoteStart.test(lines[i])) i++;
          }

          // The normal path strips a marker in place. Only a quote with
          // tabs needs to expand indentation or track child columns.
          const chunk = lines.slice(lineStart, i);
          const origins: number[] | undefined = columns && [];
          // Parents count original lines, children count stripped lines.
          let source = offset;
          for (let j = 0; j < chunk.length; j++) {
            let line = chunk[j];
            if (line[0] === '>' || other.blockquoteStart.test(line)) {
              const width = line.indexOf('>') + 1;
              line = line.slice(width);
              const space = line[0] === ' ' || line[0] === '\t';
              if (origins) {
                const col = (lineColumn?.(src.length - source) ?? 0) + width;
                // Only consume the tab straddling the optional space after '>'.
                if (line[0] === '\t') {
                  line = expandTabs(line, col, 1);
                }
                origins[j] = col + Number(space);
              }
              if (space) line = line.slice(1);
            } else if (!replay && j && other.listSetextUnderline.test(line)) {
              line = '    ' + line.trimStart();
            } else if (replay?.type === 'list' && tables && other.tableDelimiterRow.test(line)) {
              line = line.trimStart();
            }
            source += lines[lineStart + j].length + 1;
            chunk[j] = line;
          }
          const prefixEnd = end;
          if (origins && columns) {
            const indent = replay?.type === 'blockquote' ? -1 : replay ? itemIndent : 0;
            const mapped = mapLines(chunk, origins, columns, this.rules, end, indent);
            end = mapped.offset;
            if (!replay) itemIndent = mapped.indent;
          }
          const currentText = chunk.join('\n');

          if (replay) {
            const prefix = replay.raw + trailing;
            const newText = prefix + '\n' + currentText;
            state.lastToken = tokens.at(-1);
            state.top = top;
            const token = i < total
              ? defaultReplay[replay.type].call(this, newText, true)
              : this[replay.type](newText) ?? replay;
            if (!token) {
              // Grow geometrically so a long container is still scanned in linear time.
              lookahead = 8 * (source - offset);
              end = prefixEnd;
              continue;
            }
            lookahead = 0;
            end = 0;
            columns?.clear();
            tokens.push(token);

            // Source and replay differ in marker widths, but not line counts.
            let count = token.raw.slice(prefix.length).split('\n').length - 1;
            if (replay.type === 'blockquote') {
              if (newText.slice(token.raw.length) === '\n') count = chunk.length;
              const text = textParts.pop()!;
              textParts.push(text.slice(0, Math.max(0, text.length - trailing.length - replay.text.length)) + (token as Tokens.Blockquote).text);
            }
            for (let j = 0; j < count; j++) {
              const line = lines[lineStart++];
              offset += line.length + 1;
              // Keep unmarked lines at their original indentation in the parent.
              if (replay.type === 'list') textParts.push(other.blockquoteStart.test(line) ? chunk[j] : line);
            }
            replay = undefined;
            if (lineStart === total || !other.blockquoteStart.test(lines[lineStart])) break;
            continue;
          }

          lineStart = i;
          offset = source;
          textParts.push(currentText);
          state.top = true;
          state.lastToken = lastToken;
          this.lexer.blockTokens(currentText, tokens, true);
          if (i === total) break;

          let index = tokens.length - 1;
          trailing = '';
          if (!pedantic) {
            while (tokens[index]?.type === 'space') trailing = tokens[index--].raw + trailing;
          }
          const type = tokens[index]?.type;
          if (quoteEnd.has(type)) break;
          // A lazy line only continues a paragraph, so a list whose last block is not a paragraph ends the blockquote.
          if (type === 'list' && !pedantic && !endsInParagraph(tokens)) break;
          if (type === 'blockquote' || type === 'list') {
            replay = tokens[index] as Tokens.Blockquote | Tokens.List;
            tokens.length = index;
          }
        }
      } finally {
        state.lineColumn = lineColumn;
        state.top = top;
        state.inBlockquote = inBlockquote;
        state.lastToken = lastToken;
      }
      return {
        type: 'blockquote',
        raw: src.slice(0, offset - 1),
        tokens,
        text: textParts.join('\n'),
      };
    }
  }

  list(src: string): Tokens.List | undefined;
  list(src: string, partial = false): Tokens.List | undefined {
    const { block, other } = this.rules;
    let cap = block.list.exec(src);
    if (cap) {
      const { state, inlineQueue } = this.lexer;
      const { pedantic, gfm } = this.options;
      const tables = gfm && !pedantic;
      // Inside a list item, paragraph lines are lexed as text tokens, so a list after one would
      // interrupt the paragraph. Only a non-empty list starting with a bullet or 1 can do that.
      // A definition with no intervening blank line is part of a paragraph too.
      const lastTokenType = state.lastToken?.type;
      if (!pedantic && (lastTokenType === 'text' || lastTokenType === 'def')
        && !other.listInterruptsParagraph.test(src)) {
        return;
      }

      const listSrc = src;
      const bull = cap[1].trim();
      const isOrdered = bull.length > 1;

      const list: Tokens.List = {
        type: 'list',
        raw: '',
        ordered: isOrdered,
        start: isOrdered ? +bull.slice(0, -1) : '',
        loose: false,
        items: [],
      };

      const itemRegex = other.listItemRegex(isOrdered
        ? '\\d{1,9}\\' + bull.slice(-1)
        : pedantic ? '[*+-]' : '\\' + bull);
      const { lineColumn, top, ahead: outerAhead } = state as LookaheadState;
      const quoteColumn: Column | undefined = !pedantic && state.inBlockquote ? lineColumn : undefined;
      const itemIndents: _Lexer['state']['lineColumn'][] = [];
      let endsWithBlankLine = false;
      // Quoted items already consumed indentation at their source columns.
      // Restoring from column zero would expand literal tabs a second time.
      // Leave custom fences and block extensions in control of their own text.
      const canRestoreTabs = !quoteColumn && !this.options.pedantic
        && this.fences === defaultBlockTokenizer.fences
        && !this.options.extensions?.block?.length;
      const fenceTabIndents: number[] = [];
      // Check if current bullet point can start a new List Item
      while (src && (cap = itemRegex.exec(src)) && !block.hr.test(src)) {
        let itemContents = '';
        let lazyRows: Set<number> | undefined;
        let lexedAhead = 0;
        let endedByRow = false;

        const parentIndent = !pedantic && lineColumn ? lineColumn(src.length) : 0;
        const itemSrc = src;
        src = src.slice(cap[0].length);

        const first = firstLine(cap[2]);
        const bulletIndent = cap[1].length;
        let line = pedantic
          ? expandTabs(first, bulletIndent)
          : expandTabs(first, parentIndent + bulletIndent, Infinity);
        let blankLine = other.blankLine.test(line);
        let nextLine = blankLine ? firstLine(src) : '';

        let padding = blankLine ? 1 : line.search(other.nonSpaceChar);
        if (padding > 4) padding = 1; // Indented code uses one marker space.
        const indent = pedantic ? 2 : bulletIndent + padding;
        const origins = quoteColumn ? [parentIndent + indent] : undefined;
        if (pedantic) {
          itemContents = line.replace(other.leadingSpaceTab, '');
        } else if (!blankLine) {
          // Later lines are checked relative to the item content.
          line = line.slice(padding);
          // the item's column is unknown inside a list item or a block quote
          if (state.top && !state.inBlockquote && line.includes('\t')) {
            line = expandNestedListMarkerTabs(line, indent, this.rules);
          }
          itemContents = line;
        }

        if (blankLine && other.blankLine.test(nextLine)) { // Items begin with at most one blank line
          // Consume every following blank line so a next item still continues the list
          do {
            src = src.slice(nextLine.length + 1);
            nextLine = firstLine(src);
          } while (src && other.blankLine.test(nextLine));
        } else if (src) {
          const nextBulletRegex = other.nextBulletRegex(indent);
          const hrRegex = other.hrRegex(indent);
          const fencesBeginRegex = other.fencesBeginRegex(indent);
          const headingBeginRegex = (pedantic ? other.pedanticHeadingBeginRegex : other.headingBeginRegex)(indent);
          const htmlBeginRegex = other.htmlBeginRegex(indent);
          const blockquoteBeginRegex = other.blockquoteBeginRegex(indent);

          // A lazy line continues a paragraph, so it is not checked for the start of a block
          let lineIsLazy = false;
          // Column of the paragraph text the item's last line surely continues; -1 if unsure, -2 after a fence or html block
          let textCol = pedantic ? -2 : -1;
          // Indent that keeps a lazy setext underline after indented text in that paragraph
          let textPad = 0;
          // Columns the nested list items take off a line before it reaches the paragraph at textCol; -1 if unsure
          let textListIndent = 0;
          // Whether one block quote marker, and nothing after it, opens that paragraph's block
          let textInQuote = false;
          // Whether no paragraph is open before the lines not yet checked, as at the start of the item or after a blank line
          let textClosed = true;
          // Where the lines of itemContents not yet checked for textCol start
          let textChecked = 0;
          // Code fence the item's lines leave open (see trackFence)
          let fence = '';

          // Check if following lines should be included in List Item
          while (src) {
            const rawLine = firstLine(src);
            nextLine = pedantic ? rawLine.replace(other.listReplaceNesting, '  ') : rawLine;
            if (nextBulletRegex.test(nextLine) || blockquoteBeginRegex.test(nextLine)
              || fencesBeginRegex.test(nextLine) || headingBeginRegex.test(nextLine)
              || htmlBeginRegex.test(nextLine) || hrRegex.test(nextLine)) {
              break;
            }
            const column = quoteColumn ? Math.max(0, quoteColumn(src.length)) : 0;
            // Quoted items can pass the original column to their children.
            // Consume only this item's indent, preserving tabs in literal text.
            const expandedLine = pedantic
              ? nextLine
              : expandTabs(quoteColumn?.row?.(src.length)?.line ?? nextLine, column, column ? indent : Infinity);

            const fourSpaces = expandedLine.startsWith('    ');
            const unquoted = !!origins && !column;
            const nextLineIndent = expandedLine.search(other.nonSpaceChar);
            const canDedent = nextLineIndent >= indent || other.blankLine.test(nextLine);
            const lazyIndent = unquoted || (!!origins && fourSpaces);

            // Without a quote marker even a deeply indented line must
            // qualify as a lazy paragraph continuation before joining the item.
            if (!unquoted && canDedent) {
              lineIsLazy = false;
              line = expandedLine.slice(indent);
              itemContents += '\n' + line;
            } else {
              if (blankLine) {
                break;
              }

              // A lazy continuation cannot start a table.
              const tableContinuation = tables && other.tableDelimiterRow.test(nextLine);
              let confirmedOpen = false;
              // Check each line added since the last lazy line once
              if (!pedantic && !lineIsLazy) {
                // A nested list can start a new paragraph after a code block or blank line.
                let betweenBlocks = false;
                let nestedFence = '';
                const rows = itemContents.slice(textChecked).split('\n');
                const lastColumn = origins?.at(-1) ?? 0;
                if (lastColumn > 0) line = expandTabs(line, lastColumn, 4);
                let row = -rows.length;
                for (const added of rows) {
                  const origin = origins?.at(row++);
                  fence = trackFence(fence, added, this.rules);
                  if (textCol === -2) {
                    continue;
                  }
                  const addedIndent = added.search(other.nonSpaceChar);
                  const textUnsure = (textCol === -1 || textListIndent < 0) && !textClosed;
                  textClosed = addedIndent < 0;
                  textChecked += added.length + 1;
                  if (nestedFence && (addedIndent < 0 || addedIndent >= textCol)) {
                    nestedFence = trackFence(nestedFence, added.slice(textCol), this.rules);
                    continue;
                  }
                  nestedFence = '';
                  if (tableContinuation && addedIndent < 0 && textCol > 0 && !textPad) {
                    betweenBlocks = true;
                    continue;
                  }
                  if (betweenBlocks && addedIndent >= textCol + 4) continue;
                  betweenBlocks = false;
                  if (addedIndent < 0) {
                    textCol = -1;
                    continue;
                  }
                  const addedText = added.slice(addedIndent);
                  // The table checks can keep textCol for a line that is not in the same nested list items
                  if (tableContinuation) textListIndent = -1;
                  // Indented code, plain text and an ordered list not starting at 1 cannot interrupt a paragraph
                  if (textCol >= 0) {
                    const baseIndent = textListIndent >= 0 ? textListIndent : textCol;
                    if (addedIndent >= baseIndent + 4 || isListText(addedText, other, tableContinuation)
                      || (tableContinuation && other.blockquoteListItemStart.test(addedText) && !other.listInterruptsParagraph.test(addedText))
                      // Outside a block quote that holds the paragraph such a list does start
                      || (addedIndent >= textCol && textListIndent === textCol && isOrderedText(addedText, other))
                      || (textInQuote && addedIndent >= baseIndent && addedText[0] === '>' && isOrderedText(addedText.replace(other.blockquoteSetextReplace2, ''), other))) {
                      continue;
                    }
                  }
                  textCol = -1;
                  // Text after list item or blockquote markers starts in a nested block
                  const expanded = tableContinuation || origins ? expandTabs(added, origin ?? parentIndent + indent) : added;
                  const [nested, listIndent] = expanded.includes('\t') ? [expanded, addedIndent] : skipNestedMarkers(expanded, hrRegex, this.rules);
                  const blockIndent = nested.search(other.nonSpaceChar);
                  if (blockIndent < 0) {
                    continue;
                  }
                  const text = nested.slice(blockIndent);
                  if (blockIndent < 4 && isListText(text, other, tableContinuation || unquoted)) {
                    textCol = expanded.length - text.length;
                    // A quote ends at a blank line. Only the enclosing list persists.
                    const quote = expanded.indexOf('>');
                    if ((tableContinuation || unquoted) && quote >= 0 && quote < textCol) textCol = quote;
                    // A nested block's tokenizer handles the underline as its own lazy line
                    textPad = nested === expanded ? textCol + 4 : 0;
                    textListIndent = listIndent;
                    textInQuote = quote === listIndent && expanded.lastIndexOf('>', textCol) === quote;
                    // After a line that may leave a paragraph open, a line that does not surely start a block may be
                    // its text instead. A link definition is not paragraph text that a lazy line continues here.
                    // The table checks take a pipe for text and end textCol at a quote, so those are unsure too
                    if ((textUnsure && addedText[0] !== '>' && !other.listInterruptsParagraph.test(addedText))
                      || block.def.test(text)
                      || (tableContinuation && (expanded.includes('|') || expanded.includes('>')))) {
                      textListIndent = -1;
                    }
                  } else if (tableContinuation && nested !== expanded && !other.blockquoteStart.test(expanded)) {
                    // After a nested heading or code block the next paragraph
                    // can still start at the nested list's content column.
                    if (text[0] === '<') {
                      const rest = nested + itemContents.slice(textChecked - 1);
                      if (block.html.exec(rest)?.[0] === rest) {
                        nestedFence = '?'; // HTML through the end of the item
                      }
                    } else {
                      nestedFence = other.blockquoteFenceOpen.exec(nested)?.[1] ?? '';
                    }
                    textCol = expanded.length - nested.length;
                    textPad = 0;
                    betweenBlocks = true;
                  } else if (blockIndent < 4 && '`~<'.includes(text[0])) { // a fence or html block may hold every later line
                    textCol = -2;
                  }
                }
                if (nestedFence || (fence && fence !== '?')) {
                  break;
                }
                // A line of only markers can end in an empty list item, which leaves no paragraph open.
                // In a replayed quote a line without a marker can only extend a paragraph.
                // Keep trailing tabs until we know whether that line belongs to the item.
                // Lex the item so far to find out, unless that was done for too much text already.
                // Only one lookahead is nested in another, so that deep lists don't use up the rest
                const replayed = unquoted && (itemContents.includes('\n') || line.includes('\t'));
                const probe = (replayed || other.onlyMarkers.test(line)) && (outerAhead
                  ? outerAhead.depth < 2 && this.lexer
                  : lookaheadLexer(this, replayed));
                if (probe) {
                  const text = replayed ? itemContents : trimTrailingSpaceTabNewline(itemContents);
                  // Each item has its own share, so no other item can use it up. It is enough to lex the
                  // item ahead once, with one nested item or blockquote of any length
                  const share = 2 * itemContents.length + 100;
                  const spare = outerAhead ? 0 : spareLookahead.get(inlineQueue) ?? 20000;
                  const ahead = outerAhead ?? { left: share + spare - lexedAhead, depth: 0 };
                  if (text.length <= ahead.left) {
                    const item = { text };
                    const columns = origins || lazyRows || tableContinuation || (tables && hasTabbedTable(text, other))
                      ? prepareItemColumns(item, this.rules, parentIndent + indent, origins, lazyRows)
                      : undefined;
                    confirmedOpen = canContinue(probe, item.text, ahead, columns);
                    if (!outerAhead) {
                      // The spare part is used last
                      lexedAhead = share - Math.max(ahead.left - spare, 0);
                      if (ahead.left < spare) spareLookahead.set(inlineQueue, Math.max(ahead.left, 0));
                    }
                    if (!confirmedOpen) {
                      // The item's children must see the columns that were used here
                      endedByRow = !!tableContinuation && text.includes('\t');
                      break;
                    }
                  }
                }
                if (betweenBlocks) {
                  textCol = -1;
                }
              }

              // The first line of an item always starts a block, which can be a
              // nested list item or block quote. Look past their markers to the
              // block a lazy line would continue. Tabs are left alone because
              // their width depends on the column they start at.
              let lastBlock = line;
              if (!pedantic && !itemContents.includes('\n') && !line.includes('\t')) {
                [lastBlock] = skipNestedMarkers(line, hrRegex, this.rules);
                if (other.blankLine.test(lastBlock)) { // empty list item or block quote
                  break;
                }
              }

              // paragraph continuation unless last line was a different block level element.
              // A lazy last line was paragraph text, and cutting the item indent off it
              // could make it look like the start of a block, so it is not checked
              const indented = !lineIsLazy && lastBlock.replace(other.tabCharGlobal, '    ').search(other.nonSpaceChar) >= 4;
              if (!lineIsLazy) {
                if ((indented && textCol < 0 && !confirmedOpen) || fencesBeginRegex.test(lastBlock) || headingBeginRegex.test(lastBlock)
                  || htmlBeginRegex.test(lastBlock) || hrRegex.test(lastBlock)) {
                  break;
                }
                if (!pedantic) {
                  // `line` is relative to the item content, so a block on it can be indented up to 3 spaces whatever
                  // the item indent is. A nested list item or blockquote on it, as in `- # heading` or `> ---`, holds
                  // a block that a lazy line cannot continue either, so check what follows those markers too.
                  const lastBlockLine = line.replace(other.nestedContainerMarkers, '');
                  if (block.fences.test(lastBlockLine) || block.heading.test(lastBlockLine) || block.hr.test(lastBlockLine)) {
                    break;
                  }
                }
              }

              // A lazy continuation can look like a setext underline after
              // list indentation is removed. Keep it in the paragraph.
              const setextContinuation = !pedantic
                && other.listSetextUnderline.test(nextLine)
                && (indented || lineIsLazy || (!nextLine.includes('\t') && block.lheading.test(`${line}\n${nextLine}`)));
              const nextLineText = expandedLine.slice(nextLineIndent);
              let continuation = setextContinuation
                ? ' '.repeat(indented ? textPad : (textCol >= 0 && !textPad ? 0 : 4)) + nextLine.trimStart()
                : lazyIndent ? expandedLine : nextLine;
              // A child must not reinterpret a lazy line as a new block.
              if (tableContinuation || lazyIndent) {
                (lazyRows ??= new Set()).add(itemContents.length + 1);
                if (tableContinuation) {
                  continuation = nextLine.trimStart();
                } else if (canDedent && !fourSpaces && !setextContinuation && this.def === defaultBlockTokenizer.def) {
                  // A definition inside the paragraph keeps its raw text. Remove
                  // this item's indent only after accepting the lazy line.
                  continuation = expandedLine.slice(indent);
                }
              } else if (textCol >= 0 && !textPad && textListIndent >= 0 && nextLineIndent >= 4 && textListIndent + 4 <= nextLineIndent + indent) {
                // A line indented 4+ columns cannot start a block, so it continues the nested block's
                // paragraph at textCol. Give it at least 4 columns past what the nested list items take off, so
                // their tokenizers cannot read it as the start of a block either. A block quote can hold more list
                // items, so do not move the line left there. Every nesting level copies the line, so it is not
                // made more than the item indent wider than in the source.
                // Without GFM, indented code in a block quote can end the text before a later line, so plain text
                // there, which cannot start a block, loses its indent instead
                continuation = !gfm && textCol > textListIndent && isListText(nextLineText, other)
                  ? nextLineText
                  : ' '.repeat(Math.max(textListIndent + 4, textCol > textListIndent ? nextLineIndent : 0)) + nextLineText;
              } else {
                const nestedItem = !pedantic && !lineIsLazy && fourSpaces
                  ? block.list.exec(line)
                  : null;
                if (nestedItem?.[2]) {
                  const markerWidth = nestedItem[1].length;
                  const content = expandTabs(nestedItem[2], markerWidth, Infinity);
                  const padding = content.search(other.nonSpaceChar);
                  if (padding > 0 && padding <= 4
                    && !other.nestedBlockMarker.test(content.slice(padding))
                    && nextLineIndent >= markerWidth + padding
                    && other.listInterruptsParagraph.test(expandedLine.slice(markerWidth + padding))) {
                    // Removing the nested item's indent must not turn lazy text into another list.
                    continuation = `    ${expandedLine}`;
                  }
                }
                // The nested tokenizers may be unsure after such a line, so do not pad the ones after it
                if (!isListText(nextLineText, other)) textListIndent = -1;
              }
              itemContents += '\n' + continuation;
              if (!canDedent || textCol === -2) textChecked = itemContents.length + 1;
              lineIsLazy = true;
            }

            origins?.push(column ? column + indent : 0);
            blankLine = other.blankLine.test(nextLine);

            src = src.slice(rawLine.length + 1);
          }
        }

        // Slice the consumed part of the item, preserving its original tabs.
        const raw = itemSrc.slice(0, itemSrc.length - src.length);

        if (!list.loose) {
          // If the previous item ended with a blank line, the list is loose
          list.loose = endsWithBlankLine;
          endsWithBlankLine = other.doubleBlankLine.test(raw);
        }

        const item: Tokens.ListItem = {
          type: 'list_item',
          raw,
          task: !!gfm && other.listIsTask.test(itemContents),
          loose: false,
          text: itemContents,
          tokens: [],
        };
        if (origins || lazyRows || endedByRow
          || (itemContents.includes('\t') && (itemContents.includes('>') || (tables && hasTabbedTable(itemContents, other))))) {
          itemIndents[list.items.length] = prepareItemColumns(item, this.rules, parentIndent + indent, origins, lazyRows);
        }
        list.items.push(item);
        if (canRestoreTabs) {
          fenceTabIndents.push(indent);
        }
      }

      // The last item may continue in the next chunk. Retry before queuing any inline tokens.
      if (partial && !src) return;

      // Do not consume newlines at end of final item. Alternatively, make itemRegex *start* with any newlines to simplify/speed up endsWithBlankLine logic
      const lastItem = list.items.at(-1);
      if (lastItem) {
        lastItem.raw = trimTrailingSpaceTabNewline(lastItem.raw);
        lastItem.text = trimTrailingSpaceTabNewline(lastItem.text);
      } else {
        // not a list since there were no items
        return;
      }
      list.raw = trimTrailingSpaceTabNewline(listSrc.slice(0, listSrc.length - src.length));

      // Looking ahead only needs the last block, so skip this list if another block follows
      if (outerAhead && src) {
        return list;
      }

      // Item child tokens handled here at end because we needed to have the final item to trim it first
      // First pass: tokenize items and finalize list.loose from spacers before placing checkboxes
      // Where each item's inline queue entries start, so the checkbox is removed from its own text
      const queueStarts: number[] = [];
      // blockTokens resets top when it finishes, so restore it for the tokens after this list
      for (let i = outerAhead ? list.items.length - 1 : 0; i < list.items.length; i++) {
        const item = list.items[i];
        state.top = false;
        queueStarts.push(inlineQueue.length);
        // Only expand marker tabs when the child tokenizer actually recognizes a
        // list. A marker-looking line inside fenced code must keep its tabs.
        state.lineColumn = itemIndents[i];
        try {
          spendLookahead(state, item.text.length);
          item.tokens = this.lexer.blockTokens(item.text, []);
        } finally {
          state.lineColumn = lineColumn;
          state.top = top;
        }
        if (outerAhead) {
          return list;
        }
        if (canRestoreTabs && item.raw.includes('\t') && item.tokens.some(t => t.type === 'code')) {
          restoreFenceTabs(item.tokens, item.text, item.raw, fenceTabIndents[i], other);
        }

        if (!list.loose) {
          for (const token of item.tokens) {
            if (token.type === 'space' && other.anyLine.test(token.raw)) {
              list.loose = true;
              break;
            }
          }
        }
      }

      // Second pass: place task checkboxes using the final list.loose
      for (let i = 0; i < list.items.length; i++) {
        const item = list.items[i];
        const itemToken = item.tokens[0];
        if (item.task && (itemToken?.type === 'text' || itemToken?.type === 'paragraph')) {
          // Remove checkbox markdown from item tokens
          item.text = item.text.replace(other.listReplaceTask, '');
          itemToken.raw = itemToken.raw.replace(other.listReplaceTask, '');
          itemToken.text = itemToken.text.replace(other.listReplaceTask, '');
          // The first token queued its text first, so its entry is found right away
          for (let j = queueStarts[i]; j < inlineQueue.length; j++) {
            if (inlineQueue[j].tokens === itemToken.tokens) {
              inlineQueue[j].src = inlineQueue[j].src.replace(other.listReplaceTask, '');
              break;
            }
          }

          const taskRaw = other.listTaskCheckbox.exec(item.raw);
          if (taskRaw) {
            const checkboxToken: Tokens.Checkbox = {
              type: 'checkbox',
              raw: taskRaw[0] + ' ',
              checked: taskRaw[0][1] === 'x' || taskRaw[0][1] === 'X',
            };
            item.checked = checkboxToken.checked;
            if (list.loose) {
              if (itemToken.tokens) {
                itemToken.raw = checkboxToken.raw + itemToken.raw;
                itemToken.text = checkboxToken.raw + itemToken.text;
                itemToken.tokens.unshift(checkboxToken);
              } else {
                item.tokens.unshift({
                  type: 'paragraph',
                  raw: checkboxToken.raw,
                  text: checkboxToken.raw,
                  tokens: [checkboxToken],
                });
              }
            } else {
              item.tokens.unshift(checkboxToken);
            }
          }
        } else if (item.task) {
          item.task = false;
        }
        if (list.loose) {
          item.loose = true;
          for (const token of item.tokens) {
            if (token.type === 'text') {
              token.type = 'paragraph';
            }
          }
        }
      }

      return list;
    }
  }

  html(src: string): Tokens.HTML | undefined {
    const cap = this.rules.block.html.exec(src);
    if (cap) {
      // an html block of type 7 cannot interrupt a paragraph, so a lazy
      // continuation line that starts one continues the paragraph instead.
      // Inside list items paragraph text is lexed line by line as text tokens.
      // A definition with no intervening blank line is part of a paragraph too.
      const lastTokenType = this.lexer.state.lastToken?.type;
      if (!this.options.pedantic && (lastTokenType === 'paragraph' || lastTokenType === 'text' || lastTokenType === 'def') && !this.rules.other.htmlBeginRegex(4).test(src)) {
        return;
      }

      const raw = trimTrailingBlankLines(cap[0]);
      // A blank line ends the block, but the newline ending its last line is part
      // of it. `trimTrailingBlankLines` drops that newline with the blank lines,
      // so restore it in the emitted text. `raw` is how much source the lexer
      // consumed, and stays as it is.
      const text = raw === cap[0] ? raw : raw + '\n';
      const token: Tokens.HTML = {
        type: 'html',
        block: true,
        raw,
        pre: cap[1] === 'pre' || cap[1] === 'script' || cap[1] === 'style',
        text: literalTabs(src, text, this.lexer.state.lineColumn),
      };
      return token;
    }
  }

  def(src: string): Tokens.Def | undefined {
    const cap = this.rules.block.def.exec(src);
    if (cap) {
      // outside angle brackets a link destination holds only balanced parentheses
      if (!this.rules.other.startAngleBracket.test(cap[2]) && findClosingBracket(cap[2], '()') !== -1) {
        return;
      }

      const tag = normalizeLabel(cap[1], this.options.pedantic);
      const href = cap[2] ? cap[2].replace(this.rules.other.hrefBrackets, '$1').replace(this.rules.inline.anyPunctuation, '$1') : '';
      const title = cap[3] ? cap[3].substring(1, cap[3].length - 1).replace(this.rules.inline.anyPunctuation, '$1') : cap[3];
      return {
        type: 'def',
        tag,
        raw: rtrim(cap[0], '\n'),
        href,
        title,
      };
    }
  }

  table(src: string): Tokens.Table | undefined {
    const { block, other } = this.rules;
    // Reject invalid headers before scanning a table body.
    let columns;
    if (this.options.gfm && !this.options.pedantic) {
      const header = src.includes('\n') && other.tableHeader.exec(src);
      if (!header) return;
      columns = tableColumns(header, this.rules);
      if (!columns || isLazyDelimiter(src, this.lexer?.state)) {
        // An extension can clip the paragraph after the delimiter. Only
        // the two matched lines need to survive that cut.
        if (this.lexer) this.lexer.state.rejectedTable = header[0];
        return;
      }
    }
    const cap = block.table.exec(src);
    if (!cap) return;
    columns ??= tableColumns(cap, this.rules);
    if (!columns) return;
    const [headers, aligns] = columns;
    const rows = cap[3] && other.tableContent.test(cap[3])
      ? cap[3].replace(other.tableRowBlankLine, '').split('\n')
      : [];

    const align: Tokens.Table['align'] = aligns.map(cell => {
      if (other.tableAlignRight.test(cell)) return 'right';
      if (other.tableAlignCenter.test(cell)) return 'center';
      if (other.tableAlignLeft.test(cell)) return 'left';
      return null;
    });
    const cells = (values: string[], header: boolean) => values.map((text, i) => ({
      text,
      tokens: this.lexer.inline(text),
      header,
      align: align[i],
    }));
    return {
      type: 'table',
      raw: rtrim(cap[0], '\n'),
      header: cells(headers, true),
      align,
      rows: rows.map(row => cells(splitCells(row, headers.length), false)),
    };
  }

  lheading(src: string): Tokens.Heading | undefined {
    const { block, other } = this.rules;
    const rule = !this.options.pedantic && this.lexer?.state.lastToken?.type === 'def'
      ? block.lheadingAfterDef
      : block.lheading;
    const cap = rule.exec(src);
    if (cap) {
      // A lazy delimiter is part of the heading. Only a real table interrupts it.
      if (this.options.gfm && !this.options.pedantic && other.tableDelimiter.test(cap[1])) {
        for (let start = 0, end; (end = cap[1].indexOf('\n', start)) >= 0; start = end + 1) {
          const header = other.tableHeader.exec(cap[1].slice(start));
          if (header && !isLazyDelimiter(src.slice(start), this.lexer?.state)) {
            if (tableColumns(header, this.rules)) {
              if (this.lexer) this.lexer.state.lheadingTableStop = src.length - start;
              return;
            }
            break;
          }
        }
      }
      let text = cap[1].trim();
      if (!this.options.pedantic && text.includes('\n')) {
        // Continuation lines have the same indentation rules as paragraphs.
        text = text.replace(other.setextContinuationIndent, '\n');
      }
      return {
        type: 'heading',
        raw: rtrim(cap[0], '\n'),
        depth: cap[2].charAt(0) === '=' ? 1 : 2,
        text,
        tokens: this.lexer.inline(text),
      };
    }
  }

  paragraph(src: string): Tokens.Paragraph | undefined {
    const { block, other } = this.rules;
    const rejected = this.lexer.state.rejectedTable;
    const rule = rejected && src.startsWith(rejected)
      ? getParagraphRule(block.paragraph)
      : block.paragraph;
    const cap = rule.exec(src);
    if (cap) {
      const line = cap[1].endsWith('\n') ? cap[1].slice(0, -1) : cap[1];
      // CommonMark strips leading whitespace from every line of a paragraph.
      // Only scan when a line can actually start with whitespace.
      const text = line.indexOf('\n') === -1 && line.charCodeAt(0) > 32
        ? line
        : line.replace(other.leadingSpaceTabGlobal, '');
      return {
        type: 'paragraph',
        raw: cap[0],
        text,
        tokens: this.lexer.inline(text),
      };
    }
  }

  text(src: string): Tokens.Text | undefined {
    const { block, other } = this.rules;
    const cap = block.text.exec(src);
    if (cap) {
      const state = this.lexer?.state;
      const gfm = this.options.gfm && !this.options.pedantic;
      // Indented code cannot interrupt a paragraph. Keep a table header's
      // indentation intact so that its first cell cannot start another block.
      const more = other.textIndentedContinuation.exec(src.slice(cap[0].length))?.[0] ?? '';
      let raw = cap[0] + more;
      if (more && gfm) {
        const start = raw.lastIndexOf('\n');
        const tail = src.slice(start + 1);
        if (tableColumns(other.tableHeader.exec(tail), this.rules) && !isLazyDelimiter(tail, state)) {
          raw = raw.slice(0, start);
        }
      }
      let text = raw;
      // Trim the padding left by a tab, but preserve a new paragraph's
      // original spaces after a blank line.
      const column: Column | undefined = !this.options.pedantic && state?.inBlockquote ? state.lineColumn : undefined;
      const quoted = column && (state.lastToken?.type !== 'space'
        || other.leadingSpaceTab.exec(column.row?.(src.length)?.line ?? '')?.[0].includes('\t'));
      // In GFM a definition can also leave an indented line to this paragraph.
      if (quoted || (gfm && (more || isLazyDelimiter(src, state)
        || (state?.lastToken?.type === 'text' && (state.inBlockquote || block.code.test(raw)))))) {
        text = raw.replace(other.leadingSpaceTabGlobal, '');
      } else if (more) {
        text = cap[0] + more.replace(other.codeRemoveIndent, '');
      }
      return {
        type: 'text',
        raw,
        text,
        tokens: this.lexer.inline(text),
      };
    }
  }

  escape(src: string): Tokens.Escape | undefined {
    if (src.charCodeAt(0) !== 92) return; // \\
    const cap = this.rules.inline.escape.exec(src);
    if (cap) {
      return {
        type: 'escape',
        raw: cap[0],
        text: cap[1],
      };
    }
  }

  tag(src: string): Tokens.Tag | undefined {
    if (src.charCodeAt(0) !== 60) return; // <
    if (this.rules.inline.tag === defaultInlineTag) {
      const frame = activeTagCloserHintFrame(this, src);
      if (frame && !hasPossibleTagCloser(frame, frame.src.length - src.length)) {
        return;
      }
    }
    const cap = this.rules.inline.tag.exec(src);
    if (cap) {
      if (!this.lexer.state.inLink && this.rules.other.startATag.test(cap[0])) {
        this.lexer.state.inLink = true;
      } else if (this.lexer.state.inLink && this.rules.other.endATag.test(cap[0])) {
        this.lexer.state.inLink = false;
      }
      if (!this.lexer.state.inRawBlock && this.rules.other.startPreScriptTag.test(cap[0])) {
        this.lexer.state.inRawBlock = true;
      } else if (this.lexer.state.inRawBlock && this.rules.other.endPreScriptTag.test(cap[0])) {
        this.lexer.state.inRawBlock = false;
      }

      return {
        type: 'html',
        raw: cap[0],
        inLink: this.lexer.state.inLink,
        inRawBlock: this.lexer.state.inRawBlock,
        block: false,
        text: cap[0],
      };
    }
  }

  link(src: string): Tokens.Link | Tokens.Image | undefined {
    // The link regex backtracks quadratically over unterminated-link inputs
    // like '[a](b'.repeat(n): at every '[' its greedy unquoted-href run
    // re-partitions the whole remainder while hunting for a ')' that never
    // comes. inlineTokens anchors one paren scan per run in
    // state.linkParenPossible; when it is false the regex cannot match, so
    // bail out before running it.
    if (this.lexer.state.linkParenPossible === false) {
      return undefined;
    }
    const first = src.charCodeAt(0);
    if (first !== 91 && first !== 33) return; // [ or !
    const cap = this.rules.inline.link.exec(src);
    if (cap) {
      const labelStart = cap[0].charAt(0) === '!' ? 2 : 1;
      if (!this.options.pedantic && isLabelEndInsideToken(src, cap[1], labelStart, this.rules, this)) {
        return;
      }

      // The link rule already skipped ASCII whitespace. A non-ASCII space
      // before "<" is part of a bare destination, not an opening delimiter.
      const destination = cap[2];
      if (!this.options.pedantic && this.rules.other.startAngleBracket.test(destination)) {
        // commonmark requires matching angle brackets
        if (!(this.rules.other.endAngleBracket.test(destination))) {
          return;
        }

        // ending angle bracket cannot be escaped
        const rtrimSlash = rtrim(destination.slice(0, -1), '\\');
        if ((destination.length - rtrimSlash.length) % 2 === 0) {
          return;
        }
      } else {
        // find closing parenthesis
        const lastParenIndex = findClosingBracket(cap[2], '()');
        if (lastParenIndex === -2) {
          // more open parens than closed
          return;
        }

        if (lastParenIndex > -1) {
          const start = cap[0].charAt(0) === '!' ? 5 : 4;
          const linkLen = start + cap[1].length + lastParenIndex;
          cap[2] = cap[2].substring(0, lastParenIndex);
          cap[0] = cap[0].substring(0, linkLen).trim();
          cap[3] = '';
        }
      }
      // The ')' that ends the match is the link closer only when it is not
      // escaped. `[foo](/url\)` has no closer; that paren is destination text.
      const unescaped = rtrim(cap[0].slice(0, -1), '\\');
      if ((cap[0].length - unescaped.length) % 2 === 0) {
        return;
      }
      let href = cap[2];
      let title = '';
      if (this.options.pedantic) {
        // split pedantic href and title
        const link = this.rules.other.pedanticHrefTitle.exec(href);

        if (link) {
          href = link[1];
          title = link[3];
        }
      } else {
        title = cap[3] ? cap[3].slice(1, -1) : '';
      }

      // Modern link rules already separate ASCII whitespace from the destination.
      // Other whitespace is destination content and must not be trimmed.
      if (this.options.pedantic) {
        href = href.trim();
      }
      if (this.rules.other.startAngleBracket.test(href)) {
        if (this.options.pedantic && !(this.rules.other.endAngleBracket.test(destination.trim()))) {
          // pedantic allows starting angle bracket without ending angle bracket
          href = href.slice(1);
        } else {
          href = href.slice(1, -1);
        }
      }
      return outputLink(cap, {
        href: href ? href.replace(this.rules.inline.anyPunctuation, '$1') : href,
        title: title ? title.replace(this.rules.inline.anyPunctuation, '$1') : title,
      }, cap[0], this.lexer, this.rules);
    }
  }

  reflink(src: string, links: Links): Tokens.Link | Tokens.Image | Tokens.Text | undefined {
    const first = src.charCodeAt(0);
    if (first !== 91 && first !== 33) return; // [ or !
    let cap;
    if ((cap = this.rules.inline.reflink.exec(src))
      || (cap = this.rules.inline.nolink.exec(src))) {
      const labelStart = cap[0].charAt(0) === '!' ? 2 : 1;
      if (!this.options.pedantic && isLabelEndInsideToken(src, cap[1], labelStart, this.rules, this)) {
        return;
      }

      const link = links[normalizeLabel(cap[2] || cap[1], this.options.pedantic)];
      if (!link) {
        const text = cap[0].charAt(0);
        return this.lexer.state.inRawBlock
          ? {
            type: 'text',
            raw: text,
            text,
            escaped: true,
          }
          : {
            type: 'text',
            raw: text,
            text,
          };
      }
      return outputLink(cap, link, cap[0], this.lexer, this.rules);
    }
  }

  emStrong(src: string, maskedSrc: string, prevChar = ''): Tokens.Em | Tokens.Strong | undefined {
    const delimChar = src[0];
    if (delimChar !== '*' && delimChar !== '_') return;
    // An override can fall back here at each position in a run the lexer would normally skip.
    const srcStart = maskedSrc.length - src.length;
    const lastPossibleEmStrongCloserIndex = cachedLastPossibleEmStrongCloserIndex(this, maskedSrc, delimChar);
    if (lastPossibleEmStrongCloserIndex <= srcStart) return;

    let match = this.rules.inline.emStrongLDelim.exec(src);
    if (!match) return;
    if (!match[1] && !match[2] && !match[3] && !match[4]) return;

    // A mid-run opener (for example the second star of an unmatched `**`) must
    // only pair with a delimiter that can only close, otherwise it steals the
    // opener of a later span (`**a*b*c` must be `**a<em>b</em>c`).
    const midRun = prevChar === delimChar;

    // The start of this delimiter run may already be behind src, either taken
    // as text after the whole run failed to match or used to close an earlier
    // span. Flanking and rules 9-10 are about the whole run, so find its start.
    // Pedantic follows markdown.pl, which has no such rules.
    let runStart = srcStart;
    while (!this.options.pedantic && runStart > 0 && maskedSrc[runStart - 1] === delimChar) {
      runStart--;
    }
    const runPrevChar = [...maskedSrc.slice(Math.max(0, runStart - 2), runStart)].at(-1) ?? '';
    // The other delimiter character counts as punctuation here (`_**a*`, `*_#_`)
    const runPrevPunct = runPrevChar === '*' || runPrevChar === '_' || this.rules.inline.punctuation.test(runPrevChar);
    if (runStart < srcStart) {
      prevChar = runPrevChar;
    }
    const prevPunct = runStart < srcStart
      ? runPrevPunct
      : prevChar === '*' || prevChar === '_' || this.rules.inline.punctuation.test(prevChar);

    // _ can't be between two alphanumerics. \p{L}\p{N} includes non-english alphabet/numbers as well;
    // \p{M} (Arabic harakat, Indic vowel signs) and \p{Cf} (RLM, LRM, ZWJ) are neither space nor punctuation
    if (match[4] && this.rules.other.unicodeAlphaNumeric.test(prevChar)) return;

    const nextChar = match[1] || match[3] || '';

    if (!nextChar || !prevChar || prevPunct) {
      // unicode Regex counts emoji as 1 char; spread into array for proper count (used multiple times below)
      const lLength = [...match[0]].length - 1;
      let rDelim, rLength, delimTotal = lLength, midDelimTotal = 0, midOpenTotal = 0, midOpenLength = 0, otherDelimIndex = 0;
      let innerOpenLength = 0;
      let innerClosed = false;
      let midCountsStale = false;
      const otherDelim = delimChar === '*' ? '_' : '*';

      // Rules 9-10 count the whole run, and also apply when the opener could
      // close as well (`a*b**`, where `*` is both left- and right-flanking).
      const runLength = srcStart - runStart + lLength;
      const openerCanClose = !this.options.pedantic && !!runPrevChar.trim()
        && (!!nextChar || (delimChar === '*' && !runPrevPunct));
      const endReg = delimChar === '*' ? this.rules.inline.emStrongRDelimAst : this.rules.inline.emStrongRDelimUnd;
      const emStrongCloserWindowStart = srcStart + lLength;
      if (lastPossibleEmStrongCloserIndex < emStrongCloserWindowStart) return;
      // Clip maskedSrc to same section of string as src (move to lexer?)
      maskedSrc = maskedSrc.slice(-1 * src.length + lLength);
      let lastPossibleEmStrongCloserIndexInWindow = lastPossibleEmStrongCloserIndex - emStrongCloserWindowStart;
      endReg.lastIndex = 0;

      while ((match = endReg.exec(maskedSrc)) !== null) {
        if (match.index > lastPossibleEmStrongCloserIndexInWindow) break;
        rDelim = match[1] || match[2] || match[3] || match[4] || match[5] || match[6];

        if (!rDelim) continue; // skip single * in __abc*abc__

        rLength = [...rDelim].length;

        // A closer used up by spans opened inside this run does not pair with
        // the run, so rules 9-10 do not apply to it (`a**b *c* d**`).
        const closesRun = rLength > delimTotal - lLength;
        // A delimiter that rules 9-10 kept from closing this run opened its
        // own span, and a later closer pairs with it first: `*a**b**` must be
        // `*a<strong>b</strong>`, not `<em>a**b*</em>` (rule 11: emphasis
        // cannot end with a literal `*`). A span of the other delimiter
        // character can remove that opener, so then keep the old pairing.
        let closesMid = rLength <= midOpenTotal && canPairRuns(midOpenLength, rLength);

        // A left-and-right delimiter that a span opened inside this run can
        // take closes that span, so rules 9-10 against this run do not apply
        // to it (`*a **b**c*`). A span of the other delimiter character can
        // change the pairing, and so can a delimiter that opened its own
        // span inside this run (`*x**b **c**d** y*`), so then keep the old
        // one. A mid-run opener keeps its early stop below, so `**a *b*c`
        // does not scan to the end.
        let closesInner = !closesRun && !midRun && !midOpenTotal && !midCountsStale && innerOpenLength > 0
          && !this.options.pedantic && !!(match[5] || match[6]) && canPairRuns(innerOpenLength, rLength);
        if (closesMid || closesInner) {
          while (otherDelimIndex < match.index && maskedSrc[otherDelimIndex] !== otherDelim) otherDelimIndex++;
          if (otherDelimIndex < match.index) {
            closesMid = false;
            closesInner = false;
          }
        }

        if (match[3] || match[4]) { // found another Left Delim
          delimTotal += rLength;
          innerOpenLength = rLength;
          continue;
        } else if ((!closesInner && (match[5] || match[6])) || (openerCanClose && closesRun)) { // either Left or Right Delim
          if (runLength % 3 && !((runLength + rLength) % 3)) { // CommonMark Emphasis Rules 9-10
            if (midRun && (match[5] || match[6])) {
              // A delimiter that can also open and cannot close this run
              // opens its own span; a later closer pairs with it, not with a
              // mid-run opener (`**a*a*` must be `**a<em>a</em>`).
              break;
            }
            if (closesMid) {
              midDelimTotal -= rLength;
              midOpenTotal -= rLength;
            } else {
              midDelimTotal += rLength;
              if (!this.options.pedantic && (match[5] || match[6])) {
                midOpenTotal += rLength;
                midOpenLength = rLength;
              }
            }
            continue;
          }
        }

        // In `*a**b** c*` the second `**` closes only the inner span. Try
        // just the next run for the outer span so unmatched openers don't
        // repeatedly scan the rest of the paragraph.
        // After a left-and-right delimiter closed an inner span, a closer
        // that no inner opener takes only closes the span opened after it,
        // and a later closer can still close the run (`*a **b**c**d** e*`).
        // That lasts until this closer takes that span, so later pairs keep
        // the early stop.
        const closesMidAfterInner = innerClosed && closesRun;
        if (closesMid && (closesMidAfterInner || delimTotal <= rLength)) {
          if (closesMidAfterInner) {
            midDelimTotal -= rLength;
            midOpenTotal -= rLength;
            innerClosed = false;
            continue;
          }
          if (rLength !== midOpenTotal || endReg.lastIndex > lastPossibleEmStrongCloserIndexInWindow) break;
          midOpenTotal = 0;
          midDelimTotal -= rLength;
          lastPossibleEmStrongCloserIndexInWindow = maskedSrc.indexOf(delimChar, endReg.lastIndex);
          continue;
        }

        delimTotal -= rLength;
        if (closesInner) innerClosed = true;
        // A closer that takes a mid-run span here leaves the counts above
        // that span, so stop trusting them (`*a *d *e**f** **x**y**z**`)
        if (closesMid) midCountsStale = true;
        // The inner opener this closer took is gone; the one below it is unknown
        innerOpenLength = 0;
        // Closing part of this run also closes the openers inside it
        if (closesRun) midOpenTotal = 0;

        if (delimTotal > 0) continue; // Haven't found enough closing delimiters

        // Remove extra characters. *a*** -> *a*
        rLength = Math.min(rLength, rLength + delimTotal + midDelimTotal);
        // char length can be >1 for unicode characters;
        const lastCharLength = [...match[0]][0].length;
        const raw = src.slice(0, lLength + match.index + lastCharLength + rLength);

        // Create `em` if smallest delimiter has odd char count. *a***
        if (Math.min(lLength, rLength) % 2) {
          const text = raw.slice(1, -1);
          return {
            type: 'em',
            raw,
            text,
            tokens: this.lexer.inlineTokens(text),
          };
        }

        // Create 'strong' if smallest delimiter has even char count. **a***
        const text = raw.slice(2, -2);
        return {
          type: 'strong',
          raw,
          text,
          tokens: this.lexer.inlineTokens(text),
        };
      }
    }
  }

  codespan(src: string): Tokens.Codespan | undefined {
    if (src.charCodeAt(0) !== 96) return; // `
    const frame = this.rules.inline.code === defaultInlineCode ? activeCodeCloserHintFrame(this, src) : undefined;
    const runLength = frame ? backtickRunLength(src, 0) : 0;
    if (frame?.unclosed?.has(runLength)) return;
    const cap = this.rules.inline.code.exec(src);
    if (!cap) {
      if (frame) (frame.unclosed ??= new Set()).add(runLength);
      return;
    }
    let text = cap[2].replace(this.rules.other.newLineCharGlobal, ' ');
    const hasNonSpaceChars = this.rules.other.nonSpaceChar.test(text);
    const hasSpaceCharsOnBothEnds = this.rules.other.startingSpaceChar.test(text) && this.rules.other.endingSpaceChar.test(text);
    if (hasNonSpaceChars && hasSpaceCharsOnBothEnds) {
      text = text.substring(1, text.length - 1);
    }
    return {
      type: 'codespan',
      raw: cap[0],
      text,
    };
  }

  br(src: string): Tokens.Br | undefined {
    const first = src.charCodeAt(0);
    if (first !== 32 && first !== 92 && first !== 10) return; // space, \\ or newline (breaks)
    const cap = this.rules.inline.br.exec(src);
    if (cap) {
      return {
        type: 'br',
        raw: cap[0],
      };
    }
  }

  del(src: string, maskedSrc: string, prevChar = ''): Tokens.Del | undefined {
    if (src.charCodeAt(0) !== 126) return; // ~
    const srcStart = maskedSrc.length - src.length;
    const lastPossibleDelCloserIndex = cachedLastPossibleDelCloserIndex(this, maskedSrc);
    if (lastPossibleDelCloserIndex <= srcStart) return;

    let match = this.rules.inline.delLDelim.exec(src);
    if (!match) return;

    const nextChar = match[1] || '';

    // inline.punctuation excludes `*` and `_`, and the lexer leaves prevChar
    // unchanged after a literal `_`, so check maskedSrc for a preceding `_`.
    if (!nextChar || !prevChar
      || prevChar === '*' || prevChar === '_'
      || (srcStart > 0 && maskedSrc[srcStart - 1] === '_')
      || this.rules.inline.punctuation.test(prevChar)) {
      // unicode Regex counts emoji as 1 char; spread into array for proper count
      const lLength = [...match[0]].length - 1;
      let rDelim, rLength, delimTotal = lLength;

      const endReg = this.rules.inline.delRDelim;
      const delCloserWindowStart = srcStart + lLength;
      if (lastPossibleDelCloserIndex < delCloserWindowStart) return;
      // Clip maskedSrc to same section of string as src
      maskedSrc = maskedSrc.slice(-1 * src.length + lLength);
      const lastPossibleDelCloserIndexInWindow = lastPossibleDelCloserIndex - delCloserWindowStart;
      endReg.lastIndex = 0;

      while ((match = endReg.exec(maskedSrc)) !== null) {
        if (match.index > lastPossibleDelCloserIndexInWindow) break;
        rDelim = match[1] || match[2] || match[3] || match[4] || match[5] || match[6];

        if (!rDelim) continue;

        rLength = [...rDelim].length;

        if (rLength !== lLength) continue;

        if (match[3] || match[4]) { // found another Left Delim
          delimTotal += rLength;
          continue;
        }

        delimTotal -= rLength;

        if (delimTotal > 0) continue; // Haven't found enough closing delimiters

        // Remove extra characters
        rLength = Math.min(rLength, rLength + delimTotal);
        // char length can be >1 for unicode characters
        const lastCharLength = [...match[0]][0].length;
        const raw = src.slice(0, lLength + match.index + lastCharLength + rLength);

        // Create del token - only single ~ or double ~~ supported
        const text = raw.slice(lLength, -lLength);
        return {
          type: 'del',
          raw,
          text,
          tokens: this.lexer.inlineTokens(text),
        };
      }
    }
  }

  autolink(src: string): Tokens.Link | undefined {
    if (src.charCodeAt(0) !== 60) return; // <
    const cap = this.rules.inline.autolink.exec(src);
    if (cap) {
      let text, href;
      if (cap[2] === '@') {
        text = cap[1];
        href = 'mailto:' + text;
      } else {
        text = cap[1];
        href = text;
      }

      return {
        type: 'link',
        raw: cap[0],
        text,
        href,
        autolink: true,
        tokens: [
          {
            type: 'text',
            raw: text,
            text,
          },
        ],
      };
    }
  }

  url(src: string): Tokens.Link | undefined {
    let cap;
    if (cap = this.rules.inline.url.exec(src)) {
      const isBareEmail = cap[2] === '@';
      const raw = isBareEmail ? cap[0] : cap[0].slice(0, findAutolinkEnd(cap[0]));
      const text = !cap[1] && raw.includes('\\') ? raw.replace(this.rules.inline.anyPunctuation, '$1') : raw;
      let href = text;
      if (isBareEmail) {
        href = 'mailto:' + text;
      } else if (cap[1] === 'www.') {
        href = 'http://' + text;
      }
      return {
        type: 'link',
        raw,
        text,
        href,
        autolink: true,
        tokens: [
          {
            type: 'text',
            raw: text,
            text,
          },
        ],
      };
    }
  }

  inlineText(src: string): Tokens.Text | undefined {
    return tokenizeText(src, this.rules.inline.text, this.lexer.state.inRawBlock);
  }
}

// Snapshot the built-in block methods, so overrides and later prototype patches are noticed
const { prototype } = _Tokenizer;
export const defaultBlockTokenizer = {
  space: prototype.space,
  code: prototype.code,
  fences: prototype.fences,
  heading: prototype.heading,
  hr: prototype.hr,
  blockquote: prototype.blockquote,
  list: prototype.list,
  html: prototype.html,
  def: prototype.def,
  table: prototype.table,
  lheading: prototype.lheading,
  paragraph: prototype.paragraph,
  text: prototype.text,
};
// Filled in by Lexer.ts, which imports this file
export const defaultBlockLexer: Partial<Pick<_Lexer, 'blockTokens' | 'inline'> & { Lexer: typeof _Lexer }> = {};

// A custom tokenizer must only see the final item. Check block boundaries
// in a replayed quote with the built-in block rules, without running callbacks.
function lookaheadLexer<P, R>(tokenizer: _Tokenizer<P, R>, replayed: boolean) {
  if (hasDefaultBlocks(tokenizer)) return tokenizer.lexer;
  if (!replayed) return;
  const lexer = new defaultBlockLexer.Lexer!<P, R>({ gfm: tokenizer.options.gfm });
  lexer.state.inBlockquote = true;
  if (!hasDefaultBlocks(lexer.tokenizer)) return;

  // Keep an overridden rule from closing the item during lookahead.
  // The extension may leave the underline, tag or table as paragraph text.
  for (const name of ['lheading', 'html', 'table'] as const) {
    if (tokenizer[name] !== defaultBlockTokenizer[name]) lexer.tokenizer[name] = () => undefined;
  }
  return lexer;
}

// Custom block handling must not see text that is only lexed ahead
function hasDefaultBlocks<P, R>(tokenizer: _Tokenizer<P, R>) {
  const { lexer } = tokenizer;
  const extensions = lexer.options?.extensions;
  if (lexer.tokenizer !== tokenizer || extensions?.block?.length || extensions?.startBlock?.length
    || lexer.blockTokens !== defaultBlockLexer.blockTokens || lexer.inline !== defaultBlockLexer.inline) {
    return false;
  }
  for (const name in defaultBlockTokenizer) {
    const method = name as keyof typeof defaultBlockTokenizer;
    if (tokenizer[method] !== defaultBlockTokenizer[method]) return false;
  }
  return true;
}

const defaultQuote = block.normal.blockquote;
const defaultReplay: Record<'list' | 'blockquote', (src: string, partial: boolean) => Tokens.List | Tokens.Blockquote | undefined> = defaultBlockTokenizer;

export function tokenizeText(src: string, rule: RegExp, escaped: boolean): Tokens.Text | undefined {
  const cap = rule.exec(src);
  if (cap) {
    return {
      type: 'text',
      raw: cap[0],
      // raw HTML keeps whatever it was written with, everywhere else a numeric
      // character reference stands for the character itself
      text: escaped ? cap[0] : decodeNumericCharacterReferences(cap[0]),
      escaped,
    };
  }
}
