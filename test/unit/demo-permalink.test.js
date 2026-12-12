import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { it } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';

const demo = await readFile(new URL('../../docs/demo/demo.js', import.meta.url), 'utf8');

async function openLink(search) {
  const elements = {};
  const panes = ['preview', 'html', 'lexer', 'quickref'].map(id => ({ id, style: {} }));
  function element(selector) {
    elements[selector] ??= {
      style: {},
      addEventListener() {},
      classList: { add() {}, remove() {}, toggle() {} },
    };
    return elements[selector];
  }
  element('#outputType').value = 'preview';

  runInNewContext(demo, {
    document: {
      documentElement: { ...element('html'), setAttribute() {} },
      getElementById: () => null,
      querySelector: element,
      querySelectorAll: selector => selector === '.pane' ? panes : [],
    },
    location: { host: 'marked.js.org', search },
    history: { replaceState() {} },
    window: { setTimeout() {} },
    fetch: async() => ({ ok: false, text: async() => '' }),
    Worker: class { postMessage() {} },
    setTimeout() {},
  });
  await nextTurn();
  assert.equal(elements['#main'].style.display, 'block');
  return {
    text: elements['#markdown'].value,
    options: elements['#options'].value,
    output: panes.filter(pane => pane.style.display === '').map(pane => pane.id),
    link: elements['#permalink'].href,
  };
}

it('opens a demo link with a stray percent sign and keeps the other parameters', async() => {
  const page = await openLink('?text=100%&options=%7B%7D&outputType=html');
  assert.equal(page.text, '100%');
  assert.equal(page.options, '{}');
  assert.deepEqual(page.output, ['html']);
  assert.match(page.link, /text=100%25&/);
});

it('keeps literal plus signs and encoded text when another parameter is malformed', async() => {
  const page = await openLink('?bad%key=x&text=C++%20%3D%20%E4%B8%AD%E6%96%87&options={}&outputType=lexer');
  assert.equal(page.text, 'C++ = 中文');
  assert.deepEqual(page.output, ['lexer']);
});

it('falls back to Preview for an unknown output pane', async() => {
  const page = await openLink('?text=Hello&options={}&outputType=bogus');
  assert.deepEqual(page.output, ['preview']);
  assert.doesNotMatch(page.link, /outputType=/);
});
