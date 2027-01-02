import { main } from '../../bin/main.js';
import { htmlIsEqual } from '@markedjs/testutils';
import { resolve } from 'node:path';
import { describe, it, mock } from 'node:test';
import assert from 'node:assert';
import childProcess, { exec, execFile, execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, symlink, writeFile, access } from 'node:fs/promises';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { Writable } from 'node:stream';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

function createMocks() {
  const mocks = {
    stdout: '',
    stderr: '',
    code: null,
    stdin: {
      data: null,
      error: null,
      end: null,
    },
    process: {
      cwd: mock.fn(() => '/cwd'),
      env: [],
      argv: [],
      stdout: new Writable({
        decodeStrings: false,
        write(str, encoding, callback) {
          mocks.stdout += str;
          callback();
        },
      }),
      stderr: {
        write: mock.fn((str, callback) => {
          mocks.stderr += str;
          callback?.();
        }),
      },
      stdin: {
        setEncoding: mock.fn(),
        on: mock.fn((method, func) => {
          mocks.stdin[method] = func;
        }),
        resume: mock.fn(),
      },
      exit: mock.fn((code) => { mocks.code = code; }),
    },
  };

  return mocks;
}

function testInput({ args = [], stdin = '', stdinError = '', stdout = '', stderr = '', code = 0 } = {}) {
  return async() => {
    const mocks = createMocks();
    mocks.process.argv = ['node', 'marked', ...args];
    const mainPromise = main(mocks.process);
    if (typeof mocks.stdin.end === 'function') {
      if (stdin) {
        mocks.stdin.data(stdin);
      }
      if (stdinError) {
        mocks.stdin.error(stdinError);
      }
      mocks.stdin.end();
    }
    await mainPromise;

    assert.ok(await htmlIsEqual(mocks.stdout, stdout));
    assert.strictEqual(mocks.stderr, stderr);
    assert.strictEqual(mocks.code, code);
  };
}

function fixturePath(filePath) {
  return resolve(import.meta.dirname, './fixtures', filePath);
}

async function execMarkedString(args, markdown) {
  const { stdout, stderr } = await execFileAsync(process.execPath, [
    resolve(import.meta.dirname, '../../bin/marked.js'),
    ...args, '--string', markdown,
  ]);
  assert.strictEqual(stderr, '');
  return stdout;
}

function execMarked({ args = '', stdin = '', stdout = '', stderr = '' }) {
  const execPath = resolve(import.meta.dirname, '../../bin/marked.js');
  return async() => {
    let command = '';

    if (stdin) {
      command += `node -e "process.stdout.write('${stdin}')" | `;
    }
    command += `node "${execPath}"`;
    if (args) {
      command += ` ${args}`;
    }
    const res = await execAsync(command);

    assert.ok(await htmlIsEqual(res.stdout, stdout));
    assert.strictEqual(res.stderr, stderr);
  };
}

describe('bin/marked', () => {
  describe('help', () => {
    function mockManSpawn(t, proc, { code, signal = null, cannotSpawn = false, interrupt = false }) {
      const man = new EventEmitter();
      man.kill = t.mock.fn();
      const spawn = t.mock.method(childProcess, 'spawn', () => {
        queueMicrotask(() => {
          if (interrupt) proc.emit('SIGINT');
          if (cannotSpawn) man.emit('error', new Error('man not found'));
          man.emit('close', code, signal);
        });
        return man;
      });
      syncBuiltinESMExports();
      t.after(() => {
        spawn.mock.restore();
        syncBuiltinESMExports();
      });
      return man;
    }

    function testMan({ code, signal = null, cannotSpawn = false, interrupt = false, fallback = false }) {
      return async(t) => {
        const mocks = createMocks();
        const process = Object.assign(new EventEmitter(), mocks.process, {
          argv: ['node', 'marked', '--help'],
        });
        const man = mockManSpawn(t, process, { code, signal, cannotSpawn, interrupt });
        const log = t.mock.method(console, 'log', () => {});

        await main(process);

        const helpText = fallback ? await readFile(new URL('../../man/marked.1.md', import.meta.url), 'utf8') : '';
        assert.strictEqual(log.mock.calls.length, 0);
        assert.strictEqual(mocks.stdout, fallback ? helpText + '\n' : '');
        assert.strictEqual(mocks.stderr, '');
        assert.deepStrictEqual(man.kill.mock.calls.map(call => call.arguments), interrupt ? [['SIGINT']] : []);
        assert.strictEqual(mocks.code, 0);
      };
    }

    it('lets man display help when it succeeds', testMan({ code: 0 }));
    it('prints bundled help once when man cannot start', testMan({ code: -2, cannotSpawn: true, fallback: true }));
    it('prints bundled help when man exits unsuccessfully', testMan({ code: 2, fallback: true }));
    it('does not print help on a signal exit', testMan({ code: null, signal: 'SIGINT' }));
    it('forwards Ctrl+C without printing help after a nonzero exit', testMan({ code: 1, interrupt: true }));

    it('waits for stdout flush before exiting on help fallback', async(t) => {
      const mocks = createMocks();
      const events = [];
      mocks.process.stdout = new Writable({
        decodeStrings: false,
        write(str, encoding, callback) {
          setTimeout(() => {
            mocks.stdout += str;
            events.push('flushed');
            callback();
          }, 10);
        },
      });
      mocks.process.exit = t.mock.fn((code) => {
        mocks.code = code;
        events.push('exit');
      });
      const proc = Object.assign(new EventEmitter(), mocks.process, {
        argv: ['node', 'marked', '--help'],
      });
      mockManSpawn(t, proc, { code: -2, cannotSpawn: true });
      const log = t.mock.method(console, 'log', () => {});

      await main(proc);

      const helpText = await readFile(new URL('../../man/marked.1.md', import.meta.url), 'utf8');
      assert.strictEqual(log.mock.calls.length, 0);
      assert.deepStrictEqual(events, ['flushed', 'exit']);
      assert.strictEqual(mocks.stdout, helpText + '\n');
      assert.strictEqual(mocks.stderr, '');
      assert.strictEqual(mocks.code, 0);
    });

    it('exits quietly on EPIPE during help fallback', async(t) => {
      const mocks = createMocks();
      let writes = 0;
      mocks.process.stdout = new Writable({
        decodeStrings: false,
        write(_str, _encoding, callback) {
          writes++;
          const err = new Error('broken pipe');
          err.code = 'EPIPE';
          callback(err);
        },
      });
      const proc = Object.assign(new EventEmitter(), mocks.process, {
        argv: ['node', 'marked', '--help'],
      });
      mockManSpawn(t, proc, { code: -2, cannotSpawn: true });
      const log = t.mock.method(console, 'log', () => {});

      await main(proc);

      assert.strictEqual(writes, 1);
      assert.strictEqual(log.mock.calls.length, 0);
      assert.strictEqual(mocks.stderr, '');
      assert.strictEqual(mocks.code, 0);
    });
  });

  describe('version', () => {
    for (const flag of ['-v', '--version']) {
      it(`writes package version to process.stdout for ${flag}`, async(t) => {
        const mocks = createMocks();
        mocks.process.argv = ['node', 'marked', flag];
        const log = t.mock.method(console, 'log', () => {});

        await main(mocks.process);

        const pkg = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
        assert.strictEqual(log.mock.calls.length, 0);
        assert.strictEqual(mocks.stdout, pkg.version + '\n');
        assert.strictEqual(mocks.stderr, '');
        assert.strictEqual(mocks.code, 0);
      });
    }

    it('waits for stdout flush before exiting on --version', async(t) => {
      const mocks = createMocks();
      const events = [];
      mocks.process.argv = ['node', 'marked', '--version'];
      mocks.process.stdout = new Writable({
        decodeStrings: false,
        write(str, encoding, callback) {
          setTimeout(() => {
            mocks.stdout += str;
            events.push('flushed');
            callback();
          }, 10);
        },
      });
      mocks.process.exit = t.mock.fn((code) => {
        mocks.code = code;
        events.push('exit');
      });
      const log = t.mock.method(console, 'log', () => {});

      await main(mocks.process);

      const pkg = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
      assert.strictEqual(log.mock.calls.length, 0);
      assert.deepStrictEqual(events, ['flushed', 'exit']);
      assert.strictEqual(mocks.stdout, pkg.version + '\n');
      assert.strictEqual(mocks.stderr, '');
      assert.strictEqual(mocks.code, 0);
    });

    it('exits quietly on EPIPE for --version', async(t) => {
      const mocks = createMocks();
      let writes = 0;
      mocks.process.argv = ['node', 'marked', '--version'];
      mocks.process.stdout = new Writable({
        decodeStrings: false,
        write(_str, _encoding, callback) {
          writes++;
          const err = new Error('broken pipe');
          err.code = 'EPIPE';
          callback(err);
        },
      });
      const log = t.mock.method(console, 'log', () => {});

      await main(mocks.process);

      assert.strictEqual(writes, 1);
      assert.strictEqual(log.mock.calls.length, 0);
      assert.strictEqual(mocks.stderr, '');
      assert.strictEqual(mocks.code, 0);
    });
  });

  describe('required option values', () => {
    for (const option of ['-o', '--output', '-i', '--input', '-s', '--string', '-c', '--config']) {
      it(`rejects ${option} without a value`, testInput({
        args: [option],
        stdin: '# ignored',
        stderr: `marked: option '${option}' requires an argument`,
        code: 1,
      }));
    }

    for (const option of ['-o', '--output', '-i', '--input', '-c', '--config']) {
      const spellings = [[option, '']];
      if (option.startsWith('--')) {
        spellings.push([`${option}=`]);
      }

      for (const args of spellings) {
        it(`rejects an empty file path in ${JSON.stringify(args)}`, testInput({
          args,
          stdin: '# ignored',
          stderr: `marked: option '${option}' requires a non-empty file path`,
          code: 1,
        }));
      }
    }
  });

  describe('output', () => {
    it('writes all error output before exiting when stderr is piped', async() => {
      const dir = await mkdtemp(resolve(tmpdir(), 'marked-stderr-'));
      try {
        const config = resolve(dir, 'config.cjs');
        const message = 'config error '.repeat(131072);
        await writeFile(config, `module.exports = () => { throw new Error(${JSON.stringify(message)}); };\n`);
        await assert.rejects(execFileAsync(process.execPath, [
          resolve(import.meta.dirname, '../../bin/marked.js'),
          '--config', config, '--string', '# test',
        ], { maxBuffer: 4 * 1024 * 1024 }), (err) => {
          assert.strictEqual(err.code, 1);
          assert.strictEqual(err.stdout, '');
          assert.strictEqual(err.stderr.length, message.length);
          assert.strictEqual(err.stderr, message);
          return true;
        });
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });

    it('writes all output before exiting when stdout is piped', async() => {
      const dir = await mkdtemp(resolve(tmpdir(), 'marked-stdout-'));
      try {
        const input = resolve(dir, 'input.md');
        const markdown = 'markdown output '.repeat(131072);
        await writeFile(input, markdown);
        const { stdout, stderr } = await execFileAsync(process.execPath, [
          resolve(import.meta.dirname, '../../bin/marked.js'),
          '--input', input,
        ], { maxBuffer: 4 * 1024 * 1024 });

        assert.strictEqual(stdout, `<p>${markdown}</p>\n\n`);
        assert.strictEqual(stderr, '');
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });

    it('exits quietly when the stdout reader closes early', { timeout: 10000 }, async(t) => {
      const result = execFileAsync(process.execPath, [
        resolve(import.meta.dirname, '../../bin/marked.js'),
      ], { signal: t.signal });
      const { stdin, stdout } = result.child;
      const readerClosed = once(stdout, 'close');
      stdout.destroy();
      await readerClosed;
      stdin.end('# test');

      const { stderr } = await result;
      assert.strictEqual(stderr, '');
    });

    it('reports other stdout write errors', async() => {
      const mocks = createMocks();
      mocks.process.argv = ['node', 'marked', '--string', '# test'];
      mocks.process.stdout = new Writable({
        write(chunk, encoding, callback) {
          callback(Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }));
        },
      });

      await main(mocks.process);

      assert.strictEqual(mocks.code, 1);
      assert.strictEqual(mocks.stderr, 'no space left on device');
    });

    it('does not follow an existing dangling symlink with --no-clobber', { skip: process.platform === 'win32' }, async() => {
      const dir = await mkdtemp(resolve(tmpdir(), 'marked-no-clobber-'));
      try {
        const output = resolve(dir, 'output.html');
        const target = resolve(dir, 'target.html');
        await symlink(target, output);
        await testInput({
          args: ['--no-clobber', '--output', output, '--string', '# test'],
          stderr: `marked: output file '${output}' already exists, disable the '-n' / '--no-clobber' flag to overwrite\n`,
          code: 1,
        })();
        await assert.rejects(access(target), { code: 'ENOENT' });
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });

    it('preserves an existing file with --no-clobber', async() => {
      const dir = await mkdtemp(resolve(tmpdir(), 'marked-no-clobber-'));
      try {
        const output = resolve(dir, 'output.html');
        await writeFile(output, 'original');
        await testInput({
          args: ['--no-clobber', '--output', output, '--string', '# test'],
          stderr: `marked: output file '${output}' already exists, disable the '-n' / '--no-clobber' flag to overwrite\n`,
          code: 1,
        })();
        assert.strictEqual(await readFile(output, 'utf8'), 'original');
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });

    for (const args of [[], ['--no-clobber']]) {
      it(`creates a new output file with ${args.join(' ') || 'default options'}`, async() => {
        const dir = await mkdtemp(resolve(tmpdir(), 'marked-no-clobber-'));
        try {
          const output = resolve(dir, 'output.html');
          await testInput({ args: [...args, '--output', output, '--string', '# test'] })();
          assert.strictEqual(await readFile(output, 'utf8'), '<h1>test</h1>\n');
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      });
    }

    it('overwrites an existing output file by default', async() => {
      const dir = await mkdtemp(resolve(tmpdir(), 'marked-no-clobber-'));
      try {
        const output = resolve(dir, 'output.html');
        await writeFile(output, 'original');
        await testInput({ args: ['--output', output, '--string', '# test'] })();
        assert.strictEqual(await readFile(output, 'utf8'), '<h1>test</h1>\n');
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
  });

  describe('string', () => {
    it('--string= accepts empty input instead of reading stdin', testInput({
      args: ['--string='],
      stdin: '# ignored',
      stdout: '\n',
    }));

    it('-s', testInput({
      args: ['-s', '# test'],
      stdout: '<h1>test</h1>',
    }));

    it('--string', testInput({
      args: ['--string', '# test'],
      stdout: '<h1>test</h1>',
    }));

    it('--string accepts empty input instead of reading stdin', testInput({
      args: ['--string', ''],
      stdin: '# ignored',
      stdout: '\n',
    }));
  });

  describe('config', () => {
    it('uses GFM by default', async() => {
      const result = await execMarkedString([], '~~test~~');
      assert.strictEqual(result, '<p><del>test</del></p>\n\n');
    });

    it('uses options from the config file in a separate process', async() => {
      const result = await execMarkedString(['--config', fixturePath('bin-config.js')], 'line1\nline2');
      assert.strictEqual(result, '<p>line1<br>line2</p>\n\n');
    });

    it('uses a tokenizer from the config file', async() => {
      const result = await execMarkedString(['--config', fixturePath('bin-config-tokenizer.js')], '`test`');
      assert.strictEqual(result, '<p><code>TEST</code></p>\n\n');
    });

    it('lets command-line options override config options', async() => {
      const result = await execMarkedString(['--config', fixturePath('bin-config.js'), '--no-breaks'], 'line1\nline2');
      assert.strictEqual(result, '<p>line1\nline2</p>\n\n');
    });

    it('-c', testInput({
      args: ['-c', fixturePath('bin-config.js'), '-s', 'line1\nline2'],
      stdout: '<p>line1<br>line2</p>',
    }));

    it('--config', testInput({
      args: ['--config', fixturePath('bin-config.js'), '-s', 'line1\nline2'],
      stdout: '<p>line1<br>line2</p>',
    }));

    it('config path with hash', testInput({
      args: ['--config', fixturePath('bin-config#hash.js'), '-s', 'line1\nline2'],
      stdout: '<p>line1<br>line2</p>',
    }));

    it('config with top-level await', testInput({
      args: ['--config', fixturePath('bin-config-await.mjs'), '-s', 'line1\nline2'],
      stdout: '<p>line1<br>line2</p>',
    }));

    it('config with a synchronous function', testInput({
      args: ['--config', fixturePath('bin-config-function.js'), '-s', 'line1\nline2'],
      stdout: '<p>line1<br>line2</p>',
    }));

    it('waits for an async config function', async() => {
      const { stdout, stderr } = await execFileAsync(process.execPath, [
        resolve(import.meta.dirname, '../../bin/marked.js'),
        '--config', fixturePath('bin-config-async.mjs'),
        '--string', 'line1\nline2',
      ]);

      assert.strictEqual(stdout, '<p>line1<br>line2</p>\n\n');
      assert.strictEqual(stderr, '');
    });

    it('reports a rejected config function', async() => {
      await assert.rejects(execFileAsync(process.execPath, [
        resolve(import.meta.dirname, '../../bin/marked.js'),
        '--config', fixturePath('bin-config-reject.cjs'),
        '--string', '# test',
      ]), {
        code: 1,
        stdout: '',
        stderr: 'Async config failed',
      });
    });

    for (const [description, configSource, message] of [
      ['a config function that throws a string', 'module.exports = () => { throw "Invalid configuration"; };', 'Invalid configuration'],
      ['a config function that rejects without a reason', 'module.exports = () => Promise.reject();', 'marked: command failed without an error message'],
      ['a config module that throws null', 'throw null;', 'marked: command failed without an error message'],
    ]) {
      it(`reports ${description}`, async() => {
        const dir = await mkdtemp(resolve(tmpdir(), 'marked-config-error-'));
        try {
          const config = resolve(dir, 'config.cjs');
          await writeFile(config, configSource);
          await assert.rejects(execFileAsync(process.execPath, [
            resolve(import.meta.dirname, '../../bin/marked.js'),
            '--config', config, '--string', '# test',
          ]), { code: 1, stdout: '', stderr: message });
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      });
    }

    it('reports a missing explicit config before waiting for stdin', async() => {
      const mocks = createMocks();
      const config = fixturePath('does-not-exist.js');
      mocks.process.argv = ['node', 'marked', '--config', config];
      mocks.process.stdin.resume = () => assert.fail('unexpected read from stdin');

      await main(mocks.process);

      assert.strictEqual(mocks.stderr, `Cannot load config file '${config}'`);
      assert.strictEqual(mocks.code, 1);
      assert.strictEqual(mocks.stdout, '');
    });

    for (const filename of ['~config.json', '~/config.json']) {
      it(`loads --config ${filename} with a leading tilde`, async() => {
        const dir = await mkdtemp(resolve(tmpdir(), 'marked-tilde-'));
        try {
          const home = await mkdtemp(resolve(dir, 'home-'));
          const file = filename === '~config.json' ? resolve(dir, filename) : resolve(home, 'config.json');
          await writeFile(file, JSON.stringify({ breaks: true }));
          const { stdout, stderr } = await execFileAsync(process.execPath, [
            resolve(import.meta.dirname, '../../bin/marked.js'),
            '--config', filename, '--string', 'one\ntwo',
          ], { cwd: dir, env: { ...process.env, HOME: home, USERPROFILE: home } });

          assert.strictEqual(stdout, '<p>one<br>two</p>\n\n');
          assert.strictEqual(stderr, '');
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      });
    }

    it('config not found', testInput({
      args: ['--config', fixturePath('does-not-exist.js'), '-s', 'line1\nline2'],
      stderr: `Cannot load config file '${fixturePath('does-not-exist.js')}'`,
      code: 1,
    }));
  });

  describe('tokens', () => {
    async function tokens(args, markdown) {
      const stdout = await execMarkedString(['--tokens', ...args], markdown);
      return JSON.parse(stdout);
    }

    it('uses GFM by default', async() => {
      const result = await tokens([], '~~test~~');
      assert.strictEqual(result[0].tokens[0].type, 'del');
    });

    it('uses options from the config file', async() => {
      const result = await tokens(['--config', fixturePath('bin-config.js')], 'line1\nline2');
      assert.deepStrictEqual(result[0].tokens.map(token => token.type), ['text', 'br', 'text']);
    });

    it('uses a tokenizer from the config file', async() => {
      const result = await tokens(['--config', fixturePath('bin-config-tokenizer.js')], '`test`');
      assert.strictEqual(result[0].tokens[0].type, 'codespan');
      assert.strictEqual(result[0].tokens[0].text, 'TEST');
    });

    it('lets command-line options override config options', async() => {
      const result = await tokens(['--config', fixturePath('bin-config.js'), '--no-breaks'], 'line1\nline2');
      assert.deepStrictEqual(result[0].tokens.map(token => token.type), ['text']);
    });
  });

  describe('silent', () => {
    it('does not suppress missing input file errors', testInput({
      args: ['--silent', '--input', fixturePath('does-not-exist.md')],
      stderr: `marked: ${fixturePath('does-not-exist.md')}: No such file or directory`,
      code: 1,
    }));

    it('returns errors caught by marked.parse as HTML without writing to stderr', async() => {
      const dir = await mkdtemp(resolve(tmpdir(), 'marked-silent-'));
      try {
        const config = resolve(dir, 'config.cjs');
        await writeFile(config, 'module.exports = { hooks: { preprocess() { throw new Error("boom"); } } };\n');
        const { stdout, stderr } = await execFileAsync(process.execPath, [
          resolve(import.meta.dirname, '../../bin/marked.js'),
          '--silent', '--config', config, '--string', '# test',
        ]);

        assert.strictEqual(stdout, '<p>An error occurred:</p><pre>boom\nPlease report this to https://github.com/markedjs/marked.</pre>\n');
        assert.strictEqual(stderr, '');
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
  });

  describe('input', () => {
    it('does not treat --=value as the end of options', testInput({
      args: ['--=ignored', '--string', '# test'],
      stdout: '<h1>test</h1>',
    }));

    it('does not treat the value of an unknown --option=value as an input file', testInput({
      args: ['--unknown=ignored'],
      stdin: '# test\n',
      stdout: '<h1>test</h1>',
    }));

    it('supports --option=false for boolean options without treating false as a file', testInput({
      args: ['--gfm=false'],
      stdin: '~~text~~\n',
      stdout: '<p>~~text~~</p>',
    }));

    it('ignores prototype property names like --to-string without consuming the next argument', testInput({
      args: ['--to-string', fixturePath('bin-input.md')],
      stdout: '<h1>file</h1>',
    }));

    for (const filename of ['-s.md', '--version']) {
      it(`treats ${filename} as a filename after --`, async() => {
        const dir = await mkdtemp(resolve(tmpdir(), 'marked-end-options-'));
        try {
          await writeFile(resolve(dir, filename), '~~file contents~~');
          const { stdout, stderr } = await execFileAsync(process.execPath, [
            resolve(import.meta.dirname, '../../bin/marked.js'),
            '--no-gfm', '--', filename,
          ], { cwd: dir });

          assert.strictEqual(stdout, '<p>~~file contents~~</p>\n\n');
          assert.strictEqual(stderr, '');
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      });
    }

    it('input file positional', testInput({
      args: [fixturePath('bin-input.md')],
      stdout: '<h1>file</h1>',
    }));

    it('input file not found', testInput({
      args: [fixturePath('does-not-exist.md')],
      stderr: `marked: ${fixturePath('does-not-exist.md')}: No such file or directory`,
      code: 1,
    }));

    it('input file not found --input', testInput({
      args: ['--input', fixturePath('does-not-exist.md')],
      stderr: `marked: ${fixturePath('does-not-exist.md')}: No such file or directory`,
      code: 1,
    }));

    it('recognizes a heading after a UTF-8 byte order mark in a file', async() => {
      const dir = await mkdtemp(resolve(tmpdir(), 'marked-bom-'));
      try {
        const file = resolve(dir, 'minutes.md');
        await writeFile(file, '\uFEFF# Minutes');
        const { stdout, stderr } = await execFileAsync(process.execPath, [
          resolve(import.meta.dirname, '../../bin/marked.js'),
          '--tokens', '--input', file,
        ]);
        const [heading] = JSON.parse(stdout);
        assert.strictEqual(heading.type, 'heading');
        assert.strictEqual(heading.text, 'Minutes');
        assert.strictEqual(stderr, '');
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });

    it('consumes only the leading byte order mark on stdin', testInput({
      stdin: '\uFEFF# A\uFEFFB',
      stdout: '<h1>A\uFEFFB</h1>',
    }));

    it('preserves a leading U+FEFF in a literal string', async() => {
      const stdout = await execMarkedString([], '\uFEFF# Minutes');
      assert.strictEqual(stdout, '<p>\uFEFF# Minutes</p>\n\n');
    });

    it('reads from stdin when no files are provided', testInput({
      stdin: '# test\n',
      stdout: '<h1>test</h1>',
    }));
  });
});

describe('exec', () => {
  it('stdin', execMarked({
    stdin: '# test',
    stdout: '<h1>test</h1>',
  }));

  it('string', execMarked({
    args: '-s "# test"',
    stdout: '<h1>test</h1>',
  }));

  it('input', execMarked({
    args: `-i "${fixturePath('bin-input.md')}"`,
    stdout: '<h1>file</h1>',
  }));

  it('input file positional', execMarked({
    args: `"${fixturePath('bin-input.md')}"`,
    stdout: '<h1>file</h1>',
  }));

  it('input last file positional', execMarked({
    args: `"${fixturePath('does-not-exist.md')}" "${fixturePath('bin-input.md')}"`,
    stdout: '<h1>file</h1>',
  }));
});

describe('build-man', () => {
  const root = resolve(import.meta.dirname, '../..');
  const pkgVersion = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).version;
  const pkgPattern = new RegExp(`"${pkgVersion.replace(/\./g, '\\.')}"$`);

  const manPage = resolve(root, 'man', 'marked.1');
  const previousManPage = existsSync(manPage) ? readFileSync(manPage) : null;

  function buildMan(env) {
    const childEnv = { ...process.env };
    delete childEnv.SEMANTIC_RELEASE_NEXT_VERSION;
    try {
      rmSync(manPage, { force: true });
      execFileSync(process.execPath, [resolve(root, 'man', 'build-man.js')], { env: { ...childEnv, ...env }, encoding: 'utf8' });
      return readFileSync(manPage, 'utf8').split('\n')[0];
    } finally {
      // Put back what the checkout had, so a filtered run leaves no trace.
      if (previousManPage === null) {
        rmSync(manPage, { force: true });
      } else {
        writeFileSync(manPage, previousManPage);
      }
    }
  }

  it('is the script package.json runs to build the man page', () => {
    const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
    assert.ok(pkg.scripts?.['build:man'], 'package.json should define a build:man script');
    assert.strictEqual(pkg.scripts['build:man'], 'node man/build-man.js');
  });

  it('stamps the version the release build exports', () => {
    assert.match(buildMan({ SEMANTIC_RELEASE_NEXT_VERSION: '9.9.9' }), /"9\.9\.9"$/);
  });

  it('falls back to the package version when the release variable is unset', () => {
    assert.match(buildMan({}), pkgPattern);
  });

  it('falls back to the package version when the release variable is empty', () => {
    assert.match(buildMan({ SEMANTIC_RELEASE_NEXT_VERSION: '' }), pkgPattern);
  });

  it('accepts a prerelease or build suffix', () => {
    assert.match(buildMan({ SEMANTIC_RELEASE_NEXT_VERSION: '19.0.0-beta.1' }), /"19\.0\.0-beta\.1"$/);
    assert.match(buildMan({ SEMANTIC_RELEASE_NEXT_VERSION: '19.0.0+build.5' }), /"19\.0\.0\+build\.5"$/);
  });

  it('refuses a malformed release version', () => {
    for (const bad of ['1.2.3\n4.5.6', 'v19.0.0', '19.0']) {
      assert.throws(() => buildMan({ SEMANTIC_RELEASE_NEXT_VERSION: bad }), /Invalid version/);
    }
  });
});
