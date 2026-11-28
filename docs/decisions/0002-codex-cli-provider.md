# 0002 — Codex CLI image-provider spike

- Date: **2026-11-28**
- Scope: [#8](https://github.com/MakCoder-2004/intelligent-products-image-generation/issues/8), [M0 epic #1](https://github.com/MakCoder-2004/intelligent-products-image-generation/issues/1); prototype only, not an application adapter.
- Decision: **Approved Windows attempt completed without collecting an image; authorization consumed. Deployment/automatic fallback NO-GO.**

## Approval and limits

The owner reviewed terms for a **single attempt** and authorized sending **`product.jpeg` and `reference.jpeg`** through the existing ChatGPT subscription, and publishing the generated output and timings. **That authorization is now consumed**, despite failed artifact collection. No further live attempt is authorized. This is not blanket approval for unattended, bulk, client-facing or multi-user operation. **No paid API, login, retry, parallel call, account rotation or second-platform attempt is authorized.**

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

**Terms interpretation:** documented automation capability and Output ownership do not by themselves settle subscription-backed bulk/client-worker permission. The owner's single-attempt decision above is recorded, not a final legal judgment or OpenAI authorization for deployment. Broader use still needs an owner decision on the applicable account/agreement, client access, input rights, privacy/data controls and effective allowance/billing limits; seek OpenAI support or qualified advice where unresolved.

## Invocation and runner contract

Public interface, from this worktree's root:

```text
node spikes/codex-image.mjs --product <file> --reference <file> --out <new.png> [--live]
```

Without `--live`, the script validates local arguments and prints a provider-free preview; no CLI/provider launch or generated image is implied. The implementation contract uses separate arguments, `shell: false`, prompt on stdin, and:

```text
codex exec --ignore-user-config
  -c 'forced_login_method="chatgpt"' -c 'model_provider="openai"'
  -c 'mcp_servers={}' -c 'features.plugins=false'
  --skip-git-repo-check --sandbox workspace-write --ephemeral --color never
  --image <run>/inputs/product.<ext> --image <run>/inputs/reference.<ext> -
```

This illustrates argv, not a multiline shell command. **`exec` must come first**: local 0.171.0 help preflight showed `--ignore-user-config` is exec-specific. The runner uses native Windows `codex.exe` or Linux PATH `codex`, not an npm shell shim. ChatGPT authentication is forced, with no paid-API substitution. The child receives an OS/auth-location environment allowlist, excluding API keys, alternate API URLs, `NODE_OPTIONS` and provider/config injection. Missing auth, unsupported flags, unavailable image tools or sandbox restrictions mean stop, not login, escalation or fallback.

Each attempt uses a fresh OS-temporary workspace, rejected locally if its ancestry is inside a Git checkout. Image 1 is the product; image 2 guides staging. The prompt requests one actual portrait **4:5 PNG**, preserving stones, shape, setting, chain type and metal color, without rendered text/logos or synthetic substitutes.

Only **`<run>/output/generated.png`** is collected. Validation is intentionally bounded: regular non-symlink file, at most **32 MiB** and **16,777,216 pixels**, PNG signature/IHDR and exact-4:5 dimensions, with unchanged input copies rejected. **This is not a full PNG decoder or fidelity check.** Publication exclusively creates the requested new destination without overwriting an original; no atomic-publication guarantee is claimed. A candidate's status requires independent decoding and human jewelry/text/logo review before it is usable.

Raw CLI diagnostics are not retained or published; a combined stdout/stderr tail is bounded to **32,768 characters** in memory and mapped to static diagnostic categories/actions. These matches can come from a prompt or banner and are **not root-cause evidence**. The outer JSON reports sanitized status/error, CLI exit status and phase timings. Temporary files are removed during cleanup. The provider-child deadline is **180 seconds**, followed by at most **5 seconds** for POSIX process-group termination/close or Windows `taskkill /T /F`; local termination does not guarantee remote cancellation or stopped billing.

## Windows attempt — authorization consumed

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

## Evidence and deployment gate

| Item | Current record |
|---|---|
| Owner approval | **Consumed** by the single Windows invocation. Any further provider attempt requires new explicit approval. |
| Windows image, timing and independent review | Timing recorded above; **artifact collection failed**, so image decoding/fidelity review could not occur. |
| Linux generation and timeout/tree-cleanup behavior | **Unverified.** No Linux live call; WSL availability probe timed out. The Windows generation timeout did not fire, so timeout cleanup is not demonstrated. |
| Sustained throughput, failures and parallel contention | One collection failure observed; root cause unknown. Sustained throughput and parallel behavior **not measured**. |
| Recommended concurrency / adapter decision | **1; deployment NO-GO.** No application adapter or automatic fallback is enabled by this spike. |

A repeat Windows attempt, Linux generation, further serial measurements or live parallel evaluation requires **new explicit approval**. Use the public interface and pinned runner/input identifiers above to reproduce only within that new scope; do not retry the consumed attempt automatically. A later deployment GO requires reliable image collection and independent review, platform/timeout evidence, account-specific terms/usage authorization and normal provider/spend controls. #8's generated-image, cross-platform and throughput acceptance evidence remains incomplete.
