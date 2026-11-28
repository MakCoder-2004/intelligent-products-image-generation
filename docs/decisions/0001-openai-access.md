# 0001 — OpenAI access and cost baseline

- Date: 2026-11-28
- Issue: [#7](https://github.com/MakCoder-2004/intelligent-products-image-generation/issues/7), epic #1
- Status: **Proposed decision ready for human review. GO for fixture-based adapter development; no live-use authorization.**
- Scope: public documentation only. No account accessed, API key inspected, provider called, or money spent.

## Decision and gate

**GO for developing the separately funded API-key adapter against fixtures.** The owner clarified on 2026-11-28: “it deosnot appear it is just an example of the credits that we may have for the key”. Accordingly, **$100 is an illustrative budget, not an existing subscription benefit or verified balance**. This settles the credit classification for the design. Actual funds, account limits and model access remain unknown; they do not block fixture-based development. Human review of this finished decision record remains pending.

The public API supports the planned product-plus-reference edit workflow. Recommend evaluating `gpt-image-2.6-sunburst` through the direct Images API, with `gpt-image-2.6-flare` as an alternative for #9. These are candidates, not a measured quality decision. Keep development on the fake provider. Live use requires a funded authorized API key, confirmed effective model access/limits and separately approved spend. No private billing access or screenshot is required to settle this design decision.

## Credit premise and funding

The Credits provider means separately funded OpenAI API usage, with an application budget cap. Do not infer any existing grant or balance from this record. The [subscription API-credit benefit](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions) is a separate possible funding source: eligible subscriptions may activate an organization-linked grant covering Images. It does not prove funding for this project or increase signed-in Codex allowances. Its activation, expiry and eligibility rules matter only if the owner later chooses it. Purchased balances can continue funding calls after a grant runs out, so the app's own ledger cap remains necessary.

Before live use, the owner must supply the authorized funded key through local secret configuration and confirm the available budget, model access and effective limits. Do not request or commit the key, inspect private billing, activate grants or enable recharge in this spike.

PLAN.md §2 still calls the provider “OpenAI (the $100 credit)” and says access type is unknown; §§8–9 also refer to the presumed credit. Issue #7's context similarly assumes subscription credit. Those premises are superseded by the owner clarification for this proposed ADR. **Flag these plan wording changes for human review; do not edit the plan in this PR.**

## Image model and request contract

Sources: [image-generation guide](https://developers.openai.com/api/docs/guides/image-generation), [Sunburst model](https://developers.openai.com/api/docs/models/gpt-image-2.6-sunburst), [Flare model](https://developers.openai.com/api/docs/models/gpt-image-2.6-flare).

| Setting | Proposed baseline / documented capability |
|---|---|
| Model | `gpt-image-2.6-sunburst`; comparison candidate `gpt-image-2.6-flare` |
| Endpoint | `POST /v1/images/edits`; both model pages support generations and edits, not the Responses endpoint |
| Inputs | Product first, reference second; the guide demonstrates multiple reference images through an image array |
| Prompt | Preserve stones, shape, setting, chain type and metal color; reference controls staging only; prohibit rendered text/logos |
| Quality | Explicit `medium` candidate; available `low`, `medium`, `high`, `xhigh`, `max`, `auto`; avoid variable `auto` for budgeting |
| Complexity | Supported by 2.6; leave explicit tuning to #9 quality evaluation, with the setting recorded in estimates/provenance |
| Output | Raster PNG, one finished image, no partial-image streaming |
| Version | Model pages list the same undated ID as their default snapshot; no dated 2.6 snapshot was documented in the inspected pages |

Public support is not proof of this project's model entitlement or exact jewelry preservation. #9 must measure fidelity; human approval before export stays mandatory. Do not copy legacy `input_fidelity` settings into a newer model without checking its current endpoint contract.

The guide's introductory examples still use 2.5, while its 2.6 section recommends 2.6 for new integrations. The named 2.6 model pages independently confirm direct Images support. [GPT Image 1.5](https://developers.openai.com/api/docs/models/gpt-image-1.5) is currently marked deprecated; its historical fixed-size price table is not the default for a new adapter.

## Native 4:5 and export treatment

The current guide permits Sunburst/Flare custom dimensions: multiples of 16, each edge at most 3840, aspect ratio between 1:3 and 3:1, and 655,360–8,294,400 pixels. Recommended conventional portrait size is `1024x1536` (2:3, **not** 4:5).

Proposed native size: **`1024x1280`**, exactly 4:5, 1,310,720 pixels, satisfying those documented constraints. Resize proportionally to 1080×1350 for export; do not distort. The export target itself has a 1350 edge that is not divisible by 16, so do not request it directly. Preserve the generated original in object storage.

If account/model validation requires the conventional 1024×1536 path instead, request safe framing and crop 128 pixels from each vertical end to 1024×1280 before export. This removes one sixth of the height and can cut off jewelry: inspect/reposition or reject during review. Native custom-size acceptance is documented, not live-tested here.

## Cost estimates for future provider configuration

Sources: named [Sunburst](https://developers.openai.com/api/docs/models/gpt-image-2.6-sunburst) and [Flare](https://developers.openai.com/api/docs/models/gpt-image-2.6-flare) model pages, plus the guide's cost section. USD, standard direct Images API, uncached inputs, one raster output, no tool/mainline-model surcharge, no streaming partials. Both list these rates:

| Meter | USD per million tokens |
|---|---:|
| Text input | 5 |
| Image input | 8 |
| Image output | 30 |

Use `cost = (5*T + 8*I + 30*O) / 1,000,000`, where `I` includes **both** product and reference image tokens. Direct Images edits must not assume discounted cached-input rates. Quality, dimensions and complexity affect token consumption; the rates alone do not establish a fixed per-image price.

These **planning assumptions**, not published token counts for 1024×1280, make an initial config estimate reproducible:

| Scenario | Prompt T | Product I | Reference I | Output O | Estimated USD/attempt |
|---|---:|---:|---:|---:|---:|
| Small illustrative usage | 1,000 | 2,000 | 2,000 | 2,000 | 0.097 |
| Proposed planning baseline | 1,000 | 4,000 | 4,000 | 4,000 | **0.189** |
| Larger illustrative usage | 1,000 | 8,000 | 8,000 | 8,000 | 0.373 |

The rows are sensitivity scenarios, **not low/medium/high price quotes**, and the larger row is not a maximum. Ready-to-transcribe planning values: image model above; size 1024×1280; quality medium; text/image-input/image-output rates 5/8/30; assumed tokens 1000/8000/4000; estimated attempt USD 0.189. Leave live provider disabled. Do not use this expected value as a guaranteed budget reservation: #20 needs a conservative reservation/reconciliation design before real calls.

At the baseline, 4 variants cost about $0.756/product before vision or regeneration; one additional attempt per variant doubles image spend to $1.512/product. $100 / $0.189 is about 529 image attempts, excluding vision, retries and other organization usage. 1,000 products × 4 variants would be about $756 in image calls alone. These calculations neither prove a $100 balance nor promise that throughput.

Once specifically approved for #9/#18, record response usage for representative product/reference dimensions and quality, reconcile actual charges, and replace assumed token counts. No such measurements exist in this spike.

## Vision options and estimates

Use a separate text-output vision model for recipe extraction/category suggestions/QC; an image generator is not a JSON extractor. Candidate [GPT-6.1 Terra](https://developers.openai.com/api/docs/models/gpt-6.1-terra) supports image input and text output; [GPT-6.2 Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol) is a comparison alternative. Request structured schema output where supported by the final selected model/endpoint, then validate with zod. #10 owns reliability evaluation; this record does not claim it passed.

Standard short-context uncached prices and illustrative calls (no tools, cache writes, regional premium or fast mode):

| Candidate | USD/M input | USD/M output | Recipe: 500 text + 2,000 billable image-input tokens, 500 total output tokens | QC: 500 text + 2×2,000 billable image-input tokens, 300 total output tokens |
|---|---:|---:|---:|---:|
| `gpt-6.1-terra` | 1 | 5 | $0.0050 | $0.0060 |
| `gpt-6.2-sol` | 2 | 10 | $0.0100 | $0.0120 |

These are assumed **billable** token totals, not pixel-to-token guarantees. Use the [vision guide](https://developers.openai.com/api/docs/guides/images-vision) for the selected model's detail/resizing rules and actual usage to calibrate. Include billed reasoning tokens in output totals, not only visible JSON. Proposed Terra config planning estimates: recipe $0.005, QC $0.006; category/product analysis require their own measured token assumptions. QC with a third reference image costs more. No accuracy or access claim is made.

## Rate tiers and concurrency

The current [rate-limit guide](https://developers.openai.com/api/docs/guides/rate-limits) names paid tiers Build / Launch / Grow (credit-purchase thresholds $5 / $100 / $500). A promotional grant is not proof of a credit purchase or a specific tier. Sunburst/Flare model pages give **no universal numeric rate table**: effective limits depend on account/tier, and the organization's limits page is authoritative.

Record effective per-model requests/images/tokens per minute, organization/project restrictions and approved monthly usage before enabling the adapter. Use a conservative initial worker concurrency of 1 as an application proposal, not an OpenAI quota. Honor rate-limit and Retry-After headers; shared organization traffic consumes limits. A positive balance does not imply model access or unlimited throughput.

## Error mapping proposal for #18 / #20

Source: [official error-code guide](https://developers.openai.com/api/docs/guides/error-codes). Inspect HTTP status **and** `error.code`/`error.type`; the SDK's `RateLimitError` or HTTP 429 alone does not distinguish money from throttling.

| Observed response | Domain mapping / action |
|---|---|
| 429 `credit_balance_exhausted` | `QuotaExceeded`; switch remaining batch to authorized fallback, no billing retry |
| 429 `organization_spend_limit_exceeded`, `project_spend_limit_exceeded`, `organization_usage_limit_exceeded` | `QuotaExceeded`; same action; do not increase limits automatically |
| Billing-related response with `error.type=insufficient_quota` | Inspect specific code; known balance/limit cases above; other confirmed billing failures → `BillingError`; retain sanitized details |
| 429 request-rate limit or `rate_limit_error` / `slow_down` | `RateLimited`; bounded backoff, respect Retry-After, reduce concurrency |
| 500, 503 `server_is_overloaded`, connection timeout | `Transient`; bounded backoff then normal fallback policy; avoid assuming an interrupted call was free |
| Malformed/missing image or invalid vision JSON/schema | `InvalidOutput`; preserve attempt evidence and follow bounded retry/QC policy |
| 401 invalid authentication; 403 permission/model/region restriction | Configuration/access failure; stop and surface for human correction, never classify as a retryable rate limit |
| Image user error / `moderation_blocked` | Stop for corrected inputs; never reroute to bypass the block |

The existing five domain errors do not explicitly describe authentication/access or policy/input failures. #18 must resolve their representation without silently extending the data model here; this spike proposes behavior, not application code. Unknown 429 codes must not default blindly to endless retries. Record sanitized request IDs/codes, never secrets. No automatic payment, limit increase or recharge.

## Verification and remaining evidence

Read issue #7 (no comments), epic #1, AGENTS.md, PLAN.md §§2–4/8–9, TESTING.md, DESIGN.md and the PR template. Retrieved current official public documentation on the date above; inspected model IDs, prices, edit support, size constraints and error codes. Recomputed example arithmetic and reviewed the diff. Browser AR/EN/prototype checks are N/A for this docs-only spike; issue #7 explicitly says no automated tests. No app/package scripts exist yet, so `pnpm verify` is unavailable, not claimed passing.

Before final acceptance, the human reviews this proposed ADR, its fixture-development GO and the flagged stale plan wording. Keep this PR draft until review. Actual funds/access/limits are unknown and are live-use prerequisites, not prerequisites to the API-key design decision. Separate approval is required before any future paid smoke/evaluation call.
