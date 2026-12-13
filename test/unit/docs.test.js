import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import { runInNewContext } from 'node:vm';

const docs = await readFile(new URL('../../docs/js/index.js', import.meta.url), 'utf8');

function loadCopyButton(clipboard) {
  let button;
  let reset;
  const pre = {
    classList: { add() {} },
    querySelector: selector => selector === 'code' ? { innerText: 'example\n' } : null,
    appendChild(element) { button = element; },
  };

  runInNewContext(docs, {
    document: {
      addEventListener(type, listener) { listener(); },
      documentElement: { classList: { remove() {} }, setAttribute() {} },
      getElementById: () => null,
      querySelectorAll: selector => selector === 'pre' ? [pre] : [],
      createElement: () => ({ setAttribute(name, value) { this[name] = value; } }),
    },
    window: { location: { hash: '' }, addEventListener() {} },
    navigator: { clipboard },
    setTimeout(callback) { reset = callback; },
    clearTimeout() { reset = null; },
  });
  return { button, reset: () => reset() };
}

describe('documentation copy button', () => {
  it('only shows success after the code has been copied', async() => {
    const writes = [];
    let finish;
    const { button, reset } = loadCopyButton({
      writeText(text) {
        writes.push(text);
        return new Promise(resolve => { finish = resolve; });
      },
    });
    const pending = button.onclick();
    button.onclick();
    assert.deepEqual(writes, ['example\n']);
    assert.doesNotMatch(button.innerHTML, /done/);

    finish();
    await pending;
    assert.match(button.innerHTML, /done/);
    assert.equal(button['aria-label'], 'Copied to clipboard');
    reset();
    assert.match(button.innerHTML, /content_copy/);
    assert.equal(button['aria-label'], 'Copy to clipboard');
  });

  it('reports a rejected write and allows an immediate retry', async() => {
    const clipboard = { async writeText() { throw new Error('Permission denied'); } };
    const { button } = loadCopyButton(clipboard);
    await button.onclick();
    assert.doesNotMatch(button.innerHTML, /done/);
    assert.match(button['aria-label'], /Copy failed/);

    clipboard.writeText = async() => {};
    await button.onclick();
    assert.match(button.innerHTML, /done/);
  });

  it('reports a missing Clipboard API without throwing', async() => {
    const { button, reset } = loadCopyButton();
    await button.onclick();
    assert.match(button['aria-label'], /Copy failed/);
    reset();
    assert.equal(button['aria-label'], 'Copy to clipboard');
  });
});
