import { Marked } from '../../lib/marked.esm.js';
import { timeout } from './utils.js';
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert';

function createHeadingToken(text) {
  return {
    type: 'heading',
    raw: `# ${text}`,
    depth: 1,
    text,
    tokens: [
      { type: 'text', raw: text, text },
    ],
  };
}

describe('Hooks', () => {
  let marked;
  beforeEach(() => {
    marked = new Marked();
  });

  it('awaits chained preprocess hooks with a per-call async option', async() => {
    marked.use({ hooks: { preprocess: markdown => markdown.toUpperCase() } });
    marked.use({ hooks: { async preprocess(markdown) { return markdown + ' world'; } } });
    const html = await marked.parse('hello', { async: true });
    assert.strictEqual(html.trim(), '<p>HELLO WORLD</p>');
    assert.strictEqual(marked.defaults.async, false);
  });

  it('awaits chained postprocess hooks with a per-call async option', async() => {
    marked.use({ hooks: { postprocess: html => html.trim() } });
    marked.use({ hooks: { async postprocess(html) { return html + ' '; } } });
    const html = await marked.parse('hello', { async: true });
    assert.strictEqual(html, '<p>hello</p>');
  });

  it('uses an asynchronous provider fallback with a per-call async option', async() => {
    marked.use({ hooks: { async provideParser() { return false; } } });
    const html = await marked.parse('hello', { async: true });
    assert.strictEqual(html.trim(), '<p>hello</p>');
  });

  it('should preprocess markdown', () => {
    marked.use({
      hooks: {
        preprocess(markdown) {
          return `# preprocess\n\n${markdown}`;
        },
      },
    });
    const html = marked.parse('*text*');
    assert.strictEqual(html.trim(), '<h1>preprocess</h1>\n<p><em>text</em></p>');
  });

  it('should preprocess async', async() => {
    marked.use({
      async: true,
      hooks: {
        async preprocess(markdown) {
          await timeout();
          return `# preprocess async\n\n${markdown}`;
        },
      },
    });
    const promise = marked.parse('*text*');
    assert.ok(promise instanceof Promise);
    const html = await promise;
    assert.strictEqual(html.trim(), '<h1>preprocess async</h1>\n<p><em>text</em></p>');
  });

  it('should preprocess options', () => {
    marked.use({
      hooks: {
        preprocess(markdown) {
          this.options.breaks = true;
          return markdown;
        },
      },
    });
    const html = marked.parse('line1\nline2');
    assert.strictEqual(html.trim(), '<p>line1<br>line2</p>');
  });

  it('should preprocess options async', async() => {
    marked.use({
      async: true,
      hooks: {
        async preprocess(markdown) {
          await timeout();
          this.options.breaks = true;
          return markdown;
        },
      },
    });
    const html = await marked.parse('line1\nline2');
    assert.strictEqual(html.trim(), '<p>line1<br>line2</p>');
  });

  it('should postprocess html', () => {
    marked.use({
      hooks: {
        postprocess(html) {
          return html + '<h1>postprocess</h1>';
        },
      },
    });
    const html = marked.parse('*text*');
    assert.strictEqual(html.trim(), '<p><em>text</em></p>\n<h1>postprocess</h1>');
  });

  it('should postprocess async', async() => {
    marked.use({
      async: true,
      hooks: {
        async postprocess(html) {
          await timeout();
          return html + '<h1>postprocess async</h1>\n';
        },
      },
    });
    const promise = marked.parse('*text*');
    assert.ok(promise instanceof Promise);
    const html = await promise;
    assert.strictEqual(html.trim(), '<p><em>text</em></p>\n<h1>postprocess async</h1>');
  });

  it('should process tokens before walkTokens', () => {
    marked.use({
      hooks: {
        processAllTokens(tokens) {
          tokens.push(createHeadingToken('processAllTokens'));
          return tokens;
        },
      },
      walkTokens(token) {
        if (token.type === 'heading') {
          token.tokens[0].text += ' walked';
        }
        return token;
      },
    });
    const html = marked.parse('*text*');
    assert.strictEqual(html.trim(), '<p><em>text</em></p>\n<h1>processAllTokens walked</h1>');
  });

  it('should process tokens async before walkTokens', async() => {
    marked.use({
      async: true,
      hooks: {
        async processAllTokens(tokens) {
          await timeout();
          tokens.push(createHeadingToken('processAllTokens async'));
          return tokens;
        },
      },
      walkTokens(token) {
        if (token.type === 'heading') {
          token.tokens[0].text += ' walked';
        }
        return token;
      },
    });
    const promise = marked.parse('*text*');
    assert.ok(promise instanceof Promise);
    const html = await promise;
    assert.strictEqual(html.trim(), '<p><em>text</em></p>\n<h1>processAllTokens async walked</h1>');
  });

  it('should process all hooks in reverse', async() => {
    marked.use({
      hooks: {
        preprocess(markdown) {
          return `# preprocess1\n\n${markdown}`;
        },
        postprocess(html) {
          return html + '<h1>postprocess1</h1>\n';
        },
        processAllTokens(tokens) {
          tokens.push(createHeadingToken('processAllTokens1'));
          return tokens;
        },
      },
    });
    marked.use({
      async: true,
      hooks: {
        preprocess(markdown) {
          return `# preprocess2\n\n${markdown}`;
        },
        async postprocess(html) {
          await timeout();
          return html + '<h1>postprocess2 async</h1>\n';
        },
        processAllTokens(tokens) {
          tokens.push(createHeadingToken('processAllTokens2'));
          return tokens;
        },
      },
    });
    const promise = marked.parse('*text*');
    assert.ok(promise instanceof Promise);
    const html = await promise;
    assert.strictEqual(html.trim(), `\
<h1>preprocess1</h1>
<h1>preprocess2</h1>
<p><em>text</em></p>
<h1>processAllTokens2</h1>
<h1>processAllTokens1</h1>
<h1>postprocess2 async</h1>
<h1>postprocess1</h1>`);
  });

  it('should provide lexer', () => {
    marked.use({
      hooks: {
        provideLexer() {
          return (src) => [createHeadingToken(src)];
        },
      },
    });
    const html = marked.parse('text');
    assert.strictEqual(html.trim(), '<h1>text</h1>');
  });

  it('should provide lexer async', async() => {
    marked.use({
      async: true,
      hooks: {
        provideLexer() {
          return async(src) => {
            await timeout();
            return [createHeadingToken(src)];
          };
        },
      },
    });
    const html = await marked.parse('text');
    assert.strictEqual(html.trim(), '<h1>text</h1>');
  });

  it('should provide lexer async hook', async() => {
    marked.use({
      async: true,
      hooks: {
        async provideLexer() {
          await timeout();
          return (src) => {
            return [createHeadingToken(src)];
          };
        },
      },
    });
    const html = await marked.parse('text');
    assert.strictEqual(html.trim(), '<h1>text</h1>');
  });

  it('should provide async lexer from async hook', async() => {
    marked.use({
      async: true,
      hooks: {
        async provideLexer() {
          await timeout();
          return async(src) => {
            await timeout();
            return [createHeadingToken(src)];
          };
        },
      },
    });
    const html = await marked.parse('text');
    assert.strictEqual(html.trim(), '<h1>text</h1>');
  });

  it('should provide parser return object', () => {
    marked.use({
      hooks: {
        provideParser() {
          return (tokens) => ({ text: 'test parser' });
        },
      },
    });
    const html = marked.parse('text');
    assert.strictEqual(html.text, 'test parser');
  });

  it('should provide parser', () => {
    marked.use({
      hooks: {
        provideParser() {
          return (tokens) => 'test parser';
        },
      },
    });
    const html = marked.parse('text');
    assert.strictEqual(html.trim(), 'test parser');
  });

  it('should provide parser async', async() => {
    marked.use({
      async: true,
      hooks: {
        provideParser() {
          return async(tokens) => {
            await timeout();
            return 'test parser';
          };
        },
      },
    });
    const html = await marked.parse('text');
    assert.strictEqual(html.trim(), 'test parser');
  });

  it('should provide parser async hook', async() => {
    marked.use({
      async: true,
      hooks: {
        async provideParser() {
          await timeout();
          return (tokens) => {
            return 'test parser';
          };
        },
      },
    });
    const html = await marked.parse('text');
    assert.strictEqual(html.trim(), 'test parser');
  });

  it('should provide async parser from async hook', async() => {
    marked.use({
      async: true,
      hooks: {
        async provideParser() {
          await timeout();
          return async(tokens) => {
            await timeout();
            return 'test parser';
          };
        },
      },
    });
    const html = await marked.parse('text');
    assert.strictEqual(html.trim(), 'test parser');
  });

  it('should not have race condition when parse and parseInline are called concurrently with async hooks', async() => {
    marked.use({
      async: true,
      hooks: {
        async preprocess(markdown) {
          await timeout();
          return markdown;
        },
      },
    });
    const [blockHtml, inlineHtml] = await Promise.all([
      marked.parse('**text**'),
      marked.parseInline('**text**'),
    ]);
    assert.strictEqual(blockHtml.trim(), '<p><strong>text</strong></p>');
    assert.strictEqual(inlineHtml.trim(), '<strong>text</strong>');
  });

  it('should not have race condition with multiple concurrent parse calls', async() => {
    marked.use({
      async: true,
      hooks: {
        async preprocess(markdown) {
          await timeout();
          return markdown;
        },
      },
    });
    const [html1, html2, html3] = await Promise.all([
      marked.parse('**bold**'),
      marked.parseInline('**bold**'),
      marked.parse('*italic*'),
    ]);
    assert.strictEqual(html1.trim(), '<p><strong>bold</strong></p>');
    assert.strictEqual(html2.trim(), '<strong>bold</strong>');
    assert.strictEqual(html3.trim(), '<p><em>italic</em></p>');
  });

  it('keeps async hook options and block mode scoped to each parse', async() => {
    let resume;
    const paused = new Promise(resolve => { resume = resolve; });
    marked.use({
      async: true,
      hooks: {
        async preprocess(markdown) {
          if (markdown.startsWith('first')) {
            await paused;
            this.options.breaks = true;
          }
          return markdown;
        },
        postprocess(html) {
          return html.trim() + (this.block ? ' [block]' : ' [inline]');
        },
      },
    });

    const block = marked.parse('first\nline');
    const inline = marked.parseInline('second');
    resume();

    const [blockHtml, inlineHtml] = await Promise.all([block, inline]);
    assert.strictEqual(blockHtml, '<p>first<br>line</p> [block]');
    assert.strictEqual(inlineHtml, 'second [inline]');
  });

  it('uses the registered hook context for detached and non-hook calls', () => {
    marked.use({
      hooks: {
        preprocess(src) {
          assert.strictEqual(this, marked.defaults.hooks);
          return src;
        },
        provideLexer() {
          assert.strictEqual(this, marked.defaults.hooks);
          return () => [];
        },
        provideParser() {
          assert.strictEqual(this, marked.defaults.hooks);
          return () => 'parsed';
        },
      },
    });

    const { preprocess, provideLexer, provideParser } = marked.defaults.hooks;
    for (const receiver of [undefined, null, 'text', 0, '', {}, { lexer: {} }, { options: null }]) {
      assert.deepStrictEqual(provideLexer.call(receiver, true)(), []);
      assert.strictEqual(provideParser.call(receiver, true)(), 'parsed');
      assert.strictEqual(preprocess.call(receiver, 'text'), 'text');
    }
  });

  it('keeps forwarded async and sync parses from changing the parent hook context', async() => {
    marked.use({
      hooks: {
        preprocess(src) {
          if (src !== 'outer') {
            return src;
          }
          return (async() => {
            const options = this.options;
            assert.strictEqual(await marked.parseInline('async child', options), 'async child [inline, async]');
            assert.strictEqual(this.block, true);
            assert.strictEqual(this.options, options);
            assert.strictEqual(marked.parseInline('sync child', { ...options, async: false }), 'sync child [inline, sync]');
            assert.strictEqual(this.block, true);
            assert.strictEqual(this.options, options);
            assert.ok(Object.hasOwn(this, 'preprocess'));
            return src;
          })();
        },
        postprocess(html) {
          return `${html.trim()} [${this.block ? 'block' : 'inline'}, ${this.options.async ? 'async' : 'sync'}]`;
        },
      },
    });

    assert.strictEqual(await marked.parse('outer', { async: true }), '<p>outer</p> [block, async]');
  });

  it('should provide the current parse context to a synchronous mask in async mode', async() => {
    const blocks = new Set();
    marked.use({
      hooks: {
        emStrongMask(src) {
          blocks.add(this.block);
          return this.options.breaks
            ? src.replace(/\$[^$]+\$/g, match => `[${'a'.repeat(match.length - 2)}]`)
            : src;
        },
      },
    });

    const markdown = '_The formula is $a_ b=c_ d$._';
    const options = { async: true, breaks: true };
    assert.strictEqual(await marked.parseInline(markdown, options), '<em>The formula is $a_ b=c_ d$.</em>');
    assert.deepStrictEqual(blocks, new Set([false]));
    blocks.clear();
    assert.strictEqual(await marked.parse(markdown, options), '<p><em>The formula is $a_ b=c_ d$.</em></p>\n');
    assert.deepStrictEqual(blocks, new Set([true]));
  });

  it('should keep mask options scoped during concurrent block and inline parsing', async() => {
    const seen = new Set();
    marked.use({
      hooks: {
        emStrongMask(src) {
          seen.add(`${this.block}:${this.options.breaks}`);
          return src;
        },
      },
    });

    await Promise.all([
      marked.parse('*block*', { async: true, breaks: true }),
      marked.parseInline('*inline*', { async: true, breaks: false }),
    ]);
    assert.deepStrictEqual(seen, new Set(['true:true', 'false:false']));
  });

  it('should pass block=true to provideLexer when called from parse', () => {
    let receivedBlock;
    marked.use({
      hooks: {
        provideLexer(block) {
          receivedBlock = block;
          return () => [];
        },
      },
    });
    marked.parse('text');
    assert.strictEqual(receivedBlock, true);
  });

  it('should pass block=false to provideLexer when called from parseInline', () => {
    let receivedBlock;
    marked.use({
      hooks: {
        provideLexer(block) {
          receivedBlock = block;
          return () => [];
        },
      },
    });
    marked.parseInline('text');
    assert.strictEqual(receivedBlock, false);
  });

  it('should pass correct block to provideLexer for concurrent async parse and parseInline', async() => {
    const receivedBlocks = [];
    marked.use({
      async: true,
      hooks: {
        async preprocess(markdown) {
          await timeout();
          return markdown;
        },
        provideLexer(block) {
          receivedBlocks.push(block);
          return () => [];
        },
      },
    });
    await Promise.all([
      marked.parse('text'),
      marked.parseInline('text'),
    ]);
    assert.deepStrictEqual(receivedBlocks.slice().sort(), [false, true]);
  });

  it('should pass block=true to provideParser when called from parse', () => {
    let receivedBlock;
    marked.use({
      hooks: {
        provideParser(block) {
          receivedBlock = block;
          return () => '';
        },
      },
    });
    marked.parse('text');
    assert.strictEqual(receivedBlock, true);
  });

  it('should pass block=false to provideParser when called from parseInline', () => {
    let receivedBlock;
    marked.use({
      hooks: {
        provideParser(block) {
          receivedBlock = block;
          return () => '';
        },
      },
    });
    marked.parseInline('text');
    assert.strictEqual(receivedBlock, false);
  });

  it('should pass correct block to provideParser for concurrent async parse and parseInline', async() => {
    const receivedBlocks = [];
    marked.use({
      async: true,
      hooks: {
        async preprocess(markdown) {
          await timeout();
          return markdown;
        },
        provideParser(block) {
          receivedBlocks.push(block);
          return () => '';
        },
      },
    });
    await Promise.all([
      marked.parse('text'),
      marked.parseInline('text'),
    ]);
    assert.deepStrictEqual(receivedBlocks.slice().sort(), [false, true]);
  });

  it('should maintain this.block backwards compatibility in provideLexer for parse', () => {
    let blockFromThis;
    marked.use({
      hooks: {
        provideLexer() {
          blockFromThis = this.block;
          return () => [];
        },
      },
    });
    marked.parse('text');
    assert.strictEqual(blockFromThis, true);
  });

  it('should maintain this.block backwards compatibility in provideLexer for parseInline', () => {
    let blockFromThis;
    marked.use({
      hooks: {
        provideLexer() {
          blockFromThis = this.block;
          return () => [];
        },
      },
    });
    marked.parseInline('text');
    assert.strictEqual(blockFromThis, false);
  });

  it('should maintain this.block backwards compatibility in provideParser for parse', () => {
    let blockFromThis;
    marked.use({
      hooks: {
        provideParser() {
          blockFromThis = this.block;
          return () => '';
        },
      },
    });
    marked.parse('text');
    assert.strictEqual(blockFromThis, true);
  });

  it('should maintain this.block backwards compatibility in provideParser for parseInline', () => {
    let blockFromThis;
    marked.use({
      hooks: {
        provideParser() {
          blockFromThis = this.block;
          return () => '';
        },
      },
    });
    marked.parseInline('text');
    assert.strictEqual(blockFromThis, false);
  });
});

describe('null input characters in hooks and extensions', () => {
  it('keeps the null the hook sees and replaces it in the html', () => {
    const marked = new Marked({
      hooks: {
        preprocess(src) {
          assert.equal(src, 'a\0b');
          return `${src}\0c`;
        },
      },
    });
    assert.equal(marked.parse('a\0b'), '<p>a\ufffdb\ufffdc</p>\n');
    assert.equal(marked.parseInline('a\0b'), 'a\ufffdb\ufffdc');
  });

  it('replaces the null of an asynchronous preprocess result', async() => {
    const marked = new Marked({
      async: true,
      hooks: {
        async preprocess(src) {
          return `${src}\0c`;
        },
      },
    });
    assert.equal(await marked.parse('a\0b'), '<p>a\ufffdb\ufffdc</p>\n');
    assert.equal(await marked.parseInline('a\0b'), 'a\ufffdb\ufffdc');
  });

  it('keeps the source a custom lexer is given', () => {
    const marked = new Marked({
      hooks: {
        provideLexer() {
          return src => {
            assert.equal(src, 'a\0b');
            return [{ type: 'text', raw: src, text: 'custom' }];
          };
        },
      },
    });
    assert.equal(marked.parseInline('a\0b'), 'custom');
  });

  it('keeps the null an extension writes into the html', () => {
    const scalar = new Marked({
      extensions: [{
        name: 'custom',
        level: 'inline',
        tokenizer(src) {
          if (src[0] === '@') return { type: 'custom', raw: src, payload: src.slice(1) };
        },
        renderer(token) { return token.payload; },
      }],
    });
    const children = new Marked({
      extensions: [{
        name: 'custom',
        level: 'inline',
        tokenizer(src) {
          if (src[0] === '@') return { type: 'custom', raw: src, dt: this.lexer.inlineTokens(src.slice(1)) };
        },
        renderer(token) { return this.parser.parseInline(token.dt); },
        childTokens: ['dt'],
      }],
    });
    // The extension's own renderer output is left alone; a null that reaches
    // the default text renderer is still replaced.
    assert.equal(scalar.parseInline('@a\0'), 'a\0');
    assert.equal(children.parseInline('@a\0'), 'a\ufffd');
  });

  it('replaces the null a custom tokenizer override leaves in the source', () => {
    let observed;
    const marked = new Marked({
      tokenizer: {
        codespan(src) {
          observed = src;
          return false;
        },
      },
    });
    assert.equal(marked.parseInline('a\0'), 'a\ufffd');
    assert.equal(observed, 'a\0');
  });

  it('replaces the null in the default renderer and keeps the one a renderer override returns', () => {
    const defaultRenderer = new Marked();
    assert.equal(defaultRenderer.parse('`a\0b`'), '<p><code>a\ufffdb</code></p>\n');
    const custom = new Marked({
      renderer: {
        codespan() {
          return '<code>a\0b</code>';
        },
      },
    });
    assert.equal(custom.parse('`a\0b`'), '<p><code>a\0b</code></p>\n');
  });
});
