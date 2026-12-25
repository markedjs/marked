import { _Tokenizer, defaultInlineAnyPunctuationOutsideCode, defaultInlineAutolink, defaultInlineTag, tokenizeText } from './Tokenizer.ts';
import { _defaults } from './defaults.ts';
import { other, block, inline, getEmailRules } from './rules.ts';
import {
  beginInlineCloserScan,
  cachedCloseableEmStrongCharsAfter,
  cachedLastPossibleDelCloserIndex,
  cachedLastPossibleEmStrongCloserIndex,
  endInlineCloserScan,
  findCodeCloser,
  hasPossibleTagCloser,
  normalizeLabel,
} from './helpers.ts';
import type { CodeCloserHintFrame, TagCloserHintFrame } from './helpers.ts';
import type { Token, TokensList, Tokens } from './Tokens.ts';
import type { MarkedOptions } from './MarkedOptions.ts';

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
  #useLheadingSkip: boolean | undefined;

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
    const lexer = new _Lexer<ParserOutput, RendererOutput>(options);
    return lexer.lex(src);
  }

  /**
   * Static Lex Inline Method
   */
  static lexInline<ParserOutput = string, RendererOutput = string>(src: string, options?: MarkedOptions<ParserOutput, RendererOutput>) {
    const lexer = new _Lexer<ParserOutput, RendererOutput>(options);
    if (src.includes('\r')) {
      src = src.replace(other.carriageReturn, '\n');
    }
    return lexer.inlineTokens(src);
  }

  /**
   * Preprocessing
   */
  lex(src: string) {
    src = src.replace(other.carriageReturn, '\n');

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
    this.tokenizer.lexer = this;
    // list items and block quotes lex their contents with a nested call, so
    // restore the outer last token when it returns
    const outerLastToken = this.state.lastToken;
    // a block extension may call this from inside a list item, so leave `top`
    // as the caller set it
    const outerTop = this.state.top;
    if (this.options.pedantic) {
      src = src.replace(other.tabCharGlobal, '    ').replace(other.spaceLine, '');
    }

    let lheadingBlocked = false;
    let lheadingTableStop = 0;
    let srcLength = Infinity;
    let lastParagraph: Token | undefined;
    const mergeAdjacentParagraphs = this.options.gfm && !this.options.pedantic
      && this.tokenizer.paragraph === _Tokenizer.prototype.paragraph;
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

      // newline
      if (token = this.tokenizer.space(src)) {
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
      if (token = this.tokenizer.code(src)) {
        src = src.substring(token.raw.length);
        const lastToken = tokens.at(-1);
        // An indented code block cannot interrupt a paragraph.
        if (lastToken?.type === 'paragraph' || lastToken?.type === 'text') {
          this.#appendRaw(lastToken, token.raw);
          lastToken.text += '\n' + token.text;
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
      if (token = this.tokenizer.fences(src)) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        lheadingBlocked = false;
        continue;
      }

      // heading
      if (token = this.tokenizer.heading(src)) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        lheadingBlocked = false;
        continue;
      }

      // hr
      if (token = this.tokenizer.hr(src)) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        lheadingBlocked = false;
        continue;
      }

      // blockquote
      if (token = this.tokenizer.blockquote(src)) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        lheadingBlocked = false;
        continue;
      }

      // list
      if (token = this.tokenizer.list(src)) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        lheadingBlocked = false;
        continue;
      }

      // html
      if (token = this.tokenizer.html(src)) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        lheadingBlocked = false;
        continue;
      }

      // def
      if (token = this.tokenizer.def(src)) {
        src = src.substring(token.raw.length);
        const lastToken = tokens.at(-1);
        if (lastToken?.type === 'paragraph' || lastToken?.type === 'text') {
          this.#appendRaw(lastToken, token.raw);
          lastToken.text += '\n' + token.raw;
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
      if (token = this.tokenizer.table(src)) {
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
      if (!lheadingBlocked) {
        if (token = this.tokenizer.lheading(src)) {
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
      if (this.state.top && (token = this.tokenizer.paragraph(cutSrc))) {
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
      if (token = this.tokenizer.text(src)) {
        src = src.substring(token.raw.length);
        if (src.indexOf('\n', 1) !== -1) {
          this.#useLheadingSkip ??= !this.options.pedantic
            && this.tokenizer.lheading === _Tokenizer.prototype.lheading
            && this.tokenizer.space === _Tokenizer.prototype.space
            && this.tokenizer.code === _Tokenizer.prototype.code
            && this.tokenizer.hr === _Tokenizer.prototype.hr
            && this.tokenizer.list === _Tokenizer.prototype.list
            && this.tokenizer.html === _Tokenizer.prototype.html
            && this.tokenizer.def === _Tokenizer.prototype.def
            && this.tokenizer.table === _Tokenizer.prototype.table
            && this.tokenizer.text === _Tokenizer.prototype.text;
          if (this.#useLheadingSkip) {
            if (lheadingBlocked) {
              if (other.lheadingLineInterrupt.test(token.raw)) {
                lheadingBlocked = false;
              }
            } else if (!other.lheadingStartBlocker.test(token.raw)
              && !other.lheadingLineInterrupt.test(token.raw)) {
              lheadingBlocked = true;
            }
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

    const linkRule = this.tokenizer.rules.inline.link;
    for (const match of text.matchAll(this.tokenizer.rules.inline.blockSkip)) {
      // blockSkip also matches code spans and html, and the `!` of an image is
      // left out of the match, so read the character before it.
      if (linkRule.test(match[0]) && text.charAt(match.index - 1) !== '!') {
        return true;
      }
    }

    for (const match of text.matchAll(this.tokenizer.rules.inline.reflinkSearch)) {
      const match0 = match[0];
      const refStart = match0.lastIndexOf('[');
      if (match0.charAt(0) === '!' || !Object.hasOwn(this.tokens.links, normalizeLabel(match0.slice(refStart + 1, -1), this.options.pedantic))) {
        continue;
      }
      // a candidate holding a link is not a link either, so it does not count
      if (refStart > 1 && this.#linkInText(match0.slice(1, refStart - 1))) {
        continue;
      }
      return true;
    }

    return false;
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
    const hasDefaultDelimiterTokenizers = this.tokenizer.emStrong === _Tokenizer.prototype.emStrong
      && this.tokenizer.del === _Tokenizer.prototype.del;
    const maskedSrc = hasDelimiter || this.options.hooks?.emStrongMask || !hasDefaultDelimiterTokenizers
      ? this.#maskSrc(src, codeCloserFrame !== undefined, tagCloserFrame)
      : src;

    if (!hasDelimiter && !tagCloserFrame && !codeCloserFrame) {
      return this.#tokenizeInlines(src, maskedSrc, tokens, false);
    }

    // Collapsing an unmatched delimiter run skips the later tokenizers at its
    // first character and every inline tokenizer at the rest, so only take the
    // fast paths when no extension or override could match inside the run.
    const canSkipUnmatchedDelimiters = hasDelimiter && hasDefaultDelimiterTokenizers
      && !this.options.extensions?.inline?.length
      && this.tokenizer.escape === _Tokenizer.prototype.escape
      && this.tokenizer.tag === _Tokenizer.prototype.tag
      && this.tokenizer.link === _Tokenizer.prototype.link
      && this.tokenizer.reflink === _Tokenizer.prototype.reflink
      && this.tokenizer.codespan === _Tokenizer.prototype.codespan
      && this.tokenizer.br === _Tokenizer.prototype.br
      && this.tokenizer.autolink === _Tokenizer.prototype.autolink
      && this.tokenizer.url === _Tokenizer.prototype.url
      && this.tokenizer.inlineText === _Tokenizer.prototype.inlineText;

    // Share closer scans across openers in this pass and pop the frame on exit
    // so source strings are not retained (#4099).
    const tokenizer = this.tokenizer;
    beginInlineCloserScan(tokenizer, hasDelimiter ? maskedSrc : undefined, tagCloserFrame, codeCloserFrame);
    try {
      return this.#tokenizeInlines(src, maskedSrc, tokens, canSkipUnmatchedDelimiters, tagCloserFrame, codeCloserFrame);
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

  #tokenizeInlines(src: string, maskedSrc: string, tokens: Token[], skipUnmatchedDelimiters: boolean, tagCloserFrame?: TagCloserHintFrame, codeCloserFrame?: CodeCloserHintFrame): Token[] {
    // Rechecking a long email local part at every inline token is quadratic
    // (#4272). Only built-in GFM rules can use the shared email boundaries.
    const emailRules = this.tokenizer.url === _Tokenizer.prototype.url
      && this.tokenizer.inlineText === _Tokenizer.prototype.inlineText
      && getEmailRules(this.tokenizer.rules.inline);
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

      // escape
      if (token = this.tokenizer.escape(src)) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // tag
      if (token = this.tokenizer.tag(src)) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // link
      if (token = this.tokenizer.link(src)) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // reflink, nolink
      if (token = this.tokenizer.reflink(src, this.tokens.links)) {
        src = src.substring(token.raw.length);
        const lastToken = tokens.at(-1);
        if (token.type === 'text' && lastToken?.type === 'text') {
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
      const firstChar = skipUnmatchedDelimiters ? src[0] : '';
      if (firstChar === '*' || firstChar === '_') {
        const pos = maskedSrc.length - src.length;
        const lastCloser = cachedLastPossibleEmStrongCloserIndex(this.tokenizer, maskedSrc, firstChar);
        if (lastCloser <= pos) {
          // No closer lies ahead, so the whole run is literal text.
          let runEnd = 1;
          while (runEnd < src.length && src.charCodeAt(runEnd) === firstChar.charCodeAt(0)) runEnd++;
          this.#pushLiteralText(tokens, src.substring(0, runEnd));
          src = src.substring(runEnd);
          prevChar = firstChar;
          keepPrevChar = true;
          continue;
        } else if (pos >= surplusCheckedUntil) {
          // A delimiter run with a closer somewhere ahead. A run of `runEnd`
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
            // A bare email autolink can begin with `_`, and tokenizer.url
            // consumes the whole address linearly, so collapsing surplus `_`
            // here would truncate it. Advance the shared email iterator to the
            // first match reaching pos and leave such a run to url().
            while (email && email.index + email[0].length <= pos) {
              email = emails.next().value;
            }
            emailCoversPos = !!email && email.index + email[1].length <= pos;
          }
          if (!emailCoversPos) {
            let runEnd = 1;
            while (runEnd < src.length && src.charCodeAt(runEnd) === firstChar.charCodeAt(0)) runEnd++;
            surplusCheckedUntil = pos + runEnd;
            // A run of 1 can never surplus, and a run of 2 (`**strong**`)
            // already retries emStrong at most twice, so it is O(1); only runs
            // longer than 2 can regress to quadratic and are worth the lookup.
            if (runEnd > 2) {
              const closeableAhead = cachedCloseableEmStrongCharsAfter(this.tokenizer, maskedSrc, firstChar, pos + runEnd);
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
      } else if (firstChar === '~') {
        const pos = maskedSrc.length - src.length;
        const lastCloser = cachedLastPossibleDelCloserIndex(this.tokenizer, maskedSrc);
        if (lastCloser <= pos) {
          let runEnd = 1;
          while (runEnd < src.length && src.charCodeAt(runEnd) === 126 /* ~ */) runEnd++;
          this.#pushLiteralText(tokens, src.substring(0, runEnd));
          src = src.substring(runEnd);
          prevChar = firstChar;
          keepPrevChar = true;
          continue;
        }
      }

      // em & strong
      if (token = this.tokenizer.emStrong(src, maskedSrc, prevChar)) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // code
      if (token = this.tokenizer.codespan(src)) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // br
      if (token = this.tokenizer.br(src)) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // del (gfm)
      if (token = this.tokenizer.del(src, maskedSrc, prevChar)) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // autolink
      if (token = this.tokenizer.autolink(src)) {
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
      if (!this.state.inLink && (!emailRules || emailStart <= 0 || emailRules.urlStart.test(src))
        && (token = this.tokenizer.url(src))) {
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
        : this.tokenizer.inlineText(cutSrc);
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
        if (lastToken?.type === 'text') {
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
    if (this.tokens.links && src.includes('[')) {
      const reflinkSearch = this.tokenizer.rules.inline.reflinkSearch;
      const maskReflink = (match0: string): string => {
        const refStart = match0.lastIndexOf('[');
        if (!Object.hasOwn(this.tokens.links, normalizeLabel(match0.slice(refStart + 1, -1), this.options.pedantic))) {
          return match0;
        }
        // CommonMark: "Links may not contain other links, at any level of
        // nesting." A candidate whose text already holds one never becomes a
        // link, so flattening the whole span would hide the emphasis that
        // does still apply inside it. Mask the links it holds instead.
        // Images are exempt: their text is flattened into an alt attribute.
        if (refStart > 1 && match0.charAt(0) !== '!') {
          const text = match0.slice(1, refStart - 1);
          if (this.#linkInText(text)) {
            return '[' + text.replace(reflinkSearch, maskReflink)
              + '][' + 'a'.repeat(match0.length - refStart - 2) + ']';
          }
        }
        return '[' + 'a'.repeat(match0.length - 2) + ']';
      };
      maskedSrc = maskedSrc.replace(reflinkSearch, maskReflink);
    }

    // Mask out escaped characters.
    // Every mask must keep the length it replaces: emStrong and del line
    // maskedSrc up with src by slicing from the end. `anyPunctuationOutsideCode` matches
    // unicode punctuation, so an escaped astral character is 3 code units.
    // A backslash inside a code span is literal, not an escape. Mask the
    // backticks inside the span instead, so blockSkip still skips all of it.
    // Masking a reflink cannot add an escaped backtick, so the check on `src`
    // still holds here.
    const { anyPunctuationOutsideCode } = this.tokenizer.rules.inline;
    if (hasEscapedBacktick && anyPunctuationOutsideCode === defaultInlineAnyPunctuationOutsideCode) {
      maskedSrc = maskEscapes(maskedSrc);
    } else {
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
    maskedSrc = this.#maskBlocks(maskedSrc, src, tagCloserFrame);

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
