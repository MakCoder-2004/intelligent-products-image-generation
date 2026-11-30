# Codex CLI jewelry live check

**30 November 2026.** The owner authorized and joined the local evaluation. Ten products covered all eight categories. Seven reference photos were analyzed, and the planner used six of them. I used an evaluation palette of neutral `#E9DED3`, secondary `#805746` and accent `#6B293F`. Native Windows Codex CLI 0.171.0 ran one call at a time through the app's planner, generation worker, QC and spend ledger. Image generation used `gpt-image-2` and vision used `gpt-6.1-terra`.

## First outputs

Five of ten were usable as first drafts after comparing each image to its source and reference. Four missed the requested color on one or more surfaces. One bracelet lost the open spacing of its rectangular chain links. The successful drafts preserved the visible product identity and matched the main reference pose and framing. Fine stone counts, hidden settings and closures still require human judgment. The owner's first review was positive.

| Product | First image | First QC | Tuned retry |
|---|---:|---|---|
| Ring | 78.7 s | Pass | — |
| Anklet | 72.7 s | Neutral color drift | 63.8 s · prop and background color drift |
| Chain bracelet 1 | 76.6 s | Pass | — |
| Chain bracelet 2 | 71.7 s | Dense replacement links | 83.1 s · denser links persisted |
| Hand chain | 64.5 s | Neutral color drift | 82.9 s · pass, exact shade uncertain |
| Bangle 1 | 76.9 s | Pass | — |
| Bangle 2 | 74.4 s | Pass | — |
| Necklace | 72.4 s | Neutral color drift | 67.3 s · link spacing and palette drift |
| Natural-stone necklace | 76.9 s | Backdrop and wood color drift | 69.7 s · link spacing and palette drift |
| Brooch | 74.2 s | Pass | — |

All 10 product analyses, 7 reference recipes and 20 QC responses met the existing JSON contracts. Nine category suggestions agreed with the confirmed labels. The natural-stone necklace required a correction from the general necklace category. I adjusted the hand-chain and brooch recipes to describe the compatible staging visible in their references.

## Changes and retry

The tuned prompt emphasized visible link spacing, openings, charm order and connectors, with room in the frame to see those details. It also emphasized the supplied hex as the visible base color for eligible surfaces while retaining natural shading. The rules add a curved-prop shot for anklets, a single-piece wrist shot for bangles, and a hanging prop or bust shot for natural-stone necklaces. These additions let the planner use compatible staging found in the reference recipes.

The original batch's automatic QC regeneration recovered the hand chain and anklet, bringing that batch to seven passes. The tuned batch retried each of the five first-pass failures once and recovered the hand chain. The bracelet and necklaces still showed link geometry drift, and three tuned outputs missed the brand palette. Both batches were checked in Arabic and English in the Review grid.

The owner preferred the first-generation images. The original prompt remains the app default. The evaluation command's retry phase retains the tuned profile to reproduce the experiment.

The ledger recorded 57 Codex operations: 10 product analyses, 7 recipe extractions, 20 image generations and 20 QC calls. The API cost estimate was $0. ChatGPT subscription usage had no dollar amount in the ledger.

[Brooch comparison](evidence/94/brooch.jpg) · [Hand chain comparison](evidence/94/hand-chain.jpg) · [Chain bracelet comparison](evidence/94/chain-bracelet-2.jpg)
