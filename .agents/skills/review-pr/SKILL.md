---
name: review-pr
description: >-
  Review pull requests in the marked repository for code bugs, regex placement
  in src/rules.ts and recheck ReDoS safety, breaking changes (rule capture
  group changes and extension compatibility), test quality and passing status,
  proper test format (paired .md/.html in test/specs/new and unit tests only
  when spec tests won't work), benchmark and npm bundle size parity against
  master, duplicate CommonMark/GFM tests, failure of new tests on master, and
  output compliance against CommonMark, GFM, and Original markdown.pl. Use when
  the user asks to review a marked PR, branch, or diff.
---

# Review Marked PR

Follow this runbook when reviewing a `marked` pull request, branch, or local diff. Keep the user's main working tree clean by using temporary detached `git worktree` checkouts for `master` (and for remote PRs when not already checked out).

## 0. Inputs & Safe Workspace Setup

1. **Identify the review target**:
   - **PR number / URL**: inspect metadata and diff with `gh pr view <num>` and `gh pr diff <num>`.
   - **Local branch / working tree**: inspect against `<base>`.
2. **Determine `<base>`**: prefer `upstream/master`, else `origin/master`, else `master` (verify with `git rev-parse --verify <base>`).
3. **Record `<main-repo>`**: note the absolute path to the primary repo so `<main-repo>/.agents/skills/review-pr/scripts/check-spec-outputs.mjs` and `<main-repo>/node_modules` remain accessible even when reviewing older branches.
4. **Create isolated worktrees**:
   - Always create a clean detached worktree for `<base>` (used for `master` benchmarks and verifying new tests fail on `master`).
   - If reviewing a PR by number/URL without changing the user's current checkout, fetch `pull/<num>/head` and create a detached PR worktree too.
   - Link `<main-repo>/node_modules` into each worktree using a Node junction (works on Windows and POSIX without admin rights):

```bash
git fetch origin
git worktree add --detach "<base-wt>" "<base>"
node -e "const fs=require('node:fs'); fs.symlinkSync('<main-repo>/node_modules', '<base-wt>/node_modules', 'junction')"
```

If reviewing a PR by number `<num>`:

```bash
git fetch upstream pull/<num>/head:pr-<num>-review  # or origin if upstream is absent
git worktree add --detach "<pr-wt>" "pr-<num>-review"
node -e "const fs=require('node:fs'); fs.symlinkSync('<main-repo>/node_modules', '<pr-wt>/node_modules', 'junction')"
```

Use `<pr-dir>` to refer to either the PR worktree or the current repo working tree.

---

## 1. Code Review for Bugs, Security, and `marked` Standards

Read the PR description, linked issue(s), and full diff (`git diff <base>...HEAD` or `gh pr diff <num>`). Check:

- **Correctness & Edge Cases**: look for off-by-one errors, EOF handling, `\r\n` vs `\n`, tabs vs spaces, nested blocks (lists, blockquotes, fences), backslash escapes, entity handling, empty/malformed inputs (Marked must never throw unhandled exceptions).
- **Performance (Speed is #1)**: watch for unnecessary object allocations, closures, regex recompilation, or quadratic scans inside hot loops (`src/Lexer.ts`, `src/Tokenizer.ts`).
- **ReDoS & Regexes**:
  - **All regexes in `src/rules.ts`**: inspect the full `src/` diff for any regex literals (`/.../`) or `new RegExp(...)` added outside `src/rules.ts` (e.g., `src/Tokenizer.ts`, `src/Lexer.ts`, `src/Renderer.ts`, `src/helpers.ts`). Flag any regex outside `src/rules.ts` and request moving it into `src/rules.ts` (under exported `block`, `inline`, or `other`) so it is centralized, compiled once, and covered by `recheck`.
  - **Pass `recheck` test**: for every added or modified rule in `src/rules.ts`, inspect the compiled pattern with `npm run rules -- <rule.path>` and verify it passes `recheck` with `node test/recheck.ts --safe <rule.path>` (or `npm run test:recheck -- --safe <rule.path>`, which writes results to `vuln.js`), confirming `// safe` with no `vulnerable` backtracking or `error` entries. Note that `test/recheck.ts` currently skips function-valued rules in `src/rules.ts`, so if a PR adds/edits a regex factory function, check its generated `RegExp` directly with `recheck`. Flag any regex that fails `recheck`.
- **Architecture (`Tokenizer.ts` / `Renderer.ts` over `Lexer.ts` / `Parser.ts`)**: prefer putting tokenizing and rendering changes in `src/Tokenizer.ts` and `src/Renderer.ts` rather than `src/Lexer.ts` and `src/Parser.ts`. If the PR modifies `src/Lexer.ts` or `src/Parser.ts`, check whether the logic can instead be implemented in `src/Tokenizer.ts` or `src/Renderer.ts` to keep `Lexer`/`Parser` lean and preserve `marked.use({ tokenizer, renderer })` extensibility; flag unnecessary changes in `src/Lexer.ts` or `src/Parser.ts`.
- **Breaking Changes & Extension Compatibility**:
  - **Rules capture groups & `rules` shape (`src/rules.ts`)**: `Lexer.rules` / `this.rules` (`block`, `inline`, `other`) are used directly by custom tokenizers and extensions. For every modified rule in `src/rules.ts`, compare its compiled pattern and capture groups against `<base>` (using `npm run rules -- <rule.path>` on `<base-wt>` vs `<pr-dir>` or inspecting the diff). Flag adding, removing, reordering, or changing the meaning of numbered capture groups (`cap[1]`, `cap[2]`, …), as well as renaming, removing, or changing the type (`RegExp` vs function) of existing `rules.block`, `rules.inline`, or `rules.other` keys. Recommend non-capturing groups `(?:...)` or adding a new helper rule when possible to avoid breaking capture indices.
  - **Extensions, token shapes, & public API**: check whether changes to `Tokenizer`, `Renderer`, `TextRenderer`, `Lexer`, `Parser`, `Hooks`, `Tokens`, `MarkedOptions`, or `Marked` could break `marked.use({ extensions, tokenizer, renderer, hooks, walkTokens })` extensions or subclasses — specifically:
    - Changed method signatures, parameter/return types, or `this` context (`this.lexer`, `this.parser`, `this.rules`, `this.options`, `lexer.state` properties like `inLink` / `inRawBlock` / `top`).
    - Changed token shapes in `src/Tokens.ts` (removed/renamed fields, altered types/semantics, changed `type` names, or altered `raw`/`text`/`tokens` population).
    - Changed extension dispatch order, `childTokens` / `walkTokens` traversal, or `start()` / `tokenizer()` / `renderer()` invocation contracts.
    - Changed default option values/semantics or public exports (`src/marked.ts`, `lib/marked.d.ts`).
  - **Call out explicitly**: whenever any of the above is found, prominently label it as a **Breaking Change** in the review report, explain which rules/extensions could break, suggest a non-breaking alternative if feasible (e.g., `(?:...)` non-capturing groups or an additive helper rule), or note that it requires a major release (`fix!:` / `feat!:`).
- **Scope & Core Hygiene**:
  - No non-spec features or new core configuration options (direct non-spec requests to extensions via `marked.use(...)`).
  - No HTML sanitization logic in core.
  - **No dependencies**: the PR MUST NOT add any runtime `dependencies` (or `peerDependencies` / `optionalDependencies`) to `package.json`.
  - **Minimal `devDependencies`**: if the PR adds any `devDependencies` to `package.json`, verify they are strictly necessary for the fix/change; flag any unnecessary `devDependencies` for removal.
  - No manual edits to generated `lib/` or `man/marked.1`.
  - No leftover `only: true` in spec front-matter or `.only(...)` in unit tests.
  - Strict TypeScript typing maintained (`src/Tokens.ts`, `src/MarkedOptions.ts`, no unwarranted `any`).

---

## 2. Test Coverage & Passing Suite

1. Inspect all added/modified tests (`test/specs/new/`, `test/specs/redos/`, `test/unit/`):
   - Confirm tests directly exercise the changed code paths and edge cases.
   - **`test/specs/new/` must use `.md` & `.html` pairs**: verify every added or modified test in `test/specs/new/` is a paired `<name>.md` and `<name>.html` file. Reject `.js`, `.cjs`, `.mjs`, `.json`, or unpaired `.md`/`.html` files in `test/specs/new/` (`.cjs` is only for `test/specs/redos/` when generating large inputs). Note: [check-spec-outputs.mjs](./scripts/check-spec-outputs.mjs) checks this automatically with `--base`.
   - **Unit tests (`test/unit/`) only when `test/specs/new/` won't work**: inspect every added or modified test in `test/unit/*.test.js`. Unit tests are ONLY appropriate when a `test/specs/new/` `.md`/`.html` pair cannot test the behavior — e.g., JS API methods (`parseInline`, `lexer`, `walkTokens`), AST token inspection, custom `marked.use(...)` extensions/renderers/tokenizers/hooks, `async: true`, `silent: false` error handling, or CLI behavior. If a unit test just passes Markdown and standard front-matter-supported options (`gfm`, `pedantic`, `breaks`, `renderExact`) to `marked.parse()` and asserts HTML output, flag it and request moving it to a `test/specs/new/<name>.md` + `<name>.html` pair.
   - **ReDoS fixes must have a test in `test/specs/redos/`**: if the PR fixes a ReDoS / exponential or polynomial backtracking / quadratic performance bug, require a dedicated regression test in `test/specs/redos/` (typically a `.cjs` file generating a large pathological input that times out on `master` and passes quickly with the fix).
   - If `test/specs/commonmark/` or `test/specs/gfm/` changed, verify only `shouldFail` flags were updated as expected (never alter upstream spec markdown/html).
2. In `<pr-dir>`, run the full test suite and verify everything passes:

```bash
npm test
```

(`npm test` runs `build:reset`, `build:docs`, `test:specs`, `test:unit`, `test:umd`, `test:cjs`, `test:types`, and `test:lint`.)

---

## 3. No Duplicate CommonMark / GFM Tests

Run the helper script [check-spec-outputs.mjs](./scripts/check-spec-outputs.mjs) from `<main-repo>` against `<pr-dir>`:

```bash
node "<main-repo>/.agents/skills/review-pr/scripts/check-spec-outputs.mjs" --base "<base>" --repo "<pr-dir>"
```

Also inspect the diff manually for semantic duplication:

- If the PR adds separate tests for `gfm: false` and `gfm: true`/default whose markdown tests syntax that behaves identically in CommonMark and GFM (e.g., code fences, headings, standard links, emphasis), flag the duplication and recommend keeping a single test.
- Separate CommonMark and GFM tests are only justified when the tested syntax or behavior genuinely differs between CommonMark and GFM (e.g., autolinks, tables, strikethrough, task lists, or GFM-specific list/paragraph rules).

---

## 4. Reference Spec Output Compliance (CommonMark, GFM, Original `Markdown.pl`)

Review the reference checks reported by [check-spec-outputs.mjs](./scripts/check-spec-outputs.mjs):

- **CommonMark tests** (`gfm: false`, non-pedantic): expected `.html` MUST match `commonmark` output.
- **GFM tests** (`gfm: true` or default, non-pedantic): expected `.html` MUST match GitHub's GFM output (`gh api /markdown`).
  - Distinguish real spec mismatches from GitHub web-UI post-processing wrappers (`rel="nofollow"`, `<markdown-accessiblity-table>`, `role="table"`, `class="contains-task-list"`, `class="task-list-item"`, `aria-label`, or HTML tag sanitization such as stripping `<script>`).
  - Note: GitHub's `/markdown` endpoint uses `mode: "markdown"` when `breaks: false` and no task lists are present (to preserve soft line breaks), and `mode: "gfm"` when `breaks: true` or task lists are present. Override with `--gfm-mode` if needed.
- **Pedantic tests** (`pedantic: true` or `test/specs/original/`): expected `.html` MUST match Original `Markdown.pl` output (via Daring Fireball Dingus; note that Daring Fireball's WAF may return HTTP 403 on inputs containing certain HTML tags/attributes).
- **Unit tests**: if `test/unit/*.test.js` asserts rendered HTML strings for markdown inputs, spot-check those inputs against the corresponding reference parser.
- **Network failures**: if GitHub API or Daring Fireball is unreachable, report the check explicitly as **unverified / blocked**, never as passing.

---

## 5. Benchmark Parity Against `master` (`npm run bench`)

Run `npm run bench` in the **clean** `<base-wt>` (BEFORE copying any PR test files into it) and in `<pr-dir>`:

```bash
# In <base-wt> (clean master)
npm run bench

# In <pr-dir>
npm run bench
```

Compare both:

- `marked completed in <X>ms`
- `<Z>% slower than commonmark` (controls for host CPU load variance)

If the difference is close (~3-5%) or noisy, run 2-3 times on each and compare medians. Flag any consistent regression slower than `master`.

---

## 6. Bundled npm Code Size Against `master`

Both `<base-wt>` and `<pr-dir>` already have freshly built `lib/` and `man/` artifacts from running `npm run bench` above (if not, run `npm run build` in both). Compare the bundled code and npm package size between `<base-wt>` and `<pr-dir>`:

```bash
node -e "const fs=require('node:fs'), zlib=require('node:zlib'), {execSync}=require('node:child_process'); function stats(d){ const esm=fs.readFileSync(d+'/lib/marked.esm.js'), umd=fs.readFileSync(d+'/lib/marked.umd.js'), pack=JSON.parse(execSync('npm pack --dry-run --json', {cwd:d, encoding:'utf8'}))[0]; return { esmMin:esm.length, esmGz:zlib.gzipSync(esm).length, umdMin:umd.length, umdGz:zlib.gzipSync(umd).length, packSize:pack.size, unpacked:pack.unpackedSize, files:pack.entryCount }; } console.table({ base: stats('<base-wt>'), pr: stats('<pr-dir>') });"
```

Check:

- **Lean npm bundle**: the bundled code shipped to npm (`files`: `bin/`, `lib/`, `man/`) must stay lean and should not increase disproportionately to the PR's scope.
- **No unexpected packaged files**: verify `npm pack --dry-run --json` (`entryCount` / `files` list) does not pull unexpected extra files into the published package.
- **Flag disproportionate growth**: flag noticeable bundle growth (e.g., `> ~1 KB` minified or `> ~500 B` gzipped in `lib/marked.esm.js` / `lib/marked.umd.js`, or an unjustified jump in npm tarball/unpacked size) — inspect for bloated regexes, large inline lookup tables, duplicated helpers, or unnecessary abstractions, and request a leaner implementation unless the increase is strictly justified by a required CommonMark/GFM spec feature.

---

## 7. Verify New/Updated Tests Fail on `master`

After running the clean `master` benchmark in `<base-wt>`, copy ONLY the PR's added/modified test files (`test/specs/...`, `test/unit/...`) from `<pr-dir>` into `<base-wt>` (leave `src/` untouched on `<base>`).

Run the relevant tests in `<base-wt>`:

```bash
npm run test:specs
npm run test:unit
```

- **Bug fixes / spec features**: confirm the new or updated tests **fail** on `master` (for `test/specs/redos/`, confirm the test fails or triggers the >1s timeout guard on `master`). If they already pass on `master`, flag that the PR does not actually test a behavioral fix.
- **Pure refactors, docs, or performance-only PRs**: note `N/A (refactor / perf / docs)` if existing/added tests pass on `master`.

---

## 8. Cleanup

Remove all temporary worktrees and verify the main repository is clean:

```bash
git worktree remove --force "<base-wt>"
# Also remove <pr-wt> and temporary branch pr-<num>-review if created
```

Run `npm run build:reset` in `<main-repo>` if generated `lib/` or `public/` files were dirtied, and delete `vuln.js` if `npm run test:recheck` was run inside the repo or worktree.

---

## 9. Output Structured Review Report

Present a concise Markdown report in chat with these sections (do **not** post to GitHub unless the user explicitly asks):

1. **Summary & Verdict**: `Approve` / `Request Changes` / `Needs Discussion`, with 1-3 sentence rationale.
2. **Checklist**: table covering all checks (`Pass` / `Fail` / `Warn` / `N/A` + concise evidence):
   - Code review (bugs, security, Marked standards)
   - All new/modified regexes are defined in `src/rules.ts` and pass `recheck`
   - Changes prefer `src/Tokenizer.ts` & `src/Renderer.ts` over `src/Lexer.ts` & `src/Parser.ts`
   - Breaking changes & extension compatibility (rule capture groups, token shapes, public APIs, `marked.use(...)` extensions)
   - No runtime dependencies added; any new `devDependencies` are necessary for the fix
   - Tests cover code change & full suite passes
   - Test placement & format (`test/specs/new/` `.md` & `.html` pairs, `test/specs/redos/` for ReDoS fixes, `test/unit/` only when necessary)
   - No duplicate CommonMark / GFM tests
   - CommonMark output compliance
   - GFM output compliance
   - Pedantic (`Markdown.pl`) output compliance
   - `npm run bench` parity vs `master`
   - Bundled npm code size vs `master` (`lib/marked.esm.js`, `lib/marked.umd.js`, `npm pack`)
   - New/updated tests fail on `master`
3. **Code & Bug Findings**: file paths, line numbers, severity, and concrete fix suggestions (or "None"). Explicitly highlight any **Breaking Changes** (changed rule capture groups, potential extension breakage, non-breaking alternatives, and major-version impact).
4. **Test & Spec Output Findings**: details on any duplicate tests, reference parser diffs, or `master` failure checks.
5. **Benchmark Comparison**: table comparing `master` vs PR (`marked ms`, `commonmark ms`, `% slower than commonmark`).
6. **Bundle Size Comparison**: table comparing `master` vs PR (`lib/marked.esm.js` minified & gzipped, `lib/marked.umd.js` minified & gzipped, and `npm pack` tarball & unpacked sizes with deltas).
