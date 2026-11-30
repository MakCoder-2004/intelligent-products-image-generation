# 0004 — Owner-present Codex CLI batches

The studio owner selected an owner-present Codex CLI workflow for producing real images from the local catalog. The New Batch page prepares a paused batch and shows a terminal command on its progress page. Preparation makes no provider calls. The terminal shows the exact batch, product count and number of pending images and asks for a fresh confirmation before delivering any job.

Generation and QC use Codex CLI. The foreground process handles one job at a time and uses batch-specific queues that the regular worker does not consume. Every call retains the existing budget and ledger checks. Ctrl+C stops the foreground session. A later session requires a new confirmation for the same batch. Browser controls can pause or cancel the batch.

This extends the local, supervised use described in [ADR 0002](0002-codex-cli-provider.md) and [ADR 0003](0003-live-check.md). The earlier evaluation approval applied to its own runs. Default test and CI modes stay simulated.

## Run a prepared batch

1. Select the products and image count in New Batch, then choose **Prepare Codex batch**.
2. On the local Windows studio, select **Run batch** to open PowerShell. You can also run the displayed command from the project folder.
3. Review the batch, type **RUN**, and stay with the terminal until the run finishes. The browser shows progress and opens the finished images in Review.
