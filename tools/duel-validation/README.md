# Serial duel replays

Run from the repository root with Node 22+, pnpm dependencies and a Playwright Chromium already installed. No login, campaign profile or save is required. Only public card references and card face images are fetched. Raw traces, screenshots, cached MTGJSON sets and generated ledgers stay in the ignored `.validation/` directory.

```sh
node tools/duel-validation/inventory.cjs
pnpm build
pnpm exec vite preview --host 127.0.0.1 --port 42193 --strictPort
```

With the preview running, use a second terminal in the same checkout.

`RUN=duel-clarity node tools/duel-validation/run.cjs clarity` checks touch casting,
AI previews and their target endpoints, phase tracking and crowded combat. It runs
both card views, rotates mid-duel and requires loaded illustrations. It uses
the built pack directly and needs no inventory download. Screenshots and traces
are written to `.validation/duel-clarity/`.

```sh
RUN=review node tools/duel-validation/run.cjs
RUN=review node tools/duel-validation/status.cjs --missing
```

A run uses one headless Chromium and a new isolated context per setup. It mounts the built DuelScreen and worker adapter against the shipped pack and WASM. The runner supplies deterministic starting conditions, taps real duel controls and records decisions, UI inputs, engine results and images. Fold emulation uses 755 × 803 CSS pixels, touch and DPR 2. Selected desktop cases use 1440 × 900. Screenshots are saved at CSS scale. There is no physical hinge, platform keyboard, real mobile GPU or device browser here.

Use an unused RUN name for a new build. Repeating the same command resumes the ledger. Passing entries with matching WASM, card pack and duel module hashes are skipped. Explicit numeric scenario IDs force replays, for example `RUN=review node tools/duel-validation/run.cjs 306 289 73`. Keep PORT and DIST aligned with your preview if changing their defaults. Avoid simultaneous runs.

The ledger uses a stable zero-based local index. The first 464 entries follow the manifest and include their separate MicroProse IDs. The last six are extra pack scripts. Their presence in a configured duel does not establish campaign availability. The inventory checks names, Oracle IDs and print IDs against cached [MTGJSON sets](https://mtgjson.com/downloads/all-sets/). The Astral set uses [PAST](https://mtg.wtf/set/past). Resolve timing questions against [Magic rules](https://magic.wizards.com/en/rules) and account for the game’s digital implementations.

Look in `.validation/<RUN>/ledger.json` for actual and expected values, seed, files and status. Each `<card>-<attempt>-<setup>.json` records full setup and actions. Its shots correspond to JPEGs with matching suffixes. A pass covers the named checks only. Fallback artwork is recorded separately from pending image loads. Review unexpected UI states and blocked runs directly before attributing a defect to a card.

To check save compatibility, use a retained production build of the older game to create synthetic saves first. Serve each build with its matching DIST and PORT. Use a fresh run name for the restore.

```sh
DIST=.validation/previous PORT=42194 RUN=legacy SAVE_MODE=capture node tools/duel-validation/run.cjs
RUN=resume SAVE_MODE=restore node tools/duel-validation/run.cjs
```

The save check includes Battering Ram banding, Blaze of Glory targeting, Gaea’s Liege and Eye for an Eye. It compares the board, players, stack, active seat and phase, takes a real UI action and verifies a second save and reload. It exercises only synthetic duel histories.

After capturing the synthetic saves, run `LOAD_FROM=.validation/legacy node tools/duel-validation/campaign.cjs` against the candidate preview. The suite covers wins, losses, concession, freeplay, altered stakes, permanent ownership changes, old and restored saves, lair recovery and Arzakon. It uses synthetic decks and fresh storage. It compares the outcome dialog, campaign state after Continue Campaign and the persisted IndexedDB record. Omitting LOAD_FROM skips the old snapshot case. Inspect `.validation/campaign/summary.json` and the per-scenario records. Pass scenario names as arguments to replay only those cases. Use CAMPAIGN_RUN to keep separate evidence directories.
