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

  const inlineExtension = (name, marker, rule, renderer, childTokens) => ({
    name,
    level: 'inline',
    start: (src) => src.indexOf(marker),
    tokenizer(src) {
      const match = rule.exec(src);
      if (match) {
        return { type: name, raw: match[0], text: match[1], tokens: childTokens?.call(this, match[1]) };
      }
    },
    renderer,
  });
  const emoji = (renderer) => inlineExtension('emoji', ':', /^:(\w+):/, renderer);
  const imageEmoji = emoji(({ text }) => `<img src="${text}.png">`);
  const braces = (renderer, childTokens) => inlineExtension('braces', '{', /^\{([^}]*)\}/, renderer, childTokens);
  const parseInline = (markdown, ...extensions) => new Marked({ extensions }).parseInline(markdown);
  const setup = (markdown, ...extensions) => {
    const { defaults } = new Marked({ extensions });
    return { parser: new Parser(defaults), tokens: Lexer.lexInline(markdown, defaults) };
  };

  it('uses the raw text of a custom token that renders HTML in image alt', () => {
    assert.strictEqual(parseInline('![done :tada:](a.png) :tada:', imageEmoji), '<img src="a.png" alt="done :tada:"> <img src="tada.png">');
    assert.strictEqual(parseInline('![**:tada:** [:tada:](u)](a.png)', imageEmoji), '<img src="a.png" alt=":tada: :tada:">');
    assert.strictEqual(parseInline('![{"<&}](a.png)', braces(() => '<b></b>')), '<img src="a.png" alt="{&quot;&lt;&amp;}">');
  });

  it('recognizes HTML in an extension result in image alt', () => {
    for (const html of ['<img alt="a < b" src="x.png">', '<input value="x < y">', '<?xml version="1.0"?>', '<!DOCTYPE html>', '<![CDATA[x]]>', '<!-- x -->', '<BR>', '<br/>', '</b>']) {
      assert.strictEqual(parseInline('![{x}](a.png)', braces(() => html)), '<img src="a.png" alt="{x}">', html);
    }
  });

  it('keeps an extension result without HTML in image alt', () => {
    for (const [text, alt] of [
      ['🎉', '🎉'],
      ['', ''],
      ['a <b', 'a &lt;b'],
      ['x<a && b>y', 'x&lt;a &amp;&amp; b&gt;y'],
      ['f(x<y, z>w)', 'f(x&lt;y, z&gt;w)'],
      ['List<?>', 'List&lt;?&gt;'],
      ['List<?extends T>', 'List&lt;?extends T&gt;'],
      ['a<!b', 'a&lt;!b'],
    ]) {
      assert.strictEqual(parseInline('![{x}](a.png)', braces(() => text)), `<img src="a.png" alt="${alt}">`, text);
    }
  });

  it('keeps extension results in image alt away from escape extensions and custom text renderers', () => {
    const escape = { name: 'escape', renderer: ({ text }) => `[${text}]` };
    assert.strictEqual(parseInline('![\\* :tada:](a.png)', imageEmoji, escape), '<img src="a.png" alt="[*] :tada:">');
    assert.strictEqual(parseInline('![\\* :tada:](a.png)', emoji(() => '🎉'), escape), '<img src="a.png" alt="[*] 🎉">');

    const { parser, tokens } = setup('![done :tada:](a.png)', emoji(() => '🎉'));
    parser.textRenderer.text = ({ text }) => `${text.toUpperCase()}!`;
    assert.strictEqual(parser.parseInline(tokens), '<img src="a.png" alt="DONE !🎉">');
  });

  it('uses the parser extensions for image alt with a fresh renderer', () => {
    const { parser, tokens } = setup('![:tada:](a.png)', imageEmoji);
    assert.strictEqual(parser.parseInline(tokens, new Renderer()), '<img src="a.png" alt=":tada:">');
  });

  it('supports extension names that are object properties in image alt', () => {
    for (const name of ['toString', 'constructor', 'valueOf', 'hasOwnProperty', '__proto__', 'parser']) {
      const extension = inlineExtension(name, '{', /^\{([^}]*)\}/, () => '<b>x</b>');
      assert.strictEqual(parseInline('![a {x}](a.png)', extension), '<img src="a.png" alt="a {x}">', name);
    }
  });

  it('handles custom tokens without a renderer or raw text in image alt', (t) => {
    const render = (custom, options) => new Parser(options).parseInline([
      { type: 'image', href: 'a.png', tokens: [{ type: 'text', text: 'a ' }, custom] },
    ]);
    t.mock.method(console, 'error', () => {});
    assert.strictEqual(render({ type: 'custom', raw: '{x}' }, { silent: true, extensions: { renderers: { custom: undefined } } }), '<img src="a.png" alt="">');
    assert.strictEqual(render({ type: 'custom' }, { extensions: { renderers: { custom: () => '<b>x</b>' } } }), '<img src="a.png" alt="a ">');
  });

  it('calls extensions in image alt once and only when their token is rendered', () => {
    const rendered = [];
    const { parser, tokens } = setup('![:a: **:b:**](a.png)', emoji(({ text }) => {
      rendered.push(text);
      return '<i></i>';
    }));
    const before = structuredClone(tokens);
    assert.strictEqual(parser.parseInline(tokens), '<img src="a.png" alt=":a: :b:">');
    assert.deepStrictEqual(rendered, ['a', 'b']);
    parser.textRenderer.strong = () => 'custom';
    assert.strictEqual(parser.parseInline(tokens), '<img src="a.png" alt=":a: custom">');
    assert.deepStrictEqual(rendered, ['a', 'b', 'a']);
    assert.deepStrictEqual(tokens, before);
  });

  it('uses the raw text of custom tokens only in image alt', () => {
    const { parser, tokens } = setup('![{x} :tada:](a.png)', imageEmoji, braces(function() {
      return this.parser.parseInline([{ type: 'image', href: 'b.png', tokens: [] }]) && 'x';
    }));
    const text = () => parser.parseInline(tokens[0].tokens.slice(-1), parser.textRenderer);
    assert.strictEqual(parser.parseInline(tokens), '<img src="a.png" alt="x :tada:">');
    assert.strictEqual(text(), '<img src="tada.png">');

    const { braces: original } = parser.options.extensions.renderers;
    parser.options.extensions.renderers.braces = () => {
      throw new Error('braces failed');
    };
    assert.throws(() => parser.parseInline(tokens), /braces failed/);
    parser.options.extensions.renderers.braces = original;
    assert.strictEqual(text(), '<img src="tada.png">');
    assert.strictEqual(parser.parseInline(tokens), '<img src="a.png" alt="x :tada:">');
    assert.strictEqual(text(), '<img src="tada.png">');
  });

  it('adds no properties to parser.textRenderer when it renders an image', () => {
    for (const options of [{}, { extensions: [imageEmoji] }]) {
      const { defaults } = new Marked(options);
      const parser = new Parser(defaults);
      const keys = Object.keys(parser.textRenderer);
      parser.parseInline(Lexer.lexInline('![:tada:](a.png)', defaults));
      assert.deepStrictEqual(Object.keys(parser.textRenderer), keys);
      assert.doesNotThrow(() => new Marked().use({ renderer: parser.textRenderer }));
    }
  });

  it('does not convert a non-string extension result to check it for HTML', () => {
    let calls = 0;
    const result = {
      toString() {
        calls++;
        return 'x';
      },
    };
    assert.strictEqual(parseInline('![{x}](a.png)', braces(() => result)), '<img src="a.png" alt="x">');
    assert.strictEqual(calls, 1);
    assert.strictEqual(parseInline('![{x}](a.png)', braces(() => undefined)), '<img src="a.png" alt="">');
  });

  it('uses the raw text of custom tokens after a nested parse in image alt', () => {
    let nested, inner;
    const marked = new Marked({
      extensions: [imageEmoji, braces(() => {
        inner = nested.parseInline('![:in:](b.png)');
        return 'x';
      })],
    });
    for (const instance of [new Marked({ extensions: [imageEmoji] }), marked]) {
      nested = instance;
      inner = '';
      assert.strictEqual(marked.parseInline('![{x} :tada:](a.png)'), '<img src="a.png" alt="x :tada:">');
      assert.strictEqual(inner, '<img src="b.png" alt=":in:">');
    }
  });

  it('does not change extensions for built-in tokens in image alt', () => {
    const strong = { name: 'strong', renderer: ({ text }) => `<b>${text}</b>` };
    assert.strictEqual(parseInline('![**a** :tada:](a.png)', imageEmoji, strong), '<img src="a.png" alt="&lt;b&gt;a&lt;/b&gt; :tada:">');
  });

  it('uses the raw text of a custom token inside another custom token in image alt', () => {
    const wrapper = braces(
      function({ tokens }) {
        return this.parser.parseInline(tokens, this.parser.textRenderer);
      },
      function(text) {
        return this.lexer.inlineTokens(text);
      },
    );
    assert.strictEqual(parseInline('![{:tada:}](a.png)', imageEmoji, wrapper), '<img src="a.png" alt=":tada:">');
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
