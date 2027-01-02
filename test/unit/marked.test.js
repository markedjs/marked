import { Marked, Renderer, lexer, parseInline, getDefaults, walkTokens, defaults, setOptions } from '../../lib/marked.esm.js';
import { timeout } from './utils.js';
import assert from 'node:assert';
import { describe, it, beforeEach, mock } from 'node:test';

describe('marked unit', () => {
  let marked;
  beforeEach(() => {
    marked = new Marked();
    setOptions(getDefaults());
  });

  describe('Test paragraph token type', () => {
    it('should use the "paragraph" type on top level', () => {
      const md = 'A Paragraph.\n\n> A blockquote\n\n- list item\n';

      const tokens = lexer(md);

      assert.strictEqual(tokens[0].type, 'paragraph');
      assert.strictEqual(tokens[2].tokens[0].type, 'paragraph');
      assert.strictEqual(tokens[4].items[0].tokens[0].type, 'text');
    });
  });

  describe('rejected table paragraph continuation', () => {
    it('keeps one inline queue entry so emphasis can cross the rejected table header', () => {
      assert.strictEqual(marked.parse('*a\nb|c\n-|-|-*'), '<p><em>a\nb|c\n-|-|-</em></p>\n');
    });

    it('does not merge paragraphs separated by a blank line', () => {
      assert.strictEqual(marked.parse('a\n\nb|c\n-|-|-'), '<p>a</p>\n<p>b|c\n-|-|-</p>\n');
    });

    it('preserves custom paragraph tokenizers that emit separate paragraphs', () => {
      marked.use({
        tokenizer: {
          paragraph(src) {
            const raw = src[0];
            return { type: 'paragraph', raw, text: raw, tokens: this.lexer.inline(raw) };
          },
        },
      });
      assert.strictEqual(marked.parse('abc'), '<p>a</p>\n<p>b</p>\n<p>c</p>\n');
    });
  });

  describe('custom tokenizers and setext headings', () => {
    for (const marker of ['-', '1.']) {
      it(`keeps a tab-delimited ${marker} marker in a heading when the list tokenizer declines it`, () => {
        marked.use({
          tokenizer: {
            list(src) {
              if (src.startsWith(`${marker}\t`)) {
                return undefined;
              }
              return false;
            },
          },
        });

        assert.strictEqual(marked.parse(`- a\n  ${marker}\tx\n  b\n  ===\n`), `<ul>\n<li>a<h1>${marker}\tx\nb</h1>\n</li>\n</ul>\n`);
      });
    }

    it('preserves a heading after a custom space tokenizer splits blank lines', () => {
      marked.use({
        tokenizer: {
          space(src) {
            if (src.startsWith('\n')) {
              return { type: 'space', raw: '\n' };
            }
            return false;
          },
        },
      });

      assert.strictEqual(marked.parse('- a\n\n  b\n  ===\n'), '<ul>\n<li>a<h1>b</h1>\n</li>\n</ul>\n');
    });

    it('preserves a heading after a custom code tokenizer merges a single-line interrupt', () => {
      marked.use({
        tokenizer: {
          code(src) {
            if (src.startsWith('> q\n')) {
              return { type: 'code', raw: '> q\n', text: '> q' };
            }
            return false;
          },
        },
      });

      assert.strictEqual(marked.parse('- a\n  > q\n  b\n  ===\n'), '<ul>\n<li>a\n&gt; q<h1>b</h1>\n</li>\n</ul>\n');
    });

    it('preserves a heading after a custom def tokenizer consumes a trailing newline before a blank line', () => {
      marked.use({
        tokenizer: {
          def(src) {
            if (src.startsWith('[foo]: /url\n')) {
              return { type: 'def', raw: '[foo]: /url\n', tag: 'foo', href: '/url', title: '' };
            }
            return false;
          },
        },
      });

      assert.strictEqual(marked.parse('- a\n  [foo]: /url\n\n  b\n  ===\n'), '<ul>\n<li>a\n[foo]: /url\n<h1>b</h1>\n</li>\n</ul>\n');
    });

    it('should still match setext heading after custom html tokenizer returns undefined', () => {
      marked.use({
        tokenizer: {
          html() {
            return undefined;
          },
        },
      });
      const html = marked.parse('- a\n  <div\n  b\n  ===\n');
      assert.strictEqual(html, '<ul>\n<li>a\n&lt;div<h1>b</h1>\n</li>\n</ul>\n');
    });

    it('should still match setext heading after custom multi-line text tokenizer', () => {
      marked.use({
        tokenizer: {
          text(src) {
            const match = /^[^\n]+\n# h\n/.exec(src);
            if (match) {
              return {
                type: 'text',
                raw: match[0],
                text: match[0],
                tokens: this.lexer.inline(match[0]),
              };
            }
            return false;
          },
        },
      });
      const html = marked.parse('- a\n  x\n  # h\n  b\n  ===\n');
      assert.strictEqual(html, '<ul>\n<li>a\nx\n# h\n<h1>b</h1>\n</li>\n</ul>\n');
    });

    it('should still match setext heading after custom block tokenizer returns text token', () => {
      marked.use({
        tokenizer: {
          heading(src) {
            if (src.startsWith('# h\n')) {
              return {
                type: 'text',
                raw: '# h\n',
                text: '# h',
                tokens: this.lexer.inline('# h'),
              };
            }
            return false;
          },
        },
      });
      const html = marked.parse('- a\n  # h\n  b\n  ===\n');
      assert.strictEqual(html, '<ul>\n<li>a# h<h1>b</h1>\n</li>\n</ul>\n');
    });

    for (const [name, input, expected] of [
      [
        'pipe table delimiter',
        '- a\n  h | y\n  --- | ---\n  b\n  ===\n',
        '<ul>\n<li>a\nh | y<h1>--- | ---\nb</h1>\n</li>\n</ul>\n',
      ],
      [
        'colon table delimiter',
        '- a\n  h\n  :---\n  b\n  ===\n',
        '<ul>\n<li>a\nh<h1>:---\nb</h1>\n</li>\n</ul>\n',
      ],
    ]) {
      it(`preserves a heading when custom table tokenizer declines ${name}`, () => {
        marked.use({
          tokenizer: {
            table() {
              return undefined;
            },
          },
        });
        assert.strictEqual(marked.parse(input), expected);
      });
    }
  });

  describe('fenced code info string whitespace', () => {
    it('preserves metadata while trimming only ASCII spaces and tabs', () => {
      const token = marked.lexer('~~~ \t\u00a0js meta\u00a0 \t\nx\n~~~')[0];
      assert.strictEqual(token.type, 'code');
      assert.strictEqual(token.lang, '\u00a0js meta\u00a0');
      assert.strictEqual(marked.lexer('~~~ \tjs\\* meta \t\nx\n~~~')[0].lang, 'js* meta');
    });

    it('passes the complete info string to a custom code renderer', () => {
      let info;
      marked.use({ renderer: { code(token) { info = token.lang; return ''; } } });
      marked.parse('``` \t\u00a0js meta\u00a0 \t\nx\n```');
      assert.strictEqual(info, '\u00a0js meta\u00a0');
    });

    it('applies the renderer whitespace policy to manually supplied code tokens', () => {
      const renderer = new Renderer();
      assert.strictEqual(renderer.code({ type: 'code', raw: '', text: 'x', lang: '\u00a0js\u00a0meta' }), '<pre><code class="language-js">x\n</code></pre>\n');
    });
  });

  describe('changeDefaults', () => {
    it('should change global defaults', async() => {
      const { defaults, setOptions } = await import('../../lib/marked.esm.js');
      assert.ok(!defaults.test);
      setOptions({ test: true });
      assert.ok((await import('../../lib/marked.esm.js')).defaults.test);
    });
  });

  describe('inlineLexer', () => {
    it('should send html to renderer.html', () => {
      const renderer = new Renderer();
      mock.method(renderer, 'html');
      const md = 'HTML Image: <img alt="MY IMAGE" src="example.png" />';
      marked.parse(md, { renderer });

      assert.strictEqual(renderer.html.mock.calls[0].arguments[0].raw, '<img alt="MY IMAGE" src="example.png" />');
    });
  });

  describe('parseInline', () => {
    it('should parse inline tokens', () => {
      const md = '**strong** _em_';
      const html = parseInline(md);

      assert.strictEqual(html, '<strong>strong</strong> <em>em</em>');
    });

    it('should not parse block tokens', () => {
      const md = '# header\n\n_em_';
      const html = parseInline(md);

      assert.strictEqual(html, '# header\n\n<em>em</em>');
    });

    for (const [name, lineEnding] of [['LF', '\n'], ['CRLF', '\r\n'], ['CR', '\r']]) {
      it(`should recognize a hard line break with ${name}`, () => {
        assert.strictEqual(parseInline(`one  ${lineEnding}two`), 'one<br>two');
      });

      it(`should recognize a line break with ${name} and breaks enabled`, () => {
        assert.strictEqual(parseInline(`one${lineEnding}two`, { breaks: true }), 'one<br>two');
      });

      it(`should normalize ${name} to a space inside a code span`, () => {
        assert.strictEqual(parseInline('`one' + lineEnding + 'two`'), '<code>one two</code>');
      });
    }
  });

  describe('link in link text', () => {
    // the spec fixtures cover the nesting itself, but the differ they run through
    // normalizes entities, so this one needs an exact-string assertion
    it('should still escape text before a raw block opener in a rejected link', () => {
      // the rejected link text is tokenized once and thrown away; that pass must
      // not leave `inRawBlock` set, or the re-scan emits this text unescaped
      assert.strictEqual(
        marked.parse('[a & b <pre> [x](/uri)](/uri)').trim(),
        '<p>[a &amp; b <pre> <a href="/uri">x</a>](/uri)</p>',
      );
    });
  });

  describe('nested inline tokenizers', () => {
    const mention = {
      name: 'mention',
      level: 'inline',
      start(src) { return src.indexOf('@'); },
      tokenizer(src) {
        const match = /^@(alice|bob|plain)\b/.exec(src);
        if (match) {
          const text = match[1] === 'plain' ? 'plain' : `[${match[1]}](/users/${match[1]})`;
          return { type: 'mention', raw: match[0], tokens: this.lexer.inlineTokens(text) };
        }
      },
      renderer(token) { return this.parser.parseInline(token.tokens); },
    };

    const cases = [
      ['a generated link without a closing parenthesis in the input', '@alice', '<a href="/users/alice">alice</a>'],
      ['a generated link when the input contains a closing parenthesis', '@alice)', '<a href="/users/alice">alice</a>)'],
      ['a generated link inside emphasis', '*Hello @alice*', '<em>Hello <a href="/users/alice">alice</a></em>'],
      ['multiple generated links', '@alice and @bob', '<a href="/users/alice">alice</a> and <a href="/users/bob">bob</a>'],
      ['the outer link after a child without a closing parenthesis', '@plain [outside](/outer)', 'plain <a href="/outer">outside</a>'],
    ];

    for (const [name, input, expected] of cases) {
      it(`should parse ${name}`, () => {
        marked.use({ extensions: [mention] });
        assert.strictEqual(marked.parseInline(input), expected);
      });
    }

    it('should parse a generated link in a block', () => {
      marked.use({ extensions: [mention] });
      assert.strictEqual(marked.parse('@alice'), '<p><a href="/users/alice">alice</a></p>\n');
    });

    it('should parse generated links from an overridden tokenizer', () => {
      marked.use({
        tokenizer: {
          emStrong(src) {
            if (src.startsWith('@')) {
              const text = '[inner](/inside)';
              return { type: 'strong', raw: '@', text, tokens: this.lexer.inlineTokens(text) };
            }
            return false;
          },
        },
      });
      assert.strictEqual(marked.parseInline('@'), '<strong><a href="/inside">inner</a></strong>');
    });
  });

  describe('use extension', () => {
    for (const [method, type] of [['emStrong', 'em'], ['del', 'del']]) {
      it(`should let a custom ${method} tokenizer match delimiters without a closer`, () => {
        marked.use({
          tokenizer: {
            [method](src) {
              const match = /^[*_~] ?(\d+)/.exec(src);
              if (!match) return false;
              return { type, raw: match[0], text: match[1], tokens: this.lexer.inlineTokens(match[1]) };
            },
          },
        });

        assert.strictEqual(
          marked.parseInline('Price 5 * 3, room _2, about ~5 km'),
          `Price 5 <${type}>3</${type}>, room <${type}>2</${type}>, about <${type}>5</${type}> km`,
        );
        assert.strictEqual(marked.parseInline('Price 5 ** 3'), `Price 5 *<${type}>3</${type}>`);
        assert.strictEqual(marked.parseInline('*em* and ~~del~~'), '<em>em</em> and <del>del</del>');
      });
    }

    for (const method of ['escape', 'tag', 'link', 'reflink', 'codespan', 'br', 'autolink', 'url', 'inlineText']) {
      it(`should let a custom ${method} tokenizer match inside an unmatched run`, () => {
        marked.use({
          tokenizer: {
            [method](src) {
              if (!src.startsWith('*3')) return false;
              return { type: 'text', raw: '*3', text: 'times three' };
            },
          },
        });

        assert.strictEqual(marked.parseInline('5 *3'), '5 times three');
        assert.strictEqual(marked.parseInline('5 **3'), '5 *times three');
      });
    }

    it('should skip opener matching when inline overrides fall back without a possible closer', (t) => {
      const { emStrongLDelim, delLDelim } = marked.Lexer.rules.inline.gfm;
      const emphasis = t.mock.method(emStrongLDelim, 'exec');
      const deletion = t.mock.method(delLDelim, 'exec');
      marked.use({
        tokenizer: {
          emStrong() { return false; },
          del() { return false; },
        },
      });

      assert.strictEqual(marked.parseInline('*one _two ~three'), '*one _two ~three');
      assert.strictEqual(emphasis.mock.callCount(), 0);
      assert.strictEqual(deletion.mock.callCount(), 0);
    });

    it('should allow an inline extension to start partway through an unmatched run', () => {
      marked.use({
        extensions: [{
          name: 'approx',
          level: 'inline',
          start(src) {
            return src.search(/~\d/);
          },
          tokenizer(src) {
            const match = /^~(\d+)/.exec(src);
            if (match) return { type: 'approx', raw: match[0], text: match[1] };
          },
          renderer(token) {
            return '<approx>' + token.text + '</approx>';
          },
        }],
      });

      assert.strictEqual(marked.parseInline('About ~~5 km'), 'About ~<approx>5</approx> km');
    });

    it('should let an inline extension start inside a delimiter run with a closer ahead', () => {
      // `****a*` does not hit the no-closer fast path because the trailing `*`
      // can close, so it exercises the surplus-delimiter branch. Collapsing the
      // leading `*`s in one step must not skip an extension that starts partway
      // through the run.
      marked.use({
        extensions: [{
          name: 'starpair',
          level: 'inline',
          start(src) { return src.indexOf('**a'); },
          tokenizer(src) {
            const match = /^\*\*a/.exec(src);
            if (match) {
              return { type: 'starpair', raw: '**a', text: 'a' };
            }
          },
          renderer(token) { return `<X>${token.text}</X>`; },
        }],
      });
      assert.strictEqual(marked.parseInline('****a*'), '**<X>a</X>*');
    });

    it('should honor a custom emStrong tokenizer on a delimiter run with a closer ahead', () => {
      marked.use({
        tokenizer: {
          emStrong(src) {
            const match = /^\*\*\*\*/.exec(src);
            if (match) {
              return { type: 'text', raw: '****', text: 'QUAD' };
            }
            return false;
          },
        },
      });
      // Without the override the default output is `***<em>a</em>`; the override
      // must see the leading run instead of having it consumed as literal text.
      assert.strictEqual(marked.parseInline('****a*'), 'QUADa*');
    });

    it('should use custom block tokenizer + renderer extensions', () => {
      const underline = {
        name: 'underline',
        level: 'block',
        tokenizer(src) {
          const rule = /^:([^\n]*)(?:\n|$)/;
          const match = rule.exec(src);
          if (match) {
            return {
              type: 'underline',
              raw: match[0], // This is the text that you want your token to consume from the source
              text: match[1].trim(), // You can add additional properties to your tokens to pass along to the renderer
            };
          }
        },
        renderer(token) {
          return `<u>${token.text}</u>\n`;
        },
      };
      marked.use({ extensions: [underline] });
      let html = marked.parse('Not Underlined\n:Underlined\nNot Underlined');
      assert.strictEqual(html, '<p>Not Underlined\n:Underlined\nNot Underlined</p>\n');

      html = marked.parse('Not Underlined\n\n:Underlined\n\nNot Underlined');
      assert.strictEqual(html, '<p>Not Underlined</p>\n<u>Underlined</u>\n<p>Not Underlined</p>\n');
    });

    it('should keep a tight list item tight after a block extension lexes its own content', () => {
      const note = {
        name: 'note',
        level: 'block',
        tokenizer(src) {
          const match = /^:::\n([^\n]*)\n:::(?:\n|$)/.exec(src);
          if (match) {
            return {
              type: 'note',
              raw: match[0],
              tokens: this.lexer.blockTokens(match[1], []),
            };
          }
        },
        renderer(token) {
          return `<div>${this.parser.parse(token.tokens)}</div>\n`;
        },
      };
      marked.use({ extensions: [note] });
      const html = marked.parse('- a\n  :::\n  b\n  :::\n  c\n- d');
      assert.strictEqual(html, '<ul>\n<li>a<div>b</div>\nc</li>\n<li>d</li>\n</ul>\n');
    });

    it('should interrupt paragraphs if using "start" property', () => {
      const underline = {
        extensions: [{
          name: 'underline',
          level: 'block',
          start(src) { return src.indexOf(':'); },
          tokenizer(src) {
            const rule = /^:([^\n]*):(?:\n|$)/;
            const match = rule.exec(src);
            if (match) {
              return {
                type: 'underline',
                raw: match[0], // This is the text that you want your token to consume from the source
                text: match[1].trim(), // You can add additional properties to your tokens to pass along to the renderer
              };
            }
          },
          renderer(token) {
            return `<u>${token.text}</u>\n`;
          },
        }],
      };
      marked.use(underline);
      const html = marked.parse('Not Underlined A\n:Underlined B:\nNot Underlined C\n:Not Underlined D');
      assert.strictEqual(html, '<p>Not Underlined A</p>\n<u>Underlined B</u>\n<p>Not Underlined C\n:Not Underlined D</p>\n');
    });

    it('should not return list if no items', () => {
      const noHr = {
        tokenizer: {
          hr() {
            return undefined;
          },
        },
      };
      marked.use(noHr);
      const markdown = '- - -';
      const html = marked.parse(markdown);
      assert.strictEqual(html, '<p>- - -</p>\n');
    });

    it('should use custom inline tokenizer + renderer extensions', () => {
      const underline = {
        name: 'underline',
        level: 'inline',
        start(src) { return src.indexOf('='); },
        tokenizer(src) {
          const rule = /^=([^=]+)=/;
          const match = rule.exec(src);
          if (match) {
            return {
              type: 'underline',
              raw: match[0], // This is the text that you want your token to consume from the source
              text: match[1].trim(), // You can add additional properties to your tokens to pass along to the renderer
            };
          }
        },
        renderer(token) {
          return `<u>${token.text}</u>`;
        },
      };
      marked.use({ extensions: [underline] });
      const html = marked.parse('Not Underlined =Underlined= Not Underlined');
      assert.strictEqual(html, '<p>Not Underlined <u>Underlined</u> Not Underlined</p>\n');
    });

    it('should ignore em termination characters when emStrongMask hook is in place', () => {
      const underline = {
        name: 'underline',
        level: 'inline',
        start(src) { return src.indexOf('='); },
        tokenizer(src) {
          const rule = /^=([^=]+)=/;
          const match = rule.exec(src);
          if (match) {
            return {
              type: 'underline',
              raw: match[0], // This is the text that you want your token to consume from the source
              text: match[1].trim(), // You can add additional properties to your tokens to pass along to the renderer
            };
          }
        },
        renderer(token) {
          return `<u>${token.text}</u>`;
        },
      };
      marked.use({
        hooks: {
          // Underline takes priority over emphasis in this example, to mask emphasis markers inside underline tags
          emStrongMask: (src) => src.replace(/=([^=]+)=/g, (match) => `[${'a'.repeat(match.length - 2)}]`),
        },
        extensions: [underline],
      });
      const html = marked.parse('*Not Underlined =Underlined* with *asterisk= Not Underlined*');
      assert.strictEqual(html, '<p><em>Not Underlined <u>Underlined* with *asterisk</u> Not Underlined</em></p>\n');
    });

    it('should combine multiple emStrongMask hooks', () => {
      const maskEqualSign = (src) => src.replace(/=([^=]+)=/g, (match) => `[${'a'.repeat(match.length - 2)}]`);
      const maskDollarSign = (src) => src.replace(/\$([^$]+)\$/g, (match) => `[${'b'.repeat(match.length - 2)}]`);
      marked.use({ hooks: { emStrongMask: maskEqualSign } });
      marked.use({ hooks: { emStrongMask: maskDollarSign } });
      const html = marked.parse('*Before $dollar * dollar$ =equal * equal= after*');
      assert.strictEqual(html, '<p><em>Before $dollar * dollar$ =equal * equal= after</em></p>\n');
    });

    for (const method of ['emStrong', 'del']) {
      it(`should pass the masked source to a custom ${method} tokenizer without delimiters`, () => {
        const maskedSources = [];
        marked.use({
          tokenizer: {
            [method](src, maskedSrc) {
              maskedSources.push(maskedSrc);
              return false;
            },
          },
        });
        marked.parseInline('a `b` [c](d) e');
        assert.strictEqual(maskedSources[0], 'a [a] [aaaa] e');
      });
    }

    it('should handle interacting block and inline extensions', () => {
      const descriptionlist = {
        name: 'descriptionList',
        level: 'block',
        start(src) {
          const match = src.match(/:[^:\n]/);
          if (match) {
            return match.index;
          }
        },
        tokenizer(src, tokens) {
          const rule = /^(?::[^:\n]+:[^:\n]*(?:\n|$))+/;
          const match = rule.exec(src);
          if (match) {
            const token = {
              type: 'descriptionList',
              raw: match[0], // This is the text that you want your token to consume from the source
              text: match[0].trim(), // You can add additional properties to your tokens to pass along to the renderer
              tokens: [],
            };
            this.lexer.inlineTokens(token.text, token.tokens);
            return token;
          }
        },
        renderer(token) {
          return `<dl>${this.parser.parseInline(token.tokens)}\n</dl>`;
        },
      };

      const description = {
        name: 'description',
        level: 'inline',
        start(src) { return src.indexOf(':'); },
        tokenizer(src, tokens) {
          const rule = /^:([^:\n]+):([^:\n]*)(?:\n|$)/;
          const match = rule.exec(src);
          if (match) {
            const token = {
              type: 'description',
              raw: match[0],
              dt: [],
              dd: [],
            };
            this.lexer.inline(match[1].trim(), token.dt);
            this.lexer.inline(match[2].trim(), token.dd);
            return token;
          }
        },
        renderer(token) {
          return `\n<dt>${this.parser.parseInline(token.dt)}</dt><dd>${this.parser.parseInline(token.dd)}</dd>`;
        },
      };
      marked.use({ extensions: [descriptionlist, description] });
      const html = marked.parse('A Description List with One Description:\n'
                      + ':   Topic 1   :  Description 1\n'
                      + ': **Topic 2** : *Description 2*');
      assert.strictEqual(html, '<p>A Description List with One Description:</p>\n'
                           + '<dl>'
                           + '\n<dt>Topic 1</dt><dd>Description 1</dd>'
                           + '\n<dt><strong>Topic 2</strong></dt><dd><em>Description 2</em></dd>'
                           + '\n</dl>');
    });

    it('should allow other options mixed into the extension', () => {
      const extension = {
        name: 'underline',
        level: 'block',
        start(src) { return src.indexOf(':'); },
        tokenizer(src) {
          const rule = /^:([^\n]*):(?:\n|$)/;
          const match = rule.exec(src);
          if (match) {
            return {
              type: 'underline',
              raw: match[0], // This is the text that you want your token to consume from the source
              text: match[1].trim(), // You can add additional properties to your tokens to pass along to the renderer
            };
          }
        },
        renderer(token) {
          return `<u>${token.text}</u>\n`;
        },
      };
      marked.use({ silent: true, extensions: [extension] });
      const html = marked.parse(':test:\ntest\n<div></div>');
      assert.strictEqual(html, '<u>test</u>\n<p>test</p>\n<div></div>');
    });

    it('should handle renderers that return false', () => {
      const extension = {
        name: 'test',
        level: 'block',
        tokenizer(src) {
          const rule = /^:([^\n]*):(?:\n|$)/;
          const match = rule.exec(src);
          if (match) {
            return {
              type: 'test',
              raw: match[0], // This is the text that you want your token to consume from the source
              text: match[1].trim(), // You can add additional properties to your tokens to pass along to the renderer
            };
          }
        },
        renderer(token) {
          if (token.text === 'test') {
            return 'test';
          }
          return false;
        },
      };
      const fallbackRenderer = {
        name: 'test',
        level: 'block',
        renderer(token) {
          if (token.text === 'Test') {
            return 'fallback';
          }
          return false;
        },
      };
      marked.use({ extensions: [fallbackRenderer, extension] });
      const html = marked.parse(':Test:\n\n:test:\n\n:none:');
      assert.strictEqual(html, 'fallbacktest');
    });

    it('should keep zero from both block and inline extension renderers', () => {
      const extension = level => ({
        name: level + 'Count',
        level,
        tokenizer(src) {
          if (src.startsWith(':count:')) {
            return { type: level + 'Count', raw: ':count:' };
          }
        },
        renderer() {
          return 0;
        },
      });
      marked.use({ extensions: [extension('block'), extension('inline')] });

      assert.strictEqual(marked.parse(':count:'), '0');
      assert.strictEqual(marked.parseInline(':count:'), '0');
    });

    it('should fall back when tokenizers return false', () => {
      const extension = {
        name: 'test',
        level: 'block',
        tokenizer(src) {
          const rule = /^:([^\n]*):(?:\n|$)/;
          const match = rule.exec(src);
          if (match) {
            return {
              type: 'test',
              raw: match[0], // This is the text that you want your token to consume from the source
              text: match[1].trim(), // You can add additional properties to your tokens to pass along to the renderer
            };
          }
          return false;
        },
        renderer(token) {
          return token.text;
        },
      };
      const extension2 = {
        name: 'test',
        level: 'block',
        tokenizer(src) {
          const rule = /^:([^\n]*):(?:\n|$)/;
          const match = rule.exec(src);
          if (match) {
            if (match[1].match(/^[A-Z]/)) {
              return {
                type: 'test',
                raw: match[0],
                text: match[1].trim().toUpperCase(),
              };
            }
          }
          return false;
        },
      };
      marked.use({ extensions: [extension, extension2] });
      const html = marked.parse(':Test:\n\n:test:');
      assert.strictEqual(html, 'TESTtest');
    });

    it('should override original tokenizer/renderer with same name, but fall back if returns false', () => {
      const extension = {
        extensions: [{
          name: 'heading',
          level: 'block',
          tokenizer(src) {
            return false; // fall back to default `heading` tokenizer
          },
          renderer(token) {
            return '<h' + token.depth + '>' + token.text + ' RENDERER EXTENSION</h' + token.depth + '>\n';
          },
        },
        {
          name: 'code',
          level: 'block',
          tokenizer(src) {
            const rule = /^:([^\n]*):(?:\n|$)/;
            const match = rule.exec(src);
            if (match) {
              return {
                type: 'code',
                raw: match[0],
                text: match[1].trim() + ' TOKENIZER EXTENSION',
              };
            }
          },
          renderer(token) {
            return false; // fall back to default `code` renderer
          },
        }],
      };
      marked.use(extension);
      const html = marked.parse('# extension1\n:extension2:');
      assert.strictEqual(html, '<h1>extension1 RENDERER EXTENSION</h1>\n<pre><code>extension2 TOKENIZER EXTENSION\n</code></pre>\n');
    });

    it('should fall back to the default checkbox renderer if the extension returns false', () => {
      marked.use({
        extensions: [{
          name: 'checkbox',
          renderer(token) {
            return token.checked ? false : '<span class="todo"></span> ';
          },
        }],
      });
      const html = marked.parse('- [x] one\n- [ ] two\n');
      assert.strictEqual(html, '<ul>\n<li><input checked="" disabled="" type="checkbox"> one</li>\n<li><span class="todo"></span> two</li>\n</ul>\n');
    });

    it('should fall back to the default checkbox renderer in a loose list if the extension returns false', () => {
      marked.use({
        extensions: [{
          name: 'checkbox',
          renderer() {
            return false;
          },
        }],
      });
      const html = marked.parse('- [x] one\n\n- [ ] two\n');
      assert.strictEqual(html, '<ul>\n<li><p><input checked="" disabled="" type="checkbox"> one</p>\n</li>\n<li><p><input disabled="" type="checkbox"> two</p>\n</li>\n</ul>\n');
    });

    describe('extension names matching Object.prototype properties', () => {
      for (const level of ['block', 'inline']) {
        for (const name of ['constructor', 'toString', '__proto__', 'custom']) {
          it(`should render and walk ${level} extension ${name}`, () => {
            const seen = [];
            marked.use({
              extensions: [{
                name,
                level,
                tokenizer(src) {
                  return {
                    type: name,
                    raw: src,
                    tokens: [{ type: 'text', raw: 'child', text: 'child' }],
                  };
                },
                renderer(token) {
                  return this.parser.parseInline(token.tokens);
                },
              }],
              walkTokens(token) {
                seen.push(token.type);
              },
            });

            const html = level === 'block' ? marked.parse('example') : marked.parseInline('example');
            assert.strictEqual(html, 'child');
            assert.deepStrictEqual(seen, [name, 'text']);
          });
        }

        for (const name of ['constructor', 'toString', '__proto__']) {
          it(`should not fall back to an inherited ${level} renderer for ${name}`, () => {
            marked.use({
              extensions: [{
                name,
                level,
                tokenizer(src) {
                  return { type: name, raw: src };
                },
                renderer() {
                  return false;
                },
              }],
            });

            const html = level === 'block' ? marked.parse('example') : marked.parseInline('example');
            assert.strictEqual(html, '');
          });
        }
      }

      it('should fall back to a registered __proto__ renderer', () => {
        marked.use({
          extensions: [{
            name: '__proto__',
            level: 'block',
            tokenizer(src) {
              return { type: '__proto__', raw: src };
            },
            renderer() {
              return 'previous';
            },
          }],
        });
        marked.use({ extensions: [{ name: '__proto__', renderer: () => false }] });
        assert.strictEqual(marked.parse('example'), 'previous');
      });

      it('should normalize plain extensions maps before registering Object.prototype names', () => {
        const instance = new Marked();
        instance.setOptions({
          extensions: {
            renderers: {
              existing() {
                return 'previous';
              },
            },
            childTokens: {
              existing: ['items'],
            },
          },
        });

        instance.use({
          extensions: [
            {
              name: 'toString',
              renderer() {
                return false;
              },
            },
            {
              name: '__proto__',
              renderer() {
                return 'custom-proto';
              },
              childTokens: ['items'],
            },
            {
              name: 'existing',
              renderer() {
                return false;
              },
            },
          ],
        });

        assert.strictEqual(instance.parser([{ type: 'toString', raw: 'x' }]), '');
        assert.strictEqual(instance.parser([{ type: '__proto__', raw: 'x' }]), 'custom-proto');
        assert.strictEqual(instance.parser([{ type: 'existing', raw: 'x' }]), 'previous');
        assert.strictEqual(Object.getPrototypeOf(instance.defaults.extensions.renderers), null);
        assert.strictEqual(Object.getPrototypeOf(instance.defaults.extensions.childTokens), null);

        const seen = [];
        instance.walkTokens([
          { type: '__proto__', raw: 'x', items: [{ type: 'text', raw: 'a', text: 'a' }] },
          { type: 'existing', raw: 'y', items: [{ type: 'text', raw: 'b', text: 'b' }] },
        ], (token) => {
          seen.push(token.type);
        });
        assert.deepStrictEqual(seen, ['__proto__', 'text', 'existing', 'text']);
      });

      it('should not mutate frozen, sealed, getter, or caller extensions containers in use()', () => {
        const frozenExt = Object.freeze({ renderers: {}, childTokens: {} });
        const frozenInstance = new Marked();
        frozenInstance.setOptions({ extensions: frozenExt });
        frozenInstance.use({ extensions: [{ name: 'custom', renderer: () => 'ok' }] });
        assert.strictEqual(frozenInstance.parser([{ type: 'custom', raw: 'x' }]), 'ok');
        assert.strictEqual(Object.getPrototypeOf(frozenExt.renderers), Object.prototype);

        const sealedExt = Object.seal({ renderers: {} });
        const sealedInstance = new Marked();
        sealedInstance.setOptions({ extensions: sealedExt });
        sealedInstance.use({ extensions: [{ name: 'custom', renderer: () => 'sealed-ok' }] });
        assert.strictEqual(sealedInstance.parser([{ type: 'custom', raw: 'x' }]), 'sealed-ok');

        const getterExt = {
          get renderers() {
            return {};
          },
          childTokens: {},
        };
        const getterInstance = new Marked();
        getterInstance.setOptions({ extensions: getterExt });
        getterInstance.use({ extensions: [{ name: 'custom', renderer: () => 'getter-ok' }] });
        assert.strictEqual(getterInstance.parser([{ type: 'custom', raw: 'x' }]), 'getter-ok');

        const callerRenderers = {};
        const callerChildTokens = {};
        const callerExt = { renderers: callerRenderers, childTokens: callerChildTokens };
        const failingInstance = new Marked();
        failingInstance.setOptions({ extensions: callerExt });
        assert.throws(() => {
          failingInstance.use({ extensions: [{ name: '' }] });
        }, new Error('extension name required'));
        assert.strictEqual(callerExt.renderers, callerRenderers);
        assert.strictEqual(callerExt.childTokens, callerChildTokens);
        assert.strictEqual(Object.getPrototypeOf(callerExt.renderers), Object.prototype);
        assert.strictEqual(Object.getPrototypeOf(callerExt.childTokens), Object.prototype);
      });

      it('should preserve non-enumerable own entries and lazy getters when normalizing extensions maps', () => {
        let unusedGetterCalls = 0;
        const renderers = {};
        Object.defineProperty(renderers, 'existing', { value: () => 'previous' });
        Object.defineProperty(renderers, '__proto__', { value: () => 'proto-renderer' });
        Object.defineProperty(renderers, 'lazy', {
          enumerable: true,
          get() {
            unusedGetterCalls++;
            return () => 'lazy-ok';
          },
        });

        const childTokens = {};
        Object.defineProperty(childTokens, 'existing', { value: ['items'] });
        Object.defineProperty(childTokens, '__proto__', { value: ['items'] });

        const instance = new Marked();
        instance.setOptions({ extensions: { renderers, childTokens } });
        instance.use({
          extensions: [{
            name: 'toString',
            renderer() {
              return false;
            },
          }],
        });

        assert.strictEqual(unusedGetterCalls, 0);
        assert.strictEqual(instance.parser([{ type: 'toString', raw: 'x' }]), '');
        assert.strictEqual(instance.parser([{ type: 'existing', raw: 'x' }]), 'previous');
        assert.strictEqual(instance.parser([{ type: '__proto__', raw: 'x' }]), 'proto-renderer');
        assert.strictEqual(instance.parser([{ type: 'lazy', raw: 'x' }]), 'lazy-ok');
        assert.ok(unusedGetterCalls > 0);

        const seen = [];
        instance.walkTokens([
          { type: 'existing', raw: 'a', items: [{ type: 'text', raw: '1', text: '1' }] },
          { type: '__proto__', raw: 'b', items: [{ type: 'text', raw: '2', text: '2' }] },
        ], (token) => {
          seen.push(token.type);
        });
        assert.deepStrictEqual(seen, ['existing', 'text', '__proto__', 'text']);
      });

      for (const prop of ['constructor', 'toString', 'valueOf', 'hasOwnProperty']) {
        it(`should reject Object.prototype property '${prop}' in renderer, tokenizer, and hooks`, () => {
          assert.throws(() => {
            marked.use({ renderer: { [prop]: () => 'x' } });
          }, new Error(`renderer '${prop}' does not exist`));

          assert.throws(() => {
            marked.use({ tokenizer: { [prop]: () => undefined } });
          }, new Error(`tokenizer '${prop}' does not exist`));

          assert.throws(() => {
            marked.use({ hooks: { [prop]: (val) => val } });
          }, new Error(`hook '${prop}' does not exist`));
        });
      }
    });

    it('should walk only specified child tokens', () => {
      const walkableDescription = {
        extensions: [{
          name: 'walkableDescription',
          level: 'inline',
          start(src) { return src.indexOf(':'); },
          tokenizer(src, tokens) {
            const rule = /^:([^:\n]+):([^:\n]*)(?:\n|$)/;
            const match = rule.exec(src);
            if (match) {
              const token = {
                type: 'walkableDescription',
                raw: match[0],
                dt: this.lexer.inline(match[1].trim()),
                dd: [],
                tokens: [],
              };
              this.lexer.inline(match[2].trim(), token.dd);
              this.lexer.inline('unwalked', token.tokens);
              return token;
            }
          },
          renderer(token) {
            return `\n<dt>${this.parser.parseInline(token.dt)} - ${this.parser.parseInline(token.tokens)}</dt><dd>${this.parser.parseInline(token.dd)}</dd>`;
          },
          childTokens: ['dd', 'dt'],
        }],
        walkTokens(token) {
          if (token.type === 'text') {
            token.text += ' walked';
          }
        },
      };
      marked.use(walkableDescription);
      const html = marked.parse(':   Topic 1   :  Description 1\n'
                      + ': **Topic 2** : *Description 2*');
      assert.strictEqual(html, '<p>\n<dt>Topic 1 walked - unwalked</dt><dd>Description 1 walked</dd>'
                    + '\n<dt><strong>Topic 2 walked</strong> - unwalked</dt><dd><em>Description 2 walked</em></dd></p>\n');
    });

    it('should walk child token arrays', () => {
      const walkableDescription = {
        extensions: [{
          name: 'walkableDescription',
          level: 'inline',
          start(src) { return src.indexOf(':'); },
          tokenizer(src, tokens) {
            const rule = /^:([^:\n]+):([^:\n]*)(?:\n|$)/;
            const match = rule.exec(src);
            if (match) {
              const token = {
                type: 'walkableDescription',
                raw: match[0],
                dt: [this.lexer.inline(match[1].trim())],
                dd: [[this.lexer.inline(match[2].trim())]],
              };
              return token;
            }
          },
          renderer(token) {
            return `\n<dt>${this.parser.parseInline(token.dt[0])}</dt><dd>${this.parser.parseInline(token.dd[0][0])}</dd>`;
          },
          childTokens: ['dd', 'dt'],
        }],
        walkTokens(token) {
          if (token.type === 'text') {
            token.text += ' walked';
          }
        },
      };
      marked.use(walkableDescription);
      const html = marked.parse(':   Topic 1   :  Description 1\n'
                      + ': **Topic 2** : *Description 2*');
      assert.strictEqual(html, '<p>\n<dt>Topic 1 walked</dt><dd>Description 1 walked</dd>'
                    + '\n<dt><strong>Topic 2 walked</strong></dt><dd><em>Description 2 walked</em></dd></p>\n');
    });

    describe('multiple extensions', () => {
      function createExtension(name) {
        return {
          extensions: [{
            name: `block-${name}`,
            level: 'block',
            start(src) { return src.indexOf('::'); },
            tokenizer(src, tokens) {
              if (src.startsWith(`::${name}\n`)) {
                const text = `:${name}`;
                const token = {
                  type: `block-${name}`,
                  raw: `::${name}\n`,
                  text,
                  tokens: [],
                };
                this.lexer.inline(token.text, token.tokens);
                return token;
              }
            },
            renderer(token) {
              return `<${token.type}>${this.parser.parseInline(token.tokens)}</${token.type}>\n`;
            },
          }, {
            name: `inline-${name}`,
            level: 'inline',
            start(src) { return src.indexOf(':'); },
            tokenizer(src, tokens) {
              if (src.startsWith(`:${name}`)) {
                return {
                  type: `inline-${name}`,
                  raw: `:${name}`,
                  text: `used ${name}`,
                };
              }
            },
            renderer(token) {
              return token.text;
            },
          }],
          tokenizer: {
            heading(src) {
              if (src.startsWith(`# ${name}`)) {
                const token = {
                  type: 'heading',
                  raw: `# ${name}`,
                  text: `used ${name}`,
                  depth: 1,
                  tokens: [],
                };
                this.lexer.inline(token.text, token.tokens);
                return token;
              }
              return false;
            },
          },
          useNewRenderer: true,
          renderer: {
            heading({ text, depth }) {
              if (text === name) {
                return `<h${depth}>${text}</h${depth}>\n`;
              }
              return false;
            },
          },
          walkTokens(token) {
            if (token.text === `used ${name}`) {
              token.text += ' walked';
            }
          },
        };
      }

      function createFalseExtension(name) {
        return {
          extensions: [{
            name: `block-${name}`,
            level: 'block',
            start(src) { return src.indexOf('::'); },
            tokenizer(src, tokens) {
              return false;
            },
            renderer(token) {
              return false;
            },
          }, {
            name: `inline-${name}`,
            level: 'inline',
            start(src) { return src.indexOf(':'); },
            tokenizer(src, tokens) {
              return false;
            },
            renderer(token) {
              return false;
            },
          }],
        };
      }

      function runTest() {
        const html = marked.parse(`
::extension1
::extension2

:extension1
:extension2

# extension1

# extension2

# no extension
`);

        assert.strictEqual(`\n${html}\n`.replace(/\n+/g, '\n'), `
<block-extension1>used extension1 walked</block-extension1>
<block-extension2>used extension2 walked</block-extension2>
<p>used extension1 walked
used extension2 walked</p>
<h1>used extension1 walked</h1>
<h1>used extension2 walked</h1>
<h1>no extension</h1>
`);
      }

      it('should merge extensions when calling marked.use multiple times', () => {
        marked.use(createExtension('extension1'));
        marked.use(createExtension('extension2'));

        runTest();
      });

      it('should merge extensions when calling marked.use with multiple extensions', () => {
        marked.use(
          createExtension('extension1'),
          createExtension('extension2'),
        );

        runTest();
      });

      it('should fall back to any extensions with the same name if the first returns false', () => {
        marked.use(
          createExtension('extension1'),
          createExtension('extension2'),
          createFalseExtension('extension1'),
          createFalseExtension('extension2'),
        );

        runTest();
      });

      it('should merge extensions correctly', () => {
        marked.use(
          {},
          { tokenizer: {} },
          { renderer: {} },
          { walkTokens: () => {} },
          { extensions: [] },
        );

        // should not throw
        marked.parse('# test');
      });
    });

    it('should be async if any extension in use args is async', () => {
      marked.use(
        { async: true },
        { async: false },
      );

      assert.ok(marked.defaults.async);
    });

    it('should be async if any extension in use is async', () => {
      marked.use({ async: true });
      marked.use({ async: false });

      assert.ok(marked.defaults.async);
    });

    it('should reset async with setOptions', () => {
      marked.use({ async: true });
      setOptions({ async: false });

      assert.ok(!defaults.async);
    });

    it('should return Promise if async', () => {
      assert.ok(marked.parse('test', { async: true }) instanceof Promise);
    });

    it('should return string if not async', () => {
      assert.strictEqual(typeof marked.parse('test', { async: false }), 'string');
    });

    it('should throw an error if async is set by extension', () => {
      marked.use({ async: true });

      assert.throws(() => marked.parse('test', { async: false }));
    });

    it('should ignore em termination characters when emStrongMask hook is in place in an async context', async() => {
      const underline = {
        name: 'underline',
        level: 'inline',
        start(src) { return src.indexOf('='); },
        tokenizer(src) {
          const rule = /^=([^=]+)=/;
          const match = rule.exec(src);
          if (match) {
            return {
              type: 'underline',
              raw: match[0], // This is the text that you want your token to consume from the source
              text: match[1].trim(), // You can add additional properties to your tokens to pass along to the renderer
            };
          }
        },
        renderer(token) {
          return `<u>${token.text}</u>`;
        },
      };
      marked.use({
        hooks: {
          // Underline takes priority over emphasis in this example, to mask emphasis markers inside underline tags
          emStrongMask: (src) => src.replace(/=([^=]+)=/g, (match) => `[${'a'.repeat(match.length - 2)}]`),
        },
        extensions: [underline],
        async: true,
      });
      const html = await marked.parse('*Not Underlined =Underlined* with *asterisk= Not Underlined*');
      assert.strictEqual(html, '<p><em>Not Underlined <u>Underlined* with *asterisk</u> Not Underlined</em></p>\n');
    });

    it('should allow deleting/editing tokens', () => {
      const styleTags = {
        extensions: [{
          name: 'inlineStyleTag',
          level: 'inline',
          start(src) {
            const match = src.match(/ *{[^\{]/);
            if (match) {
              return match.index;
            }
          },
          tokenizer(src, tokens) {
            const rule = /^ *{([^\{\}\n]+)}$/;
            const match = rule.exec(src);
            if (match) {
              return {
                type: 'inlineStyleTag',
                raw: match[0], // This is the text that you want your token to consume from the source
                text: match[1],
              };
            }
          },
        },
        {
          name: 'styled',
          renderer(token) {
            token.type = token.originalType;
            const text = this.parser.parse([token]);
            const openingTag = /(<[^\s<>]+)([^\n<>]*>.*)/s.exec(text);
            if (openingTag) {
              return `${openingTag[1]} ${token.style}${openingTag[2]}`;
            }
            return text;
          },
        }],
        walkTokens(token) {
          if (token.tokens) {
            const finalChildToken = token.tokens.at(-1);
            if (finalChildToken?.type === 'inlineStyleTag') {
              token.originalType = token.type;
              token.type = 'styled';
              token.style = `style="color:${finalChildToken.text};"`;
              token.tokens.pop();
            }
          }
        },
      };
      marked.use(styleTags);
      const html = marked.parse('This is a *paragraph* with blue text. {blue}\n'
                      + '# This is a *header* with red text {red}');
      assert.strictEqual(html, '<p style="color:blue;">This is a <em>paragraph</em> with blue text.</p>\n'
                           + '<h1 style="color:red;">This is a <em>header</em> with red text</h1>\n');
    });

    it('should use renderer', () => {
      const extension = {
        useNewRenderer: true,
        renderer: {
          paragraph() {
            return 'extension';
          },
        },
      };
      mock.method(extension.renderer, 'paragraph');
      marked.use(extension);
      const html = marked.parse('text');
      assert.strictEqual(extension.renderer.paragraph.mock.calls[0].arguments[0].raw, 'text');
      assert.strictEqual(html, 'extension');
    });

    it('should use tokenizer', () => {
      const extension = {
        tokenizer: {
          paragraph(text) {
            const token = {
              type: 'paragraph',
              raw: text,
              text: 'extension',
              tokens: [],
            };
            this.lexer.inline(token.text, token.tokens);
            return token;
          },
        },
      };
      mock.method(extension.tokenizer, 'paragraph');
      marked.use(extension);
      const html = marked.parse('text');
      assert.strictEqual(extension.tokenizer.paragraph.mock.calls[0].arguments[0], 'text');
      assert.strictEqual(html, '<p>extension</p>\n');
    });

    it('should use walkTokens', () => {
      let walked = 0;
      const extension = {
        walkTokens(token) {
          walked++;
        },
      };
      marked.use(extension);
      marked.parse('text');
      assert.strictEqual(walked, 2);
    });

    it('should use options from extension', () => {
      const extension = {
        breaks: true,
      };
      marked.use(extension);
      const html = marked.parse('line1\nline2');
      assert.strictEqual(html, '<p>line1<br>line2</p>\n');
    });

    it('should call all walkTokens in reverse order', () => {
      let walkedOnce = 0;
      let walkedTwice = 0;
      const extension1 = {
        walkTokens(token) {
          if (token.walkedOnce) {
            walkedTwice++;
          }
        },
      };
      const extension2 = {
        walkTokens(token) {
          walkedOnce++;
          token.walkedOnce = true;
        },
      };
      marked.use(extension1);
      marked.use(extension2);
      marked.parse('text');
      assert.strictEqual(walkedOnce, 2);
      assert.strictEqual(walkedTwice, 2);
    });

    it('should use last extension function and not override others', () => {
      const extension1 = {
        useNewRenderer: true,
        renderer: {
          paragraph() {
            return 'extension1 paragraph\n';
          },
          html() {
            return 'extension1 html\n';
          },
        },
      };
      const extension2 = {
        useNewRenderer: true,
        renderer: {
          paragraph() {
            return 'extension2 paragraph\n';
          },
        },
      };
      marked.use(extension1);
      marked.use(extension2);
      const html = marked.parse(`
paragraph

<html />

# heading
`);
      assert.strictEqual(html, 'extension2 paragraph\nextension1 html\n<h1>heading</h1>\n');
    });

    it('should use previous extension when returning false', () => {
      const extension1 = {
        useNewRenderer: true,
        renderer: {
          paragraph({ text }) {
            if (text !== 'original') {
              return 'extension1 paragraph\n';
            }
            return false;
          },
        },
      };
      const extension2 = {
        useNewRenderer: true,
        renderer: {
          paragraph({ text }) {
            if (text !== 'extension1' && text !== 'original') {
              return 'extension2 paragraph\n';
            }
            return false;
          },
        },
      };
      marked.use(extension1);
      marked.use(extension2);
      const html = marked.parse(`
paragraph

extension1

original
`);
      assert.strictEqual(html, 'extension2 paragraph\nextension1 paragraph\n<p>original</p>\n');
    });

    it('should get options with this.options', () => {
      const extension = {
        useNewRenderer: true,
        renderer: {
          heading: () => {
            return this && this.options ? 'arrow options\n' : 'arrow no options\n';
          },
          html: function() {
            return this.options ? 'function options\n' : 'function no options\n';
          },
          paragraph() {
            return this.options ? 'shorthand options\n' : 'shorthand no options\n';
          },
        },
      };
      marked.use(extension);
      const html = marked.parse(`
# heading

<html />

paragraph
`);
      assert.strictEqual(html, 'arrow no options\nfunction options\nshorthand options\n');
    });
  });

  describe('walkTokens', () => {
    it('should walk over every token', () => {
      const markdown = `
paragraph

---

# heading

\`\`\`
code
\`\`\`

| a | b |
|---|---|
| 1 | 2 |
| 3 | 4 |

> blockquote

- list

<div>html</div>

[link](https://example.com)

![image](https://example.com/image.jpg)

**strong**

*em*

\`codespan\`

~~del~~

br
br
`;
      const tokens = lexer(markdown, { ...getDefaults(), breaks: true });
      const tokensSeen = [];
      walkTokens(tokens, (token) => {
        tokensSeen.push([token.type, (token.raw || '').replace(/\n/g, '')]);
      });

      assert.deepEqual(tokensSeen, [
        ['space', ''],
        ['paragraph', 'paragraph'],
        ['text', 'paragraph'],
        ['space', ''],
        ['hr', '---'],
        ['space', ''],
        ['heading', '# heading'],
        ['text', 'heading'],
        ['space', ''],
        ['code', '```code```'],
        ['space', ''],
        ['table', '| a | b ||---|---|| 1 | 2 || 3 | 4 |'],
        ['text', 'a'],
        ['text', 'b'],
        ['text', '1'],
        ['text', '2'],
        ['text', '3'],
        ['text', '4'],
        ['space', ''],
        ['blockquote', '> blockquote'],
        ['paragraph', 'blockquote'],
        ['text', 'blockquote'],
        ['space', ''],
        ['list', '- list'],
        ['list_item', '- list'],
        ['text', 'list'],
        ['text', 'list'],
        ['space', ''],
        ['html', '<div>html</div>'],
        ['space', ''],
        ['paragraph', '[link](https://example.com)'],
        ['link', '[link](https://example.com)'],
        ['text', 'link'],
        ['space', ''],
        ['paragraph', '![image](https://example.com/image.jpg)'],
        ['image', '![image](https://example.com/image.jpg)'],
        ['text', 'image'],
        ['space', ''],
        ['paragraph', '**strong**'],
        ['strong', '**strong**'],
        ['text', 'strong'],
        ['space', ''],
        ['paragraph', '*em*'],
        ['em', '*em*'],
        ['text', 'em'],
        ['space', ''],
        ['paragraph', '`codespan`'],
        ['codespan', '`codespan`'],
        ['space', ''],
        ['paragraph', '~~del~~'],
        ['del', '~~del~~'],
        ['text', 'del'],
        ['space', ''],
        ['paragraph', 'brbr'],
        ['text', 'br'],
        ['br', ''],
        ['text', 'br'],
      ]);
    });

    it('should return callback values in walk order', () => {
      const tokens = lexer('| a | b |\n|---|---|\n| c | d |\n\n- e\n  - *f*\n', getDefaults());
      const values = walkTokens(tokens, (token) => {
        if (token.type === 'space') {
          return undefined;
        }
        if (token.type === 'text' && !token.tokens) {
          return [token.raw, [token.raw]];
        }
        return token.type;
      });

      assert.deepEqual(values, [
        'table',
        'a', ['a'],
        'b', ['b'],
        'c', ['c'],
        'd', ['d'],
        undefined,
        'list',
        'list_item',
        'text',
        'e', ['e'],
        'list',
        'list_item',
        'text',
        'em',
        'f', ['f'],
      ]);
    });

    for (const async of [false, true]) {
      it(`should walk childTokens from per-call extensions (async: ${async})`, async() => {
        const custom = new Marked({
          extensions: [{
            name: 'mention',
            level: 'inline',
            childTokens: ['label'],
            tokenizer(src) {
              if (src.startsWith('@user')) {
                return { type: 'mention', raw: '@user', label: this.lexer.inlineTokens('user') };
              }
            },
            renderer(token) {
              return this.parser.parseInline(token.label);
            },
          }],
        });
        const options = {
          async,
          extensions: custom.defaults.extensions,
          walkTokens(token) {
            if (token.type === 'text') token.text = token.text.toUpperCase();
          },
        };

        assert.equal(await marked.parse('**@user**', options), '<p><strong>USER</strong></p>\n');
        assert.equal(await marked.parseInline('@user', options), 'USER');
        assert.equal(await marked.parse('- @user', options), '<ul>\n<li>USER</li>\n</ul>\n');
        assert.equal(await marked.parse('| @user |\n|---|\n| @user |', options), '<table>\n<thead>\n<tr>\n<th>USER</th>\n</tr>\n</thead>\n<tbody><tr>\n<td>USER</td>\n</tr>\n</tbody></table>\n');
        assert.equal(marked.parseInline('@user'), '@user');
      });
    }

    it('should respect explicitly undefined per-call extensions', () => {
      const custom = new Marked();
      custom.defaults.extensions = { renderers: {}, childTokens: { paragraph: ['missing'] } };
      const result = custom.parse('hello', {
        extensions: undefined,
        walkTokens(token) {
          if (token.type === 'text') token.text = token.text.toUpperCase();
        },
      });
      assert.equal(result, '<p>HELLO</p>\n');
    });

    it('should ignore inherited childTokens entries', () => {
      const custom = new Marked();
      custom.defaults.extensions = { renderers: {}, childTokens: {} };
      const tokens = ['toString', 'constructor'].map(type => ({
        type, raw: '', tokens: [{ type: 'text', raw: 'x', text: 'x' }],
      }));
      assert.deepEqual(custom.walkTokens(tokens, token => token.type), ['toString', 'text', 'constructor', 'text']);
    });

    it('should return callback values from extension childTokens', () => {
      marked.use({
        extensions: [{
          name: 'dl',
          level: 'block',
          childTokens: ['dt', 'dd'],
          tokenizer(src) {
            const match = /^:(.+) \| (.+)\n?/.exec(src);
            if (match) {
              return {
                type: 'dl',
                raw: match[0],
                dt: this.lexer.inlineTokens(match[1]),
                dd: [this.lexer.inlineTokens(match[2])],
              };
            }
          },
        }],
      });
      const tokens = marked.lexer(':term | **def**');
      const values = marked.walkTokens(tokens, (token) => [token.type]);

      assert.deepEqual(values, ['dl', 'text', 'strong', 'text']);
    });

    it('should ignore missing optional childTokens properties on extension tokens', () => {
      marked.use({
        extensions: [{
          name: 'dl',
          level: 'block',
          childTokens: ['dt', 'dd'],
          tokenizer(src) {
            const match = /^:(.+)\n?/.exec(src);
            if (match) {
              return {
                type: 'dl',
                raw: match[0],
                dt: this.lexer.inlineTokens(match[1]),
              };
            }
          },
        }],
      });
      const tokens = marked.lexer(':term');
      const values = marked.walkTokens(tokens, (token) => [token.type]);

      assert.deepEqual(values, ['dl', 'text']);
    });

    it('should return values from every walkTokens extension', () => {
      marked.use(
        { walkTokens: () => 'one' },
        { walkTokens: () => 'two' },
        { walkTokens: () => 'three' },
      );
      const tokens = marked.lexer('*em*');
      const values = marked.walkTokens(tokens, marked.defaults.walkTokens);

      assert.deepEqual(values, [
        'three', 'two', 'one', // paragraph
        'three', 'two', 'one', // em
        'three', 'two', 'one', // text
      ]);
    });

    it('should wait for async `walkTokens` on nested tokens', async() => {
      marked.use({
        async: true,
        async walkTokens(token) {
          if (token.type === 'text' && !token.tokens) {
            await timeout();
            token.text = token.text.toUpperCase();
          }
        },
      });
      const html = await marked.parse('| a | b |\n|---|---|\n| c | d |\n\n- e\n  - *f*\n\n> g\n');

      assert.strictEqual(html, new Marked().parse('| A | B |\n|---|---|\n| C | D |\n\n- E\n  - *F*\n\n> G\n'));
    });

    it('should flatten arrays returned by composed walkTokens extensions', () => {
      const first = Promise.resolve();
      const second = Promise.resolve();
      marked.use(
        { walkTokens: () => [first] },
        { walkTokens: () => [second] },
      );

      assert.deepEqual(
        marked.walkTokens([{ type: 'text', raw: 'text', text: 'text' }], marked.defaults.walkTokens),
        [second, first],
      );
    });

    it('should await promise arrays returned by walkTokens extensions', async() => {
      marked.use({
        async: true,
        walkTokens(token) {
          if (token.type === 'text') {
            return [timeout().then(() => {
              token.text = token.text.toUpperCase();
            })];
          }
        },
      });

      assert.strictEqual(await marked.parse('before'), '<p>BEFORE</p>\n');
      assert.strictEqual(await marked.parseInline('before'), 'BEFORE');
    });

    it('should copy returned arrays by index like concat', async() => {
      const tokens = marked.lexer('before');
      const pending = timeout().then(() => {
        tokens[0].tokens[0].text = 'after';
      });
      const results = [pending];
      Object.defineProperty(results, Symbol.iterator, { value: function * () {} });
      const values = marked.walkTokens(tokens, (token) => token.type === 'paragraph' ? results : undefined);

      assert.deepEqual(values, [pending, undefined]);
      await Promise.all(values);
      assert.strictEqual(marked.parser(tokens), '<p>after</p>\n');
    });

    it('should assign marked to `this`', () => {
      marked.use({
        walkTokens(token) {
          if (token.type === 'em') {
            token.text += ' walked';
            token.tokens = this.Lexer.lexInline(token.text);
          }
        },
      });
      assert.strictEqual(marked.parse('*text*').trim(), '<p><em>text walked</em></p>');
    });

    it('should wait for async `walkTokens` function', async() => {
      marked.use({
        async: true,
        async walkTokens(token) {
          if (token.type === 'em') {
            await timeout();
            token.text += ' walked';
            token.tokens = this.Lexer.lexInline(token.text);
          }
        },
      });
      const promise = marked.parse('*text*');
      assert.ok(promise instanceof Promise);
      const html = await promise;
      assert.strictEqual(html.trim(), '<p><em>text walked</em></p>');
    });

    it('should return promise if async and no walkTokens function', async() => {
      marked.use({
        async: true,
      });
      const promise = marked.parse('*text*');
      assert.ok(promise instanceof Promise);
      const html = await promise;
      assert.strictEqual(html.trim(), '<p><em>text</em></p>');
    });
  });

  describe('list fenced code tabs with custom tokenizers', () => {
    const md = '- a\n  ```\n  \tx\n  ```\n';

    it('does not overwrite a custom fences tokenizer code token', () => {
      marked.use({
        tokenizer: {
          fences(src) {
            const match = /^```\n[\s\S]*?\n```\n?/.exec(src);
            if (match) {
              return { type: 'code', raw: match[0], lang: '', text: 'custom fences' };
            }
          },
        },
      });
      assert.strictEqual(marked.parse(md), '<ul>\n<li>a<pre><code>custom fences\n</code></pre>\n</li>\n</ul>\n');
    });

    it('does not overwrite a block extension code token', () => {
      marked.use({
        extensions: [{
          name: 'customCode',
          level: 'block',
          tokenizer(src) {
            const match = /^```\n[\s\S]*?\n```\n?/.exec(src);
            if (match) {
              return { type: 'code', raw: match[0], lang: '', text: 'custom extension' };
            }
          },
        }],
      });
      assert.strictEqual(marked.parse(md), '<ul>\n<li>a<pre><code>custom extension\n</code></pre>\n</li>\n</ul>\n');
    });
  });
});
