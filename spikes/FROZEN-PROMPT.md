# Frozen creative prompts for the Codex spike runner

Follow-up [#70](https://github.com/MakCoder-2004/intelligent-products-image-generation/issues/70) supplies the prompt transport needed by the offline [#9 protocol, draft #67](https://github.com/MakCoder-2004/intelligent-products-image-generation/pull/67). It does not run or complete that study.

Render protocol v1's approved creative prompt once, including the human-confirmed category, placement and brand values. Save that exact text as a local UTF-8 file **without a BOM**, outside Git if it contains private information. Review unresolved placeholders before freezing. The file must contain non-whitespace text, no NUL characters, and at most 65,536 bytes. Its full v1 preservation clause (from `Preserve its shape` through `recolor jewelry.`) and no-text/logo clause (from `Do not render any text` through `extra jewelry anywhere.`) are mandatory. Validation tolerates line wrapping/whitespace changes in those clauses but does not change the delivered bytes. Missing clauses, invalid text and missing/nonregular/oversized files fail before CLI resolution or invocation. Both provider workflows receive the same frozen creative text with these rules; the runner does not silently add a provider-specific creative safeguard.

From the checkout root, preview one case:

```text
node spikes/codex-image.mjs --product <product.png> --reference <reference.png> --out <new.png> --prompt-file <rendered-v1.txt>
```

This validates local inputs and prints `providerCalls: 0`, the CLI arguments, and the exact stdin construction with placeholder staging paths. It does not resolve or launch Codex, inspect account/authentication files, upload inputs, or create an output. The `frozenPrompt` fields report the SHA-256 and byte length of the loaded file. Keep the preview privately with the frozen file/runner hash; do not publish private text or paths.

The file replaces only the runner's default creative jewelry instructions. Its text is inserted unchanged: no trimming, template substitution, newline normalization, shell interpolation or translation. Preview and live use the same `prompt` function and the same loaded text. The surrounding transport still names `$imagegen`, absolute staged product/reference paths, one requested image-tool call, no substitute/retry, native artifact collection, and the status-token contract. Actual live staging paths differ from preview placeholders. The API workflow receives the same creative text; it does not receive Codex-specific transport instructions.

Omitting `--prompt-file` preserves the original #8 creative prompt. No approved #8 run is rerun or reinterpreted. No new provider, dependency, automatic loop, fallback or budget is added. A future `--live` invocation still requires a new explicit approval for that individual case and its exact prompt/input transfer; this option grants no approval or allowance. All existing runner limitations apply, including unknown internal call count, the 180-second deadline, persistent native artifacts, independent decoding and human review, and no hard guarantee of requested dimensions.

This option does not add support for selecting among surplus artifacts. An ambiguous output directory still fails collection and preserves the native directory. Operators record all returned artifacts privately; they must not pick one to improve #9 usability or enter an ambiguous attempt into #10 crossed QC.

Offline verification uses temporary signature-only byte stubs for argument validation, never actual product photos or an evaluation set. It checks the unchanged default preview, exact UTF-8/Arabic custom text and hash, the shared construction for staged live paths without executing live code, and rejection of invalid prompt files. No provider/account call or generated-image result is involved. Application CI/browser/RTL verification is inapplicable to this M0 CLI change; `pnpm verify` is not available before #11.
