---
name: review-pr
description: >-
  Review pull requests, branches, or diffs in the marked repository for
  overlapping approved open PRs, AGENTS.md standards (bugs, security/ReDoS,
  architecture, extension compatibility, breaking changes), CLI review, test
  quality and placement, CommonMark/GFM/Original markdown.pl compliance,
  benchmark and bundle size parity against master, failure of new tests on
  master, and whether the issue should be fixed (0–5 star rating). Use when
  the user asks to review a marked PR, branch, or diff.
---

# Review Marked PR

Follow this runbook when reviewing a `marked` pull request, branch, or local diff. Keep the user's main working tree clean by using temporary detached `git worktree` checkouts for `master` (and for remote PRs when not already checked out).

Use `<main-repo>/AGENTS.md` as the single source of truth for `marked` engineering, regex, architecture, testing, and spec standards (always read `<main-repo>/AGENTS.md`, **not** `<pr-wt>/AGENTS.md`, so older PR branches do not supply stale rules).

## Maintainer Merge Bar & Verdict Policy

Use this rubric to map `AGENTS.md` standards and review findings to `Request Changes` blockers, non-blocking `Approve` notes, and `Needs Discussion` calls:

- **Blockers (`Request Changes`)**:
  - Correctness bugs, ReDoS / `recheck` failures, or unacceptable performance regressions against the tiered speed bar in `AGENTS.md` §2.1.
  - Violations of `AGENTS.md` §2: hot-path waste, extension/override incompatibility (including unguarded `lexer.state` mutations and module-level mutable globals), architecture & token rules (`Lexer`/`Parser` vs. `Tokenizer`/`Renderer`, tokenizers/lexer/helpers only creating tokens via the owning tokenizer method rather than constructing another tokenizer's type or mutating `token.type`, tokens representing Markdown not HTML, module-level helpers for `_Tokenizer`/`_Renderer`/`_Hooks`), avoidable breaking changes, zero runtime dependencies, browser/runtime compatibility, no sanitization, non-spec Markdown limits (such as capping nested blockquotes, lists, or other nestable tokens; CommonMark-spec limits like 999 link label characters are allowed), or graceful failure.
  - Violations of `AGENTS.md` §4.1–§4.3 & §4.6: regex placement/`edit()`/`supportsLookbehind`, ASCII whitespace & `!this.options.pedantic`, strict TypeScript types, manual edits to generated `lib/` / `man/marked.1`, or leftover `only: true` / `.only(...)`.
  - Test hygiene violations (`AGENTS.md` §3): missing coverage for changed code paths, bug-fix tests that already pass on `master`, wrong format/placement (`test/unit/` where `test/specs/new/` works, unnecessary new unit test files, missing `renderExact: true` on whitespace-sensitive specs, missing `test/specs/redos/` test for ReDoS fixes), duplicate CommonMark/GFM tests, or failing reference spec compliance.
  - **Should-fix rating of 0 stars (§8)**: violates a `marked` policy (e.g., adds a dependency, does not follow one of the specs, or adds a core option when it could be an extension).
- **Non-Blocking Notes (note on `Approve`; do not block merge on their own)**:
  - **Bundle size growth**: advisory smell check only (prompts checking for duplicated helpers, bloated regexes, or unnecessary abstractions). Rarely blocks merge on its own.
  - **Code style & readability idioms (`AGENTS.md` §4.4)**: `.slice()` vs `.substring()`, `CHAR_*` constants, `let` one-per-line, `#private` vs `private`, guard clauses, `Record<string, T>`, minor cleanup. *(Module-level helpers for `_Tokenizer`/`_Renderer`/`_Hooks`, `try ... finally` state restoration, and no module-level mutable globals from `AGENTS.md` §2.2 remain blockers.)*
  - **PR title / Conventional Commits (`AGENTS.md` §4.5)**: remind the committer to set the right `fix:` / `feat:` / `fix!:` / `feat!:` title on Squash & Merge (`semantic-release`) rather than blocking with `Request Changes` solely for the title.
- **`Needs Discussion` triggers**:
  - New extension-enabling hooks/APIs (`marked.use`) when an extension genuinely cannot be built without them, or small ergonomic CLI flags (`AGENTS.md` §2.2).
  - Obscure edge-case fixes that add heavy state-tracking or pre-scanner complexity.
  - Performance-only PRs that add tricky code for `< ~5%` speedup (`AGENTS.md` §2.1).
  - Overlapping approved open PRs where the approaches warrant maintainer comparison.
  - **Should-fix rating of 1–3 stars (§8)**: borderline or unfavorable tradeoffs between real-world user impact and complexity, bundle size, extension ergonomics, or speed (1–2 stars lean toward not fixing / closing unless simplified).

## 0. Inputs, Scope Triage & Safe Workspace Setup

1. **Identify the review target**:
   - **PR number / URL**: inspect metadata, title, diff, and mergeability/staleness against `<base>` with `gh pr view <num> --json mergeable,mergeStateStatus,baseRefOid`, `gh pr view <num> --comments`, and `gh pr diff <num>`. Also read any linked issue comments (`gh issue view <issue-num> --comments`) so prior maintainer decisions aren't contradicted and re-reviews verify whether previously requested changes were addressed.
   - **Local branch / working tree**: inspect against `<base>`.
2. **Check for overlapping open PRs covering the same fix**:
   - Query open PRs on `markedjs/marked`:

     ```bash
     gh pr list -R markedjs/marked --state open --limit 100 --json number,title,url,reviewDecision,reviews,files
     ```

   - Filter for open PRs (excluding the PR under review, if reviewing an existing PR) where `reviewDecision` is `"APPROVED"` or `reviews` includes an `"APPROVED"` review without an unresolved `"CHANGES_REQUESTED"` review. (Note: `--search "review:approved"` can also be used, though branch-protection required-review counts may omit PRs that have an approval but haven't met the required count yet.)
   - Compare each approved open PR against the target PR/branch by title, linked issue(s), and modified files (`files`). For any candidate overlap, run `gh pr view <other-num> -R markedjs/marked` and `gh pr diff <other-num> -R markedjs/marked` to confirm whether it already covers the same bug, spec case, or feature.
   - **Defer to approved open PRs by default**: if an approved open PR covers the same (or substantially overlapping) fix, flag it prominently in the review report with the PR number, link, and brief comparison of approaches, and factor it into the verdict (`Needs Discussion` or `Request Changes` unless the new PR is clearly superior or fixes a flaw in the approved one).
   - Also check **unapproved** open PRs targeting the same issue/fix and briefly mention them as informational context when relevant.
   - If `gh` is unavailable or the GitHub API is unreachable, explicitly report the check as **unverified / blocked**, never as `Pass`.
3. **Triage scope by PR type**:

| PR Type | Sections to Run | Sections Usually `N/A` |
| --- | --- | --- |
| Parser / Tokenizer / Renderer / Rules (`src/*.ts`) | All (§0–§10) | — |
| ReDoS / Performance fix | All (§0–§10); require `test/specs/redos/` test & multi-run bench if noisy | — |
| CLI (`bin/`, `man/marked.1.md`, `test/unit/bin.test.js`) | §0–§2, §6–§10 | §3–§5 (unless `src/` parsing/rendering also changed) |
| Types / Public API only (`Tokens.ts`, `MarkedOptions.ts`, `test/types/`) | §0–§2, §6, §8–§10 | §3–§5, §7 (unless behavior changed) |
| Docs / CI / Build / Chore only (`docs/`, `.github/`, `man/`) | §0–§2 (`npm run test:lint` / `npm test` as applicable), §8–§10 | §3–§7 (run §6 if `package.json` `files` changed) |

4. **Determine `<base>`**: prefer `upstream/master`, else `origin/master`, else `master` (verify with `git rev-parse --verify <base>`).
5. **Record `<main-repo>`**: note the absolute path to the primary repo so `<main-repo>/.agents/skills/review-pr/scripts/` and `<main-repo>/node_modules` remain accessible even when reviewing older branches.
6. **Create isolated worktrees in `os.tmpdir()`** (outside `<main-repo>` so they never pollute ESLint or test globs):
   - Always create a clean detached worktree for `<base>` when running §1 `--rules`, §5, §6, or §7.
   - If reviewing a PR by number/URL without changing the user's current checkout, fetch `pull/<num>/head` and create a detached PR worktree too.
   - Fetch the remote that owns `<base>` (`git fetch upstream` if `upstream` exists, else `git fetch origin`), and pass paths via `process.argv` when creating Node junctions (safe with Windows backslashes and requires no admin rights):

```bash
git fetch upstream  # or: git fetch origin (whichever remote owns <base>)
git worktree add --detach "<base-wt>" "<base>"
node -e "require('node:fs').symlinkSync(process.argv[1], process.argv[2], 'junction')" "<main-repo>/node_modules" "<base-wt>/node_modules"
```

If reviewing a PR by number `<num>`:

```bash
git fetch upstream pull/<num>/head:pr-<num>-review  # or origin if upstream is absent
git worktree add --detach "<pr-wt>" "pr-<num>-review"
node -e "require('node:fs').symlinkSync(process.argv[1], process.argv[2], 'junction')" "<main-repo>/node_modules" "<pr-wt>/node_modules"
```

Note: if the PR modifies `package.json` or `package-lock.json`, run `npm ci` inside `<pr-wt>` instead of symlinking `<main-repo>/node_modules` so dependency/lockfile issues are not masked.

If the PR is behind `<base>` and merges cleanly, run a trial merge with `<base>` inside `<pr-wt>` (e.g., `git merge --no-commit --no-ff <base>`, or check with `git merge-tree --write-tree <base> pr-<num>-review`) and run `npm test` on the merged result to catch silent semantic conflicts with recently landed `master` changes (such as new fast-path guards in `src/rules.ts` or `src/Lexer.ts`) even when git auto-merges cleanly. When the branch is stale, note whether §5/§6 benchmark and bundle deltas were measured against `merge-base` or `<base>`.

Use `<pr-dir>` to refer to either `<pr-wt>` or the current repo working tree.

---

## 1. Code Review for Bugs, Security, and `marked` Standards

Read the PR description, linked issue(s), and full diff (`git diff <base>...HEAD` or `gh pr diff <num>`). Audit against `<main-repo>/AGENTS.md` (§2 & §4) plus these review-specific checks:

- **Correctness, Edge Cases & Pre-scanner Parity**: check `AGENTS.md` §2.3 & §4.2 (graceful failure, ASCII `[ \t]` vs. `.trim()`/`\s`, `!this.options.pedantic`, `[^\n]` over `[^\r\n]`, and `silent: true` tag balance in `Parser`). Also look for off-by-one errors, EOF handling, `\r\n` vs `\n`, tabs vs spaces, nested blocks (lists, blockquotes, fences), backslash escapes, entity handling, and ASCII-only boundaries where the spec requires ASCII (e.g., GFM email local parts). Whenever a PR adds or edits a lookahead line tracker, masking pre-scanner, or length/depth-thresholded fast path/cache (`Tokenizer.list`, `Tokenizer.blockquote`, `expandBlockquoteTabs`, `#maskSrc`, `matchEmStrong`), probe for tracker-vs-tokenizer divergence:
  - Paragraph-interrupting vs. block-starting rules (`listInterruptsParagraph` vs `blockquoteListItemStart` for `2.` / empty `-`; HTML block types 1–6 vs type 7; Setext `===`/`--` vs thematic breaks `- - -` / mixed `_ * -`; matching `/i` regex flags when mirroring `block.normal.html`).
  - Indentation & tab drift (`0–3` vs `4+` spaces, `cachedIndentRegex` off-by-one `indent - 1`, expanding structural tabs without mutating literal interior tabs in HTML blocks, code spans, or tables).
  - Multi-line link reference definitions (balanced `()` destinations, trailing `\`, and `===`/`|` inside open labels/titles).
  - Nested container transitions (`>` inside list, list inside `>`, lazy line followed by `>`, empty nested items).
  - Loose `blockSkip` matches (`<...>`, `[...](...)`, escaped `` \` ``) and placeholder adjacency collisions (e.g., `'[]'` merging with adjacent `!` or `[...]`).
  - Thresholded caches/fast paths (`length >= N` / `depth >= N`): diff outputs just below vs. at/above the threshold, and test with `pedantic: true`, `this.tokens.links`, and `hooks.emStrongMask`.
- **Performance (`AGENTS.md` §2.1)**: enforce the "No Hot-Path Waste" rules and tiered speed bar from `AGENTS.md` §2.1. Also audit for algorithmic O(n²) JS loops (not caught by `recheck`): verify monotonic iterator/offset advancement, unclosed-opener guards (`lastGt` / lazy `closers` for `<...>`), cheap validity predicates before re-scanning growing buffers (`stripDefs`), and escaped-delimiter invalidation (`includes()` matching `\]`/`\"`). When fixing quadratic scans, prefer exact boundary/offset tracking over duplicating complex regex alternations (which inflate bundle size and can leave quadratic bypasses on near-miss inputs like bare `|` or mismatched table delimiters).
- **ReDoS & Regexes (`AGENTS.md` §4.1)**: verify the diff follows `AGENTS.md` §4.1 (all regexes in `src/rules.ts`, composed with `edit(...).replace(...).getRegex()`, `supportsLookbehind` guards for lookbehinds). To verify `recheck`: build first with `npm run build:esbuild` (since `test/rules.js` imports `lib/marked.esm.js`), then for every added or modified rule in `src/rules.ts`, inspect the compiled pattern with `npm run rules -- <rule.path>` and run `node test/recheck.ts --safe <rule.path>` directly (avoids writing a stray `vuln.js`). **Important**: `test/recheck.ts` always exits with code `0` even when vulnerabilities are found, so always inspect stdout to confirm `// safe` with no `vulnerable` backtracking or `error` entries. Also check factory-generated `RegExp`s and non-`block`/`inline`/`other` objects (such as `gfmEmail`) directly with `recheck`, since `test/recheck.ts` skips them. Flag any regex that fails `recheck`.
- **Architecture & Tokens (`AGENTS.md` §2.2)**: verify changes prefer `src/Tokenizer.ts` / `src/Renderer.ts` over `src/Lexer.ts` / `src/Parser.ts`, `Lexer` does not edit tokenizer output and `Parser` does not edit renderer output, tokenizers/lexer/helpers only create tokens via the owning tokenizer method (never returning another tokenizer's type as a fallback, constructing another token's object literal directly, or mutating `token.type`), tokens represent Markdown source/structure rather than output HTML (output transformations live in renderers), and internal helpers for `_Tokenizer`/`_Renderer`/`_Hooks` are at module scope.
- **Breaking Changes & Extension Compatibility (`AGENTS.md` §2.2 & §4.3)**:
  - **Rules capture groups & `rules` shape (`src/rules.ts`)**: `Lexer.rules` / `this.rules` (`block`, `inline`, `other`) are used directly by custom tokenizers and extensions. After running `npm run build:esbuild` in both `<base-wt>` and `<pr-dir>`, run the automated rule diff:

    ```bash
    node "<main-repo>/.agents/skills/review-pr/scripts/compare-pr.mjs" --base-dir "<base-wt>" --pr-dir "<pr-dir>" --rules
    ```

    Also compare modified rules manually (`npm run rules -- <rule.path>` on `<base-wt>` vs `<pr-dir>` or inspecting the diff). Flag adding, removing, reordering, or changing the meaning of numbered capture groups (`cap[1]`, `cap[2]`, …), as well as renaming, removing, or changing the type (`RegExp` vs function) of existing `rules.block`, `rules.inline`, or `rules.other` keys.
  - **Public types (`lib/marked.d.ts`)**: after running `npm run build` (or `npm run build:types`) in both `<base-wt>` and `<pr-dir>`, run `node "<main-repo>/.agents/skills/review-pr/scripts/compare-pr.mjs" --base-dir "<base-wt>" --pr-dir "<pr-dir>" --types` to catch leaked internal fields on public types (e.g., `Lexer.state`) and unintended breaking type changes.
  - **Extensions, token shapes, & public API**: enforce `AGENTS.md` §2.2 (module-load default snapshots, `other` helper regexes, `exec` + non-empty `cap[0]` loops, avoiding `replace(..., (...args) => ...)`, `token.raw` newline guards, `try ... finally` around temporary `lexer.state` mutations, no module-level mutable globals), and check for:
    - Per-feature override gating (overriding one tokenizer like `lheading` or `table` must not disable unrelated tracking) and direct `tokenizer.<method>(str)` / wrapper calls not breaking on length-only suffix checks or unfinished tokens (`tokens: []`).
    - Changed method signatures, parameter/return types, or `this` context (`this.lexer`, `this.parser`, `this.rules`, `this.options`, `lexer.state` properties like `inLink` / `inRawBlock` / `top`).
    - Changed token shapes in `src/Tokens.ts` (removed/renamed fields, altered types/semantics, changed `type` names, or altered `raw`/`text`/`tokens` population).
    - Changed extension dispatch order, `childTokens` / `walkTokens` traversal, or `start()` / `tokenizer()` / `renderer()` invocation contracts.
    - Hot-path skip/short-circuit optimizations in `Lexer` (`blockTokens` / `inlineTokens`) that fail to disable or reset when a custom tokenizer overrides any rule whose accept/decline behavior can invalidate the skip assumption (e.g., tokenizers not covered by both start-blocker and line-interrupt rules, or lines whose trailing `\n` is stripped when consumed by `text`), or that miss state resets across merged-token branches (`code`, `def`, `space`, `paragraph`, `text`).
    - Changed default option values/semantics or public exports (`src/marked.ts`, `lib/marked.d.ts`).
  - **Call out explicitly**: whenever any of the above is found, prominently label it as a **Breaking Change** in the review report, explain which rules/extensions could break, and apply the breaking-change policy from `AGENTS.md` §2.2.
- **CLI (`bin/`, `man/marked.1.md`)**:
  - **Argument parsing & edge cases**: verify `--` end-of-options handling, `--opt=val` (including empty values like `--string=` and values containing `=`), short-flag clustering (e.g., `-nt`), missing required option values (`getOptionValue`), `--no-*` negation, dynamic `marked.defaults` flags, option precedence (CLI flags must override config file options), and input precedence (`--string` > `--input` > last positional file > `stdin`).
  - **Process I/O, exit codes, & testability**: verify `stdout` and `stderr` writes are fully flushed/awaited before `nodeProcess.exit(0 | 1)` (prevents truncation when piped), errors exit non-zero with clear messages on `stderr`, and `bin/main.js` uses the injected `nodeProcess` rather than bare global `process` so mocked tests keep working. Ensure CLI code does not mutate shared `marked.defaults.*` (`AGENTS.md` §2.2) — clone `marked.Hooks` or save/restore in `try ... finally` so nested `marked.parseInline()` and repeated `main()` calls stay isolated — and preserves `Marked#parse` parity for `async` / `--no-async`.
  - **Security & file/config handling**: check for TOCTOU or symlink overwrite bugs on output files (preserve atomic `{ flag: 'wx' }` for `-n`/`--no-clobber`), safe `pathToFileURL(...)` conversion for ESM config `import()` (handles `#`, `?`, spaces, and Windows drive paths), CJS/JSON/ESM/top-level-await and sync/async function config loading, and no shell injection (prefer `spawn`/`execFile` without `shell: true`).
  - **Cross-platform & runtime compatibility**: verify Windows & POSIX path handling (`node:path`, `~` home expansion), `--help` fallback to `man/marked.1.md` when `man` is unavailable, `#!/usr/bin/env node` shebang on `bin/marked.js`, and compatibility with `package.json` `engines.node` (`>= 20`).
  - **CLI breaking changes**: flag removing or renaming CLI flags/aliases, changing option defaults/precedence, altering `stdout`/`stderr`/exit-code contracts, or breaking the `marked/bin/marked` package export (used by CLI extensions). Prominently label as a **Breaking Change** in the review report and note the `fix!:` / `feat!:` requirement.
  - **Man page & CLI docs sync**: whenever CLI flags, config discovery, or behavior change, confirm `man/marked.1.md` (which generates `man/marked.1` and serves as `--help` fallback) and CLI docs (`docs/INDEX.md`, `docs/USING_ADVANCED.md`) are updated in sync — following `AGENTS.md` §4.6 (no manual edits to generated `man/marked.1`, single-line option descriptions in `man/marked.1.md`) — and inspect the generated `man/marked.1` diff.
  - **CLI code style consistency**: verify all static and dynamic Node built-in imports use the `node:` protocol, errors are thrown with `new Error(...)`, prefix checks and callbacks prefer `.startsWith(...)` and arrow functions over `.indexOf(...) === 0` and anonymous `function(...)`, empty `else` branches and unnecessary `async` keywords are avoided, and pure helpers live at module scope.
- **Readability, Style & Core Hygiene (`AGENTS.md` §2 & §4)**:
  - Check code style & maintainability against `AGENTS.md` §4.4 (non-blocking notes on `Approve`; keep module-level helpers for `_Tokenizer`/`_Renderer`/`_Hooks`, `try ... finally` state restoration, and no module-level mutable globals from `AGENTS.md` §2.2 as **blockers**).
  - Check scope & hygiene against `AGENTS.md` §1, §2.1–§2.3, §4.3, and §4.6 (no non-spec features/core options, `Needs Discussion` for genuinely needed extension-enabling hooks/APIs or small ergonomic CLI flags, no HTML sanitization, no non-spec Markdown limits, no Node-only APIs in `src/`, no runtime/peer/optional dependencies, minimal `devDependencies` — verify any new `devDependencies` are strictly necessary for the fix/change, no manual edits to `lib/`/`man/marked.1`, no leftover `only: true`/`.only(...)`, strict TypeScript typing).
    - **No non-spec Markdown limits (`AGENTS.md` §2.3)**: reject any PR that limits Markdown syntax or nesting (such as capping the number of nested blockquotes, lists, or other nestable tokens) unless that limit is part of the CommonMark specification. CommonMark-spec limits — such as limiting link labels to at most 999 characters — are allowed.
  - **PR title / Conventional Commit check (non-blocking)**: verify the PR title follows `AGENTS.md` §4.5 (`fix:`, `feat:`, `fix!:`, `feat!:`, etc.) because CI runs `semantic-release` on `master` and derives version bumps from squash-merged titles. If the title needs updating, remind the committer to set it on Squash & Merge rather than issuing `Request Changes` solely for the title.

---

## 2. Test Coverage & Passing Suite

1. Inspect all added/modified tests (`test/specs/new/`, `test/specs/redos/`, `test/unit/`) against `<main-repo>/AGENTS.md` §3 (paired `.md`/`.html` in `test/specs/new/`, `renderExact: true` for whitespace-sensitive specs, `test/specs/redos/` for ReDoS/quadratic/deep-nesting fixes, unit-test criteria & existing-file placement, observable assertions):
   - Confirm tests directly exercise every changed code path, added branch, and nullish value, and that mock/override assertions fail if the fix is reverted. Avoid locking non-CommonMark/non-GFM backwards-compatibility quirks into `test/specs/new/` with `renderExact: true`.
   - Note: [check-spec-outputs.mjs](./scripts/check-spec-outputs.mjs) automatically validates `test/specs/new/` pairing/extensions and flags leftover `only: true` in changed spec front-matter; still run `git diff --name-status <base>...HEAD -- test/unit/` to flag unnecessary new unit test files and inspect `test/unit/` for `.only(...)` and specs-as-unit-tests.
   - **CLI test coverage (`test/unit/bin.test.js`)**: require CLI changes in `bin/` to include regression tests in `test/unit/bin.test.js` (using mocked `main(nodeProcess)` and/or real child-process execution via `execFile` when testing exit codes, piped `stdout`/`stderr` flushing, config loading, or filesystem/`--` handling, with Windows-safe paths/skips such as `{ skip: process.platform === 'win32' }` for POSIX-only symlink tests), and verify `npm run build:man` succeeds when `man/marked.1.md` changes (covered by `npm test`).
   - **ReDoS test quality (`test/specs/redos/`)**: confirm ReDoS / quadratic-time tests actually time out on `master` and pass quickly with the fix. For deep-nesting fixtures, verify nesting depth does not sit right on V8's default call-stack limit across environments.
   - **Type & docs coverage**: if the PR changes public APIs, options, or TypeScript types (`src/marked.ts`, `src/MarkedOptions.ts`, `src/Tokens.ts`), verify `test/types/*.ts` and `docs/` are updated as needed.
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

Also inspect the diff manually for semantic duplication (`AGENTS.md` §3):

- If the PR adds separate tests for `gfm: false` and `gfm: true`/default whose markdown tests syntax that behaves identically in CommonMark and GFM (e.g., code fences, headings, standard links, emphasis), flag the duplication and recommend keeping a single test.
- Separate CommonMark and GFM tests are only justified when the tested syntax or behavior genuinely differs between CommonMark and GFM (e.g., autolinks, tables, strikethrough, task lists, or GFM-specific list/paragraph rules).

---

## 4. Reference Spec Output Compliance (CommonMark, GFM, Original `Markdown.pl`)

Review the reference checks reported by [check-spec-outputs.mjs](./scripts/check-spec-outputs.mjs) using the spec source-of-truth policy in `<main-repo>/AGENTS.md` §3:

- **CommonMark tests** (`gfm: false`, non-pedantic): expected `.html` MUST match `commonmark` output.
- **GFM tests** (`gfm: true` or default, non-pedantic): expected `.html` MUST match GitHub's GFM output (`gh api /markdown`).
  - Distinguish real spec mismatches from GitHub web-UI post-processing wrappers (`rel="nofollow"`, `<markdown-accessiblity-table>`, `role="table"`, `class="contains-task-list"`, `class="task-list-item"`, `aria-label`, or HTML tag sanitization such as stripping `<script>`).
  - Note: Marked's default mode (`gfm: true`, `breaks: false`) usually follows **GFM Readme** (`gfm-readme`, GitHub `/markdown` API `mode: "markdown"`), though some features match **GFM Comment** (`gfm-comment`, GitHub `/markdown` API `mode: "gfm"`), such as task lists (as well as `breaks: true`). Override with `--gfm-mode` (accepts `markdown` / `gfm-readme` or `gfm` / `gfm-comment`) when checking those cases.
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

By default, `npm run bench` runs `{ gfm: false, breaks: false, pedantic: false }`. If the PR modifies GFM, `pedantic`, or `breaks` behavior, also run the relevant option flags in both `<base-wt>` and `<pr-dir>`:

```bash
npm run bench -- --gfm       # when GFM rules/code paths changed
npm run bench -- --pedantic  # when pedantic rules/code paths changed
npm run bench -- --breaks    # when breaks behavior changed
```

Compare both:

- `marked completed in <X>ms`
- `<Z>% slower than commonmark` (controls for host CPU load variance)

If the difference is close (~3-5%) or noisy, run 2-3 interleaved sequential rounds (`master` then PR, never in parallel) and compare medians. Apply the tiered speed bar from `<main-repo>/AGENTS.md` §2.1 ("Speed is #1 Priority").

---

## 6. Bundled npm Code Size Against `master`

Ensure both `<base-wt>` and `<pr-dir>` have freshly built `lib/` and `man/` artifacts (`npm run build` in both if not already built from §2/§5). Compare the bundled code, npm package size, and public types (`lib/marked.d.ts`) between `<base-wt>` and `<pr-dir>` (pass `--bundle --types` if `--rules` was already run in §1):

```bash
node "<main-repo>/.agents/skills/review-pr/scripts/compare-pr.mjs" --base-dir "<base-wt>" --pr-dir "<pr-dir>" --bundle --types
```

Check:

- **Lean npm bundle**: the bundled code shipped to npm (`files`: `bin/`, `lib/`, `man/`) must stay lean and should not increase disproportionately to the PR's scope. For CLI PRs, also inspect `npm pack` size and file diffs for `bin/` and generated `man/marked.1` (ensuring `bin/marked.js` and `man/marked.1` remain packaged cleanly without stray files).
- **No unexpected packaged files**: verify `compare-pr.mjs` reports no unexpected added files in `npm pack`.
- **Advisory size check (rarely blocks on its own)**: treat bundle size warnings (`> ~1 KB` minified or `> ~500 B` gzipped in `lib/marked.esm.js` / `lib/marked.umd.js`, or a jump in npm tarball/unpacked size) as a **smell check** for bloated regexes, large inline lookup tables, duplicated helpers, or unnecessary abstractions (note that esbuild cannot mangle property names on internal state objects, so destructuring hot fields into locals or shortening internal struct property names can trim minified growth). Suggest leaner alternatives when obvious, but do **not** `Request Changes` solely for bundle size unless it exposes unnecessary bloat or duplication.

---

## 7. Verify New/Updated Tests Fail on `master`

Ensure `<base-wt>` is built (`npm run build:esbuild` or `npm run build`, if §5/§6 were skipped). After running any clean `master` benchmarks in `<base-wt>`, copy ONLY the PR's added/modified test files (`test/specs/...` including any updated `commonmark/*.json` / `gfm/*.json` `shouldFail` flags, and `test/unit/...` including any added/modified fixtures under `test/unit/fixtures/`) from `<pr-dir>` into `<base-wt>` (leave `src/` and `bin/` untouched on `<base>`).

Run the relevant tests in `<base-wt>` (for CLI-only PRs, `npm run test:unit` suffices):

```bash
npm run test:specs
npm run test:unit
```

- **Bug fixes / spec features**: confirm the new or updated tests **fail** on `master` (for `test/specs/redos/`, confirm the test fails or triggers the >1s timeout guard on `master`). If they already pass on `master`, flag that the PR does not actually test a behavioral fix.
- **Pure refactors, docs, or performance-only PRs**: note `N/A (refactor / perf / docs)` if existing/added tests pass on `master`.

---

## 8. Evaluate Whether the Issue Should Be Fixed

After reviewing the diff, tests, spec compliance, benchmarks, and bundle size (§1–§7), step back and evaluate whether the underlying issue the PR fixes should be fixed in `marked` core (weighing real-world user impact against fix simplicity, complexity, bundle size, extension ergonomics, speed, and `marked` policies). Assign a **0–5 star** rating using this rubric:

- **5 stars (★★★★★) — Definitely should fix**: e.g., a simple fix for an issue that many users might encounter.
- **4 stars (★★★★☆) — Should fix**: e.g., a not-so-simple fix, or a simple fix for an issue that few users will encounter.
- **3 stars (★★★☆☆) — Maybe should fix**: e.g., a not-so-simple fix for an issue not many people might encounter, or a fix with tradeoffs (such as slowing down `marked` or adding complexity) that fixes a bug many users might encounter.
- **2 stars (★★☆☆☆) — Maybe should not fix**: e.g., the tradeoffs are not worth it — fixes a bug few users will encounter while increasing code complexity or bundle size.
- **1 star (★☆☆☆☆) — Probably should not fix**: e.g., very few users will encounter the issue (such as nesting 2000 lists), and the fix makes creating extensions harder or slows down `marked`.
- **0 stars (☆☆☆☆☆) — Should not fix**: e.g., goes against a `marked` policy, such as adding a dependency, not following one of the specs, or adding a core option when it could be an extension.

Explain the rating concisely in the review report (citing the specific user impact and tradeoffs observed in §1–§7) and factor it into the final verdict:

- **4–5 stars**: clearly worth fixing; verdict depends on code, test, and performance quality.
- **3 stars**: typically `Needs Discussion` so maintainers can weigh the tradeoffs.
- **1–2 stars**: `Needs Discussion` or `Request Changes` (leaning against merging unless the fix can be simplified to eliminate the downsides).
- **0 stars**: `Request Changes` (do not merge; violates `marked` policy).

---

## 9. Cleanup

Unlink any `node_modules` junctions **before** removing temporary worktrees (prevents Windows junction removal quirks), then remove all temporary worktrees and verify the main repository is clean:

```bash
node -e "require('node:fs').rmSync(process.argv[1], { force: true })" "<base-wt>/node_modules"
git worktree remove --force "<base-wt>"
# If <pr-wt> was created:
node -e "require('node:fs').rmSync(process.argv[1], { force: true })" "<pr-wt>/node_modules"
git worktree remove --force "<pr-wt>"
# Also delete temporary branch pr-<num>-review if created
```

Run `npm run build:reset` in `<main-repo>` if generated `lib/` or `public/` files were dirtied, and delete `vuln.js` if `npm run test:recheck` was run inside the repo or worktree.

---

## 10. Output Structured Review Report

Present a concise Markdown report in chat with these sections in order, with **Summary & Verdict** at the bottom (do **not** post to GitHub unless the user explicitly asks):

1. **Checklist**: table covering all checks (`Pass` / `Fail` / `Warn` / `N/A` + concise evidence):
   - No approved open (unmerged) PR already covers the same fix
   - Code review (bugs, security, Marked standards)
   - No non-spec Markdown limits (no caps on nested blockquotes, lists, or other nestable tokens; only CommonMark-spec limits such as 999 link label characters are allowed)
   - Readability & consistency (no duplicated rules/logic or dead code, allocation-lean regex/loop idioms, guard clauses & try/finally state restoration, consistent `#private` visibility/style, module-level helpers for Tokenizer/Renderer/Hooks)
   - Browser & runtime compatibility (`supportsLookbehind` guard for lookbehinds; no Node-only APIs in `src/`)
   - All new/modified regexes are defined in `src/rules.ts`, composed with `edit()` (not string concatenation), and pass `recheck`
   - Changes prefer `src/Tokenizer.ts` & `src/Renderer.ts` over `src/Lexer.ts` & `src/Parser.ts`
   - `Lexer` does not edit tokenizer output and `Parser` does not edit renderer output (extension outputs are not overwritten)
   - Each tokenizer only creates/returns its own token type(s) (tokenizers, `Lexer`, and helpers delegate to the owning tokenizer method instead of constructing another type directly or mutating `token.type`)
   - Tokens represent Markdown, not output HTML (character replacement and output edits happen in renderers, not tokenizers)
   - Breaking changes & extension compatibility (rule capture groups, token shapes, public APIs, `lib/marked.d.ts`, module-load default snapshots, `marked.use(...)` extensions)
   - CLI review (arg parsing, I/O & exit codes, security/cross-platform, breaking changes, `man/marked.1.md` & docs sync, `test/unit/bin.test.js`)
   - No runtime dependencies added; any new `devDependencies` are necessary for the fix
   - Tests cover code change & full suite passes (including trial merge with `master` when behind, `renderExact` for whitespace tests, observable assertions, and `test/types/` & `docs/` when public API/options/types change)
   - Test placement & format (`test/specs/new/` `.md` & `.html` pairs, `test/specs/redos/` for ReDoS fixes, `test/unit/` only when necessary)
   - No unnecessary new unit test files (`test/unit/` — unit tests should be added to existing files unless a new file is strictly necessary)
   - No duplicate CommonMark / GFM tests
   - CommonMark output compliance
   - GFM output compliance (usually GFM Readme for `gfm: true`; GFM Comment for `breaks: true` and features like task lists)
   - Pedantic (`Markdown.pl`) output compliance
   - `npm run bench` parity vs `master` (default, plus `--gfm` / `--pedantic` / `--breaks` when applicable)
   - Bundled npm code size vs `master` (`lib/marked.esm.js`, `lib/marked.umd.js`, `npm pack`)
   - New/updated tests fail on `master`
   - Issue worth fixing (§8: 0–5 star rating — `Pass` for 4–5★, `Warn` for 1–3★, `Fail` for 0★)
   - PR title follows Conventional Commits / `semantic-release` (`fix!:`, `feat!:` for breaking changes)
2. **Code & Bug Findings**: clearly separate **Blockers** from **Non-Blocking Suggestions / Nits**, with file paths, line numbers, severity, and concrete fix suggestions (or "None"). Explicitly highlight any **Breaking Changes** (changed rule capture groups, potential extension breakage, non-breaking alternatives, and major-version impact).
3. **Test & Spec Output Findings**: details on any duplicate tests, reference parser diffs, or `master` failure checks.
4. **Benchmark Comparison**: table comparing `master` vs PR (`marked ms`, `commonmark ms`, `% slower than commonmark`; include GFM / `pedantic` / `breaks` rows when applicable).
5. **Bundle Size Comparison**: table comparing `master` vs PR (`lib/marked.esm.js` minified & gzipped, `lib/marked.umd.js` minified & gzipped, and `npm pack` tarball & unpacked sizes with deltas).
6. **Should-Fix Evaluation**: star rating (`0/5`–`5/5`, e.g., `★★★★☆ (4/5) — Should fix`) from §8 with a brief rationale weighing real-world user impact against fix simplicity, complexity, bundle size, extension ergonomics, speed, and `marked` policies.
7. **Summary & Verdict**: `Approve` / `Request Changes` / `Needs Discussion`, applying the **Maintainer Merge Bar & Verdict Policy** and the §8 should-fix rating, with a 1-3 sentence rationale (note any non-blocking nits or committer PR-title reminder on `Approve`, and call out any overlapping approved open PRs with PR `#`, URL, and approach comparison — plus unapproved overlapping PRs as context — when found).
