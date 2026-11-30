# Codex CLI jewelry evaluation

The manifest lists ten local product photos and seven style references. Paths are relative to the manifest. The sample photos live in the owner's `sample-product-images` and `sample-reference-images` folders.

Validate the input paths before contacting a provider.

```text
pnpm eval:quality --manifest fixtures/eval/manifest.json --run artifacts/eval.json
```

For the owner-present evaluation, use a dedicated local PostgreSQL database whose name starts with `ipig_eval_`. Keep ordinary workers connected to their development database. Set `PROVIDER_MODE=codex` for the evaluation process and use the owner's authorized ChatGPT CLI session. The command runs Codex calls serially and records them in the normal spend ledger.

```text
pnpm eval:quality --manifest fixtures/eval/manifest.json --run artifacts/eval.json --live
pnpm eval:quality --phase generate --run artifacts/eval.json --live
pnpm eval:quality --phase retry --run artifacts/eval.json --sku "hand chain" --live
```

The first command stages the files and calls product analysis and reference extraction. Before generation, confirm product categories and resolve any ambiguous targets in Products, then check reference compatibility in Batches. `--phase analyze` can process waiting vision jobs from a prepared run. The generation step uses the app's standard prompt and one planned variant per product, with image generation and QC both assigned to Codex CLI. `--phase retry` reproduces the tuned experiment. Pass each failed SKU once with `--sku`.
