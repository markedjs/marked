import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify, stripVTControlCharacters } from 'node:util';
import { it } from 'node:test';
import assert from 'node:assert';

const execFileAsync = promisify(execFile);

it('groups selected sibling rules under the same path', async() => {
  const { stdout } = await execFileAsync(process.execPath, [
    resolve(import.meta.dirname, '../rules.js'),
    'inline.gfm.br',
    'inline.gfm.url',
    'block.gfm.heading',
  ]);
  const output = stripVTControlCharacters(stdout);
  assert.match(output, /^ {6}br: \/.+/m);
  assert.match(output, /^ {6}url: \/.+/m);
  assert.match(output, /^ {6}heading: \/.+/m);
});
