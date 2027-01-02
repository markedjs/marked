const noopTest = { exec: () => null } as unknown as RegExp;

function cachedIndentRegex(createRegex: (indent: number) => RegExp) {
  const cache: RegExp[] = [];
  return (indent: number) => {
    const cacheIndex = Math.max(0, Math.min(3, indent - 1));
    let regex = cache[cacheIndex];
    if (!regex) {
      regex = createRegex(cacheIndex);
      cache[cacheIndex] = regex;
    }
    return regex;
  };
}

const caret = /(^|[^\[])\^/g;

function edit(regex: string | RegExp, opt = '') {
  let source = typeof regex === 'string' ? regex : regex.source;
  const obj = {
    replace: (name: string | RegExp, val: string | RegExp) => {
      let valSource = typeof val === 'string' ? val : val.source;
      valSource = valSource.replace(caret, '$1');
      source = source.replace(name, valSource);
      return obj;
    },
    getRegex: () => {
      return new RegExp(source, opt);
    },
  };
  return obj;
}

// use a default variable to ensure the regex is evaluated on client and not removed by minifiers
const supportsLookbehind = ((a = '') => {
try {
  return !!new RegExp('(?<=1)(?<!1)' + a);
} catch {
  // See browser support here:
  // https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Regular_expressions/Lookbehind_assertion
  return false;
}
})();

// A delimiter row starting with a single dash and whitespace is a list item.
const gfmTableDelimiter = /(?!-[ \t])(?:\|[ \t]*)?:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*(?:\|[ \t]*)?/;
const gfmTableHeader = edit(/^ *([^\n ][^\n]*)\n {0,3}(delimiter)/)
  .replace('delimiter', gfmTableDelimiter)
  .getRegex();

const gfmTaskMarker = /\[[\t\fxX\p{Z}]\]/u;

const _other = {
  codeRemoveIndent: /^(?: {0,3}\t| {1,4})/gm,
  codeTrailingBlankLine: /\n[ \t]+$/,
  listInterruptsParagraph: /^ {0,3}(?:[*+-]|0{0,8}1[.)])[ \t]+[^ \t\n]/,
  indentCodeCompensation: /^( {1,3})(?:`{3}|~{3})/,
  beginningSpace: /^[ \t]{1,3}/,
  endingHash: /#$/,
  startingSpaceChar: /^ /,
  endingSpaceChar: / $/,
  endingSpaceTabChar: /[ \t]$/,
  nonSpaceChar: /[^ ]/,
  newLineCharGlobal: /\n/g,
  tabCharGlobal: /\t/g,
  leadingSpaceTab: /^[ \t]+/,
  leadingSpaceTabGlobal: /^[ \t]+/gm,
  multipleSpaceGlobal: /\s+/g,
  multipleSpaceTabGlobal: /[ \t\r\n]+/g,
  blankLine: /^[ \t]*$/,
  doubleBlankLine: /\n[ \t]*\n[ \t]*$/,
  textIndentedContinuation: /^(?:\n(?: {4}| {0,3}\t)[ \t]*[^ \t\n][^\n]*)+/,
  blockquoteStart: /^ {0,3}>/,
  // Custom quote tokenizers may still use these Setext and marker rules.
  // Neutralize a lazy setext underline, including one with trailing tabs.
  // CommonMark §4.3 allows those tabs on a real underline, so the same class
  // has to be recognized here or a lazy `===\t` becomes a heading.
  blockquoteSetextReplace: /\n {0,3}((?:=+|-+)[ \t]*)(?=\n|$)/g,
  blockquoteSetextReplace2: /^ {0,3}>[ \t]?/gm,
  // Retained for custom tokenizers that expand tabs after a quote marker.
  blockquoteMarkerWhitespace: /^( {0,3}>)(\t[ \t]*)/gm,
  blockquoteFenceOpen: /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/,
  blockquoteFenceClose: /^ {0,3}(`{3,}|~{3,})[ \t]*$/,
  blockquoteListItemStart: /^ {0,3}(?:[*+-]|\d{1,9}[.)])(?:[ \t]|$)/,
  nestedBlockMarker: /^ {0,3}(?:(?:[*+-]|\d{1,9}[.)])(?: |$)|> ?)/,
  // matches every line of only list item and blockquote markers, and some paragraph text like `1.2.`
  onlyMarkers: /^[-*+>\d.) \t]*[-*+>.)][ \t]*$/,
  listSetextUnderline: /^ {0,3}(?:=+|-+)[ \t]*$/,
  setextContinuationIndent: /\n[ \t]+/g,
  listReplaceNesting: /^ {1,4}(?=( {4})*[^ ])/g,
  listIsTask: edit(/^marker[ \t]+[^ \t\n]/, 'u').replace('marker', gfmTaskMarker).getRegex(),
  listReplaceTask: edit(/^marker[ \t]+/, 'u').replace('marker', gfmTaskMarker).getRegex(),
  listTaskCheckbox: gfmTaskMarker,
  anyLine: /\n.*\n/,
  hrefBrackets: /^<([^\n]*)>$/,
  tableHeader: edit(/^header(?:\n|$)/).replace('header', gfmTableHeader).getRegex(),
  tableDelimiter: /[:|]/,
  tableDelimiterRow: edit(/^(?=[- \t]*[:|])[ \t]*delimiter$/).replace('delimiter', gfmTableDelimiter).getRegex(),
  tableContent: /[^ \t\r\n]/,
  tableRowBlankLine: /\n[ \t]*$/,
  // Custom table tokenizers can still use these rules on the raw delimiter row.
  tableAlignChars: /^\||\|[ \t]*$/g,
  tableAlignRight: /^[ \t]*-+:[ \t]*$/,
  tableAlignCenter: /^[ \t]*:-+:[ \t]*$/,
  tableAlignLeft: /^[ \t]*:-+[ \t]*$/,
  startATag: /^<a /i,
  endATag: /^<\/a>/i,
  startPreScriptTag: /^<(pre|code|kbd|script)(\s|>)/i,
  endPreScriptTag: /^<\/(pre|code|kbd|script)(\s|>)/i,
  startAngleBracket: /^</,
  endAngleBracket: />$/,
  pedanticHrefTitle: /^([^'"]*[^\s])\s+(['"])(.*)\2/,
  unicodeAlphaNumeric: /[\p{L}\p{N}\p{M}\p{Cf}]/u,
  // backtick runs and the escapes that `inline.anyPunctuationOutsideCode` masks
  backtickRunOrEscape: /`+|\\([\p{P}\p{S}])/gu,
  numericCharacterReference: /&#(?:(\d{1,7})|[Xx]([A-Fa-f0-9]{1,6}));/,
  numericCharacterReferenceOrAmpersand: /&#(?:(\d{1,7})|[Xx]([A-Fa-f0-9]{1,6}));|&(?!(#\d{1,7}|#[Xx][a-fA-F0-9]{1,6}|\w+);)/g,
  escapeTest: /[&<>"']/,
  escapeReplace: /[&<>"']/g,
  escapeTestNoEncode: /[<>"']|&(?!(#\d{1,7}|#[Xx][a-fA-F0-9]{1,6}|\w+);)/,
  escapeReplaceNoEncode: /[<>"']|&(?!(#\d{1,7}|#[Xx][a-fA-F0-9]{1,6}|\w+);)/g,
  caret,
  percentDecode: /%25/g,
  unchangedUrl: /^[\w\-.!~*'();/?:@&=+$,#%]*$/,
  // Custom table tokenizers can still use these rules to split table rows.
  findPipe: /\|/g,
  splitPipe: / \|/,
  slashPipe: /\\\|/g,
  carriageReturn: /\r\n|\r/g,
  spaceLine: /^ +$/gm,
  notSpaceStart: /^\S*/,
  endingNewline: /\n$/,
  listItemRegex: (bull: string) => new RegExp(`^( {0,3}${bull})((?:[\t ][^\\n]*)?(?:\\n|$))`),
  nextBulletRegex: cachedIndentRegex((indent: number) => new RegExp(`^ {0,${indent}}(?:[*+-]|\\d{1,9}[.)])((?:[ \t][^\\n]*)?(?:\\n|$))`)),
  hrRegex: cachedIndentRegex((indent: number) => new RegExp(`^ {0,${indent}}((?:-[ \t]*){3,}|(?:_[ \t]*){3,}|(?:\\*[ \t]*){3,})(?:\\n+|$)`)),
  // a backtick fence's info string cannot contain a backtick, so `` ``` ` `` is paragraph text
  fencesBeginRegex: cachedIndentRegex((indent: number) => new RegExp(`^ {0,${indent}}(?:\`{3,}(?=[^\`\\n]*(?:\\n|$))|~~~)`)),
  // an ATX heading needs a space (or the end of the line) after the hashes, so a line
  // like `#tag` does not end a list item; pedantic mode accepts it as a heading
  headingBeginRegex: cachedIndentRegex((indent: number) => new RegExp(`^ {0,${indent}}#{1,6}(?:[ \\t\\n]|$)`)),
  pedanticHeadingBeginRegex: cachedIndentRegex((indent: number) => new RegExp(`^ {0,${indent}}#`)),
  // a list item ends where a paragraph would be interrupted, so this mirrors the
  // html start conditions in the paragraph rule below; type 7 is excluded there
  htmlBeginRegex: cachedIndentRegex((indent: number) => new RegExp(`^ {0,${indent}}(?:</?(?:${_tag})(?:[ \\t]+|\\n|$|/?>)|<(?:(?:script|pre|style|textarea)(?:[\\s>]|$)|!--)|<\\?|<![A-Za-z]|<!\\[CDATA\\[)`, 'i')),
  blockquoteBeginRegex: cachedIndentRegex((indent: number) => new RegExp(`^ {0,${indent}}>`)),
  // list item and blockquote markers that open nested blocks at the start of a line, as in `- > # heading`
  nestedContainerMarkers: /^(?: {0,3}(?:(?:[*+-]|\d{1,9}[.)])[ \t]+|>[ \t]?))+/,
  // html block types 1 to 5 by their start condition, each ended by the matching listHtmlBlockEnds entry;
  // types 6 and 7 end at a blank line instead
  listHtmlBlockStart: /^ {0,3}(?:(<(?:script|pre|style|textarea)(?:[\s>]|$))|(<!--)|(<\?)|(<![A-Za-z])|(<!\[CDATA\[))/i,
  listHtmlBlockEnds: [/<\/(?:script|pre|style|textarea)>/i, /-->/, /\?>/, />/, /\]\]>/],
  // a list item marker and the space after it, at the start of a list item's content
  nestedListMarkerSpace: /^([*+-]|\d{1,9}[.)])[ \t]+/,
  // text that might start a block other than a paragraph (or a table) once its indentation is removed
  listTextInterrupt: /^(?:[><]|#{1,6}(?:[ \t]|$)|```|~~~|(?:[*+-]|\d{1,9}[.)])(?:[ \t]|$)|(?:=+|-+)[ \t]*$|(?:[-*_][ \t]*){3,}$)|\|/,
  // an ordered list item with text, which interrupts a paragraph only if it starts at 1
  orderedListText: /^ {0,3}\d{1,9}[.)][ \t]+[^ \t\n]/,
};

/**
 * Block-Level Grammar
 */

const newline = /^(?:[ \t]*(?:\n|$))+/;
const blockCode = /^((?: {4}| {0,3}\t)[^\n]+(?:\n(?:[ \t]*(?:\n|$))*)?)+/;
const fences = /^ {0,3}(`{3,}(?=[^`\n]*(?:\n|$))|~{3,})([^\n]*)(?:\n|$)(?:|([\s\S]*?)(?:\n|$))(?: {0,3}(?:(?=`)\1`*|(?=~)\1~*)[ \t]*(?=\n|$)|$)/;
const hr = /^ {0,3}((?:-[\t ]*){3,}|(?:_[ \t]*){3,}|(?:\*[ \t]*){3,})(?:\n+|$)/;
// Lexer normalizes CRLF and CR to LF; Unicode line separators are heading text.
const heading = /^ {0,3}(#{1,6})(?=[ \t\n]|$)([^\n]*)(?:\n+|$)/;
// ATX openers require an ASCII space, tab, or line ending, not Unicode whitespace.
const headingInterrupt = / {0,3}#{1,6}(?:[ \t\n]|$)/;
const bullet = / {0,3}(?:[*+-]|\d{1,9}[.)])/;
const _tag = 'address|article|aside|base|basefont|blockquote|body|caption'
  + '|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption'
  + '|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe'
  + '|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option'
  + '|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title'
  + '|tr|track|ul';
// HTML blocks of types (1) to (6) can interrupt a paragraph, type (7) cannot
// Only tag names are case-insensitive. An /i flag on the surrounding rules
// would also allow a lowercase <![cdata[ to interrupt a paragraph.
const foldTagCase = (tags: string) => tags.replace(/[a-z]/g, c => `[${c}${c.toUpperCase()}]`);
const rawTextTags = 'script|pre|style|textarea';
const createHtmlInterrupt = (pedantic: boolean) => edit(' {0,3}(?:</?(?:tag)(?:[ \\t]+|\\n|/?>)|<(?:(?:rawText)(?:[\\s>]|$)|!--)|<\\?|<![A-Za-z]|<!\\[CDATA\\[)')
  .replace('tag', pedantic ? _tag + '|meta' : foldTagCase(_tag))
  .replace('rawText', pedantic ? rawTextTags : foldTagCase(rawTextTags))
  .getRegex();
const _htmlInterrupt = createHtmlInterrupt(false);
const legacyHtmlInterrupt = createHtmlInterrupt(true);
// The underline may end with spaces or tabs (CommonMark §4.3). Internal
// spaces or tabs still fail to match, and more than three spaces of indent
// still do not.
const lheadingCore = /^(?!bull |blockCode|fences|blockquote|heading|html)((?:lineChar|\n(?![ \t]*\n|listInterrupt|fences|blockquote|heading|hr|html))+?)\n {0,3}(=+|-+)[ \t]*(?:\n+|$)/;
const createLheading = (core: RegExp, headingInterruptRegex: RegExp, listInterrupt: RegExp = _other.listInterruptsParagraph, htmlInterrupt = _htmlInterrupt) => {
  return edit(core)
    .replace(/listInterrupt/g, listInterrupt)
    .replace(/bull/g, bullet)
    .replace(/blockCode/g, /(?: {4}| {0,3}\t)/)
    .replace(/fences/g, / {0,3}(?:`{3,}(?=[^`\n]*(?:\n|$))|~{3,})/)
    .replace(/blockquote/g, / {0,3}>/)
    .replace(/heading/g, headingInterruptRegex)
    .replace(/hr/g, / {0,3}(?:(?:-[\t ]*){3,}|(?:_[ \t]*){3,}|(?:\*[ \t]*){3,})(?:\n+|$)/)
    .replace(/html/g, htmlInterrupt)
    .getRegex();
};
const lheading = createLheading(edit(lheadingCore).replace('lineChar', /[^\n]/).getRegex(), headingInterrupt);
// The line after a definition continues its paragraph: indented code cannot start there, a list only if it can interrupt a paragraph
const lheadingAfterDefCore = /^(?!listInterrupt|fences|blockquote|heading|html)((?:[^\n]|\n(?![ \t]*\n|listInterrupt|fences|blockquote|heading|hr|html))+?)\n {0,3}(=+|-+)[ \t]*(?:\n+|$)/;
const lheadingStartBlockerCore = /^(?:bull |blockCode)/;
const lheadingInterruptCore = /^(?:[ \t]*(?:\n|$)|listInterrupt|fences|blockquote|heading|hr|html)/;
const lheadingContInterruptCore = /\n(?:[ \t]*\n|listInterrupt|fences|blockquote|heading|hr|html)/;
// A definition is part of a paragraph, so a line that ends the paragraph also ends
// the definition. A setext underline turns the lines before it into a heading.
const defInterruptCore = /\n(?:listInterrupt|fences|blockquote|heading|hr|html| {0,3}(?:=+|-+)[ \t]*(?:\n|$))/;
export const other = {
  ..._other,
  lheadingStartBlocker: createLheading(lheadingStartBlockerCore, headingInterrupt),
  lheadingLineInterrupt: createLheading(lheadingInterruptCore, headingInterrupt),
  lheadingContInterrupt: createLheading(lheadingContInterruptCore, headingInterrupt),
  defInterrupt: createLheading(defInterruptCore, headingInterrupt),
};
const _paragraph = /^([^\n]+(?:\n(?!hr|heading|lheading|blockquote|fences|list|html|table|[ \t]+\n)[^\n]+)*)/;
const blockText = /^[^\n]+/;
const _blockLabel = /(?!\s*\])(?:\\[\s\S]|[^\[\]\\\n]|\n(?![ \t]*\n))+/;
// CommonMark allows non-ASCII whitespace in bare reference destinations.
const def = edit(/^ {0,3}\[(label)\]:[ \t]*(?:\n[ \t]*)?([^<\x00-\x20\x7f][^\x00-\x20\x7f]*|<(?:\\.|[^\n<>\\])*>)(?:(?:[ \t]+(?:\n[ \t]*)?|[ \t]*\n[ \t]*)(title))?[ \t]*(?:\n+|$)/)
  .replace('label', _blockLabel)
  // An escaped delimiter is part of the title, so a backslash must consume the
  // next character. An optional closer (`\"?`) lets that character backtrack
  // into the closing quote (`[foo]: /url "t\"` is not a title).
  .replace('title', /(?:"(?:\\[^\n]|\\(?=\n)|[^"\\\n]|\n(?![ \t]*\n))*"|'(?:\\[^\n]|\\(?=\n)|[^'\\\n]|\n(?![ \t]*\n))*'|\((?:\\[^\n]|\\(?=\n)|[^()\\\n]|\n(?![ \t]*\n))*\))/)
  .getRegex();

const list = edit(/^(bull)([ \t][^\n]*?)?(?:\n|$)/)
  .replace(/bull/g, bullet)
  .getRegex();

const _comment = /<!--(?:-?>|[\s\S]*?(?:-->|$))/;
const _attribute = /[ \t]+[a-zA-Z:_][\w.:-]*(?:[ \t]*=[ \t]*"[^"\n]*"|[ \t]*=[ \t]*'[^'\n]*'|[ \t]*=[ \t]*[^\s"'=<>`]+)?/;
const html = edit(
  '^ {0,3}(?:' // optional indentation
+ '<(script|pre|style|textarea)(?:[\\s>]|$)[\\s\\S]*?(?:</(?:script|pre|style|textarea)>[^\\n]*\\n*|$)' // (1) the end tag need not match the start tag
+ '|comment[^\\n]*(\\n+|$)' // (2)
+ '|<(?=\\?)[\\s\\S]*?(?:\\?>[^\\n]*\\n*|$)' // (3) the ? of <? can start the closing ?>
+ '|<![A-Z][\\s\\S]*?(?:>[^\\n]*\\n*|$)' // (4)
+ '|<!\\[CDATA\\[[\\s\\S]*?(?:\\]\\]>[^\\n]*\\n*|$)' // (5)
+ '|</?(tag)(?:[ \\t]+|\\n|/?>|$)[\\s\\S]*?(?:(?:\\n[ \t]*)+\\n|$)' // (6)
+ '|<(?!(?:script|pre|style|textarea)(?![a-z0-9-]))([a-z][a-z0-9-]*)(?:attribute)*?[ \\t]*/?>(?=[ \\t]*(?:\\n|$))[\\s\\S]*?(?:(?:\\n[ \t]*)+\\n|$)' // (7) open tag
+ '|</[a-z][a-z0-9-]*[ \\t]*>(?=[ \\t]*(?:\\n|$))[\\s\\S]*?(?:(?:\\n[ \t]*)+\\n|$)' // (7) closing tag
+ ')', 'i')
  .replace('comment', _comment)
  .replace('tag', _tag)
  .replace('attribute', _attribute)
  .getRegex();

const createParagraph = (listInterrupt: RegExp, headingInterruptRegex: RegExp = headingInterrupt, gfm = false, htmlInterrupt = _htmlInterrupt) => edit(_paragraph)
  .replace('hr', hr)
  .replace('heading', headingInterruptRegex)
  .replace('|lheading', '') // setext headings don't interrupt commonmark paragraphs
  .replace(gfm ? 'table' : '|table', gfm ? other.tableHeader : '')
  .replace('blockquote', ' {0,3}>')
  .replace('fences', ' {0,3}(?:`{3,}(?=[^`\\n]*(?:\\n|$))|~~~)[^\\n]*(?:\\n|$)')
  .replace('list', listInterrupt)
  .replace('html', htmlInterrupt) // pars can be interrupted by html blocks of types (1) to (6)
  .getRegex();

// only non-empty lists starting from 1 can interrupt paragraphs
const paragraph = createParagraph(other.listInterruptsParagraph);
const gfmParagraph = createParagraph(other.listInterruptsParagraph, headingInterrupt, true);

// A failed delimiter cannot start a second table in the same paragraph.
// Custom paragraph rules still decide where to stop.
export function getParagraphRule(rule: RegExp) {
  return rule === gfmParagraph ? paragraph : rule;
}

const listStartsBlock = / {0,3}(?:[*+-]|\d{1,9}[.)])(?:[ \t]|\n|$)/;
// inside a blockquote a bare list marker (any number) starts a sibling list,
// so it must not be lazily continued as paragraph text (unlike a top level
// paragraph, where an empty list cannot interrupt)
const blockquoteParagraph = createParagraph(listStartsBlock);

// a line with only whitespace after the marker is blank, so it must not start a
// paragraph that lazily continues onto the next line
// Only a paragraph can lazily continue the first quoted line. Indented code
// must not scan the remaining document looking for paragraph continuation.
// Later quoted lines may continue an earlier paragraph and keep the old rule.
const blockquoteLine = / {0,3}> ?(?:(?!blank)(paragraph)|[^\n]*)(?:\n|$)/;
const createBlockquote = (paragraph: RegExp) => edit(/^(first)(?:next)*/)
  .replace('first', edit(blockquoteLine).replace('blank', /[ \t]*(?:\n|$)| {4}/).getRegex())
  .replace('next', edit(blockquoteLine).replace('blank', /[ \t]*(?:\n|$)/).getRegex())
  .replace(/paragraph/g, paragraph)
  .getRegex();
const blockquote = createBlockquote(blockquoteParagraph);

/**
 * Normal Block Grammar
 */

const blockNormal = {
  blockquote,
  code: blockCode,
  def,
  fences,
  heading,
  hr,
  html,
  lheading,
  lheadingAfterDef: createLheading(lheadingAfterDefCore, headingInterrupt),
  list,
  newline,
  paragraph,
  table: noopTest,
  text: blockText,
};

type BlockKeys = keyof typeof blockNormal;

/**
 * GFM Block Grammar
 */

// HTML block of type (7): a complete open or closing tag alone on its line
const _htmlTagLine = edit(/ {0,3}<(?:(?!(?:script|pre|style|textarea)(?![a-z0-9-]))[a-z][a-z0-9-]*(?:attribute)*?[ \t]*\/?|\/[a-z][a-z0-9-]*[ \t]*)>[ \t]*(?:\n|$)/, 'i')
  .replace('attribute', _attribute)
  .getRegex();

const gfmTable = edit(/^header(?:\n((?:(?![ \t]*\n|hr|heading|blockquote|code|fences|list|html|tagLine)[^\n]*(?:\n|$))*)\n*|$)/, 'i')
  .replace('header', gfmTableHeader)
  .replace('hr', hr)
  .replace('heading', headingInterrupt)
  .replace('blockquote', ' {0,3}>')
  .replace('code', '(?: {4}| {0,3}\t)[^\\n]')
  .replace('fences', ' {0,3}(?:`{3,}(?=[^`\\n]*(?:\\n|$))|~~~)[^\\n]*(?:\\n|$)')
  .replace('list', listStartsBlock)
  .replace('html', _htmlInterrupt) // tables can be interrupted by html blocks of types (1) to (6)
  .replace('tagLine', _htmlTagLine) // and, unlike paragraphs, by type (7)
  .getRegex();

const blockGfm: Record<BlockKeys, RegExp> = {
  ...blockNormal,
  table: gfmTable,
  paragraph: gfmParagraph,
};

/**
 * Pedantic grammar (original John Gruber's loose markdown specification)
 */

const legacyHeadingInterrupt = / {0,3}#{1,6}(?:\s|$)/;
const legacyLheading = createLheading(edit(lheadingCore).replace('lineChar', /./).getRegex(), legacyHeadingInterrupt, /bull /, legacyHtmlInterrupt);

const blockPedantic: Record<BlockKeys, RegExp> = {
  ...blockNormal,
  blockquote: createBlockquote(createParagraph(listStartsBlock, legacyHeadingInterrupt, false, legacyHtmlInterrupt)),
  html: edit(
    '^ *(?:comment(?: *\\n|\\s*$)'
    + '|<(tag)[\\s\\S]+?</\\1>(?: *\\n{2,}|\\s*$)' // closed tag
    + '|<tag(?:"[^"]*"|\'[^\']*\'|\\s[^\'"/>\\s]*)*?/?>(?: *\\n{2,}|\\s*$))')
    .replace('comment', _comment)
    .replace(/tag/g, '(?!(?:'
      + 'a|em|strong|small|s|cite|q|dfn|abbr|data|time|code|var|samp|kbd|sub'
      + '|sup|i|b|u|mark|ruby|rt|rp|bdi|bdo|span|br|wbr|ins|del|img)'
      + '\\b)\\w+(?!:|[^\\w\\s@]*@)\\b')
    .getRegex(),
  def: /^ *\[([^\]]+)\]: *<?([^\s>]+)>?(?: +(["(][^\n]+[")]))? *(?:\n+|$)/,
  heading: /^(#{1,6})(.*)(?:\n+|$)/,
  fences: noopTest, // fences not supported
  lheading: /^(.+?)\n {0,3}(=+|-+) *(?:\n+|$)/,
  paragraph: edit(_paragraph)
    .replace('hr', hr)
    .replace('heading', ' *#{1,6} *[^\n]')
    .replace('|table', '')
    .replace('blockquote', ' {0,3}>')
    .replace('|fences', '')
    .replace('|list', '')
    .replace('|html', '')
    .replace('lheading', legacyLheading) // last, so the replacements above do not match inside it
    .getRegex(),
};

/**
 * Inline-Level Grammar
 */

const escape = /^\\([!"#$%&'()*+,\-./:;<=>?@\[\]\\^_`{|}~])/;
const inlineCode = /^(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/;
const br = /^( {2,}|\\)\n(?![ \t\n]*$)[ \t]*/;
const inlineText = /^(`+|[^`])(?:(?= {2,}\n)|[\s\S]*?(?:(?=[\\<!\[`*_]|\b_|$)|[^ ](?= {2,}\n)))/;

// list of unicode punctuation marks, plus any missing characters from CommonMark spec
const _punctuation = /[\p{P}\p{S}]/u;
const _punctuationOrSpace = /[\s\p{P}\p{S}]/u;
const _notPunctuationOrSpace = /[^\s\p{P}\p{S}]/u;
const punctuation = edit(/^((?![*_])punctSpace)/, 'u')
  .replace(/punctSpace/g, _punctuationOrSpace).getRegex();

/**
 * Opening punct/quotes excluded from pedantic LDelim nextChar so
 * `aa**"A"**bb` / `aa**(A)**bb` can start strong (Pi + Ps + ASCII straight quotes).
 */
const _openQuote = /[\p{Pi}\p{Ps}"']/u;

// GFM allows ~ inside strong and em for strikethrough
const _punctuationGfmStrongEm = /(?!~)[\p{P}\p{S}]/u;
const _punctuationOrSpaceGfmStrongEm = /(?!~)[\s\p{P}\p{S}]/u;
const _notPunctuationOrSpaceGfmStrongEm = /(?:[^\s\p{P}\p{S}]|~)/u;

// sequences em should skip over [title](link), `code`, <html>
const blockSkip = edit(/link|precode-code|html/, 'g')
  .replace('link', /\[(?:[^\[\]`]|(?<a>`+)[^`]+\k<a>(?!`))*?\]\((?:\\[\s\S]|[^\\\(\)]|\((?:\\[\s\S]|[^\\\(\)])*\))*\)/)
  .replace('precode-', supportsLookbehind ? '(?<!`)()' : '(^^|[^`])')
  .replace('code', /(?<b>`+)[^`]+\k<b>(?!`)/)
  // A `<` whose next angle bracket is another `<` is matched alone, so
  // raw html that holds a `<` (`<!-- <br> -->`, `<a title="<">`) is still
  // found. The caller checks that it really is html.
  .replace('html', /<(?! )(?:[^<>]*?>|(?=[^<>]*<))/)
  .getRegex();

const emStrongLDelimCore = /^(?:\*+(?:((?!\*)punct)|([^\s*]))?)|^_+(?:((?!_)punct)|([^\s_]))?/;

const emStrongLDelim = edit(emStrongLDelimCore, 'u')
  .replace(/punct/g, _punctuation)
  .getRegex();

const emStrongLDelimGfm = edit(emStrongLDelimCore, 'u')
  .replace(/punct/g, _punctuationGfmStrongEm)
  .getRegex();

// Pedantic: do not treat opening punct/quotes as left-delim punct (e.g. **( / **").
const emStrongLDelimPedanticCore = /^(?:\*+(?:((?!\*)(?!openQuote)punct)|([^\s*]))?)|^_+(?:((?!_)(?!openQuote)punct)|([^\s_]))?/;

const emStrongLDelimPedantic = edit(emStrongLDelimPedanticCore, 'u')
  .replace(/openQuote/g, _openQuote)
  .replace(/punct/g, _punctuation)
  .getRegex();

const emStrongRDelimAstCore =
  '^[^_*]*?__[^_*]*?\\*[^_*]*?(?=__)' // Skip orphan inside strong
+ '|[^*]+(?=[^*])' // Consume to delim
+ '|(?!\\*)punct(\\*+)(?=[\\s]|$)' // (1) #*** can only be a Right Delimiter
+ '|notPunctSpace(\\*+)(?!\\*)(?=punctSpace|$)' // (2) a***#, a*** can only be a Right Delimiter
+ '|(?!\\*)punctSpace(\\*+)(?=notPunctSpace)' // (3) #***a, ***a can only be Left Delimiter
+ '|[\\s](\\*+)(?!\\*)(?=punct)' // (4) ***# can only be Left Delimiter
+ '|(?!\\*)punct(\\*+)(?!\\*)(?=punct)' // (5) #***# can be either Left or Right Delimiter
+ '|notPunctSpace(\\*+)(?=notPunctSpace)'; // (6) a***a can be either Left or Right Delimiter

const emStrongRDelimAst = edit(emStrongRDelimAstCore, 'gu')
  .replace(/notPunctSpace/g, _notPunctuationOrSpace)
  .replace(/punctSpace/g, _punctuationOrSpace)
  .replace(/punct/g, _punctuation)
  .getRegex();

const emStrongRDelimAstGfm = edit(emStrongRDelimAstCore, 'gu')
  .replace(/\(\?=\[\\s\]\|\$\)/g, '(?=~*(?:[\\s]|$))')
  .replace(/\(\?=punctSpace\|\$\)/g, '(?=~*(?:punctSpace|$))')
  .replace(/\(\?=notPunctSpace\)/g, `(?=~*${_notPunctuationOrSpace.source})`)
  .replace(/\(\?=punct\)/g, '(?=~*punct)')
  .replace(/notPunctSpace/g, _notPunctuationOrSpaceGfmStrongEm)
  .replace(/punctSpace/g, _punctuationOrSpaceGfmStrongEm)
  .replace(/punct/g, _punctuationGfmStrongEm)
  .getRegex();

// Pedantic: rule 3 requires whitespace before left delim; rule 6 allows punct before close (e.g. `:**bar`).
const emStrongRDelimAstPedanticCore =
  '^[^_*]*?__[^_*]*?\\*[^_*]*?(?=__)' // Skip orphan inside strong
+ '|[^*]+(?=[^*])' // Consume to delim
+ '|(?!\\*)punct(\\*+)(?=[\\s]|$)' // (1) #*** can only be a Right Delimiter
+ '|notPunctSpace(\\*+)(?!\\*)(?=punctSpace|$)' // (2) a***#, a*** can only be a Right Delimiter
+ '|(?!\\*)[\\s](\\*+)(?=notPunctSpace)' // (3) ***a can only be Left Delimiter (whitespace required; not #***a)
+ '|[\\s](\\*+)(?!\\*)(?=punct)' // (4) ***# can only be Left Delimiter
+ '|(?!\\*)punct(\\*+)(?!\\*)(?=punct)' // (5) #***# can be either Left or Right Delimiter
+ '|(?:(?!\\*)punct|notPunctSpace)(\\*+)(?!\\*)(?=notPunctSpace)'; // (6) a***a, #***a, and :** (e.g. **foo:**bar)

const emStrongRDelimAstPedantic = edit(emStrongRDelimAstPedanticCore, 'gu')
  .replace(/notPunctSpace/g, _notPunctuationOrSpace)
  .replace(/punctSpace/g, _punctuationOrSpace)
  .replace(/punct/g, _punctuation)
  .getRegex();

// Normal: no rule 6 for _ (a___a cannot close as emphasis).
const emStrongRDelimUnd = edit(
  '^[^_*]*?\\*\\*[^_*]*?_[^_*]*?(?=\\*\\*)' // Skip orphan inside strong
+ '|[^_]+(?=[^_])' // Consume to delim
+ '|(?!_)punct(_+)(?=[\\s]|$)' // (1) #___ can only be a Right Delimiter
+ '|notPunctSpace(_+)(?!_)(?=punctSpace|$)' // (2) a___#, a___ can only be a Right Delimiter
+ '|(?!_)punctSpace(_+)(?=notPunctSpace)' // (3) #___a, ___a can only be Left Delimiter
+ '|[\\s](_+)(?!_)(?=punct)' // (4) ___# can only be Left Delimiter
+ '|(?!_)punct(_+)(?!_)(?=punct)', 'gu') // (5) #___# can be either Left or Right Delimiter
  .replace(/notPunctSpace/g, _notPunctuationOrSpace)
  .replace(/punctSpace/g, _punctuationOrSpace)
  .replace(/punct/g, _punctuation)
  .getRegex();

// Pedantic: same rule 3/6 adjustments as emStrongRDelimAstPedantic (e.g. `_foo:_bar`).
const emStrongRDelimUndPedanticCore =
  '^[^_*]*?\\*\\*[^_*]*?_[^_*]*?(?=\\*\\*)' // Skip orphan inside strong
+ '|[^_]+(?=[^_])' // Consume to delim
+ '|(?!_)punct(_+)(?=[\\s]|$)' // (1) #___ can only be a Right Delimiter
+ '|notPunctSpace(_+)(?!_)(?=punctSpace|$)' // (2) a___#, a___ can only be a Right Delimiter
+ '|(?!_)[\\s](_+)(?=notPunctSpace)' // (3) ___a can only be Left Delimiter (whitespace required; not #___a)
+ '|[\\s](_+)(?!_)(?=punct)' // (4) ___# can only be Left Delimiter
+ '|(?!_)punct(_+)(?!_)(?=punct)' // (5) #___# can be either Left or Right Delimiter
+ '|(?:(?!_)punct|notPunctSpace)(_+)(?!_)(?=notPunctSpace)'; // (6) a___a, #___a, and :__ (e.g. _foo:_bar)

const emStrongRDelimUndPedantic = edit(emStrongRDelimUndPedanticCore, 'gu')
  .replace(/notPunctSpace/g, _notPunctuationOrSpace)
  .replace(/punctSpace/g, _punctuationOrSpace)
  .replace(/punct/g, _punctuation)
  .getRegex();

// Tilde left delimiter for strikethrough (similar to emStrongLDelim for asterisk)
const delLDelim = edit(/^~~?(?:((?!~)punct)|[^\s~])/, 'u')
  .replace(/punct/g, _punctuation)
  .getRegex();

// Tilde delimiter patterns for strikethrough (similar to asterisk)
const delRDelimCore =
  '^[^~]+(?=[^~])' // Consume to delim
+ '|(?!~)punct(~~?)(?=[\\s]|$)' // (1) #~~ can only be a Right Delimiter
+ '|notPunctSpace(~~?)(?!~)(?=punctSpace|$)' // (2) a~~#, a~~ can only be a Right Delimiter
+ '|(?!~)punctSpace(~~?)(?=notPunctSpace)' // (3) #~~a, ~~a can only be Left Delimiter
+ '|[\\s](~~?)(?!~)(?=punct)' // (4) ~~# can only be Left Delimiter
+ '|(?!~)punct(~~?)(?!~)(?=punct)' // (5) #~~# can be either Left or Right Delimiter
+ '|notPunctSpace(~~?)(?=notPunctSpace)'; // (6) a~~a can be either Left or Right Delimiter

const delRDelim = edit(delRDelimCore, 'gu')
  .replace(/notPunctSpace/g, _notPunctuationOrSpace)
  .replace(/punctSpace/g, _punctuationOrSpace)
  .replace(/punct/g, _punctuation)
  .getRegex();

// CommonMark backslash escapes apply only to ASCII punctuation.
const anyPunctuation = /\\([!"#$%&'()*+,\-./:;<=>?@\[\]\\^_`{|}~])/g;

// `anyPunctuation` for the em/strong mask. A backslash is literal inside a code
// span, so a code span (matched like `inline.code`), or a backtick run that
// opens none, is matched whole and kept; only the escapes outside code spans
// are masked.
const anyPunctuationOutsideCode = edit(/(`+)(?:[^`]|[^`][\s\S]*?[^`])\1(?!`)|`+|\\(punct)/, 'gu')
  .replace(/punct/g, _punctuation)
  .getRegex();

const autolink = edit(/^<(scheme:[^ \x00-\x1f<>]*|email)>/)
  .replace('scheme', /[a-zA-Z][a-zA-Z0-9+.-]{1,31}/)
  .replace('email', /[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+(@)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+(?![-_])/)
  .getRegex();

const _inlineComment = edit(_comment).replace('(?:-->|$)', '-->').getRegex();
const tag = edit(
  '^comment'
    + '|^</[a-zA-Z][a-zA-Z0-9-]*\\s*>' // closing tag
    + '|^<[a-zA-Z][a-zA-Z0-9-]*(?:attribute)*?\\s*/?>' // open tag
    + '|^<\\?[\\s\\S]*?\\?>' // processing instruction, e.g. <?php ?>
    + '|^<![a-zA-Z][\\s\\S]*?>' // declaration, e.g. <!DOCTYPE html>
    + '|^<!\\[CDATA\\[[\\s\\S]*?\\]\\]>') // CDATA section
  .replace('comment', _inlineComment)
  .replace('attribute', /\s+[a-zA-Z:_][\w.:-]*(?:\s*=\s*"[^"]*"|\s*=\s*'[^']*'|\s*=\s*[^\s"'=<>`]+)?/)
  .getRegex();

// One matched pair of brackets, holding no bracket of its own.
const _inlineLabelBrackets = /\[(?:\\[\s\S]|[^\[\]\\])*\]/;
// CommonMark lets the brackets in a link label nest to any depth, which a regex
// cannot follow, so it stops at a fixed one. Two levels is what the spec suite
// asks for: a third and a fourth flip no further example.
const _inlineLabel = edit(/(?:\[(?:brackets|\\[\s\S]|[^\[\]\\])*\]|\\[\s\S]|`+(?!`)[^`]*?`+(?!`)|``+(?=\])|[^\[\]\\`])*?/)
  .replace('brackets', _inlineLabelBrackets)
  .getRegex();

// Text, escapes and code spans with one or two backticks. A code span ends at a run
// of as many backticks as it starts with.
const _codeLabel = /(?:[^`\[\]\\<]|<(?![a-zA-Z\/!?])|\\[\s\S]|`[^`\[\]]+`(?!`)|``(?!`)[^`\[\]]*(?:`[^`\[\]]+)*``(?!`))*/;
// Other link text uses the looser `_inlineLabel`. When a `code` label is followed by text,
// there is no link, so `_inlineLabel` must not look for a later `]`. A backtick or `[` may
// still belong to an extension's token.
const _linkLabel = edit(/(?:code|(?!code\][^`\[])label)/)
  .replace(/code/g, _codeLabel)
  .replace('label', _inlineLabel)
  .getRegex();

// Bare link destinations allow balanced parentheses (CommonMark asks for at
// least three levels of nesting) and backslash escapes, but must stop before
// an unmatched ')' so adjacent links like `[a](b)[a](b)...` don't scan to the
// end of the paragraph on every link.
const _bareHrefChar = /\\[^ \t\n\x00-\x1f]|\\(?=[ \t\n])|[^ \t\n\x00-\x1f\\()]/;
const _bareHrefParens1 = edit(/\((?:char)*\)/)
  .replace('char', _bareHrefChar)
  .getRegex();
const _bareHrefParens2 = edit(/\((?:char|p1)*\)/)
  .replace('char', _bareHrefChar)
  .replace('p1', _bareHrefParens1)
  .getRegex();
const _bareHrefParens3 = edit(/\((?:char|p2)*\)/)
  .replace('char', _bareHrefChar)
  .replace('p2', _bareHrefParens2)
  .getRegex();
const _bareHref = edit(/(?!<)(?:char|p3)+/)
  .replace('char', _bareHrefChar)
  .replace('p3', _bareHrefParens3)
  .getRegex();

const link = edit(/^!?\[(label)\]\([ \t\n]*(href)(?:(?:[ \t]+(?:\n[ \t]*)?|\n[ \t]*)(title))?[ \t\n]*\)/)
  .replace('label', _linkLabel)
  .replace('href', edit(/<(?:\\.|[^\n<>\\])*>|bareHref|(?=\))/).replace('bareHref', _bareHref).getRegex())
  // Same as the definition title: the escaped character is not the closer.
  .replace('title', /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\((?:\\[\s\S]|[^()\\])*\)/)
  .getRegex();

const reflink = edit(/^!?\[(label)\]\[(ref)\]/)
  .replace('label', _linkLabel)
  .replace('ref', _blockLabel)
  .getRegex();

const nolink = edit(/^!?\[(ref)\](?:\[\])?/)
  .replace('ref', _blockLabel)
  .getRegex();

// `reflink` and `nolink` are anchored, so the tokenizer tries each of them at a
// single position. `reflinkSearch` drops the anchors and runs with the global
// flag, which makes every '[' in the source a start position. A label crosses a
// bracket only by escaping it, and nothing caps how often it does, so a
// candidate that can never match still scans to the end of the source and the
// whole pass costs O(n^2).
//
// The labels below bound that scan. `_boundedInlineLabel` limits how many
// escapes, code spans and nested brackets a link text may hold, leaving runs of
// ordinary characters unbounded so link text of any length is still found.
// `_boundedBlockLabel` limits the label itself to 999 items, which is every
// label CommonMark allows: "A link label can have at most 999 characters
// inside the square brackets."
const _boundedBlockLabel = /(?!\s*\])(?:\\[\s\S]|[^\[\]\\]){1,999}/;
const _boundedInlineLabel = edit(/(?:[^\[\]\\`]*(?:\[(?:brackets|\\[\s\S]|[^\[\]\\])*\]|\\[\s\S]|`+(?!`)[^`]*?`+(?!`)|``+(?=\]))){0,999}?[^\[\]\\`]*?/)
  .replace('brackets', _inlineLabelBrackets)
  .getRegex();

const reflinkSearch = edit('reflink|nolink(?!\\()', 'g')
  .replace('reflink', edit(/^!?\[(label)\]\[(ref)\]/)
    .replace('label', _boundedInlineLabel)
    .replace('ref', _boundedBlockLabel)
    .getRegex())
  .replace('nolink', edit(/^!?\[(ref)\](?:\[\])?/)
    .replace('ref', _boundedBlockLabel)
    .getRegex())
  .getRegex();

const _caseInsensitiveProtocol = /[hH][tT][tT][pP][sS]?|[fF][tT][pP]/;
// GFM: allow backslash-escaped `-`, `_`, and `.` inside email autolink domains
// (e.g. `john@exa\-mple.com`, #4471). Non-final labels may end with `\-`/`\_`,
// while labels after `.` must start with `[a-zA-Z0-9]` and the domain cannot
// end with (or be followed by) `[\w-]` or `\\[-_]`.
const _emailDomainChar = /(?:[\w-]|\\[-_])/;
const _emailDomainDot = /\\?\.(?=[a-zA-Z0-9])/;
const _emailDomain = edit(/(?:char+dot)+char*[a-zA-Z0-9](?!char|dot)/)
  .replace(/char/g, _emailDomainChar)
  .replace(/dot/g, _emailDomainDot)
  .getRegex();
// GFM: a backslash-escaped `.`, `_`, `+` or `-` stays in a bare email's local
// part (`john\_doe@example.com`, #4466). The escape tokenizer runs before url, so
// only escapes after the first character can reach it.
const _extendedEmailBare = edit(/(?:[A-Za-z0-9._+-]|\\[._+-])+(@)domain/).replace('domain', _emailDomain).getRegex();
const _extendedEmailProtocol = edit(/(?:mailto:email|xmpp:email(?:\/[A-Za-z0-9@.]+)?)/)
  .replace(/email/g, /(?:[A-Za-z0-9._+-]|\\[._+-])+@domain/)
  .replace(/domain/g, _emailDomain)
  .getRegex();

/**
 * Normal Inline Grammar
 */

const inlineNormal = {
  anyPunctuation,
  anyPunctuationOutsideCode,
  autolink,
  blockSkip,
  br,
  code: inlineCode,
  // Retained for Lexer.rules backwards compatibility; Tokenizer.del uses delLDelim/delRDelim.
  del: noopTest,
  delLDelim: noopTest,
  delRDelim: noopTest,
  emStrongLDelim,
  emStrongRDelimAst,
  emStrongRDelimUnd,
  escape,
  link,
  nolink,
  punctuation,
  reflink,
  reflinkSearch,
  tag,
  text: inlineText,
  url: noopTest,
};

type InlineKeys = keyof typeof inlineNormal;

/**
 * Pedantic Inline Grammar
 */

const inlinePedantic: Record<InlineKeys, RegExp> = {
  ...inlineNormal,
  emStrongLDelim: emStrongLDelimPedantic,
  emStrongRDelimAst: emStrongRDelimAstPedantic,
  emStrongRDelimUnd: emStrongRDelimUndPedantic,
  link: edit(/^!?\[(label)\]\((.*?)\)/)
    .replace('label', _inlineLabel)
    .getRegex(),
  reflink: edit(/^!?\[(label)\]\s*\[([^\]]*)\]/)
    .replace('label', _inlineLabel)
    .getRegex(),
};

/**
 * GFM Inline Grammar
 */

// GFM: no underscores may be present in the last two segments of an autolink's domain. Like
// cmark-gfm, only look through so many segments, to keep `_www.a_www.a…` from being quadratic.
const _invalidUrlDomain = /(?:[\w-]+\.){0,10}?[a-zA-Z0-9-]*_(?:[\w-]*\.[\w-]+|[\w-]+|(?=[^\s<]))(?!\.?[\w-])/;

// Direct Tokenizer calls still need the email stops. Inside the lexer a
// single forward scan finds them for the whole run, including in breaks mode.
function gfmText(withEmails: boolean) {
  return edit(/^(?:emailHead[^a-zA-Z0-9](?=emailProtocol)|(`+|~+|[^`~])(?:(?=[`~])|(?= {2,}\n)|emailAhead[\s\S]*?(?:(?=[\\<!\[`*~_]|\b_|protocolStart(?:protocol):\/\/|wwwStart|$)|[^ ](?= {2,}\n)|[^a-zA-Z0-9](?=emailProtocol)emailTail)))/)
    .replace('emailHead', withEmails ? /[A-Za-z0-9.+-]+(?=@)|/ : '')
    .replace('emailAhead', withEmails ? /(?=[a-zA-Z0-9.!#$%&'*+\/=?_`{\|}~-]+@)|/ : '')
    .replace('emailTail', withEmails ? /|[^a-zA-Z0-9.!#$%&'*+\/=?_`{\|}~-](?=[a-zA-Z0-9.!#$%&'*+\/=?_`{\|}~-]+@)/ : '')
    // GFM: a protocol autolink does not start right after a letter, which would make that letter part of
    // the scheme. Without lookbehind support, keep stopping at every `protocol://`.
    .replace('protocolStart', supportsLookbehind ? '(?<![a-zA-Z])' : '')
    .replace('protocol', _caseInsensitiveProtocol)
    .replace(/emailProtocol/g, /(?:mailto|xmpp):/)
    // GFM: a www autolink starts only at the beginning of a line, after whitespace or after
    // `*`, `_`, `~` or `(`. Without lookbehind support, keep stopping at every `www.`.
    .replace('wwwStart', supportsLookbehind ? '(?<![^\\s*_~(])www\\.' : 'www\\.')
    .getRegex();
}

function breaksText(text: RegExp) {
  return edit(text)
    .replace(/\{2,\}/g, '*')
    .getRegex();
}

const inlineGfm: Record<InlineKeys, RegExp> = {
  ...inlineNormal,
  emStrongRDelimAst: emStrongRDelimAstGfm,
  emStrongLDelim: emStrongLDelimGfm,
  delLDelim,
  delRDelim,
  url: edit(/^emailProtocol|^((?:protocol):\/\/|www\.)(?!invalidDomain)(?:[a-zA-Z0-9\-]+\.?)+[^\s<]*|^email/)
    .replace('invalidDomain', _invalidUrlDomain)
    .replace('emailProtocol', _extendedEmailProtocol)
    .replace('protocol', _caseInsensitiveProtocol)
    .replace('email', _extendedEmailBare)
    .getRegex(),
  // Retained for Lexer.rules backwards compatibility; Tokenizer.del uses delLDelim/delRDelim.
  del: /^(~~?)(?=[^\s~])((?:\\[\s\S]|[^\\])*?(?:\\[\s\S]|[^\s~\\]))\1(?=[^~]|$)/,
  text: gfmText(true),
};

/**
 * GFM + Line Breaks Inline Grammar
 */

const inlineBreaks: Record<InlineKeys, RegExp> = {
  ...inlineGfm,
  br: edit(br).replace('{2,}', '*').getRegex(),
  text: breaksText(inlineGfm.text),
};

// Internal companions to the public GFM rules. Only try the start of each
// local-part run, leaving the domain available to start another address.
const gfmEmail = {
  // A `\` only starts a run when it does not escape a local-part character, so
  // a long run of escapes is scanned once rather than from every backslash.
  bare: edit(/(^|[^A-Za-z0-9._+\\-]|\\(?![._+-]))(?:[A-Za-z0-9._+-]|\\[._+-])+(?=@domain)/, 'g')
    .replace('domain', _emailDomain)
    .getRegex(),
  urlStart: edit(/^(?:(?:protocol):\/\/|www\.[a-zA-Z0-9-]|(?:mailto|xmpp):)/)
    .replace('protocol', _caseInsensitiveProtocol)
    .getRegex(),
  text: gfmText(false),
};
const breaksEmail = { ...gfmEmail, text: breaksText(gfmEmail.text) };

export function getEmailRules(rules: Rules['inline']) {
  if (rules.url !== inlineGfm.url) return;
  if (rules.text === inlineGfm.text) return gfmEmail;
  if (rules.text === inlineBreaks.text) return breaksEmail;
}

/**
 * exports
 */

export const block = {
  normal: blockNormal,
  gfm: blockGfm,
  pedantic: blockPedantic,
};

export const inline = {
  normal: inlineNormal,
  gfm: inlineGfm,
  breaks: inlineBreaks,
  pedantic: inlinePedantic,
};

export interface Rules {
  other: typeof other
  block: Record<BlockKeys, RegExp>
  inline: Record<InlineKeys, RegExp>
}
