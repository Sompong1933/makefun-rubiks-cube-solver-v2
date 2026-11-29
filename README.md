# makefun-rubiks-cube-solver

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Sompong1933/makefun-rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/Sompong1933/makefun-rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A Rubik's Cube solver written from scratch for make.fun's "Build the best Rubik's Cube solver" bounty ($175 in USDC). It reads ten scrambled cubes and writes a valid solution for each — no libraries, no network, no clock: a from-scratch Kociemba two-phase search, deterministic by construction.

## How it works

`main.ts` is a single self-contained program (plain JavaScript in a `.ts` file, so Node 22 runs it with type stripping and nothing to compile):

- **Cubie model** — corners and edges with orientations, built from the Kociemba facelet order (U, R, F, D, L, B).
- **Two-phase search** — phase 1 drives twist, flip and slice to zero (the G1 subgroup); phase 2 finishes with only quarter/half turns of U, D and half turns of R, F, L, B.
- **Pruning tables built at startup** — twist (2,187), flip (2,048), slice (495), plus a combined twist+flip table (4,478,976 states, diameter 9) that is the key to a tight phase-1 bound, and the phase-2 tables (corner permutation 40,320, edge permutation 40,320, slice permutation 24).
- **IDA\* over the phase-1 depth** (limits up to 11, with a work-budgeted depth-12 pass only for the few cubes whose phase-1 distance is 12), branch-and-bound on total length, and a per-attempt budget for phase-2 so a hopeless completion never eats the search.
- **Deterministic** — the search budget is counted in nodes, never in wall-clock time, so two runs write byte-identical outputs.

## Results (practice set)

| cube | scramble | par | solution | points |
|------|----------|-----|----------|--------|
| i001 | 16 | 14 | 16 | 813 |
| i002 | 17 | 15 | 21 | 608 |
| i003 | 16 | 14 | 22 | 524 |
| i004 | 16 | 14 | 21 | 556 |
| i005 | 18 | 16 | 19 | 767 |
| i006 | 16 | 14 | 20 | 592 |
| i007 | 16 | 14 | 21 | 556 |
| i008 | 17 | 15 | 19 | 699 |
| i009 | 18 | 16 | 22 | 623 |
| i010 | 17 | 15 | 21 | 608 |

Practice score **634,600** (mean 634.6 per cube), against the house baseline's 564,967 — about 12% better, and every cube solved. The whole set runs in ~5 seconds on one CPU, far inside the 60-second limit. Short scrambles solve optimally (a 1-move scramble returns the single inverse move).

## Run it

```sh
node main.ts
```

Reads `/input/<id>/cube.txt` and writes `/output/<id>/solution.txt` (override with `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR`). Each solution is one line of moves (`U R2 F'` …), UTF-8, well under the 1,024-byte limit.
