# Changelog

[README](README.md) · [GitHub releases](https://github.com/VidGuiCode/az-where/releases)

## Unreleased

- Add `azw check app-service --sku B1 --region francecentral` to report live instance quota for an exact App Service plan SKU. The result distinguishes remaining quota, exhausted quota, missing or ambiguous evidence, and allowed-location policy denial.

## 0.6.0

- Add `azw check postgres --tier GeneralPurpose --sku Standard_D2ds_v5 --region francecentral` for one PostgreSQL Flexible Server compute tier and SKU. The subscription-scoped check distinguishes advertised, restricted, unlisted, and inconclusive capability evidence and reports allowed-location policy separately.

## 0.5.4

- Add `azw pick storage --kind StorageV2 --sku Standard_ZRS --eu -o value` to select the first advertised, policy-allowed region by ARM name. JSON includes the selected evidence or `picked: null` when no region qualifies.
- Remove the redundant npm `prepare` script that triggered install-script warnings when updating from the release tarball.

## 0.5.3

- `azw verify` checks literal Storage account kinds and SKUs in Terraform and Bicep with the same subscription-scoped catalog, allowed-location policy, and availability verdicts as `azw check storage`.
- Report Storage checks and skips in the optional `storageAccounts` JSON section. The VM and generic resource findings retain their existing fields, including generic availability for Storage accounts. A checked Storage verdict other than `STORAGE_SKU_ADVERTISED` exits `1`. Skips alone exit `0`.

## 0.5.2

- Add `azw compare storage "StorageV2/Standard_LRS,StorageV2/Standard_ZRS" --eu` to compare Storage configurations across regions with one catalog read.
- Show advertised, restricted, unlisted, inconclusive, and policy-denied results in the matrix. JSON retains the request order, shared region axis, per-cell evidence, and verdict counts. [Storage comparison contract](docs/json-contracts.md#storage-comparison)

## 0.5.1

- Add `azw availability storage --kind StorageV2 --sku Standard_ZRS --eu` to scan regions for one Storage configuration, with the same evidence and policy rules as `check storage`.
- Read the subscription’s Storage catalog once per scan. JSON retains all evaluated regions, and `-o name` prints only advertised region names.

## 0.5.0

- Add `azw check storage --kind StorageV2 --sku Standard_ZRS --region westeurope` for a subscription-scoped Storage SKU and location check with allowed-location policy evidence.
- Report listed, restricted, unlisted, and inconclusive catalog results in terminal output, JSON, and verdict-only mode. See the [Storage JSON contract](docs/json-contracts.md#storage-check).

## 0.4.10

### Pick or recommend a shared region

- `azw pick resource storage-account,key-vault --eu -o value` prints the first region that advertises every requested type. `azw suggest resource storage-account,key-vault --eu --near Luxembourg` recommends a shared region with a reason and uses proximity where coordinates are available.
- Both commands accept aliases and full ARM resource types. They return availability results from the provider catalog and exit `1` if no region matches every type. See the [resource pick and suggest payloads](docs/json-contracts.md#resource-pick-and-suggest) for script output, supported flags, and failure details.

### Tooling

- Fixed `npm run verify-pack` on npm 11 when `allow-scripts` is configured. The temporary install now clears the inherited setting.

## 0.4.9

### Resource Comparison

- `azw compare resource storage-account,key-vault,aks --eu` renders a region × type matrix of generic resource availability verdicts, mirroring `compare vm` (0.4.5) with the resource vocabulary (`RESOURCE_SUPPORTED` / `RESOURCE_NOT_SUPPORTED` / `POLICY_DENIED`) and `availability` confidence on every row — a comparison never claims deployability.
- Targets accept the same friendly aliases and raw Azure resource types as `availability resource`. They are validated, deduplicated case-insensitively on the resolved resource type (alias and raw forms of the same type collapse to the first form given), and capped at 30 per invocation — all before any Azure call. `--output value` and `--output name` are rejected as validation errors, exactly like `compare vm`.
- Cost stays flat: the matrix reuses the provider-catalog engine split out in 0.4.8 (`classifyResourceType` + `listProviderCatalog`), so comparing N types makes one shared catalog call per run — the same as a single `check resource` scan. There is no `--concurrency` flag because there is nothing to parallelize.
- Stable JSON contract (`kind: "compare"`, `resourceKind: "resource"`, `confidence: "availability"`, additive at `schemaVersion: 1`, built through `src/core/payloads.ts`): a shared `regions` string axis plus one `results[]` entry per target in request order carrying `target`, `resolved` (`{input, resourceType, alias, namespace, typePath}`), full per-region verdict rows aligned to the axis, `supportedRegions`, `supportedCount`, and `verdictCounts`. The VM compare payload is untouched.
- Human table sorts regions where every requested type is supported to the top, then by per-region coverage, with a legend that states the availability-not-deployability caveat and a per-type `supported in X/Y regions` summary; with several targets it names the regions where all of them are supported (or reports that none exists).
- Scope flags match `availability resource` (`--region`, `--eu`, `--us`, `--asia`, `--geography`, `--no-policy`, `--refresh`). Exit `1` when no requested type is supported in any region; the payload is still printed.

## 0.4.8

### Verify Generic Resources

- `azw verify` now checks common generic resources inside Terraform/Bicep files, not just VMs: `azurerm_storage_account`, `azurerm_key_vault`, `azurerm_linux_web_app` / `azurerm_windows_web_app` / `azurerm_app_service` and the function-app variants, `azurerm_service_plan`, `azurerm_kubernetes_cluster`, and `azurerm_postgresql_flexible_server`, plus their `Microsoft.*` Bicep equivalents over the standard resource aliases (`Microsoft.Storage/storageAccounts`, `Microsoft.KeyVault/vaults`, `Microsoft.Web/sites`, `Microsoft.Web/serverfarms`, `Microsoft.ContainerService/managedClusters`, `Microsoft.DBforPostgreSQL/flexibleServers`).
- Generic pairs run through the same provider-catalog engine as `azw check resource`: verdict rows, evidence (`providerRegistered`, `typeLocationCount`, `notSupportedCause`), and explanations are identical, and every row carries `confidence: "availability"` — generic rows never claim deployability.
- The Terraform/Bicep type mapping is one curated table (`IAC_GENERIC_RESOURCE_TYPES` in `src/core/iac.ts`) whose Bicep side is derived from the resource alias table; a sync test forces every alias to also have a Terraform mapping, so new aliases are conscious decisions.
- Cost stays flat: all generic pairs share one cached provider-catalog call per run (one live call with `--refresh`), independent of how many resources or types the files contain; VM pairs keep their per-region grouping from 0.4.7.
- Human output adds a `Generic resources (availability, not deployability)` table showing the alias, verdict, and confidence, `Reason`/`Hint` lines for blocked pairs, its own blocker summary, and a footer reporting both VM and generic counts. Dynamic locations on mapped types become skipped findings with the raw expression echoed, exactly like VMs; unmapped resource types stay ignored.
- Stable JSON contract: a new additive `genericResources` section (`seen`, `checked`, `skipped`, `supportedCount`, `verdictCounts`, `results`, `skippedFindings`) at `schemaVersion: 1` — the VM `summary` / `results` / `skipped` fields keep their exact 0.4.7 meaning, and the section is present with zeros and empty arrays when a run has no generic resources.
- Exit codes: `1` when any checked pair is blocked — a blocked VM pair, or a generic resource that is `RESOURCE_NOT_SUPPORTED` or `POLICY_DENIED` in its region; skips and runs with nothing statically checkable still exit `0`.

### CI

- Bump `actions/checkout` and `actions/setup-node` to `@v5` in the CI and release workflows, ahead of `ubuntu-latest` moving to Ubuntu 26 on 2026-10-19.

## 0.4.7

### IaC Preflight

- Add `azw verify <files...>` to preflight Terraform (`.tf`) and Bicep (`.bicep`) files before `terraform apply` or a Bicep deployment: it parses every statically-known VM `location + size` pair and runs it through the same deployability checks as `azw check vm` (policy, SKU offers, subscription restrictions, live vCPU quota).
- Only literal values are checked. Dynamic expressions — `var.location`, `"${var.size}"` interpolation, `resourceGroup().location`, param references — are reported as skipped findings with the raw expression echoed and the `file:line`, never guessed. This is a preflight, not a linter: no syntax validation, no module/source following, no variable evaluation.
- VM coverage in this release: Terraform `azurerm_linux_virtual_machine`, `azurerm_windows_virtual_machine`, legacy `azurerm_virtual_machine` (`vm_size`), and the linux/windows/orchestrated `*_virtual_machine_scale_set` types; Bicep `Microsoft.Compute/virtualMachines` and `virtualMachineScaleSets`. Scale-set capacity multiplies the vCPU requirement (`capacity: 3` on a 2-vCPU size needs 6 free vCPUs); dynamic capacity is checked as a single instance.
- Location literals match ARM region names case-insensitively and display names like `West Europe`; unmatched literals become `unknown-region` skips.
- One or more files are accepted (`azw verify main.tf vm.tf`, shell globs included); duplicate paths are checked once. Verifying N pairs costs O(regions): pairs are grouped by region and each region makes one cached SKU-catalog call plus one live usage call, mirroring `compare vm`.
- Human output prints one row per resource in source order with the verdict glyphs, `Reason`/`Hint` lines for blocked pairs, a blocker summary, and a skipped-resources list pointing at each `file:line`.
- Stable JSON contract (`kind: "verify"`): `files`, `formats`, a `summary` (`resources`, `checked`, `skipped`, `deployableCount`, `verdictCounts`), one `results[]` row per checked pair carrying source metadata plus the pinned 16-field verdict row and an `explanation`, and a `skipped[]` findings list (`dynamic-location`, `dynamic-sku`, `unknown-region`).
- Exit codes: `1` only when a checked pair is blocked; skipped resources and runs where nothing was statically checkable exit `0` with a warning, so variable-driven files stay a warning rather than a CI gate. `--output value` and `--output name` are rejected as validation errors before any Azure call; file validation (missing file, wrong extension, `.tf.json`) also fails fast with exit `3`.
- Verify is VM-only in this release; checking generic resource types inside IaC files is deferred until resource verdicts mature (see roadmap).

## 0.4.6

### Check Explanations

- `azw check vm` and `azw check resource` now print a factual `Reason` line (plus an actionable `Hint` when one exists) under the verdict table, built from evidence observed during the check — quota shortfalls, ARM restriction reason codes, policy reasons, same-series sizes offered, or the ARM failure that made quota unknown.
- Verdict rows carry the evidence the reasons are built from: `requiredVcpus`, `skuRestrictions`, `familySizesOffered`, and `errorDetail` on VM rows, and `providerRegistered`, `typeLocationCount`, and `notSupportedCause` (`provider-not-found` / `type-not-found` / `region-not-advertised`) on resource rows — all additive, `null` when unused.
- `QUOTA_UNKNOWN` now distinguishes a missing usage row from a failed ARM call; the failed call's concise, secret-free summary is kept instead of being discarded.
- Availability footers summarize blockers (`Blocked: 2 policy-denied, 1 quota-full…`) when nothing deploys, and `pick` / `suggest` failure messages add a `Why:` sentence from the closest-miss region.
- Explanations stay factual: generic resource explanations always state that the verdict is availability, not deployability, and never claim a region can host a deployment.
- Shared wording lives in one module (`src/core/explain.ts`), so check output, footers, failure messages, and JSON never drift apart.

### Stable JSON Contracts

- Document the stable JSON shapes for `availability vm`, `availability resource`, `check vm`, `check resource`, `pick vm`, and `suggest vm` in [docs/json-contracts.md](docs/json-contracts.md): envelope fields, row fields, verdict vocabulary, confidence semantics, exit codes, and the additive-only evolution rule at `schemaVersion: 1`.
- `check vm` / `check resource` JSON carries a top-level `explanation` object (`code`, `reason`, `hint`) mirroring the human output for agents and scripts.
- All six payloads are now built by shared payload builders (`src/core/payloads.ts`) and pinned by contract tests asserting every top-level field name and order; live variants run under `AZW_LIVE=1`.
- Correct the command-standard verdict vocabulary to the implemented codes: the quota-exhausted verdict is `FULL` (older notes called it `QUOTA_FULL`), and `LOCATION_SUPPORTED` / `SKU_SUPPORTED` / `UNKNOWN_SERVICE_RULES` are marked reserved, not emitted.
- No existing JSON field was renamed or removed; every change is additive.

## 0.4.5

### VM Comparison

- Add `azw compare vm B1s,B2s,D2s_v5 --eu` for a matrix of deployability verdicts across regions and VM sizes, combining Azure Policy, subscription restrictions, SKU offers, and live vCPU quota per cell.
- Cost stays flat in the number of sizes: the per-region SKU catalog ARM call already lists every offered size, so comparing several SKUs makes the same calls as a single-SKU availability scan.
- Stable JSON contract for agents and scripts choosing fallback sizes: a shared `regions` axis plus one result per SKU (in the order requested) carrying `family`, `vcpus`, `memoryGiB`, per-region verdict cells, `deployableRegions`, `deployableCount`, and `verdictCounts`.
- Human table puts regions where every requested size deploys first, then ranks by how many sizes deploy there; a legend and a per-SKU `deployable in X/Y regions` summary explain the glyphs.
- `--output table|json|compact` supported; `value` and `name` are rejected as validation errors before any Azure call because a comparison has no single script value.
- Scope and scan flags match `availability vm`: `--region`, `--eu`, `--us`, `--asia`, `--geography`, `--concurrency`, `--no-policy`, `--refresh`.
- SKU lists are normalized (`B1s` → `Standard_B1s`), deduplicated, capped at 30 sizes per invocation, and validated before Azure calls.
- Compare is VM-only in this release; resource comparison is deferred (see roadmap 0.4.6+).

## 0.4.4

### Environment Doctor

- Add `azw doctor` to verify local prerequisites before any Azure scan: Azure CLI installed, a supported `az` version (minimum 2.11.0), an active login, a default subscription, and a mintable ARM token.
- Render a clear pass/fail checklist; failed checks carry an actionable hint (install URL, `az login`, `az account set`, `az upgrade`), and checks that cannot run are shown as skipped with the reason.
- Add `-o json` / `-o compact` output with a stable per-check shape (`id`, `label`, `status`, `detail`, `hint`, optional `fields`) plus top-level `ok`, `passed`, `failed`, and `skipped` counters for scripts and agents.
- Exit with code `4` when any prerequisite fails so CI can gate on doctor without parsing output; `0` means the environment is ready to scan.
- Never print or serialize the bearer token: the ARM token check reports only mint success, expiry, and tenant metadata.
- `value` and `name` output modes are rejected as validation errors before any Azure calls, matching the command-standard opt-in rule.

## 0.4.3

### Resource Discovery

- Add `azw resources` to list Azure resource types you can pass to `availability resource` / `check resource`, with `--namespace` and `--grep` filters and `table` / `json` / `name` output.
- Reuse the provider catalog that resource scans already download and cache, so discovery adds no new Azure round-trips on a warm cache.
- Reverse-map friendly aliases (e.g. `storage-account`) onto their Azure resource types in the listing.

### Release Automation

- Add a tag-triggered GitHub Action that typechecks, tests, packs, and publishes the release tarball on every `v*` tag push, so releases no longer depend on a manual local pack-and-upload.

## 0.4.2

### Output Hardening

- Tighten `--output` / `-o` validation so `value` and `name` modes are accepted only on commands where they have a stable script-safe meaning.
- Improve unsupported output-mode errors with command-specific supported-mode lists.
- Treat compact shorthand forms such as `-ocompact` as machine output so progress, color, and update banners stay suppressed.
- Keep policy warning noise out of script output modes while preserving policy metadata in JSON responses.
- Add resolver and CLI smoke tests for output-mode aliases and unsupported combinations.
- Smoke-test canonical generic resource checks against live ARM provider metadata and Azure Policy behavior.

### Self-Update Fix

- Fix `azw update` failing with `spawn EINVAL` on Windows under Node 18.20 / 20.12 / 22+, where spawning `npm.cmd` without a shell is blocked. The install now runs through a shell on Windows only, and the release tag is validated as plain semver before npm is invoked.

### Reliability Foundation

- Build automatically before the test run via a `pretest` hook so smoke tests can never pass against a stale `dist/`.
- Lock the machine-facing contract with tests: the JSON error envelope (`status`, `code`, `message`, `details`) and the per-error exit codes are now pinned against accidental drift.
- Gate the live ARM smoke tests behind `AZW_LIVE=1` so they run on demand against a logged-in subscription without affecting the default test run.

## 0.4.1

### Syntax Polish

- Teach canonical availability syntax first in top-level help by listing `availability`, `check`, `pick vm`, and `suggest vm` ahead of legacy VM shortcuts.
- Clarify `pick` and `suggest` argument help so `vm <sku>` is the documented shape while `pick <sku>` and `suggest <sku>` remain compatibility shortcuts.
- Update legacy command descriptions to point users toward canonical `azw availability vm <sku>` syntax.

## 0.4.0

### Availability Discovery Foundation

- Add canonical syntax for VM availability, picks, and suggestions: `azw availability vm <sku>`, `azw pick vm <sku>`, and `azw suggest vm <sku>`.
- Add `azw check vm <sku> --region <region>` for one-region VM deployability verdicts.
- Add generic resource availability checks with friendly aliases, including `storage-account`, `key-vault`, `web-app`, `app-service-plan`, `aks`, and `postgres-flexible-server`.
- Add `azw availability resource <alias-or-type>` and `azw check resource <alias-or-type> --region <region>` for read-only resource-type availability.
- Add standard output mode flags: `--output table|json|compact|value|name` and `-o table|json|compact|value|name`.
- Keep `--json`, `--compact`, `--name`, and existing VM shortcuts as compatibility aliases.

## 0.3.7

### Pricing

- Add `azw price <sku> --region <region>` for estimated Azure retail compute pricing.
- Add `--price`, `--currency`, and `--os` to `azw available` so deployable family results can include hourly and monthly estimates.
- Add `--sort price` to put the cheapest deployable family options first.
- Pricing uses the public Azure Retail Prices API and is explicitly compute-only; disks, bandwidth, taxes, credits, and discounts are not included.

## 0.3.6

### Deployable Family Search

- Add `azw available --family <prefix>` to list VM SKUs that can actually deploy under Azure Policy, SKU restrictions, and live quota.
- Keep `azw skus --family` as discovery-only, while `available` filters to usable options by default and exposes blocked reasons with `--all`.
- Tighten quota checks so a SKU is deployable only when free family vCPU quota covers that SKU's vCPU requirement.

## 0.3.5

### Policy Accuracy

- Add Azure Policy allowed-location checks to `regions`, positional SKU scans, `pick`, `quota`, and `suggest`.
- Add `POLICY_DENIED` verdicts so policy-blocked regions are not reported as deployable.
- Add `--no-policy` for explicit opt-out and policy metadata in JSON scan outputs.

## 0.3.4

### Updater UX

- Change `azw update` into an interactive update flow that asks `Install now? [y/N]` before running `npm install -g`.
- Make bare `azw` run the same update check after help and offer the same install prompt when an update is available.
- Stop printing the automatic update banner after `azw update`, so the update message is not duplicated.

## 0.3.3

### Documentation

- Add a README "How It Works" section describing Azure CLI token minting, direct ARM HTTPS calls, and live quota behavior.
- Update architecture and roadmap docs to match the current ARM REST implementation and v0.3 release train.
- Add `TRADEMARKS.md` with the unofficial Microsoft/Azure disclaimer.

## 0.3.2

### Recommendation

- Add `azw suggest <sku>` for a human-friendly region recommendation with a short reason.
- Add `--near <city>` support backed by a built-in coordinate table, with no new runtime dependency.
- Keep `pick` script-first while `suggest --json` exposes recommendation score and factors.

## 0.3.1

### Diagnostics

- Parse ARM error responses into typed errors with HTTP status, endpoint, ARM code, and ARM message.
- Improve human hints for ARM auth/permission failures and throttling.
- Expand JSON error details for ARM failures without changing exit-code contracts.

## 0.3.0

### Performance

- Add a zero-dependency ARM cache for locations and Compute SKU list endpoints with a 10-minute TTL.
- Add `--refresh` on scan and SKU/location discovery commands to bypass cached ARM data.
- Keep quota/usage calls live so deployability decisions do not use stale quota.
- Add cache metadata to JSON outputs where cacheable ARM data is used.

## 0.2.2

### Fixes

- Bare `azw` now prints the post-help update banner instead of exiting before the update check can run.
- `azw update` now forces a fresh GitHub release check instead of trusting a still-fresh 24h cache.

## 0.2.1

### UX

- Show progress immediately during Azure token and region startup work for `regions`, positional SKU scans, `pick`, `quota`, `geos`, `where`, and `update`.
- Keep scan wording user-facing: SKU scans show `Scanning for <sku>` from startup, then switch to the per-region progress bar once the region count is known.
- Slim the README into a shorter first-run guide and fix stale concurrency/ARM wording.

## 0.2.0

### Features

- **`azw update`** verb — checks GitHub Releases for the latest published version and prints install commands (pinned tarball, always-latest via `gh`, and a PowerShell-safe one-liner). `--json` returns the same data as a machine-readable payload. No self-install — the user copies the command, so privilege elevation and global npm bin management stay visible and explicit.
- **Background version check** on every invocation. Hits `api.github.com/repos/VidGuiCode/az-where/releases/latest` with a 1.5 s timeout, caches the result for 24 h under `%LOCALAPPDATA%\az-where\version-check.json` (Windows) / `$XDG_CACHE_HOME/az-where/` (macOS/Linux). If the installed version is behind, a single dim line is written to **stderr** after the verb's output — stdout pipelines stay untouched.
- **Opt-out matrix** for the banner, in order of specificity: `--no-update-check` (this run), `AZ_WHERE_NO_UPDATE_CHECK=1` (persistent), and auto-suppression under `--json` / `--name` / `--compact` / `CI=true` / `NO_COLOR=1`. The explicit `azw update` verb bypasses all suppression except the explicit opt-outs, so `azw update --json` always attempts the check — same pattern as `npm outdated` vs `update-notifier`.

### Reliability

- Network failures during the version check are swallowed silently (`AbortSignal.timeout(1500)` + caught fetch errors). Offline shouldn't mean broken.
- Cache write failures are tolerated too — the worst case is re-fetching next run, capped at the unauth'd GitHub rate limit of 60/h/IP.

## 0.1.0

### Discovery

- New `azw skus` verb for answering "what SKU names exist that I could try?" without reading Microsoft's size docs end-to-end. One ARM call to the subscription-level skus catalog returns every VM SKU, deduped by name, with family / vCPU / RAM / regions columns. Filters: `--eu` / `--us` / `--asia` / `--geography <group>` (client-side on `locations[]`), `--family <letter>` (e.g. `B`, `D`, `E`).
- `azw skus --region <name>` fast path hits the location-scoped skus endpoint and returns in ~2–3 s instead of the ~25–40 s full-catalog scan. Rejects combining `--region` with geography flags (exit 3) rather than silently ignoring them.
- New `Spinner` class in `core/progress.ts` for indeterminate ARM calls — braille frames with live elapsed and ETA. Displays "⠋ Fetching SKU catalog · 3.2s / ~35s" and flips to "(est. ~35s)" if the real call overruns. Used by `skus` during the catalog fetch.

### Performance

- `scanRegions` talks ARM REST directly via `fetch` instead of spawning `az` per region. One `az account get-access-token` up-front, then parallel REST calls. Typical global scan drops from ~250 s to ~13 s — `az` serialises concurrent invocations on the MSAL token-cache file lock on Windows, which turned "concurrency 8" into effectively concurrency 1.
- Live progress bar now redraws every 250 ms regardless of worker progress, so the elapsed clock keeps ticking through slow ARM calls.

### Output quality

- Filter Microsoft-internal regions (`*stg` staging, `*euap` early-access preview) out of every scan — they reported `regionType: "Physical"` but no customer can deploy into them, so showing them was a bug.
- New verdict `BLOCKED_FOR_SUB` (`✗ SUB BLOCKED`) distinguishes "your subscription is blocked here" from "Azure doesn't run this SKU here" (`SKU_NOT_OFFERED`). Different problem, different fix.
- Default table folds `SKU_NOT_OFFERED` rows into a one-line `+ N regions where Azure doesn't offer <sku>` note. `--all` restores the full table. `--json` always returns every row.
- `--all` flag on `regions` and `quota`.
- `listLocations` now reads from ARM (`/locations?api-version=2022-12-01`) instead of `az account list-locations`. Unicode city names (`Gävle`, `Querétaro`) survive on Windows; previously cmd.exe's cp1252/cp850 re-encoded them into `U+FFFD` before Node saw them.
- Windows consoles (PowerShell 5.1, cp1252) also receive an ASCII-folded `LOCATION` cell as a belt-and-braces fallback — `Gävle` → `Gavle`. `--json` output keeps the original Unicode.

### Errors

- `az` missing on PATH now raises `AzNotInstalledError` with a link to the install docs and exit code 127 (was a cryptic ENOENT).

### Fixes

- `--json` on `regions` / `quota` / `pick` now actually emits JSON. Commander was routing the flag to the parent program because it was declared on both levels.
- `pick <sku>` now exits with code 1 when every region scan was ineligible (previously exited 0 with an empty string, which silently broke `$(azw pick ...)` captures in shell pipelines).
- `quota <sku>` filters to regions where the SKU is actually offered by default, so the table stops showing "0/10 free" for SKUs that aren't available there anyway. `--all` restores the full view.
- Splash screen now mentions `Requires: az login` up-front, so the first-run "not authenticated" error is traceable to its cause without reading the help text.

## 0.0.1

Initial release. The golden path (`azw B1s --eu`) works end-to-end: coloured verdict table, live progress bar, footer shortlist.

### Features

- `azw <sku>` positional shorthand, auto-prepends `Standard_` (`B1s` → `Standard_B1s`)
- `azw regions` / `azw quota` / `azw pick` / `azw geos` / `azw where` verbs
- `--eu` / `--us` / `--asia` geography shortcuts, plus `--geography <group>` for anything else
- Parallel per-region scanner (default concurrency 8) for ~10× speedup over a global `az vm list-skus`
- Live progress bar with rolling ETA on TTY; log-line fallback on `CI=true` / `NO_COLOR=1` / non-TTY
- Coloured verdict column (`✓ DEPLOY` / `✗ QUOTA FULL` / `✗ SKU NOT OFFERED` / `! QUOTA UNKNOWN`)
- `--json`, `--compact`, `--name` output formats
- Both `az-where` and `azw` bin entries installed
- Exit codes: 0 success · 1 generic / pick empty · 2 auth failure · 3 validation

### Infrastructure

- TypeScript + ESLint + Prettier + Vitest + GitHub Actions CI
- `scripts/verify-pack.sh` smoke-tests both bin names after `npm pack`
- `src/core/az.ts` — single boundary for spawning the `az` CLI; never uses `exec`
