import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { Parser as CommonMarkParser, HtmlRenderer as CommonMarkHtmlRenderer } from 'commonmark';
import { load as loadHtml } from 'cheerio';
import { getTests, htmlIsEqual, firstDiff } from '@markedjs/testutils';

const USAGE = [
  'Usage: node check-spec-outputs.mjs [options] [spec-file.md ...]',
  '',
  'Options:',
  '  --base <ref>               Auto-discover added/modified .md spec files vs <ref>',
  '  --repo <dir>               Repository directory for --base (default: cwd)',
  '  --mode <mode>              Override flavor: auto | commonmark | gfm | pedantic',
  '  --gfm-mode <mode>          GitHub API mode: auto | markdown | gfm',
  '  -h, --help                 Show this help message',
].join('\n');

function parseArgs(argv) {
  const opts = {
    base: null,
    repo: process.cwd(),
    mode: 'auto',
    gfmMode: 'auto',
    help: false,
    files: [],
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--base') {
      opts.base = argv[++i];
    } else if (arg.startsWith('--base=')) {
      opts.base = arg.slice('--base='.length);
    } else if (arg === '--repo') {
      opts.repo = resolve(argv[++i]);
    } else if (arg.startsWith('--repo=')) {
      opts.repo = resolve(arg.slice('--repo='.length));
    } else if (arg === '--mode') {
      opts.mode = argv[++i];
    } else if (arg.startsWith('--mode=')) {
      opts.mode = arg.slice('--mode='.length);
    } else if (arg === '--gfm-mode') {
      opts.gfmMode = argv[++i];
    } else if (arg.startsWith('--gfm-mode=')) {
      opts.gfmMode = arg.slice('--gfm-mode='.length);
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      opts.files.push(arg);
    }
  }

  if (!['auto', 'commonmark', 'gfm', 'pedantic'].includes(opts.mode)) {
    throw new Error(`Invalid --mode: ${opts.mode}`);
  }
  if (!['auto', 'markdown', 'gfm'].includes(opts.gfmMode)) {
    throw new Error(`Invalid --gfm-mode: ${opts.gfmMode}`);
  }

  return opts;
}

function isUnderNewSpecs(absPath) {
  return absPath.replace(/\\/g, '/').includes('/test/specs/new/');
}

function listChangedFiles(repoDir, baseRef, pathspec) {
  const diffOut = execFileSync(
    'git',
    ['diff', '--name-only', '--diff-filter=AM', `${baseRef}...HEAD`, '--', pathspec],
    { cwd: repoDir, encoding: 'utf8' },
  );
  const untrackedOut = execFileSync(
    'git',
    ['ls-files', '--others', '--exclude-standard', '--', pathspec],
    { cwd: repoDir, encoding: 'utf8' },
  );

  const set = new Set();
  for (const line of `${diffOut}\n${untrackedOut}`.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed) {
      set.add(resolve(repoDir, trimmed));
    }
  }
  return Array.from(set).sort();
}

function discoverSpecFiles(repoDir, baseRef) {
  return listChangedFiles(repoDir, baseRef, 'test/specs')
    .filter((filePath) => filePath.endsWith('.md'));
}

function checkNewSpecFormat(filePaths, repoDir) {
  const violations = [];
  for (const absPath of filePaths) {
    if (!isUnderNewSpecs(absPath)) {
      continue;
    }
    const relPath = relative(repoDir, absPath).replace(/\\/g, '/');
    if (!absPath.endsWith('.md') && !absPath.endsWith('.html')) {
      violations.push(`INVALID FORMAT in test/specs/new/ (must be .md & .html pairs): ${relPath}`);
      continue;
    }
    if (absPath.endsWith('.md')) {
      const htmlPath = absPath.replace(/\.md$/, '.html');
      if (!existsSync(htmlPath)) {
        violations.push(`UNPAIRED SPEC in test/specs/new/ (missing .html): ${relPath}`);
      }
    } else if (absPath.endsWith('.html')) {
      const mdPath = absPath.replace(/\.html$/, '.md');
      if (!existsSync(mdPath)) {
        violations.push(`UNPAIRED SPEC in test/specs/new/ (missing .md): ${relPath}`);
      }
    }
  }
  return violations;
}

function resolveInputFiles(files, repoDir) {
  const resolved = [];
  for (const file of files) {
    if (resolve(file) === file) {
      resolved.push(file);
      continue;
    }
    const fromCwd = resolve(process.cwd(), file);
    if (existsSync(fromCwd)) {
      resolved.push(fromCwd);
    } else {
      resolved.push(resolve(repoDir, file));
    }
  }
  return resolved;
}

function hasExplicitGfmOption(absPath) {
  const raw = readFileSync(absPath, 'utf8');
  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fmMatch) {
    return false;
  }
  return /^gfm\s*:/m.test(fmMatch[1]);
}

async function loadSpecFile(absPath, repoDir) {
  const htmlPath = absPath.replace(/[^.]+$/, 'html');
  if (!existsSync(htmlPath)) {
    if (!isUnderNewSpecs(absPath)) {
      console.warn(`WARN: Skipping ${absPath} (missing paired .html file: ${htmlPath})`);
    }
    return null;
  }

  const sections = await getTests(absPath);
  const sectionNames = Object.keys(sections);
  if (sectionNames.length === 0 || sections[sectionNames[0]].specs.length === 0) {
    throw new Error(`Could not load spec from ${absPath}`);
  }

  const spec = sections[sectionNames[0]].specs[0];
  const relPath = relative(repoDir, absPath).replace(/\\/g, '/');
  return {
    absPath,
    relPath,
    markdown: spec.markdown,
    html: spec.html ?? '',
    options: spec.options || {},
    explicitGfm: hasExplicitGfmOption(absPath),
  };
}

function classifyFlavor(spec, modeOverride) {
  if (modeOverride !== 'auto') {
    return modeOverride;
  }
  const normalizedPath = spec.absPath.replace(/\\/g, '/');
  if (spec.options.pedantic === true || normalizedPath.includes('/test/specs/original/')) {
    return 'pedantic';
  }
  if (spec.options.gfm === false) {
    return 'commonmark';
  }
  if (spec.explicitGfm && spec.options.gfm === true) {
    return 'gfm';
  }
  return 'default';
}

function selectGitHubApiMode(spec, gfmModeOverride) {
  if (gfmModeOverride !== 'auto') {
    return gfmModeOverride;
  }
  if (spec.options.breaks === true || /^\s*(?:[-*+]|\d+\.)\s+\[[ xX]\]/m.test(spec.markdown)) {
    return 'gfm';
  }
  return 'markdown';
}

const cmParser = new CommonMarkParser();
const cmRenderer = new CommonMarkHtmlRenderer();

function runCommonMark(markdown) {
  return cmRenderer.render(cmParser.parse(markdown));
}

async function runGfm(markdown, apiMode) {
  const payload = JSON.stringify({
    text: markdown,
    mode: apiMode,
  });

  try {
    return execFileSync('gh', ['api', '/markdown', '--input', '-'], {
      input: payload,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch {
    const res = await fetch('https://api.github.com/markdown', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/html',
        'User-Agent': 'marked-pr-review',
      },
      body: payload,
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`GitHub /markdown API failed (${res.status}): ${text}`);
    }
    return text;
  }
}

function stripGitHubWrappers(html) {
  const $ = loadHtml(html, null, false);

  $('markdown-accessiblity-table').each((_, el) => {
    $(el).replaceWith($(el).html() || '');
  });
  $('table[role="table"]').removeAttr('role');

  $('a[rel]').each((_, el) => {
    const rel = $(el).attr('rel');
    if (rel === 'nofollow') {
      $(el).removeAttr('rel');
    }
  });

  $('ul.contains-task-list, ol.contains-task-list').removeClass('contains-task-list');
  $('li.task-list-item').removeClass('task-list-item');
  $('input.task-list-item-checkbox').each((_, el) => {
    $(el).removeClass('task-list-item-checkbox');
    if ($(el).attr('id') === '') {
      $(el).removeAttr('id');
    }
    $(el).removeAttr('aria-label');
  });

  $('*').each((_, el) => {
    if ($(el).attr('class') === '') {
      $(el).removeAttr('class');
    }
  });

  return $.html();
}

async function runMarkdownPl(markdown) {
  const res = await fetch('https://daringfireball.net/projects/markdown/dingus', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'marked-pr-review',
    },
    body: new URLSearchParams({
      text: '',
      markdown,
      filter: 'markdown',
      view: 'source',
      convert: 'Convert',
    }),
  });

  if (!res.ok) {
    throw new Error(`Daring Fireball Dingus failed with HTTP ${res.status}`);
  }

  const pageHtml = await res.text();
  const $ = loadHtml(pageHtml);
  const textarea = $('textarea[name="xhtml"]');
  if (textarea.length === 0) {
    throw new Error('Could not find textarea[name="xhtml"] in Daring Fireball Dingus response');
  }
  return textarea.val() ?? textarea.text();
}

function detectDuplicates(specs) {
  const groups = new Map();
  for (const spec of specs) {
    const normalizedPath = spec.absPath.replace(/\\/g, '/');
    if (spec.options.pedantic === true || normalizedPath.includes('/test/specs/original/')) {
      continue;
    }
    const key = spec.markdown.replace(/\r\n/g, '\n').trim();
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key).push(spec);
  }

  const duplicates = [];
  for (const group of groups.values()) {
    if (group.length < 2) {
      continue;
    }
    const hasCommonMark = group.some((s) => s.options.gfm === false);
    const hasGfm = group.some((s) => s.options.gfm !== false);
    if (hasCommonMark && hasGfm) {
      const htmlEqual = group.every((s) => htmlIsEqual(s.html, group[0].html));
      duplicates.push({
        files: group.map((s) => s.relPath),
        htmlEqual,
      });
    }
  }
  return duplicates;
}

function compareOutput(expectedHtml, refHtml, renderExact) {
  const equal = htmlIsEqual(refHtml, expectedHtml);
  const exactEqual = renderExact ? refHtml === expectedHtml : null;
  const diff = equal ? null : firstDiff(refHtml, expectedHtml);
  return {
    equal,
    exactEqual,
    diff,
  };
}

function printMismatchDetails(label, expectedHtml, refHtml, diff) {
  console.log(`  [${label}] Expected .html:`);
  console.log(expectedHtml.trimEnd().split('\n').map((l) => `    ${l}`).join('\n'));
  console.log(`  [${label}] Reference output:`);
  console.log(refHtml.trimEnd().split('\n').map((l) => `    ${l}`).join('\n'));
  if (diff) {
    console.log(`  [${label}] First diff:`);
    console.log(`    expected: ${JSON.stringify(diff.expected)}`);
    console.log(`    ref     : ${JSON.stringify(diff.actual)}`);
  }
}

async function checkSpec(spec, opts) {
  const flavor = classifyFlavor(spec, opts.mode);
  const renderExact = spec.options.renderExact === true;
  let failed = false;

  console.log(`\nFile: ${spec.relPath}`);
  console.log(`  Flavor: ${flavor} | Options: ${JSON.stringify(spec.options)}`);

  if (flavor === 'pedantic') {
    try {
      const refHtml = await runMarkdownPl(spec.markdown);
      const cmp = compareOutput(spec.html, refHtml, renderExact);
      if (cmp.equal) {
        console.log('  Original Markdown.pl: PASS');
        if (renderExact && !cmp.exactEqual) {
          console.log('  Note: renderExact is true and whitespace/newlines differ from Markdown.pl raw output.');
        }
      } else {
        failed = true;
        console.log('  Original Markdown.pl: MISMATCH');
        printMismatchDetails('Markdown.pl', spec.html, refHtml, cmp.diff);
      }
    } catch(err) {
      failed = true;
      console.log(`  Original Markdown.pl: ERROR (${err.message})`);
    }
    return failed;
  }

  if (flavor === 'commonmark') {
    const refHtml = runCommonMark(spec.markdown);
    const cmp = compareOutput(spec.html, refHtml, renderExact);
    if (cmp.equal) {
      console.log('  CommonMark: PASS');
      if (renderExact && !cmp.exactEqual) {
        console.log('  Note: renderExact is true and whitespace/newlines differ from commonmark raw output.');
      }
    } else {
      failed = true;
      console.log('  CommonMark: MISMATCH');
      printMismatchDetails('CommonMark', spec.html, refHtml, cmp.diff);
    }
    return failed;
  }

  // 'gfm' or 'default'
  const apiMode = selectGitHubApiMode(spec, opts.gfmMode);
  try {
    const refHtml = await runGfm(spec.markdown, apiMode);
    const cmp = compareOutput(spec.html, refHtml, renderExact);
    if (cmp.equal) {
      console.log(`  GFM (${apiMode}): PASS`);
    } else {
      const stripped = stripGitHubWrappers(refHtml);
      const strippedCmp = compareOutput(spec.html, stripped, renderExact);
      if (strippedCmp.equal) {
        console.log(`  GFM (${apiMode}): PASS (GitHub wrapper diff only)`);
      } else {
        failed = true;
        console.log(`  GFM (${apiMode}): MISMATCH`);
        printMismatchDetails(`GFM (${apiMode})`, spec.html, refHtml, cmp.diff);
      }
    }
  } catch(err) {
    failed = true;
    console.log(`  GFM (${apiMode}): ERROR (${err.message})`);
  }

  if (flavor === 'default') {
    const cmHtml = runCommonMark(spec.markdown);
    const cmCmp = compareOutput(spec.html, cmHtml, renderExact);
    console.log(`  CommonMark (informational, gfm omitted): ${cmCmp.equal ? 'PASS' : 'DIFF'}`);
    if (!cmCmp.equal && failed) {
      printMismatchDetails('CommonMark', spec.html, cmHtml, cmCmp.diff);
    }
  }

  return failed;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(USAGE);
    return;
  }

  const allTargetFiles = opts.base
    ? listChangedFiles(opts.repo, opts.base, 'test/specs/new')
    : resolveInputFiles(opts.files, opts.repo);
  const formatViolations = checkNewSpecFormat(allTargetFiles, opts.repo);

  const filePaths = opts.base
    ? discoverSpecFiles(opts.repo, opts.base)
    : allTargetFiles.filter((filePath) => filePath.endsWith('.md'));

  let hasFailures = formatViolations.length > 0;

  if (filePaths.length === 0 && formatViolations.length === 0) {
    console.log('No spec .md files found to check.');
    return;
  }

  const specs = [];
  for (const filePath of filePaths) {
    const loaded = await loadSpecFile(filePath, opts.repo);
    if (loaded) {
      specs.push(loaded);
    }
  }

  if (specs.length === 0 && formatViolations.length === 0) {
    console.log('No valid spec .md/.html pairs found to check.');
    return;
  }

  for (const spec of specs) {
    const failed = await checkSpec(spec, opts);
    if (failed) {
      hasFailures = true;
    }
  }

  const duplicates = detectDuplicates(specs);
  if (duplicates.length > 0) {
    hasFailures = true;
    console.log('\nDUPLICATE CommonMark / GFM Tests Detected:');
    for (const dup of duplicates) {
      console.log(`  - ${dup.files.join(' <-> ')} (html equal: ${dup.htmlEqual})`);
    }
  }

  if (formatViolations.length > 0) {
    console.log('\nINVALID test/specs/new/ File Format / Pairing:');
    for (const violation of formatViolations) {
      console.log(`  - ${violation}`);
    }
  }

  if (hasFailures) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
