import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import { runInNewContext } from 'node:vm';

const docs = await readFile(new URL('../../docs/js/index.js', import.meta.url), 'utf8');

function redirect(hash) {
  const location = { hash };
  runInNewContext(docs, {
    document: {
      addEventListener(type, listener) { listener(); },
      documentElement: { classList: { remove() {} }, setAttribute() {} },
      getElementById: () => null,
      querySelectorAll: () => [],
    },
    window: { location, addEventListener() {} },
  });
  return location.href;
}

describe('legacy documentation links', () => {
  it('lowercases the page name and preserves the optional section', () => {
    assert.equal(redirect('#/USING_PRO.md#renderer'), '/using_pro#renderer');
    assert.equal(redirect('#/USING_ADVANCED.md'), '/using_advanced');
    assert.equal(redirect('#/USING_PRO.md#My-Section'), '/using_pro#My-Section');
  });

  it('leaves ordinary anchors and unrelated paths alone', () => {
    for (const hash of ['#renderer', '#/USING_PROxmd', '#/USING_PRO.md.html', '#/some/page.md']) {
      assert.equal(redirect(hash), undefined);
    }
  });
});
