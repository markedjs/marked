import { other } from './rules.ts';
import type { Token } from './Tokens.ts';

/**
 * Helpers
 */
const escapeReplacements: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
const getEscapeReplacement = (ch: string) => escapeReplacements[ch];

export function escapeHtmlEntities(html: string, encode?: boolean) {
  if (encode) {
    if (other.escapeTest.test(html)) {
      return html.replace(other.escapeReplace, getEscapeReplacement);
    }
  } else {
    if (other.escapeTestNoEncode.test(html)) {
      return html.replace(other.escapeReplaceNoEncode, getEscapeReplacement);
    }
  }

  return html;
}

/**
 * Numeric character references are recognized outside code and are equivalent to the
 * character they name. Values that are zero, out of range, or a surrogate become the
 * replacement character.
 */
export function decodeNumericCharacterReferences(text: string) {
  if (!other.numericCharacterReference.test(text)) {
    return text;
  }
  // A decoded character must not join its neighbours into a new reference,
  // so every `&` that is not already one is escaped here.
  return text.replace(other.numericCharacterReferenceOrAmpersand, (ref: string, dec?: string, hex?: string) => {
    if (dec === undefined && hex === undefined) {
      return '&amp;';
    }
    const code = dec === undefined ? Number.parseInt(hex!, 16) : Number.parseInt(dec, 10);
    if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
      return '�';
    }
    return code === 38 ? '&amp;' : String.fromCodePoint(code);
  });
}

export function cleanUrl(href: string) {
  try {
    href = encodeURI(href).replace(other.percentDecode, '%');
  } catch {
    return null;
  }
  return href;
}

export function splitCells(tableRow: string, count?: number) {
  // Only pipes preceded by an even number of backslashes separate cells.
  const row = tableRow.replace(other.findPipe, (match, offset, str) => {
    let start = offset;
    while (str[start - 1] === '\\') start--;
    return (offset - start) % 2 ? '|' : ' |';
  });
  const cells = row.split(other.splitPipe);

  // First/last cell in a row cannot be empty if it has no leading/trailing pipe
  if (!other.tableContent.test(cells[0])) {
    cells.shift();
  }
  if (cells.length > 0 && !other.tableContent.test(cells[cells.length - 1])) {
    cells.pop();
  }

  if (count) {
    if (cells.length > count) cells.length = count;
    while (cells.length < count) cells.push('');
  }

  for (let i = 0; i < cells.length; i++) {
    // Trim table padding while preserving Unicode whitespace in the cell.
    const cell = cells[i];
    const start = cell.search(other.tableContent);
    if (start === -1) {
      cells[i] = '';
      continue;
    }
    let end = cell.length;
    while (!other.tableContent.test(cell[end - 1])) {
      end--;
    }
    cells[i] = cell.slice(start, end).replace(other.slashPipe, '|');
  }
  return cells;
}

/**
 * Remove trailing 'c's. Equivalent to str.replace(/c*$/, '').
 * /c*$/ is vulnerable to REDOS.
 *
 * @param str
 * @param c
 * @param invert Remove suffix of non-c chars instead. Default falsey.
 */
export function rtrim(str: string, c: string, invert = false) {
  let end = str.length;
  while (end > 0 && (str[end - 1] === c) !== invert) end--;
  return str.slice(0, end);
}

/**
 * Removes trailing spaces, tabs and newlines. Only spaces and tabs make a line
 * blank (CommonMark §2.1), so other Unicode whitespace is content that
 * `trimEnd()` would remove. `Lexer.lex()` has already turned CR and CRLF into
 * `\n`. Scanning back keeps this linear, where a `/[ \t\n]+$/` replace is
 * quadratic on a long run that is not at the end.
 */
export function trimTrailingSpaceTabNewline(str: string) {
  let end = str.length;
  while (end > 0) {
    const c = str.charCodeAt(end - 1);
    if (c !== 32 && c !== 9 && c !== 10) {
      break;
    }
    end--;
  }
  return str.slice(0, end);
}

export function trimTrailingBlankLines(str: string) {
  const lines = str.split('\n');
  let end = lines.length - 1;
  while (end >= 0 && other.blankLine.test(lines[end])) {
    end--;
  }
  if (lines.length - end <= 2) {
    // we want to keep single trailing blank lines
    return str;
  }

  return lines.slice(0, end + 1).join('\n');
}

/**
 * Normalizes a link label so definitions and references can be matched.
 * CommonMark asks for a Unicode case fold, which `toLowerCase()` does not
 * reach: `ẞ` lowercases to `ß` and so never meets `SS`. Round-tripping
 * through upper case does, as in commonmark.js; the final `toLowerCase()`
 * keeps the folded label lower case, the form `def.tag` has always used.
 */
export function normalizeLabel(label: string, pedantic = false) {
  // The spec also asks for leading and trailing spaces, tabs and line endings
  // to be stripped, and for internal runs of them to collapse to one space.
  // Modern modes preserve other whitespace as label content.
  // Doing it here keeps every call site in agreement: the definition and the
  // reference have to normalize to the same key.
  // Keep the legacy pedantic whitespace handling unchanged.
  const spaces = pedantic ? other.multipleSpaceGlobal : other.multipleSpaceTabGlobal;
  return label.trim().replace(spaces, ' ').toLowerCase().toUpperCase().toLowerCase();
}

export function findClosingBracket(str: string, b: string) {
  // an opening bracket on its own is still unbalanced, so both have to be absent
  if (str.indexOf(b[0]) === -1 && str.indexOf(b[1]) === -1) {
    return -1;
  }

  let level = 0;
  for (let i = 0; i < str.length; i++) {
    if (str[i] === '\\') {
      i++;
    } else if (str[i] === b[0]) {
      level++;
    } else if (str[i] === b[1]) {
      level--;
      if (level < 0) {
        return i;
      }
    }
  }
  if (level > 0) {
    return -2;
  }

  return -1;
}

const autolinkTrailingPunctuation = '?!.,:*_\'"~';

function isAsciiAlphanumeric(code: number) {
  return (code >= 48 && code <= 57) // 0-9
    || (code >= 65 && code <= 90) // A-Z
    || (code >= 97 && code <= 122); // a-z
}

/**
 * Finds where a GFM extended autolink ends. Trailing punctuation and a
 * trailing entity reference are not part of the link. Neither is a trailing
 * `)`, unless the link as a whole has an opening parenthesis left to match it.
 */
export function findAutolinkEnd(link: string) {
  let end = link.length;

  // Closing parentheses that no opening parenthesis in the link accounts for.
  // Only counted once a trailing `)` is found: what is removed before that
  // (punctuation and entity references) has no parentheses, so counting up
  // to `end` then is the same as counting the whole link.
  let unmatchedClosing: number | undefined;

  while (end > 0) {
    const char = link[end - 1];
    if (char === ')') {
      if (unmatchedClosing === undefined) {
        unmatchedClosing = 0;
        for (let i = 0; i < end; i++) {
          if (link[i] === '(') {
            unmatchedClosing--;
          } else if (link[i] === ')') {
            unmatchedClosing++;
          }
        }
      }
      if (unmatchedClosing <= 0) {
        break;
      }
      unmatchedClosing--;
      end--;
    } else if (char === ';') {
      // an entity reference ends the link before its `&`, any other `;` is punctuation
      let start = end - 2;
      while (start >= 0 && isAsciiAlphanumeric(link.charCodeAt(start))) {
        start--;
      }
      end = start >= 0 && start < end - 2 && link[start] === '&' ? start : end - 1;
    } else if (autolinkTrailingPunctuation.includes(char)) {
      end--;
    } else {
      break;
    }
  }

  return end;
}

interface LastPossibleEmStrongCloserIndex {
  /** Last `*` run that can close emphasis or strong. `-1` if none. */
  '*': number;
  /** Last `_` run that can close emphasis or strong. `-1` if none. */
  _: number;
}

interface CloserRunIndex {
  s: { '*': number[]; _: number[]; '~': number[] };
  c: { '*': number[]; _: number[] };
}

interface ModData {
  p: Int32Array;
  t: Int32Array;
  rt: Int32Array | null;
  bc: number[];
  sz: number;
  memo?: Set<number>;
}

interface RunList {
  endReg: RegExp;
  cnt: number;
  lastDbl: number;
  ms: Int32Array;
  rs: Int32Array;
  rl: Uint32Array;
  rk: Uint8Array;
  mods: (ModData | undefined)[];
}

interface HintFrame {
  root: string;
  span: string;
  s0: number;
  s1: number;
  fast: boolean;
  pending?: Token[];
  lastEm: LastPossibleEmStrongCloserIndex;
  lastDel: number;
  idx?: CloserRunIndex;
  em?: { '*'?: RunList; _?: RunList };
  del?: RunList;
}

const INF = 0x7fffffff;
let activeFastPasses = 0;
let midOut0 = 0;
let midOut1 = 0;
let midOut2 = 0;

/** Length of the closer resolved by the most recent `findEmStrongMatchFast` call. */
export let fastEmStrongRLen = 0;

export function isFastDelimsActive(): boolean {
  return activeFastPasses > 0;
}

const emStrongDelCloserHintStacks = new WeakMap<object, HintFrame[]>();

function scanLastPossibleEmStrongDelClosers(src: string): HintFrame {
  const lastEm: LastPossibleEmStrongCloserIndex = { '*': -1, _: -1 };
  let lastDel = -1;
  const len = src.length;
  for (let i = 0; i < len; i++) {
    const ch = src[i];
    if (ch !== '*' && ch !== '_' && ch !== '~') {
      continue;
    }
    const prev = i === 0 ? '\n' : src[i - 1];
    let j = i + 1;
    while (j < len && src[j] === ch) {
      j++;
    }
    if (prev !== ' ' && prev !== '\t' && prev !== '\n' && prev !== '\r' && prev !== '\f') {
      if (ch === '~') {
        lastDel = i;
      } else {
        lastEm[ch] = i;
      }
    }
    i = j - 1;
  }
  return {
    root: src,
    span: src,
    s0: 0,
    s1: len,
    fast: false,
    lastEm,
    lastDel,
  };
}

function buildCloserRunIndex(src: string): CloserRunIndex {
  const s: { '*': number[]; _: number[]; '~': number[] } = { '*': [], _: [], '~': [] };
  const lens: { '*': number[]; _: number[] } = { '*': [], _: [] };
  const len = src.length;
  for (let i = 0; i < len; i++) {
    const ch = src[i];
    if (ch !== '*' && ch !== '_' && ch !== '~') {
      continue;
    }
    const prev = i === 0 ? '\n' : src[i - 1];
    let j = i + 1;
    while (j < len && src[j] === ch) {
      j++;
    }
    if (prev !== ' ' && prev !== '\t' && prev !== '\n' && prev !== '\r' && prev !== '\f') {
      s[ch].push(i);
      if (ch !== '~') {
        lens[ch].push(j - i);
      }
    }
    i = j - 1;
  }
  const c: { '*': number[]; _: number[] } = { '*': [], _: [] };
  for (const ch of ['*', '_'] as const) {
    const l = lens[ch];
    const suf = new Array<number>(l.length);
    let acc = 0;
    for (let k = l.length - 1; k >= 0; k--) {
      acc += l[k];
      suf[k] = acc;
    }
    c[ch] = suf;
  }
  return { s, c };
}

function lowerBound(arr: ArrayLike<number>, count: number, value: number): number {
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function newMinTree(count: number): { size: number; tree: Int32Array } {
  let size = 1;
  while (size < count) size <<= 1;
  const tree = new Int32Array(size << 1);
  tree.fill(INF);
  return { size, tree };
}

function finishMinTree(tree: Int32Array, size: number): void {
  for (let i = size - 1; i > 0; i--) {
    const a = tree[i << 1];
    const b = tree[(i << 1) | 1];
    tree[i] = a < b ? a : b;
  }
}

function queryFirstLE(tree: Int32Array, node: number, l: number, r: number, ql: number, qr: number, limit: number): number {
  if (r < ql || l > qr || tree[node] > limit) return -1;
  if (l === r) return l;
  const mid = (l + r) >> 1;
  const left = queryFirstLE(tree, node << 1, l, mid, ql, qr, limit);
  return left !== -1 ? left : queryFirstLE(tree, (node << 1) | 1, mid + 1, r, ql, qr, limit);
}

function canCloseMid(rLen: number, midOpenTotal: number, midOpenLen: number, firstOtherPos: number, matchStartPos: number): boolean {
  return rLen <= midOpenTotal
    && ((midOpenLen + rLen) % 3 !== 0 || (midOpenLen % 3 === 0 && rLen % 3 === 0))
    && (firstOtherPos === -1 || firstOtherPos >= matchStartPos);
}

function buildRunList(root: string, endReg: RegExp, dblOther: string): RunList {
  const ms: number[] = [];
  const rs: number[] = [];
  const rl: number[] = [];
  const rk: number[] = [];
  const padded = ' ' + root;
  const prevLastIndex = endReg.lastIndex;
  endReg.lastIndex = 1;
  let m: RegExpExecArray | null;
  while ((m = endReg.exec(padded)) !== null) {
    const rd = m[1] || m[2] || m[3] || m[4] || m[5] || m[6];
    if (!rd) continue;
    const len = rd.length;
    ms.push(m.index - 1);
    rs.push(m.index - 1 + m[0].length - len);
    rl.push(len);
    rk.push((m[3] || m[4]) ? 1 : (m[1] || m[2]) ? 2 : 3);
  }
  endReg.lastIndex = prevLastIndex;
  return {
    endReg,
    cnt: rs.length,
    lastDbl: dblOther ? root.lastIndexOf(dblOther) : -1,
    ms: Int32Array.from(ms),
    rs: Int32Array.from(rs),
    rl: Uint32Array.from(rl),
    rk: Uint8Array.from(rk),
    mods: [],
  };
}

function getEmModData(runs: RunList, runMod: number, openerCanClose: boolean): ModData {
  const key = (runMod << 1) | Number(openerCanClose);
  const existing = runs.mods[key];
  if (existing) return existing;

  const M = runs.cnt;
  const { size: sz, tree: t } = newMinTree(Math.max(1, M));
  const p = new Int32Array(M + 1);
  const needRt = runMod !== 0 && openerCanClose;
  const rt = needRt ? newMinTree(Math.max(1, M)).tree : null;
  const bc: number[] = [];

  let acc = 0;
  for (let i = 0; i < M; i++) {
    const kind = runs.rk[i];
    const len = runs.rl[i];
    const isCRun = runMod !== 0 && ((runMod + len) % 3 === 0);
    if (kind === 1) {
      acc += len;
    } else if (kind === 3 && isCRun) {
      bc.push(i);
    } else {
      acc -= len;
      (needRt && kind === 2 && isCRun ? rt! : t)[sz + i] = acc;
    }
    p[i + 1] = acc;
  }
  finishMinTree(t, sz);
  if (rt) finishMinTree(rt, sz);

  const data: ModData = { p, t, rt, bc, sz };
  runs.mods[key] = data;
  return data;
}

function getDelModData(runs: RunList, targetLen: number): ModData {
  const existing = runs.mods[targetLen];
  if (existing) return existing;
  const M = runs.cnt;
  const { size: sz, tree: t } = newMinTree(Math.max(1, M));
  const p = new Int32Array(M + 1);
  let acc = 0;
  for (let i = 0; i < M; i++) {
    if (runs.rl[i] === targetLen) {
      if (runs.rk[i] === 1) {
        acc += targetLen;
      } else {
        acc -= targetLen;
        t[sz + i] = acc;
      }
    }
    p[i + 1] = acc;
  }
  finishMinTree(t, sz);
  const data: ModData = { p, t, rt: null, bc: [], sz };
  runs.mods[targetLen] = data;
  return data;
}

function advancePastLeadingOrphan(src: string, start: number, end: number, delim: '*' | '_', lastDbl: number): number {
  if (lastDbl < start) return start;
  const otherDelim = delim === '*' ? '_' : '*';
  let p = start;
  while (p < end) {
    const ch = src[p];
    if (ch === delim) return start;
    if (ch === otherDelim) {
      if (p + 1 < end && src[p + 1] === otherDelim) break;
      return start;
    }
    p++;
  }
  if (p >= end) return start;
  let count = 0;
  for (let q = p + 2; q < end; q++) {
    const ch = src[q];
    if (ch === delim) {
      if (++count > 1) return start;
    } else if (ch === otherDelim) {
      return count === 1 && q + 1 < end && src[q + 1] === otherDelim ? q : start;
    }
  }
  return start;
}

function getFrameOrBail(
  tokenizer: object,
  maskedSrc: string,
  endReg: RegExp,
  delim: '*' | '_' | null,
  onlyIfBuilt: boolean,
): { frame: HintFrame; owns: boolean } | null {
  let frame = emStrongDelCloserHintStacks.get(tokenizer)?.at(-1);
  let owns = false;
  if (!frame || frame.span !== maskedSrc) {
    if (onlyIfBuilt) return null;
    frame = scanLastPossibleEmStrongDelClosers(maskedSrc);
    owns = true;
  } else if (onlyIfBuilt) {
    const r = delim ? frame.em?.[delim] : frame.del;
    if (!r || r.endReg !== endReg) return null;
  } else if (!frame.fast) {
    frame.fast = true;
    activeFastPasses++;
  }
  return { frame, owns };
}

function evaluateMidState(
  runs: RunList,
  mod: ModData,
  startRun: number,
  endRun: number,
  shiftBase: number,
  lLength: number,
  pedantic: boolean,
  firstOtherPos: number,
  midDelimTotal: number,
  midOpenTotal: number,
  midOpenLen: number,
): boolean {
  const { p, t, rt, bc, sz } = mod;
  let cur = startRun;
  let cp = lowerBound(bc, bc.length, startRun);

  while (cur < endRun) {
    const nextBothC = cp < bc.length && bc[cp] < endRun ? bc[cp] : INF;
    const lim = Math.min(nextBothC, endRun) - 1;
    const nextCRight = rt && cur <= lim ? queryFirstLE(rt, 1, 0, sz - 1, cur, lim, shiftBase - 1) : -1;
    const rEnd = nextCRight !== -1 ? nextCRight - 1 : lim;
    const nextReset = !pedantic && lLength >= 2 && midOpenTotal > 0 && cur <= rEnd
      ? queryFirstLE(t, 1, 0, sz - 1, cur, rEnd, shiftBase - 1)
      : -1;

    const idx = nextReset !== -1 ? nextReset : nextCRight !== -1 ? nextCRight : nextBothC;
    if (idx >= endRun) break;
    const rLen = runs.rl[idx];
    const hitMid = canCloseMid(rLen, midOpenTotal, midOpenLen, firstOtherPos, runs.ms[idx]);

    if (idx === nextReset) {
      if (hitMid && (lLength + (p[idx] - shiftBase)) <= rLen) return false;
      midOpenTotal = 0;
    } else {
      if (hitMid) {
        midDelimTotal -= rLen;
        midOpenTotal -= rLen;
      } else {
        midDelimTotal += rLen;
        if (idx === nextBothC && !pedantic) {
          midOpenTotal += rLen;
          midOpenLen = rLen;
        }
      }
      if (idx === nextCRight) shiftBase -= rLen;
      else cp++;
    }
    cur = idx + 1;
  }
  midOut0 = midDelimTotal;
  midOut1 = midOpenTotal;
  midOut2 = midOpenLen;
  return true;
}

function resolveClippedTail(
  root: string,
  endReg: RegExp,
  delim: '*' | '_' | '~',
  minStart: number,
  absSpanEnd: number,
): { start: number; pre: number; len: number; rk: number } | null {
  let bound = absSpanEnd;
  if (delim === '*') {
    while (bound > minStart && root.charCodeAt(bound - 1) === 126 /* ~ */) bound--;
  }
  if (bound <= minStart + 1 || root[bound - 1] !== delim) return null;
  let tailStart = bound;
  while (tailStart > minStart && root[tailStart - 1] === delim) tailStart--;
  if (tailStart <= minStart) return null;
  const c1 = root.charCodeAt(tailStart - 1);
  const pre = tailStart - (c1 >= 0xDC00 && c1 <= 0xDFFF && tailStart - 2 >= minStart ? 2 : 1);
  const prevLastIndex = endReg.lastIndex;
  endReg.lastIndex = 0;
  const m = endReg.exec(root.slice(pre, absSpanEnd));
  endReg.lastIndex = prevLastIndex;
  const rd = m && (m[1] || m[2] || m[3] || m[4] || m[5] || m[6]);
  return {
    start: tailStart,
    pre,
    len: rd ? rd.length : 0,
    rk: rd ? ((m![3] || m![4]) ? 1 : (m![1] || m![2]) ? 2 : 3) : 0,
  };
}

export function findEmStrongMatchFast(
  tokenizer: object,
  maskedSrc: string,
  delim: '*' | '_',
  endReg: RegExp,
  windowStartRel: number,
  srcStartRel: number,
  lLength: number,
  runLength: number,
  midRun: boolean,
  openerCanClose: boolean,
  pedantic: boolean,
  initDelimTotal: number,
  initMidDelimTotal: number,
  initMidOpenTotal: number,
  initMidOpenLength: number,
  alreadyAdvanced: boolean,
  onlyIfBuilt: boolean,
): number {
  const ctx = getFrameOrBail(tokenizer, maskedSrc, endReg, delim, onlyIfBuilt);
  if (!ctx) return -2;
  const { frame, owns } = ctx;
  const absSpanStart = owns ? 0 : frame.s0;
  const absSpanEnd = owns ? maskedSrc.length : frame.s1;
  const absSrcStart = absSpanStart + srcStartRel;
  const absWindowStart = absSpanStart + windowStartRel;

  frame.em ??= {};
  let runs = frame.em[delim];
  if (!runs || runs.endReg !== endReg) {
    runs = buildRunList(frame.root, endReg, delim === '*' ? '__' : '**');
    frame.em[delim] = runs;
  }
  const effStart = alreadyAdvanced
    ? absWindowStart
    : advancePastLeadingOrphan(frame.root, absWindowStart, absSpanEnd, delim, runs.lastDbl);
  const M = runs.cnt;
  const startRun = lowerBound(runs.rs, M, effStart + 1);
  const clippedTail = absSpanEnd < frame.root.length
    ? resolveClippedTail(frame.root, endReg, delim, effStart, absSpanEnd)
    : null;
  const endRun = lowerBound(runs.rs, M, clippedTail ? clippedTail.start : absSpanEnd);

  const runMod = runLength % 3;
  const mod = getEmModData(runs, runMod, openerCanClose);
  const { p, t, rt, bc, sz } = mod;

  let cur = startRun;
  let shiftBase = p[cur] - (initDelimTotal - lLength);
  let skippedRightCTotal = 0;

  let cStopIdx = M;
  if (midRun && runMod !== 0 && bc.length > 0) {
    const pos = lowerBound(bc, bc.length, startRun);
    if (pos < bc.length) cStopIdx = bc[pos];
  }
  const qr = Math.min(endRun - 1, cStopIdx - 1);

  let matchIdx = -1;
  let failedTrail: number[] | undefined;
  const canMemo = !clippedTail && cStopIdx === M && endRun === M;
  const memo = canMemo ? mod.memo : undefined;
  if (cur <= qr) {
    let skips = 0;
    while (cur <= qr) {
      if (memo?.has(cur * 1048576 + (p[cur] - shiftBase) + 524288)) break;
      const cand = queryFirstLE(t, 1, 0, sz - 1, cur, qr, shiftBase - lLength);
      const rtCand = rt
        ? queryFirstLE(rt, 1, 0, sz - 1, cur, Math.min(qr, cand === -1 ? qr : cand - 1), shiftBase - 1)
        : -1;
      if (rtCand !== -1) {
        if (canMemo && ++skips > 16) {
          const delta = p[rtCand + 1] + runs.rl[rtCand] - shiftBase;
          const key = delta >= -524288 && delta < 524288 ? rtCand * 1048576 + delta + 524288 : -1;
          if (key >= 0) {
            if (memo?.has(key)) break;
            (failedTrail ??= []).push(key);
          }
        }
        skippedRightCTotal += runs.rl[rtCand];
        shiftBase -= runs.rl[rtCand];
        cur = rtCand + 1;
        continue;
      }
      matchIdx = cand;
      break;
    }
  }
  if (matchIdx === -1 && failedTrail) {
    const dest = mod.memo ??= new Set<number>();
    for (let i = 0; i < failedTrail.length; i++) dest.add(failedTrail[i]);
  }

  let rLen: number;
  let absRStart: number;
  let matchStartPos: number;
  let finalDelimTotal: number;
  let prevDelimTotal: number;
  let midEndRun: number;

  if (matchIdx !== -1) {
    rLen = runs.rl[matchIdx];
    absRStart = runs.rs[matchIdx];
    matchStartPos = runs.ms[matchIdx];
    finalDelimTotal = lLength + (p[matchIdx + 1] - shiftBase);
    prevDelimTotal = finalDelimTotal + rLen;
    midEndRun = matchIdx;
  } else if (clippedTail && clippedTail.rk >= 2 && cStopIdx >= endRun) {
    const tailLen = clippedTail.len;
    const tailIsCRun = runMod !== 0 && ((runMod + tailLen) % 3 === 0);
    prevDelimTotal = lLength + (p[endRun] - shiftBase);
    finalDelimTotal = prevDelimTotal - tailLen;
    if (finalDelimTotal > 0 || (tailIsCRun && (clippedTail.rk === 3 || (openerCanClose && tailLen > prevDelimTotal - lLength)))) {
      return -1;
    }
    rLen = tailLen;
    absRStart = clippedTail.start;
    matchStartPos = clippedTail.pre;
    midEndRun = endRun;
  } else {
    return -1;
  }

  const firstOtherPos = frame.root.indexOf(delim === '*' ? '_' : '*', absSrcStart + lLength);
  const firstBothC = bc.length > 0 ? lowerBound(bc, bc.length, startRun) : INF;
  const hasBothCBefore = firstBothC < bc.length && bc[firstBothC] < midEndRun;
  let midDelimTotal = initMidDelimTotal + skippedRightCTotal;
  let midOpenTotal = initMidOpenTotal;
  let midOpenLen = initMidOpenLength;

  if (initMidOpenTotal > 0 || initMidDelimTotal > 0 || (hasBothCBefore && (finalDelimTotal < 0 || firstOtherPos === -1 || firstOtherPos >= matchStartPos))) {
    if (!evaluateMidState(
      runs, mod, startRun, midEndRun, p[startRun] - (initDelimTotal - lLength),
      lLength, pedantic, firstOtherPos, initMidDelimTotal, initMidOpenTotal, initMidOpenLength,
    )) {
      return -1;
    }
    midDelimTotal = midOut0;
    midOpenTotal = midOut1;
    midOpenLen = midOut2;
  }

  if (canCloseMid(rLen, midOpenTotal, midOpenLen, firstOtherPos, matchStartPos) && prevDelimTotal <= rLen) {
    return -1;
  }
  fastEmStrongRLen = Math.min(rLen, rLen + finalDelimTotal + midDelimTotal);
  return absRStart - absSrcStart + fastEmStrongRLen;
}

export function findDelMatchFast(
  tokenizer: object,
  maskedSrc: string,
  endReg: RegExp,
  windowStartRel: number,
  srcStartRel: number,
  lLength: number,
  initDelimTotal: number,
  onlyIfBuilt: boolean,
): number {
  if (lLength !== 1 && lLength !== 2) return -1;
  const ctx = getFrameOrBail(tokenizer, maskedSrc, endReg, null, onlyIfBuilt);
  if (!ctx) return -2;
  const { frame, owns } = ctx;
  const absSpanStart = owns ? 0 : frame.s0;
  const absSpanEnd = owns ? maskedSrc.length : frame.s1;
  const absSrcStart = absSpanStart + srcStartRel;
  const absWindowStart = absSpanStart + windowStartRel;

  if (!frame.del || frame.del.endReg !== endReg) {
    frame.del = buildRunList(frame.root, endReg, '');
  }
  const runs = frame.del;
  const M = runs.cnt;
  const startRun = lowerBound(runs.rs, M, absWindowStart + 1);
  const clippedTail = absSpanEnd < frame.root.length
    ? resolveClippedTail(frame.root, endReg, '~', absWindowStart, absSpanEnd)
    : null;
  const endRun = lowerBound(runs.rs, M, clippedTail ? clippedTail.start : absSpanEnd);

  const { p, t, sz } = getDelModData(runs, lLength);
  const shiftBase = p[startRun] - (initDelimTotal - lLength);
  const matchIdx = startRun <= endRun - 1
    ? queryFirstLE(t, 1, 0, sz - 1, startRun, endRun - 1, shiftBase - lLength)
    : -1;
  if (matchIdx !== -1) {
    const rLength = Math.min(lLength, lLength + lLength + (p[matchIdx + 1] - shiftBase));
    return runs.rs[matchIdx] - absSrcStart + rLength;
  }
  if (clippedTail && clippedTail.rk >= 2 && clippedTail.len === lLength) {
    const finalDelimTotal = lLength + (p[endRun] - shiftBase) - clippedTail.len;
    if (finalDelimTotal <= 0) {
      return clippedTail.start - absSrcStart + lLength;
    }
  }
  return -1;
}

export function resolveChildEmails(
  rootSrc: string,
  childStart: number,
  childEnd: number,
  bareReg: RegExp,
): IterableIterator<RegExpExecArray> | undefined {
  let out: RegExpExecArray[] | undefined;
  let scanAt = rootSrc.indexOf('@', childStart);
  while (scanAt !== -1 && scanAt < childEnd) {
    let p = scanAt - 1;
    while (p >= childStart) {
      const c = rootSrc.charCodeAt(p);
      if (isAsciiAlphanumeric(c) || c === 46 || c === 95 || c === 43 || c === 45) p--;
      else break;
    }
    if (p < scanAt - 1) {
      let d = scanAt + 1;
      while (d < childEnd) {
        const c = rootSrc.charCodeAt(d);
        if (isAsciiAlphanumeric(c) || c === 45 || c === 95 || c === 46) d++;
        else break;
      }
      const winStart = p < childStart ? childStart : p;
      bareReg.lastIndex = 0;
      const cm = bareReg.exec(rootSrc.slice(winStart, d));
      bareReg.lastIndex = 0;
      if (cm) {
        const fake = [''.padEnd(cm[0].length, 'a'), ''.padEnd(cm[1].length, 'a')] as unknown as RegExpExecArray;
        fake.index = winStart + cm.index - childStart;
        (out ??= []).push(fake);
      }
    }
    scanAt = rootSrc.indexOf('@', scanAt + 1);
  }
  return out?.values();
}

export function beginEmStrongDelCloserScan(tokenizer: object, maskedSrc: string, enableDefer = false): void {
  const frame = scanLastPossibleEmStrongDelClosers(maskedSrc);
  if (enableDefer) {
    frame.fast = true;
    activeFastPasses++;
  }
  const stack = emStrongDelCloserHintStacks.get(tokenizer);
  if (stack) stack.push(frame);
  else emStrongDelCloserHintStacks.set(tokenizer, [frame]);
}

export function setActiveInlineSpan(tokenizer: object, span: string, s0: number, s1: number): void {
  const frame = emStrongDelCloserHintStacks.get(tokenizer)?.at(-1);
  if (!frame) return;
  frame.span = span;
  frame.s0 = s0;
  frame.s1 = s1;
}

export function deferOrInlineTokens(tokenizer: { lexer: { inlineTokens: (src: string, tokens?: Token[]) => Token[] } }, text: string): Token[] {
  if (activeFastPasses === 0) return tokenizer.lexer.inlineTokens(text);
  const frame = emStrongDelCloserHintStacks.get(tokenizer)?.at(-1);
  if (frame?.fast) {
    const tokens: Token[] = [];
    frame.pending = tokens;
    return tokens;
  }
  return tokenizer.lexer.inlineTokens(text);
}

export function takePendingChildTokens(tokenizer: object): Token[] | undefined {
  if (activeFastPasses === 0) return undefined;
  const frame = emStrongDelCloserHintStacks.get(tokenizer)?.at(-1);
  const pending = frame?.pending;
  if (pending) frame!.pending = undefined;
  return pending;
}

export function endEmStrongDelCloserScan(tokenizer: object): void {
  const stack = emStrongDelCloserHintStacks.get(tokenizer);
  if (!stack) return;
  const popped = stack.pop();
  if (popped?.fast) activeFastPasses--;
  if (stack.length === 0) emStrongDelCloserHintStacks.delete(tokenizer);
}

function cachedLastSpanCloser(frame: HintFrame, delim: '*' | '_' | '~'): number {
  frame.idx ??= buildCloserRunIndex(frame.root);
  const starts = frame.idx.s[delim];
  const i = lowerBound(starts, starts.length, frame.s1) - 1;
  return i < 0 || starts[i] <= frame.s0 ? -1 : starts[i] - frame.s0;
}

function cachedLastPossibleCloserIndex(tokenizer: object, maskedSrc: string, delim: '*' | '_' | '~'): number {
  const frame = emStrongDelCloserHintStacks.get(tokenizer)?.at(-1);
  if (frame && frame.span === maskedSrc) {
    return frame.s0 === 0 && frame.s1 === frame.root.length
      ? (delim === '~' ? frame.lastDel : frame.lastEm[delim])
      : cachedLastSpanCloser(frame, delim);
  }
  const scanned = scanLastPossibleEmStrongDelClosers(maskedSrc);
  return delim === '~' ? scanned.lastDel : scanned.lastEm[delim];
}

export function cachedLastPossibleEmStrongCloserIndex(tokenizer: object, maskedSrc: string, delim: '*' | '_'): number {
  return cachedLastPossibleCloserIndex(tokenizer, maskedSrc, delim);
}

export function cachedCloseableEmStrongCharsAfter(tokenizer: object, maskedSrc: string, delim: '*' | '_', index: number): number {
  const frame = emStrongDelCloserHintStacks.get(tokenizer)?.at(-1);
  let idxObj: CloserRunIndex;
  let absIndex = index;
  let absEnd = maskedSrc.length;
  const activeSpan = Boolean(frame && frame.span === maskedSrc);
  if (activeSpan && frame) {
    frame.idx ??= buildCloserRunIndex(frame.root);
    idxObj = frame.idx;
    absIndex = frame.s0 + index;
    absEnd = frame.s1;
  } else {
    idxObj = buildCloserRunIndex(maskedSrc);
  }
  const starts = idxObj.s[delim];
  const suffix = idxObj.c[delim];
  const lo = lowerBound(starts, starts.length, absIndex);
  if (lo >= starts.length || starts[lo] >= absEnd) return 0;
  let total = suffix[lo];
  if (activeSpan && absEnd < frame!.root.length) {
    const hi = lowerBound(starts, starts.length, absEnd);
    if (hi < starts.length) total -= suffix[hi];
  }
  return total;
}

export function cachedLastPossibleDelCloserIndex(tokenizer: object, maskedSrc: string): number {
  return cachedLastPossibleCloserIndex(tokenizer, maskedSrc, '~');
}

export function expandTabs(line: string, indent = 0) {
  let col = indent;
  let expanded = '';
  for (const char of line) {
    if (char === '\t') {
      const added = 4 - (col % 4);
      expanded += ' '.repeat(added);
      col += added;
    } else {
      expanded += char;
      col++;
    }
  }

  return expanded;
}

export function closesFence(line: string, fence: string, rules: typeof other) {
  const close = rules.blockquoteFenceClose.exec(line)?.[1];
  return close && close[0] === fence[0] && close.length >= fence.length;
}

/**
 * Expand tabs in quote markers and indentation in place, counting columns
 * from the start of the source line. Leave fenced code content intact.
 * Stop at the first list item, whose tokenizer handles its own indentation.
 */
export function expandBlockquoteTabs(lines: string[]) {
  let fence = '';
  let fenceDepth = 0;
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n];
    let prefix = '';
    let depth = 0;
    let start = 0;
    let col = 0;
    let content = 0;
    let i = 0;
    // Read marker indentation up to the first possible code column.
    for (; i < line.length && col < content + 4; i++) {
      if (line[i] === ' ' || line[i] === '\t') {
        col += line[i] === ' ' ? 1 : 4 - col % 4;
      } else if (line[i] === '>' && (!fence || depth < fenceDepth)) {
        prefix += ' '.repeat(col - prefix.length) + '>';
        col++;
        depth++;
        start = i + 1;
        content = col + Number(line[start] === ' ' || line[start] === '\t');
      } else {
        break;
      }
    }
    if (depth !== fenceDepth) fence = '';
    const expanded = depth ? prefix + ' '.repeat(col - prefix.length) + line.slice(i) : line;
    const text = expanded.slice(content);
    if (fence) {
      if (!closesFence(text, fence, other)) {
        // A tab straddling the optional space after '>' leaves spaces in
        // the code. Preserve all other tabs inside the fence verbatim.
        if (line[start] === '\t' && prefix.length % 4 !== 3) {
          prefix += ' '.repeat(4 - prefix.length % 4);
          start++;
        }
        lines[n] = prefix + line.slice(start);
        continue;
      }
      fence = '';
    } else {
      if (other.blockquoteListItemStart.test(text)) break;
      fence = other.blockquoteFenceOpen.exec(text)?.[1] ?? '';
      fenceDepth = depth;
    }
    lines[n] = expanded;
  }
}
