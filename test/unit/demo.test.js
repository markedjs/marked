import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createContext, runInContext, runInNewContext } from 'node:vm';
import { marked } from '../../lib/marked.esm.js';

const demo = await readFile(new URL('../../docs/demo/demo.js', import.meta.url), 'utf8');
const demoHtml = await readFile(new URL('../../docs/demo/index.html', import.meta.url), 'utf8');
const demoWorker = await readFile(new URL('../../docs/demo/worker.js', import.meta.url), 'utf8');

async function loadDemo({ search, loadDefaults = false, fetch: customFetch, onCreate, onPost, matchMedia, replaceState = () => {} } = {}) {
  const elements = {};
  const panes = ['preview', 'html', 'lexer', 'quickref'].map(id => ({ id, style: {} }));
  const workers = [];
  const warnings = new Set();
  const timeouts = [];
  let poll;

  function element(selector) {
    if (elements[selector]) {
      return elements[selector];
    }
    const classes = new Set();
    elements[selector] = {
      value: '',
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
  element('#outputType').value = 'preview';
  element('#markedVersion').add = () => {};

  const context = {
    document: {
      documentElement: { ...element('html'), setAttribute() {} },
      getElementById: () => null,
      querySelector: element,
      querySelectorAll: selector => selector === '.pane' ? panes : [],
    },
    location: {
      host: 'marked.js.org',
      search: search ?? '?text=Hello&version=commonmark' + (loadDefaults ? '' : '&options={}'),
    },
    history: { replaceState },
    Option: class {},
    // Use the built-in versions so these tests don't depend on the release list.
    fetch: customFetch ?? (async() => ({ ok: false, text: async() => '' })),
    Worker: class {
      constructor() {
        onCreate?.();
        workers.push(this);
      }

      postMessage(message) {
        this.request = message;
        onPost?.(this);
      }

      reply(data) {
        this.onmessage({ data: clone({ id: this.request.id, task: this.request.task, time: 1, ...data }) });
      }

      terminate() {
        this.terminated = true;
      }
    },
    window: { matchMedia, setTimeout(callback) { poll = callback; } },
    setTimeout(callback, delay) {
      warnings.add(callback);
      timeouts.push({ callback, delay, cleared: false });
      return callback;
    },
    clearTimeout(callback) {
      warnings.delete(callback);
      const entry = timeouts.find(t => t.callback === callback);
      if (entry) {
        entry.cleared = true;
      }
    },
  };
  // Worker messages are cloned into the receiving window's realm.
  const clone = runInNewContext('value => JSON.parse(JSON.stringify(value))', context);
  runInNewContext(demo, context);
  await nextTurn();
  return { elements, panes, workers, warnings, timeouts, poll: () => poll() };
}

describe('demo', () => {
  describe('worker', () => {
    it('uses the newly loaded bundle when switching from a global to a CommonJS release', async() => {
      const context = {
        fetch: async(file) => {
          if (file === 'missing.js') return new Response('', { status: 404 });
          if (file === 'empty.js') return new Response('');
          return new Response(file === 'first.js'
            ? 'globalThis.marked = { version: "first" };'
            : 'module.exports = { version: "second" };');
        },
      };
      runInNewContext(demoWorker, context);

      const first = await context.fetchMarked('first.js')();
      const second = await context.fetchMarked('second.js')();
      assert.equal(first.version, 'first');
      assert.equal(second.version, 'second');
      await assert.rejects(context.fetchMarked('missing.js')(), /missing.js/);
      await assert.rejects(context.fetchMarked('empty.js')(), /empty.js/);
    });

    it('ignores hooks and inherited option keys in mergeOptions', async() => {
      let pending;
      const context = {
        testMarked: marked,
        fetch: async() => new Response('globalThis.marked = testMarked;'),
        postMessage(data) {
          pending?.(data);
        },
        console,
      };
      runInNewContext(demoWorker, context);
      const send = (data) => new Promise(resolve => {
        pending = resolve;
        context.onmessage({ data });
      });

      const res = await send({
        id: 1,
        task: 'parse',
        version: 'local-marked',
        markdown: '*foo*\nbar',
        options: {
          hooks: { emStrongMask: 123 },
          breaks: true,
        },
      });
      assert.equal(res.parsed, '<p><em>foo</em><br>bar</p>\n');

      const inheritedOptions = Object.assign(Object.create({ breaks: true }), {});
      const inheritedRes = await send({
        id: 2,
        task: 'parse',
        version: 'local-marked',
        markdown: 'foo\nbar',
        options: inheritedOptions,
      });
      assert.equal(inheritedRes.parsed, '<p>foo\nbar</p>\n');
    });

    it('isolates overlapping requests from global version changes and duplicate bundle loads', async(t) => {
      let releaseBundle;
      let finishGithub;
      const bundleFetches = [];
      const replies = [];
      const rejections = [];
      const context = createContext({
        testMarked: marked,
        fetch: (url) => {
          if (url === 'https://api.github.com/markdown') {
            return new Promise((resolve) => {
              finishGithub = () => resolve(new Response('<p>GitHub preview</p>'));
            });
          }
          bundleFetches.push(url);
          return new Promise((resolve) => {
            releaseBundle = () => resolve(new Response('globalThis.marked = testMarked;'));
          });
        },
        postMessage(data) {
          replies.push(data);
        },
        console: { error() {} },
      });
      runInContext(demoWorker, context);
      const onUnhandled = (reason) => {
        rejections.push(reason);
      };
      process.on('unhandledRejection', onUnhandled);
      t.after(() => process.off('unhandledRejection', onUnhandled));

      // Clear requests defaults for a release bundle while the user switches to GFM Readme.
      context.onmessage({ data: { id: 1, task: 'defaults', version: 'release-a' } });
      context.onmessage({ data: { id: 2, task: 'parse', version: 'gfm-readme', markdown: 'Hello', options: {} } });
      assert.equal(runInContext('loadingVersions.has("gfm-readme")', context), false);
      assert.equal(runInContext('loadingVersions.has("release-a")', context), true);
      await nextTurn();
      releaseBundle();
      await nextTurn();
      finishGithub();
      await nextTurn();

      const gfmReply = replies.find(r => r.id === 2);
      assert.equal(gfmReply?.version, 'gfm-readme');
      assert.equal(gfmReply?.parsed, '<p>GitHub preview</p>');

      // Editing options while Clear is still downloading the same release only fetches the bundle once.
      bundleFetches.length = 0;
      context.onmessage({ data: { id: 3, task: 'defaults', version: 'release-b' } });
      context.onmessage({
        data: { id: 4, task: 'parse', version: 'release-b', markdown: 'one\ntwo', options: { breaks: true } },
      });
      await nextTurn();
      releaseBundle();
      await nextTurn();

      assert.deepEqual(bundleFetches, ['release-b/marked.min.js']);
      assert.equal(replies.find(r => r.id === 4)?.parsed, '<p>one<br>two</p>\n');
      assert.deepEqual(rejections, []);
    });

    it('ignores load failures from a superseded defaults request after switching versions', async(t) => {
      let failSlowRelease = false;
      const pendingRejects = [];
      const postedMessages = [];
      const retryFetches = [];
      const workerContext = {
        testMarked: marked,
        fetch: (url) => {
          if (url.startsWith('https://cdn.jsdelivr.net/npm/marked@18.4.5/')) {
            if (failSlowRelease) {
              return Promise.reject(new Error('CDN unreachable'));
            }
            return new Promise((_, reject) => {
              pendingRejects.push(reject);
            });
          }
          return Promise.resolve(new Response('globalThis.marked = testMarked;'));
        },
        console: { error() {} },
      };
      runInNewContext(demoWorker, workerContext);

      let activeWorker;
      const onUnhandled = (reason) => {
        try {
          workerContext.onunhandledrejection({ reason });
        } catch(err) {
          activeWorker?.onerror?.(err);
        }
      };
      process.on('unhandledRejection', onUnhandled);
      t.after(() => process.off('unhandledRejection', onUnhandled));

      const { elements, poll } = await loadDemo({
        search: '?text=Initial&version=master&options={}',
        fetch: async() => Response.json({ versions: ['18.4.5'], tags: { latest: '18.4.5' } }),
        onPost(worker) {
          activeWorker = worker;
          workerContext.postMessage = (data) => {
            postedMessages.push(JSON.parse(JSON.stringify(data)));
            worker.onmessage?.({ data });
          };
          queueMicrotask(() => workerContext.onmessage({ data: worker.request }));
        },
      });
      await nextTurn();
      assert.equal(elements['#html'].value, '<p>Initial</p>\n');

      // Clear switches to 18.4.5 and requests its defaults; user switches back to master before CDN fails.
      elements['#clear'].click();
      const supersededDefaultsId = activeWorker.request.id;
      await nextTurn();
      elements['#markedVersion'].value = 'master';
      elements['#markedVersion'].change();
      elements['#markdown'].value = '# Still working';
      elements['#markdown'].input();
      poll();
      await nextTurn();
      assert.equal(elements['#html'].value, '<h1>Still working</h1>\n');

      failSlowRelease = true;
      for (const reject of pendingRejects) {
        reject(new Error('CDN unreachable'));
      }
      await nextTurn();
      await nextTurn();

      assert.deepEqual(
        postedMessages.find(m => m.id === supersededDefaultsId),
        { id: supersededDefaultsId, task: 'defaults', defaults: {} },
      );
      assert.equal(elements['#html'].value, '<h1>Still working</h1>\n');
      assert.ok(!elements['#preview'].classList.contains('error'));

      // Selecting 18.4.5 again retries loading once the CDN recovers instead of reusing the failed promise.
      failSlowRelease = false;
      pendingRejects.length = 0;
      workerContext.fetch = (url) => {
        retryFetches.push(url);
        return Promise.resolve(new Response('globalThis.marked = testMarked;'));
      };
      elements['#markedVersion'].value = '18.4.5';
      elements['#markedVersion'].change();
      elements['#markdown'].value = '# Retried';
      elements['#markdown'].input();
      poll();
      await nextTurn();
      await nextTurn();

      assert.deepEqual(retryFetches, ['https://cdn.jsdelivr.net/npm/marked@18.4.5/marked.min.js']);
      assert.equal(elements['#html'].value, '<h1>Retried</h1>\n');
      assert.ok(!elements['#preview'].classList.contains('error'));
    });

    it('propagates load failures for the active request through onunhandledrejection to worker.onerror', async(t) => {
      const postedMessages = [];
      const createWorkerRuntime = () => {
        const ctx = {
          testMarked: marked,
          fetch: (url) => {
            if (url.startsWith('https://cdn.jsdelivr.net/npm/marked@18.4.5/')) {
              return Promise.reject(new Error('CDN unreachable'));
            }
            return Promise.resolve(new Response('globalThis.marked = testMarked;'));
          },
          console: { error() {} },
        };
        runInNewContext(demoWorker, ctx);
        return ctx;
      };

      let workerContext = createWorkerRuntime();
      let activeWorker;
      const savedUnhandledListeners = process.listeners('unhandledRejection');
      process.removeAllListeners('unhandledRejection');
      const onUnhandled = (reason) => {
        try {
          workerContext.onunhandledrejection({ reason });
        } catch(err) {
          activeWorker?.onerror?.(err);
        }
      };
      process.on('unhandledRejection', onUnhandled);
      t.after(() => {
        process.removeAllListeners('unhandledRejection');
        for (const listener of savedUnhandledListeners) {
          process.on('unhandledRejection', listener);
        }
      });

      const { elements, workers, poll } = await loadDemo({
        search: '?text=Initial&version=master&options={}',
        fetch: async() => Response.json({ versions: ['18.4.5'], tags: { latest: '18.4.5' } }),
        onCreate() {
          workerContext = createWorkerRuntime();
        },
        onPost(worker) {
          activeWorker = worker;
          const ctx = workerContext;
          const request = worker.request;
          ctx.postMessage = (data) => {
            postedMessages.push(JSON.parse(JSON.stringify(data)));
            worker.onmessage?.({ data });
          };
          queueMicrotask(() => ctx.onmessage({ data: request }));
        },
      });
      await nextTurn();
      assert.equal(elements['#html'].value, '<p>Initial</p>\n');

      // 1. Direct active parse load failure when switching to an unloadable version.
      const failingParseWorker = activeWorker;
      elements['#markedVersion'].value = '18.4.5';
      elements['#markedVersion'].change();
      poll();
      for (let i = 0; i < 10 && !failingParseWorker.terminated; i++) {
        await nextTurn();
      }

      assert.equal(elements['#html'].value, 'Cannot load that version of marked');
      assert.ok(elements['#preview'].classList.contains('error'));
      assert.equal(workers[0].terminated, true);

      // Recover on master, then trigger a shared failing loadingVersions promise (Clear defaults + options edit parse).
      elements['#markedVersion'].value = 'master';
      elements['#markedVersion'].change();
      poll();
      await nextTurn();
      await nextTurn();
      assert.equal(elements['#html'].value, '<p>Initial</p>\n');
      assert.ok(!elements['#preview'].classList.contains('error'));

      postedMessages.length = 0;
      elements['#clear'].click();
      const defaultsRequestId = activeWorker.request.id;
      const sharedFailureWorker = activeWorker;
      elements['#options'].value = '{"breaks":true}';
      elements['#options'].input();
      poll();
      assert.equal(sharedFailureWorker.request.task, 'parse');
      for (let i = 0; i < 10 && !sharedFailureWorker.terminated; i++) {
        await nextTurn();
      }

      assert.deepEqual(
        postedMessages.find(m => m.id === defaultsRequestId),
        { id: defaultsRequestId, task: 'defaults', defaults: {} },
      );
      assert.equal(elements['#html'].value, 'Cannot load that version of marked');
      assert.ok(elements['#preview'].classList.contains('error'));
      assert.equal(sharedFailureWorker.terminated, true);
    });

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

    it('shows an error when Worker construction fails on a link with options', async() => {
      const { elements, workers } = await loadDemo({
        onCreate() { throw new Error('Worker unavailable'); },
      });
      assert.equal(workers.length, 0);
      assert.equal(elements['#html'].value, 'Failed to start the Worker. Try opening the demo in its own tab.');
      assert.ok(elements['#preview'].classList.contains('error'));
    });

    it('retries Worker construction on the next edit with the same text', async() => {
      let attempts = 0;
      const { elements, workers, poll } = await loadDemo({
        onCreate() {
          if (++attempts === 1) throw new Error('Worker unavailable');
        },
      });
      poll();
      assert.equal(attempts, 1);
      assert.ok(elements['#preview'].classList.contains('error'));

      elements['#markdown'].input();
      poll();
      assert.equal(attempts, 2);
      assert.equal(workers[0].request.markdown, 'Hello');
      workers[0].reply({ parsed: '<p>Hello</p>' });
      assert.equal(elements['#html'].value, '<p>Hello</p>');
      assert.ok(!elements['#preview'].classList.contains('error'));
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

    it('distinguishes Markdown whitespace from leading options whitespace', async() => {
      const requests = [];
      const { elements, poll } = await loadDemo({
        search: '?text=Hello&version=master&options=%20%7B%7D',
        onPost(worker) {
          requests.push(worker.request.markdown);
          worker.reply({ parsed: worker.request.markdown });
        },
      });

      elements['#markdown'].value = 'Hello ';
      elements['#markdown'].input();
      elements['#options'].value = '{}';
      elements['#options'].input();
      poll();
      assert.deepEqual(requests, ['Hello', 'Hello ']);

      elements['#markdown'].input();
      poll();
      assert.equal(requests.length, 2);
    });

    it('keeps an in-flight parse when the preview iframe loads', async() => {
      const { elements, workers, poll } = await loadDemo();
      const body = {};
      const iframe = elements['#preview iframe'];
      iframe.contentDocument = { body };
      iframe.load();
      poll();

      assert.equal(workers.length, 1);
      workers[0].reply({ parsed: '<p>Hello</p>' });
      assert.equal(body.innerHTML, '<p>Hello</p>');
    });

    it('restores the preview on iframe load without sending a pending GFM edit early', async() => {
      const requests = [];
      const { elements, workers: [worker], timeouts, poll } = await loadDemo({
        search: '?text=Hello&version=gfm-readme&options={}',
        onPost: w => requests.push(w.request.markdown),
      });
      worker.reply({ parsed: '<p>Hello</p>' });
      elements['#markdown'].value = 'Edited';
      elements['#markdown'].input();

      const body = {};
      const iframe = elements['#preview iframe'];
      iframe.contentDocument = { body };
      iframe.load();
      poll();
      assert.deepEqual(requests, ['Hello']);
      assert.equal(body.innerHTML, '<p>Hello</p>');

      timeouts.findLast(t => t.delay === 500).callback();
      poll();
      assert.deepEqual(requests, ['Hello', 'Edited']);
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

    it('waits for the sample before parsing when defaults arrive first', async() => {
      let finishSample;
      const sample = new Promise(resolve => { finishSample = resolve; });
      const requests = [];
      const { workers, elements } = await loadDemo({
        search: '',
        fetch: async path => path === './initial.md' ? sample : { ok: false },
        onPost: worker => requests.push(worker.request),
      });

      workers[0].reply({ defaults: { gfm: true } });
      await nextTurn();
      assert.deepEqual(requests.map(request => request.task), ['defaults']);

      finishSample(new Response('Sample'));
      await nextTurn();
      assert.equal(workers.length, 1);
      assert.deepEqual(requests.map(request => request.task), ['defaults', 'parse']);
      assert.equal(requests[1].markdown, 'Sample');
      workers[0].reply({ parsed: '<p>Sample</p>' });
      assert.equal(elements['#html'].value, '<p>Sample</p>');
    });

    it('loads defaults before parsing on startup without replacing the Worker', async() => {
      const requests = [];
      const { workers } = await loadDemo({
        search: '?text=Hello&version=master',
        onPost: worker => requests.push(worker.request),
      });
      const [worker] = workers;
      assert.deepEqual(requests.map(request => request.task), ['defaults']);
      worker.reply({ defaults: { gfm: true } });
      await nextTurn();

      assert.equal(workers.length, 1);
      assert.ok(!worker.terminated);
      assert.deepEqual(requests.map(request => request.task), ['defaults', 'parse']);
      assert.equal(requests[1].options.gfm, true);
    });

    it('parses Clear defaults once when the Worker replies before polling', async() => {
      const requests = [];
      const { elements, workers, poll } = await loadDemo({
        search: '?text=Hello&version=master&options={"gfm":false}',
        onPost: worker => requests.push(worker.request),
      });
      const [worker] = workers;
      worker.reply({ parsed: 'Initial preview' });
      elements['#clear'].click();
      assert.deepEqual(requests.map(request => request.task), ['parse', 'defaults']);

      worker.reply({ defaults: { gfm: true } });
      await nextTurn();
      poll();

      assert.equal(workers.length, 1);
      assert.ok(!worker.terminated);
      assert.deepEqual(requests.map(request => request.task), ['parse', 'defaults', 'parse']);
      assert.equal(requests[2].markdown, '');
      assert.equal(requests[2].options.gfm, true);
    });

    it('clears the preview when Clear cancels a parse of the same input', async() => {
      const { elements, workers, poll } = await loadDemo({ search: '?text=Hello&version=master&options={}' });
      const [worker] = workers;
      worker.reply({ parsed: '<p>Hello</p>' });

      elements['#markdown'].value = '';
      elements['#markdown'].input();
      poll();
      assert.equal(worker.request.task, 'parse');
      assert.equal(worker.request.markdown, '');

      elements['#clear'].click();
      assert.equal(worker.terminated, true);
      const replacement = workers[1];
      assert.equal(replacement.request.task, 'defaults');

      replacement.reply({ defaults: {} });
      assert.equal(replacement.request.task, 'parse');
      assert.equal(replacement.request.markdown, '');
      replacement.reply({ parsed: '' });
      assert.equal(elements['#html'].value, '');
    });

    it('waits for Clear defaults when polling runs before the Worker replies', async() => {
      const requests = [];
      const { elements, workers, timeouts, poll } = await loadDemo({
        search: '?text=Hello&version=gfm-readme&options={"gfm":false}',
        onPost: worker => requests.push(worker.request),
      });
      const [worker] = workers;
      worker.reply({ parsed: 'Initial preview' });
      elements['#markdown'].value = 'Edited';
      elements['#markdown'].input();
      const debounce = timeouts.findLast(t => t.delay === 500);

      elements['#clear'].click();
      poll();
      assert.equal(debounce.cleared, true);
      assert.deepEqual(requests.map(request => request.task), ['parse', 'defaults']);

      worker.reply({ defaults: { gfm: true } });
      await nextTurn();

      assert.equal(workers.length, 1);
      assert.ok(!worker.terminated);
      assert.deepEqual(requests.map(request => request.task), ['parse', 'defaults', 'parse']);
      assert.equal(requests[2].markdown, '');
      assert.equal(requests[2].options.gfm, true);
    });

    it('clears the permalink even if the Worker fails to load defaults', async() => {
      let url;
      const { elements, workers: [worker], poll } = await loadDemo({
        replaceState(state, title, href) { url = href; },
      });
      worker.reply({ parsed: 'Hello' });

      elements['#clear'].click();
      assert.equal(worker.request.task, 'defaults');
      worker.onerror(new Error('Cannot load that version of marked'));
      await nextTurn();
      poll();

      assert.equal(elements['#permalink'].href, '?text=&options=%7B%7D&version=master');
      assert.equal(url, elements['#permalink'].href);
    });

    it('keeps options edited while Clear is loading defaults', async() => {
      const { elements, workers: [worker], poll } = await loadDemo();
      worker.reply({ parsed: 'Initial preview' });
      elements['#clear'].click();
      const defaults = worker.request;
      elements['#markdown'].value = 'Edited';
      elements['#markdown'].input();
      poll();
      assert.equal(worker.request.task, 'defaults');

      elements['#options'].value = '{"breaks":true}';
      elements['#options'].input();
      poll();
      assert.equal(worker.request.markdown, 'Edited');
      assert.equal(worker.request.options.breaks, true);
      worker.reply({ ...defaults, defaults: { breaks: false } });
      await nextTurn();
      assert.equal(elements['#options'].value, '{"breaks":true}');
      poll();
      assert.equal(worker.request.options.breaks, true);
    });

    it('discards Clear defaults after another parser is selected', async() => {
      const { elements, workers: [worker], poll } = await loadDemo({
        search: '?text=Hello&options={"gfm":false}',
      });
      worker.reply({ parsed: 'Initial preview' });
      elements['#clear'].click();
      assert.equal(worker.request.version, '../');
      const defaults = worker.request;
      elements['#markdown'].value = 'Edited';
      elements['#markdown'].input();
      poll();
      assert.equal(worker.request.task, 'defaults');

      elements['#markedVersion'].value = 'commonmark';
      elements['#markedVersion'].change();
      poll();
      assert.equal(worker.request.markdown, 'Edited');
      assert.equal(worker.request.version, 'commonmark');
      worker.reply({ ...defaults, defaults: { gfm: true } });
      await nextTurn();
      poll();
      assert.equal(worker.request.version, 'commonmark');
      assert.equal(elements['#options'].value, '{"gfm":false}');
      assert.equal(worker.request.options.gfm, false);
    });

    it('retries the latest edit after Clear fails to load defaults', async() => {
      const { elements, workers, poll } = await loadDemo();
      workers[0].reply({ parsed: 'Initial preview' });
      elements['#clear'].click();
      elements['#markdown'].value = 'Retry';
      elements['#markdown'].input();
      poll();
      assert.equal(workers[0].request.task, 'defaults');
      workers[0].onerror(new Error('Failed to load defaults'));
      await nextTurn();

      elements['#markdown'].input();
      poll();
      assert.equal(workers[1].request.task, 'parse');
      assert.equal(workers[1].request.markdown, 'Retry');
      workers[1].reply({ parsed: 'Recovered' });
      assert.equal(elements['#html'].value, 'Recovered');
      assert.ok(!elements['#preview'].classList.contains('error'));
    });

    for (const gfm of [false, true]) {
      it(`waits for Clear defaults across consecutive edits (initial gfm: ${gfm})`, async() => {
        const requests = [];
        const { elements, workers, poll } = await loadDemo({
          search: '?text=Hello&version=commonmark&options=' + encodeURIComponent(JSON.stringify({ gfm }, null, ' ')),
          onPost: worker => requests.push(worker.request.task),
        });
        const [worker] = workers;
        worker.reply({ parsed: 'Initial preview' });
        elements['#clear'].click();

        for (const text of ['- [x]', '- [x] I', '- [x] Item']) {
          elements['#markdown'].value = text;
          elements['#markdown'].input();
          poll();
          assert.equal(new URLSearchParams(elements['#permalink'].href).get('text'), text);
        }

        assert.equal(workers.length, 1);
        assert.deepEqual(requests, ['parse', 'defaults']);
        worker.reply({ defaults: { gfm: true } });
        poll();
        assert.deepEqual(requests, ['parse', 'defaults', 'parse']);
        assert.equal(worker.request.markdown, '- [x] Item');
        assert.equal(worker.request.options.gfm, true);
        worker.reply({ parsed: 'Latest preview' });
        assert.equal(elements['#html'].value, 'Latest preview');
      });
    }

    it('keeps a slow request pending and renders its late reply', async() => {
      const { elements, workers, warnings, poll } = await loadDemo();
      const [warn] = warnings;
      warnings.delete(warn);
      warn();
      assert.equal(elements['#html'].value, 'Marked has taken longer than 1 second to respond...');
      assert.ok(elements['#preview'].classList.contains('error'));

      elements['#markdown'].input();
      poll();
      assert.equal(workers.length, 1);
      workers[0].reply({ parsed: 'Late result', lexed: 'Tokens' });
      assert.equal(elements['#html'].value, 'Late result');
      assert.equal(elements['#lexer'].value, 'Tokens');
      assert.ok(!elements['#preview'].classList.contains('error'));
      assert.equal(warnings.size, 0);
    });

    it('retries the same input after a Worker failure on the next edit', async() => {
      const { elements, workers, poll } = await loadDemo();
      workers[0].onerror();
      poll();
      assert.equal(workers.length, 1);

      elements['#markdown'].input();
      poll();
      assert.equal(workers.length, 2);
      workers[1].reply({ parsed: 'Recovered' });
      assert.equal(elements['#html'].value, 'Recovered');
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

    it('renders parser and Worker errors as plain text in the preview iframe', async() => {
      const body = { innerHTML: '', textContent: '' };
      const { elements, workers, poll } = await loadDemo();
      elements['#preview iframe'].contentDocument = { body };

      workers[0].reply({ error: true, parsed: 'Error: <a href="https://example.com">blocked</a>', lexed: '' });
      assert.equal(body.textContent, 'Error: <a href="https://example.com">blocked</a>');
      assert.equal(body.innerHTML, '');

      workers[0].onerror(new Error('Unexpected <token>'));
      assert.equal(body.textContent, 'Unexpected <token>');
      assert.equal(body.innerHTML, '');

      body.textContent = '';
      elements['#preview iframe'].load();
      assert.equal(body.textContent, 'Unexpected <token>');
      assert.equal(body.innerHTML, '');

      elements['#markedVersion'].value = 'master';
      elements['#markedVersion'].change();
      poll();
      workers[1].reply({ parsed: '<p>Recovered</p>', lexed: '' });
      assert.equal(body.innerHTML, '<p>Recovered</p>');
    });
  });

  it('explains invalid options from a permalink and clears the message after correction', async() => {
    const { elements, poll } = await loadDemo({ search: '?text=Hello&options=[]' });
    const options = elements['#options'];
    const status = elements['#optionsStatus'];
    assert.equal(options.ariaInvalid, 'true');
    assert.match(status.textContent, /JSON object/);
    assert.match(demoHtml, /<textarea id="options"[^>]*aria-describedby="optionsStatus"/);
    assert.match(demoHtml, /id="optionsStatus" role="status"/);

    options.value = '{';
    options.input();
    poll();
    assert.equal(options.ariaInvalid, 'true');

    options.value = '{}';
    options.input();
    poll();
    assert.equal(options.ariaInvalid, 'false');
    assert.equal(status.textContent, '');
  });

  it('updates response time without pulsing when reduced motion is requested', async(t) => {
    const motion = { matches: true };
    const { elements, workers: [worker], poll } = await loadDemo({
      search: '?text=Hello&options={}',
      matchMedia: query => query === '(prefers-reduced-motion: reduce)' ? motion : { matches: false },
    });
    const timer = elements['#responseTime'];
    const animate = t.mock.method(timer, 'animate');

    worker.reply({ parsed: 'Hello', time: 12 });
    assert.equal(timer.textContent, '12ms');
    assert.equal(animate.mock.callCount(), 0);

    motion.matches = false;
    elements['#markdown'].value = 'Updated';
    elements['#markdown'].input();
    poll();
    worker.reply({ parsed: 'Updated', time: 34 });
    assert.equal(timer.textContent, '34ms');
    assert.equal(animate.mock.callCount(), 1);
  });

  describe('files', () => {
    async function startDemo(fetchFile, search = '') {
      const { elements } = await loadDemo({
        search: '?options={}' + search,
        fetch: async url => url.startsWith('./') ? fetchFile(url) : { ok: false },
      });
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
  });

  describe('permalinks', () => {
    async function openLink(search) {
      const { elements, panes } = await loadDemo({ search });
      assert.equal(elements['#main'].style.display, 'block');
      return {
        text: elements['#markdown'].value,
        options: elements['#options'].value,
        output: panes.filter(pane => pane.style.display === '').map(pane => pane.id),
        link: elements['#permalink'].href,
      };
    }

    it('opens long HTML output at the top and preserves the scroll position on edits', async() => {
      const { elements, panes, workers: [worker], poll } = await loadDemo({
        search: '?text=Hello&options={}&outputType=html',
      });
      const pane = panes.find(pane => pane.id === 'html');
      pane.clientHeight = 100;
      pane.scrollTop = 0;
      Object.defineProperty(pane, 'scrollHeight', {
        get: () => Math.max(pane.clientHeight, elements['#html'].value.length),
      });

      worker.reply({ parsed: 'a'.repeat(500) });
      assert.equal(pane.scrollTop, 0);

      pane.scrollTop = 200;
      elements['#markdown'].value = 'Updated';
      elements['#markdown'].input();
      poll();
      worker.reply({ parsed: 'b'.repeat(900) });
      assert.equal(pane.scrollTop, 400);
    });

    async function loadPreview(options) {
      const page = await loadDemo(options);
      const { elements, workers, warnings, poll } = page;
      const body = {
        clientHeight: 100,
        scrollTop: 0,
        innerHTML: '',
        get scrollHeight() {
          return Math.max(this.clientHeight, this.innerHTML.length);
        },
      };
      elements['#preview iframe'].contentDocument = { body };

      function edit(text) {
        elements['#markdown'].value = text;
        elements['#markdown'].input();
        poll();
      }

      function warn() {
        const [warning] = warnings;
        warnings.delete(warning);
        warning();
      }

      workers[0].reply({ parsed: 'a'.repeat(500) });
      assert.equal(body.scrollTop, 0);
      body.scrollTop = 200;
      return { ...page, body, edit, warn };
    }

    async function startSlowEdit(options) {
      const page = await loadPreview(options);
      page.edit('Slow edit');
      page.warn();
      assert.equal(page.body.scrollTop, 0);
      return page;
    }

    function checkPreviewAtTop(worker, body) {
      const parsed = 'b'.repeat(900);
      worker.reply({ parsed });
      assert.equal(body.innerHTML, parsed);
      assert.equal(body.scrollTop, 0);
    }

    it('preserves the scroll percentage inside the preview iframe on edits', async() => {
      const { body, workers: [worker], edit } = await loadPreview();
      edit('Updated');
      worker.reply({ parsed: 'b'.repeat(900) });
      assert.equal(body.scrollTop, 400);
    });

    it('restores the preview scroll position only once after repeated warnings', async() => {
      const { body, workers: [worker], edit, warn } = await startSlowEdit();
      warn();
      assert.equal(body.scrollTop, 0);
      worker.reply({ parsed: 'b'.repeat(1300) });
      assert.equal(body.scrollTop, 600);

      body.scrollTop = 300;
      edit('Next edit');
      worker.reply({ parsed: 'c'.repeat(900) });
      assert.equal(body.scrollTop, 200);
    });

    it('keeps HTML Source at the top when switching panes during a warning', async() => {
      const { elements, panes, workers: [worker] } = await startSlowEdit();
      const html = panes.find(pane => pane.id === 'html');
      Object.assign(html, { clientHeight: 100, scrollHeight: 900, scrollTop: 0 });
      elements['#outputType'].value = 'html';
      elements['#outputType'].change();
      const parsed = 'b'.repeat(900);
      worker.reply({ parsed });
      assert.deepEqual(panes.filter(pane => pane.style.display === ''), [html]);
      assert.equal(elements['#html'].value, parsed);
      assert.equal(html.scrollTop, 0);
    });

    it('leaves Quick Reference where the reader scrolls during a slow parse', async() => {
      const { panes, workers: [worker], edit, warn } = await loadPreview({
        search: '?text=Hello&options={}&outputType=quickref',
      });
      const quickref = panes.find(pane => pane.id === 'quickref');
      Object.assign(quickref, { clientHeight: 100, scrollHeight: 900, scrollTop: 200 });

      edit('Slow edit');
      warn();
      assert.equal(quickref.scrollTop, 200);
      quickref.scrollTop = 500;
      warn();
      assert.equal(quickref.scrollTop, 500);
      worker.reply({ parsed: 'Updated' });
      assert.equal(quickref.scrollTop, 500);
    });

    it('discards the saved scroll position when clearing during a warning', async() => {
      const { body, elements, workers } = await startSlowEdit();
      elements['#clear'].click();
      const replacement = workers[1];
      elements['#markdown'].value = 'After clear';
      elements['#markdown'].input();
      replacement.reply({ defaults: {} });
      assert.equal(replacement.request.markdown, 'After clear');
      checkPreviewAtTop(replacement, body);
    });

    it('discards the saved scroll position when the Worker fails during a warning', async() => {
      const { body, workers, edit } = await startSlowEdit();
      workers[0].onerror(new Error('Worker failed'));
      edit('Retry');
      checkPreviewAtTop(workers[1], body);
    });

    it('discards the saved scroll position when the replacement Worker fails to start', async(t) => {
      const onCreate = t.mock.fn();
      const { body, workers, edit } = await startSlowEdit({ onCreate });
      onCreate.mock.mockImplementationOnce(() => { throw new Error('Worker unavailable'); });
      edit('Replace slow parse');
      edit('Retry');
      checkPreviewAtTop(workers[1], body);
    });

    it('uses the current edit when opening the permalink before the GFM debounce ends', async() => {
      const requests = [];
      let url;
      const { elements, workers: [worker], timeouts, poll } = await loadDemo({
        search: '?text=Hello&options={}&version=gfm-readme',
        replaceState(state, title, href) { url = href; },
        onPost: w => requests.push(w.request.markdown),
      });
      worker.reply({ parsed: '<p>Hello</p>' });

      const link = elements['#permalink'];
      for (const event of ['click', 'auxclick', 'contextmenu']) {
        const text = 'New & ' + event;
        elements['#markdown'].value = text;
        elements['#markdown'].input();
        link[event]?.();
        assert.equal(new URLSearchParams(link.href).get('text'), text);
        assert.equal(new URLSearchParams(url).get('text'), 'Hello');
        poll();
        assert.deepEqual(requests, ['Hello']);
      }

      timeouts.findLast(t => t.delay === 500).callback();
      poll();
      assert.deepEqual(requests, ['Hello', 'New & contextmenu']);
      assert.equal(url, link.href);
    });

    it('opens the editor and parses the initial text when history updates are blocked', async() => {
      const { elements, workers } = await loadDemo({
        replaceState() { throw new DOMException('Blocked', 'SecurityError'); },
      });
      assert.equal(elements['#main'].style.display, 'block');
      assert.equal(workers[0].request.markdown, 'Hello');
      assert.equal(elements['#permalink'].href, '?text=Hello&options=%7B%7D&version=commonmark');
    });

    it('keeps parsing edits and resumes updating the URL after a failed history update', async(t) => {
      let url;
      const replaceState = t.mock.fn((state, title, href) => { url = href; });
      const { elements, workers: [worker], poll } = await loadDemo({ replaceState });
      worker.reply({ parsed: 'Hello' });
      assert.equal(url, elements['#permalink'].href);

      replaceState.mock.mockImplementationOnce(() => { throw new DOMException('Throttled', 'SecurityError'); });
      elements['#markdown'].value = 'First edit';
      elements['#markdown'].input();
      poll();
      assert.equal(worker.request.markdown, 'First edit');
      assert.match(elements['#permalink'].href, /text=First%20edit&/);
      worker.reply({ parsed: 'First result' });
      assert.equal(elements['#html'].value, 'First result');

      elements['#markdown'].value = 'Second edit';
      elements['#markdown'].input();
      poll();
      assert.equal(worker.request.markdown, 'Second edit');
      assert.match(url, /text=Second%20edit&/);
      assert.equal(url, elements['#permalink'].href);
    });

    it('keeps parsing edits when a permalink field contains a lone surrogate', async() => {
      const { elements, workers: [worker], poll } = await loadDemo();
      worker.reply({ parsed: 'Hello' });

      elements['#markdown'].value = '😀\uD800';
      elements['#markdown'].input();
      elements['#options'].value = '{"name":"\uDC00"}';
      elements['#options'].input();
      poll();

      const params = new URLSearchParams(elements['#permalink'].href);
      assert.equal(params.get('text'), '😀\uFFFD');
      assert.equal(params.get('options'), '{"name":"\uFFFD"}');
      assert.equal(worker.request.markdown, '😀\uD800');
      assert.equal(worker.request.options.name, '\uDC00');
      worker.reply({ parsed: 'First result' });

      elements['#markdown'].value = 'Next edit';
      elements['#markdown'].input();
      poll();
      assert.equal(worker.request.markdown, 'Next edit');
    });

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

    it('explains a missing permalink release even when the catalog loads', async() => {
      const { elements } = await loadDemo({
        search: '?text=Hello&options={}&version=18.0.0',
        fetch: async() => Response.json({ versions: ['18.1.0'], tags: { latest: '18.1.0' } }),
      });
      assert.equal(elements['#markedVersion'].value, '18.1.0');
      assert.match(elements['#versionStatus'].textContent, /18\.0\.0/);
      elements['#markedVersion'].value = 'master';
      elements['#markedVersion'].change();
      assert.equal(elements['#versionStatus'].textContent, '');
    });

    it('falls back to Preview for an unknown output pane', async() => {
      const page = await openLink('?text=Hello&options={}&outputType=bogus');
      assert.deepEqual(page.output, ['preview']);
      assert.doesNotMatch(page.link, /outputType=/);
    });
  });

  describe('gfm versions', () => {
    function loadWorker(fetchImpl) {
      const messages = [];
      let pending;
      const context = {
        fetch: fetchImpl,
        postMessage(data) {
          messages.push(data);
          pending?.(data);
        },
        console,
      };
      runInNewContext(demoWorker, context);
      return {
        messages,
        send(data) {
          return new Promise(resolve => {
            pending = resolve;
            context.onmessage({ data });
          });
        },
      };
    }

    it('exposes GFM Comment and GFM Readme options in demo HTML', () => {
      assert.match(demoHtml, /<option value="gfm-comment">GFM Comment<\/option>/);
      assert.match(demoHtml, /<option value="gfm-readme">GFM Readme<\/option>/);
      assert.doesNotMatch(demoHtml, /<option value="gfm">/);
    });

    it('accepts version=gfm-comment and version=gfm-readme in permalinks', async() => {
      const fetchCatalog = async() => Response.json({ versions: ['18.1.0'], tags: { latest: '18.1.0' } });
      const comment = await loadDemo({ search: '?text=Hello&options={}&version=gfm-comment', fetch: fetchCatalog });
      assert.equal(comment.elements['#markedVersion'].value, 'gfm-comment');
      assert.equal(comment.elements['#versionStatus'].textContent, '');
      assert.equal(comment.workers[0].request.version, 'gfm-comment');
      assert.match(comment.elements['#permalink'].href, /version=gfm-comment$/);

      const readme = await loadDemo({ search: '?text=Hello&options={}&version=gfm-readme', fetch: fetchCatalog });
      assert.equal(readme.elements['#markedVersion'].value, 'gfm-readme');
      assert.equal(readme.elements['#versionStatus'].textContent, '');
      assert.equal(readme.workers[0].request.version, 'gfm-readme');
      assert.match(readme.elements['#permalink'].href, /version=gfm-readme$/);
    });

    it('aliases legacy version=gfm permalinks to gfm-readme', async() => {
      const { elements, workers } = await loadDemo({
        search: '?text=Hello&options={}&version=gfm',
        fetch: async() => Response.json({ versions: ['18.1.0'], tags: { latest: '18.1.0' } }),
      });
      assert.equal(elements['#markedVersion'].value, 'gfm-readme');
      assert.equal(elements['#versionStatus'].textContent, '');
      assert.equal(workers[0].request.version, 'gfm-readme');
      assert.match(elements['#permalink'].href, /version=gfm-readme$/);
    });

    it('retries a failed GFM preview when an edit is undone before the debounce', async() => {
      const requests = [];
      const { elements, workers: [worker], timeouts, poll } = await loadDemo({
        search: '?text=Hello&options={}&version=gfm-readme',
        onPost: w => requests.push(w.request.markdown),
      });
      worker.reply({ error: true, parsed: 'Offline' });
      poll();
      assert.deepEqual(requests, ['Hello']);

      elements['#markdown'].value = 'Hello!';
      elements['#markdown'].input();
      elements['#markdown'].value = 'Hello';
      elements['#markdown'].input();
      timeouts.findLast(t => t.delay === 500).callback();
      poll();
      assert.deepEqual(requests, ['Hello', 'Hello']);
      worker.reply({ parsed: '<p>Hello</p>' });
      assert.equal(elements['#html'].value, '<p>Hello</p>');
    });

    for (const version of ['gfm-comment', 'gfm-readme']) {
      it(`restarts the ${version} debounce when an edit arrives before the next poll`, async() => {
        const requests = [];
        const { elements, workers: [worker], timeouts, poll } = await loadDemo({
          search: `?text=Hello&options={}&version=${version}`,
          onPost: w => requests.push(w.request.markdown),
        });
        worker.reply({ parsed: '<p>Hello</p>' });

        elements['#markdown'].value = 'First';
        elements['#markdown'].input();
        timeouts.findLast(t => t.delay === 500).callback();
        elements['#markdown'].value = 'Second';
        elements['#markdown'].input();
        poll();
        assert.deepEqual(requests, ['Hello']);

        timeouts.findLast(t => t.delay === 500).callback();
        poll();
        assert.deepEqual(requests, ['Hello', 'Second']);
      });

      it(`debounces edits for ${version} and cancels debounce when switching to master`, async() => {
        const requests = [];
        const { elements, workers: [worker], timeouts, poll } = await loadDemo({
          search: `?text=Hello&options={}&version=${version}`,
          onPost: w => requests.push(w.request),
        });
        worker.reply({ parsed: '<p>Hello</p>' });
        assert.equal(requests.length, 1);

        elements['#markdown'].value = 'Updated';
        elements['#markdown'].input();
        const debounce = timeouts.findLast(t => t.delay === 500);
        assert.ok(debounce);
        assert.equal(debounce.cleared, false);

        poll();
        assert.equal(requests.length, 1);

        debounce.callback();
        poll();
        assert.equal(requests.length, 2);
        assert.equal(requests[1].markdown, 'Updated');
        worker.reply({ parsed: '<p>Updated</p>' });

        elements['#markdown'].value = 'Pending';
        elements['#markdown'].input();
        const pendingDebounce = timeouts.findLast(t => t.delay === 500);
        assert.equal(pendingDebounce.cleared, false);

        elements['#markedVersion'].value = 'master';
        elements['#markedVersion'].change();
        assert.equal(pendingDebounce.cleared, true);
        poll();
        assert.equal(requests.length, 3);
        assert.equal(requests[2].version, '../');
      });
    }

    it('returns empty defaults for gfm-comment and gfm-readme in worker', async() => {
      const worker = loadWorker(async() => {
        throw new Error('Should not fetch');
      });
      const commentDefaults = await worker.send({ id: 1, task: 'defaults', version: 'gfm-comment' });
      assert.deepEqual({ ...commentDefaults.defaults }, {});

      const readmeDefaults = await worker.send({ id: 2, task: 'defaults', version: 'gfm-readme' });
      assert.deepEqual({ ...readmeDefaults.defaults }, {});
    });

    it('returns an empty preview without contacting GitHub when all text is deleted', async() => {
      let requests = 0;
      const worker = loadWorker(async() => {
        requests++;
        throw new Error('Offline');
      });

      for (const version of ['gfm-comment', 'gfm-readme']) {
        const result = await worker.send({ id: 1, task: 'parse', version, markdown: '' });
        assert.equal(result.parsed, '');
      }
      assert.equal(requests, 0);
    });

    it('sends the right mode and keeps separate caches for gfm-comment and gfm-readme', async() => {
      const calls = [];
      const worker = loadWorker(async(url, init) => {
        const body = JSON.parse(init.body);
        calls.push({ url, method: init.method, body });
        return new Response(`<p>${body.mode}:${body.text}</p>`, { status: 200 });
      });

      const r1 = await worker.send({ id: 1, task: 'parse', version: 'gfm-comment', markdown: 'Hello' });
      assert.equal(r1.parsed, '<p>gfm:Hello</p>');

      const r2 = await worker.send({ id: 2, task: 'parse', version: 'gfm-readme', markdown: 'Hello' });
      assert.equal(r2.parsed, '<p>markdown:Hello</p>');

      const r3 = await worker.send({ id: 3, task: 'parse', version: 'gfm-comment', markdown: 'Hello' });
      assert.equal(r3.parsed, '<p>gfm:Hello</p>');

      assert.deepEqual(calls, [
        { url: 'https://api.github.com/markdown', method: 'POST', body: { text: 'Hello', mode: 'gfm' } },
        { url: 'https://api.github.com/markdown', method: 'POST', body: { text: 'Hello', mode: 'markdown' } },
      ]);
    });

    it('surfaces GitHub API error messages from worker', async() => {
      const worker = loadWorker(async() =>
        new Response(JSON.stringify({ message: 'API rate limit exceeded' }), { status: 403 }),
      );
      const res = await worker.send({ id: 1, task: 'parse', version: 'gfm-readme', markdown: 'Hello' });
      assert.equal(res.error, true);
      assert.equal(res.parsed, 'Error: API rate limit exceeded');
    });
  });
});
