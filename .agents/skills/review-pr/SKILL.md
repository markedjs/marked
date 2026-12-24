---
name: review-pr
description: >-
  Review pull requests in the marked repository for overlapping approved open
  (unmerged) PRs covering the same fix, code bugs, code readability and
  consistency (avoiding duplicated rule/helper logic, dead code, unnecessary
  match allocations, inconsistent visibility/string/slice idioms, unguarded
  lexer.state mutations, overly nested functions, and module-level helpers for
  Tokenizer/Renderer/Hooks), regex placement in
  src/rules.ts, using edit() instead of string concatenation to compose regexes,
  and recheck ReDoS safety, tokens representing Markdown rather
  than output HTML (character replacement and output transformations in
  renderers, not tokenizers), Lexer not editing tokenizer output and Parser not
  editing renderer output so extension outputs are not overwritten, breaking
  changes (rule capture group
  changes and extension compatibility), CLI checks (bin/ flags, I/O, security,
  cross-platform compatibility, breaking changes, and man/marked.1.md or CLI
  docs sync), test quality and passing status, proper test format (paired
  .md/.html in test/specs/new, unit tests only when spec tests won't work, and
  adding unit tests to existing files rather than creating new unit test files
  unless necessary), benchmark and npm bundle size parity against master,
  duplicate CommonMark/GFM
  tests, failure of new tests on master, and output compliance against
  CommonMark, GFM, and Original markdown.pl. Use when the user asks to review a
  marked PR, branch, or diff.
---

# Review Marked PR

Follow this runbook when reviewing a `marked` pull request, branch, or local diff. Keep the user's main working tree clean by using temporary detached `git worktree` checkouts for `master` (and for remote PRs when not already checked out).

## Maintainer Merge Bar & Verdict Policy

Use this rubric to distinguish `Request Changes` blockers from non-blocking `Approve` notes and `Needs Discussion` calls:

- **Blockers (`Request Changes`)**:
  - Correctness bugs, security/ReDoS issues (`recheck` failures), browser/runtime incompatibility (unguarded lookbehinds, Node-only APIs in `src/`), missing `try ... finally` state restoration around nested lexing calls, or module-level mutable state.
  - Unacceptable performance regressions (see **Speed vs. Issue Frequency** below).
  - Avoidable breaking changes where a clean, fast non-breaking alternative exists (see **Breaking Changes** below).
  - Architecture & regex rules: `Lexer` editing tokenizer output / `Parser` editing renderer output, tokens representing output HTML instead of Markdown, internal helpers added as methods on `_Tokenizer`/`_Renderer`/`_Hooks` prototypes, regexes outside `src/rules.ts`, regex composition via string concatenation instead of `edit(...).replace(...).getRegex()`, runtime dependencies added, or manual edits to generated `lib/` / `man/marked.1`.
  - Test hygiene: missing coverage for changed code paths, bug-fix tests that already pass on `master`, `test/unit/` tests where `test/specs/new/` works, unnecessary new unit test files, duplicate CommonMark/GFM tests, missing `renderExact: true` on whitespace-sensitive spec tests, missing `test/specs/redos/` test for ReDoS fixes, or failing reference spec compliance.
- **Non-Blocking Notes (note on `Approve`; do not block merge on their own)**:
  - **Bundle size growth**: advisory smell check only (prompts checking for duplicated helpers, bloated regexes, or unnecessary abstractions). Rarely blocks merge on its own.
  - **Code style & readability idioms**: `.slice()` vs `.substring()`, `CHAR_*` constants, `let` one-per-line, `#private` vs `private`, guard clauses, `Record<string, T>`, minor cleanup.
  - **PR title / Conventional Commits**: remind the committer to set the right `fix:` / `feat:` / `fix!:` / `feat!:` title on Squash & Merge rather than blocking with `Request Changes` solely for the title.
- **`Needs Discussion` triggers**:
  - New extension-enabling hooks/APIs (`marked.use`) when an extension genuinely cannot be built without them, or small ergonomic CLI flags (do not auto-reject these like non-spec Markdown syntax).
  - Obscure edge-case fixes that add heavy state-tracking or pre-scanner complexity.
  - Performance-only PRs that add tricky code for `< ~5%` speedup.
  - Overlapping approved open PRs where the approaches warrant maintainer comparison.
- **Speed vs. Issue Frequency**:
  - **Common / real-world issues**: up to `~3–5%` slowdown vs `master` is acceptable *only if unavoidable*.
  - **Uncommon / obscure / pathological issues** (e.g., 1000 nested lists, obscure Unicode whitespace characters, rare spec edge cases): **0% slowdown tolerance** — keep strictly within noise via cheap fast-path guards, or optimize/reject.
  - **Performance-only PRs & pure refactors**: tricky micro-optimizations need a meaningful gain (`>= ~5%`); pure refactors must clearly improve readability/maintainability with zero benchmark regression.
- **Breaking Changes**: request a non-breaking alternative (e.g., non-capturing groups `(?:...)`, additive helper rule) whenever feasible; approve a breaking change (flagged for `fix!:` / `feat!:`) when a non-breaking fix would be hacky, slow, or impossible for a real architectural or spec fix.
- **Spec Source-of-Truth**: for GFM, GitHub's live `/markdown` API wins when it diverges from the frozen `0.29` GFM spec; for `pedantic: true`, preserve Original `Markdown.pl` (Dingus) unless it would break long-standing `marked` pedantic behavior; any `shouldFail` fix is welcome as long as it does not slow down `marked` or add disproportionate complexity.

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
| Parser / Tokenizer / Renderer / Rules (`src/*.ts`) | All (§0–§9) | — |
| ReDoS / Performance fix | All (§0–§9); require `test/specs/redos/` test & multi-run bench if noisy | — |
| CLI (`bin/`, `man/marked.1.md`, `test/unit/bin.test.js`) | §0–§2, §6–§9 | §3–§5 (unless `src/` parsing/rendering also changed) |
| Types / Public API only (`Tokens.ts`, `MarkedOptions.ts`, `test/types/`) | §0–§2, §6, §8–§9 | §3–§5, §7 (unless behavior changed) |
| Docs / CI / Build / Chore only (`docs/`, `.github/`, `man/`) | §0–§2 (`npm run test:lint` / `npm test` as applicable), §8–§9 | §3–§7 (run §6 if `package.json` `files` changed) |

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

Read the PR description, linked issue(s), and full diff (`git diff <base>...HEAD` or `gh pr diff <num>`). Check:

- **Correctness & Edge Cases**: look for off-by-one errors, EOF handling, `\r\n` vs `\n`, tabs vs spaces, nested blocks (lists, blockquotes, fences), backslash escapes, entity handling, empty/malformed inputs (Marked must never throw unhandled exceptions). Flag `.trim()` / `.trimStart()` / `.trimEnd()` / `\s` where CommonMark/GFM specifies ASCII `[ \t]` only (preserving `\u00a0`, `\u2003`, `\u3000`), verify ASCII-only boundaries where the spec requires ASCII (e.g., GFM email local parts), prefer `[^\n]` over `[^\r\n]` in `src/rules.ts` (`Lexer.lex` already normalizes `\r\n`/`\r` to `\n`), and check `Parser` changes under `silent: true` with unknown tokens so opening/closing tags stay balanced.
- **Pre-scanners, Line Trackers & Fast-Path Parity**: whenever a PR adds or edits a lookahead line tracker, masking pre-scanner, or length/depth-thresholded fast path/cache (`Tokenizer.list`, `Tokenizer.blockquote`, `expandBlockquoteTabs`, `#maskSrc`, `matchEmStrong`), probe for tracker-vs-tokenizer divergence:
  - Paragraph-interrupting vs. block-starting rules (`listInterruptsParagraph` vs `blockquoteListItemStart` for `2.` / empty `-`; HTML block types 1–6 vs type 7; Setext `===`/`--` vs thematic breaks `- - -` / mixed `_ * -`; matching `/i` regex flags when mirroring `block.normal.html`).
  - Indentation & tab drift (`0–3` vs `4+` spaces, `cachedIndentRegex` off-by-one `indent - 1`, expanding structural tabs without mutating literal interior tabs in HTML blocks, code spans, or tables).
  - Multi-line link reference definitions (balanced `()` destinations, trailing `\`, and `===`/`|` inside open labels/titles).
  - Nested container transitions (`>` inside list, list inside `>`, lazy line followed by `>`, empty nested items).
  - Loose `blockSkip` matches (`<...>`, `[...](...)`, escaped `` \` ``) and placeholder adjacency collisions (e.g., `'[]'` merging with adjacent `!` or `[...]`).
  - Thresholded caches/fast paths (`length >= N` / `depth >= N`): diff outputs just below vs. at/above the threshold, and test with `pedantic: true`, `this.tokens.links`, and `hooks.emStrongMask`.
  - Guard CommonMark/GFM-only behavior with `!this.options.pedantic` so `pedantic: true` is not unintentionally altered.
- **Performance (Speed is #1)**: watch for unnecessary object allocations, closures, regex recompilation, or quadratic scans inside hot loops (`src/Lexer.ts`, `src/Tokenizer.ts`). Also flag:
  - Unconditional writes to uninitialized optional `this.state.*` properties inside `blockTokens`/`inlineTokens` (e.g., `this.state.prop = undefined` on every iteration when `prop` is not initialized in `_Lexer`'s constructor), which trigger V8 hidden-class transitions and measurable benchmark regressions — guard reads/clears behind `if (this.state.prop)`.
  - `Object.defineProperty` / `delete` on `Lexer`/`Tokenizer` instances (transitions instances out of V8 fast properties and poisons inline caches).
  - Missing cheap pre-checks & lazy init before regexes/scans/allocations: guard with `includes('\t')`, `includes('\\')`, first-char checks, or active-frame counters before `WeakMap.get`; avoid allocating objects, closures, or tracking state before early-return guards; and avoid `.split('\n')` solely to count newlines (use an `indexOf('\n')` loop).
  - Algorithmic O(n²) JS loops & stack depth (not caught by `recheck`): verify monotonic iterator/offset advancement, unclosed-opener guards (`lastGt` / lazy `closers` for `<...>`), cheap validity predicates before re-scanning growing buffers (`stripDefs`), escaped-delimiter invalidation (`includes()` matching `\]`/`\"`), and direct recursive replay calls (`this.blockquote(newText)`) bypassing block depth caps.
  - When fixing quadratic scans, prefer exact boundary/offset tracking over duplicating complex regex alternations (which inflate bundle size and can leave quadratic bypasses on near-miss inputs like bare `|` or mismatched table delimiters).
- **ReDoS & Regexes**:
  - **All regexes in `src/rules.ts`**: inspect the full `src/` diff for any regex literals (`/.../`) or `new RegExp(...)` added outside `src/rules.ts` (e.g., `src/Tokenizer.ts`, `src/Lexer.ts`, `src/Renderer.ts`, `src/helpers.ts`). Flag any regex outside `src/rules.ts` and request moving it into `src/rules.ts` (under exported `block`, `inline`, or `other`) so it is centralized, compiled once, and covered by `recheck`.
  - **Use `edit()` instead of string concatenation in `src/rules.ts`**: inspect added or modified rules in `src/rules.ts` for regexes built by concatenating strings (`+` or template literals, e.g., `new RegExp(a + b)`, ``new RegExp(`${a}...`)``, or `edit(a + b)`). Flag string concatenation used to create or compose regexes and request defining base patterns as regex literals and composing them with `edit(...).replace(...).getRegex()` instead (which avoids double-escaping backslashes, strips leading `^` anchors on substituted sub-patterns via `other.caret`, and keeps rules consistent and readable).
  - **Lookbehind browser compatibility**: flag any raw lookbehind (`(?<=...)` or `(?<!...)`) in `src/rules.ts` that is not guarded with a `supportsLookbehind` fallback.
  - **Pass `recheck` test**: build first with `npm run build:esbuild` (since `test/rules.js` imports `lib/marked.esm.js`), then for every added or modified rule in `src/rules.ts`, inspect the compiled pattern with `npm run rules -- <rule.path>` and verify it passes `recheck` by running `node test/recheck.ts --safe <rule.path>` directly (avoids writing a stray `vuln.js`). **Important**: `test/recheck.ts` always exits with code `0` even when vulnerabilities are found, so always inspect stdout to confirm `// safe` with no `vulnerable` backtracking or `error` entries. Note that `test/recheck.ts` only scans exported `block`, `inline`, and `other`, skipping both function-valued rules and extra `src/rules.ts` objects (such as `gfmEmail`), so check any factory-generated `RegExp` or non-`block`/`inline`/`other` regex directly with `recheck`. Flag any regex that fails `recheck`.
- **Architecture (`Tokenizer.ts` / `Renderer.ts` over `Lexer.ts` / `Parser.ts`)**:
  - **Prefer `Tokenizer.ts` / `Renderer.ts`**: prefer putting tokenizing and rendering changes in `src/Tokenizer.ts` and `src/Renderer.ts` rather than `src/Lexer.ts` and `src/Parser.ts`. If the PR modifies `src/Lexer.ts` or `src/Parser.ts`, check whether the logic can instead be implemented in `src/Tokenizer.ts` or `src/Renderer.ts` to keep `Lexer`/`Parser` lean and preserve `marked.use({ tokenizer, renderer })` extensibility; flag unnecessary changes in `src/Lexer.ts` or `src/Parser.ts`.
  - **`Lexer` must not edit tokenizer output; `Parser` must not edit renderer output**: verify `src/Lexer.ts` does not mutate, rewrite, or post-process tokens returned by `src/Tokenizer.ts` (or custom tokenizer extensions), and `src/Parser.ts` does not mutate, rewrite, or post-process strings returned by `src/Renderer.ts` / `src/TextRenderer.ts` (or custom renderer extensions). Post-processing in `Lexer` or `Parser` can silently alter or overwrite custom extension outputs — flag it and request moving the logic into `src/Tokenizer.ts` or `src/Renderer.ts` instead.
- **Tokens Represent Markdown, Not Output HTML**: tokens produced by `src/Tokenizer.ts` (and `src/Lexer.ts`) should represent the parsed Markdown source and structure, not the rendered output HTML. Output transformations — such as replacing or escaping characters, encoding/cleaning values for HTML, or editing rendered output — belong in the renderers (`src/Renderer.ts`, `src/TextRenderer.ts`), not in tokenizers. Flag any tokenizer change that rewrites characters or mutates token text to shape output HTML instead of keeping tokens faithful to the Markdown and applying the transformation in the renderer(s) (which also keeps AST tokens accurate for `marked.lexer()`, `walkTokens`, and custom/non-HTML renderers).
- **Breaking Changes & Extension Compatibility**:
  - **Rules capture groups & `rules` shape (`src/rules.ts`)**: `Lexer.rules` / `this.rules` (`block`, `inline`, `other`) are used directly by custom tokenizers and extensions. After running `npm run build:esbuild` in both `<base-wt>` and `<pr-dir>`, run the automated rule diff:

    ```bash
    node "<main-repo>/.agents/skills/review-pr/scripts/compare-pr.mjs" --base-dir "<base-wt>" --pr-dir "<pr-dir>" --rules
    ```

    Also compare modified rules manually (`npm run rules -- <rule.path>` on `<base-wt>` vs `<pr-dir>` or inspecting the diff). Flag adding, removing, reordering, or changing the meaning of numbered capture groups (`cap[1]`, `cap[2]`, …), as well as renaming, removing, or changing the type (`RegExp` vs function) of existing `rules.block`, `rules.inline`, or `rules.other` keys. Recommend non-capturing groups `(?:...)` or adding a new helper rule when possible to avoid breaking capture indices.
  - **Public types (`lib/marked.d.ts`)**: after running `npm run build` (or `npm run build:types`) in both `<base-wt>` and `<pr-dir>`, run `node "<main-repo>/.agents/skills/review-pr/scripts/compare-pr.mjs" --base-dir "<base-wt>" --pr-dir "<pr-dir>" --types` to catch leaked internal fields on public types (e.g., `Lexer.state`) and unintended breaking type changes.
  - **Extensions, token shapes, & public API**: check whether changes to `Tokenizer`, `Renderer`, `TextRenderer`, `Lexer`, `Parser`, `Hooks`, `Tokens`, `MarkedOptions`, or `Marked` could break `marked.use({ extensions, tokenizer, renderer, hooks, walkTokens })` extensions or subclasses — specifically:
    - Snapshot default rules and prototypes at module load time: never compare against live `block.normal` / `inline.normal.*` / `_Renderer.prototype.*` / `_TextRenderer.prototype.*` (`_Lexer` aliases `block.normal`/`inline.normal` by reference, so in-place mutations and post-import prototype patches silently bypass custom overrides).
    - Place internal helper regexes in `other`, not `block.*` or `inline.*` (reading a new key off `this.rules.block`/`this.rules.inline` crashes custom rule objects with `TypeError`).
    - Per-feature override gating & custom-tokenizer resilience: overriding one tokenizer (`lheading` or `table`) must not disable unrelated tracking; line/index trackers over `token.raw` must guard against custom tokenizers returning fewer or more `\n` characters (both negative-index underflow and `contentEnd > lines.length` clamping); loops over overridable rules must use `exec` + non-empty `cap[0]` rather than `while (rule.test(s)) s = s.replace(rule, '')` (infinite loop on empty matches); avoid `String.prototype.replace(..., (...args) => ...)` (breaks on custom rules with named capture groups `(?<name>...)` and allocates rest arrays); direct `tokenizer.<method>(str)` / wrapper calls must not break due to length-only suffix checks or unfinished tokens (`tokens: []`).
    - Changed method signatures, parameter/return types, or `this` context (`this.lexer`, `this.parser`, `this.rules`, `this.options`, `lexer.state` properties like `inLink` / `inRawBlock` / `top`).
    - Changed token shapes in `src/Tokens.ts` (removed/renamed fields, altered types/semantics, changed `type` names, or altered `raw`/`text`/`tokens` population).
    - Changed extension dispatch order, `childTokens` / `walkTokens` traversal, or `start()` / `tokenizer()` / `renderer()` invocation contracts.
    - Hot-path skip/short-circuit optimizations in `Lexer` (`blockTokens` / `inlineTokens`) that fail to disable or reset when a custom tokenizer overrides any rule whose accept/decline behavior can invalidate the skip assumption (e.g., tokenizers not covered by both start-blocker and line-interrupt rules, or lines whose trailing `\n` is stripped when consumed by `text`), or that miss state resets across merged-token branches (`code`, `def`, `space`, `paragraph`, `text`).
    - Changed default option values/semantics or public exports (`src/marked.ts`, `lib/marked.d.ts`).
  - **Call out explicitly**: whenever any of the above is found, prominently label it as a **Breaking Change** in the review report and explain which rules/extensions could break. Request a non-breaking alternative (e.g., `(?:...)` non-capturing groups or an additive helper rule) whenever feasible; approve a breaking change (flagged for `fix!:` / `feat!:`) when a non-breaking fix would be hacky, slow, or impossible for a real architectural or spec fix.
- **CLI (`bin/`, `man/marked.1.md`)**:
  - **Argument parsing & edge cases**: verify `--` end-of-options handling, `--opt=val` (including empty values like `--string=` and values containing `=`), short-flag clustering (e.g., `-nt`), missing required option values (`getOptionValue`), `--no-*` negation, dynamic `marked.defaults` flags, option precedence (CLI flags must override config file options), and input precedence (`--string` > `--input` > last positional file > `stdin`).
  - **Process I/O, exit codes, & testability**: verify `stdout` and `stderr` writes are fully flushed/awaited before `nodeProcess.exit(0 | 1)` (prevents truncation when piped), errors exit non-zero with clear messages on `stderr`, and `bin/main.js` uses the injected `nodeProcess` rather than bare global `process` so mocked tests keep working. Ensure CLI code does not mutate shared `marked.defaults.*` (e.g., `marked.defaults.hooks`) in place — clone `marked.Hooks` or save/restore in `try ... finally` so nested `marked.parseInline()` and repeated `main()` calls stay isolated — and preserves `Marked#parse` parity for `async` / `--no-async`.
  - **Security & file/config handling**: check for TOCTOU or symlink overwrite bugs on output files (preserve atomic `{ flag: 'wx' }` for `-n`/`--no-clobber`), safe `pathToFileURL(...)` conversion for ESM config `import()` (handles `#`, `?`, spaces, and Windows drive paths), CJS/JSON/ESM/top-level-await and sync/async function config loading, and no shell injection (prefer `spawn`/`execFile` without `shell: true`).
  - **Cross-platform & runtime compatibility**: verify Windows & POSIX path handling (`node:path`, `~` home expansion), `--help` fallback to `man/marked.1.md` when `man` is unavailable, `#!/usr/bin/env node` shebang on `bin/marked.js`, and compatibility with `package.json` `engines.node` (`>= 20`).
  - **CLI breaking changes**: flag removing or renaming CLI flags/aliases, changing option defaults/precedence, altering `stdout`/`stderr`/exit-code contracts, or breaking the `marked/bin/marked` package export (used by CLI extensions). Prominently label as a **Breaking Change** in the review report and note the `fix!:` / `feat!:` requirement.
  - **Man page & CLI docs sync**: whenever CLI flags, config discovery, or behavior change, confirm `man/marked.1.md` (which generates `man/marked.1` and serves as `--help` fallback) and CLI docs (`docs/INDEX.md`, `docs/USING_ADVANCED.md`) are updated in sync — while still rejecting manual edits to generated `man/marked.1`. Keep option descriptions in `man/marked.1.md` on a single line (mid-sentence line wraps cause `marked-man` to emit forced `.br` breaks in `man/marked.1`), and inspect the generated `man/marked.1` diff.
  - **CLI code style consistency**: verify all static and dynamic Node built-in imports use the `node:` protocol, errors are thrown with `new Error(...)`, prefix checks and callbacks prefer `.startsWith(...)` and arrow functions over `.indexOf(...) === 0` and anonymous `function(...)`, empty `else` branches and unnecessary `async` keywords are avoided, and pure helpers live at module scope.
- **Readability, Consistency & Maintainability**:
  *(Treat code style & readability idioms below as **non-blocking suggestions** on `Approve`; keep module-level helpers for extension-overridable classes, `try ... finally` state restoration, and avoiding module-level mutable globals as **blockers**.)*
  - **Avoid duplicated logic & regex builders**: flag copy-pasted `.replace(...)` chains in `src/rules.ts` (prefer parameterizing shared builders like `createLheading` / `createParagraph` and reusing shared sub-patterns; watch replacement order when `_tag` inside `_htmlInterrupt` contains tag names like `table`), and flag duplicated blocks across `src/Lexer.ts`, `src/Parser.ts`, `src/Tokenizer.ts`, and `src/helpers.ts` that can share a helper without hot-path overhead.
  - **Module-level helpers for extension-overridable classes**: keep internal helpers for `_Tokenizer`, `_Renderer`, and `_Hooks` as module-level functions (not extra methods on those classes), because `TokenizerApi` / `RendererApi` / `HooksApi` derive from their prototypes and `Marked#use` validates override names with `prop in instance`.
  - **No dead code, no-op replacements, or redundant guards/types**: flag unused rules in `src/rules.ts`, no-op `.replace(...)` calls, redundant type casts (`as Tokens.Text` when already assignable), redundant `Omit` + re-declarations in `src/MarkedOptions.ts`, redundant checks after type narrowing, and stale/misleading comments. Retain exposed `Lexer.rules` keys for backwards compatibility with an explicit comment unless making a planned breaking change.
  - **Consistent, allocation-lean idioms**:
    - Use `regex.test(str)` rather than `!!regex.exec(str)` or `str.match(regex)` for boolean checks (avoids match-array allocation), and prefer `regex.exec(str)` over `str.match(regex)` in `src/`.
    - Hoist loop-invariant lookups (`this.options.extensions?.renderers`) and constant membership checks (module-level `Set`s instead of inline array literals inside loops).
    - Prefer `.slice()` over `.substring()` in `src/`, `.startsWith()` over `.indexOf(...) === 0`, consistent template literals and destructured token parameters in `src/Renderer.ts`, named `CHAR_*` ASCII constants over raw char-code magic numbers, and `Record<string, T>` over `{ [index: string]: T }`.
  - **Control flow, `lexer.state` safety & class visibility**:
    - Prefer early-return guard clauses (`if (!cap) return;`) over wrapping long method bodies in `if (cap) { ... }`, keep `let` declarations one per line, and decompose overly long or deeply nested functions into cohesive module-level helpers.
    - Wrap temporary `lexer.state` mutations (`top`, `inLink`, `linkEmitted`, `inBlockquote`, `lastToken`, `linkParenPossible`) around nested lexing calls in `try ... finally` so thrown errors cannot leak state.
    - Avoid module-level mutable globals (re-entrancy hazard for nested `marked.parse()` calls inside hooks or extensions).
    - Keep class member visibility consistent: omit redundant `public`, and use native JavaScript private fields/methods (`#name`) rather than TypeScript `private` so encapsulation is enforced at runtime in JavaScript too (avoid converting properties already accessed by JS callers/tests, such as `lexer.tokenizer`, without a breaking-change review).
- **Scope & Core Hygiene**:
  - **Markdown syntax & core parsing options**: no non-spec features or new core configuration options (reject / direct non-spec requests to extensions via `marked.use(...)`).
  - **Extension-enabling hooks/APIs & small ergonomic CLI flags**: mark as `Needs Discussion` rather than auto-rejecting when an extension genuinely cannot be built without a new `marked.use` hook/API, or for small ergonomic CLI flags.
  - No HTML sanitization logic in core.
  - **Browser / runtime compatibility**: verify no Node-only built-ins or globals (`node:*`, `Buffer`, `process`) are introduced in `src/` (only `bin/` is Node-only).
  - **No dependencies**: the PR MUST NOT add any runtime `dependencies` (or `peerDependencies` / `optionalDependencies`) to `package.json`.
  - **Minimal `devDependencies`**: if the PR adds any `devDependencies` to `package.json`, verify they are strictly necessary for the fix/change; flag any unnecessary `devDependencies` for removal.
  - No manual edits to generated `lib/` or `man/marked.1`.
  - No leftover `only: true` in spec front-matter or `.only(...)` in unit tests.
  - Strict TypeScript typing maintained (`src/Tokens.ts`, `src/MarkedOptions.ts`, no unwarranted `any`).
  - **PR title / Conventional Commit check (non-blocking)**: verify the PR title follows [Conventional Commits](https://www.conventionalcommits.org/) (`fix:`, `feat:`, `fix!:`, `feat!:`, etc.) because CI runs `semantic-release` on `master` and derives version bumps from squash-merged titles. If the title needs updating, add a reminder for the committer to set it on Squash & Merge rather than issuing `Request Changes` solely for the title.

---

## 2. Test Coverage & Passing Suite

1. Inspect all added/modified tests (`test/specs/new/`, `test/specs/redos/`, `test/unit/`):
   - Confirm tests directly exercise the changed code paths and edge cases: every added branch or nullish value should have coverage, and mock/override unit tests must assert observable, distinct behavior (so reverting the fix fails every assertion — e.g., asserting mocked `stdout.write` was invoked and custom tokenizer overrides produce output distinct from default). Avoid locking non-CommonMark/non-GFM backwards-compatibility quirks into `test/specs/new/` with `renderExact: true`.
   - **Use `renderExact: true` for whitespace-sensitive spec tests**: require `renderExact: true` on `test/specs/new/` fixtures verifying leading/trailing spaces, tab preservation, trailing newlines, or Unicode whitespace (`\u00a0`, `\u2003`, `\u3000`) so the default HTML differ does not normalize them away.
   - **`test/specs/new/` must use `.md` & `.html` pairs**: verify every added or modified test in `test/specs/new/` is a paired `<name>.md` and `<name>.html` file. Reject `.js`, `.cjs`, `.mjs`, `.json`, or unpaired `.md`/`.html` files in `test/specs/new/` (`.cjs` is only for `test/specs/redos/` when generating large inputs). Note: [check-spec-outputs.mjs](./scripts/check-spec-outputs.mjs) checks this automatically with `--base`.
   - **Unit tests (`test/unit/`) only when `test/specs/new/` won't work**: inspect every added or modified test in `test/unit/*.test.js`. Unit tests are ONLY appropriate when a `test/specs/new/` `.md`/`.html` pair cannot test the behavior — e.g., JS API methods (`parseInline`, `lexer`, `walkTokens`), AST token inspection, custom `marked.use(...)` extensions/renderers/tokenizers/hooks, `async: true`, `silent: false` error handling, or CLI behavior. If a unit test just passes Markdown and standard front-matter-supported options (`gfm`, `pedantic`, `breaks`, `renderExact`) to `marked.parse()` and asserts HTML output, flag it and request moving it to a `test/specs/new/<name>.md` + `<name>.html` pair.
   - **No unnecessary new unit test files (`test/unit/`)**: inspect newly added files under `test/unit/` (e.g., `git diff --name-status <base>...HEAD -- test/unit/`). Do not create new unit test files unless strictly necessary (e.g., for a brand-new module or subsystem that does not belong in any existing file). Unit tests should be added to the appropriate existing file (`marked.test.js`, `Lexer.test.js`, `Parser.test.js`, `Hooks.test.js`, `instance.test.js`, `bin.test.js`, `demo*.test.js`), or moved to `test/specs/new/` if a spec test suffices. Flag any unnecessary new `test/unit/*.test.js` file and request moving its tests into an existing unit test file.
   - **CLI test coverage (`test/unit/bin.test.js`)**: require CLI changes in `bin/` to include regression tests in `test/unit/bin.test.js` (using mocked `main(nodeProcess)` and/or real child-process execution via `execFile` when testing exit codes, piped `stdout`/`stderr` flushing, config loading, or filesystem/`--` handling, with Windows-safe paths/skips such as `{ skip: process.platform === 'win32' }` for POSIX-only symlink tests), and verify `npm run build:man` succeeds when `man/marked.1.md` changes (covered by `npm test`).
   - **ReDoS fixes must have a test in `test/specs/redos/`**: if the PR fixes a ReDoS / exponential or polynomial backtracking / quadratic performance bug, require a dedicated regression test in `test/specs/redos/` (typically a `.cjs` file generating a large pathological input that times out on `master` and passes quickly with the fix). For deep-nesting fixtures, verify nesting depth does not sit right on V8's default call-stack limit across environments.
   - **Type & docs coverage**: if the PR changes public APIs, options, or TypeScript types (`src/marked.ts`, `src/MarkedOptions.ts`, `src/Tokens.ts`), verify `test/types/*.ts` and `docs/` are updated as needed.
   - Note: [check-spec-outputs.mjs](./scripts/check-spec-outputs.mjs) automatically flags leftover `only: true` in changed spec front-matter; still inspect `test/unit/` for `.only(...)`.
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
- **GFM tests** (`gfm: true` or default, non-pedantic): expected `.html` MUST match GitHub's GFM output (`gh api /markdown`). GitHub's live `/markdown` API wins when it diverges from the frozen `0.29` GFM spec.
  - Distinguish real spec mismatches from GitHub web-UI post-processing wrappers (`rel="nofollow"`, `<markdown-accessiblity-table>`, `role="table"`, `class="contains-task-list"`, `class="task-list-item"`, `aria-label`, or HTML tag sanitization such as stripping `<script>`).
  - Note: GitHub's `/markdown` endpoint uses `mode: "markdown"` when `breaks: false` and no task lists are present (to preserve soft line breaks), and `mode: "gfm"` when `breaks: true` or task lists are present. Override with `--gfm-mode` if needed.
- **Pedantic tests** (`pedantic: true` or `test/specs/original/`): expected `.html` MUST match Original `Markdown.pl` output (via Daring Fireball Dingus; note that Daring Fireball's WAF may return HTTP 403 on inputs containing certain HTML tags/attributes), unless doing so would break long-standing `marked` pedantic behavior.
- **`shouldFail` spec fixes**: any PR fixing `shouldFail` tests in `test/specs/commonmark/` or `test/specs/gfm/` is welcome as long as it does not slow down `marked` or add disproportionate complexity.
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

If the difference is close (~3-5%) or noisy, run 2-3 interleaved sequential rounds (`master` then PR, never in parallel) and compare medians. Apply the tiered merge bar:

- **Common / real-world issues**: up to `~3–5%` slowdown vs `master` is acceptable *only if unavoidable*.
- **Uncommon / obscure / pathological issues** (e.g., 1000 nested lists, obscure Unicode whitespace characters, rare spec edge cases): **0% slowdown tolerance** — keep strictly within noise via cheap fast-path guards, or optimize/reject.
- **Performance-only PRs & pure refactors**: tricky micro-optimizations should deliver a meaningful gain (`>= ~5%`); pure refactors must clearly improve readability/maintainability with zero benchmark regression.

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

## 8. Cleanup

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

## 9. Output Structured Review Report

Present a concise Markdown report in chat with these sections in order, with **Summary & Verdict** at the bottom (do **not** post to GitHub unless the user explicitly asks):

1. **Checklist**: table covering all checks (`Pass` / `Fail` / `Warn` / `N/A` + concise evidence):
   - No approved open (unmerged) PR already covers the same fix
   - Code review (bugs, security, Marked standards)
   - Readability & consistency (no duplicated rules/logic or dead code, allocation-lean regex/loop idioms, guard clauses & try/finally state restoration, consistent `#private` visibility/style, module-level helpers for Tokenizer/Renderer/Hooks)
   - Browser & runtime compatibility (`supportsLookbehind` guard for lookbehinds; no Node-only APIs in `src/`)
   - All new/modified regexes are defined in `src/rules.ts`, composed with `edit()` (not string concatenation), and pass `recheck`
   - Changes prefer `src/Tokenizer.ts` & `src/Renderer.ts` over `src/Lexer.ts` & `src/Parser.ts`
   - `Lexer` does not edit tokenizer output and `Parser` does not edit renderer output (extension outputs are not overwritten)
   - Tokens represent Markdown, not output HTML (character replacement and output edits happen in renderers, not tokenizers)
   - Breaking changes & extension compatibility (rule capture groups, token shapes, public APIs, `lib/marked.d.ts`, module-load default snapshots, `marked.use(...)` extensions)
   - CLI review (arg parsing, I/O & exit codes, security/cross-platform, breaking changes, `man/marked.1.md` & docs sync, `test/unit/bin.test.js`)
   - No runtime dependencies added; any new `devDependencies` are necessary for the fix
   - Tests cover code change & full suite passes (including trial merge with `master` when behind, `renderExact` for whitespace tests, observable assertions, and `test/types/` & `docs/` when public API/options/types change)
   - Test placement & format (`test/specs/new/` `.md` & `.html` pairs, `test/specs/redos/` for ReDoS fixes, `test/unit/` only when necessary)
   - No unnecessary new unit test files (`test/unit/` — unit tests should be added to existing files unless a new file is strictly necessary)
   - No duplicate CommonMark / GFM tests
   - CommonMark output compliance
   - GFM output compliance
   - Pedantic (`Markdown.pl`) output compliance
   - `npm run bench` parity vs `master` (default, plus `--gfm` / `--pedantic` / `--breaks` when applicable)
   - Bundled npm code size vs `master` (`lib/marked.esm.js`, `lib/marked.umd.js`, `npm pack`)
   - New/updated tests fail on `master`
   - PR title follows Conventional Commits / `semantic-release` (`fix!:`, `feat!:` for breaking changes)
2. **Code & Bug Findings**: clearly separate **Blockers** from **Non-Blocking Suggestions / Nits**, with file paths, line numbers, severity, and concrete fix suggestions (or "None"). Explicitly highlight any **Breaking Changes** (changed rule capture groups, potential extension breakage, non-breaking alternatives, and major-version impact).
3. **Test & Spec Output Findings**: details on any duplicate tests, reference parser diffs, or `master` failure checks.
4. **Benchmark Comparison**: table comparing `master` vs PR (`marked ms`, `commonmark ms`, `% slower than commonmark`; include GFM / `pedantic` / `breaks` rows when applicable).
5. **Bundle Size Comparison**: table comparing `master` vs PR (`lib/marked.esm.js` minified & gzipped, `lib/marked.umd.js` minified & gzipped, and `npm pack` tarball & unpacked sizes with deltas).
6. **Summary & Verdict**: `Approve` / `Request Changes` / `Needs Discussion`, applying the **Maintainer Merge Bar & Verdict Policy**, with a 1-3 sentence rationale (note any non-blocking nits or committer PR-title reminder on `Approve`, and call out any overlapping approved open PRs with PR `#`, URL, and approach comparison — plus unapproved overlapping PRs as context — when found).
