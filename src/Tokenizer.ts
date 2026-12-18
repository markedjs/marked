import { _defaults } from './defaults.ts';
import {
  rtrim,
  splitCells,
  findClosingBracket,
  findAutolinkEnd,
  expandTabs,
  expandBlockquoteTabs,
  normalizeLabel,
  decodeNumericCharacterReferences,
  trimTrailingBlankLines,
  trimTrailingSpaceTabNewline,
  cachedLastPossibleEmStrongCloserIndex,
  cachedLastPossibleDelCloserIndex,
} from './helpers.ts';
import type { Rules } from './rules.ts';
import type { _Lexer } from './Lexer.ts';
import type { Links, Tokens, Token } from './Tokens.ts';
import type { MarkedOptions } from './MarkedOptions.ts';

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

// A link reference definition at the start of src, as the def tokenizer takes it
function execDef(src: string, rules: Rules) {
  const def = rules.block.def.exec(src);
  // outside angle brackets a link destination holds only balanced parentheses
  return def && (rules.other.startAngleBracket.test(def[2]) || findClosingBracket(def[2], '()') === -1) ? def : null;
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

// What the checked lines of a list item show about the block a lazy line would continue
interface ItemLines {
  // Column of the paragraph text the item's last line surely continues; -1 if unsure
  col: number;
  // Indent that keeps a lazy setext underline after indented text in that paragraph
  pad: number;
  // Whether the item's last line is the underline of a setext heading
  heading: boolean;
  // The paragraph text at col, whose leading link reference definitions an underline does not make a heading
  para: string;
  // Whether para is known to hold paragraph text after its definitions
  real: boolean;
  // What a later line of para needs to hold to complete a link reference definition left open in it, as `]` in `[a`
  pend: string;
  // The last line of that paragraph text, which a delimiter row can turn into the header of a GFM table
  line: string;
  // Whether the last checked line is in a GFM table, whose rows are not paragraph text
  table: boolean;
  // Containers the last checked line is in, inside the item: -1 for a blockquote, otherwise the
  // indent of a nested list item's content from where its container's content starts
  path: number[];
  // Number of those containers holding a fence or html block that may hold every later line in them; -1 if there is none.
  // Pedantic lists are not checked
  fence: number;
  // The opening of that fence if it is a code fence, whose closing line ends it
  open: string;
  // Whether the last of those containers is a list item with no content yet, so a blank line ends it
  empty: boolean;
}

// Check lines of a list item, which are relative to its content column `indent`
// A table or heading is only tracked while its tokenizer is not overridden
function trackItemLines(item: ItemLines, lines: string, indent: number, rules: Rules, table: boolean, heading: boolean, htmlBeginRegex: RegExp) {
  const other = rules.other;
  for (const added of lines.split('\n')) {
    // Tabs are expanded from the item's content column so that markers and text keep their columns
    const expanded = added.includes('\t') ? expandTabs(added, indent) : added;
    // Match the line against the containers the last line is in
    let pos = 0;
    let matched = 0;
    for (const col of item.path) {
      const rest = expanded.slice(pos);
      if (col < 0) {
        const marker = other.nestedBlockMarker.exec(rest);
        if (!marker?.[0].includes('>')) {
          break;
        }
        pos += marker[0].length;
      } else {
        const restIndent = rest.search(other.nonSpaceChar);
        if (restIndent >= 0 && restIndent < col) {
          break;
        }
        pos += col;
      }
      matched++;
    }
    let block = expanded.slice(pos);
    let blockIndent = block.search(other.nonSpaceChar);
    item.heading = false;
    if (item.fence >= 0 && matched >= item.fence) {
      const close = item.open && other.blockquoteFenceClose.exec(block);
      if (close && close[1][0] === item.open[0] && close[1].length >= item.open.length) {
        item.fence = -1;
        item.open = '';
      }
      continue;
    }
    if (item.table) {
      // A table row goes on in the same containers until a blank line, indented code or another block
      if (matched === item.path.length && blockIndent >= 0 && blockIndent < 4) {
        const row = block.slice(blockIndent);
        if (!other.listTextInterrupt.test(row) && !other.blockquoteListItemStart.test(row) && !htmlBeginRegex.test(row)) {
          continue;
        }
      }
      item.table = false;
    }
    if (item.col >= 0 && blockIndent >= 0) {
      const text = block.slice(blockIndent);
      // Indented code and plain text cannot interrupt a paragraph, so the line goes on with it, lazily if it
      // skips some containers. Only a list that could interrupt the paragraph itself starts after all of them
      const goesOn = blockIndent > 3 || !(other.listTextInterrupt.test(text) || htmlBeginRegex.test(text)
        || (matched < item.path.length ? other.nestedBlockMarker : other.listInterruptsParagraph).test(text));
      if (matched === item.path.length && blockIndent < 4) {
        // A delimiter row in all the containers of the paragraph turns its last line into a table header.
        // The table tokenizer gets the row's own tabs, which a delimiter row cannot hold, so the row's
        // text must end the line as it is, while tabs before it, as in `>\t---|---`, may be expanded
        const header = table && added.endsWith(text) && other.tableHeader.exec(`${item.line}\n${block}`);
        const tableHeader = header && !execDef(item.line, rules) && other.tableDelimiter.test(header[2])
          && splitCells(header[1]).length === header[2].replace(other.tableAlignChars, '').split('|').length;
        // An underline in all the containers of the paragraph makes it a setext heading
        const underline = heading && other.listSetextUnderline.test(block);
        // A list item or html block that cannot interrupt a paragraph, as in `[a]: /url\n2. b`, starts after only definitions
        const blockStart = goesOn && (other.nestedBlockMarker.test(text) || rules.block.html.test(text));
        // So whether a line starts a block, a table or a heading depends on what para holds past its link
        // reference definitions. A paragraph is checked until it shows text, so they are not scanned again and again
        let real = item.real || !!item.pend;
        if (!real && (tableHeader || underline || blockStart)) {
          let rest = item.para;
          let last = '';
          let def;
          while (rest && (def = execDef(rest, rules))) {
            last = def[0];
            rest = rest.slice(last.length);
          }
          real = !!rest;
          if (real) {
            // Text that later lines can still complete into a definition, as in `[a\n2. b]: /url`, is only
            // checked again once a line holds what it needs, and the definitions before it are dropped
            const open = other.defPrefix.exec(last + rest) ?? other.defPrefix.exec(rest);
            item.real = !open;
            if (open) {
              item.para = open.input;
              item.pend = open[2] ? (open[2][0] === '(' ? ')' : open[2][0]) : open[1] ? '' : ']';
            }
          } else {
            // Otherwise the line starts paragraph text
            item.para = '';
            if (blockStart) {
              item.col = -1;
            }
          }
        }
        if (real && (tableHeader || underline)) {
          item.table = !!tableHeader;
          item.heading = !tableHeader;
          item.col = -1;
          continue;
        }
      }
      if (item.col >= 0 && goesOn) {
        // Indented code is not checked as a table header, since the code tokenizer adds it to the text first
        item.line = blockIndent > 3 ? '' : text;
        item.para = item.para ? `${item.para}\n${text}` : text;
        if (text.includes(item.pend)) {
          item.pend = '';
        }
        continue;
      }
    }
    item.col = -1;
    // A blank line ends the blockquotes it skips, and a list item that has no content yet
    item.path.length = blockIndent < 0 && item.empty && matched === item.path.length ? matched - 1 : matched;
    item.empty = false;
    // List item and blockquote markers open nested blocks
    item.fence = -1;
    item.open = '';
    let marker;
    while (!rules.block.hr.test(block) && (marker = other.nestedBlockMarker.exec(block))) {
      const start = pos;
      pos += marker[0].length;
      if (marker[0].includes('>')) {
        item.path.push(-1);
      } else {
        // The content of an item starts at its text, or one space after the marker if it is empty or starts with indented code
        const padding = expanded.slice(pos).search(other.nonSpaceChar);
        item.empty = padding < 0;
        pos += padding > 3 ? 0 : item.empty ? +!marker[0].endsWith(' ') : padding;
        item.path.push(pos - start);
      }
      block = expanded.slice(pos);
    }
    blockIndent = block.search(other.nonSpaceChar);
    if (blockIndent < 0 || blockIndent > 3) {
      continue;
    }
    const text = block.slice(blockIndent);
    if (!other.listTextInterrupt.test(text) && !rules.block.html.test(text)) {
      item.col = pos + blockIndent;
      item.line = text;
      item.para = text;
      item.real = false;
      item.pend = '';
      // A nested block's tokenizer handles the underline as its own lazy line
      item.pad = item.path.length ? 0 : item.col + 4;
    } else if ('`~<'.includes(text[0])) { // a fence or html block may hold every later line
      item.fence = item.path.length;
      item.open = other.blockquoteFenceOpen.exec(text)?.[1] ?? '';
    }
  }
}

function isLabelEndInsideToken(src: string, label: string, labelStart: number, rules: Rules) {
  if (!label.includes('<')) {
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

    const tokenSrc = src.slice(labelStart + i);
    const token = rules.inline.tag.exec(tokenSrc) || rules.inline.autolink.exec(tokenSrc);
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
    // A definition with no intervening blank line continues its paragraph.
    if (!this.options.pedantic && this.lexer?.state.lastToken?.type === 'def') {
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
      // Remaining lines are tracked with an offset instead of repeatedly
      // slicing the array, which copied every remaining line on each chunk
      // and made long blockquotes quadratic.
      let lineStart = 0;
      // Raw and text are collected as parts and joined once at the end:
      // concatenating the growing strings per chunk makes long blockquotes
      // quadratic once the engine keeps flattening the cons strings.
      const rawParts: string[] = [];
      const textParts: string[] = [];
      const tokens: Token[] = [];

      while (lineStart < lines.length) {
        let inBlockquote = false;
        const currentLines = [];

        let i;
        for (i = lineStart; i < lines.length; i++) {
          // get lines up to a continuation
          if (this.rules.other.blockquoteStart.test(lines[i])) {
            currentLines.push(lines[i]);
            inBlockquote = true;
          } else if (!inBlockquote) {
            currentLines.push(lines[i]);
          } else {
            break;
          }
        }
        lineStart = i;

        const currentRaw = currentLines.join('\n');
        // expandBlockquoteTabs needs the marker's column, which is unknown inside a list item
        // or a block quote, where the outermost block quote has already expanded the markers
        const expandColumns = this.lexer.state.top && !this.lexer.state.inBlockquote && currentRaw.includes('\t');
        const currentText = (expandColumns ? expandBlockquoteTabs(currentLines) : currentRaw)
          // a tab right after the block quote marker runs to the next tab stop, and
          // the marker only consumes one space of it; the rest is content.
          // After a space the marker consumes it whole, so later tabs stay literal.
          .replace(
            this.rules.other.blockquoteMarkerWhitespace,
            (_: string, marker: string, whitespace: string) => {
              // The optional space after ">" is marker; anything after that is
              // content (e.g. a tab that opens a fenced code line) and must not
              // be expanded. Tabs with no leading space are structural and are
              // expanded so indented code under the quote still works.
              if (whitespace.startsWith(' ')) {
                return marker + ' ' + whitespace.slice(1);
              }
              return marker + expandTabs(whitespace, marker.length);
            },
          )
          // precede setext continuation with 4 spaces so it isn't a setext
          .replace(this.rules.other.blockquoteSetextReplace, '\n    $1')
          .replace(this.rules.other.blockquoteSetextReplace2, '');
        rawParts.push(currentRaw);
        textParts.push(currentText);

        // parse blockquote lines as top level tokens
        // merge paragraphs if this is a continuation
        const top = this.lexer.state.top;
        const outerInBlockquote = this.lexer.state.inBlockquote;
        const outerLastToken = this.lexer.state.lastToken;
        this.lexer.state.top = true;
        this.lexer.state.inBlockquote = true;
        this.lexer.blockTokens(currentText, tokens, true);
        this.lexer.state.top = top;
        this.lexer.state.inBlockquote = outerInBlockquote;

        // if there is no continuation then we are done
        if (lineStart >= lines.length) {
          break;
        }

        let lastTokenIndex = tokens.length - 1;
        // Trailing whitespace does not turn a non-paragraph block into a lazy paragraph.
        while (!this.options.pedantic && lastTokenIndex >= 0 && tokens[lastTokenIndex].type === 'space') {
          lastTokenIndex--;
        }
        const lastToken = tokens[lastTokenIndex];
        // Space tokens after the block being continued are replayed with it, so the
        // whitespace (and any hard break it carries) is kept and no space token is
        // left behind after the replaced block.
        const trailingRaw = tokens.slice(lastTokenIndex + 1).map(t => t.raw).join('');

        if (lastToken?.type === 'code' || lastToken?.type === 'heading' || lastToken?.type === 'hr' || lastToken?.type === 'html' || lastToken?.type === 'table') {
          // blockquote continuation cannot be preceded by a code block, heading, hr, html block or table
          break;
        } else if (lastToken?.type === 'blockquote') {
          // include continuation in nested blockquote
          const oldToken = lastToken as Tokens.Blockquote;
          // The continuation lines belong to the same nesting frame as the
          // nested blockquote, which already had one '>' marker stripped, so
          // strip one marker from them too. Otherwise a restated marker after a
          // lazy line is re-parsed as a spurious deeper blockquote.
          const continuation = lines.slice(lineStart).join('\n');
          const newText = oldToken.raw + trailingRaw + '\n' + continuation.replace(this.rules.other.blockquoteSetextReplace2, '');
          this.lexer.state.inBlockquote = true;
          this.lexer.state.lastToken = tokens[lastTokenIndex - 1];
          const newToken = this.blockquote(newText)!;
          this.lexer.state.inBlockquote = outerInBlockquote;
          this.lexer.state.lastToken = outerLastToken;
          tokens.splice(lastTokenIndex, tokens.length - lastTokenIndex, newToken);

          // Only include continuation lines the nested blockquote actually
          // consumed. Unconsumed trailing lines must stay out of `raw` so the
          // lexer can still tokenize them (paragraph, next blockquote, etc.).
          const afterRaw = newText.slice(newToken.raw.length);
          const leftover = afterRaw.startsWith('\n') ? afterRaw.slice(1) : afterRaw;
          const leftoverCount = leftover ? leftover.split('\n').length : 0;
          const consumedCount = Math.max(0, lines.length - lineStart - leftoverCount);
          if (consumedCount > 0) {
            rawParts.push(lines.slice(lineStart, lineStart + consumedCount).join('\n'));
          }
          const joinedText = textParts.join('\n');
          textParts.length = 0;
          textParts.push(joinedText.slice(0, Math.max(0, joinedText.length - trailingRaw.length - oldToken.text.length)) + newToken.text);

          // A leftover line that starts with '>' still belongs to this
          // blockquote; any other leftover line ends it.
          lineStart += consumedCount;
          if (lineStart < lines.length && this.rules.other.blockquoteStart.test(lines[lineStart])) {
            continue;
          }
          break;
        } else if (lastToken?.type === 'list') {
          // include continuation in nested list
          const oldToken = lastToken as Tokens.List;
          // Strip one blockquote marker level from the continuation lines, like
          // the nested-blockquote branch above: oldToken.raw is already in the
          // marker-stripped frame, so unstripped '>' lines would end the
          // replayed list after the first item. Following items would then be
          // lexed as separate lists, and the remaining lines re-joined and
          // re-lexed on every chunk (quadratic). Tabs right after the marker
          // are expanded to the next tab stop first (as in the main loop
          // above), so stripping consumes one space of the expansion rather
          // than the whole tab.
          const stripContinuationMarkers = (value: string) => {
            const expanded = value.includes('\t')
              ? value.replace(
                this.rules.other.blockquoteMarkerWhitespace,
                (_: string, marker: string, whitespace: string) => {
                  if (whitespace.startsWith(' ')) {
                    return marker + ' ' + whitespace.slice(1);
                  }
                  return marker + expandTabs(whitespace, marker.length);
                },
              )
              : value;
            return expanded.replace(this.rules.other.blockquoteSetextReplace2, '');
          };
          const newText = oldToken.raw + trailingRaw + '\n' + stripContinuationMarkers(lines.slice(lineStart).join('\n'));
          // Re-lex within this blockquote, not after the outer block run's lastToken
          this.lexer.state.inBlockquote = true;
          this.lexer.state.lastToken = tokens[lastTokenIndex - 1];
          const newToken = this.list(newText)!;
          this.lexer.state.top = top;
          this.lexer.state.inBlockquote = outerInBlockquote;
          this.lexer.state.lastToken = outerLastToken;
          tokens.splice(lastTokenIndex, tokens.length - lastTokenIndex, newToken);

          // The list raw has no '>' markers, so it cannot be cut out of `raw`.
          // Count the continuation lines the list took and add those lines instead.
          const replayedLength = oldToken.raw.length + trailingRaw.length;
          const consumedCount = newToken.raw.length > replayedLength
            ? newText.slice(replayedLength + 1, newToken.raw.length).split('\n').length
            : 0;
          if (consumedCount > 0) {
            const consumed = lines.slice(lineStart, lineStart + consumedCount).join('\n');
            rawParts.push(consumed);
            textParts.push(stripContinuationMarkers(consumed));
          }
          lineStart += consumedCount;

          // A lazy line the list did not take is not a paragraph continuation,
          // e.g. after an empty list item, so it ends the blockquote.
          if (lineStart < lines.length && !this.rules.other.blockquoteStart.test(lines[lineStart])) {
            break;
          }
          continue;
        }
      }

      return {
        type: 'blockquote',
        raw: rawParts.join('\n'),
        tokens,
        text: textParts.join('\n'),
      };
    }
  }

  list(src: string): Tokens.List | undefined {
    let cap = this.rules.block.list.exec(src);
    if (cap) {
      // Inside a list item, paragraph lines are lexed as text tokens, so a list after one would
      // interrupt the paragraph. Only a non-empty list starting with a bullet or 1 can do that
      if (!this.options.pedantic && this.lexer.state.lastToken?.type === 'text'
        && !this.rules.other.listInterruptsParagraph.test(src)) {
        return;
      }

      // src is only consumed from the front, so every raw below is a slice of
      // listSrc rather than a string built up line by line
      const listSrc = src;
      const taken = () => listSrc.length - src.length;
      let bull = cap[1].trim();
      const isOrdered = bull.length > 1;

      const list: Tokens.List = {
        type: 'list',
        raw: '',
        ordered: isOrdered,
        start: isOrdered ? +bull.slice(0, -1) : '',
        loose: false,
        items: [],
      };

      bull = isOrdered ? `\\d{1,9}\\${bull.slice(-1)}` : `\\${bull}`;

      if (this.options.pedantic) {
        bull = isOrdered ? bull : '[*+-]';
      }

      // Get next list item
      const itemRegex = this.rules.other.listItemRegex(bull);
      let endsWithBlankLine = false;
      // Check if current bullet point can start a new List Item
      while (src) {
        let endEarly = false;
        let itemContents = '';
        if (!(cap = itemRegex.exec(src))) {
          break;
        }

        if (this.rules.block.hr.test(src)) { // End list if bullet was actually HR (possibly move into itemRegex?)
          break;
        }

        const itemStart = taken();
        src = src.substring(cap[0].length);

        const firstLine = cap[2].split('\n', 1)[0];
        const bulletIndent = cap[1].length;
        let line = this.options.pedantic
          ? expandTabs(firstLine, bulletIndent)
          : firstLine.replace(this.rules.other.leadingSpaceTab, whitespace => expandTabs(whitespace, bulletIndent));
        let nextLine = src.split('\n', 1)[0];
        let blankLine = this.rules.other.blankLine.test(line);

        let indent = 0;
        if (this.options.pedantic) {
          indent = 2;
          itemContents = line.replace(this.rules.other.leadingSpaceTab, '');
        } else if (blankLine) {
          indent = bulletIndent + 1;
        } else {
          indent = line.search(this.rules.other.nonSpaceChar); // Find first non-space char
          indent = indent > 4 ? 1 : indent; // Treat indented code blocks (> 4 spaces) as having only 1 indent
          itemContents = line.slice(indent);
          // later lines are checked relative to the item content, so drop the spaces after the marker
          line = itemContents;
          indent += bulletIndent;
        }

        if (blankLine && this.rules.other.blankLine.test(nextLine)) { // Items begin with at most one blank line
          // Consume every following blank line so a next item still continues the list
          do {
            src = src.substring(nextLine.length + 1);
            nextLine = src.split('\n', 1)[0];
          } while (src && this.rules.other.blankLine.test(nextLine));
          endEarly = true;
        }

        if (!endEarly) {
          const nextBulletRegex = this.rules.other.nextBulletRegex(indent);
          const hrRegex = this.rules.other.hrRegex(indent);
          const fencesBeginRegex = this.rules.other.fencesBeginRegex(indent);
          const headingBeginRegex = this.options.pedantic
            ? this.rules.other.pedanticHeadingBeginRegex(indent)
            : this.rules.other.headingBeginRegex(indent);
          const htmlBeginRegex = this.rules.other.htmlBeginRegex(indent);
          const blockquoteBeginRegex = this.rules.other.blockquoteBeginRegex(indent);

          // A lazy line continues a paragraph, so it is not checked for the start of a block
          let lineIsLazy = false;
          // Where the lines of itemContents not yet checked for col start
          let textChecked = 0;
          const tracked: ItemLines = {
            col: -1,
            pad: 0,
            heading: false,
            para: '',
            real: false,
            pend: '',
            line: '',
            table: false,
            path: [],
            // Pedantic lists are not checked
            fence: this.options.pedantic ? 0 : -1,
            open: '',
            empty: false,
          };

          // Check if following lines should be included in List Item
          while (src) {
            const rawLine = src.split('\n', 1)[0];
            let nextLineWithoutTabs;
            nextLine = rawLine;

            // Re-align to follow commonmark nesting rules
            if (this.options.pedantic) {
              nextLine = nextLine.replace(this.rules.other.listReplaceNesting, '  ');
              nextLineWithoutTabs = nextLine;
            } else {
              nextLineWithoutTabs = nextLine.replace(this.rules.other.leadingSpaceTab, whitespace => expandTabs(whitespace));
            }

            // End list item if found code fences
            if (fencesBeginRegex.test(nextLine)) {
              break;
            }

            // End list item if found start of new heading
            if (headingBeginRegex.test(nextLine)) {
              break;
            }

            // End list item if found start of html block
            if (htmlBeginRegex.test(nextLine)) {
              break;
            }

            // End list item if found start of blockquote
            if (blockquoteBeginRegex.test(nextLine)) {
              break;
            }

            // End list item if found start of new bullet
            if (nextBulletRegex.test(nextLine)) {
              break;
            }

            // Horizontal rule found
            if (hrRegex.test(nextLine)) {
              break;
            }

            if (nextLineWithoutTabs.search(this.rules.other.nonSpaceChar) >= indent || this.rules.other.blankLine.test(nextLine)) { // Dedent if possible
              itemContents += '\n' + nextLineWithoutTabs.slice(indent);
              lineIsLazy = false;
            } else {
              // not enough indentation
              if (blankLine) {
                break;
              }

              // Check each line added since the last lazy line once
              if ((tracked.fence !== 0 || tracked.open) && textChecked <= itemContents.length) {
                trackItemLines(tracked, itemContents.slice(textChecked), indent, this.rules,
                  !!this.options.gfm && this.table === _Tokenizer.prototype.table, this.lheading === _Tokenizer.prototype.lheading, htmlBeginRegex);
                textChecked = itemContents.length + 1;
              }

              // Only paragraph text has lazy continuation lines, so a line inside an open code fence ends the item
              if (tracked.fence >= 0 && tracked.open) {
                break;
              }

              // The first line of an item always starts a block, which can be a
              // nested list item or block quote. Look past their markers to the
              // block a lazy line would continue. Tabs are left alone because
              // their width depends on the column they start at.
              let lastBlock = line;
              if (!this.options.pedantic && !itemContents.includes('\n') && !line.includes('\t')) {
                lastBlock = skipNestedMarkers(line, hrRegex, this.rules);
                if (this.rules.other.blankLine.test(lastBlock)) { // empty list item or block quote
                  break;
                }
              }

              // paragraph continuation unless last line was a different block level element.
              // A lazy last line was paragraph text, and cutting the item indent off it
              // could make it look like the start of a block, so it is not checked
              const indented = !lineIsLazy && lastBlock.replace(this.rules.other.tabCharGlobal, '    ').search(this.rules.other.nonSpaceChar) >= 4;
              if (!lineIsLazy) {
                if (indented && tracked.col < 0) { // indented code block
                  break;
                }
                if (fencesBeginRegex.test(lastBlock)) {
                  break;
                }
                if (headingBeginRegex.test(lastBlock)) {
                  break;
                }
                if (htmlBeginRegex.test(lastBlock)) {
                  break;
                }
                if (hrRegex.test(lastBlock)) {
                  break;
                }
                // A lazy line cannot go on with a setext heading or a table
                if (tracked.heading || tracked.table) {
                  break;
                }
                if (!this.options.pedantic) {
                  // `line` is relative to the item content, so a block on it can be indented up to 3 spaces whatever
                  // the item indent is. A nested list item or blockquote on it, as in `- # heading` or `> ---`, holds
                  // a block that a lazy line cannot continue either, so check what follows those markers too.
                  const lastBlockLine = line.replace(this.rules.other.nestedContainerMarkers, '');
                  if (this.rules.block.fences.test(lastBlockLine) || this.rules.block.heading.test(lastBlockLine) || this.rules.block.hr.test(lastBlockLine)) {
                    break;
                  }
                }
              }

              // A lazy continuation can look like a setext underline after
              // list indentation is removed. Keep it in the paragraph.
              const setextContinuation = !this.options.pedantic
                && this.rules.other.listSetextUnderline.test(nextLine)
                && (indented || lineIsLazy || (!nextLine.includes('\t') && this.rules.block.lheading.test(`${line}\n${nextLine}`)));
              // After indented paragraph text, indent it past where a block could start.
              // A nested block (pad 0) handles the underline as its own lazy line, so it is not padded
              let continuation = setextContinuation
                ? ' '.repeat(indented ? tracked.pad : (tracked.col >= 0 && !tracked.pad ? 0 : 4)) + nextLine.trimStart()
                : nextLine;
              const nestedItem = !this.options.pedantic && !lineIsLazy && nextLineWithoutTabs.startsWith('    ')
                ? this.rules.block.list.exec(line)
                : null;
              if (nestedItem?.[2]) {
                const markerWidth = nestedItem[1].length;
                const content = nestedItem[2].replace(this.rules.other.leadingSpaceTab, whitespace => expandTabs(whitespace, markerWidth));
                const padding = content.search(this.rules.other.nonSpaceChar);
                if (padding > 0 && padding <= 4
                  && !this.rules.other.nestedBlockMarker.test(content.slice(padding))
                  && nextLineWithoutTabs.search(this.rules.other.nonSpaceChar) >= markerWidth + padding
                  && this.rules.other.listInterruptsParagraph.test(nextLineWithoutTabs.slice(markerWidth + padding))) {
                  // Removing the nested item's indent must not turn lazy text into another list.
                  continuation = `    ${nextLineWithoutTabs}`;
                }
              }
              itemContents += '\n' + continuation;
              textChecked = itemContents.length + 1;
              lineIsLazy = true;
              // Only spaces and tabs are indentation, so other whitespace stays as text
              const lazyText = trimTrailingSpaceTabNewline(nextLine.replace(this.rules.other.leadingSpaceTab, ''));
              // An indented lazy line can't start a table header
              tracked.line = nextLineWithoutTabs.startsWith('    ') ? '' : lazyText;
              tracked.para += '\n' + lazyText;
              if (lazyText.includes(tracked.pend)) {
                tracked.pend = '';
              }
              // A lazy line that goes on with no paragraph text leaves the blocks after it unknown
              if (tracked.col < 0) {
                tracked.fence = 0;
                tracked.open = '';
              }
            }

            blankLine = this.rules.other.blankLine.test(nextLine);

            src = src.substring(rawLine.length + 1);
            line = nextLineWithoutTabs.slice(indent);
          }
        }

        // The loops above appended a '\n' the source may not have had. It could
        // only land on the item that exhausts src, whose raw is trimmed below,
        // and after which nothing reads endsWithBlankLine
        const raw = listSrc.slice(itemStart, taken());

        if (!list.loose) {
          // If the previous item ended with a blank line, the list is loose
          if (endsWithBlankLine) {
            list.loose = true;
          } else if (this.rules.other.doubleBlankLine.test(raw)) {
            endsWithBlankLine = true;
          }
        }

        list.items.push({
          type: 'list_item',
          raw,
          task: !!this.options.gfm && this.rules.other.listIsTask.test(itemContents),
          loose: false,
          text: itemContents,
          tokens: [],
        });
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
      list.raw = trimTrailingSpaceTabNewline(listSrc.slice(0, taken()));

      // Item child tokens handled here at end because we needed to have the final item to trim it first
      // First pass: tokenize items and finalize list.loose from spacers before placing checkboxes
      // Where each item's inline queue entries start, so the checkbox is removed from its own text
      const queueStarts: number[] = [];
      // blockTokens resets top when it finishes, so restore it for the tokens after this list
      const top = this.lexer.state.top;
      for (const item of list.items) {
        this.lexer.state.top = false;
        queueStarts.push(this.lexer.inlineQueue.length);
        item.tokens = this.lexer.blockTokens(item.text, []);

        if (!list.loose) {
          // Check if list should be loose
          const spacers = item.tokens.filter(t => t.type === 'space');
          const hasMultipleLineBreaks = spacers.length > 0 && spacers.some(t => this.rules.other.anyLine.test(t.raw));

          list.loose = hasMultipleLineBreaks;
        }
      }
      this.lexer.state.top = top;

      // Second pass: place task checkboxes using the final list.loose
      for (let i = 0; i < list.items.length; i++) {
        const item = list.items[i];
        const itemToken = item.tokens[0];
        if (item.task && (itemToken?.type === 'text' || itemToken?.type === 'paragraph')) {
          // Remove checkbox markdown from item tokens
          item.text = item.text.replace(this.rules.other.listReplaceTask, '');
          itemToken.raw = itemToken.raw.replace(this.rules.other.listReplaceTask, '');
          itemToken.text = itemToken.text.replace(this.rules.other.listReplaceTask, '');
          // The first token queued its text first, so its entry is found right away
          const inlineQueue = this.lexer.inlineQueue;
          for (let j = queueStarts[i]; j < inlineQueue.length; j++) {
            if (inlineQueue[j].tokens === itemToken.tokens) {
              inlineQueue[j].src = inlineQueue[j].src.replace(this.rules.other.listReplaceTask, '');
              break;
            }
          }

          const taskRaw = this.rules.other.listTaskCheckbox.exec(item.raw);
          if (taskRaw) {
            const checkboxToken: Tokens.Checkbox = {
              type: 'checkbox',
              raw: taskRaw[0] + ' ',
              checked: taskRaw[0] !== '[ ]',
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
      }

      // Set all items to loose if list is loose
      if (list.loose) {
        for (const item of list.items) {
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
    const cap = execDef(src, this.rules);
    if (cap) {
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
    let headers: string[] | undefined;
    let aligns: string[] | undefined;
    if (this.options.gfm && !this.options.pedantic) {
      const header = this.rules.other.tableHeader.exec(src);
      if (!header || !this.rules.other.tableDelimiter.test(header[2])) {
        return;
      }
      headers = splitCells(header[1]);
      aligns = header[2].replace(this.rules.other.tableAlignChars, '').split('|');
      if (headers.length !== aligns.length) {
        return;
      }
    }
    const cap = this.rules.block.table.exec(src);
    if (!cap) {
      return;
    }

    if (!this.rules.other.tableDelimiter.test(cap[2])) {
      // delimiter row must have a pipe (|) or colon (:) otherwise it is a setext heading
      return;
    }

    headers ??= splitCells(cap[1]);
    aligns ??= cap[2].replace(this.rules.other.tableAlignChars, '').split('|');
    const rows = this.rules.other.tableContent.test(cap[3] ?? '')
      ? cap[3].replace(this.rules.other.tableRowBlankLine, '').split('\n')
      : [];

    const item: Tokens.Table = {
      type: 'table',
      raw: rtrim(cap[0], '\n'),
      header: [],
      align: [],
      rows: [],
    };

    if (headers.length !== aligns.length) {
      // header and align columns must be equal, rows can be different.
      return;
    }

    for (const align of aligns) {
      if (this.rules.other.tableAlignRight.test(align)) {
        item.align.push('right');
      } else if (this.rules.other.tableAlignCenter.test(align)) {
        item.align.push('center');
      } else if (this.rules.other.tableAlignLeft.test(align)) {
        item.align.push('left');
      } else {
        item.align.push(null);
      }
    }

    for (let i = 0; i < headers.length; i++) {
      item.header.push({
        text: headers[i],
        tokens: this.lexer.inline(headers[i]),
        header: true,
        align: item.align[i],
      });
    }

    for (const row of rows) {
      item.rows.push(splitCells(row, item.header.length).map((cell, i) => {
        return {
          text: cell,
          tokens: this.lexer.inline(cell),
          header: false,
          align: item.align[i],
        };
      }));
    }

    return item;
  }

  lheading(src: string): Tokens.Heading | undefined {
    const rule = !this.options.pedantic && this.lexer?.state.lastToken?.type === 'def'
      ? this.rules.block.lheadingAfterDef
      : this.rules.block.lheading;
    const cap = rule.exec(src);
    if (cap) {
      let text = cap[1].trim();
      if (!this.options.pedantic && text.includes('\n')) {
        // Continuation lines have the same indentation rules as paragraphs.
        text = text.replace(this.rules.other.setextContinuationIndent, '\n');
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
    const cap = this.rules.block.paragraph.exec(src);
    if (cap) {
      const line = cap[1].charAt(cap[1].length - 1) === '\n'
        ? cap[1].slice(0, -1)
        : cap[1];
      // CommonMark strips leading whitespace from every line of a paragraph.
      // Only scan when a line can actually start with whitespace.
      const text = line.indexOf('\n') === -1 && line.charCodeAt(0) > 32
        ? line
        : line.replace(this.rules.other.leadingSpaceTabGlobal, '');
      return {
        type: 'paragraph',
        raw: cap[0],
        text,
        tokens: this.lexer.inline(text),
      };
    }
  }

  text(src: string): Tokens.Text | undefined {
    const cap = this.rules.block.text.exec(src);
    if (cap) {
      let raw = cap[0];
      let text = cap[0];
      // Indented code cannot interrupt the text, so indented lines continue it
      // up to the next blank line
      const continuation = this.rules.other.textIndentedContinuation.exec(src.slice(raw.length));
      if (continuation) {
        raw += continuation[0];
        text += continuation[0].replace(this.rules.other.codeRemoveIndent, '');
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
      if (!this.options.pedantic && isLabelEndInsideToken(src, cap[1], labelStart, this.rules)) {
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
      if (!this.options.pedantic && isLabelEndInsideToken(src, cap[1], labelStart, this.rules)) {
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
    let match = this.rules.inline.emStrongLDelim.exec(src);
    if (!match) return;
    if (!match[1] && !match[2] && !match[3] && !match[4]) return;

    const delimChar = match[0][0];
    // A mid-run opener (for example the second star of an unmatched `**`) must
    // only pair with a delimiter that can only close, otherwise it steals the
    // opener of a later span (`**a*b*c` must be `**a<em>b</em>c`).
    const midRun = prevChar === delimChar;

    // The start of this delimiter run may already be behind src, either taken
    // as text after the whole run failed to match or used to close an earlier
    // span. Flanking and rules 9-10 are about the whole run, so find its start.
    // Pedantic follows markdown.pl, which has no such rules.
    const srcStart = maskedSrc.length - src.length;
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
      const otherDelim = delimChar === '*' ? '_' : '*';

      // Rules 9-10 count the whole run, and also apply when the opener could
      // close as well (`a*b**`, where `*` is both left- and right-flanking).
      const runLength = srcStart - runStart + lLength;
      const openerCanClose = !this.options.pedantic && !!runPrevChar.trim()
        && (!!nextChar || (delimChar === '*' && !runPrevPunct));
      if (delimChar !== '*' && delimChar !== '_') return;
      const endReg = delimChar === '*' ? this.rules.inline.emStrongRDelimAst : this.rules.inline.emStrongRDelimUnd;
      const lastPossibleEmStrongCloserIndex = cachedLastPossibleEmStrongCloserIndex(this, maskedSrc, delimChar);
      const emStrongCloserWindowStart = maskedSrc.length - src.length + lLength;
      if (lastPossibleEmStrongCloserIndex < emStrongCloserWindowStart) return;
      // Clip maskedSrc to same section of string as src (move to lexer?)
      maskedSrc = maskedSrc.slice(-1 * src.length + lLength);
      const lastPossibleEmStrongCloserIndexInWindow = lastPossibleEmStrongCloserIndex - emStrongCloserWindowStart;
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
        let closesMid = rLength <= midOpenTotal
          && !!((midOpenLength + rLength) % 3 || !(midOpenLength % 3 || rLength % 3));
        if (closesMid) {
          while (otherDelimIndex < match.index && maskedSrc[otherDelimIndex] !== otherDelim) otherDelimIndex++;
          closesMid = otherDelimIndex >= match.index;
        }

        if (match[3] || match[4]) { // found another Left Delim
          delimTotal += rLength;
          continue;
        } else if (match[5] || match[6] || (openerCanClose && closesRun)) { // either Left or Right Delim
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

        // shortcut: where this closer would end the scan, this run stays
        // unmatched even if a later closer could close it. Known gap:
        // `*a**b** c*` gives `*a<strong>b</strong> c*` where CommonMark gives
        // `<em>a<strong>b</strong> c</em>`; scanning on would make emphasis
        // quadratic.
        if (closesMid && delimTotal <= rLength) break;

        delimTotal -= rLength;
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
    if (src.charCodeAt(0) !== 126) return; // ~
    let match = this.rules.inline.delLDelim.exec(src);
    if (!match) return;

    const nextChar = match[1] || '';

    if (!nextChar || !prevChar || this.rules.inline.punctuation.test(prevChar)) {
      // unicode Regex counts emoji as 1 char; spread into array for proper count
      const lLength = [...match[0]].length - 1;
      let rDelim, rLength, delimTotal = lLength;

      const endReg = this.rules.inline.delRDelim;
      const lastPossibleDelCloserIndex = cachedLastPossibleDelCloserIndex(this, maskedSrc);
      const delCloserWindowStart = maskedSrc.length - src.length + lLength;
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
