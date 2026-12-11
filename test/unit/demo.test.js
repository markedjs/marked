import assert from 'node:assert';
import { readFile } from 'node:fs/promises';
import { it } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';

it('shows a startup error when the selected demo version fails to load', async() => {
  const demo = await readFile(new URL('../../docs/demo/demo.js', import.meta.url), 'utf8');
  const emptyElement = {
    addEventListener() {},
    appendChild() {},
    add() {},
    setAttribute() {},
    classList: { add() {}, remove() {} },
  };
  const loading = { textContent: 'Loading...', classList: { add() {} } };
  const selectedVersion = { ...emptyElement };
  const worker = {};

  runInNewContext(demo, {
    document: {
      documentElement: emptyElement,
      getElementById: () => null,
      querySelector: (selector) => {
        if (selector === '#loading') {
          return loading;
        }
        return selector === '#markedVersion' ? selectedVersion : { ...emptyElement };
      },
      querySelectorAll: () => [],
      createElement: () => ({}),
    },
    location: { host: 'marked.js.org', search: '?text=Hello&version=18.3.0' },
    window: {},
    fetch: async() => ({
      ok: true,
      text: async() => '',
      json: async() => ({ versions: ['18.3.0'], tags: { latest: '18.3.0' } }),
    }),
    Option: class {},
    Worker: class {
      postMessage(message) {
        worker.request = message;
        worker.fail = this.onerror;
      }

      terminate() {
        worker.terminated = true;
      }
    },
    clearTimeout,
  });
  await nextTurn();
  assert.equal(worker.request.task, 'defaults');
  assert.equal(worker.request.version, 'https://cdn.jsdelivr.net/npm/marked@18.3.0');

  worker.fail(new Error('Cannot load that version of marked'));
  await nextTurn();

  assert.equal(loading.textContent, 'Failed to load marked. Refresh the page to try again.');
  assert.equal(worker.terminated, true);
});
