import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { Parser as CommonMarkParser, HtmlRenderer as CommonMarkHtmlRenderer } from 'commonmark';
import { load as loadHtml } from 'cheerio';
import { getTests, htmlIsEqual, firstDiff } from '@markedjs/testutils';

const UNICODE_OR_TAB_WS = /[\t\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]/;

const USAGE = [
  'Usage: node check-spec-outputs.mjs [options] [spec-file.md ...]',
  '',
  'Options:',
  '  --base <ref>               Auto-discover added/modified .md spec files vs <ref>',
  '  --repo <dir>               Repository directory for --base (default: cwd)',
  '  --mode <mode>              Override flavor: auto | commonmark | gfm | pedantic',
  '  --gfm-mode <mode>          GitHub API mode: auto | markdown (gfm-readme) | gfm (gfm-comment)',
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
  const gfmModeAliases = {
    'gfm-readme': 'markdown',
    'gfm-comment': 'gfm',
  };
  if (Object.hasOwn(gfmModeAliases, opts.gfmMode)) {
    opts.gfmMode = gfmModeAliases[opts.gfmMode];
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
  const mergeBase = execFileSync(
    'git',
    ['merge-base', baseRef, 'HEAD'],
    { cwd: repoDir, encoding: 'utf8' },
  ).trim();
  const diffOut = execFileSync(
    'git',
    ['diff', '--name-only', '--diff-filter=AM', mergeBase, '--', pathspec],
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

function mapSpecsToMdFiles(filePaths) {
  const set = new Set();
  for (const filePath of filePaths) {
    if (filePath.endsWith('.md')) {
      set.add(filePath);
    } else if (filePath.endsWith('.html')) {
      const mdPath = filePath.replace(/\.html$/, '.md');
      if (existsSync(mdPath)) {
        set.add(mdPath);
      }
    }
  }
  return Array.from(set).sort();
}

function discoverSpecFiles(repoDir, baseRef) {
  return mapSpecsToMdFiles(listChangedFiles(repoDir, baseRef, 'test/specs'));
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

function hasOnlyFrontMatter(absPath) {
  const raw = readFileSync(absPath, 'utf8');
  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fmMatch) {
    return false;
  }
  return /^only\s*:\s*true\b/m.test(fmMatch[1]);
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
    hasOnly: spec.options?.only === true || hasOnlyFrontMatter(absPath),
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
  return spec.options.breaks === true ? 'gfm' : 'markdown';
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

  $('div.markdown-heading').each((_, el) => {
    const $el = $(el);
    $el.children('a.anchor').remove();
    $el.find('.heading-element').removeClass('heading-element').removeAttr('dir');
    $el.replaceWith($el.html() || '');
  });

  $('div.highlight').each((_, el) => {
    const $el = $(el);
    const $pre = $el.children('pre').first();
    if ($pre.length === 0) {
      return;
    }
    const classAttr = $el.attr('class') || '';
    const langMatch = classAttr.match(/\bhighlight-source-([a-z0-9_+-]+)\b/i);
    const $code = $('<code></code>').text($pre.text());
    if (langMatch) {
      $code.addClass(`language-${langMatch[1].toLowerCase()}`);
    }
    $el.replaceWith($('<pre></pre>').append($code));
  });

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

function normalizeMarkdownKey(markdown) {
  return markdown.replace(/\r\n/g, '\n').replace(/\n$/, '');
}

function flavorKey(spec) {
  return JSON.stringify({
    gfm: spec.options.gfm !== false,
    pedantic: spec.options.pedantic === true,
    breaks: spec.options.breaks === true,
  });
}

function extractMarkdownBody(absPath) {
  const raw = readFileSync(absPath, 'utf8').replace(/\r\n/g, '\n');
  const fmMatch = raw.match(/^---\n[\s\S]*?\n---\n?/);
  const body = fmMatch ? raw.slice(fmMatch[0].length) : raw;
  return body.replace(/\n$/, '');
}

function isPedanticSpec(spec) {
  const normalizedPath = spec.absPath.replace(/\\/g, '/');
  return spec.options.pedantic === true || normalizedPath.includes('/test/specs/original/');
}

async function detectDuplicates(specs, repoDir) {
  const crossGroups = new Map();
  const sameFlavorGroups = new Map();

  for (const spec of specs) {
    const mdKey = normalizeMarkdownKey(spec.markdown);
    const sfKey = `${mdKey}\0${flavorKey(spec)}`;
    if (!sameFlavorGroups.has(sfKey)) {
      sameFlavorGroups.set(sfKey, []);
    }
    sameFlavorGroups.get(sfKey).push(spec);

    if (isPedanticSpec(spec)) {
      continue;
    }
    if (!crossGroups.has(mdKey)) {
      crossGroups.set(mdKey, []);
    }
    crossGroups.get(mdKey).push(spec);
  }

  const crossFlavor = [];
  for (const group of crossGroups.values()) {
    if (group.length < 2) {
      continue;
    }
    const hasCommonMark = group.some((s) => s.options.gfm === false);
    const hasGfm = group.some((s) => s.options.gfm !== false);
    if (hasCommonMark && hasGfm) {
      const htmlEqual = group.every((s) => htmlIsEqual(s.html, group[0].html));
      crossFlavor.push({
        files: group.map((s) => s.relPath),
        htmlEqual,
      });
    }
  }

  const sameFlavor = [];
  for (const group of sameFlavorGroups.values()) {
    if (group.length >= 2) {
      sameFlavor.push({
        files: group.map((s) => s.relPath),
      });
    }
  }

  const existing = [];
  const newSpecsDir = resolve(repoDir, 'test/specs/new');
  if (existsSync(newSpecsDir)) {
    const prPaths = new Set(specs.map((s) => s.absPath));
    const prByMd = new Map();
    const prTrimmed = new Set();
    for (const spec of specs) {
      const mdKey = normalizeMarkdownKey(spec.markdown);
      prTrimmed.add(mdKey.trim());
      if (!prByMd.has(mdKey)) {
        prByMd.set(mdKey, []);
      }
      prByMd.get(mdKey).push(spec);
    }

    const entries = readdirSync(newSpecsDir).filter((name) => name.endsWith('.md')).sort();
    for (const entry of entries) {
      const candidatePath = resolve(newSpecsDir, entry);
      if (prPaths.has(candidatePath)) {
        continue;
      }
      if (!prTrimmed.has(extractMarkdownBody(candidatePath).trim())) {
        continue;
      }
      const existingSpec = await loadSpecFile(candidatePath, repoDir);
      if (!existingSpec) {
        continue;
      }
      const mdKey = normalizeMarkdownKey(existingSpec.markdown);
      const matchingPrSpecs = prByMd.get(mdKey);
      if (!matchingPrSpecs) {
        continue;
      }
      for (const prSpec of matchingPrSpecs) {
        if (flavorKey(prSpec) === flavorKey(existingSpec)) {
          existing.push({
            prFile: prSpec.relPath,
            existingFile: existingSpec.relPath,
            reason: 'same flavor & markdown',
          });
        } else if (
          !isPedanticSpec(prSpec)
          && !isPedanticSpec(existingSpec)
          && (prSpec.options.gfm === false) !== (existingSpec.options.gfm === false)
          && htmlIsEqual(prSpec.html, existingSpec.html)
        ) {
          existing.push({
            prFile: prSpec.relPath,
            existingFile: existingSpec.relPath,
            reason: 'CommonMark vs GFM with identical HTML',
          });
        }
      }
    }
  }

  return { crossFlavor, sameFlavor, existing };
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
  if (!renderExact && UNICODE_OR_TAB_WS.test(spec.html)) {
    console.log('  Note: .html contains tabs or Unicode whitespace without renderExact: true (HTML differ normalizes whitespace).');
  }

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
  const gfmLabel = apiMode === 'gfm'
    ? 'GFM Comment (mode=gfm)'
    : 'GFM Readme (mode=markdown)';
  try {
    const refHtml = await runGfm(spec.markdown, apiMode);
    const cmp = compareOutput(spec.html, refHtml, renderExact);
    if (cmp.equal) {
      console.log(`  ${gfmLabel}: PASS`);
      if (renderExact && !cmp.exactEqual) {
        console.log('  Note: renderExact is true and whitespace/newlines differ from GFM raw output.');
      }
    } else {
      const stripped = stripGitHubWrappers(refHtml);
      const strippedCmp = compareOutput(spec.html, stripped, renderExact);
      if (strippedCmp.equal) {
        console.log(`  ${gfmLabel}: PASS (GitHub wrapper diff only)`);
        if (renderExact && !strippedCmp.exactEqual) {
          console.log('  Note: renderExact is true and whitespace/newlines differ from stripped GFM output.');
        }
      } else {
        failed = true;
        console.log(`  ${gfmLabel}: MISMATCH`);
        printMismatchDetails(gfmLabel, spec.html, refHtml, cmp.diff);
      }
    }
  } catch(err) {
    failed = true;
    console.log(`  ${gfmLabel}: ERROR (${err.message})`);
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
    : mapSpecsToMdFiles(allTargetFiles);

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

  const onlySpecs = specs.filter((spec) => spec.hasOnly);
  if (onlySpecs.length > 0) {
    hasFailures = true;
    console.log('\nLEFTOVER only: true FLAG Detected:');
    for (const spec of onlySpecs) {
      console.log(`  - ${spec.relPath}`);
    }
  }

  const duplicates = await detectDuplicates(specs, opts.repo);
  if (duplicates.crossFlavor.length > 0) {
    hasFailures = true;
    console.log('\nDUPLICATE CommonMark / GFM Tests Detected:');
    for (const dup of duplicates.crossFlavor) {
      console.log(`  - ${dup.files.join(' <-> ')} (html equal: ${dup.htmlEqual})`);
    }
  }

  if (duplicates.sameFlavor.length > 0) {
    hasFailures = true;
    console.log('\nDUPLICATE Same-Flavor Tests Detected:');
    for (const dup of duplicates.sameFlavor) {
      console.log(`  - ${dup.files.join(' <-> ')}`);
    }
  }

  if (duplicates.existing.length > 0) {
    hasFailures = true;
    console.log('\nDUPLICATE Against Existing test/specs/new/ Detected:');
    for (const dup of duplicates.existing) {
      console.log(`  - ${dup.prFile} <-> ${dup.existingFile} (${dup.reason})`);
    }
  }

  const missingRenderExact = specs.filter(
    (spec) => spec.options.renderExact !== true && UNICODE_OR_TAB_WS.test(spec.html),
  );
  if (missingRenderExact.length > 0) {
    console.log('\nWARN: Specs with tabs/Unicode whitespace without renderExact: true:');
    for (const spec of missingRenderExact) {
      console.log(`  - ${spec.relPath}`);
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
