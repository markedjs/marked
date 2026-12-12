import assert from 'node:assert';
import { readFile } from 'node:fs/promises';
import { it } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';

const demo = await readFile(new URL('../../docs/demo/demo.js', import.meta.url), 'utf8');

async function loadDemo({ loadDefaults = false, onPost } = {}) {
  const elements = {};
  const workers = [];
  const warnings = new Set();
  let poll;

  function element(selector) {
    if (elements[selector]) {
      return elements[selector];
    }
    const classes = new Set();
    elements[selector] = {
      style: {},
      animate() {},
      addEventListener(type, listener) {
        this[type] = listener;
      },
      classList: {
        add: name => classes.add(name),
        remove: name => classes.delete(name),
        contains: name => classes.has(name),
        toggle: (name, force) => force ? classes.add(name) : classes.delete(name),
      },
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
    location: {
      host: 'marked.js.org',
      search: '?text=Hello&version=commonmark' + (loadDefaults ? '' : '&options={}'),
    },
    history: { replaceState() {} },
    // Use the built-in versions so these tests don't depend on the release list.
    fetch: async() => ({ ok: true, text: async() => '', json: async() => ({ versions: [] }) }),
    Worker: class {
      constructor() {
        workers.push(this);
      }

      postMessage(message) {
        this.request = message;
        onPost?.(this);
      }

      reply(data) {
        this.onmessage({ data: { id: this.request.id, task: this.request.task, time: 1, ...data } });
      }

      terminate() {
        this.terminated = true;
      }
    },
    window: { setTimeout(callback) { poll = callback; } },
    setTimeout(callback) {
      warnings.add(callback);
      return callback;
    },
    clearTimeout: callback => warnings.delete(callback),
  });
  await nextTurn();
  return { elements, workers, warnings, poll: () => poll() };
}

it('shows a startup error when the selected demo version fails to load', async() => {
  const { elements, workers: [worker] } = await loadDemo({ loadDefaults: true });
  assert.equal(worker.request.task, 'defaults');
  assert.equal(worker.request.version, 'commonmark');
  worker.onerror(new Error('Cannot load commonmark'));
  await nextTurn();

  assert.ok(elements['#loading'].classList.contains('loadingError'));
  assert.equal(elements['#loading'].textContent, 'Failed to load marked. Refresh the page to try again.');
  assert.equal(worker.terminated, true);
});

it('handles a synchronous Worker reply', async() => {
  const { elements, warnings } = await loadDemo({
    onPost: worker => worker.reply({ parsed: 'Immediate result' }),
  });
  assert.equal(elements['#html'].value, 'Immediate result');
  assert.equal(warnings.size, 0);
});

it('cleans up a request when postMessage throws synchronously', async() => {
  const { elements, workers, warnings } = await loadDemo({
    onPost() { throw new Error('Could not send request'); },
  });
  assert.equal(elements['#html'].value, 'Could not send request');
  assert.equal(workers[0].terminated, true);
  assert.equal(warnings.size, 0);
});

it('supersedes an in-flight parse and ignores messages from the old Worker', async() => {
  const { elements, workers, poll } = await loadDemo();
  const first = workers[0];
  assert.equal(first.request.task, 'parse');
  elements['#markdown'].value = 'Replacement';
  elements['#markdown'].input();
  poll();
  await nextTurn();

  assert.equal(first.terminated, true);
  assert.equal(workers[1].request.markdown, 'Replacement');
  workers[1].reply({ parsed: 'New result' });
  first.reply({ parsed: 'Stale result' });
  first.onerror(new Error('Stale failure'));
  assert.equal(elements['#html'].value, 'New result');
});

it('keeps a slow request pending and renders its late reply', async() => {
  const { elements, workers, warnings } = await loadDemo();
  const [warn] = warnings;
  warnings.delete(warn);
  warn();
  assert.equal(elements['#html'].value, 'Marked has taken longer than 1 second to respond...');
  assert.ok(elements['#preview'].classList.contains('error'));

  workers[0].reply({ parsed: 'Late result', lexed: 'Tokens' });
  assert.equal(elements['#html'].value, 'Late result');
  assert.equal(elements['#lexer'].value, 'Tokens');
  assert.ok(!elements['#preview'].classList.contains('error'));
  assert.equal(warnings.size, 0);
});

it('recovers from a Worker error after startup when a working version is selected', async() => {
  const { elements, workers, poll } = await loadDemo();
  assert.equal(elements['#main'].style.display, 'block');
  workers[0].onerror();
  assert.equal(elements['#html'].value, 'There was an error in the Worker');
  assert.ok(elements['#html'].classList.contains('error'));

  elements['#markedVersion'].value = 'master';
  elements['#markedVersion'].change();
  poll();
  assert.equal(workers[1].request.version, '../');
  workers[1].reply({ parsed: 'Recovered' });
  assert.equal(elements['#html'].value, 'Recovered');
  assert.ok(!elements['#html'].classList.contains('error'));
});
