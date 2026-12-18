#!/usr/bin/env node

/**
 * Marked CLI
 * Copyright (c) 2018+, MarkedJS. (MIT License)
 * Copyright (c) 2011-2018, Christopher Jeffrey. (MIT License)
 */

import { promises } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { homedir } from 'node:os';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { marked } from '../lib/marked.esm.js';

const { access, readFile, writeFile } = promises;
const require = createRequire(import.meta.url);

/**
 * @param {Process} nodeProcess inject process so it can be mocked in tests.
 */
export async function main(nodeProcess) {
  /**
   * Man Page
   */
  async function help() {
    const { spawn } = await import('child_process');
    const { fileURLToPath } = await import('url');

    const options = {
      cwd: nodeProcess.cwd(),
      env: nodeProcess.env,
      stdio: 'inherit',
    };

    const __dirname = dirname(fileURLToPath(import.meta.url));
    const helpText = await readFile(resolve(__dirname, '../man/marked.1.md'), 'utf8');

    const fallback = await new Promise(res => {
      const manProcess = spawn('man', [resolve(__dirname, '../man/marked.1')], options);
      let failed = false;
      let interrupted = false;
      const forwardInterrupt = () => {
        interrupted = true;
        manProcess.kill('SIGINT');
      };
      nodeProcess.on('SIGINT', forwardInterrupt);

      manProcess.on('error', () => {
        failed = true;
      })
        .once('close', (code) => {
          nodeProcess.off('SIGINT', forwardInterrupt);
          res(!interrupted && (failed || (code !== null && code !== 0)));
        });
    });

    if (fallback) {
      console.log(helpText);
    }
  }

  async function version() {
    const pkg = require('../package.json');
    console.log(pkg.version);
  }

  /**
   * Main
   */
  async function start(argv) {
    const files = [];
    const cliOptions = {};
    let input;
    let output;
    let string;
    let arg;
    let tokens;
    let config;
    let opt;
    let noclobber;
    let argValue;

    function getArg() {
      let arg = argv.shift();
      argValue = undefined;

      if (arg.indexOf('--') === 0) {
        // e.g. --opt
        const eqIndex = arg.indexOf('=');
        if (eqIndex !== -1) {
          // e.g. --opt=val
          argValue = arg.slice(eqIndex + 1);
          arg = arg.slice(0, eqIndex);
        }
      } else if (arg[0] === '-') {
        if (arg.length > 2) {
          // e.g. -abc
          argv = arg.substring(1).split('').map(function(ch) {
            return '-' + ch;
          }).concat(argv);
          arg = argv.shift();
        } else {
          // e.g. -a
        }
      } else {
        // e.g. foo
      }

      return arg;
    }

    function getOptionValue(option) {
      if (argValue !== undefined) {
        return argValue;
      }
      if (argv.length === 0) {
        throw new Error(`marked: option '${option}' requires an argument`);
      }
      return argv.shift();
    }

    function getFileOptionValue(option) {
      const value = getOptionValue(option);
      if (value === '') {
        throw new Error(`marked: option '${option}' requires a non-empty file path`);
      }
      return value;
    }

    while (argv.length) {
      if (argv[0] === '--') {
        files.push(...argv.slice(1));
        break;
      }
      arg = getArg();
      switch (arg) {
        case '-o':
        case '--output':
          output = getFileOptionValue(arg);
          break;
        case '-i':
        case '--input':
          input = getFileOptionValue(arg);
          break;
        case '-s':
        case '--string':
          string = getOptionValue(arg);
          break;
        case '-t':
        case '--tokens':
          tokens = true;
          break;
        case '-c':
        case '--config':
          config = getFileOptionValue(arg);
          break;
        case '-n':
        case '--no-clobber':
          noclobber = true;
          break;
        case '-h':
        case '--help':
          return await help();
        case '-v':
        case '--version':
          return await version();
        default:
          if (arg.indexOf('--') === 0) {
            opt = camelize(arg.replace(/^--(no-)?/, ''));
            if (!Object.hasOwn(marked.defaults, opt)) {
              continue;
            }
            if (arg.indexOf('--no-') === 0) {
              cliOptions[opt] = typeof marked.defaults[opt] !== 'boolean'
                ? null
                : false;
            } else if (typeof marked.defaults[opt] === 'boolean') {
              cliOptions[opt] = argValue === undefined
                ? true
                : argValue !== 'false';
            } else {
              cliOptions[opt] = getOptionValue(arg);
            }
          } else {
            files.push(arg);
          }
          break;
      }
    }

    async function getData() {
      if (string !== undefined) {
        return string;
      }
      if (input) {
        return await readFile(input, 'utf8');
      }
      if (files.length > 0) {
        return await readFile(files.pop(), 'utf8');
      }
      return await getStdin();
    }

    function resolveFile(file) {
      return resolve(file.replace(/^~/, homedir));
    }

    function fileExists(file) {
      return access(resolveFile(file)).then(() => true, () => false);
    }

    async function runConfig(file) {
      const configFile = resolveFile(file);
      let markedConfig;
      try {
        // try require for json
        markedConfig = require(configFile);
      } catch(err) {
        const code = err?.code;
        if (code !== 'ERR_REQUIRE_ESM' && code !== 'ERR_REQUIRE_ASYNC_MODULE') {
          throw err;
        }
        // must import esm
        markedConfig = await import(pathToFileURL(configFile).href);
      }

      if (markedConfig.default) {
        markedConfig = markedConfig.default;
      }

      if (typeof markedConfig === 'function') {
        await markedConfig(marked);
      } else {
        marked.use(markedConfig);
      }
    }

    const data = await getData();

    if (config) {
      if (!await fileExists(config)) {
        throw Error(`Cannot load config file '${config}'`);
      }

      await runConfig(config);
    } else {
      const defaultConfig = [
        '~/.marked.json',
        '~/.marked.js',
        '~/.marked/index.js',
      ];

      for (const configFile of defaultConfig) {
        if (await fileExists(configFile)) {
          await runConfig(configFile);
          break;
        }
      }
    }

    const options = { ...marked.defaults, ...cliOptions };
    let tokenData = data;
    if (tokens) {
      if (marked.defaults.async === true && cliOptions.async === false) {
        throw new Error('marked(): The async option was set to true by an extension. Remove async: false from the parse options object to return a Promise.');
      }
      if (options.hooks) {
        const hooks = options.hooks;
        if (Object.getPrototypeOf(hooks) === marked.Hooks.prototype) {
          options.hooks = Object.assign(Object.create(marked.Hooks.prototype), hooks);
        }
        const tokenHooks = options.hooks;
        const hookOptions = tokenHooks.options;
        const hookBlock = tokenHooks.block;
        tokenHooks.options = options;
        tokenHooks.block = true;
        try {
          tokenData = options.async
            ? await tokenHooks.preprocess(data)
            : tokenHooks.preprocess(data);
        } finally {
          if (tokenHooks === hooks) {
            tokenHooks.options = hookOptions;
            tokenHooks.block = hookBlock;
          }
        }
      }
    }
    const html = tokens
      ? JSON.stringify(marked.lexer(tokenData, options), null, 2)
      : await marked.parse(data, options);

    if (output) {
      try {
        return await writeFile(output, html, { flag: noclobber ? 'wx' : 'w' });
      } catch(err) {
        if (noclobber && err.code === 'EEXIST') {
          throw Error('marked: output file \'' + output + '\' already exists, disable the \'-n\' / \'--no-clobber\' flag to overwrite\n');
        }
        throw err;
      }
    }

    const { stdout } = nodeProcess;
    await new Promise((resolve, reject) => {
      function onWriteError(err) {
        if (err.code === 'EPIPE') {
          resolve();
        } else {
          reject(err);
        }
      }

      // A failed write calls the callback and also emits an 'error' event.
      stdout.once('error', onWriteError);
      stdout.write(html + '\n', (err) => {
        if (err) {
          onWriteError(err);
        } else {
          stdout.off('error', onWriteError);
          resolve();
        }
      });
    });
  }

  /**
   * Helpers
   */
  function getStdin() {
    return new Promise((resolve, reject) => {
      const stdin = nodeProcess.stdin;
      let buff = '';

      stdin.setEncoding('utf8');

      stdin.on('data', function(data) {
        buff += data;
      });

      stdin.on('error', function(err) {
        reject(err);
      });

      stdin.on('end', function() {
        resolve(buff);
      });

      stdin.resume();
    });
  }

  /**
   * @param {string} text
   */
  function camelize(text) {
    return text.replace(/(\w)-(\w)/g, function(_, a, b) {
      return a + b.toUpperCase();
    });
  }

  try {
    await start(nodeProcess.argv.slice(2));
    nodeProcess.exit(0);
  } catch(err) {
    const message = err?.code === 'ENOENT'
      ? 'marked: ' + err.path + ': No such file or directory'
      : String(err?.message ?? err ?? 'marked: command failed without an error message');
    await new Promise(resolve => {
      nodeProcess.stderr.write(message, resolve);
    });
    return nodeProcess.exit(1);
  }
}
