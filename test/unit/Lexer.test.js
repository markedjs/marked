import { Lexer, Marked, Tokenizer } from '../../lib/marked.esm.js';
import { describe, it } from 'node:test';
import assert from 'node:assert';

function expectTokens({ md, options, tokens = [], links = {}, log = false }) {
  const lexer = new Lexer(options);
  const actual = lexer.lex(md);
  const expected = tokens;
  expected.links = links;
  if (log) {
    console.log(JSON.stringify(
      actual,
      (k, v) => v === undefined ? null : v,
      2,
    ));
  }
  assert.deepEqual(actual, expected);
}

function expectInlineTokens({ md, options, tokens, links = {} }) {
  const lexer = new Lexer(options);
  lexer.tokens.links = links;
  const outTokens = [];
  lexer.inlineTokens(md, outTokens);
  assert.deepEqual(outTokens, tokens);
}

describe('Lexer', () => {
  describe('rules', () => {
    it('should not scan lazy lines after an initial quoted code line', () => {
      const rule = new Lexer().tokenizer.rules.block.blockquote;
      assert.strictEqual(rule.exec('>     y\n    x\n>     y\n')[0], '>     y\n');
      assert.strictEqual(rule.exec('> a\n>     y\n    x\n')[0], '> a\n>     y\n    x\n');
    });

    it('should create indentation regexes for zero indent', () => {
      const {
        nextBulletRegex,
        hrRegex,
        fencesBeginRegex,
        headingBeginRegex,
        htmlBeginRegex,
        blockquoteBeginRegex,
      } = new Lexer().tokenizer.rules.other;

      assert.ok(nextBulletRegex(0).test('- item\n'));
      assert.ok(hrRegex(0).test('---\n'));
      assert.ok(fencesBeginRegex(0).test('```'));
      assert.ok(headingBeginRegex(0).test('# heading'));
      assert.ok(htmlBeginRegex(0).test('<div>'));
      assert.ok(blockquoteBeginRegex(0).test('> quote'));
    });
  });

  describe('setext heading scans inside list items', () => {
    for (const [name, continuation] of [
      ['a multiline definition label', '  [foo\n  # bar]: /url\n'],
      ['a multiline definition title', '  [foo]: /url "\n  > q"\n'],
      ['a multiline definition label with a colon table delimiter', '  [foo\n  h\n  :---\n  ]: /url\n'],
      ['a multiline definition title with a colon table delimiter', '  [foo]: /url "\n  h\n  :---\n  "\n'],
    ]) {
      it(`recognizes a heading after merging ${name} into text`, () => {
        const [list] = Lexer.lex(`- a\n${continuation}  b\n  ===\n`);
        const [text, heading] = list.items[0].tokens;
        assert.strictEqual(text.type, 'text');
        assert.strictEqual(heading.type, 'heading');
        assert.strictEqual(heading.depth, 1);
        assert.strictEqual(heading.text, 'b');
      });
    }

    for (const delimiter of ['|---|', ':---']) {
      it(`recognizes a heading on ${delimiter} after a single-line definition`, () => {
        const [list] = Lexer.lex(`- a\n  [foo]: /url\n  ${delimiter}\n  ===\n`);
        const [text, heading] = list.items[0].tokens;
        assert.strictEqual(text.type, 'text');
        assert.strictEqual(heading.type, 'heading');
        assert.strictEqual(heading.depth, 1);
        assert.strictEqual(heading.text, delimiter);
      });
    }

    it('recognizes a heading after indented code separated by a blank line', () => {
      const [list] = Lexer.lex('- a\n  [foo]: /url\n      code1\n\n      code2\n  b\n  ===\n');
      const heading = list.items[0].tokens.at(-1);
      assert.strictEqual(heading.type, 'heading');
      assert.strictEqual(heading.depth, 1);
      assert.strictEqual(heading.text, 'b');
    });

    for (const [name, continuation] of [
      ['a GFM indented pipe continuation in text', '  x\n      |\n'],
      ['a GFM indented pipe continuation in code', '  [foo]: /url\n      |\n'],
    ]) {
      it(`keeps ${name} inside the setext heading`, () => {
        const [list] = Lexer.lex(`- a\n${continuation}  b\n  ===\n`);
        const [heading] = list.items[0].tokens;
        assert.strictEqual(list.items[0].tokens.length, 1);
        assert.strictEqual(heading.type, 'heading');
        assert.strictEqual(heading.depth, 1);
      });
    }
  });

  describe('paragraph', () => {
    it('space between paragraphs', () => {
      expectTokens({
        md: 'paragraph 1\n\nparagraph 2',
        tokens: [
          {
            type: 'paragraph',
            raw: 'paragraph 1',
            text: 'paragraph 1',
            tokens: [{ type: 'text', raw: 'paragraph 1', text: 'paragraph 1', escaped: false }],
          },
          { type: 'space', raw: '\n\n' },
          {
            type: 'paragraph',
            raw: 'paragraph 2',
            text: 'paragraph 2',
            tokens: [{ type: 'text', raw: 'paragraph 2', text: 'paragraph 2', escaped: false }],
          },
        ],
      });
    });
  });

  describe('code', () => {
    it('indented code', () => {
      expectTokens({
        md: '    code',
        tokens: [
          { type: 'code', raw: '    code', text: 'code', codeBlockStyle: 'indented' },
        ],
      });
    });

    it('indented code with trailing blank lines', () => {
      expectTokens({
        md: '    code\n     \n\t\t\n \t\n\nnext',
        tokens: [
          { type: 'code', raw: '    code', text: 'code', codeBlockStyle: 'indented' },
          { type: 'space', raw: '\n     \n\t\t\n \t\n\n' },
          {
            type: 'paragraph',
            raw: 'next',
            text: 'next',
            tokens: [{ type: 'text', raw: 'next', text: 'next', escaped: false }],
          },
        ],
      });
    });

    it('fenced code', () => {
      expectTokens({
        md: '```\ncode\n```',
        tokens: [
          { type: 'code', raw: '```\ncode\n```', text: 'code', lang: '' },
        ],
      });
    });

    it('fenced code lang', () => {
      expectTokens({
        md: '```text\ncode\n```',
        tokens: [
          { type: 'code', raw: '```text\ncode\n```', text: 'code', lang: 'text' },
        ],
      });
    });
  });

  describe('headings', () => {
    it('depth', () => {
      expectTokens({
        md: `
# heading 1

## heading 2

### heading 3

#### heading 4

##### heading 5

###### heading 6

lheading 1
==========

lheading 2
----------
`,
        tokens: [
          {
            type: 'space',
            raw: '\n',
          },
          {
            type: 'heading',
            raw: '# heading 1',
            depth: 1,
            text: 'heading 1',
            tokens: [{ type: 'text', raw: 'heading 1', text: 'heading 1', escaped: false }],
          },
          {
            type: 'space',
            raw: '\n\n',
          },
          {
            type: 'heading',
            raw: '## heading 2',
            depth: 2,
            text: 'heading 2',
            tokens: [{ type: 'text', raw: 'heading 2', text: 'heading 2', escaped: false }],
          },
          {
            type: 'space',
            raw: '\n\n',
          },
          {
            type: 'heading',
            raw: '### heading 3',
            depth: 3,
            text: 'heading 3',
            tokens: [{ type: 'text', raw: 'heading 3', text: 'heading 3', escaped: false }],
          },
          {
            type: 'space',
            raw: '\n\n',
          },
          {
            type: 'heading',
            raw: '#### heading 4',
            depth: 4,
            text: 'heading 4',
            tokens: [{ type: 'text', raw: 'heading 4', text: 'heading 4', escaped: false }],
          },
          {
            type: 'space',
            raw: '\n\n',
          },
          {
            type: 'heading',
            raw: '##### heading 5',
            depth: 5,
            text: 'heading 5',
            tokens: [{ type: 'text', raw: 'heading 5', text: 'heading 5', escaped: false }],
          },
          {
            type: 'space',
            raw: '\n\n',
          },
          {
            type: 'heading',
            raw: '###### heading 6',
            depth: 6,
            text: 'heading 6',
            tokens: [{ type: 'text', raw: 'heading 6', text: 'heading 6', escaped: false }],
          },
          {
            type: 'space',
            raw: '\n\n',
          },
          {
            type: 'heading',
            raw: 'lheading 1\n==========',
            depth: 1,
            text: 'lheading 1',
            tokens: [{ type: 'text', raw: 'lheading 1', text: 'lheading 1', escaped: false }],
          },
          {
            type: 'space',
            raw: '\n\n',
          },
          {
            type: 'heading',
            raw: 'lheading 2\n----------\n',
            depth: 2,
            text: 'lheading 2',
            tokens: [{ type: 'text', raw: 'lheading 2', text: 'lheading 2', escaped: false }],
          },
        ],
      });
    });

    it('lheading should trim trailing whitespace from text', () => {
      expectTokens({
        md: 'heading with trailing spaces   \n==============================',
        tokens: [{
          type: 'heading',
          raw: 'heading with trailing spaces   \n==============================',
          depth: 1,
          text: 'heading with trailing spaces',
          tokens: [{ type: 'text', raw: 'heading with trailing spaces', text: 'heading with trailing spaces', escaped: false }],
        }],
      });
    });

    it('should not be heading if depth > 6', () => {
      expectTokens({
        md: '####### heading 7',
        tokens: [{
          type: 'paragraph',
          raw: '####### heading 7',
          text: '####### heading 7',
          tokens: [{ type: 'text', raw: '####### heading 7', text: '####### heading 7', escaped: false }],
        }],
      });
    });

    it('should strip trailing hashes with preceding space', () => {
      expectTokens({
        md: '## heading ##',
        tokens: [{
          type: 'heading',
          raw: '## heading ##',
          depth: 2,
          text: 'heading',
          tokens: [{ type: 'text', raw: 'heading', text: 'heading', escaped: false }],
        }],
      });
    });

    it('should keep Unicode whitespace around heading text and its hashes', () => {
      expectTokens({
        md: '### \u3000foo #\u3000',
        tokens: [{
          type: 'heading',
          raw: '### \u3000foo #\u3000',
          depth: 3,
          text: '\u3000foo #\u3000',
          tokens: [{ type: 'text', raw: '\u3000foo #\u3000', text: '\u3000foo #\u3000', escaped: false }],
        }],
      });
    });

    it('should trim Unicode whitespace in pedantic headings', () => {
      expectTokens({
        md: '### #\u00a0',
        options: { pedantic: true },
        tokens: [{
          type: 'heading',
          raw: '### #\u00a0',
          depth: 3,
          text: '',
          tokens: [],
        }],
      });
    });

    it('should not strip trailing hashes without preceding space', () => {
      expectTokens({
        md: '## heading##',
        tokens: [{
          type: 'heading',
          raw: '## heading##',
          depth: 2,
          text: 'heading##',
          tokens: [{ type: 'text', raw: 'heading##', text: 'heading##', escaped: false }],
        }],
      });
    });

    it('should tokenize inline content inside heading', () => {
      expectTokens({
        md: '## **bold** and _em_',
        tokens: [{
          type: 'heading',
          raw: '## **bold** and _em_',
          depth: 2,
          text: '**bold** and _em_',
          tokens: [
            {
              type: 'strong',
              raw: '**bold**',
              text: 'bold',
              tokens: [{ type: 'text', raw: 'bold', text: 'bold', escaped: false }],
            },
            { type: 'text', raw: ' and ', text: ' and ', escaped: false },
            {
              type: 'em',
              raw: '_em_',
              text: 'em',
              tokens: [{ type: 'text', raw: 'em', text: 'em', escaped: false }],
            },
          ],
        }],
      });
    });

    it('heading immediately followed by paragraph without blank line', () => {
      expectTokens({
        md: '# heading\nparagraph',
        tokens: [
          {
            type: 'heading',
            raw: '# heading\n',
            depth: 1,
            text: 'heading',
            tokens: [{ type: 'text', raw: 'heading', text: 'heading', escaped: false }],
          },
          {
            type: 'paragraph',
            raw: 'paragraph',
            text: 'paragraph',
            tokens: [{ type: 'text', raw: 'paragraph', text: 'paragraph', escaped: false }],
          },
        ],
      });
    });
  });

  describe('rejected table headers', () => {
    it('checks a rejected table header only once before falling back to a paragraph', () => {
      const lexer = new Lexer({ gfm: true });
      const { block, other, inline } = lexer.tokenizer.rules;
      let scans = 0;
      const tableHeader = new RegExp(other.tableHeader);
      tableHeader.exec = (src) => {
        scans++;
        return other.tableHeader.exec(src);
      };
      lexer.tokenizer.rules = { block, inline, other: { ...other, tableHeader } };
      const src = 'a\n|--|--|\n|\t-\t|-|';
      const [token] = lexer.lex(src);
      assert.strictEqual(token.type, 'paragraph');
      assert.strictEqual(token.raw, src);
      assert.strictEqual(scans, 1);
      assert.strictEqual(lexer.state.rejectedTable, undefined);
    });

    it('keeps the rejected header when an extension clips the paragraph after it', () => {
      const marked = new Marked({
        extensions: [{
          name: 'at',
          level: 'block',
          start(src) {
            return src.indexOf('@');
          },
          tokenizer(src) {
            if (src.startsWith('@')) return { type: 'html', raw: '@', text: '@' };
          },
        }],
      });
      const src = 'a\n|--|--|\n|\t-\t|-|\n@';
      assert.deepEqual(marked.lexer(src).map(t => t.type), ['paragraph', 'html']);
    });

    it('does not reuse a rejected table for different paragraph input', () => {
      const lexer = new Lexer({ gfm: true });
      assert.strictEqual(lexer.tokenizer.table('a\n|--|--|\n|\t-\t|-|'), undefined);
      const token = lexer.tokenizer.paragraph('a\nb | c\n-- | --');
      assert.strictEqual(token.raw, 'a');
      lexer.lex('a\n---');
      assert.strictEqual(lexer.state.rejectedTable, undefined);
    });

    it('respects a custom paragraph rule after a header-column mismatch', () => {
      const lexer = new Lexer({ gfm: true });
      const src = 'a|b\n-|-|-\n1|2|3';
      const rules = lexer.tokenizer.rules;
      lexer.tokenizer.rules = {
        ...rules,
        block: { ...rules.block, paragraph: /^([^\n]+)/ },
      };
      assert.strictEqual(lexer.tokenizer.table(src), undefined);
      assert.strictEqual(lexer.tokenizer.paragraph(src).raw, 'a|b');
    });

    it('does not scan table body rows after a header-column mismatch', () => {
      const lexer = new Lexer({ gfm: true });
      let bodyScans = 0;
      const originalTable = lexer.tokenizer.rules.block.table;
      lexer.tokenizer.rules = {
        ...lexer.tokenizer.rules,
        block: {
          ...lexer.tokenizer.rules.block,
          table: { exec(src) { bodyScans++; return originalTable.exec(src); } },
        },
      };
      assert.strictEqual(lexer.tokenizer.table('a|b\n-|-|-\n1|2|3\n4|5|6'), undefined);
      assert.strictEqual(bodyScans, 0);
    });

    it('still scans and tokenizes the body of a valid table', () => {
      const lexer = new Lexer({ gfm: true });
      const table = lexer.tokenizer.table('a|b\n-|-\n1|2\n3|4');
      assert.strictEqual(table.type, 'table');
      assert.strictEqual(table.rows.length, 2);
      assert.deepEqual(table.rows.map(row => row.map(cell => cell.text)), [['1', '2'], ['3', '4']]);
    });
  });

  describe('table', () => {
    it('splits cells only after an even number of backslashes', () => {
      for (let count = 0; count <= 8; count++) {
        const slashes = '\\'.repeat(count);
        const [table] = new Lexer().lex('a|b\n-|-\nx' + slashes + '|y|z');
        const expected = count % 2 ? ['x' + slashes.slice(1) + '|y', 'z'] : ['x' + slashes, 'y'];
        assert.deepStrictEqual(table.rows[0].map(cell => cell.text), expected);
      }
    });

    it('keeps an indented HTML-like table header in the list item', () => {
      const [list] = Lexer.lex('- first\n      <div> | B\n  -- | -');
      const [text, table] = list.items[0].tokens;
      assert.strictEqual(text.text, 'first');
      assert.strictEqual(table.type, 'table');
      assert.strictEqual(table.raw, '    <div> | B\n-- | -');
      assert.strictEqual(table.header[0].text, '<div>');
    });

    it('should expose alignment rules to custom table tokenizers', () => {
      let align;
      const marked = new Marked({
        tokenizer: {
          table(src) {
            const { other } = this.rules;
            const row = other.tableHeader.exec(src)[2].replace(other.tableAlignChars, '');
            align = row.split('|').map(cell => {
              if (other.tableAlignRight.test(cell)) return 'right';
              if (other.tableAlignCenter.test(cell)) return 'center';
              if (other.tableAlignLeft.test(cell)) return 'left';
              return null;
            });
            return false;
          },
        },
      });
      marked.parse('a | b | c | d\n| :--\t|\t:--: | \t--:\t| -- |\t');
      assert.deepEqual(align, ['left', 'center', 'right', null]);
    });

    it('pipe table', () => {
      expectTokens({
        md: `
| a | b |
|---|---|
| 1 | 2 |
`,
        tokens: [{
          type: 'space',
          raw: '\n',
        }, {
          type: 'table',
          align: [null, null],
          raw: '| a | b |\n|---|---|\n| 1 | 2 |\n',
          header: [
            {
              text: 'a',
              tokens: [{ type: 'text', raw: 'a', text: 'a', escaped: false }],
              header: true,
              align: null,
            },
            {
              text: 'b',
              tokens: [{ type: 'text', raw: 'b', text: 'b', escaped: false }],
              header: true,
              align: null,
            },
          ],
          rows: [
            [
              {
                text: '1',
                tokens: [{ type: 'text', raw: '1', text: '1', escaped: false }],
                header: false,
                align: null,
              },
              {
                text: '2',
                tokens: [{ type: 'text', raw: '2', text: '2', escaped: false }],
                header: false,
                align: null,
              },
            ],
          ],
        }],
      });
    });

    it('table after para', () => {
      expectTokens({
        md: `
paragraph 1
| a | b |
|---|---|
| 1 | 2 |
`,
        tokens: [{
          type: 'space',
          raw: '\n',
        }, {
          type: 'paragraph',
          raw: 'paragraph 1\n',
          text: 'paragraph 1',
          tokens: [{ type: 'text', raw: 'paragraph 1', text: 'paragraph 1', escaped: false }],
        },
        {
          type: 'table',
          align: [null, null],
          raw: '| a | b |\n|---|---|\n| 1 | 2 |\n',
          header: [
            {
              text: 'a',
              tokens: [{ type: 'text', raw: 'a', text: 'a', escaped: false }],
              header: true,
              align: null,
            },
            {
              text: 'b',
              tokens: [{ type: 'text', raw: 'b', text: 'b', escaped: false }],
              header: true,
              align: null,
            },
          ],
          rows: [
            [
              {
                text: '1',
                tokens: [{ type: 'text', raw: '1', text: '1', escaped: false }],
                header: false,
                align: null,
              },
              {
                text: '2',
                tokens: [{ type: 'text', raw: '2', text: '2', escaped: false }],
                header: false,
                align: null,
              },
            ],
          ],
        },
        ],
      });
    });

    it('align table', () => {
      expectTokens({
        md: `
| a | b | c |
|:--|:-:|--:|
| 1 | 2 | 3 |
`,
        tokens: [{
          type: 'space',
          raw: '\n',
        }, {
          type: 'table',
          align: ['left', 'center', 'right'],
          raw: '| a | b | c |\n|:--|:-:|--:|\n| 1 | 2 | 3 |\n',
          header: [
            {
              text: 'a',
              tokens: [{ type: 'text', raw: 'a', text: 'a', escaped: false }],
              header: true,
              align: 'left',
            },
            {
              text: 'b',
              tokens: [{ type: 'text', raw: 'b', text: 'b', escaped: false }],
              header: true,
              align: 'center',
            },
            {
              text: 'c',
              tokens: [{ type: 'text', raw: 'c', text: 'c', escaped: false }],
              header: true,
              align: 'right',
            },
          ],
          rows: [
            [
              {
                text: '1',
                tokens: [{ type: 'text', raw: '1', text: '1', escaped: false }],
                header: false,
                align: 'left',
              },
              {
                text: '2',
                tokens: [{ type: 'text', raw: '2', text: '2', escaped: false }],
                header: false,
                align: 'center',
              },
              {
                text: '3',
                tokens: [{ type: 'text', raw: '3', text: '3', escaped: false }],
                header: false,
                align: 'right',
              },
            ],
          ],
        }],
      });
    });

    it('no pipe table', () => {
      expectTokens({
        md: `
a | b
--|--
1 | 2
`,
        tokens: [
          {
            type: 'space',
            raw: '\n',
          }, {
            type: 'table',
            align: [null, null],
            raw: 'a | b\n--|--\n1 | 2\n',
            header: [
              {
                text: 'a',
                tokens: [{ type: 'text', raw: 'a', text: 'a', escaped: false }],
                header: true,
                align: null,
              },
              {
                text: 'b',
                tokens: [{ type: 'text', raw: 'b', text: 'b', escaped: false }],
                header: true,
                align: null,
              },
            ],
            rows: [
              [
                {
                  text: '1',
                  tokens: [{ type: 'text', raw: '1', text: '1', escaped: false }],
                  header: false,
                  align: null,
                },
                {
                  text: '2',
                  tokens: [{ type: 'text', raw: '2', text: '2', escaped: false }],
                  header: false,
                  align: null,
                },
              ],
            ],
          }],
      });
    });
  });

  describe('hr', () => {
    it('hr', () => {
      expectTokens({
        md: '---',
        tokens: [
          { type: 'hr', raw: '---' },
        ],
      });
    });
  });

  describe('blockquote', () => {
    it('start, inner-tokens, end', () => {
      expectTokens({
        md: '> blockquote',
        tokens: [
          {
            type: 'blockquote',
            raw: '> blockquote',
            text: 'blockquote',
            tokens: [{
              type: 'paragraph',
              raw: 'blockquote',
              text: 'blockquote',
              tokens: [
                { type: 'text', raw: 'blockquote', text: 'blockquote', escaped: false },
              ],
            }],
          },
        ],
      });
    });

    it('keeps indentation on a lazy delimiter in the quote text', () => {
      const [quote] = Lexer.lex('> - a | b\n  -- | -');
      assert.strictEqual(quote.text, '- a | b\n  -- | -');
      assert.strictEqual(quote.tokens[0].items[0].tokens[0].type, 'text');
    });

    it('strips markers from text when replaying lazy list continuations', () => {
      const [token] = new Lexer().lex('> - a\nlazy\n> - b\nlazy\n');
      assert.strictEqual(token.type, 'blockquote');
      if (token.type === 'blockquote') {
        assert.strictEqual(token.text, '- a\nlazy\n- b\nlazy');
      }
    });

    it('trim newline in text', () => {
      expectTokens({
        md: '> blockquote\n',
        tokens: [
          {
            type: 'blockquote',
            raw: '> blockquote\n',
            text: 'blockquote',
            tokens: [{
              type: 'paragraph',
              raw: 'blockquote',
              text: 'blockquote',
              tokens: [
                { type: 'text', raw: 'blockquote', text: 'blockquote', escaped: false },
              ],
            }],
          },
        ],
      });
    });

    it('paragraph token in list', () => {
      expectTokens({
        md: '- > blockquote',
        tokens: [
          {
            type: 'list',
            raw: '- > blockquote',
            ordered: false,
            start: '',
            loose: false,
            items: [
              {
                type: 'list_item',
                raw: '- > blockquote',
                task: false,
                loose: false,
                text: '> blockquote',
                tokens: [
                  {
                    type: 'blockquote',
                    raw: '> blockquote',
                    tokens: [
                      {
                        type: 'paragraph',
                        raw: 'blockquote',
                        text: 'blockquote',
                        tokens: [
                          { type: 'text', raw: 'blockquote', text: 'blockquote', escaped: false },
                        ],
                      },
                    ],
                    text: 'blockquote',
                  },
                ],
              },
            ],
          },
        ],
      });
    });

    it('lazy line in a nested list', () => {
      expectTokens({
        md: '> - a\n> - b\nc',
        tokens: [
          {
            type: 'blockquote',
            raw: '> - a\n> - b\nc',
            tokens: [
              {
                type: 'list',
                raw: '- a\n- b\nc',
                ordered: false,
                start: '',
                loose: false,
                items: [
                  {
                    type: 'list_item',
                    raw: '- a\n',
                    task: false,
                    loose: false,
                    text: 'a',
                    tokens: [{
                      type: 'text',
                      raw: 'a',
                      text: 'a',
                      tokens: [{ type: 'text', raw: 'a', text: 'a', escaped: false }],
                    }],
                  },
                  {
                    type: 'list_item',
                    raw: '- b\nc',
                    task: false,
                    loose: false,
                    text: 'b\nc',
                    tokens: [{
                      type: 'text',
                      raw: 'b\nc',
                      text: 'b\nc',
                      tokens: [{ type: 'text', raw: 'b\nc', text: 'b\nc', escaped: false }],
                    }],
                  },
                ],
              },
            ],
            text: '- a\n- b\nc',
          },
        ],
      });
    });
  });

  describe('list', () => {
    // The item does not end in an open paragraph, so the last line is not part of it
    const endedItems = {
      lheading: '- text\n  --\nafter',
      table: '- a | b\n  ---|---\n  *\nafter',
      html: '- <div>\n  *\nafter',
      fences: '- ```\n  x\n  ```\n  *\nafter',
      heading: '- # t\n  *\nafter',
      list: '- a\n  - b\n  -\nafter',
    };
    const types = tokens => tokens.map(token => token.type);

    for (const [name, src] of Object.entries(endedItems)) {
      it(`ends an item before a lazy line, but not with a custom ${name} tokenizer`, () => {
        const method = Tokenizer.prototype[name];
        const lexWith = tokenizer => types(new Lexer({ gfm: true, tokenizer }).lex(src));
        assert.deepStrictEqual(lexWith(new Tokenizer()), ['list', 'paragraph']);

        // As a subclass
        class CustomTokenizer extends Tokenizer {
          [name](...args) {
            return super[name](...args);
          }
        }
        assert.deepStrictEqual(lexWith(new CustomTokenizer()), ['list']);

        // Patched on an instance
        const patched = new Tokenizer();
        patched[name] = function(...args) {
          return method.apply(this, args);
        };
        assert.deepStrictEqual(lexWith(patched), ['list']);

        // With marked.use
        const marked = new Marked({ tokenizer: { [name]: () => false } });
        assert.deepStrictEqual(types(marked.lexer(src)), ['list']);

        // Patched on the prototype
        Tokenizer.prototype[name] = function(...args) {
          return method.apply(this, args);
        };
        try {
          assert.deepStrictEqual(lexWith(new Tokenizer()), ['list']);
        } finally {
          Tokenizer.prototype[name] = method;
        }
      });
    }

    it('ends an item before a lazy line, but not with a block extension', () => {
      const box = { name: 'box', tokenizer: () => undefined };
      const extensions = [
        { ...box, level: 'block' },
        { ...box, level: 'block', start: () => undefined },
      ];
      for (const src of Object.values(endedItems)) {
        for (const extension of extensions) {
          assert.deepStrictEqual(types(new Marked({ extensions: [extension] }).lexer(src)), ['list']);
        }
        assert.deepStrictEqual(types(new Marked({ extensions: [{ ...box, level: 'inline' }] }).lexer(src)), ['list', 'paragraph']);
        // Options built by hand can have only the start of an extension
        const startBlock = [() => undefined];
        assert.deepStrictEqual(types(new Lexer({ gfm: true, extensions: { startBlock } }).lex(src)), ['list']);
      }
    });

    it('does not lex ahead with a custom tokenizer that passes lists on to a default one', () => {
      const seen = [];
      class CustomTokenizer extends Tokenizer {
        list(src) {
          const tokenizer = new Tokenizer();
          tokenizer.lexer = this.lexer;
          tokenizer.rules = this.rules;
          tokenizer.options = this.options;
          return tokenizer.list(src);
        }

        text(src) {
          seen.push(src);
          return super.text(src);
        }
      }
      const tokens = new Lexer({ tokenizer: new CustomTokenizer() }).lex(endedItems.list);
      assert.deepStrictEqual(types(tokens), ['list']);
      assert.deepStrictEqual(seen, ['a\n- b\n-\nafter', 'b', 'after']);
    });

    it('does not lex ahead if the lexer uses another tokenizer than the one that runs', () => {
      class CustomTokenizer extends Tokenizer {
        list(src) {
          const { lexer } = this;
          lexer.tokenizer = new Tokenizer();
          lexer.tokenizer.lexer = lexer;
          lexer.tokenizer.rules = this.rules;
          lexer.tokenizer.options = this.options;
          try {
            return super.list(src);
          } finally {
            lexer.tokenizer = this;
          }
        }
      }
      assert.deepStrictEqual(types(new Lexer({ tokenizer: new CustomTokenizer() }).lex(endedItems.list)), ['list']);

      // A minimal lexer without a tokenizer or options
      const { tokenizer } = new Lexer();
      tokenizer.lexer = { state: {}, inlineQueue: [], blockTokens: () => [] };
      assert.strictEqual(tokenizer.list(endedItems.list).items[0].text, 'a\n- b\n-\nafter');
      tokenizer.lexer.tokenizer = tokenizer;
      assert.strictEqual(tokenizer.list(endedItems.list).items[0].text, 'a\n- b\n-\nafter');
    });

    it('does not call an overridden blockTokens or inline with text that is only lexed ahead', () => {
      const lexWith = name => {
        const seen = [];
        class CustomLexer extends Lexer {
          [name](src, ...args) {
            seen.push(src);
            return super[name](src, ...args);
          }
        }
        return { types: types(new CustomLexer().lex(endedItems.list)), seen };
      };
      assert.deepStrictEqual(lexWith('blockTokens'), {
        types: ['list'],
        seen: ['- a\n  - b\n  -\nafter', 'a\n- b\n-\nafter', 'b', ''],
      });
      assert.deepStrictEqual(lexWith('inline'), { types: ['list'], seen: ['a', 'b', 'after'] });
    });

    it('does not run custom tokenizers or keep links while looking for the end of an item', () => {
      const lex = (src) => {
        const seen = [];
        const tokenizer = new Tokenizer();
        tokenizer.def = function(src) {
          const token = Tokenizer.prototype.def.call(this, src);
          if (token) seen.push(token.raw);
          return token;
        };
        const lexer = new Lexer({ tokenizer });
        const tokens = lexer.lex(src);
        return { seen, links: Object.keys(tokens.links), types: tokens.map(token => token.type) };
      };
      assert.deepStrictEqual(lex('- [a]: /u\n\n  text\n  - *\nlazy line in the list'), {
        seen: ['[a]: /u'],
        links: ['a'],
        types: ['list'],
      });
    });

    it('keeps links, queued text and state while looking for the end of an item', () => {
      const lexer = new Lexer();
      const { links } = lexer.tokens;
      const { state } = lexer;
      const tokens = lexer.lex('[x]: /x\n\n- [a]: /u\n\n  [b]\n  - *\n[a]\n\n[b]: /b');
      assert.deepStrictEqual(types(tokens), ['def', 'space', 'list', 'paragraph', 'space', 'def']);
      assert.strictEqual(tokens.links, links);
      assert.strictEqual(lexer.state, state);
      assert.deepStrictEqual(Object.keys(links), ['x', 'a', 'b']);
      assert.strictEqual(tokens[3].tokens[0].type, 'link');
      assert.deepStrictEqual(lexer.inlineQueue, []);

      // A definition that is cut off where the item is lexed ahead
      assert.strictEqual(new Lexer().lex('- [b]: /u\n  "t\n  *\nx"').links.b.title, 't\n*\nx');

      // Text that is only lexed ahead gets no inline tokens
      const seen = [];
      const at = {
        name: 'at',
        level: 'inline',
        start: src => src.indexOf('@'),
        tokenizer(src) {
          if (src.startsWith('@')) {
            seen.push(src);
            return { type: 'at', raw: '@' };
          }
        },
      };
      new Marked({ extensions: [at] }).lexer('- a @\n  - b\n  -\nafter');
      assert.deepStrictEqual(seen, ['@']);
    });

    it('finds the end of a long item if blockTokens is called directly', () => {
      const src = '- ' + 'word '.repeat(5000) + '\n\n  *\nout';
      assert.deepStrictEqual(types(new Lexer().blockTokens(src)), ['list', 'paragraph']);
    });

    // Lists with an item whose nested text is long
    const nestedItems = text => ({
      'nested item': `- a\n  - ${text}\n  -\nafter`,
      'nested blockquote': `- > ${text}\n  -\nafter`,
      'many nested items': `- a\n${`  - ${text}\n`.repeat(50)}  -\nafter`,
      'earlier nested item with a list': `- - - ${text}\n  -\nafter`,
      'nested list before other text': `- - - ${text}\n\n  b\n  -\nafter`,
    });

    it('finds the end of an item with long nested text', () => {
      for (const [name, src] of Object.entries(nestedItems('word '.repeat(5000).trim()))) {
        assert.deepStrictEqual(types(new Lexer().lex(src)), ['list', 'paragraph'], name);
      }
    });

    it('finds the end of small items after a list that needs too much lookahead', () => {
      // Shorter and shorter lists, so that nothing is left for the items after them
      const costly = [1000, 300, 100, 60, 60, 60, 60].map(n => '* a\n' + '  *\nb\n'.repeat(n) + '\ntext\n\n').join('');
      const long = '- ' + 'word '.repeat(5000) + '\n\n  *\nafter';
      const nested = [30, 5000].flatMap(n => Object.values(nestedItems('word '.repeat(n).trim())));
      for (const src of [...Object.values(endedItems), long, ...nested]) {
        const tokens = new Lexer({ gfm: true }).lex(costly + src);
        assert.deepStrictEqual(types(tokens.slice(-2)), ['list', 'paragraph'], src.slice(0, 40));
      }
    });

    it('finds the end of an item with many marker lines after a deeply nested list', () => {
      let deep = '';
      for (let i = 0; i < 40; i++) deep += '  '.repeat(i) + '- a\n';
      for (let i = 40; i > 0; i--) deep += '  '.repeat(i) + '-\n' + '  '.repeat(i - 1) + 'x\n';
      const src = '* a\n' + '  *\nb\n'.repeat(20) + '  - *\nafter';
      const tokens = new Lexer().lex(deep + '\ntext\n\n' + src);
      assert.deepStrictEqual(types(tokens.slice(-2)), ['list', 'paragraph']);
    });

    it('keeps a lazy line in an item that needs too much lookahead', () => {
      const quotes = '> '.repeat(8);
      const src = `- ${quotes}${'word '.repeat(5000)}\n  ${quotes}*\nlazy line in the list`;
      assert.deepStrictEqual(types(new Lexer().lex(src)), ['list']);

      // That item must not take anything from a later one
      const tokens = new Lexer().lex(`${src}\n\ntext\n\n${endedItems.list}`);
      assert.deepStrictEqual(types(tokens), ['list', 'space', 'paragraph', 'space', 'list', 'paragraph']);
    });

    it('finds the end of an item each time a lexer is reused', () => {
      // Each document needs more lookahead than its own share
      const src = '* a\n' + '  *\nb\n'.repeat(40) + '  - *\nafter';
      const lexer = new Lexer();
      for (let i = 0; i < 20; i++) {
        lexer.tokens.length = 0;
        assert.deepStrictEqual(types(lexer.lex(src)), ['list', 'paragraph']);
      }
    });

    it('uses a custom fences rule to find the paragraph a lazy line continues', () => {
      const tokenizer = new Tokenizer();
      const lexer = new Lexer({ tokenizer });
      const rules = tokenizer.rules;
      tokenizer.rules = { ...rules, block: { ...rules.block, fences: /^(~~~)~\n/ } };
      const tokens = lexer.lex('- - ```\n    *\nlazy line in the list');
      assert.deepStrictEqual(tokens.map(token => token.type), ['list']);
    });

    it('restores the enclosing column if a nested list tokenizer throws', () => {
      const lexer = new Lexer({ gfm: true });
      const error = new Error('stop');
      lexer.blockTokens = (src) => {
        assert.strictEqual(lexer.state.lineColumn(src.length), 2);
        assert.strictEqual(lexer.state.lineColumn('--\t| -'.length), -1);
        throw error;
      };
      assert.throws(() => lexer.tokenizer.list('- 1.\tA | B\n--\t| -'), error);
      assert.strictEqual(lexer.state.lineColumn, undefined);
      assert.strictEqual(lexer.state.top, true);
    });

    it('restores the list column and block context when a quote tokenizer throws', () => {
      const lexer = new Lexer({ gfm: true });
      const error = new Error('stop');
      lexer.state.top = false;
      const parent = () => 2;
      lexer.state.lineColumn = parent;
      lexer.blockTokens = (src) => {
        assert.strictEqual(lexer.state.lineColumn(src.length), 4);
        assert.strictEqual(lexer.state.inBlockquote, true);
        throw error;
      };
      assert.throws(() => lexer.tokenizer.blockquote('> 1.\tA | B\n>     -- | -'), error);
      assert.strictEqual(lexer.state.lineColumn, parent);
      assert.strictEqual(lexer.state.inBlockquote, false);
      assert.strictEqual(lexer.state.top, false);
    });

    it('unordered', () => {
      expectTokens({
        md: `
- item 1
- item 2
`,
        tokens: [
          {
            type: 'space',
            raw: '\n',
          }, {
            type: 'list',
            raw: '- item 1\n- item 2\n',
            ordered: false,
            start: '',
            loose: false,
            items: [
              {
                type: 'list_item',
                raw: '- item 1\n',
                task: false,
                loose: false,
                text: 'item 1',
                tokens: [{
                  type: 'text',
                  raw: 'item 1',
                  text: 'item 1',
                  tokens: [{ type: 'text', raw: 'item 1', text: 'item 1', escaped: false }],
                }],
              },
              {
                type: 'list_item',
                raw: '- item 2',
                task: false,
                loose: false,
                text: 'item 2',
                tokens: [{
                  type: 'text',
                  raw: 'item 2',
                  text: 'item 2',
                  tokens: [{ type: 'text', raw: 'item 2', text: 'item 2', escaped: false }],
                }],
              },
            ],
          },
        ],
      });
    });

    it('ordered', () => {
      expectTokens({
        md: `
1. item 1
2. item 2
`,
        tokens: [
          {
            type: 'space',
            raw: '\n',
          },
          {
            type: 'list',
            raw: '1. item 1\n2. item 2\n',
            ordered: true,
            start: 1,
            loose: false,
            items: [
              {
                type: 'list_item',
                raw: '1. item 1\n',
                task: false,
                loose: false,
                text: 'item 1',
                tokens: [
                  {
                    type: 'text',
                    raw: 'item 1',
                    text: 'item 1',
                    tokens: [
                      {
                        type: 'text',
                        raw: 'item 1',
                        text: 'item 1',
                        escaped: false,
                      },
                    ],
                  },
                ],
              },
              {
                type: 'list_item',
                raw: '2. item 2',
                task: false,
                loose: false,
                text: 'item 2',
                tokens: [
                  {
                    type: 'text',
                    raw: 'item 2',
                    text: 'item 2',
                    tokens: [
                      {
                        type: 'text',
                        raw: 'item 2',
                        text: 'item 2',
                        escaped: false,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      });
    });

    it('ordered with parenthesis', () => {
      expectTokens({
        md: `
1) item 1
2) item 2
`,
        tokens: [
          {
            type: 'space',
            raw: '\n',
          },
          {
            type: 'list',
            raw: '1) item 1\n2) item 2\n',
            ordered: true,
            start: 1,
            loose: false,
            items: [
              {
                type: 'list_item',
                raw: '1) item 1\n',
                task: false,
                loose: false,
                text: 'item 1',
                tokens: [
                  {
                    type: 'text',
                    raw: 'item 1',
                    text: 'item 1',
                    tokens: [
                      {
                        type: 'text',
                        raw: 'item 1',
                        text: 'item 1',
                        escaped: false,
                      },
                    ],
                  },
                ],
              },
              {
                type: 'list_item',
                raw: '2) item 2',
                task: false,
                loose: false,
                text: 'item 2',
                tokens: [
                  {
                    type: 'text',
                    raw: 'item 2',
                    text: 'item 2',
                    tokens: [
                      {
                        type: 'text',
                        raw: 'item 2',
                        text: 'item 2',
                        escaped: false,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      });
    });

    it('space after list', () => {
      expectTokens({
        md: `
- item 1
- item 2

paragraph
`,
        tokens: [
          {
            type: 'space',
            raw: '\n',
          },
          {
            type: 'list',
            raw: '- item 1\n- item 2',
            ordered: false,
            start: '',
            loose: false,
            items: [
              {
                type: 'list_item',
                raw: '- item 1\n',
                task: false,
                loose: false,
                text: 'item 1',
                tokens: [
                  {
                    type: 'text',
                    raw: 'item 1',
                    text: 'item 1',
                    tokens: [
                      {
                        type: 'text',
                        raw: 'item 1',
                        text: 'item 1',
                        escaped: false,
                      },
                    ],
                  },
                ],
              },
              {
                type: 'list_item',
                raw: '- item 2',
                task: false,
                loose: false,
                text: 'item 2',
                tokens: [
                  {
                    type: 'text',
                    raw: 'item 2',
                    text: 'item 2',
                    tokens: [
                      {
                        type: 'text',
                        raw: 'item 2',
                        text: 'item 2',
                        escaped: false,
                      },
                    ],
                  },
                ],
              },
            ],
          },
          {
            type: 'space',
            raw: '\n\n',
          },
          {
            type: 'paragraph',
            raw: 'paragraph\n',
            text: 'paragraph',
            tokens: [
              {
                type: 'text',
                raw: 'paragraph',
                text: 'paragraph',
                escaped: false,
              },
            ],
          },
        ],
      });
    });

    it('keeps Unicode whitespace at the end of the last item', () => {
      expectTokens({
        md: '- a\u00a0',
        tokens: [
          {
            type: 'list',
            raw: '- a\u00a0',
            ordered: false,
            start: '',
            loose: false,
            items: [
              {
                type: 'list_item',
                raw: '- a\u00a0',
                task: false,
                loose: false,
                text: 'a\u00a0',
                tokens: [
                  {
                    type: 'text',
                    raw: 'a\u00a0',
                    text: 'a\u00a0',
                    tokens: [
                      {
                        type: 'text',
                        raw: 'a\u00a0',
                        text: 'a\u00a0',
                        escaped: false,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      });
    });

    it('start', () => {
      expectTokens({
        md: `
2. item 1
3. item 2
`,
        tokens: [
          {
            type: 'space',
            raw: '\n',
          },
          {
            type: 'list',
            raw: '2. item 1\n3. item 2\n',
            ordered: true,
            start: 2,
            loose: false,
            items: [
              {
                type: 'list_item',
                raw: '2. item 1\n',
                task: false,
                loose: false,
                text: 'item 1',
                tokens: [
                  {
                    type: 'text',
                    raw: 'item 1',
                    text: 'item 1',
                    tokens: [
                      {
                        type: 'text',
                        raw: 'item 1',
                        text: 'item 1',
                        escaped: false,
                      },
                    ],
                  },
                ],
              },
              {
                type: 'list_item',
                raw: '3. item 2',
                task: false,
                loose: false,
                text: 'item 2',
                tokens: [
                  {
                    type: 'text',
                    raw: 'item 2',
                    text: 'item 2',
                    tokens: [
                      {
                        type: 'text',
                        raw: 'item 2',
                        text: 'item 2',
                        escaped: false,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      });
    });

    it('loose', () => {
      expectTokens({
        md: `
- item 1

- item 2
`,
        tokens: [
          {
            type: 'space',
            raw: '\n',
          },
          {
            type: 'list',
            raw: '- item 1\n\n- item 2\n',
            ordered: false,
            start: '',
            loose: true,
            items: [
              {
                type: 'list_item',
                raw: '- item 1\n\n',
                task: false,
                loose: true,
                text: 'item 1\n',
                tokens: [
                  {
                    type: 'paragraph',
                    raw: 'item 1\n',
                    text: 'item 1',
                    tokens: [
                      {
                        type: 'text',
                        raw: 'item 1',
                        text: 'item 1',
                        escaped: false,
                      },
                    ],
                  },
                ],
              },
              {
                type: 'list_item',
                raw: '- item 2',
                task: false,
                loose: true,
                text: 'item 2',
                tokens: [
                  {
                    type: 'paragraph',
                    raw: 'item 2',
                    text: 'item 2',
                    tokens: [
                      {
                        type: 'text',
                        raw: 'item 2',
                        text: 'item 2',
                        escaped: false,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      });
    });

    it('end loose', () => {
      expectTokens({
        md: `
- item 1
- item 2

  item 2a
- item 3
`,
        tokens: [
          {
            type: 'space',
            raw: '\n',
          },
          {
            type: 'list',
            raw: '- item 1\n- item 2\n\n  item 2a\n- item 3\n',
            ordered: false,
            start: '',
            loose: true,
            items: [
              {
                type: 'list_item',
                raw: '- item 1\n',
                task: false,
                loose: true,
                text: 'item 1',
                tokens: [
                  {
                    type: 'paragraph',
                    raw: 'item 1',
                    text: 'item 1',
                    tokens: [
                      {
                        type: 'text',
                        raw: 'item 1',
                        text: 'item 1',
                        escaped: false,
                      },
                    ],
                  },
                ],
              },
              {
                type: 'list_item',
                raw: '- item 2\n\n  item 2a\n',
                task: false,
                loose: true,
                text: 'item 2\n\nitem 2a',
                tokens: [
                  {
                    type: 'paragraph',
                    raw: 'item 2',
                    text: 'item 2',
                    tokens: [
                      {
                        type: 'text',
                        raw: 'item 2',
                        text: 'item 2',
                        escaped: false,
                      },
                    ],
                  },
                  {
                    type: 'space',
                    raw: '\n\n',
                  },
                  {
                    type: 'paragraph',
                    raw: 'item 2a',
                    text: 'item 2a',
                    tokens: [
                      {
                        type: 'text',
                        raw: 'item 2a',
                        text: 'item 2a',
                        escaped: false,
                      },
                    ],
                  },
                ],
              },
              {
                type: 'list_item',
                raw: '- item 3',
                task: false,
                loose: true,
                text: 'item 3',
                tokens: [
                  {
                    type: 'paragraph',
                    raw: 'item 3',
                    text: 'item 3',
                    tokens: [
                      {
                        type: 'text',
                        raw: 'item 3',
                        text: 'item 3',
                        escaped: false,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      });
    });

    it('not loose with spaces', () => {
      expectTokens({
        md: `
- item 1
  - item 2
`,
        tokens: [
          {
            type: 'space',
            raw: '\n',
          },
          {
            type: 'list',
            raw: '- item 1\n  - item 2\n',
            ordered: false,
            start: '',
            loose: false,
            items: [
              {
                type: 'list_item',
                raw: '- item 1\n  - item 2',
                task: false,
                loose: false,
                text: 'item 1\n- item 2',
                tokens: [
                  {
                    type: 'text',
                    raw: 'item 1\n',
                    text: 'item 1',
                    tokens: [
                      {
                        type: 'text',
                        raw: 'item 1',
                        text: 'item 1',
                        escaped: false,
                      },
                    ],
                  },
                  {
                    type: 'list',
                    raw: '- item 2',
                    ordered: false,
                    start: '',
                    loose: false,
                    items: [
                      {
                        type: 'list_item',
                        raw: '- item 2',
                        task: false,
                        loose: false,
                        text: 'item 2',
                        tokens: [
                          {
                            type: 'text',
                            raw: 'item 2',
                            text: 'item 2',
                            tokens: [
                              {
                                type: 'text',
                                raw: 'item 2',
                                text: 'item 2',
                                escaped: false,
                              },
                            ],
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      });
    });

    it('task', () => {
      expectTokens({
        md: `
- [ ] item 1
- [x] item 2
`,
        tokens: [
          {
            type: 'space',
            raw: '\n',
          },
          {
            type: 'list',
            raw: '- [ ] item 1\n- [x] item 2\n',
            ordered: false,
            start: '',
            loose: false,
            items: [
              {
                type: 'list_item',
                raw: '- [ ] item 1\n',
                task: true,
                checked: false,
                loose: false,
                text: 'item 1',
                tokens: [
                  {
                    type: 'checkbox',
                    raw: '[ ] ',
                    checked: false,
                  },
                  {
                    type: 'text',
                    raw: 'item 1',
                    text: 'item 1',
                    tokens: [
                      {
                        type: 'text',
                        raw: 'item 1',
                        text: 'item 1',
                        escaped: false,
                      },
                    ],
                  },
                ],
              },
              {
                type: 'list_item',
                raw: '- [x] item 2',
                task: true,
                checked: true,
                loose: false,
                text: 'item 2',
                tokens: [
                  {
                    type: 'checkbox',
                    raw: '[x] ',
                    checked: true,
                  },
                  {
                    type: 'text',
                    raw: 'item 2',
                    text: 'item 2',
                    tokens: [
                      {
                        type: 'text',
                        raw: 'item 2',
                        text: 'item 2',
                        escaped: false,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      });
    });

    it('does not parse setext heading text as a task checkbox', () => {
      expectTokens({
        md: '- [x] title\n  ---',
        tokens: [
          {
            type: 'list',
            raw: '- [x] title\n  ---',
            ordered: false,
            start: '',
            loose: false,
            items: [
              {
                type: 'list_item',
                raw: '- [x] title\n  ---',
                task: false,
                loose: false,
                text: '[x] title\n---',
                tokens: [
                  {
                    type: 'heading',
                    raw: '[x] title\n---',
                    depth: 2,
                    text: '[x] title',
                    tokens: [
                      {
                        type: 'text',
                        raw: '[x] title',
                        text: '[x] title',
                        escaped: false,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      });
    });

    it('keeps setext heading task candidates loose when separated by blank lines', () => {
      expectTokens({
        md: '- [x] title\n  ---\n\n  body\n- second',
        tokens: [
          {
            type: 'list',
            raw: '- [x] title\n  ---\n\n  body\n- second',
            ordered: false,
            start: '',
            loose: true,
            items: [
              {
                type: 'list_item',
                raw: '- [x] title\n  ---\n\n  body\n',
                task: false,
                loose: true,
                text: '[x] title\n---\n\nbody',
                tokens: [
                  {
                    type: 'heading',
                    raw: '[x] title\n---',
                    depth: 2,
                    text: '[x] title',
                    tokens: [
                      {
                        type: 'text',
                        raw: '[x] title',
                        text: '[x] title',
                        escaped: false,
                      },
                    ],
                  },
                  {
                    type: 'space',
                    raw: '\n\n',
                  },
                  {
                    type: 'paragraph',
                    raw: 'body',
                    text: 'body',
                    tokens: [
                      {
                        type: 'text',
                        raw: 'body',
                        text: 'body',
                        escaped: false,
                      },
                    ],
                  },
                ],
              },
              {
                type: 'list_item',
                raw: '- second',
                task: false,
                loose: true,
                text: 'second',
                tokens: [
                  {
                    type: 'paragraph',
                    raw: 'second',
                    text: 'second',
                    tokens: [
                      {
                        type: 'text',
                        raw: 'second',
                        text: 'second',
                        escaped: false,
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      });
    });

    it('multiline', () => {
      expectTokens({
        md: `
- line 1
  line 2
`,
        tokens: [
          {
            type: 'space',
            raw: '\n',
          }, {
            type: 'list',
            raw: '- line 1\n  line 2\n',
            ordered: false,
            start: '',
            loose: false,
            items: [
              {
                type: 'list_item',
                raw: '- line 1\n  line 2',
                task: false,
                loose: false,
                text: 'line 1\nline 2',
                tokens: [{
                  type: 'text',
                  raw: 'line 1\nline 2',
                  text: 'line 1\nline 2',
                  tokens: [{ type: 'text', raw: 'line 1\nline 2', text: 'line 1\nline 2', escaped: false }],
                }],
              },
            ],
          },
        ],
      });
    });

    it('indented code after paragraph', () => {
      expectTokens({
        md: `
- a
      - b
`,
        tokens: [{
          type: 'space',
          raw: '\n',
        },
        {
          type: 'list',
          raw: '- a\n      - b\n',
          ordered: false,
          start: '',
          loose: false,
          items: [
            {
              type: 'list_item',
              raw: '- a\n      - b',
              task: false,
              loose: false,
              text: 'a\n    - b',
              tokens: [
                {
                  type: 'text',
                  raw: 'a\n    - b',
                  text: 'a\n- b',
                  tokens: [
                    { type: 'text', raw: 'a\n- b', text: 'a\n- b', escaped: false },
                  ],
                },
              ],
            },
          ],
        },
        ],
      });
    });

    it('def after paragraph', () => {
      expectTokens({
        md: `
- hello
[1]: hello
`,
        tokens: [
          { type: 'space', raw: '\n' },
          {
            type: 'list',
            raw: '- hello\n[1]: hello\n',
            ordered: false,
            start: '',
            loose: false,
            items: [
              {
                type: 'list_item',
                raw: '- hello\n[1]: hello',
                task: false,
                loose: false,
                text: 'hello\n[1]: hello',
                tokens: [
                  {
                    type: 'text',
                    raw: 'hello\n[1]: hello',
                    text: 'hello\n[1]: hello',
                    tokens: [
                      { type: 'text', raw: 'hello\n[1]: hello', text: 'hello\n[1]: hello', escaped: false },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      });
    });

    it('keeps a trailing space at the end of input in raw', () => {
      expectTokens({
        md: '- item ',
        tokens: [
          {
            type: 'list',
            raw: '- item ',
            ordered: false,
            start: '',
            loose: false,
            items: [
              {
                type: 'list_item',
                raw: '- item',
                task: false,
                loose: false,
                text: 'item',
                tokens: [
                  {
                    type: 'text',
                    raw: 'item',
                    text: 'item',
                    tokens: [{ type: 'text', raw: 'item', text: 'item', escaped: false }],
                  },
                ],
              },
            ],
          },
        ],
      });
    });

    it('keeps a trailing tab at the end of input in raw', () => {
      expectTokens({
        md: '- item\t',
        tokens: [
          {
            type: 'list',
            raw: '- item\t',
            ordered: false,
            start: '',
            loose: false,
            items: [
              {
                type: 'list_item',
                raw: '- item',
                task: false,
                loose: false,
                text: 'item',
                tokens: [
                  {
                    type: 'text',
                    raw: 'item',
                    text: 'item',
                    tokens: [{ type: 'text', raw: 'item', text: 'item', escaped: false }],
                  },
                ],
              },
            ],
          },
        ],
      });
    });

    it('keeps a trailing space after an ordered item at the end of input in raw', () => {
      expectTokens({
        md: '1. item ',
        tokens: [
          {
            type: 'list',
            raw: '1. item ',
            ordered: true,
            start: 1,
            loose: false,
            items: [
              {
                type: 'list_item',
                raw: '1. item',
                task: false,
                loose: false,
                text: 'item',
                tokens: [
                  {
                    type: 'text',
                    raw: 'item',
                    text: 'item',
                    tokens: [{ type: 'text', raw: 'item', text: 'item', escaped: false }],
                  },
                ],
              },
            ],
          },
        ],
      });
    });
  });

  describe('html', () => {
    it('div', () => {
      expectTokens({
        md: '<div>html</div>',
        tokens: [
          {
            type: 'html',
            raw: '<div>html</div>',
            pre: false,
            block: true,
            text: '<div>html</div>',
          },
        ],
      });
    });

    it('pre', () => {
      expectTokens({
        md: '<pre>html</pre>',
        tokens: [
          {
            type: 'html',
            raw: '<pre>html</pre>',
            pre: true,
            block: true,
            text: '<pre>html</pre>',
          },
        ],
      });
    });

    it('html with trailing blank lines', () => {
      expectTokens({
        md: '<div>\n  html\n</div>\n \n\t\n\nnext',
        tokens: [
          {
            type: 'html',
            raw: '<div>\n  html\n</div>',
            pre: false,
            block: true,
            text: '<div>\n  html\n</div>\n',
          },
          {
            type: 'space',
            raw: '\n \n\t\n\n',
          },
          {
            type: 'paragraph',
            raw: 'next',
            text: 'next',
            tokens: [{ type: 'text', raw: 'next', text: 'next', escaped: false }],
          },
        ],
      });
    });

    it('html with a trailing space at the end of input', () => {
      expectTokens({
        md: '<!-- comment -->\n ',
        tokens: [
          {
            type: 'html',
            raw: '<!-- comment -->\n ',
            pre: false,
            block: true,
            text: '<!-- comment -->\n',
          },
        ],
      });
    });
  });

  describe('def', () => {
    it('link', () => {
      expectTokens({
        md: '[link]: https://example.com',
        links: {
          link: { href: 'https://example.com', title: undefined },
        },
        tokens: [
          {
            type: 'def',
            raw: '[link]: https://example.com',
            tag: 'link',
            href: 'https://example.com',
            title: undefined,
          },
        ],
      });
    });

    it('title', () => {
      expectTokens({
        md: '[link]: https://example.com "title"',
        links: {
          link: { href: 'https://example.com', title: 'title' },
        },
        tokens: [
          {
            type: 'def',
            raw: '[link]: https://example.com "title"',
            tag: 'link',
            href: 'https://example.com',
            title: 'title',
          },
        ],
      });
    });

    it('duplicate label', () => {
      expectTokens({
        md: '[link]: https://example.com\n[link]: https://example.org',
        links: {
          link: { href: 'https://example.com', title: undefined },
        },
        tokens: [
          {
            type: 'def',
            raw: '[link]: https://example.com\n',
            tag: 'link',
            href: 'https://example.com',
            title: undefined,
          },
          {
            type: 'def',
            raw: '[link]: https://example.org',
            tag: 'link',
            href: 'https://example.org',
            title: undefined,
          },
        ],
      });
    });
  });

  describe('inline', () => {
    describe('inlineTokens', () => {
      it('escape', () => {
        expectInlineTokens({
          md: '\\>',
          tokens: [
            { type: 'escape', raw: '\\>', text: '>' },
          ],
        });
      });

      it('escaped punctuation inside emphasis', () => {
        expectInlineTokens({
          md: '**strong text\\[**\\]',
          tokens: [
            {
              type: 'strong',
              raw: '**strong text\\[**',
              text: 'strong text\\[',
              tokens: [
                { type: 'text', raw: 'strong text', text: 'strong text', escaped: false },
                { type: 'escape', raw: '\\[', text: '[' },
              ],
            },
            { type: 'escape', raw: '\\]', text: ']' },
          ],
        });
        expectInlineTokens({
          md: '_em\\<pha\\>sis_',
          tokens: [
            {
              type: 'em',
              raw: '_em\\<pha\\>sis_',
              text: 'em\\<pha\\>sis',
              tokens: [
                { type: 'text', raw: 'em', text: 'em', escaped: false },
                { type: 'escape', raw: '\\<', text: '<' },
                { type: 'text', raw: 'pha', text: 'pha', escaped: false },
                { type: 'escape', raw: '\\>', text: '>' },
                { type: 'text', raw: 'sis', text: 'sis', escaped: false },
              ],
            },
          ],
        });
      });

      it('html', () => {
        expectInlineTokens({
          md: '<div>html</div>',
          tokens: [
            { type: 'html', raw: '<div>', inLink: false, inRawBlock: false, block: false, text: '<div>' },
            { type: 'text', raw: 'html', text: 'html', escaped: false },
            { type: 'html', raw: '</div>', inLink: false, inRawBlock: false, block: false, text: '</div>' },
          ],
        });
      });

      it('closerless emphasis run inside inline raw html stays one text token', () => {
        expectInlineTokens({
          md: '<code>a_b*c~d > 1</code>',
          tokens: [
            { type: 'html', raw: '<code>', inLink: false, inRawBlock: true, block: false, text: '<code>' },
            { type: 'text', raw: 'a_b*c~d > 1', text: 'a_b*c~d > 1', escaped: true },
            { type: 'html', raw: '</code>', inLink: false, inRawBlock: false, block: false, text: '</code>' },
          ],
        });
      });

      it('unresolved reflink inside inline raw html stays one escaped text token', () => {
        expectInlineTokens({
          md: '<code>[0] < 1 && ![x] > 2</code>',
          tokens: [
            { type: 'html', raw: '<code>', inLink: false, inRawBlock: true, block: false, text: '<code>' },
            { type: 'text', raw: '[0] < 1 && ![x] > 2', text: '[0] < 1 && ![x] > 2', escaped: true },
            { type: 'html', raw: '</code>', inLink: false, inRawBlock: false, block: false, text: '</code>' },
          ],
        });
      });

      it('link', () => {
        expectInlineTokens({
          md: '[link](https://example.com)',
          tokens: [
            {
              type: 'link',
              raw: '[link](https://example.com)',
              href: 'https://example.com',
              title: null,
              text: 'link',
              tokens: [
                {
                  type: 'text',
                  raw: 'link',
                  text: 'link',
                  escaped: false,
                },
              ],
            },
          ],
        });
      });

      it('link title', () => {
        expectInlineTokens({
          md: '[link](https://example.com "title")',
          tokens: [
            {
              type: 'link',
              raw: '[link](https://example.com "title")',
              href: 'https://example.com',
              title: 'title',
              text: 'link',
              tokens: [
                {
                  type: 'text',
                  raw: 'link',
                  text: 'link',
                  escaped: false,
                },
              ],
            },
          ],
        });
      });

      it('image', () => {
        expectInlineTokens({
          md: '![image](https://example.com/image.png)',
          tokens: [
            {
              type: 'image',
              raw: '![image](https://example.com/image.png)',
              text: 'image',
              href: 'https://example.com/image.png',
              title: null,
              tokens: [{
                type: 'text',
                raw: 'image',
                text: 'image',
                escaped: false,
              }],
            },
          ],
        });
      });

      it('image title', () => {
        expectInlineTokens({
          md: '![image](https://example.com/image.png "title")',
          tokens: [
            {
              type: 'image',
              raw: '![image](https://example.com/image.png "title")',
              text: 'image',
              href: 'https://example.com/image.png',
              title: 'title',
              tokens: [{
                type: 'text',
                raw: 'image',
                text: 'image',
                escaped: false,
              }],
            },
          ],
        });
      });

      describe('reflink', () => {
        it('reflink', () => {
          expectInlineTokens({
            md: '[link][]',
            links: {
              link: { href: 'https://example.com', title: 'title' },
            },
            tokens: [
              {
                type: 'link',
                raw: '[link][]',
                href: 'https://example.com',
                title: 'title',
                text: 'link',
                tokens: [{
                  type: 'text',
                  raw: 'link',
                  text: 'link',
                  escaped: false,
                }],
              },
            ],
          });
        });

        it('nolink', () => {
          expectInlineTokens({
            md: '[link]',
            links: {
              link: { href: 'https://example.com', title: 'title' },
            },
            tokens: [
              {
                type: 'link',
                raw: '[link]',
                href: 'https://example.com',
                title: 'title',
                text: 'link',
                tokens: [{
                  type: 'text',
                  raw: 'link',
                  text: 'link',
                  escaped: false,
                }],
              },
            ],
          });
        });

        it('no def', () => {
          expectInlineTokens({
            md: '[link]',
            tokens: [
              {
                type: 'text',
                raw: '[link]',
                text: '[link]',
                escaped: false,
              },
            ],
          });
        });
      });

      it('strong', () => {
        expectInlineTokens({
          md: '**strong**',
          tokens: [
            {
              type: 'strong',
              raw: '**strong**',
              text: 'strong',
              tokens: [
                {
                  type: 'text',
                  raw: 'strong',
                  text: 'strong',
                  escaped: false,
                },
              ],
            },
          ],
        });
      });

      it('em', () => {
        expectInlineTokens({
          md: '*em*',
          tokens: [
            {
              type: 'em',
              raw: '*em*',
              text: 'em',
              tokens: [
                {
                  type: 'text',
                  raw: 'em',
                  text: 'em',
                  escaped: false,
                },
              ],
            },
          ],
        });
      });

      describe('codespan', () => {
        it('code', () => {
          expectInlineTokens({
            md: '`code`',
            tokens: [
              { type: 'codespan', raw: '`code`', text: 'code' },
            ],
          });
        });

        it('only spaces not stripped', () => {
          expectInlineTokens({
            md: '`   `',
            tokens: [
              { type: 'codespan', raw: '`   `', text: '   ' },
            ],
          });
        });

        it('beginning space only not stripped', () => {
          expectInlineTokens({
            md: '` a`',
            tokens: [
              { type: 'codespan', raw: '` a`', text: ' a' },
            ],
          });
        });

        it('end space only not stripped', () => {
          expectInlineTokens({
            md: '`a `',
            tokens: [
              { type: 'codespan', raw: '`a `', text: 'a ' },
            ],
          });
        });

        it('begin and end spaces are stripped', () => {
          expectInlineTokens({
            md: '` a `',
            tokens: [
              { type: 'codespan', raw: '` a `', text: 'a' },
            ],
          });
        });

        it('begin and end newlines are stripped', () => {
          expectInlineTokens({
            md: '`\na\n`',
            tokens: [
              { type: 'codespan', raw: '`\na\n`', text: 'a' },
            ],
          });
        });

        it('begin and end tabs are not stripped', () => {
          expectInlineTokens({
            md: '`\ta\t`',
            tokens: [
              { type: 'codespan', raw: '`\ta\t`', text: '\ta\t' },
            ],
          });
        });

        it('begin and end newlines', () => {
          expectInlineTokens({
            md: '`\na\n`',
            tokens: [
              { type: 'codespan', raw: '`\na\n`', text: 'a' },
            ],
          });
        });

        it('begin and end multiple spaces only one stripped', () => {
          expectInlineTokens({
            md: '`  a  `',
            tokens: [
              { type: 'codespan', raw: '`  a  `', text: ' a ' },
            ],
          });
        });

        it('newline to space', () => {
          expectInlineTokens({
            md: '`a\nb`',
            tokens: [
              { type: 'codespan', raw: '`a\nb`', text: 'a b' },
            ],
          });
        });
      });

      it('br', () => {
        expectInlineTokens({
          md: 'a\nb',
          options: { gfm: true, breaks: true },
          tokens: [
            {
              raw: 'a',
              text: 'a',
              type: 'text',
              escaped: false,
            },
            {
              raw: '\n',
              type: 'br',
            },
            {
              raw: 'b',
              text: 'b',
              type: 'text',
              escaped: false,
            },
          ],
        });
      });

      it('del', () => {
        expectInlineTokens({
          md: '~~del~~',
          tokens: [
            {
              type: 'del',
              raw: '~~del~~',
              text: 'del',
              tokens: [
                {
                  type: 'text',
                  raw: 'del',
                  text: 'del',
                  escaped: false,
                },
              ],
            },
          ],
        });
      });

      describe('url', () => {
        it('autolink', () => {
          expectInlineTokens({
            md: '<https://example.com>',
            tokens: [
              {
                type: 'link',
                raw: '<https://example.com>',
                text: 'https://example.com',
                href: 'https://example.com',
                autolink: true,
                tokens: [
                  {
                    type: 'text',
                    raw: 'https://example.com',
                    text: 'https://example.com',
                    escaped: false,
                  },
                ],
              },
            ],
          });
        });

        it('autolink email', () => {
          expectInlineTokens({
            md: '<test@example.com>',
            options: {},
            tokens: [
              {
                type: 'link',
                raw: '<test@example.com>',
                text: 'test@example.com',
                href: 'mailto:test@example.com',
                autolink: true,
                tokens: [
                  {
                    type: 'text',
                    raw: 'test@example.com',
                    text: 'test@example.com',
                    escaped: false,
                  },
                ],
              },
            ],
          });
        });

        it('url', () => {
          expectInlineTokens({
            md: 'https://example.com',
            tokens: [
              {
                type: 'link',
                raw: 'https://example.com',
                text: 'https://example.com',
                href: 'https://example.com',
                autolink: true,
                tokens: [
                  {
                    type: 'text',
                    raw: 'https://example.com',
                    text: 'https://example.com',
                    escaped: false,
                  },
                ],
              },
            ],
          });
        });

        it('url email', () => {
          expectInlineTokens({
            md: 'test@example.com',
            options: { gfm: true },
            tokens: [
              {
                type: 'link',
                raw: 'test@example.com',
                text: 'test@example.com',
                href: 'mailto:test@example.com',
                autolink: true,
                tokens: [
                  {
                    type: 'text',
                    raw: 'test@example.com',
                    text: 'test@example.com',
                    escaped: false,
                  },
                ],
              },
            ],
          });
        });

        it('url email with escaped local-part character', () => {
          expectInlineTokens({
            md: 'john\\_doe@example.com',
            options: { gfm: true },
            tokens: [
              {
                type: 'link',
                raw: 'john\\_doe@example.com',
                text: 'john_doe@example.com',
                href: 'mailto:john_doe@example.com',
                autolink: true,
                tokens: [
                  {
                    type: 'text',
                    raw: 'john_doe@example.com',
                    text: 'john_doe@example.com',
                    escaped: false,
                  },
                ],
              },
            ],
          });
        });

        it('url email protocols', () => {
          expectInlineTokens({
            md: 'Contact mailto:foo@bar.baz and (xmpp:bar@baz.qux/resource).',
            options: { gfm: true },
            tokens: [
              {
                type: 'text',
                raw: 'Contact ',
                text: 'Contact ',
                escaped: false,
              },
              {
                type: 'link',
                raw: 'mailto:foo@bar.baz',
                text: 'mailto:foo@bar.baz',
                href: 'mailto:foo@bar.baz',
                autolink: true,
                tokens: [
                  {
                    type: 'text',
                    raw: 'mailto:foo@bar.baz',
                    text: 'mailto:foo@bar.baz',
                    escaped: false,
                  },
                ],
              },
              {
                type: 'text',
                raw: ' and (',
                text: ' and (',
                escaped: false,
              },
              {
                type: 'link',
                raw: 'xmpp:bar@baz.qux/resource',
                text: 'xmpp:bar@baz.qux/resource',
                href: 'xmpp:bar@baz.qux/resource',
                autolink: true,
                tokens: [
                  {
                    type: 'text',
                    raw: 'xmpp:bar@baz.qux/resource',
                    text: 'xmpp:bar@baz.qux/resource',
                    escaped: false,
                  },
                ],
              },
              {
                type: 'text',
                raw: ').',
                text: ').',
                escaped: false,
              },
            ],
          });
        });

        it('url email domains retain raw escapes and unescape text and href', () => {
          for (const [raw, text, href] of [
            ['john@exa\\-mple.com', 'john@exa-mple.com', 'mailto:john@exa-mple.com'],
            ['mailto:john@exa\\_mple.com', 'mailto:john@exa_mple.com', 'mailto:john@exa_mple.com'],
            ['xmpp:john@example\\.com', 'xmpp:john@example.com', 'xmpp:john@example.com'],
          ]) {
            expectInlineTokens({
              md: raw,
              options: { gfm: true },
              tokens: [
                {
                  type: 'link',
                  raw,
                  text,
                  href,
                  autolink: true,
                  tokens: [{ type: 'text', raw: text, text, escaped: false }],
                },
              ],
            });
          }
        });

        it('preserves the escaped source of a mailto autolink in raw', () => {
          const raw = 'mailto:john\\_doe@example.com';
          const text = 'mailto:john_doe@example.com';
          expectInlineTokens({
            md: raw,
            options: { gfm: true },
            tokens: [
              {
                type: 'link',
                raw,
                text,
                href: text,
                autolink: true,
                tokens: [{ type: 'text', raw: text, text, escaped: false }],
              },
            ],
          });
        });
      });

      it('text', () => {
        expectInlineTokens({
          md: 'text',
          tokens: [
            {
              type: 'text',
              raw: 'text',
              text: 'text',
              escaped: false,
            },
          ],
        });
      });
    });
  });

  describe('link label escapes', () => {
    it('should not treat an escaped backtick as a code span in a link label', () => {
      const tokens = Lexer.lex('![a\\`b\\]c\\`d](/url)');
      assert.strictEqual(tokens[0].tokens[0].text, 'a\\`b]c\\`d');
    });

    it('should keep escaped brackets inside a real code span in a link label', () => {
      const tokens = Lexer.lex('[a`b\\]c`d](e)');
      assert.strictEqual(tokens[0].tokens[0].text, 'a`b\\]c`d');
    });

    it('should not swallow escaped brackets after an unclosed multi-backtick run in a link label', () => {
      const tokens = Lexer.lex('[``a\\]b`c](x)');
      assert.strictEqual(tokens[0].tokens[0].text, '``a]b`c');
    });
  });

  describe('multiple instances', () => {
    it('should produce identical tokens when multiple Lexer instances lex the same input (issue #3854)', () => {
      // Create the first instance and lex — this may mutate shared _defaults.tokenizer.lexer
      const lexer1 = new Lexer();
      const tokensA = lexer1.lex('Test');

      // Create a second instance after the first — previously tokensB.tokens would be empty
      // because lexer1's constructor overwrote _defaults.tokenizer.lexer to point to lexer1
      const lexer2 = new Lexer();
      const tokensB = lexer2.lex('Test');

      assert.deepEqual(tokensA, tokensB);
    });

    it('should produce identical tokens using static lex and instance lex (issue #3854)', () => {
      const lexer = new Lexer();
      const tokensA = Lexer.lex('Test');
      const tokensB = lexer.lex('Test');

      assert.deepEqual(tokensA, tokensB);
    });
  });

  describe('inline tag closer hints', () => {
    it('isolates closer hints across sequential, nested, and direct tokenizer calls', () => {
      const tokenizer = new Tokenizer();
      const m = new Marked({
        tokenizer,
        extensions: [{
          name: 'customWrap',
          level: 'inline',
          start(src) {
            return src.indexOf('{');
          },
          tokenizer(src) {
            const match = /^\{([^}]*)\}/.exec(src);
            if (!match) return;
            // Calling tag() with a synthesized string while an outer pass has no `>`
            const direct = this.lexer.tokenizer.tag('<!a >');
            return {
              type: 'customWrap',
              raw: match[0],
              text: direct ? direct.raw : '',
              tokens: this.lexer.inlineTokens(match[1] === 'decl' ? '<!b >' : match[1]),
            };
          },
          renderer(token) {
            return `${token.text}${this.parser.parseInline(token.tokens)}`;
          },
        }],
      });

      assert.strictEqual(m.parseInline('<!a <!b {decl}'), '&lt;!a &lt;!b <!a ><!b >');
      assert.strictEqual(m.parseInline('<!a '), '&lt;!a ');
      assert.strictEqual(m.parseInline('<!a >'), '<!a >');

      const lexer = new Lexer();
      const token = lexer.tokenizer.link('[<!a <!b ](x)');
      assert.strictEqual(token?.type, 'link');
      assert.strictEqual(lexer.tokenizer.link('[<!a ](x)>'), undefined);
    });

    for (const rule of ['tag', 'autolink']) {
      it(`masks custom ${rule} matches without a closing angle bracket`, () => {
        const lexer = new Lexer({ gfm: false });
        lexer.tokenizer.rules.inline = { ...lexer.tokenizer.rules.inline, [rule]: /^<(custom\*)/ };
        const src = '*a <custom* <b*';
        const [em] = lexer.inlineTokens(src);
        assert.strictEqual(em.type, 'em');
        assert.strictEqual(em.raw, src);
      });
    }

    it('does not bypass custom rules.inline.tag overrides including in-place mutations', () => {
      const lexer = new Lexer({ gfm: false, pedantic: false });
      const originalTag = lexer.tokenizer.rules.inline.tag;
      try {
        lexer.tokenizer.rules.inline.tag = /^<CUSTOM[^\s]*/;
        const tokens = lexer.inlineTokens('<CUSTOM text');
        assert.strictEqual(tokens[0].type, 'html');
        assert.strictEqual(tokens[0].raw, '<CUSTOM');
        assert.strictEqual(lexer.tokenizer.link('[<CUSTOM](x)'), undefined);
      } finally {
        lexer.tokenizer.rules.inline.tag = originalTag;
      }
    });

    it('does not bypass custom rules.block overrides including in-place mutations', () => {
      const customHeading = /^(=+) (.*)(?:\n+|$)/;
      const replaced = new Lexer({ gfm: false, pedantic: false });
      replaced.tokenizer.rules.block = {
        ...replaced.tokenizer.rules.block,
        heading: customHeading,
      };
      const replacedTokens = replaced.lex('== Title');
      assert.strictEqual(replacedTokens[0].type, 'heading');
      assert.strictEqual(replacedTokens[0].raw, '== Title');

      const mutated = new Lexer({ gfm: false, pedantic: false });
      const originalHeading = mutated.tokenizer.rules.block.heading;
      try {
        mutated.tokenizer.rules.block.heading = customHeading;
        const mutatedTokens = mutated.lex('== Title');
        assert.strictEqual(mutatedTokens[0].type, 'heading');
        assert.strictEqual(mutatedTokens[0].raw, '== Title');
      } finally {
        mutated.tokenizer.rules.block.heading = originalHeading;
      }
    });

    it('does not bypass custom rules.inline.blockSkip overrides including in-place mutations', () => {
      const customBlockSkip = /\{[^}]*\}/g;
      const replaced = new Lexer({ gfm: false, pedantic: false });
      replaced.tokenizer.rules.inline = {
        ...replaced.tokenizer.rules.inline,
        blockSkip: customBlockSkip,
      };
      const [replacedEm] = replaced.inlineTokens('*a {b*} c*');
      assert.strictEqual(replacedEm.type, 'em');
      assert.strictEqual(replacedEm.raw, '*a {b*} c*');

      const mutated = new Lexer({ gfm: false, pedantic: false });
      const originalBlockSkip = mutated.tokenizer.rules.inline.blockSkip;
      try {
        mutated.tokenizer.rules.inline.blockSkip = customBlockSkip;
        const [mutatedEm] = mutated.inlineTokens('*a {b*} c*');
        assert.strictEqual(mutatedEm.type, 'em');
        assert.strictEqual(mutatedEm.raw, '*a {b*} c*');
      } finally {
        mutated.tokenizer.rules.inline.blockSkip = originalBlockSkip;
      }
    });

    it('does not bypass custom rules.inline.anyPunctuationOutsideCode overrides including in-place mutations', () => {
      const customEscapeMask = /()(!(\*))/g;
      const replaced = new Lexer({ gfm: false, pedantic: false });
      replaced.tokenizer.rules.inline = {
        ...replaced.tokenizer.rules.inline,
        anyPunctuationOutsideCode: customEscapeMask,
      };
      const [replacedEm] = replaced.inlineTokens('*a !* b*');
      assert.strictEqual(replacedEm.type, 'em');
      assert.strictEqual(replacedEm.raw, '*a !* b*');

      const mutated = new Lexer({ gfm: false, pedantic: false });
      const originalEscapeMask = mutated.tokenizer.rules.inline.anyPunctuationOutsideCode;
      try {
        mutated.tokenizer.rules.inline.anyPunctuationOutsideCode = customEscapeMask;
        const [mutatedEm] = mutated.inlineTokens('*a !* b*');
        assert.strictEqual(mutatedEm.type, 'em');
        assert.strictEqual(mutatedEm.raw, '*a !* b*');
      } finally {
        mutated.tokenizer.rules.inline.anyPunctuationOutsideCode = originalEscapeMask;
      }
    });

    it('does not bypass in-place mutations of rules.inline.anyPunctuationOutsideCode', () => {
      const lexer = new Lexer({ gfm: false, pedantic: false });
      const inlineRules = lexer.tokenizer.rules.inline;
      const originalRule = inlineRules.anyPunctuationOutsideCode;
      const src = '*a !* \\` b*';
      assert.strictEqual(lexer.inlineTokens(src)[0].raw, '*a !*');
      try {
        // also mask `!*`, so that it cannot close the emphasis
        inlineRules.anyPunctuationOutsideCode = /()(!(\*))/g;
        const tokens = lexer.inlineTokens(src);
        assert.strictEqual(tokens.length, 1);
        assert.strictEqual(tokens[0].type, 'em');
        assert.strictEqual(tokens[0].raw, src);
      } finally {
        inlineRules.anyPunctuationOutsideCode = originalRule;
      }
    });

    it('does not bypass in-place mutations of rules.inline.code', () => {
      const lexer = new Lexer({ gfm: false, pedantic: false });
      const inlineRules = lexer.tokenizer.rules.inline;
      const originalRule = inlineRules.code;
      try {
        // misses the first single backtick, but matches the second one
        inlineRules.code = /^(`)(b)/;
        const tokens = lexer.inlineTokens('\\` `a `b');
        const codespans = tokens.filter(token => token.type === 'codespan');
        assert.deepStrictEqual(codespans.map(token => token.raw), ['`b']);
      } finally {
        inlineRules.code = originalRule;
      }
    });

    it('does not bypass in-place mutations of rules.inline.code in link labels', () => {
      const lexer = new Lexer({ gfm: false, pedantic: false });
      const inlineRules = lexer.tokenizer.rules.inline;
      const originalRule = inlineRules.code;
      try {
        assert.strictEqual(lexer.inlineTokens('[``a\\]b`c](x)')[0].text, '``a]b`c');
        inlineRules.code = /^`a\\]/;
        assert.strictEqual(lexer.inlineTokens('[``a\\]b`c](x)')[0].text, '``a\\]b`c');

        inlineRules.code = originalRule;
        assert.strictEqual(lexer.tokenizer.link('[``<a title="foo`bar](x)">'), undefined);
        inlineRules.code = /^`<a/;
        assert.strictEqual(lexer.tokenizer.link('[``<a title="foo`bar](x)">')?.type, 'link');
      } finally {
        inlineRules.code = originalRule;
      }
    });

    it('masks escaped backticks with custom rules.inline that only have the known rules', () => {
      const lexer = new Lexer({ gfm: false, pedantic: false });
      const { backtickRunOrEscape, ...inlineRules } = lexer.tokenizer.rules.inline;
      assert.strictEqual(backtickRunOrEscape, undefined);
      lexer.tokenizer.rules = { ...lexer.tokenizer.rules, inline: inlineRules };
      const [em] = lexer.inlineTokens('*a \\` b*');
      assert.strictEqual(em.type, 'em');
      assert.strictEqual(em.raw, '*a \\` b*');
    });

    it('does not bypass post-import Tokenizer.prototype block overrides', () => {
      const originalHeading = Tokenizer.prototype.heading;
      try {
        Tokenizer.prototype.heading = function(src) {
          const cap = /^=([^\n]+)/.exec(src);
          if (cap) {
            return {
              type: 'heading',
              raw: cap[0],
              depth: 1,
              text: cap[1],
              tokens: this.lexer.inline(cap[1]),
            };
          }
        };
        const tokens = new Lexer().lex('=Custom');
        assert.strictEqual(tokens[0].type, 'heading');
        assert.strictEqual(tokens[0].raw, '=Custom');
      } finally {
        Tokenizer.prototype.heading = originalHeading;
      }
    });

    it('does not bypass post-import Tokenizer.prototype inline overrides', () => {
      const originalEscape = Tokenizer.prototype.escape;
      try {
        Tokenizer.prototype.escape = function(src) {
          const cap = /^@([a-z]+)/.exec(src);
          if (cap) {
            return {
              type: 'escape',
              raw: cap[0],
              text: cap[1],
            };
          }
        };
        const tokens = new Lexer().inlineTokens('@custom');
        assert.strictEqual(tokens.length, 1);
        assert.strictEqual(tokens[0].type, 'escape');
        assert.strictEqual(tokens[0].raw, '@custom');
        assert.strictEqual(tokens[0].text, 'custom');
      } finally {
        Tokenizer.prototype.escape = originalEscape;
      }
    });

    it('does not bypass in-place mutations of char-guarded rules.inline rules', () => {
      const lexer = new Lexer({ gfm: false, pedantic: false });
      const originalEmStrongLDelim = lexer.tokenizer.rules.inline.emStrongLDelim;
      assert.strictEqual(lexer.inlineTokens('*** a*')[0].type, 'text');
      try {
        lexer.tokenizer.rules.inline.emStrongLDelim = /^\*(.)/;
        const tokens = lexer.inlineTokens('*** a*');
        assert.strictEqual(tokens.length, 1);
        assert.strictEqual(tokens[0].type, 'em');
        assert.strictEqual(tokens[0].raw, '*** a*');
      } finally {
        lexer.tokenizer.rules.inline.emStrongLDelim = originalEmStrongLDelim;
      }
    });
  });

  describe('nested parses', () => {
    for (const fail of [false, true]) {
      it('restores block tokenizer context after a nested parse ' + (fail ? 'throws' : 'returns'), () => {
        const instance = new Marked({
          tokenizer: {
            heading(src) {
              if (!/^# ([^\n]+)/.test(src)) {
                return false;
              }
              const lexer = this.lexer;
              const options = this.options;
              const rules = this.rules;
              if (fail) {
                assert.throws(() => instance.parseInline('`inner`', { gfm: false }), /inner lex failed/);
              } else {
                assert.strictEqual(instance.parseInline('~~inner~~', { gfm: false }), '~~inner~~');
              }
              assert.strictEqual(this.lexer, lexer);
              assert.strictEqual(this.options, options);
              assert.strictEqual(this.rules, rules);
              assert.strictEqual(this.options.gfm, true);
              return false;
            },
            codespan(src) {
              if (src.startsWith('`inner`')) {
                assert.strictEqual(this.options.gfm, false);
                if (fail) {
                  throw new Error('inner lex failed');
                }
              }
              return false;
            },
          },
        });

        assert.strictEqual(
          instance.parse('# title\n\n~~after~~', { gfm: true }),
          '<h1>title</h1>\n<p><del>after</del></p>\n',
        );
      });

      it('restores inline tokenizer context after a nested parse ' + (fail ? 'throws' : 'returns'), () => {
        const instance = new Marked({
          tokenizer: {
            codespan(src) {
              if (!src.startsWith('`trigger`')) {
                return false;
              }
              const lexer = this.lexer;
              const options = this.options;
              const rules = this.rules;
              if (fail) {
                assert.throws(() => instance.parse('# inner', { gfm: false, pedantic: true }), /inner block failed/);
              } else {
                assert.strictEqual(instance.parse('~~inner~~', { gfm: false, pedantic: true }), '<p>~~inner~~</p>\n');
              }
              assert.strictEqual(this.lexer, lexer);
              assert.strictEqual(this.options, options);
              assert.strictEqual(this.rules, rules);
              assert.strictEqual(this.options.gfm, true);
              assert.strictEqual(this.options.pedantic, false);
              return false;
            },
            heading(src) {
              if (src.startsWith('# inner')) {
                assert.strictEqual(this.options.pedantic, true);
                if (fail) {
                  throw new Error('inner block failed');
                }
              }
              return false;
            },
          },
        });

        assert.strictEqual(
          instance.parseInline('`trigger` ~~after~~', { gfm: true, pedantic: false }),
          '<code>trigger</code> <del>after</del>',
        );
      });
    }

    it('restores lazily created default tokenizer during nested instance.lexer() calls', () => {
      const instance = new Marked({
        extensions: [{
          name: 'trigger',
          level: 'block',
          tokenizer(src) {
            if (src.startsWith('!\n')) {
              assert.strictEqual(instance.parseInline('~~inner~~', { gfm: false }), '~~inner~~');
              return { type: 'trigger', raw: '!\n' };
            }
          },
          renderer() {
            return '';
          },
        }],
      });

      const tokens = instance.lexer('!\n\n~~after~~');
      const paragraph = tokens.find(t => t.type === 'paragraph');
      assert.ok(paragraph);
      assert.strictEqual(paragraph.tokens.length, 1);
      assert.strictEqual(paragraph.tokens[0].type, 'del');
    });

    it('preserves custom Tokenizer subclass identity and private state across nested parses', () => {
      class CustomTokenizer extends Tokenizer {
        #calls = 0;

        heading(src) {
          if (src.startsWith('# outer')) {
            this.#calls++;
            assert.strictEqual(instance.parseInline('~~inner~~', { gfm: false }), '~~inner~~');
            assert.strictEqual(this, customTokenizer);
          }
          return super.heading(src);
        }

        get calls() {
          return this.#calls;
        }
      }

      const customTokenizer = new CustomTokenizer();
      const instance = new Marked().setOptions({ tokenizer: customTokenizer });
      assert.strictEqual(
        instance.parse('# outer\n\n~~after~~', { gfm: true }),
        '<h1>outer</h1>\n<p><del>after</del></p>\n',
      );
      assert.strictEqual(customTokenizer.calls, 1);
    });
  });

  describe('tokenizer token ownership', () => {
    it('returns undefined from reflink when no definition matches', () => {
      const lexer = new Lexer();
      assert.strictEqual(lexer.tokenizer.reflink('[link]', {}), undefined);
      assert.strictEqual(lexer.tokenizer.reflink('![img]', {}), undefined);
      assert.strictEqual(lexer.tokenizer.reflink('[toString]', {}), undefined);
    });

    it('routes all inline text tokens through inlineText overrides', () => {
      const custom = new Marked({
        tokenizer: {
          inlineText(src) {
            const token = Tokenizer.prototype.inlineText.call(this, src);
            if (token) {
              token.custom = true;
            }
            return token;
          },
        },
      });

      const tokens = custom.lexer(
        '[missing] ![missing] <https://example.com/?a=1&b=&#65;> <test@example.com> https://example.com/a_b test@example.com email test@example.com *** ___ ~~~',
      );
      const paragraph = tokens[0];
      assert.strictEqual(paragraph.type, 'paragraph');

      const seenText = [];
      custom.walkTokens(tokens, (token) => {
        if (token.type === 'text') {
          seenText.push(token);
        }
      });

      assert.ok(seenText.length > 0);
      for (const token of seenText) {
        assert.strictEqual(token.custom, true, `expected custom: true on text token ${JSON.stringify(token)}`);
      }
      assert.ok(seenText.some(t => t.raw === 'https://example.com/?a=1&b=&#65;' && t.text === 'https://example.com/?a=1&b=&#65;' && t.escaped === false));
      assert.ok(seenText.some(t => t.raw === 'test@example.com' && t.escaped === false));
      assert.ok(seenText.some(t => t.raw === 'https://example.com/a_b' && t.escaped === false));
      assert.ok(seenText.some(t => t.raw.includes('***') && t.raw.includes('___') && t.raw.includes('~~~')));
      assert.ok(seenText.some(t => t.raw.includes('email ')));
    });

    it('keeps autolink/url child text untruncated when inlineText uses rules.inline.text directly', () => {
      const custom = new Marked({
        tokenizer: {
          inlineText(src) {
            const cap = this.rules.inline.text.exec(src);
            if (cap) {
              return { type: 'text', raw: cap[0], text: cap[0], escaped: false, tagged: true };
            }
          },
        },
      });

      const tokens = custom.lexer('<https://example.com/a_b> john_doe@example.com');
      const links = tokens[0].tokens.filter(t => t.type === 'link');
      assert.strictEqual(links.length, 2);
      assert.deepStrictEqual(links[0].tokens, [
        { type: 'text', raw: 'https://example.com/a_b', text: 'https://example.com/a_b', escaped: false, tagged: true },
      ]);
      assert.deepStrictEqual(links[1].tokens, [
        { type: 'text', raw: 'john_doe@example.com', text: 'john_doe@example.com', escaped: false, tagged: true },
      ]);
    });

    it('keeps autolink child text literal with escaped: false even inside raw HTML', () => {
      const custom = new Marked({
        renderer: {
          link({ href, tokens }) {
            return `<a href="${href}">${this.parser.parseInline(tokens)}</a>`;
          },
        },
      });

      const html = custom.parseInline('<code><https://example.com/?a=1&b=&#65;></code>');
      assert.strictEqual(html, '<code><a href="https://example.com/?a=1&b=&#65;">https://example.com/?a=1&amp;b=&#65;</a></code>');
    });

    it('routes loose list item paragraphs and task checkbox fallback paragraphs through paragraph()', () => {
      const custom = new Marked({
        tokenizer: {
          paragraph(src) {
            const token = Tokenizer.prototype.paragraph.call(this, src);
            if (token) {
              token.custom = true;
            }
            return token;
          },
        },
      });

      const tokens = custom.lexer('top\n\n- [x] first\n\n- second\n  # heading\n  ---\n');
      assert.strictEqual(tokens[0].type, 'paragraph');
      assert.strictEqual(tokens[0].custom, true);

      const list = tokens.find(t => t.type === 'list');
      assert.ok(list && list.loose);
      for (const item of list.items) {
        const paragraphs = item.tokens.filter(t => t.type === 'paragraph');
        assert.ok(paragraphs.length > 0);
        for (const p of paragraphs) {
          assert.strictEqual(p.custom, true, `expected custom: true on paragraph ${JSON.stringify(p)}`);
        }
      }

      // Exercise the loose task list fallback when the paragraph token has no `tokens` array.
      const calls = [];
      const noTokens = new Marked({
        tokenizer: {
          paragraph(src) {
            calls.push(src);
            return { type: 'paragraph', raw: src, text: src, fallback: true };
          },
        },
      });
      const fallbackTokens = noTokens.lexer('- [x] item\n\n- other');
      const fallbackList = fallbackTokens.find(t => t.type === 'list');
      assert.ok(calls.includes('[x] '));
      assert.strictEqual(fallbackList.items[0].tokens.length, 2);
      assert.strictEqual(fallbackList.items[0].tokens[0].type, 'paragraph');
      assert.strictEqual(fallbackList.items[0].tokens[0].raw, '[x] ');
      assert.strictEqual(fallbackList.items[0].tokens[0].fallback, true);
      assert.deepStrictEqual(fallbackList.items[0].tokens[0].tokens, [
        { type: 'checkbox', raw: '[x] ', checked: true },
      ]);
      assert.strictEqual(fallbackList.items[0].tokens[1].type, 'paragraph');
      assert.strictEqual(fallbackList.items[0].tokens[1].text, 'item');
      assert.strictEqual(fallbackList.items[0].tokens[1].fallback, true);
      assert.strictEqual(fallbackList.items[0].tokens[1].tokens, undefined);

      // Exercise the loose task list fallback when paragraph() returns undefined.
      const noParagraph = new Marked({
        tokenizer: {
          text(src) {
            const token = Tokenizer.prototype.text.call(this, src);
            if (token) {
              delete token.tokens;
            }
            return token;
          },
          paragraph() {
            return undefined;
          },
        },
      });
      const noParaTokens = noParagraph.lexer('- [x] item\n\n- other');
      const noParaList = noParaTokens.find(t => t.type === 'list');
      assert.strictEqual(noParaList.items[0].tokens[0].type, 'checkbox');
      assert.strictEqual(noParaList.items[0].tokens[1].type, 'text');
    });

    it('preserves custom paragraph tokens in loose lists', () => {
      const customChildTokens = new Marked({
        tokenizer: {
          paragraph(src) {
            return {
              type: 'paragraph',
              raw: src,
              text: src,
              tokens: [{ type: 'strong', raw: src, text: src, tokens: [{ type: 'text', raw: src, text: src }] }],
            };
          },
        },
      });
      assert.strictEqual(
        customChildTokens.parse('- hello\n\n- world'),
        '<ul>\n<li><p><strong>hello</strong></p>\n</li>\n<li><p><strong>world</strong></p>\n</li>\n</ul>\n',
      );

      const wrapModifyTokens = new Marked({
        tokenizer: {
          paragraph(src) {
            const token = Tokenizer.prototype.paragraph.call(this, src);
            if (token) {
              token.tokens.unshift({ type: 'text', raw: 'PREFIX: ', text: 'PREFIX: ' });
            }
            return token;
          },
        },
      });
      assert.strictEqual(
        wrapModifyTokens.parse('- hello\n\n- world'),
        '<ul>\n<li><p>PREFIX: hello</p>\n</li>\n<li><p>PREFIX: world</p>\n</li>\n</ul>\n',
      );
    });

    it('suspends literal paragraph mode during re-entrant blockTokens calls', () => {
      let depth = 0;
      const custom = new Marked({
        tokenizer: {
          paragraph(src) {
            let before;
            let after;
            if (depth === 0) {
              depth++;
              try {
                before = this.lexer.blockTokens('a\n\nb', []);
              } finally {
                depth--;
              }
            }
            const token = Tokenizer.prototype.paragraph.call(this, src);
            if (depth === 0) {
              depth++;
              try {
                after = this.lexer.blockTokens('a\n\nb', []);
              } finally {
                depth--;
              }
            }
            if (token) {
              token.before = before;
              token.after = after;
            }
            return token;
          },
        },
      });

      const listTokens = custom.lexer('- hello\n\n- world');
      const firstPara = listTokens[0].items[0].tokens[0];
      assert.strictEqual(firstPara.type, 'paragraph');
      assert.strictEqual(firstPara.text, 'hello');
      assert.deepStrictEqual(firstPara.before.map(t => t.type), ['paragraph', 'space', 'paragraph']);
      assert.deepStrictEqual(firstPara.after.map(t => t.type), ['paragraph', 'space', 'paragraph']);
    });

    it('suspends literal inlineText mode during re-entrant inlineTokens calls', () => {
      let depth = 0;
      const custom = new Marked({
        tokenizer: {
          inlineText(src) {
            let beforeEm;
            let beforeEntity;
            let afterEm;
            let afterEntity;
            const isAutolinkText = src === 'https://example.com/?a=&#65;';
            if (depth === 0 && isAutolinkText) {
              depth++;
              try {
                beforeEm = this.lexer.inlineTokens('a *b* c');
                beforeEntity = this.lexer.inlineTokens('&#65;');
              } finally {
                depth--;
              }
            }
            const token = Tokenizer.prototype.inlineText.call(this, src);
            if (depth === 0 && isAutolinkText) {
              depth++;
              try {
                afterEm = this.lexer.inlineTokens('a *b* c');
                afterEntity = this.lexer.inlineTokens('&#65;');
              } finally {
                depth--;
              }
            }
            if (token && isAutolinkText) {
              token.beforeEm = beforeEm;
              token.beforeEntity = beforeEntity;
              token.afterEm = afterEm;
              token.afterEntity = afterEntity;
            }
            return token;
          },
        },
      });

      const tokens = custom.lexer('<https://example.com/?a=&#65;>');
      const childText = tokens[0].tokens[0].tokens[0];
      assert.strictEqual(childText.raw, 'https://example.com/?a=&#65;');
      assert.strictEqual(childText.text, 'https://example.com/?a=&#65;');
      assert.strictEqual(childText.escaped, false);

      assert.deepStrictEqual(childText.beforeEm.map(t => t.type), ['text', 'em', 'text']);
      assert.deepStrictEqual(childText.afterEm.map(t => t.type), ['text', 'em', 'text']);
      assert.strictEqual(childText.beforeEntity[0].text, 'A');
      assert.strictEqual(childText.afterEntity[0].text, 'A');
    });

    it('preserves full loose paragraph and re-entrant queue entries when paragraph() truncates', () => {
      let depth = 0;
      const custom = new Marked({
        tokenizer: {
          paragraph(src) {
            let extra;
            if (depth === 0) {
              depth++;
              try {
                extra = this.lexer.blockTokens('extra *em*', []);
              } finally {
                depth--;
              }
            }
            const cap = this.rules.block.paragraph.exec(src);
            if (cap) {
              const token = {
                type: 'paragraph',
                raw: cap[0],
                text: cap[1],
                tokens: this.lexer.inline(cap[1]),
                custom: true,
              };
              if (extra) {
                token.extra = extra;
              }
              return token;
            }
          },
        },
      });

      const tokens = custom.lexer('- foo\n      # heading\n\n- bar');
      const firstPara = tokens[0].items[0].tokens[0];
      assert.strictEqual(firstPara.custom, true);
      assert.strictEqual(
        custom.parser(tokens),
        '<ul>\n<li><p>foo\n# heading</p>\n</li>\n<li><p>bar</p>\n</li>\n</ul>\n',
      );
      assert.deepStrictEqual(firstPara.extra[0].tokens.map(t => t.type), ['text', 'em']);
    });

    it('preserves re-entrant queue entries in loose task-list checkbox fallback', () => {
      // Subcase A: paragraph() omits `tokens` on the fallback paragraph.
      let depthA = 0;
      const noTokens = new Marked({
        tokenizer: {
          paragraph(src) {
            if (depthA === 0 && src === '[x] ') {
              depthA++;
              let extra;
              try {
                extra = this.lexer.blockTokens('extra *em*', []);
              } finally {
                depthA--;
              }
              return { type: 'paragraph', raw: src, text: src, extra };
            }
            if (depthA > 0) {
              return Tokenizer.prototype.paragraph.call(this, src);
            }
            return { type: 'paragraph', raw: src, text: src };
          },
        },
      });
      const tokensA = noTokens.lexer('- [x] item\n\n- other');
      const cbParaA = tokensA[0].items[0].tokens[0];
      assert.strictEqual(cbParaA.type, 'paragraph');
      assert.strictEqual(cbParaA.raw, '[x] ');
      assert.deepStrictEqual(cbParaA.tokens, [
        { type: 'checkbox', raw: '[x] ', checked: true },
      ]);
      assert.deepStrictEqual(cbParaA.extra[0].tokens.map(t => t.type), ['text', 'em']);

      // Subcase B: text() omits `tokens` and fallback paragraph() queues `paragraphToken.tokens`.
      let depthB = 0;
      const queuedFallback = new Marked({
        tokenizer: {
          text(src) {
            const token = Tokenizer.prototype.text.call(this, src);
            if (token) {
              delete token.tokens;
            }
            return token;
          },
          paragraph(src) {
            if (depthB === 0 && src === '[x] ') {
              depthB++;
              let extra;
              try {
                extra = this.lexer.blockTokens('extra *em*', []);
              } finally {
                depthB--;
              }
              const token = Tokenizer.prototype.paragraph.call(this, src);
              if (token) {
                token.extra = extra;
              }
              return token;
            }
            if (depthB > 0) {
              return Tokenizer.prototype.paragraph.call(this, src);
            }
            return { type: 'paragraph', raw: src, text: src };
          },
        },
      });
      const tokensB = queuedFallback.lexer('- [x] item\n\n- other');
      const cbParaB = tokensB[0].items[0].tokens[0];
      assert.strictEqual(cbParaB.type, 'paragraph');
      assert.strictEqual(cbParaB.raw, '[x] ');
      assert.deepStrictEqual(cbParaB.tokens, [
        { type: 'checkbox', raw: '[x] ', checked: true },
      ]);
      assert.deepStrictEqual(cbParaB.extra[0].tokens.map(t => t.type), ['text', 'em']);
    });
  });
});
