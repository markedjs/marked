import { _Tokenizer, tokenizeText } from './Tokenizer.ts';
import { _defaults } from './defaults.ts';
import { other, block, inline, getEmailRules } from './rules.ts';
import { beginEmStrongDelCloserScan, cachedCloseableEmStrongCharsAfter, cachedLastPossibleDelCloserIndex, cachedLastPossibleEmStrongCloserIndex, endEmStrongDelCloserScan, normalizeLabel } from './helpers.ts';
import type { Token, TokensList, Tokens } from './Tokens.ts';
import type { MarkedOptions, TokenizerExtensionFunction, TokenizerStartFunction } from './MarkedOptions.ts';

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
    /** the last block token lexed in the current block run, so a tokenizer can check the token before it */
    lastToken?: Token;
  };

  inlineQueue: { src: string, tokens: Token[] }[];

  tokenizer: _Tokenizer<ParserOutput, RendererOutput>;

  /**
   * The token most recently appended to via #appendBlockText, and whether its raw
   * ended with a newline at that point. Merges append to a paragraph/text
   * token's raw once per blockquote/list chunk; reading the ending back with
   * endsWith() flattens the growing cons string on every append, which makes
   * long lazy blockquotes quadratic. Only the most recent token is cached:
   * merges only target `tokens.at(-1)`, and a cache miss falls back to
   * endsWith() on that token's raw. See #appendBlockText.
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
    if (this.options.pedantic) {
      src = src.replace(other.tabCharGlobal, '    ').replace(other.spaceLine, '');
    }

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

      if (this.options.extensions?.block && (token = this.#tokenizeExtension(this.options.extensions.block, src, tokens))) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // newline
      if (token = this.tokenizer.space(src)) {
        src = src.substring(token.raw.length);
        const lastToken = tokens.at(-1);
        if (token.raw.length === 1 && lastToken !== undefined) {
          // if there's a single \n as a spacer, it's terminating the last line,
          // so move it there so that we don't get unnecessary paragraph tags
          lastToken.raw += '\n';
          if (lastToken === this.#lastRawToken) {
            this.#lastRawEndsWithNewline = true;
          }
        } else {
          tokens.push(token);
        }
        continue;
      }

      // code
      if (token = this.tokenizer.code(src)) {
        src = src.substring(token.raw.length);
        const lastToken = tokens.at(-1);
        // An indented code block cannot interrupt a paragraph.
        if (lastToken?.type === 'paragraph' || lastToken?.type === 'text') {
          this.#appendBlockText(lastToken, token.raw, token.text);
        } else {
          tokens.push(token);
        }
        continue;
      }

      // fences
      if (token = this.tokenizer.fences(src)) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // heading
      if (token = this.tokenizer.heading(src)) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // hr
      if (token = this.tokenizer.hr(src)) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // blockquote
      if (token = this.tokenizer.blockquote(src)) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // list
      if (token = this.tokenizer.list(src)) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // html
      if (token = this.tokenizer.html(src)) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // def
      if (token = this.tokenizer.def(src)) {
        src = src.substring(token.raw.length);
        const lastToken = tokens.at(-1);
        if (lastToken?.type === 'paragraph' || lastToken?.type === 'text') {
          this.#appendBlockText(lastToken, token.raw, token.raw);
        } else {
          // The first definition of a label wins, but a later one still consumes its text
          if (!this.tokens.links[token.tag]) {
            this.tokens.links[token.tag] = {
              href: token.href,
              title: token.title,
            };
          }
          tokens.push(token);
        }
        continue;
      }

      // table (gfm)
      if (token = this.tokenizer.table(src)) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // lheading
      if (token = this.tokenizer.lheading(src)) {
        src = src.substring(token.raw.length);
        tokens.push(token);
        continue;
      }

      // top-level paragraph
      // prevent paragraph consuming extensions by clipping 'src' to extension start
      const cutSrc = this.options.extensions?.startBlock
        ? this.#clipSrcForExtensions(src, this.options.extensions.startBlock)
        : src;
      if (this.state.top && (token = this.tokenizer.paragraph(cutSrc))) {
        const lastToken = tokens.at(-1);
        // A table-shaped header rejected by the table tokenizer is still
        // paragraph continuation, not a new block. Keep custom paragraph
        // tokenizers' choice to emit separate paragraphs unchanged.
        if ((lastParagraphClipped || (lastToken === lastParagraph && mergeAdjacentParagraphs)) && lastToken?.type === 'paragraph') {
          this.#appendBlockText(lastToken, token.raw, token.text, true);
          lastParagraph = lastToken;
        } else {
          tokens.push(token);
          lastParagraph = token;
        }
        lastParagraphClipped = cutSrc.length !== src.length;
        src = src.substring(token.raw.length);
        continue;
      }

      // text
      if (token = this.tokenizer.text(src)) {
        src = src.substring(token.raw.length);
        const lastToken = tokens.at(-1);
        if (lastToken?.type === 'text') {
          this.#appendBlockText(lastToken, token.raw, token.text, true);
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

    this.state.top = true;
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
    const hasDefaultDelimiterTokenizers = this.tokenizer.emStrong === _Tokenizer.prototype.emStrong
      && this.tokenizer.del === _Tokenizer.prototype.del;
    const maskedSrc = hasDelimiter || this.options.hooks?.emStrongMask || !hasDefaultDelimiterTokenizers
      ? this.#maskSrc(src)
      : src;

    // Without a delimiter no opener can match, so nothing reads the closer scan.
    if (!hasDelimiter) {
      return this.#tokenizeInlines(src, maskedSrc, tokens, false);
    }

    // Collapsing an unmatched delimiter run skips the later tokenizers at its
    // first character and every inline tokenizer at the rest, so only take the
    // fast paths when no extension or override could match inside the run.
    const canSkipUnmatchedDelimiters = hasDefaultDelimiterTokenizers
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

    // One scan of this maskedSrc for the last emphasis, strong, and
    // strikethrough closers, shared by every opener in the pass. Popped
    // when the pass ends so the source is not retained (#4099).
    beginEmStrongDelCloserScan(this.tokenizer, maskedSrc);
    try {
      return this.#tokenizeInlines(src, maskedSrc, tokens, canSkipUnmatchedDelimiters);
    } finally {
      endEmStrongDelCloserScan(this.tokenizer);
    }
  }

  #tokenizeInlines(src: string, maskedSrc: string, tokens: Token[], skipUnmatchedDelimiters: boolean): Token[] {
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
      if (this.options.extensions?.inline && (token = this.#tokenizeExtension(this.options.extensions.inline, src, tokens))) {
        src = src.substring(token.raw.length);
        tokens.push(token);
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

      // #4099 follow-up: for a run of `*`, `_`, or `~` with no possible closer
      // anywhere ahead in maskedSrc, every opener position fails identically
      // and the outer loop walks the run char-by-char, giving O(n^2) time.
      // Consume the whole run as literal text in one step — but only when no
      // extension or override could match inside it, since collapsing the run
      // skips those tokenizers at the delimiters it consumes.
      const firstChar = skipUnmatchedDelimiters ? src[0] : '';
      if (firstChar === '*' || firstChar === '_' || firstChar === '~') {
        const pos = maskedSrc.length - src.length;
        const lastCloser = firstChar === '~'
          ? cachedLastPossibleDelCloserIndex(this.tokenizer, maskedSrc)
          : cachedLastPossibleEmStrongCloserIndex(this.tokenizer, maskedSrc, firstChar);
        let literalCount = 0;
        if (lastCloser <= pos) {
          // No closer lies ahead, so the whole run is literal text.
          literalCount = this.#countLeadingRun(src);
        } else if (firstChar !== '~' && pos >= surplusCheckedUntil) {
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
            const runEnd = this.#countLeadingRun(src);
            surplusCheckedUntil = pos + runEnd;
            // A run of 1 can never surplus, and a run of 2 (`**strong**`)
            // already retries emStrong at most twice, so it is O(1); only runs
            // longer than 2 can regress to quadratic and are worth the lookup.
            if (runEnd > 2) {
              const closeableAhead = cachedCloseableEmStrongCharsAfter(this.tokenizer, maskedSrc, firstChar, pos + runEnd);
              if (runEnd > closeableAhead) {
                literalCount = runEnd - closeableAhead;
              }
            }
          }
        }
        if (literalCount > 0) {
          const raw = src.substring(0, literalCount);
          const lastToken = tokens.at(-1);
          if (lastToken?.type === 'text' && Boolean(lastToken.escaped) === this.state.inRawBlock) {
            lastToken.raw += raw;
            lastToken.text += raw;
          } else {
            tokens.push({ type: 'text', raw, text: raw, escaped: this.state.inRawBlock });
          }
          src = src.substring(literalCount);
          // Match inlineText's prevChar handling so the delimiters left for
          // emStrong see the same preceding character: `_` keeps the char
          // before the run when surplus delimiters remain ahead (so a mid-run
          // `_` is not misread as intraword).
          if (lastCloser <= pos || firstChar !== '_') {
            prevChar = firstChar;
          }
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
      let cutSrc = this.options.extensions?.startInline
        ? this.#clipSrcForExtensions(src, this.options.extensions.startInline)
        : src;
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
  #maskBlocks(src: string, originalSrc: string): string {
    const { blockSkip, tag, autolink } = this.tokenizer.rules.inline;
    let masked = '';
    let last = 0;
    let match: RegExpExecArray | null;
    // Raw html and autolinks end with `>`, so none starts after the last one.
    const lastGt = originalSrc.lastIndexOf('>');
    let closers: number[] | undefined;
    blockSkip.lastIndex = 0;
    while ((match = blockSkip.exec(src))) {
      const start = match.index + (match[2] ? match[2].length : 0);
      let end = match.index + match[0].length;
      if (src.charAt(start) === '<') {
        // blockSkip matches a lone `<` when another `<` comes before the next
        // `>`, so html that holds a `<` is found too. A comment, processing
        // instruction or CDATA section there needs its own closer further on;
        // skip the check without one, so unclosed `<!--` runs stay linear.
        if (start > lastGt) {
          blockSkip.lastIndex = start + 1;
          continue;
        }
        if (match[0] === '<') {
          closers ??= [originalSrc.lastIndexOf('-->'), originalSrc.lastIndexOf('?>'), originalSrc.lastIndexOf(']]>')];
          if ((originalSrc.startsWith('<!--', start) && closers[0] < start)
            || (originalSrc.startsWith('<?', start) && closers[1] < start)
            || (originalSrc.startsWith('<![CDATA[', start) && closers[2] < start)) {
            blockSkip.lastIndex = start + 1;
            continue;
          }
        }
        // Escape placeholders must not extend an autolink past its real end.
        const rest = originalSrc.slice(start);
        const html = tag.exec(rest) || autolink.exec(rest);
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
  #maskSrc(src: string): string {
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
    maskedSrc = maskedSrc.replace(this.tokenizer.rules.inline.anyPunctuationOutsideCode, (match0, code, punct) => {
      if (punct) {
        return '+'.repeat(match0.length);
      }
      if (code) {
        return code + match0.slice(code.length, -code.length).replaceAll('`', '+') + code;
      }
      return match0;
    });

    // Mask out other blocks
    maskedSrc = this.#maskBlocks(maskedSrc, src);

    // Mask out blocks from extensions
    maskedSrc = this.options.hooks?.emStrongMask?.call({ lexer: this }, maskedSrc) ?? maskedSrc;

    return maskedSrc;
  }

  #tokenizeExtension(extTokenizers: TokenizerExtensionFunction<ParserOutput, RendererOutput>[], src: string, tokens: Token[]): Tokens.Generic | undefined {
    for (let i = 0; i < extTokenizers.length; i++) {
      const token = extTokenizers[i].call({ lexer: this }, src, tokens);
      if (token) {
        return token;
      }
    }
  }

  #countLeadingRun(src: string): number {
    const code = src.charCodeAt(0);
    let runEnd = 1;
    while (runEnd < src.length && src.charCodeAt(runEnd) === code) {
      runEnd++;
    }
    return runEnd;
  }

  /**
   * Append `raw` and `text` to a merged block token while tracking whether `raw`
   * ended with a newline in O(1) to avoid flattening growing cons strings.
   */
  #appendBlockText(lastToken: Tokens.Generic, raw: string, text: string, popInlineQueue = false) {
    const endsWithNewline = lastToken === this.#lastRawToken
      ? this.#lastRawEndsWithNewline
      : lastToken.raw.endsWith('\n');
    lastToken.raw += (endsWithNewline ? '' : '\n') + raw;
    this.#lastRawToken = lastToken;
    this.#lastRawEndsWithNewline = raw.length > 0 ? raw.endsWith('\n') : true;
    lastToken.text += '\n' + text;
    if (popInlineQueue) {
      this.inlineQueue.pop();
    }
    this.inlineQueue.at(-1)!.src = lastToken.text;
  }

  #clipSrcForExtensions(src: string, startHooks: TokenizerStartFunction<ParserOutput, RendererOutput>[]): string {
    let startIndex = Infinity;
    const tempSrc = src.slice(1);
    for (let i = 0; i < startHooks.length; i++) {
      const tempStart = startHooks[i].call({ lexer: this }, tempSrc);
      if (typeof tempStart === 'number' && tempStart >= 0) {
        startIndex = Math.min(startIndex, tempStart);
      }
    }
    return startIndex < Infinity ? src.substring(0, startIndex + 1) : src;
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
