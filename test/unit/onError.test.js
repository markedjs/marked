import { Marked } from '../../lib/marked.esm.js';
import { describe, it } from 'node:test';
import assert from 'node:assert';

const REPORT = '\nPlease report this to https://github.com/markedjs/marked.';
const MESSAGE = 'marked(): input parameter is undefined or null' + REPORT;
const ERROR_HTML = '<p>An error occurred:</p><pre>' + MESSAGE + '</pre>';

describe('Marked.onError', () => {
  it('should throw the error with the report notice (sync, not silent)', () => {
    assert.throws(() => new Marked().parse(null), { message: MESSAGE });
  });

  it('should return a rejected promise (async, not silent)', async() => {
    const result = new Marked({ async: true }).parse(null);

    assert.ok(result instanceof Promise);
    await assert.rejects(result, { message: MESSAGE });
  });

  it('should return the error as html (sync, silent)', () => {
    assert.strictEqual(new Marked({ silent: true }).parse(null), ERROR_HTML);
  });

  it('should resolve with the error as html (async, silent)', async() => {
    const result = new Marked({ async: true, silent: true }).parse(null);

    // Confere o tipo antes do await: "await" de uma string devolve a própria string, então sem esta
    // linha o teste passaria mesmo se o modo async + silent devolvesse o HTML direto, sem Promise.
    assert.ok(result instanceof Promise);
    assert.strictEqual(await result, ERROR_HTML);
  });

  it('should escape html in the silent error message', () => {
    const renderer = {
      heading() {
        throw new Error('<b>"x" & y</b> &amp;');
      },
    };

    // O "&amp;" já pronto distingue escapeHtmlEntities(msg, true), que reescapa todo "&" (&amp;amp;),
    // do modo sem encode, que manteria a entidade e mostraria só "&" na página.
    assert.strictEqual(
      new Marked({ silent: true, renderer }).parse('# title'),
      '<p>An error occurred:</p><pre>&lt;b&gt;&quot;x&quot; &amp; y&lt;/b&gt; &amp;amp;' + REPORT + '</pre>',
    );
  });
});
