import { execFileSync, execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const USAGE = [
  'Usage: node compare-pr.mjs --base-dir <dir> --pr-dir <dir> [options]',
  '',
  'Options:',
  '  --base-dir <dir>   Base (master) repository or worktree directory (required)',
  '  --pr-dir <dir>     PR repository or worktree directory (required)',
  '  --rules            Compare Lexer.rules keys, types, and capture group counts',
  '  --bundle           Compare lib/ bundle sizes and npm pack output',
  '  --types            Compare generated lib/marked.d.ts public type declarations',
  '  -h, --help         Show this help message',
  '',
  'If none of --rules, --bundle, or --types is specified, all checks run',
  '(--types is skipped automatically when lib/marked.d.ts is not built).',
].join('\n');

function parseArgs(argv) {
  const opts = {
    baseDir: null,
    prDir: null,
    rules: false,
    bundle: false,
    types: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--base-dir') {
      opts.baseDir = resolve(argv[++i]);
    } else if (arg.startsWith('--base-dir=')) {
      opts.baseDir = resolve(arg.slice('--base-dir='.length));
    } else if (arg === '--pr-dir') {
      opts.prDir = resolve(argv[++i]);
    } else if (arg.startsWith('--pr-dir=')) {
      opts.prDir = resolve(arg.slice('--pr-dir='.length));
    } else if (arg === '--rules') {
      opts.rules = true;
    } else if (arg === '--bundle') {
      opts.bundle = true;
    } else if (arg === '--types') {
      opts.types = 'explicit';
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  if (!opts.help && (!opts.baseDir || !opts.prDir)) {
    throw new Error('Both --base-dir and --pr-dir are required.');
  }

  if (!opts.rules && !opts.bundle && !opts.types) {
    opts.rules = true;
    opts.bundle = true;
    opts.types = 'auto';
  }

  return opts;
}

function countCaptureGroups(regex) {
  try {
    return new RegExp(`${regex.source}|`).exec('').length - 1;
  } catch {
    return null;
  }
}

function flattenRules(obj, prefix = '', out = new Map()) {
  if (!obj || typeof obj !== 'object') {
    return out;
  }

  for (const key of Object.keys(obj)) {
    const val = obj[key];
    const path = prefix ? `${prefix}.${key}` : key;
    if (val instanceof RegExp) {
      out.set(path, {
        kind: 'regexp',
        source: val.source,
        flags: val.flags,
        groups: countCaptureGroups(val),
      });
    } else if (typeof val === 'function') {
      out.set(path, { kind: 'function' });
    } else if (val && typeof val === 'object' && typeof val.exec === 'function') {
      out.set(path, { kind: 'noop' });
    } else if (val && typeof val === 'object') {
      flattenRules(val, path, out);
    }
  }

  return out;
}

async function loadRules(dir, label) {
  const esmPath = resolve(dir, 'lib/marked.esm.js');
  if (!existsSync(esmPath)) {
    throw new Error(`Missing ${esmPath} (${label}). Run "npm run build:esbuild" or "npm run build" in ${dir} first.`);
  }
  const mod = await import(pathToFileURL(esmPath).href);
  if (!mod.Lexer?.rules) {
    throw new Error(`Could not load Lexer.rules from ${esmPath}`);
  }
  return flattenRules(mod.Lexer.rules);
}

async function compareRules(baseDir, prDir) {
  const baseRules = await loadRules(baseDir, 'base');
  const prRules = await loadRules(prDir, 'pr');

  const breaking = [];
  const modified = [];
  const added = [];

  for (const [path, baseRule] of baseRules) {
    const prRule = prRules.get(path);
    if (!prRule) {
      breaking.push(`REMOVED rule: ${path} (was ${baseRule.kind})`);
      continue;
    }
    if (baseRule.kind !== prRule.kind) {
      breaking.push(`TYPE CHANGED for ${path}: ${baseRule.kind} -> ${prRule.kind}`);
      continue;
    }
    if (baseRule.kind === 'regexp') {
      if (baseRule.groups !== prRule.groups) {
        breaking.push(`CAPTURE GROUPS CHANGED for ${path}: ${baseRule.groups} -> ${prRule.groups}`);
      } else if (baseRule.source !== prRule.source || baseRule.flags !== prRule.flags) {
        modified.push(`${path} (capture groups: ${prRule.groups}, flags: /${baseRule.flags}/ -> /${prRule.flags}/)`);
      }
    }
  }

  for (const [path, prRule] of prRules) {
    if (!baseRules.has(path)) {
      const detail = prRule.kind === 'regexp' ? `regexp, ${prRule.groups} capture groups` : prRule.kind;
      added.push(`${path} (${detail})`);
    }
  }

  console.log('## Lexer.rules Comparison\n');
  console.log(`### Breaking Changes (${breaking.length})`);
  if (breaking.length === 0) {
    console.log('- None');
  } else {
    for (const item of breaking) {
      console.log(`- ${item}`);
    }
  }

  console.log(`\n### Modified Rules (same capture group count) (${modified.length})`);
  if (modified.length === 0) {
    console.log('- None');
  } else {
    console.log('- Note: verify numbered capture group semantics did not shift and run `node test/recheck.ts --safe <rule.path>` on each.');
    for (const item of modified) {
      console.log(`- ${item}`);
    }
  }

  console.log(`\n### Added Rules (${added.length})`);
  if (added.length === 0) {
    console.log('- None');
  } else {
    for (const item of added) {
      console.log(`- ${item}`);
    }
  }
}

function readBundleStats(dir, label) {
  const esmPath = resolve(dir, 'lib/marked.esm.js');
  const umdPath = resolve(dir, 'lib/marked.umd.js');
  if (!existsSync(esmPath)) {
    throw new Error(`Missing ${esmPath} (${label}). Run "npm run build" or "npm run build:esbuild" in ${dir} first.`);
  }
  if (!existsSync(umdPath)) {
    throw new Error(`Missing ${umdPath} (${label}). Run "npm run build" or "npm run build:esbuild" in ${dir} first.`);
  }

  const esm = readFileSync(esmPath);
  const umd = readFileSync(umdPath);
  const packRaw = execSync('npm pack --dry-run --json', {
    cwd: dir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const jsonStart = packRaw.indexOf('[');
  if (jsonStart === -1) {
    throw new Error(`Unexpected output from "npm pack --dry-run --json" in ${dir}: ${packRaw}`);
  }
  const pack = JSON.parse(packRaw.slice(jsonStart))[0];

  return {
    esmMin: esm.length,
    esmGz: gzipSync(esm).length,
    umdMin: umd.length,
    umdGz: gzipSync(umd).length,
    packSize: pack.size,
    unpackedSize: pack.unpackedSize,
    entryCount: pack.entryCount,
    files: (pack.files || []).map((f) => f.path).sort(),
  };
}

function formatDelta(baseVal, prVal, unit = 'B') {
  const diff = prVal - baseVal;
  const sign = diff > 0 ? '+' : '';
  if (unit === 'files') {
    return `${sign}${diff}`;
  }
  const pct = baseVal === 0 ? '0.00' : ((diff / baseVal) * 100).toFixed(2);
  return `${sign}${diff} ${unit} (${sign}${pct}%)`;
}

function compareBundles(baseDir, prDir) {
  const base = readBundleStats(baseDir, 'base');
  const pr = readBundleStats(prDir, 'pr');

  const rows = [
    ['`lib/marked.esm.js` (minified)', `${base.esmMin} B`, `${pr.esmMin} B`, formatDelta(base.esmMin, pr.esmMin)],
    ['`lib/marked.esm.js` (gzipped)', `${base.esmGz} B`, `${pr.esmGz} B`, formatDelta(base.esmGz, pr.esmGz)],
    ['`lib/marked.umd.js` (minified)', `${base.umdMin} B`, `${pr.umdMin} B`, formatDelta(base.umdMin, pr.umdMin)],
    ['`lib/marked.umd.js` (gzipped)', `${base.umdGz} B`, `${pr.umdGz} B`, formatDelta(base.umdGz, pr.umdGz)],
    ['`npm pack` tarball', `${base.packSize} B`, `${pr.packSize} B`, formatDelta(base.packSize, pr.packSize)],
    ['`npm pack` unpacked', `${base.unpackedSize} B`, `${pr.unpackedSize} B`, formatDelta(base.unpackedSize, pr.unpackedSize)],
    ['`npm pack` files', `${base.entryCount}`, `${pr.entryCount}`, formatDelta(base.entryCount, pr.entryCount, 'files')],
  ];

  console.log('\n## Bundle & npm Package Size Comparison\n');
  console.log('| Artifact | Base | PR | Delta |');
  console.log('| --- | ---: | ---: | ---: |');
  for (const [name, b, p, d] of rows) {
    console.log(`| ${name} | ${b} | ${p} | ${d} |`);
  }

  const baseFiles = new Set(base.files);
  const prFiles = new Set(pr.files);
  const addedFiles = pr.files.filter((f) => !baseFiles.has(f));
  const removedFiles = base.files.filter((f) => !prFiles.has(f));

  if (addedFiles.length > 0 || removedFiles.length > 0) {
    console.log('\n### Packaged File Diff');
    for (const file of addedFiles) {
      console.log(`- ADDED: ${file}`);
    }
    for (const file of removedFiles) {
      console.log(`- REMOVED: ${file}`);
    }
  }

  const warnings = [];
  if (pr.esmMin - base.esmMin > 1024) {
    warnings.push(`lib/marked.esm.js minified grew by +${pr.esmMin - base.esmMin} B (> 1024 B)`);
  }
  if (pr.umdMin - base.umdMin > 1024) {
    warnings.push(`lib/marked.umd.js minified grew by +${pr.umdMin - base.umdMin} B (> 1024 B)`);
  }
  if (pr.esmGz - base.esmGz > 512) {
    warnings.push(`lib/marked.esm.js gzipped grew by +${pr.esmGz - base.esmGz} B (> 512 B)`);
  }
  if (pr.umdGz - base.umdGz > 512) {
    warnings.push(`lib/marked.umd.js gzipped grew by +${pr.umdGz - base.umdGz} B (> 512 B)`);
  }
  if (addedFiles.length > 0) {
    warnings.push(`npm pack added ${addedFiles.length} file(s): ${addedFiles.join(', ')}`);
  }

  if (warnings.length > 0) {
    console.log('\n### Bundle Warnings');
    for (const warning of warnings) {
      console.log(`- WARN: ${warning}`);
    }
  }
}

function compareTypes(baseDir, prDir, mode) {
  const baseDtsPath = resolve(baseDir, 'lib/marked.d.ts');
  const prDtsPath = resolve(prDir, 'lib/marked.d.ts');
  const baseExists = existsSync(baseDtsPath);
  const prExists = existsSync(prDtsPath);

  if (!baseExists || !prExists) {
    if (mode === 'explicit') {
      const missing = !baseExists ? `${baseDtsPath} (base)` : `${prDtsPath} (pr)`;
      const dir = !baseExists ? baseDir : prDir;
      throw new Error(`Missing ${missing}. Run "npm run build:types" or "npm run build" in ${dir} first.`);
    }
    console.log('\n## Public Types Comparison (lib/marked.d.ts)\n');
    console.log('- Skipped (lib/marked.d.ts not built in one or both directories; run "npm run build:types" and pass --types to compare).');
    return;
  }

  const baseContent = readFileSync(baseDtsPath, 'utf8').replace(/\r\n/g, '\n');
  const prContent = readFileSync(prDtsPath, 'utf8').replace(/\r\n/g, '\n');

  console.log('\n## Public Types Comparison (lib/marked.d.ts)\n');
  if (baseContent === prContent) {
    console.log('- No changes');
    return;
  }

  let diffText = '';
  try {
    diffText = execFileSync(
      'git',
      ['diff', '--no-index', '--no-color', '--', baseDtsPath, prDtsPath],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
  } catch(err) {
    if (err?.status === 1 && typeof err.stdout === 'string') {
      diffText = err.stdout;
    } else {
      const baseLines = baseContent.split('\n').length;
      const prLines = prContent.split('\n').length;
      const lineDelta = prLines - baseLines;
      console.log(`- Changed (${baseContent.length} B -> ${prContent.length} B, ${lineDelta >= 0 ? '+' : ''}${lineDelta} lines; git diff unavailable).`);
      console.log('- WARN: inspect lib/marked.d.ts manually for leaked internal fields (e.g., Lexer.state) or breaking type changes.');
      return;
    }
  }

  console.log('```diff');
  console.log(diffText.trimEnd());
  console.log('```');
  console.log('\n- WARN: lib/marked.d.ts changed; verify no internal fields leaked (e.g., Lexer.state) and check for breaking public type changes.');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(USAGE);
    return;
  }

  if (opts.rules) {
    await compareRules(opts.baseDir, opts.prDir);
  }
  if (opts.bundle) {
    compareBundles(opts.baseDir, opts.prDir);
  }
  if (opts.types) {
    compareTypes(opts.baseDir, opts.prDir, opts.types);
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exitCode = 1;
});
