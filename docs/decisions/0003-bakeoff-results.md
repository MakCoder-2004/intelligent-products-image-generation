# 0003 — Image bake-off: preregistered protocol and scorecard

- Issue: [#9](https://github.com/MakCoder-2004/intelligent-products-image-generation/issues/9), M0 [#1](https://github.com/MakCoder-2004/intelligent-products-image-generation/issues/1)
- Status: **Offline preparation only; evaluation not run; #9 remains open.** Local product images have been received for provisional offline intake. No frozen, rights-confirmed/labeled evaluation set, measured results, side-by-side evidence or provider recommendation exists yet.
- Baselines: [ADR 0001](0001-openai-access.md) and [ADR 0002](0002-codex-cli-provider.md). #8 is closed; its sample is not this dataset, its approvals are consumed, and its deployment restrictions still apply. The illustrative $100 is not verified funding. No provider/account access or publication is authorized here.

## 1. Operator handoff and gates

1. The owner supplies licensed real inputs and private rights/consent records. A contributor records the manifest below; do not scrape references, substitute synthetic jewelry, or copy #8's product, reference or output into this set. Keep original bytes unchanged. Do not commit any images or identifiable consent documents by default.
2. A jewelry-aware human confirms categories, visible product details, compatible reference assignments, brand colors and allowed recolorable regions. Resolve unclear stone counts/occluded details before freezing: use a different real product if its single phone photo cannot support fidelity review. No invented ground truth or extra model-generated views.
3. Freeze and date the manifest, prompt v1, settings, assignment/run order, scoring rules and reviewer roster **before seeing outputs**. Owner signs this preregistration and the separate live gate. Changes after freeze create a new version/run, never rewrite this cohort.
4. **Future live gate, not granted:** owner approves the exact 20 listed outer invocations (one per provider per assignment), input transfer to each service, applicable terms/data retention, funded API model access, Codex allowance, numeric budgets and stopping rules. Execute each approved case individually with concurrency 1; no automatic loop, fallback or retry. Unresolved account/terms constraints mean stop. Do not log in, inspect billing, enable recharge or switch payment paths to make it run.
5. Collect and independently decode each native original, create blinded review packets, and obtain human judgments below. Provider-generated self-assessments and #10 QC cannot replace those judgments. The owner reviews the actual side-by-side scorecard and any qualified recommendation before accepting #9. This document alone satisfies none of its measured-outcome criteria and authorizes no M1 feature work.

Approval record to complete privately, then publish only a safe summary: `run_id`, protocol/manifest hashes, owner/date, rights reviewer/date, approved case IDs, API USD cap, Codex allowance/time cap and outer-invocation cap, total time cap, per-case timeout, API per-call reservation method, maximum acceptable cost per usable image, stopping authority, reviewer IDs, publication scope. Blank/unknown approval fields block execution; there are no default budget values.

## 2. Contribute the real set

Use **10 distinct real products total across all 8 categories**, not 10 per category, each with its original single phone photo (mostly white background). The owner may supply an eligible reference pool of any size: approximately **5 distinct reference images** is an illustrative M0 study sample, not an upload cap or a requirement to seek approval for a larger pool/sample. The two extra products deliberately exercise the chain-bracelet/bangle distinction. IDs are stable, never recycled after withdrawal.

| Product ID | Human-confirmed category | Assignment ID |
|---|---|---|
| P001 | خاتم — ring | A001 |
| P002 | خلخال — anklet | A002 |
| P003 | انسيال — chain bracelet | A003 |
| P004 | Hand Chain — hand chain | A004 |
| P005 | اسوره — bangle | A005 |
| P006 | سلسله — necklace / chain | A006 |
| P007 | سلسله احجار طبيعيه — natural-stone necklace | A007 |
| P008 | Brooch — brooch | A008 |
| P009 | انسيال — chain bracelet | A009 |
| P010 | اسوره — bangle | A010 |

These are planned slots; the received product files have only provisional filename-based mappings until human confirmation. Select category-compatible, varied worn/held/prop or flat-lay references from the eligible pool and assign stable R001 onward IDs. One reference may serve multiple compatible categories; never force a necklace reference onto a ring to meet a count. Freeze the selected reference IDs/count, suitability/diversity rationale and assignments before seeing outputs. Freeze exactly one reference and one shot per product, identical for its two provider cases; no cherry-picking from several generations. Human offline pairing in M0 is an analogue of the future [variant planner #31](https://github.com/MakCoder-2004/intelligent-products-image-generation/issues/31), which selects diverse suitable matches per product from the uploaded pool. This spike implements no planner or upload limit.

### Manifest and evidence fields

Prepare local CSV/JSON or a spreadsheet with the following columns; these are file contracts for an operator, not an implemented runner. Private asset paths/rights records stay outside Git. Use `null` plus an explicit reason for unknown measurements, never zero, a guessed price or a fake image link.

| Record | Required fields |
|---|---|
| Asset (one per product/reference) | `asset_id`, `kind`, immutable original path, SHA-256, MIME, width/height, source/creator, license/permission basis and private evidence locator, authorized provider-transfer scope, consent/release locator or reason not applicable, publication permissions separately for input/output/derivatives, retention/deletion restrictions, human rights approver/date |
| Product label | `product_id`, asset ID/hash, category slug and Arabic label, human labeler/date, visible shape, stone count/cut/colors, setting, chain/link type, metal color, scale cues, occlusions/uncertainties, distinguishable details to preserve; predeclared feature state (`present`, `confirmed_absent`, `unobservable`) and evidence for stones, setting and chain/link type |
| Reference label | `reference_id`, asset ID/hash, allowed categories, shot type/body placement, pose/camera angle, lighting/mood/composition, permitted background/fabric recolor regions, forbidden transfers (reference jewelry/text/logos) |
| Frozen assignment | `run_id`, `assignment_id`, product/reference IDs and hashes in that order, brand palette slot values (hex plus color names), human-approved style/placement instruction, prompt version/rendered text/hash, shared requested settings, provider-specific settings/limitations, run-order position, blind-packet randomization record |
| Provider configuration | provider, requested and reported model/version (unknown if undisclosed), endpoint or CLI/runner version/hash, OS, quality/complexity, requested size/format/output count, seed if supported, timeout, concurrency, pricing source/date/currency, cost estimator and authorization ID |

**Rights are not interchangeable:** ownership of a product does not establish photo copyright; a URL/Pinterest pin is not a license. Record commercial editing and provider-upload permission for both photos and any recognizable person's likeness (including recognizable hands/body features), photographer/model releases where applicable, and brand/client permission. Unknown rights block the asset. Public release of an output does not authorize publishing its inputs, thumbnails or a recognizable person's likeness. Obtain specific permission before committing any manifest fields, originals, review composites or output fixtures; otherwise use access-controlled evidence locators and a redacted public scorecard. Hashes are identifiers, not consent or a substitute for authorized human access. Remove sensitive metadata only in separately hashed derivatives, never by overwriting originals. A withdrawal invalidates the affected evidence; stop and record it rather than quietly replacing an asset mid-run.

For an eventual approved fixture contribution, place only specifically redistributable real assets and redacted manifests under `fixtures/eval/`, retaining the IDs/hashes here. Share restricted inputs privately with authorized reviewers instead. Do not commit secrets, client paths, private consent forms or synthetic outputs. No fixture assets are created by this preparation.

### Shared IDs with #10

Reserve P001–P010 and R001 onward for reuse in [#10](https://github.com/MakCoder-2004/intelligent-products-image-generation/issues/10); #10 may extend products to P011–P020. Categories use slugs `ring`, `anklet`, `chain_bracelet`, `hand_chain`, `bangle`, `necklace_chain`, `natural_stone_necklace`, `brooch`. Keep the same asset IDs/hashes and human category labels across both studies.

Use `variant_id` as another field name for the same logical `assignment_id` value (A001–A010), not a second independent numbering. Use blinded output IDs **O001–O020** with a private lookup `(run_id, output_id) -> assignment_id, provider, attempt_id`. Randomly assign these IDs, not odd/even by provider. #10 QC joins on `run_id`, `assignment_id`, `output_id`, native-output SHA-256 and frozen independent human fidelity verdict/criterion findings; it must not use provider identity as input or treat its own QC answer as ground truth. Reserve one O ID per planned provider/assignment slot, including slots with no reviewable image; attach a canonical native-image hash/link for crossed QC only when the attempt returned exactly one native output artifact and that artifact independently decodes. If more than one output artifact is returned, preserve every original privately under distinct attempt-scoped artifact IDs, record the count violation, and attach no selected primary/best artifact to the canonical O ID. None of those surplus artifacts enters the crossed QC cohort; report the excluded attempt and reason per generation provider. This does not add assignments, O IDs or usable opportunities. Keep overall usability separate: a wrong-ratio or wrong-brand image may still preserve the product. Missing, undecodable or ambiguous multioutput attempts have no eligible canonical QC image and are excluded only from #10's image-QC denominator with explicit counts/reasons, never from #9's first-pass denominator. Human labels and recipe inputs remain shareable even if generation has not happened. Do not insert substitute images to unblock QC. Freeze #10's full product set before vision-prompt tuning; P001–P010 qualify as held-out vision inputs only if not used to revise those prompts.

## 3. Paired execution and prompt v1

Both providers receive **the same product/reference bytes, image order, rendered prompt, brand values and assignment**, requesting one PNG at **1024×1280, portrait 4:5**. Use the API candidate/settings from ADR 0001 only after approval; record the exact selected model, explicit quality and complexity behavior. Freeze the Codex CLI/runner version and record its underlying model if disclosed. Do not infer that different interfaces expose equivalent quality, seeds or dimensions. Any unavoidable settings differences must be declared before launch; this compares provider workflows, not controlled identical models.

The original #8 runner has its own prompt: do not silently use that text as v1. The separate scope-limited runner change [#70 / merged PR #72](https://github.com/MakCoder-2004/intelligent-products-image-generation/pull/72) implements `--prompt-file <rendered-v1.txt>` with a provider-free preview, exact UTF-8 text/hash, and mandatory v1 preservation/no-text clauses. Use a checkout containing that merged change and its `spikes/FROZEN-PROMPT.md` operator guidance. Render/freeze v1 once and inspect its offline preview before authorizing any invocation; omitting the option still sends #8's old creative text. Keep the same rendered creative bytes for the API workflow. Codex has separate transport instructions naming `$imagegen`, staged product/reference paths and one requested image-tool call; preserve the wrapper template, runner hash and frozen text/hash in provenance, recording actual path substitutions privately if required for exact reproduction. If the selected path cannot carry v1, hold the case rather than silently editing the prompt. Internal Codex tool-call count can remain unknown; one outer invocation does not prove one billable operation. Neither the option nor a successful preview grants live approval.

### Identical draft prompt v1

Render placeholders once per assignment and send that identical text to both providers:

```text
Create one photorealistic jewelry showcase image. Image 1 is the product and
sole source of truth for the jewelry. Image 2 is a staging reference only.
Replace the reference jewelry with the exact single piece in image 1.
Preserve its shape, proportions, stone count, stone cuts and colors, setting,
chain/link type, metal color, and every visible product detail exactly. Do not
invent hidden details or add, remove, duplicate, redesign, or recolor jewelry.
Follow image 2's pose, camera angle, framing, lighting, mood and composition,
with physically plausible scale, contact, shadows and anatomically correct
placement for {category}. Follow this approved staging instruction: {placement}.
Recolor only {approved_background_regions} to brand neutral {neutral} and
{approved_fabric_or_prop_regions} to brand primary {primary}; use brand accent
{accent} only in {approved_accent_regions}. Preserve natural skin and product
colors. If a region is specified as none, do not add it or recolor another region.
Do not copy reference jewelry, text, logos or watermarks. Do not render any text,
letters, numbers, logos, signatures, watermarks or extra jewelry anywhere.
Output one PNG, portrait 4:5, 1024 x 1280 pixels. Keep the entire product and
placement contact points visible with comfortable margins; do not crop jewelry.
```

Freeze a coin-flip/randomized order per pair (which provider runs first), alternating/balancing five first positions each; record the method/seed or saved draw. Freeze reference assignments before this draw. Launch serially with the same input preparation and comparable local conditions, recording interruptions. No prompt repair, selective re-upload, fallback, best-of-N, regeneration, crop or retouch in this cohort. Even a failed/refused/timed-out invocation consumes its first attempt. Any later separately approved investigation gets a new run ID and cannot replace a first-pass row.

## 4. Collection, failures, latency and cost

Create **20 attempt rows before execution**, 10 per provider, with state `not_started`; this is a planned count, not a claim of 20 observed attempts. Fill one row per case:

| Row group | Fields to capture |
|---|---|
| Identity/provenance | `run_id`, `assignment_id`, `attempt_id`, blind `output_id`, private provider/model/version, prompt/settings/input hashes, authorization ID, start order |
| Attempt/result | state (`not_started`, `held`, `completed`, `failed`), hold/error code and sanitized reason, UTC dispatch/end timestamps, monotonic elapsed milliseconds, timeout/cancellation status, reported request/thread ID, observed internal call count or unknown |
| Native artifact | received/collected status, immutable path/hash, byte count, MIME, width/height, independent decode outcome/reviewer, exact-4:5 flag (`5*width == 4*height`), requested-size flag, returned output count, per-artifact IDs/hashes/paths for every output, missing/extra-output details |
| Accounting | measured usage and units or unknown, price source/date, estimated USD and method, reconciled charge if available, Codex allowance usage or unknown, failed-call exposure, cost uncertainty, reservation/reconciliation records |
| Human review | reviewer IDs/dates, five fidelity subscores and observed match/alteration/unknown findings per criterion, `human_fidelity_verdict`, realism, placement, reference match, brand recolor, detail uncertainty, text/logo/extra-jewelry flags, overall verdict and reasons, pair preference, adjudication, first-pass usable boolean |

**Never overwrite** native originals or input photos. Preserve every returned artifact if more than one appears; mark an output-count violation, do not select the best. An exit code or `IMAGE_GENERATED` string is not proof of a collected/decoded image. Missing artifact, collection failure, refusal, timeout, decode failure, wrong output count or inconclusive product fidelity is first-pass **unusable**, with reason. Missing generation leaves the image pointer and image scores null, not an invented zero-quality image. Preserve any available timing/charge evidence even when no image exists. Stop on policy/access failures; do not reroute to bypass them.

**Wrong native ratio:** retain and review the untouched image for diagnostic quality scores, but first-pass usability is false even if it is nearly 4:5. Record exact ratio and dimensions separately; a 4:5 image at another resolution passes ratio but fails the requested-size flag. Requested-size mismatch alone is reported, not a failure if native ratio and all other gates pass. An optional later crop/resize must have a new derivative ID/hash and crop parameters; label it postprocessed, assess lost jewelry, and never replace the original, enter it into #10 as native, or improve first-pass metrics with it. No automatic crop is part of this study.

Measure dispatch-to-terminal-result latency with a monotonic clock, including collection/validation; also record provider/CLI time when available. Report all-attempt latency (including failures) separately from usable-output latency, plus n, median, range and timeout count. Keep queue/manual waiting separate. A timeout is a censored observation with its actual elapsed duration; local termination does not prove remote cancellation, free failure or stopped billing. Do not extrapolate throughput from 10 serial cases.

Before each call, reserve against the signed cap using a human-approved conservative bound, not ADR 0001's illustrative $0.189 estimate. If no defensible bound is available, stop for an explicit revised approval of the uncertainty; never claim an unenforceable hard spend guarantee. Debit/reconcile after every call, including failed/unknown-charge cases, retaining the reservation until exposure is resolved. Stop before the next call if remaining budget/allowance/time cannot cover it, after quota/billing/access errors, or when the owner withdraws consent. No automatic paid overage or extra call to recover missing evidence.

For API cost, use observed billable text/image input/output usage and the frozen model's dated rates, including both input images and any other billed operations; distinguish an estimate from an observed charge. If usage is absent, report unknown or a labeled bounded estimate with its assumptions, not an exact charge. For Codex, record observed allowance/time and known incremental charges; a subscription is not evidence of $0/image, unlimited allowance or API-equivalent pricing. Unknown internal tool calls/usage stay unknown. Record subscription allocation only as a separate owner-approved accounting convention, not marginal measured cost. Report total observed/estimated spend **including failures**, cost per planned/attempted case and cost per usable image with known coverage; if no usable images the last is undefined, and if material charges are unknown the total is incomplete. #10 vision costs belong to its separate ledger and budget, not hidden inside image cost. No money is spent by this document.

## 5. Blind human scorecard

A custodian keeps provider identity, filenames/metadata and timings/costs out of the review packet. For each A001–A010, show the authorized product and reference plus the two native outputs side by side at equal display scale, with a 1:1 detail view available. Independently randomize left/right per assignment, store the mapping privately, and label only with O IDs. A missing image is visibly labeled **missing output**, never replaced or concealed. Use an access-controlled packet if inputs cannot be published; a redacted public scorecard may link only authorized outputs. No side-by-side images exist yet.

Two jewelry-aware humans independently score before unblinding or seeing #10 answers. Record reviewer disagreements; a designated blinded adjudicator resolves them with reasons. Freeze the adjudicated labels before #10 agreement calculations and provider unblinding. A reviewer who cannot verify details records uncertainty and rejects usability; averaging cannot turn an unverified product into an approval.

Score each dimension 1–5: **1** materially wrong/unusable, **2** major defects, **3** recognizable but needs correction, **4** accurate/convincing with only minor non-product flaws, **5** faithful and publication-ready on inspection. Give a concrete defect/reason, not just a number.

| Dimension | Inspect against |
|---|---|
| Fidelity: five subscores; aggregate is their minimum, not average (null if any is unknown) | Stones (count/cut/colors), shape/proportions, setting, chain/link type, metal color against the product photo. Keep all five criteria for every product: confirmed absence is assessable, not excluded. Preserved confirmed absence (for example no stones, stone setting or chain) is a match scored 5; inventing that feature is an alteration capped at 3. Any other visible alteration also caps its subscore at 3. Genuinely unobservable detail gets a null subscore plus an uncertainty reason and cannot pass; never infer absence from occlusion. |
| Realism | Materials, reflections, contact/shadows, anatomy and physical plausibility; no melted/floating jewelry. |
| Placement | Category-correct wearing/attachment, believable scale/orientation, full product visibility and safe framing. |
| Reference match | Approved pose, camera angle, composition, lighting/mood; not copied reference jewelry or branding. |
| Brand recolor | Approved background/fabric/prop palette slots only; preserve skin, metal and stones. |

**Shared human fidelity label for #10:** `human_fidelity_verdict=pass` only when all five subscores are at least 4 with no uncertainty; `fail` when any observed alteration or fidelity score at most 3 is established; otherwise `indeterminate` when detail cannot be verified. Observed failure takes precedence over uncertainty in another criterion. Retain the per-criterion match/alteration/unknown findings, placement/scale findings and text/logo/extra-jewelry flags separately, so #10 can compare the criteria its QC contract actually measures without conflating fidelity with ratio, aesthetics or brand compliance.

**Human verdict:** `approve`, `reject` or `unreviewable`, with reasons. **First-pass usable** requires exactly one collected, independently decoded native image; exact native 4:5; all five fidelity subscores and all four other dimensions at least 4; no unverifiable fidelity detail; no text/logo/watermark/extra jewelry; and adjudicated human `approve` without any corrective edit. This is a study label, not automatic permission to export or publish. Also record blind pair preference `left`, `right`, `tie` or `neither`, with a reason; preference does not override the absolute pass gate.

For each provider, **first-pass usable rate = usable count / 10 frozen assignments**. Never use only returned images or exclude refusals, errors, timeouts, missing files or wrong-ratio outputs. A held/not-started case is not a provider failure: show its count and reason separately and label the run incomplete; any interim `usable/10` is a planned-cohort lower bound, not a completed measured rate. Do not report a rate at all before actual observations. Image-score summaries use only reviewable outputs, disclose their n and missingness, and cannot replace the all-assignment usable rate. Show category-level usable counts as well; this tiny study does not establish population accuracy.

## 6. Results sheet and recommendation rule

Populate these sheets only from collected evidence; **all fields below are currently not measured**:

- Pair sheet: `assignment_id | product/category | reference_id | left O-ID + authorized image link | right O-ID + authorized image link | each verdict/reasons | blind preference | adjudicator/date` (10 rows after collection).
- Provider sheet: `provider/model/settings | attempted/10 | held/not-started | collected | decoded | exact 4:5 | requested size met | usable/10 | category usable counts | five-dimension summaries + n | pair wins/ties/neither | all-attempt and usable latency + n | total cost/coverage | cost per usable | unknowns`.
- Decision sheet: `rule outcome | recommended primary | eligible fallback or none | human acceptance/date | cost/terms/access conditions | evidence locations | deviations/limitations`.

Preregistered recommendation rule, applied only after both cohorts are complete, labels frozen and identity revealed:

1. A quality-eligible provider has **at least 8/10 usable**, including **at least one usable output in every category**. If neither qualifies, recommend neither and keep the quality gate NO-GO. No silent lowering of thresholds after viewing results.
2. If exactly one qualifies, recommend it as the quality primary; the other is **not** a quality-approved fallback. If both qualify, rank by usable count, then blind paired preference wins (ties/neither give no win), then median fidelity aggregate on reviewable images. A still-tied quality result has **no quality winner**.
3. Only to break that remaining tie, use lower cost per usable image if both cost totals are complete and comparable under the preregistered accounting convention; otherwise skip cost, never treat unknown Codex cost as zero. Then use lower median usable latency if both have comparable complete timing. If still tied/incomparable, record no preferred order rather than invent a default. State the small sample and any category-specific failures.
4. The other provider is a candidate fallback only if it independently passes the same quality gate. A quality ranking is **conditional**, not a deployment GO: owner must accept the human scorecard, applicable terms/access, economics (including the signed acceptable-cost limit) and unresolved cost/allowance risks before approving any operational order. ADR 0002's unattended/automatic-fallback NO-GO remains until separately resolved. Incomplete runs, missing human judgments or absent evidence leave recommendation **pending**.

**Current disposition:** pending owner-provided licensed inputs, approved budgets/live scope, real paired generation and blinded human review. No default primary/fallback is selected. Do not close #9 or mark its scorecard/rate/recommendation acceptance criteria complete from this preregistration. No tests, builds, formatters, provider calls or outcome measurements were run for this offline preparation.
