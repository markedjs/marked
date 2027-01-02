import { Lexer, Marked, Parser, Renderer, TextRenderer } from '../../lib/marked.esm.js';
import { htmlIsEqual, firstDiff } from '@markedjs/testutils';
import assert from 'node:assert';
import { describe, it } from 'node:test';

async function expectHtml({ tokens, options, html, inline }) {
  const parser = new Parser(options);
  const actual = parser[inline ? 'parseInline' : 'parse'](tokens);
  const testDiff = await firstDiff(actual, html);
  assert.ok(await htmlIsEqual(html, actual), `Expected: ${testDiff.expected}\n  Actual: ${testDiff.actual}`);
}

describe('Parser', () => {
  it('keeps the public TextRenderer output unencoded', () => {
    const renderer = new TextRenderer();
    assert.strictEqual(renderer.codespan({ type: 'codespan', raw: '`&amp;`', text: '&amp;' }), '&amp;');
    assert.strictEqual(renderer.text({ type: 'escape', raw: '\\&', text: '&' }), '&');
  });

  it('keeps parser.textRenderer plain outside image rendering', () => {
    const parser = new Parser();
    const tokens = Lexer.lexInline('`&amp;`\\&');
    assert.strictEqual(parser.parseInline(tokens, parser.textRenderer), '&amp;&');
  });

  it('binds this parser when parseInline receives a fresh renderer instance', () => {
    const parser = new Parser();
    const tokens = Lexer.lexInline('**bold** _italic_ ~~del~~ [link](https://example.com)');
    assert.strictEqual(parser.parseInline(tokens, new TextRenderer()), 'bold italic del link');
    assert.strictEqual(
      parser.parseInline(tokens, new Renderer()),
      '<strong>bold</strong> <em>italic</em> <del>del</del> <a href="https://example.com">link</a>',
    );
  });

  it('keeps custom image text rendering and the original tokens', () => {
    const parser = new Parser();
    parser.textRenderer.strong = () => 'custom';
    const tokens = Lexer.lexInline('![**bold** `&amp;` \\&amp;](u)');
    const before = structuredClone(tokens);
    assert.strictEqual(parser.parseInline(tokens), '<img src="u" alt="custom &amp;amp; &amp;amp;">');
    assert.deepStrictEqual(tokens, before);
    assert.strictEqual(parser.textRenderer.codespan(tokens[0].tokens[2]), '&amp;');
  });

  it('escapes split entities without mutating image text tokens', () => {
    const tokens = Lexer.lexInline('![Use &**copy**;](u)');
    const before = structuredClone(tokens);
    assert.strictEqual(new Parser().parseInline(tokens), '<img src="u" alt="Use &amp;copy;">');
    assert.deepStrictEqual(tokens, before);
  });

  it('passes raw image text to custom text renderers', (t) => {
    const tokens = Lexer.lexInline('![Use &**copy**;](u)');
    const custom = ({ text }) => text === 'Use &' ? 'raw ' : text;
    const parser = new Parser();
    parser.textRenderer.text = custom;
    assert.strictEqual(parser.parseInline(tokens), '<img src="u" alt="raw copy;">');
    t.mock.method(TextRenderer.prototype, 'text', custom);
    assert.strictEqual(new Parser().parseInline(tokens), '<img src="u" alt="raw copy;">');
  });

  it('escapes image text only when a text extension falls back', () => {
    const md = '![Use &**copy**;](u)';
    const marked = new Marked({
      extensions: [{
        name: 'text',
        renderer({ text }) {
          return text === 'Use &' ? 'raw ' : false;
        },
      }],
    });
    assert.strictEqual(marked.parseInline(md), '<img src="u" alt="raw copy;">');
    const fallback = new Marked({ extensions: [{ name: 'text', renderer: () => false }] });
    assert.strictEqual(fallback.parseInline(md), '<img src="u" alt="Use &amp;copy;">');
  });

  it('uses parser text extensions for image alt with a fresh renderer', () => {
    const renderers = { text: ({ text }) => text === 'Use &' ? 'raw ' : false };
    const parser = new Parser({ extensions: { renderers } });
    const tokens = Lexer.lexInline('![Use &**copy**;](u)');
    assert.strictEqual(parser.parseInline(tokens, new Renderer()), '<img src="u" alt="raw copy;">');
  });

  it('ignores inherited text extensions for image alt', () => {
    const renderers = Object.create({ text: () => 'inherited' });
    const parser = new Parser({ extensions: { renderers } });
    assert.strictEqual(parser.parseInline(Lexer.lexInline('![Use &**copy**;](u)')), '<img src="u" alt="Use &amp;copy;">');
  });

  it('preserves legacy pedantic image text', () => {
    const options = { pedantic: true };
    const tokens = Lexer.lexInline('![Use &**copy**;](u)', options);
    assert.strictEqual(new Parser(options).parseInline(tokens), '<img src="u" alt="Use &copy;">');
  });

  it('keeps autolink entities literal in image alt without mutating tokens or TextRenderer', () => {
    const parser = new Parser();
    const plainAutolink = Lexer.lexInline('<https://example.com/?a=1&amp;b=2>');
    assert.strictEqual(parser.parseInline(plainAutolink, parser.textRenderer), 'https://example.com/?a=1&amp;b=2');

    const tokens = Lexer.lexInline('![<https://example.com/?a=1&amp;b=2>](u)');
    const before = structuredClone(tokens);
    assert.strictEqual(parser.parseInline(tokens), '<img src="u" alt="https://example.com/?a=1&amp;amp;b=2">');
    assert.deepStrictEqual(tokens, before);

    const customParser = new Parser();
    customParser.textRenderer.link = ({ text }) => text;
    assert.strictEqual(customParser.parseInline(tokens), '<img src="u" alt="https://example.com/?a=1&amp;amp;b=2">');
    assert.deepStrictEqual(tokens, before);

    const tokenlessAutolink = [{
      type: 'image',
      raw: '',
      href: 'u',
      title: null,
      text: '',
      tokens: [{
        type: 'link',
        raw: '<https://example.com/?a=1&amp;b=2>',
        href: 'https://example.com/?a=1&amp;b=2',
        text: 'https://example.com/?a=1&amp;b=2',
        autolink: true,
      }],
    }];
    assert.strictEqual(parser.parseInline(tokenlessAutolink), '<img src="u" alt="https://example.com/?a=1&amp;amp;b=2">');

    const invalidHrefImage = [{
      type: 'image',
      raw: '',
      href: '\uD800',
      title: null,
      text: '',
      tokens: Lexer.lexInline('https://example.com/?a=1&amp;b=2'),
    }];
    assert.strictEqual(parser.parseInline(invalidHrefImage), 'https://example.com/?a=1&amp;amp;b=2');

    const nestedAutolink = [{
      type: 'image',
      raw: '',
      href: 'u',
      title: null,
      text: '',
      tokens: [{
        type: 'link',
        raw: '<https://example.com/>',
        href: 'https://example.com/',
        text: 'https://example.com/',
        autolink: true,
        tokens: [
          { type: 'codespan', raw: '`&amp;`', text: '&amp;' },
          { type: 'strong', raw: '**&copy;**', text: '&copy;', tokens: [{ type: 'text', raw: '&copy;', text: '&copy;' }] },
        ],
      }],
    }];
    const nestedBefore = structuredClone(nestedAutolink);
    assert.strictEqual(parser.parseInline(nestedAutolink), '<img src="u" alt="&amp;amp;&amp;copy;">');
    assert.deepStrictEqual(nestedAutolink, nestedBefore);
  });

  describe('block', () => {
    it('space between paragraphs', async() => {
      await expectHtml({
        tokens: [
          {
            type: 'paragraph',
            text: 'paragraph 1',
            tokens: [{ type: 'text', text: 'paragraph 1' }],
          },
          { type: 'space' },
          {
            type: 'paragraph',
            text: 'paragraph 2',
            tokens: [{ type: 'text', text: 'paragraph 2' }],
          },
        ],
        html: '<p>paragraph 1</p><p>paragraph 2</p>',
      });
    });

    it('hr', async() => {
      await expectHtml({
        tokens: [
          {
            type: 'hr',
          },
        ],
        html: '<hr />',
      });
    });

    it('heading', async() => {
      await expectHtml({
        tokens: [
          {
            type: 'heading',
            depth: 1,
            text: 'heading',
            tokens: [{ type: 'text', text: 'heading' }],
          },
        ],
        html: '<h1>heading</h1>',
      });
    });

    it('code', async() => {
      await expectHtml({
        tokens: [
          {
            type: 'code',
            text: 'code',
          },
        ],
        html: '<pre><code>code</code></pre>',
      });
    });

    it('table', async() => {
      await expectHtml({
        tokens: [
          {
            type: 'table',
            align: ['left', 'right'],
            header: [
              {
                text: 'a',
                tokens: [{ type: 'text', raw: 'a', text: 'a' }],
                header: true,
                align: 'left',
              },
              {
                text: 'b',
                tokens: [{ type: 'text', raw: 'b', text: 'b' }],
                header: true,
                align: 'right',
              },
            ],
            rows: [
              [
                {
                  text: '1',
                  tokens: [{ type: 'text', raw: '1', text: '1' }],
                  header: false,
                  align: 'left',
                },
                {
                  text: '2',
                  tokens: [{ type: 'text', raw: '2', text: '2' }],
                  header: false,
                  align: 'right',
                },
              ],
            ],
          },
        ],
        html: `
<table>
  <thead>
    <tr>
      <th align="left">a</th>
      <th align="right">b</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td align="left">1</td>
      <td align="right">2</td>
    </tr>
  </tbody>
</table>`,
      });
    });

    it('blockquote', async() => {
      await expectHtml({
        tokens: [
          {
            type: 'blockquote',
            tokens: [
              {
                type: 'paragraph',
                text: 'blockquote',
                tokens: [{ type: 'text', text: 'blockquote' }],
              },
            ],
          },
        ],
        html: '<blockquote><p>blockquote</p></blockquote>',
      });
    });

    describe('list', () => {
      it('unordered', async() => {
        await expectHtml({
          tokens: [
            {
              type: 'list',
              ordered: false,
              start: '',
              loose: false,
              items: [
                {
                  task: false,
                  checked: undefined,
                  tokens: [
                    {
                      type: 'text',
                      text: 'item 1',
                      tokens: [{ type: 'text', text: 'item 1' }],
                    },
                  ],
                },
                {
                  task: false,
                  checked: undefined,
                  tokens: [
                    {
                      type: 'text',
                      text: 'item 2',
                      tokens: [{ type: 'text', text: 'item 2' }],
                    },
                  ],
                },
              ],
            },
          ],
          html: `
<ul>
  <li>item 1</li>
  <li>item 2</li>
</ul>`,
        });
      });

      it('ordered', async() => {
        await expectHtml({
          tokens: [
            {
              type: 'list',
              ordered: true,
              start: 2,
              loose: false,
              items: [
                {
                  task: false,
                  checked: undefined,
                  tokens: [
                    {
                      type: 'text',
                      text: 'item 1',
                      tokens: [{ type: 'text', text: 'item 1' }],
                    },
                  ],
                },
                {
                  task: false,
                  checked: undefined,
                  tokens: [
                    {
                      type: 'text',
                      text: 'item 2',
                      tokens: [{ type: 'text', text: 'item 2' }],
                    },
                  ],
                },
              ],
            },
          ],
          html: `
<ol start='2'>
  <li>item 1</li>
  <li>item 2</li>
</ol>`,
        });
      });

      it('tasks', async() => {
        await expectHtml({
          tokens: [
            {
              type: 'list',
              ordered: false,
              start: '',
              loose: false,
              items: [
                {
                  task: true,
                  checked: false,
                  tokens: [
                    {
                      type: 'checkbox',
                      checked: false,
                    },
                    {
                      type: 'text',
                      text: 'item 1',
                      tokens: [{ type: 'text', text: 'item 1' }],
                    },
                  ],
                },
                {
                  task: true,
                  checked: true,
                  tokens: [
                    {
                      type: 'checkbox',
                      checked: true,
                    },
                    {
                      type: 'text',
                      text: 'item 2',
                      tokens: [{ type: 'text', text: 'item 2' }],
                    },
                  ],
                },
              ],
            },
          ],
          html: `
<ul>
  <li><input disabled type="checkbox"> item 1</li>
  <li><input checked disabled type="checkbox"> item 2</li>
</ul>`,
        });
      });

      it('loose', async() => {
        await expectHtml({
          tokens: [
            {
              type: 'list',
              ordered: false,
              start: '',
              loose: true,
              items: [
                {
                  task: false,
                  checked: undefined,
                  loose: true,
                  tokens: [
                    {
                      type: 'paragraph',
                      text: 'item 1',
                      tokens: [{ type: 'text', text: 'item 1' }],
                    },
                  ],
                },
                {
                  task: false,
                  checked: undefined,
                  loose: true,
                  tokens: [
                    {
                      type: 'paragraph',
                      text: 'item 2',
                      tokens: [{ type: 'text', text: 'item 2' }],
                    },
                  ],
                },
              ],
            },
          ],
          html: `
  <ul>
    <li><p>item 1</p></li>
    <li><p>item 2</p></li>
  </ul>`,
        });
      });
    });

    it('html', async() => {
      await expectHtml({
        tokens: [
          {
            type: 'html',
            text: '<div>html</div>',
          },
        ],
        html: '<div>html</div>',
      });
    });

    it('paragraph', async() => {
      await expectHtml({
        tokens: [
          {
            type: 'paragraph',
            text: 'paragraph 1',
            tokens: [{ type: 'text', text: 'paragraph 1' }],
          },
        ],
        html: '<p>paragraph 1</p>',
      });
    });

    it('text', async() => {
      await expectHtml({
        tokens: [
          { type: 'text', text: 'text 1' },
          { type: 'text', text: 'text 2' },
        ],
        html: 'text 1text 2',
      });
    });
  });

  describe('inline', () => {
    it('escape', async() => {
      await expectHtml({
        inline: true,
        tokens: [{ type: 'escape', text: '&gt;' }],
        html: '&gt;',
      });
    });

    it('html', async() => {
      await expectHtml({
        inline: true,
        tokens: [
          { type: 'html', text: '<div>' },
          { type: 'text', text: 'html' },
          { type: 'html', text: '</div>' },
        ],
        html: '<div>html</div>',
      });
    });

    it('link', async() => {
      await expectHtml({
        inline: true,
        tokens: [
          {
            type: 'link',
            text: 'link',
            href: 'https://example.com',
            title: 'title',
            tokens: [{ type: 'text', text: 'link' }],
          },
        ],
        html: '<a href="https://example.com" title="title">link</a>',
      });
    });

    it('image', async() => {
      await expectHtml({
        inline: true,
        tokens: [
          {
            type: 'image',
            text: 'image',
            href: 'image.png',
            title: 'title',
            tokens: [{
              type: 'text',
              raw: 'image',
              text: 'image',
              escaped: false,
            }],
          },
        ],
        html: '<img src="image.png" alt="image" title="title">',
      });
    });

    it('strong', async() => {
      await expectHtml({
        inline: true,
        tokens: [
          {
            type: 'strong',
            text: 'strong',
            tokens: [{ type: 'text', text: 'strong' }],
          },
        ],
        html: '<strong>strong</strong>',
      });
    });

    it('em', async() => {
      await expectHtml({
        inline: true,
        tokens: [
          {
            type: 'em',
            text: 'em',
            tokens: [{ type: 'text', text: 'em' }],
          },
        ],
        html: '<em>em</em>',
      });
    });

    it('codespan', async() => {
      await expectHtml({
        inline: true,
        tokens: [
          {
            type: 'codespan',
            text: 'code',
          },
        ],
        html: '<code>code</code>',
      });
    });

    it('br', async() => {
      await expectHtml({
        inline: true,
        tokens: [
          {
            type: 'br',
          },
        ],
        html: '<br />',
      });
    });

    it('del', async() => {
      await expectHtml({
        inline: true,
        tokens: [
          {
            type: 'del',
            text: 'del',
            tokens: [{ type: 'text', text: 'del' }],
          },
        ],
        html: '<del>del</del>',
      });
    });

    it('text', async() => {
      await expectHtml({
        inline: true,
        tokens: [
          { type: 'text', text: 'text 1' },
          { type: 'text', text: 'text 2' },
        ],
        html: 'text 1text 2',
      });
    });
  });

  it('ignores inherited Object.prototype properties on extensions.renderers', () => {
    const parser = new Parser({ extensions: { renderers: {} } });
    assert.throws(
      () => parser.parse([{ type: 'toString', raw: '' }]),
      /Token with "toString" type was not found\./,
    );
    assert.throws(
      () => parser.parseInline([{ type: 'toString', raw: '' }]),
      /Token with "toString" type was not found\./,
    );
  });
});
