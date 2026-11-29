// Rubik's Cube solver for make.fun's "Build the best Rubik's Cube solver" bounty.
// A two-phase solver (Kociemba's algorithm), written from scratch: it reads each
// /input/<id>/cube.txt (a 54-letter facelet string, Kociemba's order) and writes
// /output/<id>/solution.txt with a short move string in the half-turn metric.
// Deterministic by design: the search is cut off by a fixed node budget, never by
// the wall clock, so two runs on the same set write the same bytes.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';

// ---------------------------------------------------------------------------
// Cubie model. The six quarter turns as cubie permutations and orientation
// changes (the competition's subject definition: faces U R F D L B; corners
// URF UFL ULB UBR DFR DLF DBL DRB; edges UR UF UL UB DR DF DL DB FR FL BL BR).
// A state is { cp, co, ep, eo }: cp[i] is the corner piece at position i,
// co[i] its twist, ep[i] the edge piece at position i, eo[i] its flip.
// Applying a move m: newCp[to] = cp[m.cp[to]], newCo[to] = (co[m.cp[to]] +
// m.co[to]) % 3, and the same for the edges mod 2.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// The 18 moves: move m = face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
function composeMove(face, power) {
  let cp = [0, 1, 2, 3, 4, 5, 6, 7];
  let co = [0, 0, 0, 0, 0, 0, 0, 0];
  let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  let eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const b = BASIC[face];
  for (let k = 0; k <= power; k++) {
    const ncp = new Array(8);
    const nco = new Array(8);
    const nep = new Array(12);
    const neo = new Array(12);
    for (let to = 0; to < 8; to++) { ncp[to] = cp[b.cp[to]]; nco[to] = (co[b.cp[to]] + b.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { nep[to] = ep[b.ep[to]]; neo[to] = (eo[b.ep[to]] + b.eo[to]) % 2; }
    cp = ncp; co = nco; ep = nep; eo = neo;
  }
  return { cp, co, ep, eo };
}
const MOVES = [];
for (let f = 0; f < 6; f++) for (let p = 0; p < 3; p++) MOVES.push(composeMove(f, p));
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Phase 2 uses only U, D, U2, D2, R2, L2, F2, B2 (moves that keep every edge
// in its own slice: the four UD-slice edges FR FL BL BR never leave the slice).
const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
// Phase 1 tries the faces that change twist, flip and slice (R F L B) before
// U and D, whose turns leave all three phase-1 coordinates untouched.
const P1ORDER = [3, 4, 5, 6, 7, 8, 12, 13, 14, 15, 16, 17, 0, 1, 2, 9, 10, 11];
const P2FACE = [0, 0, 0, 3, 3, 3, 1, 4, 2, 5];

// Facelet tables (Kociemba's order: faces U R F D L B, nine facelets each).
const CORNER_FACELET = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_FACELET = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Parse a 54-letter facelet string into cubie form, or null when it names no cube.
function parseFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// Apply a move list to a cubie state, returning a fresh state.
function applyMoves(state, moves, len) {
  const cp = state.cp.slice();
  const co = state.co.slice();
  const ep = state.ep.slice();
  const eo = state.eo.slice();
  for (let k = 0; k < len; k++) {
    const mv = MOVES[moves[k]];
    const ncp = new Array(8);
    const nco = new Array(8);
    const nep = new Array(12);
    const neo = new Array(12);
    for (let to = 0; to < 8; to++) { ncp[to] = cp[mv.cp[to]]; nco[to] = (co[mv.cp[to]] + mv.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { nep[to] = ep[mv.ep[to]]; neo[to] = (eo[mv.ep[to]] + mv.eo[to]) % 2; }
    for (let i = 0; i < 8; i++) { cp[i] = ncp[i]; co[i] = nco[i]; }
    for (let i = 0; i < 12; i++) { ep[i] = nep[i]; eo[i] = neo[i]; }
  }
  return { cp, co, ep, eo };
}

// ---------------------------------------------------------------------------
// Coordinates. Phase 1: corner twist (3^7 = 2187), edge flip (2^11 = 2048),
// UD-slice edges (C(12,4) = 495). Phase 2: corner permutation (8! = 40320),
// the eight non-slice edges' permutation (8! = 40320), slice-edge permutation
// (4! = 24). The solved state is 0 in every coordinate.
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];
function binom(n, k) {
  if (k < 0 || k > n) return 0;
  return FACT[n] / (FACT[k] * FACT[n - k]);
}
function permIndex(p) {
  const n = p.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function permToArray(idx, n, out) {
  const used = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    let c = (idx / f) | 0;
    idx -= c * f;
    let k = -1;
    for (let j = 0; j < n; j++) {
      if (!used[j]) { if (c === 0) { k = j; break; } c--; }
    }
    used[k] = 1;
    out[i] = k;
  }
  return out;
}
function twistIndex(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
function twistToCo(t, out) {
  let sum = 0;
  for (let i = 6; i >= 0; i--) { out[i] = t % 3; sum += out[i]; t = (t / 3) | 0; }
  out[7] = (3 - (sum % 3)) % 3;
  return out;
}
function flipIndex(eo) {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}
function flipToEo(f, out) {
  let sum = 0;
  for (let i = 10; i >= 0; i--) { out[i] = f & 1; sum += out[i]; f >>= 1; }
  out[11] = sum % 2;
  return out;
}
function sliceIndex(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return 494 - (binom(pos[0], 1) + binom(pos[1], 2) + binom(pos[2], 3) + binom(pos[3], 4));
}
function sliceToEp(idx, out) {
  let comb = 494 - idx;
  const pos = [0, 0, 0, 0];
  for (let k = 4; k >= 1; k--) {
    let s = k - 1;
    while (binom(s + 1, k) <= comb) s++;
    pos[k - 1] = s;
    comb -= binom(s, k);
  }
  const posSet = new Set(pos);
  let r = 0;
  for (let i = 0; i < 12; i++) {
    if (posSet.has(i)) out[i] = 8 + pos.indexOf(i);
    else out[i] = r++;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Move tables: the next coordinate after each move, built once at startup.
let twistMove;
let flipMove;
let sliceMove;
let cpMove2;
let ep8Move2;
let s2Move2;
function buildMoveTables() {
  twistMove = new Uint16Array(2187 * 18);
  flipMove = new Uint16Array(2048 * 18);
  sliceMove = new Uint16Array(495 * 18);
  const co = new Array(8);
  const nco = new Array(8);
  const eo = new Array(12);
  const neo = new Array(12);
  const ep = new Array(12);
  const nep = new Array(12);
  for (let m = 0; m < 18; m++) {
    const mv = MOVES[m];
    for (let t = 0; t < 2187; t++) {
      twistToCo(t, co);
      for (let to = 0; to < 8; to++) nco[to] = (co[mv.cp[to]] + mv.co[to]) % 3;
      twistMove[t * 18 + m] = twistIndex(nco);
    }
    for (let f = 0; f < 2048; f++) {
      flipToEo(f, eo);
      for (let to = 0; to < 12; to++) neo[to] = (eo[mv.ep[to]] + mv.eo[to]) % 2;
      flipMove[f * 18 + m] = flipIndex(neo);
    }
    for (let s = 0; s < 495; s++) {
      sliceToEp(s, ep);
      for (let to = 0; to < 12; to++) nep[to] = ep[mv.ep[to]];
      sliceMove[s * 18 + m] = sliceIndex(nep);
    }
  }
  cpMove2 = new Uint16Array(40320 * 10);
  ep8Move2 = new Uint16Array(40320 * 10);
  s2Move2 = new Uint8Array(24 * 10);
  const cp = new Array(8);
  const ncp = new Array(8);
  const ep8 = new Array(8);
  const nep8 = new Array(8);
  const s2 = new Array(4);
  const ns2 = new Array(4);
  for (let mi = 0; mi < 10; mi++) {
    const mv = MOVES[P2MOVES[mi]];
    for (let c = 0; c < 40320; c++) {
      permToArray(c, 8, cp);
      for (let to = 0; to < 8; to++) ncp[to] = cp[mv.cp[to]];
      cpMove2[c * 10 + mi] = permIndex(ncp);
    }
    for (let e = 0; e < 40320; e++) {
      permToArray(e, 8, ep8);
      for (let to = 0; to < 8; to++) nep8[to] = ep8[mv.ep[to]];
      ep8Move2[e * 10 + mi] = permIndex(nep8);
    }
    for (let s = 0; s < 24; s++) {
      permToArray(s, 4, s2);
      for (let to = 0; to < 4; to++) ns2[to] = s2[mv.ep[8 + to] - 8];
      s2Move2[s * 10 + mi] = permIndex(ns2);
    }
  }
}

// ---------------------------------------------------------------------------
// Pruning tables: the exact distance to solved in each coordinate, by
// breadth-first search from 0. Each is a valid lower bound on the moves left.
let twistPrune;
let flipPrune;
let slicePrune;
// Combined (twist, flip) pruning table: index = twist*2048 + flip.
// Its diameter (9) is far stronger than twist (6) or flip (7) alone, and it
// is what makes the phase-1 search reach its goal instead of wandering.
let twistFlipPrune;
let cpPrune;
let ep8Prune;
let s2Prune;
function buildPrune(moveTable, size, nMoves) {
  const prune = new Int8Array(size).fill(-1);
  prune[0] = 0;
  const queue = [0];
  let head = 0;
  let depth = 0;
  while (head < queue.length) {
    const levelEnd = queue.length;
    depth++;
    for (; head < levelEnd; head++) {
      const s = queue[head];
      const base = s * nMoves;
      for (let m = 0; m < nMoves; m++) {
        const ns = moveTable[base + m];
        if (prune[ns] < 0) { prune[ns] = depth; queue.push(ns); }
      }
    }
  }
  return prune;
}
function buildTwistFlipTable() {
  const N = 2187 * 2048;
  twistFlipPrune = new Uint8Array(N).fill(255);
  const q = new Int32Array(N);
  twistFlipPrune[0] = 0;
  let qh = 0, qt = 0;
  q[qt++] = 0;
  while (qh < qt) {
    const s = q[qh++];
    const d = twistFlipPrune[s];
    const tw = (s / 2048) | 0, fl = s % 2048;
    for (let m = 0; m < 18; m++) {
      const ns = twistMove[tw * 18 + m] * 2048 + flipMove[fl * 18 + m];
      if (twistFlipPrune[ns] === 255) { twistFlipPrune[ns] = d + 1; q[qt++] = ns; }
    }
  }
}

function buildPruningTables() {
  twistPrune = buildPrune(twistMove, 2187, 18);
  flipPrune = buildPrune(flipMove, 2048, 18);
  slicePrune = buildPrune(sliceMove, 495, 18);
  cpPrune = buildPrune(cpMove2, 40320, 10);
  ep8Prune = buildPrune(ep8Move2, 40320, 10);
  s2Prune = buildPrune(s2Move2, 24, 10);
}

// ---------------------------------------------------------------------------
// Search. Branch and bound over the two-phase structure: phase 1 (all 18
// moves) until twist, flip and slice are solved, then phase 2 (the 10
// slice-preserving moves) until the whole cube is solved. Whenever a
// complete solution shorter than the best so far is found, the bound tightens
// and the search keeps going for an even shorter one, until the node budget
// runs out. A move never repeats the face of the move before it, and after
// U, R or F the opposite face is skipped (U D and D U reach the same cube,
// so one order is enough). The node counter is the only budget: no clock is
// ever read, so two runs on the same set write the same bytes.
let nodes = 0;
let nodeLimit = 0;
let aborted = false;
// A single phase-2 attempt gets its own small budget: a completion that
// exists is usually found quickly, and a hopeless one must not eat the
// whole search. When it runs out, the phase-1 search moves on.
let dfs2Nodes = 0;
let dfs2Limit = 0;
let dfs2Cut = false;
const path1 = new Int8Array(13);
const path2 = new Int8Array(19);
let bestLen = 99;
let bestMoves = null;
let startCube = null;
// Current phase-1 depth limit for the IDA* loop.
let limitL = 12;
// Phase-1 heuristic: the combined (twist, flip) distance, or the slice
// distance, whichever is larger.
function h1(tw, fl, sl) {
  const tf = twistFlipPrune[tw * 2048 + fl];
  const s = slicePrune[sl];
  return tf > s ? tf : s;
}

// Never repeat a face, and never follow U/R/F with its opposite (D/L/B):
// opposite faces commute, so only one of the two orders is ever tried.
// The reverse order (D then U, L then R, B then F) stays allowed —
// blocking both directions would prune real solutions.
function faceBlocked(lastFace, face) {
  if (face === lastFace) return true;
  if (lastFace === 0 && face === 3) return true;
  if (lastFace === 1 && face === 4) return true;
  if (lastFace === 2 && face === 5) return true;
  return false;
}

function dfs2(cp, ep8, s2, depth, lastFace, d1) {
  nodes++;
  dfs2Nodes++;
  if (dfs2Nodes > dfs2Limit) { dfs2Cut = true; return; }
  if ((nodes & 1023) === 0 && (nodes > nodeLimit || aborted)) { aborted = true; return; }
  const h = Math.max(cpPrune[cp], ep8Prune[ep8], s2Prune[s2]);
  const lim = bestLen - 1 - d1;
  if (depth + h > lim) return;
  if (cp === 0 && ep8 === 0 && s2 === 0) {
    const total = d1 + depth;
    if (total < bestLen) {
      bestLen = total;
      bestMoves = [...path1.subarray(0, d1), ...path2.subarray(0, depth)];
    }
    return;
  }
  if (depth >= lim) return;
  for (let mi = 0; mi < 10; mi++) {
    const m = P2MOVES[mi];
    const face = P2FACE[mi];
    if (lastFace >= 0 && faceBlocked(lastFace, face)) continue;
    path2[depth] = m;
    dfs2(cpMove2[cp * 10 + mi], ep8Move2[ep8 * 10 + mi], s2Move2[s2 * 10 + mi], depth + 1, face, d1);
    if (aborted || dfs2Cut) return;
  }
}

function phase2Coords(d1) {
  const st = applyMoves(startCube, path1, d1);
  return { cp: permIndex(st.cp), ep8: permIndex(st.ep.slice(0, 8)), s2: permIndex(st.ep.slice(8, 12).map(v => v - 8)) };
}

// Phase-1 depth-first search under the current IDA* limit. The limit
// tightens the pruning (depth + h > limitL) so the tree stays small; the
// outer loop raises it one step at a time.
function dfs1(twist, flip, slice, depth, lastFace) {
  nodes++;
  if ((nodes & 1023) === 0 && (nodes > nodeLimit || aborted)) { aborted = true; return; }
  const h = h1(twist, flip, slice);
  if (depth + h > limitL) return;
  if (depth + h >= bestLen) return;
  if (twist === 0 && flip === 0 && slice === 0) {
    const c = phase2Coords(depth);
    dfs2Nodes = 0;
    dfs2Limit = 40000;
    dfs2Cut = false;
    dfs2(c.cp, c.ep8, c.s2, 0, -1, depth);
    return;
  }
  if (depth >= limitL) return;
  for (let mi = 0; mi < 18; mi++) {
    const m = P1ORDER[mi];
    const face = (m / 3) | 0;
    if (lastFace >= 0 && faceBlocked(lastFace, face)) continue;
    path1[depth] = m;
    dfs1(twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m], depth + 1, face);
    if (aborted) return;
  }
}

// IDA* over the phase-1 depth: try limits from the heuristic up to 11.
// Phase-1 solutions longer than 11 exist, but their tree is ~10x the size
// of all shorter limits combined and only ever buys 1-2 moves. 11 keeps
// the whole set inside a few seconds on one CPU while still finding
// 16-22 move solutions.
function searchBest(cube, maxTotal, budget) {
  nodes = 0;
  nodeLimit = budget;
  aborted = false;
  bestLen = maxTotal + 1;
  bestMoves = null;
  startCube = cube;
  const tw = twistIndex(cube.co), fl = flipIndex(cube.eo), sl = sliceIndex(cube.ep);
  const h0 = h1(tw, fl, sl);
  for (let L = h0; L <= 11; L++) {
    limitL = L;
    dfs1(tw, fl, sl, 0, -1);
    if (aborted) break;
  }
  if (bestMoves === null) {
    // A few cubes have phase-1 distance 12, past the loop above. One
    // depth-12 pass, work-budgeted, finds them: the first solution there
    // appears within a few million nodes, so a 20M cap is ample and the
    // pass costs well under a second. It runs only for unsolved cubes.
    nodes = 0;
    nodeLimit = 20000000;
    aborted = false;
    limitL = 12;
    dfs1(tw, fl, sl, 0, -1);
  }
  return bestMoves;
}

const NODES_PER_CUBE = 30000000;
function solveCube(cube) {
  if (cube.cp.every((v, i) => v === i) && cube.co.every((v) => v === 0) &&
      cube.ep.every((v, i) => v === i) && cube.eo.every((v) => v === 0)) return [];
  return searchBest(cube, 22, NODES_PER_CUBE);
}

// ---------------------------------------------------------------------------
// Main: answer every instance in /input (or $MAKEFUN_INPUT_DIR) into /output.
function main() {
  buildMoveTables();
  buildPruningTables();
  buildTwistFlipTable();
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    let text = '';
    try {
      const cube = parseFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
      if (cube !== null) {
        const moves = solveCube(cube);
        if (moves !== null) text = moves.map(moveName).join(' ');
      }
    } catch (e) {
      text = '';
    }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), text + '\n', 'utf8');
  }
}

main();
