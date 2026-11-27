# PNG Squeeze — smallest lossless PNG encoder

[![make.fun](https://make.fun/badge/png-squeeze-01-run-20261127.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127)
[![rank](https://make.fun/badge/png-squeeze-01-run-20261127/quintana111/png-squeeze-01-run-20261127/rank.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127)
[![reward](https://make.fun/badge/png-squeeze-01-run-20261127/quintana111/png-squeeze-01-run-20261127/reward.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127)

Lossless PNG re-encoder for the [make.fun](https://make.fun/bounty/png-squeeze-01-run-20261127) bounty
"Squeeze screenshots into the smallest PNG, 27 November 2026" — one program answers
all 8 instances (1280×720 RGBA screenshots) in a single run, pixel-exact, in as few
bytes as it can.

## How it works

1. Decode the stored input PNG to RGBA.
2. Screen the exact forms the image can take: palette (colour type 3, by count and
   by luminance) when it holds at most 256 colours; grey (0) / grey+alpha (4) when
   every pixel is grey; RGB (2) / RGBA (6) otherwise; a single fully transparent
   value keyed by tRNS instead of an alpha channel when possible.
3. Screen the PNG filters per form: fixed 0/1/2/4, minimum-sum, fewest-distinct-pairs,
   and brute force (each row's five filters weighed by zlib after the previous 32 KiB).
4. Write the winner with the smallest of several level-9 zlib streams: plain, and
   sync-flush block splits (fresh Huffman tables per band of 60/90/120 rows, default
   and filtered strategy). Two runs write the same bytes.

No dependencies, no network, Node builtins only. Run:

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Results (practice set, kit scorer)

- **711,302 / 1,000,000** vs house baseline (fixed-paeth 1.0.0) 420,399
- 8/8 instances exact, ~34 s for the set (limit 60 s)
