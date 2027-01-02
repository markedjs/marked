import { marked, Marked, Renderer, Parser, Tokenizer, Hooks, parseInline } from '../../lib/marked.esm.js';
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert';

describe('Marked', () => {
  for (const fail of [false, true]) {
    it('keeps the outer renderer context after a nested parse ' + (fail ? 'throws' : 'returns'), () => {
      const instance = new Marked({
        renderer: {
          paragraph({ tokens }) {
            const parser = this.parser;
            const options = this.options;
            if (fail) {
              assert.throws(() => instance.parseInline('**inner**', { gfm: false }), /inner render failed/);
            } else {
              assert.strictEqual(instance.parseInline('**inner**', { gfm: false }), '<strong>inner</strong>');
            }
            assert.strictEqual(this.parser, parser);
            assert.strictEqual(this.options, options);
            assert.strictEqual(this.options.gfm, true);
            return '<p>' + this.parser.parseInline(tokens) + '</p>\n';
          },
          strong() {
            assert.strictEqual(this.options.gfm, false);
            if (fail) {
              throw new Error('inner render failed');
            }
            return false;
          },
        },
      });
      assert.strictEqual(instance.parse('outer', { gfm: true }), '<p>outer</p>\n');
    });
  }

  describe('extension errors', () => {
    const cases = [
      { name: 'a string', value: '<hook failed>', message: '<hook failed>', escapedMessage: '&lt;hook failed&gt;' },
      { name: 'a number', value: 42, message: '42' },
      { name: 'null', value: null, message: 'null' },
      { name: 'undefined', value: undefined, message: 'undefined' },
      { name: 'an object', value: {}, message: '[object Object]' },
      { name: 'an Error', value: new TypeError('hook failed'), message: 'hook failed' },
      { name: 'a frozen Error', value: new TypeError('hook failed'), message: 'hook failed', frozen: true },
    ];
    const reportMessage = '\nPlease report this to https://github.com/markedjs/marked.';

    it('should append the report message only once for a nested parse', () => {
      const error = new Error('inner failure');
      const inner = new Marked({
        hooks: {
          preprocess() {
            throw error;
          },
        },
      });
      const outer = new Marked({
        hooks: {
          preprocess(src) {
            return inner.parseInline(src);
          },
        },
      });

      assert.throws(() => outer.parse('hello'), err => err === error);
      assert.strictEqual(error.message, `inner failure${reportMessage}`);
    });

    it('should not repeat the report message for a cached hook rejection', async() => {
      const error = new Error('cached failure');
      const cached = Promise.reject(error);
      const parser = new Marked({
        async: true,
        hooks: { preprocess: () => cached },
      });

      await assert.rejects(parser.parse('one'), err => err === error);
      const result = await parser.parseInline('two', { silent: true });
      assert.strictEqual(result, `<p>An error occurred:</p><pre>cached failure${reportMessage}</pre>`);
      await assert.rejects(parser.parse('three'), err => err === error);
      assert.strictEqual(error.message, `cached failure${reportMessage}`);
    });

    for (const async of [false, true]) {
      for (const method of ['parse', 'parseInline']) {
        for (const { name, value, message, escapedMessage = message, frozen } of cases) {
          for (const silent of [false, true]) {
            it(`should handle ${name} from ${async ? 'async' : 'sync'} ${method} with silent: ${silent}`, async() => {
              // Use fresh objects because Marked appends a report message to errors.
              const thrown = value instanceof Error
                ? new TypeError(message)
                : (value && typeof value === 'object' ? { ...value } : value);
              if (frozen) Object.freeze(thrown);
              const parser = new Marked({
                async,
                hooks: {
                  preprocess() {
                    if (async) {
                      return Promise.reject(thrown);
                    }
                    throw thrown;
                  },
                },
              });

              if (silent) {
                const pending = parser[method]('hello', { silent });
                assert.strictEqual(pending instanceof Promise, async);
                const result = await pending;
                assert.strictEqual(result, `<p>An error occurred:</p><pre>${escapedMessage}${reportMessage}</pre>`);
              } else {
                const checkError = (error) => {
                  assert.ok(error instanceof Error);
                  assert.strictEqual(error.message, frozen ? message : message + reportMessage);
                  if (thrown instanceof Error) {
                    assert.strictEqual(error, thrown);
                  }
                  return true;
                };
                if (async) {
                  await assert.rejects(parser[method]('hello'), checkError);
                } else {
                  assert.throws(() => parser[method]('hello'), checkError);
                }
              }
            });
          }
        }
      }
    }

    describe('parse(null)', () => {
      const message = `marked(): input parameter is undefined or null${reportMessage}`;
      const errorHtml = `<p>An error occurred:</p><pre>${message}</pre>`;

      for (const async of [false, true]) {
        for (const silent of [false, true]) {
          it(`should handle the error from ${async ? 'async' : 'sync'} parse with silent: ${silent}`, async() => {
            const parser = new Marked({ async, silent });

            if (!async && !silent) {
              assert.throws(() => parser.parse(null), { message });
              return;
            }

            const result = parser.parse(null);

            // Check the type before awaiting: awaiting a string returns the string itself, so the
            // assertion keeps the test from passing if an async parse returned the value directly.
            assert.strictEqual(result instanceof Promise, async);

            if (silent) {
              assert.strictEqual(await result, errorHtml);
            } else {
              await assert.rejects(result, { message });
            }
          });
        }
      }
    });

    it('should encode the ampersands of the message when silent', () => {
      const renderer = {
        heading() {
          throw new Error('<b>"x" & y</b> &amp;');
        },
      };

      // The pre-escaped "&amp;" tells escapeHtmlEntities(message, true), which re-encodes every "&"
      // (&amp;amp;), apart from the non-encode mode, which would keep the entity as is.
      assert.strictEqual(
        new Marked({ silent: true, renderer }).parse('# title'),
        `<p>An error occurred:</p><pre>&lt;b&gt;&quot;x&quot; &amp; y&lt;/b&gt; &amp;amp;${reportMessage}</pre>`,
      );
    });
  });

  it('should allow multiple instances', () => {
    const marked1 = new Marked({
      silent: true,
      renderer: {
        heading() {
          return 'im marked1';
        },
      },
    });

    const marked2 = new Marked({
      silent: true,
      renderer: {
        heading() {
          return 'im marked2';
        },
      },
    });

    assert.strictEqual(marked1.parse('# header'), 'im marked1');
    assert.strictEqual(marked2.parse('# header'), 'im marked2');
    assert.strictEqual(marked.parse('# header'), '<h1>header</h1>\n');
  });

  for (const fallback of [false, true]) {
    it(`should preserve a numeric renderer result through a custom parser${fallback ? ' after falling back' : ''}`, () => {
      const instance = new Marked({
        renderer: {
          code({ text }) {
            return text.length;
          },
        },
        hooks: {
          provideParser() {
            return (tokens, options) => options.renderer.code(tokens[0]);
          },
        },
      });
      if (fallback) {
        instance.use({ renderer: { code: () => false } });
      }

      assert.strictEqual(instance.parse('```\n```'), 0);
      assert.strictEqual(instance.parse('```\nabc\n```'), 3);
    });
  }

  for (const result of [null, undefined]) {
    it(`should still suppress ${result} renderer output`, () => {
      const instance = new Marked({ renderer: { code: () => result } });
      assert.strictEqual(instance.parse('```\n```'), '');
    });
  }

  describe('custom non-string renderer return types', () => {
    class AstRenderer extends Renderer {
      heading({ tokens, depth }) {
        return { kind: 'heading', depth, children: this.parser.parseInline(tokens) };
      }

      paragraph({ tokens }) {
        return { kind: 'paragraph', children: this.parser.parseInline(tokens) };
      }

      strong({ tokens }) {
        return { kind: 'strong', children: this.parser.parseInline(tokens) };
      }

      text(token) {
        if ('tokens' in token && token.tokens) {
          return { kind: 'span', children: this.parser.parseInline(token.tokens) };
        }
        return { kind: 'text', value: token.text };
      }
    }

    class AstParser extends Parser {
      parse(tokens) {
        this.renderer.parser = this;
        const out = [];
        for (const token of tokens) {
          if (this.options.extensions?.renderers?.[token.type]) {
            const ret = this.options.extensions.renderers[token.type].call({ parser: this }, token);
            if (ret !== false) {
              out.push(ret);
              continue;
            }
          }
          if (token.type === 'space') {
            continue;
          }
          out.push(this.renderer[token.type](token));
        }
        return out;
      }

      parseInline(tokens) {
        this.renderer.parser = this;
        const out = [];
        for (const token of tokens) {
          if (this.options.extensions?.renderers?.[token.type]) {
            const ret = this.options.extensions.renderers[token.type].call({ parser: this }, token);
            if (ret !== false) {
              out.push(ret);
              continue;
            }
          }
          out.push(this.renderer[token.type](token));
        }
        return out;
      }
    }

    class AstHooks extends Hooks {
      provideParser(block = this.block) {
        return (tokens, options) => {
          const parser = new AstParser(options);
          return block ? parser.parse(tokens) : parser.parseInline(tokens);
        };
      }
    }

    it('should render structured AST nodes via Marked instance (sync, async, inline, and fallback)', async() => {
      const instance = new Marked({
        renderer: {
          heading({ tokens, depth }) {
            return { kind: 'heading', depth, children: this.parser.parseInline(tokens) };
          },
          paragraph({ tokens }) {
            return { kind: 'paragraph', children: this.parser.parseInline(tokens) };
          },
          strong({ tokens }) {
            return { kind: 'strong', children: this.parser.parseInline(tokens) };
          },
          text(token) {
            return { kind: 'text', value: token.text };
          },
        },
        hooks: {
          provideParser() {
            return (tokens, options) => {
              const parser = new AstParser(options);
              return this.block ? parser.parse(tokens) : parser.parseInline(tokens);
            };
          },
        },
        extensions: [{
          name: 'badge',
          level: 'inline',
          start(src) {
            return src.indexOf('[[');
          },
          tokenizer(src) {
            const match = /^\[\[([^\]]+)\]\]/.exec(src);
            if (match) {
              return { type: 'badge', raw: match[0], label: match[1] };
            }
          },
          renderer(token) {
            return { kind: 'badge', label: token.label };
          },
        }],
      });

      // Fallback override returning false delegates to the previous AST renderer
      instance.use({
        renderer: {
          heading({ depth }) {
            if (depth === 1) {
              return false;
            }
            return { kind: 'subheading', depth };
          },
        },
      });

      const expectedBlock = [
        {
          kind: 'heading',
          depth: 1,
          children: [
            { kind: 'text', value: 'Hello ' },
            { kind: 'strong', children: [{ kind: 'text', value: 'world' }] },
          ],
        },
        {
          kind: 'paragraph',
          children: [{ kind: 'badge', label: 'beta' }],
        },
      ];

      assert.deepStrictEqual(instance.parse('# Hello **world**\n\n[[beta]]', { async: false }), expectedBlock);
      assert.deepStrictEqual(await instance.parse('# Hello **world**\n\n[[beta]]', { async: true }), expectedBlock);
      assert.deepStrictEqual(instance.parseInline('**bold** [[ok]]', { async: false }), [
        { kind: 'strong', children: [{ kind: 'text', value: 'bold' }] },
        { kind: 'text', value: ' ' },
        { kind: 'badge', label: 'ok' },
      ]);
      // Default marked remains string HTML
      assert.strictEqual(marked.parse('# Hello **world**', { async: false }), '<h1>Hello <strong>world</strong></h1>\n');
    });

    it('should support custom Renderer and Hooks subclasses on top-level marked() and parseInline()', async() => {
      const options = {
        renderer: new AstRenderer(),
        hooks: new AstHooks(),
      };

      const expected = [
        {
          kind: 'heading',
          depth: 2,
          children: [{ kind: 'text', value: 'Title' }],
        },
      ];

      assert.deepStrictEqual(marked('## Title', { ...options, async: false }), expected);
      assert.deepStrictEqual(await marked('## Title', { ...options, async: true }), expected);
      assert.deepStrictEqual(marked.parseInline('**hi**', { ...options, async: false }), [
        { kind: 'strong', children: [{ kind: 'text', value: 'hi' }] },
      ]);
      assert.deepStrictEqual(await parseInline('**hi**', { ...options, async: true }), [
        { kind: 'strong', children: [{ kind: 'text', value: 'hi' }] },
      ]);
      // Global marked default output is unaffected
      assert.strictEqual(marked('## Title', { async: false }), '<h2>Title</h2>\n');
      assert.strictEqual(parseInline('**hi**', { async: false }), '<strong>hi</strong>');
    });
  });

  it('should work with use', () => {
    const marked1 = new Marked();
    marked1.use({
      silent: true,
      renderer: {
        heading() {
          return 'im marked1';
        },
      },
    });

    const marked2 = new Marked();
    marked2.use({
      silent: true,
      renderer: {
        heading() {
          return 'im marked2';
        },
      },
    });

    assert.strictEqual(marked1.parse('# header'), 'im marked1');
    assert.strictEqual(marked2.parse('# header'), 'im marked2');
    assert.strictEqual(marked.parse('# header'), '<h1>header</h1>\n');
  });

  it('should work with setOptions', () => {
    const marked1 = new Marked();
    const marked1Renderer = new Renderer();
    marked1Renderer.heading = () => 'im marked1';
    marked1.setOptions({
      silent: true,
      renderer: marked1Renderer,
    });

    const marked2 = new Marked();
    const marked2Renderer = new Renderer();
    marked2Renderer.heading = () => 'im marked2';
    marked2.setOptions({
      silent: true,
      renderer: marked2Renderer,
    });

    assert.strictEqual(marked1.parse('# header'), 'im marked1');
    assert.strictEqual(marked2.parse('# header'), 'im marked2');
    assert.strictEqual(marked.parse('# header'), '<h1>header</h1>\n');
  });

  it('should pass defaults to lexer and parser', () => {
    const marked1 = new Marked();
    marked1.use({
      renderer: {
        heading() {
          return 'test';
        },
      },
    });
    const tokens = marked1.lexer('# hi');
    const html = marked1.parser(tokens);

    assert.strictEqual(html, 'test');
  });

  describe('use class objects', () => {
    beforeEach(() => {
      marked.setOptions(marked.getDefaults());
    });

    it('allow new Renderer()', () => {
      const marked1 = new Marked();
      const newRenderer = new Renderer();
      newRenderer.heading = () => 'im marked renderer';

      marked1.use({ renderer: newRenderer });
      marked.use({ renderer: newRenderer });

      assert.strictEqual(marked1.parse('# header'), 'im marked renderer');
      assert.strictEqual(marked.parse('# header'), 'im marked renderer');
    });

    it('allow new Tokenizer()', () => {
      const marked1 = new Marked();
      const newTokenizer = new Tokenizer();
      newTokenizer.heading = function(src) {
        return {
          type: 'heading',
          raw: src,
          depth: 1,
          text: 'im marked tokenizer',
          tokens: this.lexer.inlineTokens('im marked tokenizer'),
        };
      };

      marked1.use({ tokenizer: newTokenizer });
      marked.use({ tokenizer: newTokenizer });

      assert.strictEqual(marked1.parse('# header'), '<h1>im marked tokenizer</h1>\n');
      assert.strictEqual(marked.parse('# header'), '<h1>im marked tokenizer</h1>\n');
    });

    it('allow new Hooks()', () => {
      const marked1 = new Marked();
      const newHooks = new Hooks();
      newHooks.preprocess = () => 'im marked hooks';

      marked1.use({ hooks: newHooks });
      marked.use({ hooks: newHooks });

      assert.strictEqual(marked1.parse('# header'), '<p>im marked hooks</p>\n');
      assert.strictEqual(marked.parse('# header'), '<p>im marked hooks</p>\n');
    });
  });

  it('should ignore undefined renderer, tokenizer, hooks, and extension methods in use()', () => {
    const instance = new Marked({
      renderer: {
        heading() {
          return 'custom heading';
        },
      },
      hooks: {
        preprocess(markdown) {
          return markdown.toUpperCase();
        },
      },
      extensions: [
        {
          name: 'ping',
          level: 'inline',
          start(src) {
            return src.indexOf('PING');
          },
          tokenizer(src) {
            if (src.startsWith('PING')) {
              return { type: 'ping', raw: 'PING' };
            }
          },
          renderer() {
            return 'PONG';
          },
        },
      ],
    });

    instance.use({
      renderer: { heading: undefined },
      tokenizer: { heading: undefined },
      hooks: { preprocess: undefined },
      extensions: [
        {
          name: 'ping',
          renderer: undefined,
          tokenizer: undefined,
        },
      ],
    });

    assert.strictEqual(instance.parse('# header'), 'custom heading');
    assert.strictEqual(instance.parse('ping'), '<p>PONG</p>\n');
  });

  it('should keep registered extensions additive when use() receives nullish extension options', () => {
    const walked = [];
    const extA = {
      extensions: [
        {
          name: 'alpha',
          level: 'inline',
          start(src) {
            return src.indexOf('ALPHA');
          },
          tokenizer(src) {
            if (src.startsWith('ALPHA')) {
              return { type: 'alpha', raw: 'ALPHA' };
            }
          },
          renderer() {
            return 'A_OUT';
          },
        },
      ],
    };
    const extB = {
      extensions: [
        {
          name: 'beta',
          level: 'inline',
          start(src) {
            return src.indexOf('BETA');
          },
          tokenizer(src) {
            if (src.startsWith('BETA')) {
              return { type: 'beta', raw: 'BETA' };
            }
          },
          renderer() {
            return 'B_OUT';
          },
        },
      ],
    };

    const separate = new Marked();
    separate.use(extA);
    separate.use({ extensions: null });
    separate.use({ extensions: undefined });
    separate.use(extB);

    const chained = new Marked(extA, { extensions: null }, { extensions: undefined }, extB);

    assert.strictEqual(separate.parse('ALPHA BETA'), '<p>A_OUT B_OUT</p>\n');
    assert.strictEqual(chained.parse('ALPHA BETA'), '<p>A_OUT B_OUT</p>\n');

    const withOverrides = new Marked({
      renderer: {
        heading() {
          return 'custom heading';
        },
      },
      tokenizer: {
        hr(src) {
          if (src.startsWith('===')) {
            return { type: 'hr', raw: '===' };
          }
        },
      },
      hooks: {
        preprocess(markdown) {
          return markdown.replace('WORLD', 'EARTH');
        },
      },
      walkTokens(token) {
        if (token.type === 'text') {
          walked.push(token.text);
        }
      },
    });

    withOverrides.use({
      extensions: null,
      renderer: null,
      tokenizer: null,
      hooks: null,
      walkTokens: null,
    });
    withOverrides.use({
      extensions: undefined,
      renderer: undefined,
      tokenizer: undefined,
      hooks: undefined,
      walkTokens: undefined,
    });

    assert.strictEqual(withOverrides.parse('# title'), 'custom heading');
    assert.strictEqual(withOverrides.parse('==='), '<hr>\n');
    assert.strictEqual(withOverrides.parse('WORLD'), '<p>EARTH</p>\n');
    assert.deepStrictEqual(walked, ['title', 'EARTH']);
  });
});
