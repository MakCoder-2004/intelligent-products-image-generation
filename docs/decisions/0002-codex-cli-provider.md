# 0002 — Codex CLI image-provider spike

- Date: **2026-11-28**
- Scope: [#8](https://github.com/MakCoder-2004/intelligent-products-image-generation/issues/8), [M0 epic #1](https://github.com/MakCoder-2004/intelligent-products-image-generation/issues/1); prototype only, not an application adapter.
- Decision: **Owner accepted the Windows sample as #8's M0 result. Linux/parallel live measurements waived for closure only. Concurrency 1; unattended deployment/automatic fallback NO-GO. Both live authorizations consumed.**

## Approval and limits

The owner reviewed terms and authorized sending **`product.jpeg` and `reference.jpeg`** through the existing ChatGPT subscription, and publishing generated output and timings. Attempt 1 consumed its one-run authorization despite failed collection. The owner then **explicitly requested one more Windows Codex-backed attempt with the same inputs**; attempt 2 collected a native image. **Both authorizations are consumed; no additional provider call is authorized.** No paid API, parallel call, account rotation or Linux live attempt occurred. Neither approval authorizes unattended, bulk, client-facing or multi-user deployment.

Recommended maximum concurrency is **1**, a conservative project setting, not measured capacity or an OpenAI quota. One CLI invocation can involve multiple internal agent/tool operations; requesting one image is not a hard provider-side one-call or zero-cost guarantee. [ADR 0001](0001-openai-access.md)'s API funding/model decision does not establish a Codex allowance or independent fallback budget.

## Official public sources

Retrieved **2026-11-28**; mutable documentation is not a version-pinned guarantee for the installed CLI **0.171.0**.

| Source | Established capability or constraint |
|---|---|
| [Non-interactive mode](https://developers.openai.com/codex/non-interactive-mode), [CLI reference](https://developers.openai.com/codex/cli/reference) | `codex exec` supports scripted tasks, image attachments and sandbox controls. `--output-last-message` writes assistant text, not PNG bytes. API keys are the documented automation default; account-auth automation is separately described with restrictions. |
| [Image generation](https://developers.openai.com/codex/image-generation) | Documents interactive CLI `$imagegen`, reference images and built-in `gpt-image-2`; recommends the image API for programmatic/batch work. This alone does not prove image-tool availability or a reliable PNG output contract in noninteractive 0.171.0. |
| [Pricing / image usage](https://developers.openai.com/codex/pricing#image-generation-usage-limits), [plan access and limits](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan) | Images consume general Codex allowance, documented as 3–5x comparable non-image turns on average, dependent on size/quality. This is not images/minute or a fixed price/image. Entitlement, remaining allowance and overage exposure are account-specific; API billing is separate. |
| [CLI platforms](https://developers.openai.com/codex/cli), [Windows sandbox](https://developers.openai.com/codex/windows) | Windows and Linux installation/workflow documentation exists. Actual launcher, sandbox, image generation and process cleanup still require platform evidence. WSL is not native Windows proof. |
| [Terms of Use](https://openai.com/policies/terms-of-use/) — effective **2026-01-01** | Inspected rest-of-world terms restrict automatic/programmatic extraction, credential sharing and limit circumvention; assign Output rights subject to law and require Input permissions. Regional terms may differ. |
| [Services Agreement](https://openai.com/policies/services-agreement/) — effective **2026-01-01**; [Service Terms](https://openai.com/policies/service-terms/) — updated **2026-11-13**; [Usage Policies](https://openai.com/policies/usage-policies/) — effective **2026-11-20** | Business/API integration, permitted extraction, content rights, visual/likeness permissions and safeguards depend on the applicable agreement and actual use. API integration rights do not automatically authorize pooling a personal subscription seat. |

**Pinned capability evidence, `rust-v0.171.0`:** [`image_generation` is stable and enabled by default](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/features/src/lib.rs#L2056-L2060). The [embedded app-server installs the image extension](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/app-server/src/extensions.rs), and [extension configuration exposes it for eligible OpenAI providers](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/ext/image-generation/src/extension.rs). This establishes a source-supported noninteractive built-in path; attempt 2 below supplies Windows technical evidence, not a general account-entitlement guarantee. Explicitly enabling the already-default feature pins intent.

The [tool implementation](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/ext/image-generation/src/tool.rs) uses `gpt-image-2`, `size: "auto"` and local `referenced_image_paths`. Its [artifact helper](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/ext/image-generation/src/artifact.rs) saves under `generated_images/<thread>/<call>.png`; the app-server supplies `CODEX_HOME` as save root even with `--ephemeral`. The [exec JSONL mapper](https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/exec/src/event_processor_with_jsonl_output.rs) does not expose an image-completion item. These source findings explain the revised collection protocol, **not the root cause of attempt 1**.

**Terms interpretation:** documented automation capability and Output ownership do not by themselves settle subscription-backed bulk/client-worker permission. The owner's scoped attempt approvals above are recorded, not a final legal judgment or OpenAI authorization for deployment. Broader use still needs an owner decision on the applicable account/agreement, client access, input rights, privacy/data controls and effective allowance/billing limits; seek OpenAI support or qualified advice where unresolved.

## Invocation and runner contract

Public interface, from this worktree's root:

```text
node spikes/codex-image.mjs --product <file> --reference <file> --out <new.png> [--live]
```

Without `--live`, the script validates local arguments and prints a provider-free preview; no CLI/provider launch or generated image is implied. The **revised contract for attempt 2** uses separate arguments, `shell: false`, prompt on stdin, and:

```text
codex exec --ignore-user-config --json --enable image_generation
  -c 'forced_login_method="chatgpt"' -c 'model_provider="openai"'
  -c 'mcp_servers={}' -c 'features.plugins=false'
  --skip-git-repo-check --sandbox workspace-write --ephemeral --color never
  --image <run>/inputs/product.<ext> --image <run>/inputs/reference.<ext> -
```

This illustrates argv, not a multiline shell command. **`exec` must come first**: local 0.171.0 help preflight showed `--ignore-user-config` is exec-specific. The runner uses native Windows `codex.exe` or Linux PATH `codex`, not an npm shell shim. ChatGPT authentication is forced, with no paid-API substitution. The child receives an OS/auth-location environment allowlist, excluding API keys, alternate API URLs, `NODE_OPTIONS` and provider/config injection. Missing auth, unsupported flags, unavailable image tools or sandbox restrictions mean stop, not login, escalation or fallback.

Each attempt uses a fresh OS-temporary workspace, rejected locally if its ancestry is inside a Git checkout. The revised prompt explicitly includes **`$imagegen`**, requests one `image_gen.imagegen` call and supplies exact absolute staged `referenced_image_paths` in product/reference order. It asks for **1024×1280**, preserving stones, shape, setting, chain type and metal color without text/logos. Size is a prompt request, **not an enforced tool parameter**: the pinned tool sends `size: "auto"`.

The revised collector reads the canonical current `thread.started` UUID from JSONL, rejects a preexisting artifact directory for that thread, then enumerates **only `CODEX_HOME/generated_images/<current-thread-UUID>/`**. It requires exactly one regular, non-hardlinked, non-symlink PNG and rejects symlink directories or unexpected entries; no global home-directory scan or assumed JSON image-path event is used.

The native PNG receives bounded signature/IHDR/dimension/size checks and unchanged-input hash rejection, then is copied unchanged to an exclusively created new destination. **No full decoder, crop or fidelity check is claimed.** Native width/height, `meets4to5` and `meetsRequestedSize` are reported separately; wrong-aspect evidence is preserved rather than discarded. Status `native_artifact_pending_independent_decode` requires an independent viewer/decoder and human jewelry/text/logo review. `imageToolCallCount` remains `null`; the exec event stream cannot substantiate exactly one internal image call.

**Retention:** `--ephemeral` does not remove native originals in `CODEX_HOME/generated_images/<thread>/`. Only isolated OS-temporary inputs are cleaned up; the published copy and native original persist. Do not treat `--ephemeral` as an image-data deletion guarantee.

JSONL buffering is bounded to **65,536 characters per line**. Only the canonical thread UUID, thread/turn/error signals, CLI exit code and allowlisted final status are retained; raw logs and heuristic failure parsing are not used in the revised runner. Final statuses are `IMAGE_GENERATED`, `TOOL_UNAVAILABLE`, `TOOL_DENIED`, `AUTH_REQUIRED`, `RATE_LIMITED` or `GENERATION_FAILED`, not independent image-quality evidence. The outer summary separates `runCompleted` from native artifact receipt. The child deadline remains **180 seconds**, followed by at most **5 seconds** for POSIX process-group termination/close or Windows `taskkill /T /F`; local termination does not guarantee remote cancellation or stopped billing.

## Windows attempt 1 — authorization consumed

Evidence supplied by the orchestrator:

- **Native Windows 10.0.26100 x64**, Node **v24.21.0**, Codex **0.171.0** native executable. `codex login status` reported **ChatGPT**; no tokens were read.
- `node --check` passed. The provider-free preview reported **`providerCalls: 0`**.
- One approved live invocation started **2026-11-28T21:19:36Z**; the outer command ended **21:20:34Z**.
- **CLI exit 0; runner exit 1**, phase **`output_validation`**, **`ENOENT`**. The required artifact was not collected, no destination was created, and there is **no reviewable generated image**. The evidence does not distinguish a missing file from a missing directory or establish why collection failed.
- The timeout **did not fire**. No retry, fallback or paid API call followed. Internal provider usage, whether generation occurred, model/tool call count and cost remain **unknown**. Sandbox/tool diagnostic matches are heuristic, not proof of the cause.

| Reported monotonic phase | Duration |
|---|---:|
| Preflight | 8 ms |
| CLI | 52,091 ms |
| Cleanup | 7 ms |
| Total runner time | 52,132 ms |

The UTC outer-command interval and runner phase timings have different boundaries. CLI duration is a failed artifact-collection attempt's timing, **not time per successfully generated image**; no throughput estimate follows from it.

SHA-256 identifiers for reproducibility:

```text
product.jpeg   07daa52375529a26f6e6bce0bb32763fb1c1b1da75fe0456f6dcf128c81cf592
reference.jpeg 24102ebd9d6caf931fdedcfed6c309bda968f48da380d47315d565b8e47424e8
runner         4c9345857a28bb73be61267495449b858b8c462f38a8211947055c6bfb393365
```

A separate WSL availability probe timed out. It was **not a Linux live generation call** and establishes neither Linux image support nor lack of support.

## Windows attempt 2 — native artifact collected; authorization consumed

Evidence supplied by the orchestrator, using the same native Windows/Node/Codex versions and identical product/reference hashes as attempt 1:

- UTC **2026-11-28T21:30:22Z–21:31:03Z**. **CLI exit 0, runner exit 0**, clean turn/stream and final status **`IMAGE_GENERATED`**; exactly **one CLI invocation**. Internal image-tool call count, usage and cost remain **unknown**.
- [Unchanged native PNG](evidence/0002/codex-windows-02.png): **1122×1402**, **2,083,744 bytes**. An independent decoder/viewer opened it. It is **not exact 4:5** and **not the requested 1024×1280**; no crop, resize or other repair was applied.
- Runner SHA-256: `8cf966c36dda3eff4377ead0e82e958f5301aabee73792399c11ffa73ceddd95`.
- Native output SHA-256: `42515e127db9ef8847a7c0e5574a15a1a25ee93a58d41be357e5fbeffcfb6014`.

| Reported monotonic phase | Duration |
|---|---:|
| Preflight | 7 ms |
| CLI | 41,339 ms |
| Validation | 17 ms |
| Cleanup | 4 ms |
| Total runner time | 41,396 ms |

The orchestrator's visual comparison found a visible ribbed yellow band, oval center/halo, staged on a hand in a white cuff over burgundy, with no visible reference wordmark or other text. **Exact stone count and setting were not certified.** The owner subsequently viewed and expressly accepted this sample as the M0 result; that is not a blanket certification of exact jewelry preservation or approval of future product images. This verifies one Windows technical path to a decodable native image, not exact dimensional compliance, sustained throughput or unattended-service reliability. No additional call, Linux generation, parallel evaluation or timeout-path measurement was performed.

## Owner disposition — 2026-11-28

The owner **accepted the displayed Windows sample for closing #8** and **waived Linux and parallel live measurements for this M0 closure**, while retaining those unverified deployment limits, concurrency **1** and **no unattended deployment**. The owner authorized PR merge and branch/worktree cleanup; this records authorization, not completion of those operations. No further sample review is pending for #8 closure. Future images still require their own quality decisions, and **no live approval is granted for #9 or #10**.

## Evidence and deployment gate

| Item | Current record |
|---|---|
| Owner approval | **#8 M0 result accepted; both live authorizations consumed.** Additional provider invocations, including #9/#10, require new explicit approval. |
| Windows image, timing and independent review | Attempt 1 collection failed; attempt 2 collected and independently decoded the linked native PNG. **Owner accepted this sample** despite the recorded dimension mismatch; exact stone count/setting are not certified. |
| Linux generation and timeout/tree-cleanup behavior | **Unverified.** No Linux live call; WSL availability probe timed out. Linux live measurement waived for #8 closure only. No live timeout-path measurement; deployment limitations remain. |
| Sustained throughput, failures and parallel contention | One failed collection and one collected native image. Sustained throughput/parallel behavior remain unmeasured; parallel live measurement waived for #8 closure only. Attempt 1's cause remains unknown. |
| Recommended concurrency / adapter decision | **1; unattended deployment NO-GO.** Windows technical feasibility is verified, but no application adapter or automatic fallback is enabled by this spike. |

**Any further provider invocation requires new approval**, including another Windows attempt, Linux generation, serial measurements, live parallel evaluation or work on #9/#10. A later deployment GO requires reliable image collection, a deliberate treatment of native aspect-ratio mismatch, per-image human quality review, platform/timeout evidence, account-specific terms/usage authorization and normal provider/spend controls. **#8 is owner-accepted for M0 closure with the explicit waivers above**, not a claim that Linux, sustained throughput, timeout or parallel behavior was verified.
