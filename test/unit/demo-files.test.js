import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { it } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';

const demo = await readFile(new URL('../../docs/demo/demo.js', import.meta.url), 'utf8');

async function startDemo(fetchFile, search = '') {
  const elements = {};
  function element(selector) {
    elements[selector] ??= {
      value: '',
      style: {},
      addEventListener() {},
      classList: { add() {}, remove() {}, toggle() {} },
    };
    return elements[selector];
  }

  runInNewContext(demo, {
    document: {
      documentElement: { ...element('html'), setAttribute() {} },
      getElementById: () => null,
      querySelector: element,
      querySelectorAll: () => [],
    },
    location: { host: 'marked.js.org', search: '?options={}' + search },
    history: { replaceState() {} },
    window: { setTimeout() {} },
    fetch: async url => url.startsWith('./') ? fetchFile(url) : { ok: false },
    Worker: class { postMessage() {} },
    setTimeout() {},
  });
  await nextTurn();
  assert.equal(elements['#main'].style.display, 'block');
  return elements;
}

it('keeps the demo usable if the sample and quick reference cannot be fetched', async() => {
  const elements = await startDemo(() => { throw new Error('Offline'); });
  assert.equal(elements['#markdown'].value, '');
  assert.equal(elements['#quickref'].value, 'Quick reference unavailable.');
});

it('does not display HTTP error bodies as sample Markdown or quick reference', async() => {
  const elements = await startDemo(() => new Response('Not found', { status: 404 }));
  assert.equal(elements['#markdown'].value, '');
  assert.equal(elements['#quickref'].value, 'Quick reference unavailable.');
});

it('opens the editor before the quick reference arrives and keeps permalink text', async() => {
  let finish;
  const reference = new Promise(resolve => { finish = resolve; });
  const requested = [];
  const elements = await startDemo(url => {
    requested.push(url);
    return reference;
  }, '&text=Hello');
  assert.deepEqual(requested, ['./quickref.md']);
  assert.equal(elements['#markdown'].value, 'Hello');
  finish(new Response('Reference'));
  await nextTurn();
  assert.equal(elements['#quickref'].value, 'Reference');
});

it('still shows the sample and quick reference on a normal visit', async() => {
  const elements = await startDemo(url => new Response(url === './initial.md' ? 'Sample' : 'Reference'));
  assert.equal(elements['#markdown'].value, 'Sample');
  assert.equal(elements['#quickref'].value, 'Reference');
});
