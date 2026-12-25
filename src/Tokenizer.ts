import { _defaults } from './defaults.ts';
import {
  rtrim,
  splitCells,
  findClosingBracket,
  findAutolinkEnd,
  expandTabs,
  dedentColumns,
  expandBlockquoteTabs,
  closesFence,
  normalizeLabel,
  decodeNumericCharacterReferences,
  trimTrailingBlankLines,
  trimTrailingSpaceTabNewline,
  cachedLastPossibleEmStrongCloserIndex,
  cachedLastPossibleDelCloserIndex,
  activeTagCloserHintFrame,
  hasPossibleTagCloser,
  cachedLastPossibleCloserInRange,
} from './helpers.ts';
import { getParagraphRule, inline, type Rules } from './rules.ts';
import type { _Lexer } from './Lexer.ts';
import type { Links, Tokens, Token } from './Tokens.ts';
import type { MarkedOptions } from './MarkedOptions.ts';

// Snapshot the built-in regex instances so in-place mutations of `rules.inline`
// in CommonMark mode (which aliases `inline.normal`) bypass the closer guards.
export const defaultInlineTag = inline.normal.tag;
export const defaultInlineAutolink = inline.normal.autolink;

/**
 * Remove the bracket escapes that the label match consumed, but leave code
 * spans untouched: their content is literal, so a `\[` or `\]` inside a
 * code span is not an escape.
 */
function unescapeLinkLabel(label: string, rules: Rules): string {
  let result = '';
  for (let i = 0; i < label.length; i++) {
    if (label[i] === '`') {
      const code = rules.inline.code.exec(label.slice(i));
      if (code) {
        result += code[0];
        i += code[0].length - 1;
        continue;
      }
    }
    if (label[i] === '\\' && (label[i + 1] === '[' || label[i + 1] === ']')) {
      result += label[i + 1];
      i++;
      continue;
    }
    result += label[i];
  }
  return result;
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
  // Lex the raw label so escaped brackets stay literal instead of forming
  // nested links/images, and literal backslashes in escapes/HTML/autolinks survive.
  const tokens = lexer.inlineTokens(cap[1]);
  const textHasLink = lexer.state.linkEmitted;
  lexer.state.linkEmitted = outerLinkEmitted;
  lexer.state.inLink = outerInLink;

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

// Expand only leading tabs. The rest of a line can be literal code.
function expandIndent(line: string, column: number, other: Rules['other']) {
  return line.includes('\t') ? line.replace(other.leadingSpaceTab, ws => expandTabs(ws, column)) : line;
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
    const close = other.blockquoteFenceClose.exec(rawLines.at(-1)!)?.[1];
    if (!open) {
      continue;
    }
    const fenceIndent = other.indentCodeCompensation.exec(token.raw)?.[1].length ?? 0;
    const content = tabLines.slice(startLine + 1,
      startLine + rawLines.length - (close?.[0] === open[0] && close.length >= open.length ? 1 : 0));
    if (!content.some(line => line.includes('\t'))) {
      continue;
    }
    const restored = content.map(line => dedentColumns(line, itemIndent + fenceIndent)).join('\n');
    token.text = !restored || restored.endsWith('\n') ? restored + '\n' : restored;
  }
}

// Drop the list item and blockquote markers that open nested blocks at the start of a line
function skipNestedMarkers(line: string, hr: RegExp, rules: Rules) {
  let block = line;
  let marker;
  while (!hr.test(block) && (marker = rules.other.nestedBlockMarker.exec(block))) {
    block = block.slice(marker[0].length);
  }
  return block;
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

  for (let i = 0; i < label.length; i++) {
    if (label[i] === '\\') {
      i++;
      continue;
    }

    if (label[i] === '`') {
      const code = rules.inline.code.exec(label.slice(i));
      if (code) {
        i += code[0].length - 1;
        continue;
      }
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
export interface CachedDelimSpan {
  lLength: number;
  absEnd: number;
}

export interface CachedDelimFailure {
  sig: number;
  frameEnd: number;
}

export interface InlineDelimCache {
  matched?: Map<number, CachedDelimSpan>;
  failed?: Map<number, CachedDelimFailure>;
  rootMaskedSrc?: string;
  memoize?: boolean;
}

const CHAR_TILDE = 126;
const DELIM_CACHE_THRESHOLD = 4;

function checkDelimCache(
  cache: InlineDelimCache,
  pos: number,
  lLength: number,
  sig: number,
  frameEnd: number,
): number {
  const m = cache.matched?.get(pos);
  if (m && m.lLength === lLength && m.absEnd <= frameEnd) {
    return m.absEnd;
  }
  const f = cache.failed?.get(pos);
  return f && f.sig === sig && f.frameEnd === frameEnd ? -1 : 0;
}

function makeEmStrongSpan<ParserOutput, RendererOutput>(
  tokenizer: _Tokenizer<ParserOutput, RendererOutput>,
  len: number,
  raw: string,
  deferred: boolean,
): Tokens.Em | Tokens.Strong {
  const odd = len % 2;
  const text = odd ? raw.slice(1, -1) : raw.slice(2, -2);
  return {
    type: odd ? 'em' : 'strong',
    raw,
    text,
    tokens: deferred ? [] : tokenizer.lexer.inlineTokens(text),
  };
}

function popEmStrongFailCands(failCands: number[] | undefined, cap: number): void {
  if (failCands) {
    while (failCands.length > 0 && failCands[failCands.length - 1] > cap) {
      failCands.length -= 2;
    }
  }
}

function pushEmStrongFailCand(
  failCands: number[] | undefined,
  maskedSrc: string,
  match: RegExpExecArray,
  leadChar: string,
  candPos: number,
  threshold: number,
  rLength: number,
  runMod: number,
  midOpenTotal: number,
  openerCanClose: boolean,
  hasLeadingOrphan: boolean,
): void {
  if (!failCands || hasLeadingOrphan || threshold < 0 || midOpenTotal > 0 || (rLength % 3) !== runMod) return;
  const afterIdx = match.index + leadChar.length + rLength;
  if (leadChar !== '~' && maskedSrc[afterIdx] !== '~' && !!(match[5] || match[6]) === openerCanClose) {
    failCands.push(candPos, threshold);
  }
}

export function matchEmStrong<ParserOutput, RendererOutput>(
  tokenizer: _Tokenizer<ParserOutput, RendererOutput>,
  src: string,
  maskedSrc: string,
  prevChar = '',
  cache?: InlineDelimCache,
  rootOffset = 0,
  frameEnd = rootOffset + src.length,
): Tokens.Em | Tokens.Strong | undefined {
  const delimChar = src[0];
  if (delimChar !== '*' && delimChar !== '_') return;
  const srcStart = maskedSrc.length - src.length;
  const cacheRoot = cache?.rootMaskedSrc;
  const lastPossibleEmStrongCloserIndex = cacheRoot
    ? cachedLastPossibleCloserInRange(tokenizer, cacheRoot, delimChar, frameEnd) - rootOffset
    : cachedLastPossibleEmStrongCloserIndex(tokenizer, maskedSrc, delimChar);
  if (lastPossibleEmStrongCloserIndex <= srcStart) return;

  let match = tokenizer.rules.inline.emStrongLDelim.exec(src);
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
  while (!tokenizer.options.pedantic && runStart > 0 && maskedSrc[runStart - 1] === delimChar) {
    runStart--;
  }
  const runPrevChar = [...maskedSrc.slice(Math.max(0, runStart - 2), runStart)].at(-1) ?? '';
  // The other delimiter character counts as punctuation here (`_**a*`, `*_#_`)
  const runPrevPunct = runPrevChar === '*' || runPrevChar === '_' || tokenizer.rules.inline.punctuation.test(runPrevChar);
  if (runStart < srcStart) {
    prevChar = runPrevChar;
  }
  const prevPunct = runStart < srcStart
    ? runPrevPunct
    : prevChar === '*' || prevChar === '_' || tokenizer.rules.inline.punctuation.test(prevChar);

  // _ can't be between two alphanumerics. \p{L}\p{N} includes non-english alphabet/numbers as well;
  // \p{M} (Arabic harakat, Indic vowel signs) and \p{Cf} (RLM, LRM, ZWJ) are neither space nor punctuation
  if (match[4] && tokenizer.rules.other.unicodeAlphaNumeric.test(prevChar)) return;

  const nextChar = match[1] || match[3] || '';

  if (!nextChar || !prevChar || prevPunct) {
    // unicode Regex counts emoji as 1 char; spread into array for proper count (used multiple times below)
    const lLength = [...match[0]].length - 1;
    let rDelim;
    let rLength = 0;
    let delimTotal = lLength;
    let midDelimTotal = 0;
    let midOpenTotal = 0;
    let midOpenLength = 0;
    let otherDelimIndex = 0;
    const otherDelim = delimChar === '*' ? '_' : '*';

    const memoize = Boolean(cache?.memoize);
    let absOpenPos = 0;
    const runLength = srcStart - runStart + lLength;
    const openerCanClose = !tokenizer.options.pedantic && !!runPrevChar.trim()
      && (!!nextChar || (delimChar === '*' && !runPrevPunct));
    if (delimChar !== '*' && delimChar !== '_') return;

    let runMod = 0;
    let sig = 0;
    if (memoize) {
      absOpenPos = rootOffset + srcStart;
      runMod = runLength % 3;
      sig = lLength * 24 + (delimChar === '_' ? 12 : 0) + runMod * 4 + (midRun ? 2 : 0) + (openerCanClose ? 1 : 0);
      const cached = checkDelimCache(cache!, absOpenPos, lLength, sig, frameEnd);
      if (cached > 0) {
        return makeEmStrongSpan(tokenizer, lLength, src.slice(0, cached - absOpenPos), true);
      }
      if (cached < 0) {
        return;
      }
    }

    const endReg = delimChar === '*' ? tokenizer.rules.inline.emStrongRDelimAst : tokenizer.rules.inline.emStrongRDelimUnd;
    const emStrongCloserWindowStart = srcStart + lLength;
    if (lastPossibleEmStrongCloserIndex < emStrongCloserWindowStart) return;
    // Clip maskedSrc to same section of string as src (move to lexer?)
    maskedSrc = maskedSrc.slice(-1 * src.length + lLength);
    let lastPossibleEmStrongCloserIndexInWindow = lastPossibleEmStrongCloserIndex - emStrongCloserWindowStart;
    const absWinStart = rootOffset + emStrongCloserWindowStart;
    endReg.lastIndex = 0;

    let steps = 0;
    let brokeEarly = false;
    let hadRule910 = false;
    let nextOpenId = 0;
    let invAllBefore = -1;
    let invMod1Before = -1;
    let invMod2Before = -1;
    // openStack entries are [absPos, len, prevDelim, meta ((id << 3) | ((rLength % 3) << 1) | invalidated)];
    // failCands is a monotonic stack of [absPos, threshold] enabled after DELIM_CACHE_THRESHOLD steps.
    let openStack: number[] | undefined;
    let failCands: number[] | undefined;

    while ((match = endReg.exec(maskedSrc)) !== null) {
      if (match.index > lastPossibleEmStrongCloserIndexInWindow) break;
      rDelim = match[1] || match[2] || match[3] || match[4] || match[5] || match[6];

      if (!rDelim) continue; // skip single * in __abc*abc__

      rLength = [...rDelim].length;
      if (memoize && ++steps === DELIM_CACHE_THRESHOLD) {
        if (!midRun) {
          openStack = [];
        }
        failCands = [];
      }

      const leadChar = (openStack || failCands) ? [...match[0]][0] : '';
      const absDelimStart = (openStack || failCands) ? absWinStart + match.index + leadChar.length : 0;

      // A closer used up by spans opened inside this run does not pair with
      // the run, so rules 9-10 do not apply to it (`a**b *c* d**`).
      const closesRun = rLength > delimTotal - lLength;
      // A delimiter that rules 9-10 kept from closing this run opened its
      // own span, and a later closer pairs with it first: `*a**b**` must be
      // `*a<strong>b</strong>`, not `<em>a**b*</em>` (rule 11: emphasis
      // cannot end with a literal `*`). A span of the other delimiter
      // character can remove that opener, so then keep the old pairing.
      let closesMid = rLength <= midOpenTotal
        && !!((midOpenLength + rLength) % 3 || !(midOpenLength % 3 || rLength % 3));
      if (closesMid) {
        while (otherDelimIndex < match.index && maskedSrc[otherDelimIndex] !== otherDelim) otherDelimIndex++;
        closesMid = otherDelimIndex >= match.index;
      }

      const candMatch = (openStack && (match[3] || match[4]))
        || (failCands && (midRun ? rLength > lLength : rLength === lLength));
      let hasLeadingOrphan = false;
      if (candMatch) {
        let orphanIdx = match.index + leadChar.length + rLength;
        while (orphanIdx < maskedSrc.length && maskedSrc[orphanIdx] !== '*' && maskedSrc[orphanIdx] !== '_') {
          orphanIdx++;
        }
        hasLeadingOrphan = maskedSrc[orphanIdx] === otherDelim && maskedSrc[orphanIdx + 1] === otherDelim;
      }

      if (match[3] || match[4]) { // found another Left Delim
        if (openStack) {
          openStack.push(
            absDelimStart,
            rLength,
            delimTotal,
            (nextOpenId++ << 3) | ((rLength % 3) << 1) | ((midOpenTotal > 0 || hasLeadingOrphan) ? 1 : 0),
          );
        }
        delimTotal += rLength;
        if (failCands && (!midRun ? rLength === lLength : rLength > lLength)) {
          pushEmStrongFailCand(failCands, maskedSrc, match, leadChar, absDelimStart + rLength - lLength, delimTotal - lLength, rLength, runMod, midOpenTotal, openerCanClose, hasLeadingOrphan);
        }
        continue;
      } else if (match[5] || match[6] || (openerCanClose && closesRun)) { // either Left or Right Delim
        if (runLength % 3 && !((runLength + rLength) % 3)) { // CommonMark Emphasis Rules 9-10
          hadRule910 = true;
          if (midRun && (match[5] || match[6])) {
            // A delimiter that can also open and cannot close this run
            // opens its own span; a later closer pairs with it, not with a
            // mid-run opener (`**a*a*` must be `**a<em>a</em>`).
            brokeEarly = true;
            break;
          }
          invAllBefore = nextOpenId;
          popEmStrongFailCands(failCands, delimTotal - 1);
          if (closesMid) {
            midDelimTotal -= rLength;
            midOpenTotal -= rLength;
          } else {
            midDelimTotal += rLength;
            if (!tokenizer.options.pedantic && (match[5] || match[6])) {
              midOpenTotal += rLength;
              midOpenLength = rLength;
            }
          }
          continue;
        }
      }

      // shortcut: where this closer would end the scan, this run stays
      // unmatched even if a later closer could close it. Known gap:
      // `*a**b** c*` gives `*a<strong>b</strong> c*` where CommonMark gives
      // `<em>a<strong>b</strong> c</em>`; scanning on would make emphasis
      // quadratic.
      if (closesMid && delimTotal <= rLength) {
        if (rLength !== midOpenTotal || endReg.lastIndex > lastPossibleEmStrongCloserIndexInWindow) {
          brokeEarly = true;
          break;
        }
        invAllBefore = nextOpenId;
        popEmStrongFailCands(failCands, delimTotal - rLength - 1);
        midOpenTotal = 0;
        midDelimTotal -= rLength;
        lastPossibleEmStrongCloserIndexInWindow = maskedSrc.indexOf(delimChar, endReg.lastIndex);
        continue;
      }

      let preSubtractCap = delimTotal - 1;
      if (failCands) {
        if ((openerCanClose && !closesRun && !match[5] && !match[6] && runMod && !((runMod + rLength) % 3))
          || (midOpenTotal > 0 && !closesRun)) {
          preSubtractCap = Math.min(preSubtractCap, delimTotal - lLength - rLength);
        }
        if (closesMid) {
          preSubtractCap = Math.min(preSubtractCap, delimTotal - rLength - 1);
        }
      }

      if (closesMid) {
        invAllBefore = nextOpenId;
      }
      if (!tokenizer.options.pedantic && (match[5] || match[6])) {
        const conflictMod = rLength % 3;
        if (conflictMod === 2) invMod1Before = nextOpenId;
        else if (conflictMod === 1) invMod2Before = nextOpenId;
      }

      const oldDelim = delimTotal;
      delimTotal -= rLength;
      // Closing part of this run also closes the openers inside it
      if (closesRun) midOpenTotal = 0;

      if (memoize && openStack && openStack.length > 0) {
        let curDelim = oldDelim;
        let rem = rLength;
        let used = 0;
        const matchedMap = (cache!.matched ??= new Map<number, CachedDelimSpan>());
        while (openStack.length > 0 && delimTotal <= openStack[openStack.length - 2]) {
          const topMeta = openStack.pop()!;
          const topPrev = openStack.pop()!;
          const topLen = openStack.pop()!;
          const topPos = openStack.pop()!;
          const topId = topMeta >> 3;
          const topMod = (topMeta >> 1) & 3;
          const valid = (topMeta & 1) === 0
            && topId >= invAllBefore
            && !(topMod === 1 && topId < invMod1Before)
            && !(topMod === 2 && topId < invMod2Before);
          if (valid && curDelim === topPrev + topLen && rem >= topLen) {
            used += topLen;
            curDelim -= topLen;
            rem -= topLen;
            const topTrim = topLen % 2 ? 1 : 2;
            const spanEnd = absDelimStart + used;
            matchedMap.set(topPos, { lLength: topLen, absEnd: spanEnd });
            const remLen = topLen - topTrim;
            const remMod = remLen % 3;
            if (!hadRule910 && !(match[5] || match[6]) && remLen > 0 && remLen <= 2
              && !(remMod === 1 && topId < invMod1Before) && !(remMod === 2 && topId < invMod2Before)) {
              matchedMap.set(topPos + topTrim, { lLength: remLen, absEnd: spanEnd - topTrim });
            }
          } else {
            curDelim = delimTotal;
            rem = 0;
          }
        }
        if (openStack.length > 0) {
          const topIdx = openStack.length - 1;
          if (delimTotal < openStack[topIdx - 1] + openStack[topIdx - 2]) {
            openStack[topIdx] |= 1;
          }
        }
      }

      if (delimTotal > 0) {
        if (failCands) {
          popEmStrongFailCands(failCands, Math.min(preSubtractCap, delimTotal - 1));
          if ((match[5] || match[6]) && (!midRun ? rLength === lLength : rLength > lLength)) {
            pushEmStrongFailCand(failCands, maskedSrc, match, leadChar, absDelimStart + rLength - lLength, delimTotal - lLength, rLength, runMod, midOpenTotal, openerCanClose, hasLeadingOrphan);
          }
        }
        continue; // Haven't found enough closing delimiters
      }

      // Remove extra characters. *a*** -> *a*
      rLength = Math.min(rLength, rLength + delimTotal + midDelimTotal);
      // char length can be >1 for unicode characters;
      const lastCharLength = leadChar ? leadChar.length : [...match[0]][0].length;
      const raw = src.slice(0, lLength + match.index + lastCharLength + rLength);

      return makeEmStrongSpan(tokenizer, Math.min(lLength, rLength), raw, Boolean(cache));
    }

    if (!brokeEarly && failCands && failCands.length > 0 && memoize) {
      const failMap = (cache!.failed ??= new Map<number, CachedDelimFailure>());
      for (let k = 0; k < failCands.length; k += 2) {
        failMap.set(failCands[k], { sig, frameEnd });
      }
    }
  }
}

export function matchDel<ParserOutput, RendererOutput>(
  tokenizer: _Tokenizer<ParserOutput, RendererOutput>,
  src: string,
  maskedSrc: string,
  prevChar = '',
  cache?: InlineDelimCache,
  rootOffset = 0,
  frameEnd = rootOffset + src.length,
): Tokens.Del | undefined {
  if (src.charCodeAt(0) !== CHAR_TILDE) return; // ~
  const srcStart = maskedSrc.length - src.length;
  const cacheRoot = cache?.rootMaskedSrc;
  const lastPossibleDelCloserIndex = cacheRoot
    ? cachedLastPossibleCloserInRange(tokenizer, cacheRoot, '~', frameEnd) - rootOffset
    : cachedLastPossibleDelCloserIndex(tokenizer, maskedSrc);
  if (lastPossibleDelCloserIndex <= srcStart) return;

  let match = tokenizer.rules.inline.delLDelim.exec(src);
  if (!match) return;

  const nextChar = match[1] || '';

  if (!nextChar || !prevChar
    || prevChar === '*' || prevChar === '_'
    || (srcStart > 0 && maskedSrc[srcStart - 1] === '_')
    || tokenizer.rules.inline.punctuation.test(prevChar)) {
    // unicode Regex counts emoji as 1 char; spread into array for proper count
    const lLength = [...match[0]].length - 1;
    let rDelim;
    let rLength = 0;
    let delimTotal = lLength;
    let absOpenPos = 0;
    const memoize = Boolean(cache?.memoize);

    if (memoize) {
      absOpenPos = rootOffset + (maskedSrc.length - src.length);
      const cached = checkDelimCache(cache!, absOpenPos, lLength, -lLength, frameEnd);
      if (cached > 0) {
        const raw = src.slice(0, cached - absOpenPos);
        return {
          type: 'del',
          raw,
          text: raw.slice(lLength, -lLength),
          tokens: [],
        };
      }
      if (cached < 0) {
        return;
      }
    }

    const endReg = tokenizer.rules.inline.delRDelim;
    const delCloserWindowStart = srcStart + lLength;
    if (lastPossibleDelCloserIndex < delCloserWindowStart) return;
    // Clip maskedSrc to same section of string as src
    maskedSrc = maskedSrc.slice(-1 * src.length + lLength);
    const lastPossibleDelCloserIndexInWindow = lastPossibleDelCloserIndex - delCloserWindowStart;
    const absWinStart = rootOffset + delCloserWindowStart;
    endReg.lastIndex = 0;

    let steps = 0;
    // Flat [absPos, prevDelim, ...] stack enabled after DELIM_CACHE_THRESHOLD steps.
    let delStack: number[] | undefined;

    while ((match = endReg.exec(maskedSrc)) !== null) {
      if (match.index > lastPossibleDelCloserIndexInWindow) break;
      rDelim = match[1] || match[2] || match[3] || match[4] || match[5] || match[6];

      if (!rDelim) continue;

      rLength = [...rDelim].length;

      if (rLength !== lLength) continue;

      if (memoize && ++steps === DELIM_CACHE_THRESHOLD) {
        delStack = [];
      }

      if (match[3] || match[4]) { // found another Left Delim
        if (delStack) {
          const leadLen = [...match[0]][0].length;
          delStack.push(absWinStart + match.index + leadLen, delimTotal);
        }
        delimTotal += rLength;
        continue;
      }

      delimTotal -= rLength;

      if (memoize && delStack && delStack.length > 0 && delimTotal === delStack[delStack.length - 1]) {
        delStack.pop();
        const topPos = delStack.pop()!;
        const leadLen = [...match[0]][0].length;
        const matchedMap = (cache!.matched ??= new Map<number, CachedDelimSpan>());
        matchedMap.set(topPos, {
          lLength,
          absEnd: absWinStart + match.index + leadLen + lLength,
        });
      }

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
        tokens: cache ? [] : tokenizer.lexer.inlineTokens(text),
      };
    }

    if (delStack && delStack.length > 0 && memoize) {
      const failMap = (cache!.failed ??= new Map<number, CachedDelimFailure>());
      for (let i = 0; i < delStack.length; i += 2) {
        failMap.set(delStack[i], { sig: -lLength, frameEnd });
      }
    }
  }
}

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
      const raw = this.options.pedantic
        ? cap[0]
        : trimTrailingBlankLines(cap[0]);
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
      let text = indentCodeCompensation(raw, cap[3] || '', this.rules, this.lexer.state.top && !this.lexer.state.inBlockquote);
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
      let text = cap[2].trim();

      // remove trailing #s
      if (this.rules.other.endingHash.test(text)) {
        const trimmed = rtrim(text, '#');
        if (this.options.pedantic) {
          text = trimmed.trim();
        } else if (!trimmed || this.rules.other.endingSpaceTabChar.test(trimmed)) {
          // CommonMark requires a space or tab before trailing #s
          text = trimmed.trim();
        }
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

  blockquote(src: string): Tokens.Blockquote | undefined {
    const cap = this.rules.block.blockquote.exec(src);
    if (cap) {
      const lines = rtrim(cap[0], '\n').split('\n');
      const total = lines.length;
      const textParts: string[] = [];
      const tokens: Token[] = [];
      const { pedantic, gfm } = this.options;
      const tables = gfm && !pedantic;
      const { state } = this.lexer;
      const { other } = this.rules;
      const { top, lineColumn, inBlockquote, lastToken } = state;
      const tabs = cap[0].includes('\t');
      const columns = lineColumn && tabs ? new Map<number, number>() : undefined;
      // Advance in the stripped text independently from the raw source.
      // Both offsets keep increasing when a nested list or quote is replayed.
      let end = 0;
      let lineStart = 0;
      let offset = 0;
      let replay: Tokens.List | Tokens.Blockquote | undefined;
      let trailing = '';

      state.inBlockquote = true;
      state.lineColumn = columns && (remaining => columns.get(end - 1 - remaining) ?? 0);
      try {
        while (lineStart < total) {
          // A lazy delimiter cannot turn preceding text into a table.
          // Replay consumes the remaining input with the prefix's column map.
          let i = replay ? total : lineStart;
          while (i < total && !other.blockquoteStart.test(lines[i])) {
            if (i > lineStart && tables && other.tableDelimiterRow.test(lines[i])) break;
            i++;
          }
          while (i < total && other.blockquoteStart.test(lines[i])) i++;

          // The normal path strips a marker in place. Only a quote with
          // tabs needs to expand indentation or track child columns.
          const chunk = lines.slice(lineStart, i);
          if (tabs && !replay && top && !inBlockquote) expandBlockquoteTabs(chunk);
          // Parents count original lines, children count stripped lines.
          let source = offset;
          for (let j = 0; j < chunk.length; j++) {
            let line = chunk[j];
            if (line[0] === '>' || other.blockquoteStart.test(line)) {
              const width = line.indexOf('>') + 1;
              line = line.slice(width);
              const space = line[0] === ' ' || line[0] === '\t';
              if (tabs) {
                const col = (lineColumn?.(src.length - source) ?? 0) + width;
                if (line[0] === '\t' && replay?.type !== 'blockquote') line = expandIndent(line, col, other);
                columns?.set(end, col + Number(space));
              }
              if (space) line = line.slice(1);
            } else if (!replay && j && other.listSetextUnderline.test(line)) {
              line = '    ' + line.trimStart();
            } else if (replay?.type === 'list' && tables && other.tableDelimiterRow.test(line)) {
              line = line.trimStart();
            }
            source += lines[lineStart + j].length + 1;
            end += line.length + 1;
            chunk[j] = line;
          }
          const currentText = chunk.join('\n');

          if (replay) {
            const prefix = replay.raw + trailing;
            const newText = prefix + '\n' + currentText;
            state.lastToken = tokens.at(-1);
            state.top = top;
            const token = this[replay.type](newText)!;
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
          if (type === 'list' && !pedantic && !endsInParagraph((tokens[index] as Tokens.List).items.at(-1)?.tokens)) break;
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

  list(src: string): Tokens.List | undefined {
    const { block, other } = this.rules;
    let cap = block.list.exec(src);
    if (cap) {
      const { state, inlineQueue } = this.lexer;
      const { pedantic, gfm } = this.options;
      const tables = gfm && !pedantic;
      // Inside a list item, paragraph lines are lexed as text tokens, so a list after one would
      // interrupt the paragraph. Only a non-empty list starting with a bullet or 1 can do that
      if (!pedantic && state.lastToken?.type === 'text'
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
      const { lineColumn, top } = state;
      const itemIndents: _Lexer['state']['lineColumn'][] = [];
      let endsWithBlankLine = false;
      // Fenced code tabs can be restored from each item's raw source (see
      // restoreFenceTabs), but never over a custom fences tokenizer or
      // block extension, whose code text is its own. Only the item indents
      // are recorded here; whether an item needs restoring is decided from
      // the item itself once it is tokenized.
      const canRestoreTabs = !this.options.pedantic
        && this.fences === _Tokenizer.prototype.fences
        && !this.options.extensions?.block?.length;
      const fenceTabIndents: number[] = [];
      // Check if current bullet point can start a new List Item
      while (src && (cap = itemRegex.exec(src)) && !block.hr.test(src)) {
        let itemContents = '';
        let lazyRows: Set<number> | undefined;

        const parentIndent = lineColumn?.(src.length) ?? 0;
        const itemSrc = src;
        src = src.slice(cap[0].length);

        const first = firstLine(cap[2]);
        const bulletIndent = cap[1].length;
        let line = pedantic
          ? expandTabs(first, bulletIndent)
          : expandIndent(first, parentIndent + bulletIndent, other);
        let blankLine = other.blankLine.test(line);
        let nextLine = blankLine ? firstLine(src) : '';

        let padding = blankLine ? 1 : line.search(other.nonSpaceChar);
        if (padding > 4) padding = 1; // Indented code uses one marker space.
        const indent = pedantic ? 2 : bulletIndent + padding;
        if (pedantic) {
          itemContents = line.replace(other.leadingSpaceTab, '');
        } else if (!blankLine) {
          // Later lines are checked relative to the item content.
          line = line.slice(padding);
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
            const nextLineWithoutTabs = pedantic ? nextLine : expandIndent(nextLine, 0, other);

            if (nextLineWithoutTabs.search(other.nonSpaceChar) >= indent || other.blankLine.test(nextLine)) { // Dedent if possible
              itemContents += '\n' + nextLineWithoutTabs.slice(indent);
              lineIsLazy = false;
            } else {
              // not enough indentation
              if (blankLine) {
                break;
              }

              // A lazy continuation cannot start a table.
              const tableContinuation = tables && other.tableDelimiterRow.test(nextLine);
              // Check each line added since the last lazy line once
              if (!pedantic && !lineIsLazy) {
                // A nested list can start a new paragraph after a code block or blank line.
                let betweenBlocks = false;
                let nestedFence = '';
                for (const added of itemContents.slice(textChecked).split('\n')) {
                  fence = trackFence(fence, added, this.rules);
                  if (textCol === -2) {
                    continue;
                  }
                  const addedIndent = added.search(other.nonSpaceChar);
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
                  // Indented code and plain text cannot interrupt a paragraph
                  if (textCol >= 0 && addedIndent >= 0) {
                    const content = added.slice(addedIndent);
                    if (addedIndent >= textCol + 4 || isListText(content, other, tableContinuation)
                      || (tableContinuation && other.blockquoteListItemStart.test(content) && !other.listInterruptsParagraph.test(content))) {
                      continue;
                    }
                  }
                  textCol = -1;
                  // Text after list item or blockquote markers starts in a nested block
                  const expanded = tableContinuation ? expandTabs(added, parentIndent + indent) : added;
                  const nested = expanded.includes('\t') ? expanded : skipNestedMarkers(expanded, hrRegex, this.rules);
                  const blockIndent = nested.search(other.nonSpaceChar);
                  if (blockIndent < 0) {
                    continue;
                  }
                  const text = nested.slice(blockIndent);
                  if (blockIndent < 4 && isListText(text, other, tableContinuation)) {
                    textCol = expanded.length - text.length;
                    // A quote ends at a blank line. Only the enclosing list persists.
                    const quote = expanded.indexOf('>');
                    if (tableContinuation && quote >= 0 && quote < textCol) textCol = quote;
                    // A nested block's tokenizer handles the underline as its own lazy line
                    textPad = nested === expanded ? textCol + 4 : 0;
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
                lastBlock = skipNestedMarkers(line, hrRegex, this.rules);
                if (other.blankLine.test(lastBlock)) { // empty list item or block quote
                  break;
                }
              }

              // paragraph continuation unless last line was a different block level element.
              // A lazy last line was paragraph text, and cutting the item indent off it
              // could make it look like the start of a block, so it is not checked
              const indented = !lineIsLazy && lastBlock.replace(other.tabCharGlobal, '    ').search(other.nonSpaceChar) >= 4;
              if (!lineIsLazy) {
                if ((indented && textCol < 0) || fencesBeginRegex.test(lastBlock) || headingBeginRegex.test(lastBlock)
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
              let continuation = setextContinuation
                ? ' '.repeat(indented ? textPad : (textCol >= 0 && !textPad ? 0 : 4)) + nextLine.trimStart()
                : nextLine;
              if (tableContinuation) {
                // A child list sees the unindented row as lazy too. When this
                // item owns the paragraph, table() checks the exact row offset.
                (lazyRows ??= new Set()).add(itemContents.length + 1);
                continuation = nextLine.trimStart();
              }
              const nestedItem = !pedantic && !lineIsLazy && nextLineWithoutTabs.startsWith('    ')
                ? block.list.exec(line)
                : null;
              if (nestedItem?.[2]) {
                const markerWidth = nestedItem[1].length;
                const content = expandIndent(nestedItem[2], markerWidth, other);
                const padding = content.search(other.nonSpaceChar);
                if (padding > 0 && padding <= 4
                  && !other.nestedBlockMarker.test(content.slice(padding))
                  && nextLineWithoutTabs.search(other.nonSpaceChar) >= markerWidth + padding
                  && other.listInterruptsParagraph.test(nextLineWithoutTabs.slice(markerWidth + padding))) {
                  // Removing the nested item's indent must not turn lazy text into another list.
                  continuation = `    ${nextLineWithoutTabs}`;
                }
              }
              itemContents += '\n' + continuation;
              textChecked = itemContents.length + 1;
              lineIsLazy = true;
            }

            blankLine = other.blankLine.test(nextLine);

            src = src.slice(rawLine.length + 1);
            line = nextLineWithoutTabs.slice(indent);
          }
        }

        // Slice the consumed part of the item, preserving its original tabs.
        const raw = itemSrc.slice(0, itemSrc.length - src.length);

        if (!list.loose) {
          // If the previous item ended with a blank line, the list is loose
          list.loose = endsWithBlankLine;
          endsWithBlankLine = other.doubleBlankLine.test(raw);
        }

        // The last item can lose trailing whitespace before child tokenization.
        // Resolve offsets against its final text, including repeated identical rows.
        if (lazyRows || (tables && itemContents.includes('\t')
          && itemContents.split('\n').some(line =>
            other.tableDelimiterRow.test(line.trimStart().replace(other.nestedContainerMarkers, ''))))) {
          const index = list.items.length;
          itemIndents[index] = remaining => lazyRows?.has(list.items[index].text.length - remaining) ? -1 : parentIndent + indent;
        }
        list.items.push({
          type: 'list_item',
          raw,
          task: !!gfm && other.listIsTask.test(itemContents),
          loose: false,
          text: itemContents,
          tokens: [],
        });
        if (canRestoreTabs) {
          fenceTabIndents.push(indent);
        }
      }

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

      // Item child tokens handled here at end because we needed to have the final item to trim it first
      // First pass: tokenize items and finalize list.loose from spacers before placing checkboxes
      // Where each item's inline queue entries start, so the checkbox is removed from its own text
      const queueStarts: number[] = [];
      // blockTokens resets top when it finishes, so restore it for the tokens after this list
      for (let i = 0; i < list.items.length; i++) {
        const item = list.items[i];
        state.top = false;
        queueStarts.push(inlineQueue.length);
        // Only expand marker tabs when the child tokenizer actually recognizes a
        // list. A marker-looking line inside fenced code must keep its tabs.
        state.lineColumn = itemIndents[i];
        try {
          item.tokens = this.lexer.blockTokens(item.text, []);
        } finally {
          state.lineColumn = lineColumn;
          state.top = top;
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
      const lastTokenType = this.lexer.state.lastToken?.type;
      if (!this.options.pedantic && (lastTokenType === 'paragraph' || lastTokenType === 'text') && !this.rules.other.htmlBeginRegex(4).test(src)) {
        return;
      }

      const raw = trimTrailingBlankLines(cap[0]);
      const token: Tokens.HTML = {
        type: 'html',
        block: true,
        raw,
        pre: cap[1] === 'pre' || cap[1] === 'script' || cap[1] === 'style',
        text: raw,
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
      if (gfm && (more || isLazyDelimiter(src, state) || (state?.inBlockquote && state.lastToken?.type === 'text'))) {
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
      if (frame && !hasPossibleTagCloser(frame, frame.currentOffset ?? (frame.src.length - src.length))) {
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

      const trimmedUrl = cap[2].trim();
      if (!this.options.pedantic && this.rules.other.startAngleBracket.test(trimmedUrl)) {
        // commonmark requires matching angle brackets
        if (!(this.rules.other.endAngleBracket.test(trimmedUrl))) {
          return;
        }

        // ending angle bracket cannot be escaped
        const rtrimSlash = rtrim(trimmedUrl.slice(0, -1), '\\');
        if ((trimmedUrl.length - rtrimSlash.length) % 2 === 0) {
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
        if (this.options.pedantic && !(this.rules.other.endAngleBracket.test(trimmedUrl))) {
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
        return {
          type: 'text',
          raw: text,
          text,
        };
      }
      return outputLink(cap, link, cap[0], this.lexer, this.rules);
    }
  }

  emStrong(src: string, maskedSrc: string, prevChar = ''): Tokens.Em | Tokens.Strong | undefined {
    return matchEmStrong(this, src, maskedSrc, prevChar);
  }

  codespan(src: string): Tokens.Codespan | undefined {
    if (src.charCodeAt(0) !== 96) return; // `
    const cap = this.rules.inline.code.exec(src);
    if (cap) {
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
    return matchDel(this, src, maskedSrc, prevChar);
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
      let text, href;
      if (cap[2] === '@') {
        text = cap[0];
        href = 'mailto:' + text;
      } else {
        // do extended autolink path validation
        text = cap[0].slice(0, findAutolinkEnd(cap[0]));
        if (cap[1] === 'www.') {
          href = 'http://' + text;
        } else {
          href = text;
        }
      }
      return {
        type: 'link',
        raw: text,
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
