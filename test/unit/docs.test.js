import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { it } from 'node:test';
import { promisify } from 'node:util';
import { marked } from '../../lib/marked.esm.js';

const execFileAsync = promisify(execFile);
const root = resolve(import.meta.dirname, '../..');

it('preserves dollar sequences in the generated documentation HTML', async(t) => {
  const dir = await mkdtemp(join(tmpdir(), 'marked-docs-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'docs'));
  await mkdir(join(dir, 'lib'));
  await copyFile(join(root, 'LICENSE'), join(dir, 'LICENSE'));
  for (const file of ['marked.esm.js', 'marked.esm.js.map', 'marked.umd.js', 'marked.umd.js.map']) {
    await copyFile(join(root, 'lib', file), join(dir, 'lib', file));
  }
  const markdown = 'Math delimiters: `$$`.\n\n<pre>$$ $&amp; $\' $`</pre>\n';
  await writeFile(join(dir, 'docs', 'EXAMPLE.md'), markdown);
  await writeFile(join(dir, 'docs', '_document.html'), '<main><!--{{content}}--></main>');

  await execFileAsync(process.execPath, [join(root, 'docs', 'build.js')], { cwd: dir });

  assert.equal(await readFile(join(dir, 'public', 'example.html'), 'utf8'), `<main>${marked.parse(markdown)}</main>`);
});
