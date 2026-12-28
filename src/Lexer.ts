import { _Tokenizer, defaultBlockLexer, defaultBlockTokenizer, defaultInlineAnyPunctuationOutsideCode, defaultInlineAutolink, defaultInlineTag, tokenizeText } from './Tokenizer.ts';
import { _defaults } from './defaults.ts';
import { other, block, inline, getEmailRules } from './rules.ts';
import {
  beginInlineCloserScan,
  cachedCloseableEmStrongCharsAfter,
  cachedLastPossibleDelCloserIndex,
  cachedLastPossibleEmStrongCloserIndex,
  endInlineCloserScan,
  findClosingBracket,
  findCodeCloser,
  hasPossibleTagCloser,
  normalizeLabel,
  rtrim,
} from './helpers.ts';
import type { CodeCloserHintFrame, TagCloserHintFrame } from './helpers.ts';
import type { Links, Token, TokensList, Tokens } from './Tokens.ts';
import type { MarkedOptions } from './MarkedOptions.ts';

const CHAR_TAB = 9; // \t
const CHAR_LF = 10; // \n
const CHAR_SPACE = 32; // ' '
const CHAR_EXCLAMATION = 33; // !
const CHAR_HASH = 35; // #
const CHAR_ASTERISK = 42; // *
const CHAR_PLUS = 43; // +
const CHAR_HYPHEN = 45; // -
const CHAR_ZERO = 48; // 0
const CHAR_NINE = 57; // 9
const CHAR_LT = 60; // <
const CHAR_GT = 62; // >
const CHAR_UPPER_F = 70; // F
const CHAR_UPPER_H = 72; // H
const CHAR_LBRACKET = 91; // [
const CHAR_BACKSLASH = 92; // \
const CHAR_UNDERSCORE = 95; // _
const CHAR_BACKTICK = 96; // `
const CHAR_LOWER_F = 102; // f
const CHAR_LOWER_H = 104; // h
const CHAR_LOWER_M = 109; // m
const CHAR_LOWER_W = 119; // w
const CHAR_LOWER_X = 120; // x
const CHAR_TILDE = 126; // ~

// Snapshot the built-in block/inline rule sets and default tokenizer methods so
// in-place rule mutations or post-import prototype patches bypass fast paths.
const defaultBlockNormal = { ...block.normal };
const defaultBlockGfm = { ...block.gfm };
const defaultBlockPedantic = { ...block.pedantic };
const defaultInlineNormal = { ...inline.normal };
const defaultInlineGfm = { ...inline.gfm };
const defaultInlineBreaks = { ...inline.breaks };
const defaultInlinePedantic = { ...inline.pedantic };
const defaultInlineBlockSkip = inline.normal.blockSkip;
const defaultInlineReflinkSearch = inline.normal.reflinkSearch;
const defaultTokenizer = {
  ...defaultBlockTokenizer,
  emStrong: _Tokenizer.prototype.emStrong,
  del: _Tokenizer.prototype.del,
  escape: _Tokenizer.prototype.escape,
  tag: _Tokenizer.prototype.tag,
  link: _Tokenizer.prototype.link,
  reflink: _Tokenizer.prototype.reflink,
  codespan: _Tokenizer.prototype.codespan,
  br: _Tokenizer.prototype.br,
  autolink: _Tokenizer.prototype.autolink,
  url: _Tokenizer.prototype.url,
  inlineText: _Tokenizer.prototype.inlineText,
};

function hasLinks(links: Links | undefined): boolean {
  if (!links) return false;
  for (const key in links) {
    if (Object.hasOwn(links, key)) return true;
  }
  return false;
}

/**
 * Mask escapes outside code spans and backticks inside them, like replacing
 * `anyPunctuationOutsideCode`, but look for the closer of each backtick run
 * length only until one is missing. Escaped backticks can cut many runs short,
 * and scanning to the end of the source for each of them is quadratic.
 */
function maskEscapes(src: string): string {
  const { backtickRunOrEscape } = other;
  const unclosed = new Set<number>();
  let masked = '';
  let last = 0;
  let match: RegExpExecArray | null;
  backtickRunOrEscape.lastIndex = 0;
  while ((match = backtickRunOrEscape.exec(src))) {
    const start = match.index;
    const length = match[0].length;
    if (match[1]) {
      masked += src.slice(last, start) + '+'.repeat(length);
      last = start + length;
    } else if (!unclosed.has(length)) {
      const closer = findCodeCloser(src, start + length, length);
      if (closer === -1) {
        unclosed.add(length);
      } else {
        masked += src.slice(last, start + length) + src.slice(start + length, closer).replaceAll('`', '+');
        last = closer;
        backtickRunOrEscape.lastIndex = closer + length;
      }
    }
  }
  return masked + src.slice(last);
}

function isEscaped(source: string, offset: number): boolean {
  let start = offset;
  while (source[start - 1] === '\\') start--;
  return (offset - start) % 2 !== 0;
}

/**
 * End of the raw html or autolink that starts at `start`, or -1. `candidate` is
 * what the html part of blockSkip matched there: a lone `<` has no closing `>`
 * of its own, so it can only be a tag.
 */
function findHtmlEnd(src: string, start: number, candidate: string, tag: RegExp, autolink: RegExp, tagCloserFrame: TagCloserHintFrame): number {
  if (isEscaped(src, start)) return -1;
  const canBeTag = tag !== defaultInlineTag || hasPossibleTagCloser(tagCloserFrame, start);
  const canBeAutolink = autolink !== defaultInlineAutolink || candidate !== '<';
  if (!canBeTag && !canBeAutolink) return -1;
  const rest = src.slice(start);
  const html = (canBeTag && tag.exec(rest)) || (canBeAutolink && autolink.exec(rest));
  // A custom rule may match nothing.
  return html && html[0] ? start + html[0].length : -1;
}

/**
 * Mask the backticks that do not delimit a code span, because blockSkip would
 * pair them up wrongly: those inside a code span, escaped ones and runs without
 * a closer. Html and link destinations are skipped, as a backtick there does not
 * open a code span.
 */
function maskInnerBackticks(src: string, link: RegExp, tag: RegExp, autolink: RegExp): string {
  const { codeSpanBoundary } = other;
  let tagCloserFrame: TagCloserHintFrame | undefined;
  const unclosed = new Set<number>();
  let openBrackets = 0;
  let masked = '';
  let last = 0;
  let match: RegExpExecArray | null;
  codeSpanBoundary.lastIndex = 0;
  while ((match = codeSpanBoundary.exec(src))) {
    const start = match.index;
    const length = match[0].length;
    const char = match[0].charAt(0);
    if (char === '<') {
      const end = findHtmlEnd(src, start, match[0], tag, autolink, tagCloserFrame ??= { src, currentSrc: src });
      codeSpanBoundary.lastIndex = end === -1 ? start + 1 : end;
    } else if (char === '[') {
      openBrackets++;
    } else if (char === ']') {
      const destination = openBrackets > 0 && length > 1 && link.exec('[a' + match[0]);
      // A custom rule may match less than the two characters added here.
      codeSpanBoundary.lastIndex = start + (destination && destination[0].length > 2 ? destination[0].length - 2 : 1);
      if (openBrackets > 0) openBrackets--;
    } else if (match[0] === '\\`') {
      masked += src.slice(last, start) + '\\+';
      last = start + length;
    } else if (char === '`') {
      const closer = unclosed.has(length) ? -1 : findCodeCloser(src, start + length, length);
      if (closer === -1) {
        unclosed.add(length);
        masked += src.slice(last, start) + '+'.repeat(length);
        last = start + length;
      } else {
        masked += src.slice(last, start + length) + src.slice(start + length, closer).replaceAll('`', '+');
        last = closer;
        codeSpanBoundary.lastIndex = closer + length;
      }
    }
  }
  return masked + src.slice(last);
}

/**
 * Index after the character at `index`. With the `u` flag a search that starts
 * inside a surrogate pair goes back to its start, so a rule that can match
 * nothing would never get past the pair.
 */
function nextCharIndex(src: string, index: number): number {
  return index + (src.codePointAt(index)! > 0xFFFF ? 2 : 1);
}

/**
 * Split a reflinkSearch match into its link text and the label it refers to.
 * Only the built-in rule is known to capture them, so read them from the raw
 * match when the rule was replaced.
 */
function splitReflink(match: RegExpExecArray, rule: RegExp): [text: string, label: string] {
  if (rule === defaultInlineReflinkSearch) {
    return [match[1] ?? '', match[2] ?? match[3]];
  }
  const raw = match[0];
  const textStart = raw.charAt(0) === '!' ? 2 : 1;
  if (raw.endsWith('][]')) {
    return ['', raw.slice(textStart, -3)];
  }
  const labelStart = raw.lastIndexOf('[') + 1;
  return [raw.slice(textStart, Math.max(textStart, labelStart - 2)), raw.slice(labelStart, -1)];
}

const activeLexers = new WeakSet<object>();

function lexTokens<ParserOutput, RendererOutput>(src: string, inline: false, options?: MarkedOptions<ParserOutput, RendererOutput>): TokensList;
function lexTokens<ParserOutput, RendererOutput>(src: string, inline: true, options?: MarkedOptions<ParserOutput, RendererOutput>): Token[];
function lexTokens<ParserOutput, RendererOutput>(src: string, inline: boolean, options?: MarkedOptions<ParserOutput, RendererOutput>): TokensList | Token[] {
  const opt = options || _defaults;
  const tokenizer = opt.tokenizer;
  if (inline && src.includes('\r')) {
    src = src.replace(other.carriageReturn, '\n');
  }
  if (!tokenizer && !opt.extensions && !opt.hooks?.emStrongMask) {
    const lexer = new _Lexer<ParserOutput, RendererOutput>(options);
    return inline ? lexer.inlineTokens(src) : lexer.lex(src);
  }

  const previousLexer = tokenizer?.lexer;
  const previousOptions = tokenizer?.options;
  const previousRules = tokenizer?.rules;
  const lexer = new _Lexer<ParserOutput, RendererOutput>(options);

  activeLexers.add(lexer);
  try {
    return inline ? lexer.inlineTokens(src) : lexer.lex(src);
  } finally {
    activeLexers.delete(lexer);
    // A nested lex can reuse the tokenizer while its caller is still lexing.
    if (tokenizer && previousLexer && previousOptions && previousRules && activeLexers.has(previousLexer)) {
      tokenizer.lexer = previousLexer;
      tokenizer.options = previousOptions;
      tokenizer.rules = previousRules;
    }
  }
}

/**
 * Block Lexer
 */
export class _Lexer<ParserOutput = string, RendererOutput = string> {
  tokens: TokensList;
  options: MarkedOptions<ParserOutput, RendererOutput>;
  state: {
    inLink: boolean;
    inRawBlock: boolean;
    /** a link was produced in the inline run currently being scanned */
    linkEmitted: boolean;
    /**
     * false while scanning an inline run whose source contains no ')',
     * letting Tokenizer.link bail out before its quadratic backtracking.
     * Anchored once per run by inlineTokens.
     */
    linkParenPossible: boolean;
    top: boolean;
    /** lexing the content of a block quote, whose nested markers the outermost one has expanded */
    inBlockquote: boolean;
    /** Source column after container markers, or -1 for a lazy table delimiter. */
    lineColumn?: (remaining: number) => number;
    /** Header and delimiter rejected before paragraph tokenization. */
    rejectedTable?: string;
    /** Remaining src length at the start of a GFM table that rejected lheading. */
    lheadingTableStop?: number;
    /** the last block token lexed in the current block run, so a tokenizer can check the token before it */
    lastToken?: Token;
  };

  inlineQueue: { src: string, tokens: Token[] }[];

  tokenizer: _Tokenizer<ParserOutput, RendererOutput>;

  /**
   * The token most recently appended to via #appendRaw, and whether its raw
   * ended with a newline at that point. Merges append to a paragraph/text
   * token's raw once per blockquote/list chunk; reading the ending back with
   * endsWith() flattens the growing cons string on every append, which makes
   * long lazy blockquotes quadratic. Only the most recent token is cached:
   * merges only target `tokens.at(-1)`, and a cache miss falls back to
   * endsWith() on that token's raw. See #appendRaw.
   */
  #lastRawToken?: Token;
  #lastRawEndsWithNewline = false;

  constructor(options?: MarkedOptions<ParserOutput, RendererOutput>) {
    // TokensList cannot be created in one go
    this.tokens = [] as unknown as TokensList;
    this.tokens.links = Object.create(null);
    this.options = options || _defaults;
    this.options.tokenizer = this.options.tokenizer || new _Tokenizer<ParserOutput, RendererOutput>();
    this.tokenizer = this.options.tokenizer;
    this.tokenizer.options = this.options;
    this.tokenizer.lexer = this;
    this.inlineQueue = [];
    this.state = {
      inLink: false,
      inRawBlock: false,
      linkEmitted: false,
      linkParenPossible: true,
      top: true,
      inBlockquote: false,
    };

    const rules = {
      other,
      block: block.normal,
      inline: inline.normal,
    };

    if (this.options.pedantic) {
      rules.block = block.pedantic;
      rules.inline = inline.pedantic;
    } else if (this.options.gfm) {
      rules.block = block.gfm;
      if (this.options.breaks) {
        rules.inline = inline.breaks;
      } else {
        rules.inline = inline.gfm;
      }
    }
    this.tokenizer.rules = rules;
  }

  /**
   * Append `tokenRaw` to a merged token's raw, inserting a newline separator
   * only when the raw does not already end with one (the previous endsWith
   * check). The ending is tracked for the most recently appended token
   * instead of being read back from the string, so appending stays O(1) as
   * the raw grows.
   */
  #appendRaw(lastToken: Token, tokenRaw: string) {
    const endsWithNewline = lastToken === this.#lastRawToken
      ? this.#lastRawEndsWithNewline
      : lastToken.raw.endsWith('\n');
    lastToken.raw += (endsWithNewline ? '' : '\n') + tokenRaw;
    this.#lastRawToken = lastToken;
    this.#lastRawEndsWithNewline = tokenRaw.length > 0 ? tokenRaw.endsWith('\n') : true;
  }

  /**
   * Expose Rules
   */
  static get rules() {
    return {
      block,
      inline,
    };
  }

  /**
   * Static Lex Method
   */
  static lex<ParserOutput = string, RendererOutput = string>(src: string, options?: MarkedOptions<ParserOutput, RendererOutput>) {
    return lexTokens(src, false, options);
  }

  /**
   * Static Lex Inline Method
   */
  static lexInline<ParserOutput = string, RendererOutput = string>(src: string, options?: MarkedOptions<ParserOutput, RendererOutput>) {
    return lexTokens(src, true, options);
  }

  /**
   * Preprocessing
   */
  lex(src: string) {
    if (src.includes('\r')) {
      src = src.replace(other.carriageReturn, '\n');
    }

    this.blockTokens(src, this.tokens);

    for (let i = 0; i < this.inlineQueue.length; i++) {
      const next = this.inlineQueue[i];
      // an inline <pre>, <code>, <kbd> or <script> left open ends with the block
      // holding it; carried over, it would stop every later block's text from
      // being escaped
      this.state.inRawBlock = false;
      // likewise, an inline <a> left open would stop every later block's urls
      // from being autolinked
      this.state.inLink = false;
      this.inlineTokens(next.src, next.tokens);
    }
    this.inlineQueue = [];

    return this.tokens;
  }

  /**
   * Lexing
   */
  blockTokens(src: string, tokens?: Token[], lastParagraphClipped?: boolean): Token[];
  blockTokens(src: string, tokens?: TokensList, lastParagraphClipped?: boolean): TokensList;
  blockTokens(src: string, tokens: Token[] = [], lastParagraphClipped = false) {
    const tokenizer = this.tokenizer;
    tokenizer.lexer = this;
    // list items and block quotes lex their contents with a nested call, so
    // restore the outer last token when it returns
    const outerLastToken = this.state.lastToken;
    // a block extension may call this from inside a list item, so leave `top`
    // as the caller set it
    const outerTop = this.state.top;
    const pedantic = this.options.pedantic;
    if (pedantic) {
      src = src.replace(other.tabCharGlobal, '    ').replace(other.spaceLine, '');
    }

    let lheadingBlocked = false;
    let lheadingTableStop = 0;
    let srcLength = Infinity;
    let lastParagraph: Token | undefined;
    const gfmTable = this.options.gfm && !pedantic;
    const mergeAdjacentParagraphs = gfmTable && tokenizer.paragraph === defaultTokenizer.paragraph;
    const blockRules = tokenizer.rules.block;
    const defaultBlock = pedantic ? defaultBlockPedantic : this.options.gfm ? defaultBlockGfm : defaultBlockNormal;
    const useDefaultBlock = blockRules.newline === defaultBlock.newline
      && blockRules.code === defaultBlock.code
      && blockRules.fences === defaultBlock.fences
      && blockRules.heading === defaultBlock.heading
      && blockRules.hr === defaultBlock.hr
      && blockRules.blockquote === defaultBlock.blockquote
      && blockRules.list === defaultBlock.list
      && blockRules.html === defaultBlock.html
      && blockRules.def === defaultBlock.def
      && blockRules.table === defaultBlock.table
      && blockRules.lheading === defaultBlock.lheading
      && blockRules.lheadingAfterDef === defaultBlock.lheadingAfterDef
      && blockRules.text === defaultBlock.text
      && tokenizer.space === defaultTokenizer.space
      && tokenizer.code === defaultTokenizer.code
      && tokenizer.fences === defaultTokenizer.fences
      && tokenizer.heading === defaultTokenizer.heading
      && tokenizer.hr === defaultTokenizer.hr
      && tokenizer.blockquote === defaultTokenizer.blockquote
      && tokenizer.list === defaultTokenizer.list
      && tokenizer.html === defaultTokenizer.html
      && tokenizer.def === defaultTokenizer.def
      && tokenizer.table === defaultTokenizer.table
      && tokenizer.lheading === defaultTokenizer.lheading;
    while (src) {
      if (src.length < srcLength) {
        srcLength = src.length;
      } else {
        this.#infiniteLoopError(src.charCodeAt(0));
        break;
      }

      this.state.lastToken = tokens.at(-1);
      let token: Tokens.Generic | undefined;

      if (this.options.extensions?.block?.some((extTokenizer) => {
        if (token = extTokenizer.call({ lexer: this }, src, tokens)) {
          src = src.substring(token.raw.length);
          tokens.push(token);
          lheadingBlocked = false;
          return true;
        }
        return false;
      })) {
        continue;
      }

      let p = 0;
      let c0 = 0;
      let c = 0;
      if (useDefaultBlock) {
        c0 = src.charCodeAt(0);
        if (c0 === CHAR_SPACE) {
          p = 1;
          while (p < 4 && src.charCodeAt(p) === CHAR_SPACE) p++;
          c = p < 4 ? src.charCodeAt(p) : CHAR_SPACE;
        } else {
          c = c0;
        }
      }

      // newline
      if ((!useDefaultBlock || c0 === CHAR_LF || c0 === CHAR_SPACE || c0 === CHAR_TAB) && (token = tokenizer.space(src))) {
        src = src.substring(token.raw.length);
        const lastToken = tokens.at(-1);
        if (token.raw.length === 1 && lastToken !== undefined) {
          // if there's a single \n as a spacer, it's terminating the last line,
          // so move it there so that we don't get unnecessary paragraph tags.
          // At the end of the src given to blockTokens, which includes nested
          // block content, the single character can be a space or tab instead.
          lastToken.raw += token.raw;
          if (lastToken === this.#lastRawToken) {
            this.#lastRawEndsWithNewline = token.raw === '\n';
          }
        } else {
          tokens.push(token);
          lheadingBlocked = false;
        }
        continue;
      }

      // code
      if ((!useDefaultBlock || p === 4 || c === CHAR_TAB) && (token = tokenizer.code(src))) {
        src = src.substring(token.raw.length);
        const lastToken = tokens.at(-1);
        // An indented code block cannot interrupt a paragraph.
        if (lastToken?.type === 'paragraph' || lastToken?.type === 'text') {
          this.#appendRaw(lastToken, token.raw);
          // The code text keeps the newline that ends its last line; paragraph text does not
          lastToken.text += '\n' + rtrim(token.text, '\n').replace(other.leadingSpaceTabGlobal, '');
          this.inlineQueue.at(-1)!.src = lastToken.text;
          if (lheadingBlocked && token.raw.includes('\n') && other.lheadingContInterrupt.test(token.raw)) {
            lheadingBlocked = false;
          }
        } else {
          tokens.push(token);
          lheadingBlocked = false;
        }
        continue;
      }

      // fences
      if ((!useDefaultBlock || (!pedantic && p < 4 && (c === CHAR_BACKTICK || c === CHAR_TILDE))) && (token = tokenizer.fences(src))) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        lheadingBlocked = false;
        continue;
      }

      // heading
      if ((!useDefaultBlock || (p < 4 && c === CHAR_HASH)) && (token = tokenizer.heading(src))) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        lheadingBlocked = false;
        continue;
      }

      // hr
      if ((!useDefaultBlock || (p < 4 && (c === CHAR_HYPHEN || c === CHAR_UNDERSCORE || c === CHAR_ASTERISK))) && (token = tokenizer.hr(src))) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        lheadingBlocked = false;
        continue;
      }

      // blockquote
      if ((!useDefaultBlock || (p < 4 && c === CHAR_GT)) && (token = tokenizer.blockquote(src))) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        lheadingBlocked = false;
        continue;
      }

      // list
      if ((!useDefaultBlock || (p < 4 && (c === CHAR_ASTERISK || c === CHAR_PLUS || c === CHAR_HYPHEN || (c >= CHAR_ZERO && c <= CHAR_NINE)))) && (token = tokenizer.list(src))) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        lheadingBlocked = false;
        continue;
      }

      // html
      if ((!useDefaultBlock || (pedantic ? (p === 4 || c === CHAR_LT) : (p < 4 && c === CHAR_LT))) && (token = tokenizer.html(src))) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        lheadingBlocked = false;
        continue;
      }

      // def
      if ((!useDefaultBlock || (pedantic ? (p === 4 || c === CHAR_LBRACKET) : (p < 4 && c === CHAR_LBRACKET))) && (token = tokenizer.def(src))) {
        src = src.substring(token.raw.length);
        const lastToken = tokens.at(-1);
        if (lastToken?.type === 'paragraph' || lastToken?.type === 'text') {
          this.#appendRaw(lastToken, token.raw);
          lastToken.text += '\n' + token.raw.replace(other.leadingSpaceTabGlobal, '');
          this.inlineQueue.at(-1)!.src = lastToken.text;
          if (lheadingBlocked && token.raw.includes('\n') && other.lheadingContInterrupt.test(token.raw)) {
            lheadingBlocked = false;
          }
        } else {
          // The first definition of a label wins, but a later one still consumes its text
          if (!this.tokens.links[token.tag]) {
            this.tokens.links[token.tag] = {
              href: token.href,
              title: token.title,
            };
          }
          tokens.push(token);
          lheadingBlocked = false;
        }
        continue;
      }

      // table (gfm)
      let hasNewline: boolean | undefined;
      if ((!useDefaultBlock || (gfmTable && (hasNewline = src.indexOf('\n') !== -1))) && (token = tokenizer.table(src))) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        lheadingBlocked = false;
        continue;
      }

      // lheading
      if (lheadingBlocked && src.length < lheadingTableStop) {
        lheadingBlocked = false;
        lheadingTableStop = 0;
      }
      if (!lheadingBlocked && (!useDefaultBlock || (hasNewline ?? src.indexOf('\n') !== -1))) {
        if (token = tokenizer.lheading(src)) {
          src = src.substring(token.raw.length);
          tokens.push(token);
          lheadingTableStop = 0;
          continue;
        }
        if (this.state.lheadingTableStop) {
          lheadingTableStop = this.state.lheadingTableStop;
          this.state.lheadingTableStop = undefined;
        } else {
          lheadingTableStop = 0;
        }
      }

      // top-level paragraph
      // prevent paragraph consuming extensions by clipping 'src' to extension start
      let cutSrc = src;
      if (this.options.extensions?.startBlock) {
        let startIndex = Infinity;
        const tempSrc = src.slice(1);
        let tempStart;
        this.options.extensions.startBlock.forEach((getStartIndex) => {
          tempStart = getStartIndex.call({ lexer: this }, tempSrc);
          if (typeof tempStart === 'number' && tempStart >= 0) {
            startIndex = Math.min(startIndex, tempStart);
          }
        });
        if (startIndex < Infinity && startIndex >= 0) {
          cutSrc = src.substring(0, startIndex + 1);
        }
      }
      if (this.state.top && (token = tokenizer.paragraph(cutSrc))) {
        const lastToken = tokens.at(-1);
        // A table-shaped header rejected by the table tokenizer is still
        // paragraph continuation, not a new block. Keep custom paragraph
        // tokenizers' choice to emit separate paragraphs unchanged.
        if ((lastParagraphClipped || (lastToken === lastParagraph && mergeAdjacentParagraphs)) && lastToken?.type === 'paragraph') {
          this.#appendRaw(lastToken, token.raw);
          lastToken.text += '\n' + token.text;
          this.inlineQueue.pop();
          this.inlineQueue.at(-1)!.src = lastToken.text;
          lastParagraph = lastToken;
        } else {
          tokens.push(token);
          lastParagraph = token;
        }
        lastParagraphClipped = cutSrc.length !== src.length;
        src = src.substring(token.raw.length);
        lheadingBlocked = false;
        continue;
      }

      // text
      if (token = tokenizer.text(src)) {
        src = src.substring(token.raw.length);
        if (src.indexOf('\n', 1) !== -1 && !pedantic && useDefaultBlock && tokenizer.text === defaultTokenizer.text) {
          if (lheadingBlocked) {
            if (other.lheadingLineInterrupt.test(token.raw)) {
              lheadingBlocked = false;
            }
          } else if (!other.lheadingStartBlocker.test(token.raw)
            && !other.lheadingLineInterrupt.test(token.raw)) {
            lheadingBlocked = true;
          }
        }
        const lastToken = tokens.at(-1);
        if (lastToken?.type === 'text') {
          this.#appendRaw(lastToken, token.raw);
          lastToken.text += '\n' + token.text;
          this.inlineQueue.pop();
          this.inlineQueue.at(-1)!.src = lastToken.text;
        } else {
          tokens.push(token);
        }
        continue;
      }

      if (src) {
        this.#infiniteLoopError(src.charCodeAt(0));
        break;
      }
    }

    this.state.top = outerTop;
    // A Setext heading can consume a rejected table without calling paragraph().
    this.state.rejectedTable = undefined;
    this.state.lastToken = outerLastToken;
    return tokens;
  }

  inline(src: string, tokens: Token[] = []) {
    this.inlineQueue.push({ src, tokens });
    return tokens;
  }

  /**
   * Does this link text hold a link already? An image does not count: an image
   * may hold a link, a link may not.
   */
  #linkInText(text: string): boolean {
    if (!text.includes('[')) {
      return false;
    }

    const { link, blockSkip, tag, autolink, reflinkSearch } = this.tokenizer.rules.inline;
    // Same length as `text`, so positions fit both.
    const scan = text.includes('``') ? maskInnerBackticks(text, link, tag, autolink) : text;
    let tagCloserFrame: TagCloserHintFrame | undefined;
    let visible = '';
    let last = 0;
    let match: RegExpExecArray | null;
    blockSkip.lastIndex = 0;
    while ((match = blockSkip.exec(scan))) {
      // Without lookbehind the code span match includes its preceding character.
      const start = match.index + (match[2] ? match[2].length : 0);
      if (text.charAt(start) === '<') {
        // As in #maskBlocks, only real tags and autolinks hide brackets.
        const end = findHtmlEnd(text, start, match[0], tag, autolink, tagCloserFrame ??= { src: text, currentSrc: text });
        if (end === -1) {
          blockSkip.lastIndex = start + 1;
          continue;
        }
        blockSkip.lastIndex = end;
      } else if (text.charAt(start) === '[') {
        // An invalid destination can still contain a reference link.
        if (!link.test(match[0])) {
          blockSkip.lastIndex = start + 1;
          continue;
        }
        // An escaped `!` is text, so a link follows it and not an image.
        if (text.charAt(start - 1) !== '!' || isEscaped(text, start - 1)) {
          blockSkip.lastIndex = 0;
          return true;
        }
      } else if (isEscaped(text, start)) {
        // An escaped backtick cannot open a code span.
        blockSkip.lastIndex = start;
      }
      if (blockSkip.lastIndex <= start) {
        // Nothing to skip. A custom rule may also match nothing.
        blockSkip.lastIndex = nextCharIndex(text, start);
        continue;
      }
      // Brackets in code, tags and inline images do not start or end links.
      const skipped = text.slice(start, blockSkip.lastIndex);
      if (skipped.includes('[') || skipped.includes(']')) {
        // Spaces keep the placeholder from joining an adjacent `!` or `[...]`,
        // while `[]` prevents a label containing code from matching a shortcut.
        visible += text.slice(last, start) + ' [] ';
        last = blockSkip.lastIndex;
      }
    }
    if (last) {
      text = visible + text.slice(last);
      // With the brackets in code and html gone, a `]` left without an opener
      // closes the bracket before this text, and a `[` left without a closer
      // takes the `]` after it. Either way the text is no link text.
      if (findClosingBracket(text, '[]') !== -1) return true;
    }

    // Any reference that resolves counts, even one whose text holds a link:
    // it is not a link itself then, but the one inside it is.
    let found = false;
    reflinkSearch.lastIndex = 0;
    while (!found && (match = reflinkSearch.exec(text))) {
      if (match[0].length < 2 || isEscaped(text, match.index)
        || !Object.hasOwn(this.tokens.links, normalizeLabel(splitReflink(match, reflinkSearch)[1], this.options.pedantic))) {
        // Not a reference, but there may be one behind its opening bracket.
        // A custom rule may also match nothing.
        reflinkSearch.lastIndex = nextCharIndex(text, match.index);
      } else {
        found = match[0].charAt(0) !== '!';
      }
      if (!reflinkSearch.global) break;
    }
    reflinkSearch.lastIndex = 0;
    return found;
  }

  /**
   * Lexing/Compiling
   */
  inlineTokens(src: string, tokens: Token[] = []): Token[] {
    this.tokenizer.lexer = this;
    // One paren scan per inline run, shared with Tokenizer.link: without a
    // ')' ahead the link regex cannot match, and skipping it avoids its
    // quadratic backtracking over unterminated-link inputs like
    // `'[a](b'.repeat(n)`. Extension tokenizers can pass generated text to
    // nested runs, so each run must check its own source.
    const prevLinkParenPossible = this.state.linkParenPossible;
    this.state.linkParenPossible = src.includes(')');
    try {
      return this.#inlineTokensInner(src, tokens);
    } finally {
      // Restore the outer run's flag for the rest of its loop.
      this.state.linkParenPossible = prevLinkParenPossible;
    }
  }

  #inlineTokensInner(src: string, tokens: Token[]): Token[] {
    // The masked source is only read by emStrong and del, which need a *, _ or
    // ~ to start. Skip building it for a run without one, unless a custom
    // tokenizer or an emStrongMask hook may read it.
    const hasDelimiter = src.includes('*') || src.includes('_') || src.includes('~');
    // Only repeated openers can reuse a closer scan.
    const firstLt = src.indexOf('<');
    const tagCloserFrame = firstLt !== -1 && src.indexOf('<', firstLt + 1) !== -1 ? { src, currentSrc: src } : undefined;
    // An escape can cut a backtick run short, and only a run cut short can
    // miss its closer again after a run of the same length already did.
    const codeCloserFrame: CodeCloserHintFrame | undefined = src.includes('\\`') ? { currentSrc: src } : undefined;
    const tokenizer = this.tokenizer;
    const hasDefaultDelimiterTokenizers = tokenizer.emStrong === defaultTokenizer.emStrong
      && tokenizer.del === defaultTokenizer.del;
    const hasDefaultInlineTokenizers = hasDefaultDelimiterTokenizers
      && tokenizer.escape === defaultTokenizer.escape
      && tokenizer.tag === defaultTokenizer.tag
      && tokenizer.link === defaultTokenizer.link
      && tokenizer.reflink === defaultTokenizer.reflink
      && tokenizer.codespan === defaultTokenizer.codespan
      && tokenizer.br === defaultTokenizer.br
      && tokenizer.autolink === defaultTokenizer.autolink;
    const inlineRules = tokenizer.rules.inline;
    const defaultInline = this.options.pedantic
      ? defaultInlinePedantic
      : this.options.gfm
        ? (this.options.breaks ? defaultInlineBreaks : defaultInlineGfm)
        : defaultInlineNormal;
    const useDefaultInline = hasDefaultInlineTokenizers
      && inlineRules.escape === defaultInline.escape
      && inlineRules.tag === defaultInline.tag
      && inlineRules.link === defaultInline.link
      && inlineRules.reflink === defaultInline.reflink
      && inlineRules.nolink === defaultInline.nolink
      && inlineRules.emStrongLDelim === defaultInline.emStrongLDelim
      && inlineRules.code === defaultInline.code
      && inlineRules.br === defaultInline.br
      && inlineRules.delLDelim === defaultInline.delLDelim
      && inlineRules.autolink === defaultInline.autolink;
    const maskedSrc = hasDelimiter
      || this.options.hooks?.emStrongMask
      || !hasDefaultDelimiterTokenizers
      || inlineRules.emStrongLDelim !== defaultInline.emStrongLDelim
      || inlineRules.delLDelim !== defaultInline.delLDelim
      ? this.#maskSrc(src, codeCloserFrame !== undefined, tagCloserFrame)
      : src;

    if (!hasDelimiter && !tagCloserFrame && !codeCloserFrame) {
      return this.#tokenizeInlines(src, maskedSrc, tokens, false, useDefaultInline);
    }

    // Collapsing an unmatched delimiter run skips the later tokenizers at its
    // first character and every inline tokenizer at the rest, so only take the
    // fast paths when no extension or override could match inside the run.
    const canSkipUnmatchedDelimiters = hasDelimiter && useDefaultInline
      && !this.options.extensions?.inline?.length
      && tokenizer.url === defaultTokenizer.url
      && tokenizer.inlineText === defaultTokenizer.inlineText;

    // Share closer scans across openers in this pass and pop the frame on exit
    // so source strings are not retained (#4099).
    beginInlineCloserScan(tokenizer, hasDelimiter ? maskedSrc : undefined, tagCloserFrame, codeCloserFrame);
    try {
      return this.#tokenizeInlines(src, maskedSrc, tokens, canSkipUnmatchedDelimiters, useDefaultInline, tagCloserFrame, codeCloserFrame);
    } finally {
      endInlineCloserScan(tokenizer);
    }
  }

  // Append a collapsed, unmatched delimiter run as literal text, merging into
  // the previous text token when it carries the same `escaped` state so the
  // delimiter fast paths do not each repeat this.
  #pushLiteralText(tokens: Token[], raw: string): void {
    const lastToken = tokens.at(-1);
    if (lastToken?.type === 'text' && Boolean(lastToken.escaped) === this.state.inRawBlock) {
      lastToken.raw += raw;
      lastToken.text += raw;
    } else {
      tokens.push({ type: 'text', raw, text: raw, escaped: this.state.inRawBlock });
    }
  }

  #tokenizeInlines(src: string, maskedSrc: string, tokens: Token[], skipUnmatchedDelimiters: boolean, useDefaultInline: boolean, tagCloserFrame?: TagCloserHintFrame, codeCloserFrame?: CodeCloserHintFrame): Token[] {
    const tokenizer = this.tokenizer;
    // Rechecking a long email local part at every inline token is quadratic
    // (#4272). Only built-in GFM rules can use the shared email boundaries.
    const emailRules = tokenizer.url === defaultTokenizer.url
      && tokenizer.inlineText === defaultTokenizer.inlineText
      && getEmailRules(tokenizer.rules.inline);
    const sourceLength = src.length;
    const emails = emailRules && src.includes('@') ? src.matchAll(emailRules.bare) : undefined;
    let email = emails?.next().value;

    let keepPrevChar = false;
    let prevChar = '';
    let srcLength = Infinity;
    // Furthest maskedSrc index the surplus fast path has already examined, so a
    // delimiter run is checked at most once even when it is entered partway
    // through (an earlier span can close on the run's first delimiter).
    let surplusCheckedUntil = -1;
    while (src) {
      if (tagCloserFrame) {
        tagCloserFrame.currentSrc = src;
      }
      if (codeCloserFrame) {
        codeCloserFrame.currentSrc = src;
      }
      if (src.length < srcLength) {
        srcLength = src.length;
      } else {
        this.#infiniteLoopError(src.charCodeAt(0));
        break;
      }

      if (!keepPrevChar) {
        prevChar = '';
      }
      keepPrevChar = false;

      let token: Tokens.Generic | undefined;

      // extensions
      if (this.options.extensions?.inline?.some((extTokenizer) => {
        if (token = extTokenizer.call({ lexer: this }, src, tokens)) {
          src = src.substring(token.raw.length);
          tokens.push(token);
          return true;
        }
        return false;
      })) {
        continue;
      }

      const c = src.charCodeAt(0);

      // escape
      if ((!useDefaultInline || c === CHAR_BACKSLASH) && (token = tokenizer.escape(src))) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // tag
      if ((!useDefaultInline || c === CHAR_LT) && (token = tokenizer.tag(src))) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // link
      if ((!useDefaultInline || c === CHAR_LBRACKET || c === CHAR_EXCLAMATION) && (token = tokenizer.link(src))) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // reflink, nolink
      if ((!useDefaultInline || c === CHAR_LBRACKET || c === CHAR_EXCLAMATION) && (token = tokenizer.reflink(src, this.tokens.links))) {
        src = src.substring(token.raw.length);
        const lastToken = tokens.at(-1);
        if (token.type === 'text' && lastToken?.type === 'text' && Boolean(lastToken.escaped) === Boolean(token.escaped)) {
          lastToken.raw += token.raw;
          lastToken.text += token.text;
        } else {
          tokens.push(token);
        }
        continue;
      }

      // #4099 follow-up: for a run of `*` or `_` with no possible closer
      // anywhere ahead in maskedSrc, every opener position fails identically
      // and the outer loop walks the run char-by-char, giving O(n^2) time.
      // Consume the whole run as literal text in one step — but only when no
      // extension or override could match inside it, since collapsing the run
      // skips those tokenizers at the delimiters it consumes.
      if (skipUnmatchedDelimiters && (c === CHAR_ASTERISK || c === CHAR_UNDERSCORE)) {
        const firstChar = c === CHAR_ASTERISK ? '*' : '_';
        const pos = maskedSrc.length - src.length;
        const lastCloser = cachedLastPossibleEmStrongCloserIndex(tokenizer, maskedSrc, firstChar);
        if (lastCloser <= pos || pos >= surplusCheckedUntil) {
          // When a delimiter run has a closer somewhere ahead, its `runEnd`
          // openers can be paired by at most the closing delimiters that follow
          // it; closers bind to the rightmost openers first, so when the run is
          // longer than that, its leftmost surplus delimiters cannot match and
          // are literal text. Emitting them in one step stops the loop from
          // re-running emStrong — which rescans the whole run per opener — at
          // each position, which is quadratic for inputs such as
          // `'*'.repeat(n) + 'a*'`, where a single trailing closer defeats the
          // #4099 fast path above. The high-water mark runs this check at most
          // once per run, yet still fires when the run is entered partway
          // through because an earlier span closed on its first delimiter
          // (`'*a' + '*'.repeat(n) + 'b*'`), which a previous-character guard
          // missed. The remaining delimiters fall through to emStrong unchanged.
          // Counting every closer ahead (some may be spent elsewhere) only ever
          // keeps more delimiters, so output is unchanged.
          let emailCoversPos = false;
          if (firstChar === '_' && emails && !this.state.inLink) {
            // A bare email can start with `_` even when no emphasis closer follows.
            // Don't truncate it in either fast path; url() consumes it linearly.
            while (email && email.index + email[0].length <= pos) {
              email = emails.next().value;
            }
            emailCoversPos = !!email && email.index + email[1].length <= pos;
          }
          if (!emailCoversPos) {
            let runEnd = 1;
            while (runEnd < src.length && src.charCodeAt(runEnd) === c) runEnd++;
            if (lastCloser <= pos) {
              // No closer lies ahead, so the whole run is literal text.
              this.#pushLiteralText(tokens, src.substring(0, runEnd));
              src = src.substring(runEnd);
              prevChar = firstChar;
              keepPrevChar = true;
              continue;
            }
            surplusCheckedUntil = pos + runEnd;
            // A run of 1 can never surplus, and a run of 2 (`**strong**`)
            // already retries emStrong at most twice, so it is O(1); only runs
            // longer than 2 can regress to quadratic and are worth the lookup.
            if (runEnd > 2) {
              const closeableAhead = cachedCloseableEmStrongCharsAfter(tokenizer, maskedSrc, firstChar, pos + runEnd);
              const literalLead = runEnd - closeableAhead;
              if (literalLead > 0) {
                this.#pushLiteralText(tokens, src.slice(0, literalLead));
                src = src.slice(literalLead);
                // Match inlineText's prevChar handling so the delimiters left for
                // emStrong see the same preceding character: `_` keeps the char
                // before the run (so a mid-run `_` is not misread as intraword).
                if (firstChar !== '_') {
                  prevChar = firstChar;
                }
                keepPrevChar = true;
                continue;
              }
            }
          }
        }
      } else if (skipUnmatchedDelimiters && c === CHAR_TILDE) {
        const pos = maskedSrc.length - src.length;
        const lastCloser = cachedLastPossibleDelCloserIndex(tokenizer, maskedSrc);
        if (lastCloser <= pos) {
          let runEnd = 1;
          while (runEnd < src.length && src.charCodeAt(runEnd) === CHAR_TILDE) runEnd++;
          this.#pushLiteralText(tokens, src.substring(0, runEnd));
          src = src.substring(runEnd);
          prevChar = '~';
          keepPrevChar = true;
          continue;
        }
      }

      // em & strong
      if ((!useDefaultInline || c === CHAR_ASTERISK || c === CHAR_UNDERSCORE) && (token = tokenizer.emStrong(src, maskedSrc, prevChar))) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // code
      if ((!useDefaultInline || c === CHAR_BACKTICK) && (token = tokenizer.codespan(src))) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // br
      if ((!useDefaultInline || c === CHAR_SPACE || c === CHAR_BACKSLASH || c === CHAR_LF) && (token = tokenizer.br(src))) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // del (gfm)
      if ((!useDefaultInline || c === CHAR_TILDE) && (token = tokenizer.del(src, maskedSrc, prevChar))) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // autolink
      if ((!useDefaultInline || c === CHAR_LT) && (token = tokenizer.autolink(src))) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // url (gfm)
      let emailStart = Infinity;
      let emailAt = Infinity;
      if (emails && !this.state.inLink) {
        const pos = sourceLength - src.length;
        while (email && email.index + email[0].length <= pos) {
          email = emails.next().value;
        }
        if (email) {
          emailStart = email.index + email[1].length - pos;
          emailAt = email.index + email[0].length - pos;
        }
      }
      if (!this.state.inLink && (!emailRules || emailStart <= 0
        || ((c === CHAR_LOWER_H || c === CHAR_UPPER_H || c === CHAR_LOWER_F || c === CHAR_UPPER_F || c === CHAR_LOWER_W || c === CHAR_LOWER_M || c === CHAR_LOWER_X) && emailRules.urlStart.test(src)))
        && (token = tokenizer.url(src))) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // text
      // prevent inlineText consuming extensions by clipping 'src' to extension start
      let cutSrc = src;
      if (this.options.extensions?.startInline) {
        let startIndex = Infinity;
        const tempSrc = src.slice(1);
        let tempStart;
        this.options.extensions.startInline.forEach((getStartIndex) => {
          tempStart = getStartIndex.call({ lexer: this }, tempSrc);
          if (typeof tempStart === 'number' && tempStart >= 0) {
            startIndex = Math.min(startIndex, tempStart);
          }
        });
        if (startIndex < Infinity && startIndex >= 0) {
          cutSrc = src.substring(0, startIndex + 1);
        }
      }
      // A startInline extension can clip the address before its @.
      if (emailStart > 0 && emailAt < cutSrc.length) {
        cutSrc = cutSrc.slice(0, emailStart);
      }
      token = emailRules
        ? tokenizeText(cutSrc, emailRules.text, this.state.inRawBlock)
        : tokenizer.inlineText(cutSrc);
      if (token) {
        src = src.substring(token.raw.length);
        if (token.raw.slice(-1) !== '_') { // Track prevChar before string of ____ started
          const raw = token.raw;
          const lastCode = raw.charCodeAt(raw.length - 1);
          prevChar =
            lastCode >= 0xDC00 && lastCode <= 0xDFFF && raw.length >= 2
              && raw.charCodeAt(raw.length - 2) >= 0xD800 && raw.charCodeAt(raw.length - 2) <= 0xDBFF
              ? raw.slice(-2)
              : raw.slice(-1);
        }
        keepPrevChar = true;
        const lastToken = tokens.at(-1);
        if (lastToken?.type === 'text' && Boolean(lastToken.escaped) === Boolean(token.escaped)) {
          lastToken.raw += token.raw;
          lastToken.text += token.text;
        } else {
          tokens.push(token);
        }
        continue;
      }

      if (src) {
        this.#infiniteLoopError(src.charCodeAt(0));
        break;
      }
    }

    return tokens;
  }

  /**
   * Mask links, code spans, raw html and autolinks. blockSkip finds every
   * `<...>` run, but only real raw html and autolinks take precedence over
   * emphasis: other text in angle brackets, like `<*name*>`, stays unmasked so
   * emphasis can open and close in it. A tag may also run past the first `>`,
   * as in `<a title=">">`, so mask the whole tag.
   */
  #maskBlocks(src: string, originalSrc: string, tagCloserFrame?: TagCloserHintFrame): string {
    const { blockSkip, tag, autolink } = this.tokenizer.rules.inline;
    const defaultTag = tag === defaultInlineTag;
    const defaultAutolink = autolink === defaultInlineAutolink;
    // Masking can hide the closing `>` of an autolink ending in `\>`.
    const hasMasks = tagCloserFrame && src !== originalSrc;
    let masked = '';
    let last = 0;
    let match: RegExpExecArray | null;
    blockSkip.lastIndex = 0;
    while ((match = blockSkip.exec(src))) {
      const start = match.index + (match[2] ? match[2].length : 0);
      let end = match.index + match[0].length;
      const code = match.groups?.b;
      if (code && originalSrc[end - code.length - 1] === '`') {
        // An escape mask can shorten a backtick run, but a closing run must
        // match the opener in the original input.
        blockSkip.lastIndex = start + code.length;
        continue;
      }
      if (src.charAt(start) === '<') {
        const canBeTag = !defaultTag || !tagCloserFrame || hasPossibleTagCloser(tagCloserFrame, start);
        const canBeAutolink = !defaultAutolink || !tagCloserFrame || match[0] !== '<'
          || (hasMasks && (tagCloserFrame.lastGt ??= originalSrc.lastIndexOf('>')) > start);
        if (!canBeTag && !canBeAutolink) {
          blockSkip.lastIndex = start + 1;
          continue;
        }
        // Escape placeholders must not extend an autolink past its real end.
        const rest = originalSrc.slice(start);
        const html = (canBeTag && tag.exec(rest)) || (canBeAutolink && autolink.exec(rest));
        if (!html) {
          blockSkip.lastIndex = start + 1;
          continue;
        }
        end = start + html[0].length;
        blockSkip.lastIndex = end;
      }
      masked += src.slice(last, start) + '[' + 'a'.repeat(end - start - 2) + ']';
      last = end;
    }
    return masked + src.slice(last);
  }

  /**
   * Mask links, code, html and escapes so emStrong and del do not see their
   * delimiters inside them.
   */
  #maskSrc(src: string, hasEscapedBacktick: boolean, tagCloserFrame?: TagCloserHintFrame): string {
    // String with links masked to avoid interference with em and strong
    let maskedSrc = src;

    // Mask out reflinks
    if (hasLinks(this.tokens.links) && src.includes('[')) {
      const reflinkSearch = this.tokenizer.rules.inline.reflinkSearch;
      const maskReflinks = (str: string): string => {
        let masked = '';
        let last = 0;
        let match: RegExpExecArray | null;
        reflinkSearch.lastIndex = 0;
        while ((match = reflinkSearch.exec(str))) {
          const start = match.index;
          let end = start + match[0].length;
          if (match[0].length < 2 || isEscaped(str, start)) {
            // A custom rule may match nothing. For an escape, only step past
            // the escaped character: a real link can follow.
            reflinkSearch.lastIndex = nextCharIndex(str, start);
          } else {
            const [text, label] = splitReflink(match, reflinkSearch);
            const defined = Object.hasOwn(this.tokens.links, normalizeLabel(label, this.options.pedantic));
            const image = match[0].charAt(0) === '!';
            // CommonMark: "Links may not contain other links, at any level of
            // nesting." Images are exempt: their text is flattened into an alt
            // attribute.
            if (defined && (image || !this.#linkInText(text))) {
              masked += str.slice(last, start) + '[' + 'a'.repeat(match[0].length - 2) + ']';
              last = end;
            } else if (text) {
              // Not a link. Flattening it would hide the emphasis that does
              // still apply inside, so only mask the links it holds. Its
              // trailing [label] can still start a link of its own.
              const textStart = start + (image ? 2 : 1);
              // The built-in rule needs a `]`, a custom rule may not.
              masked += str.slice(last, textStart)
                + (text.includes('[') && (reflinkSearch !== defaultInlineReflinkSearch || text.includes(']')) ? maskReflinks(text) : text);
              last = textStart + text.length;
              end = last + 1;
            }
            // The checks above share reflinkSearch, so set its position again.
            reflinkSearch.lastIndex = end;
          }
          if (!reflinkSearch.global) break;
        }
        reflinkSearch.lastIndex = 0;
        return masked + str.slice(last);
      };
      maskedSrc = maskReflinks(src);
    }

    // Mask out escaped characters.
    // Every mask must keep the length it replaces: emStrong and del line
    // maskedSrc up with src by slicing from the end. `anyPunctuationOutsideCode` matches
    // unicode punctuation, so an escaped astral character is 3 code units.
    // A backslash inside a code span is literal, not an escape. Mask the
    // backticks inside the span instead, so blockSkip still skips all of it.
    // Masking a reflink cannot add an escaped backtick, so the check on `src`
    // still holds here.
    const inlineRules = this.tokenizer.rules.inline;
    const { anyPunctuationOutsideCode } = inlineRules;
    if (hasEscapedBacktick && anyPunctuationOutsideCode === defaultInlineAnyPunctuationOutsideCode) {
      maskedSrc = maskEscapes(maskedSrc);
    } else if (anyPunctuationOutsideCode !== defaultInlineAnyPunctuationOutsideCode || maskedSrc.includes('\\') || maskedSrc.includes('`')) {
      maskedSrc = maskedSrc.replace(anyPunctuationOutsideCode, (match0, code, punct) => {
        if (punct) {
          return '+'.repeat(match0.length);
        }
        if (code) {
          return code + match0.slice(code.length, -code.length).replaceAll('`', '+') + code;
        }
        return match0;
      });
    }

    // Mask out other blocks
    if (inlineRules.blockSkip !== defaultInlineBlockSkip || maskedSrc.includes('[') || maskedSrc.includes('`') || maskedSrc.includes('<')) {
      maskedSrc = this.#maskBlocks(maskedSrc, src, tagCloserFrame);
    }

    // Mask out blocks from extensions
    maskedSrc = this.options.hooks?.emStrongMask?.call({ lexer: this }, maskedSrc) ?? maskedSrc;

    return maskedSrc;
  }

  #infiniteLoopError(byte: number) {
    const errMsg = 'Infinite loop on byte: ' + byte;
    if (this.options.silent) {
      console.error(errMsg);
    } else {
      throw new Error(errMsg);
    }
  }
}

// Tokenizer.ts only imports the type of this class, since this file imports it
defaultBlockLexer.blockTokens = _Lexer.prototype.blockTokens;
defaultBlockLexer.inline = _Lexer.prototype.inline;
