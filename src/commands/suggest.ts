import { Command } from "commander";
import { armCacheSummary } from "../core/cache.js";
import {
  allSupportedRegionRows,
  closestMissSummary,
  compareResourceColumnLabel,
  parseResourceTargetList,
  scanCompareResources,
} from "../core/compareResource.js";
import { exitWithError, ValidationError } from "../core/errors.js";
import { explainVmVerdict } from "../core/explain.js";
import { filterByGeography, listLocations, resolveGeography } from "../core/geo.js";
import { printInfo, printJson } from "../core/output.js";
import {
  addJsonCompatibilityOptions,
  addOutputOption,
  isJsonOutput,
  resolveOutputMode,
} from "../core/outputMode.js";
import { buildSuggestPayload, buildSuggestResourcePayload } from "../core/payloads.js";
import { scanRegions, sortVerdicts } from "../core/scan.js";
import { normalizeSku } from "../core/sku.js";
import {
  chooseResourceSuggestion,
  chooseSuggestion,
  knownPlaces,
  resolvePlace,
} from "../core/suggest.js";
import { loadPolicyCheck } from "../core/policy.js";

export function createSuggestCommand(): Command {
  const cmd = new Command("suggest")
    .description(
      "Suggest one region with a reason. Canonical: `azw suggest vm <sku>` / `azw suggest resource <types>`.",
    )
    .argument("[kindOrSku]", "Canonical kind `vm` or `resource`, or VM SKU shortcut")
    .argument(
      "[target]",
      "VM SKU for `azw suggest vm B1s`, or resource list for `azw suggest resource storage-account,aks`",
    )
    .option("--sku <sku>", "VM SKU (alternative to positional)")
    .option("--eu", "EU only")
    .option("--us", "US only")
    .option("--asia", "Asia Pacific only")
    .option("--geography <group>", "geographyGroup filter", "all")
    .option("--near <city>", "Prefer regions near a known city, e.g. Luxembourg")
    .option("--concurrency <n>", "Parallel ARM calls (default 16)", "16")
    .option("--no-policy", "Skip Azure Policy allowed-location checks")
    .option("--refresh", "Bypass cached ARM location/SKU data")
    .action(async (kindOrSku: string | undefined, target: string | undefined, opts) => {
      if (kindOrSku === "resource") {
        await runSuggestResourceAction(target, opts);
        return;
      }
      await runSuggestAction(resolveVmTarget(kindOrSku, target, opts.sku, "suggest"), opts);
    });
  addOutputOption(addJsonCompatibilityOptions(cmd, "Machine-readable JSON output"));
  return cmd;
}

export async function runSuggestAction(
  rawSku: string | undefined,
  opts: {
    eu?: boolean;
    us?: boolean;
    asia?: boolean;
    geography?: string;
    near?: string;
    concurrency?: string;
    policy?: boolean;
    refresh?: boolean;
    json?: boolean;
    compact?: boolean;
    output?: string;
  },
): Promise<void> {
  let jsonErrors = Boolean(opts.json);
  try {
    const mode = resolveOutputMode(opts, { allowValue: true, command: "suggest" });
    jsonErrors = isJsonOutput(mode);
    if (!rawSku) throw new ValidationError("Missing SKU. Try: azw suggest vm B1s --eu");
    const sku = normalizeSku(rawSku);

    const nearInput = opts.near ? String(opts.near) : "";
    const near = nearInput ? resolvePlace(nearInput) : null;
    if (nearInput && !near) {
      throw new ValidationError(
        `Unknown --near city '${nearInput}'. Known values: ${knownPlaces().join(", ")}`,
      );
    }

    const geoInput = opts.eu
      ? "eu"
      : opts.us
        ? "us"
        : opts.asia
          ? "asia"
          : (opts.geography ?? "all");
    const geo = resolveGeography(geoInput);
    const all = await listLocations({
      progressLabel: `Suggesting region for ${sku}`,
      etaSeconds: 5,
      refresh: Boolean(opts.refresh),
    });
    const locations = filterByGeography(all, geo);
    if (locations.length === 0) {
      throw new ValidationError(`No regions matched geography '${geoInput}'.`);
    }

    const concurrency = Math.max(1, parseInt(opts.concurrency ?? "16", 10) || 16);
    const policy = await loadPolicyCheck({
      enabled: opts.policy !== false,
      required: true,
    });
    const { rows: raw, elapsedMs } = await scanRegions({
      sku,
      locations,
      concurrency,
      refresh: Boolean(opts.refresh),
      policy: policy.check,
    });
    const rows = sortVerdicts(raw);
    const suggestion = chooseSuggestion(rows, near);

    if (!suggestion) {
      if (isJsonOutput(mode)) {
        printJson(
          buildSuggestPayload({
            sku,
            geography: geo ?? "all",
            near: nearInput || null,
            elapsedMs,
            cache: armCacheSummary(),
            policy: policy.summary,
            suggestion: null,
          }),
        );
        process.exit(1);
      }
      process.stderr.write(`No region can deploy ${sku} right now.\n`);
      const closest = rows[0];
      if (closest) {
        process.stderr.write(`Why: ${explainVmVerdict(sku, closest).reason}\n`);
      }
      process.exit(1);
    }

    if (isJsonOutput(mode)) {
      printJson(
        buildSuggestPayload({
          sku,
          geography: geo ?? "all",
          near: nearInput || null,
          elapsedMs,
          cache: armCacheSummary(),
          policy: policy.summary,
          suggestion,
        }),
      );
      return;
    }

    printInfo(suggestion.row.region);
    if (mode !== "value") printInfo(suggestion.reason);
  } catch (err) {
    exitWithError(err, jsonErrors);
  }
}

/**
 * `azw suggest resource storage-account,key-vault --eu [--near <city>]` —
 * one human recommendation with a reason. Candidates are the regions where
 * every requested type is `RESOURCE_SUPPORTED`; scoring is proximity-based
 * (resource rows carry no quota signal), so `--near` ranks by distance and
 * otherwise the stable region axis order wins. The reason always states the
 * availability-not-deployability caveat.
 */
export async function runSuggestResourceAction(
  rawTargets: string | undefined,
  opts: {
    eu?: boolean;
    us?: boolean;
    asia?: boolean;
    geography?: string;
    near?: string;
    policy?: boolean;
    refresh?: boolean;
    sku?: string;
    json?: boolean;
    compact?: boolean;
    output?: string;
  },
): Promise<void> {
  let jsonErrors = Boolean(opts.json);
  try {
    const mode = resolveOutputMode(opts, { allowValue: true, command: "suggest resource" });
    jsonErrors = isJsonOutput(mode);
    if (opts.sku) {
      throw new ValidationError("--sku is VM-only and cannot be combined with resource targets.");
    }
    const targets = parseResourceTargetList(rawTargets ?? "", "suggest resource");

    const nearInput = opts.near ? String(opts.near) : "";
    const near = nearInput ? resolvePlace(nearInput) : null;
    if (nearInput && !near) {
      throw new ValidationError(
        `Unknown --near city '${nearInput}'. Known values: ${knownPlaces().join(", ")}`,
      );
    }

    const geoInput = opts.eu
      ? "eu"
      : opts.us
        ? "us"
        : opts.asia
          ? "asia"
          : (opts.geography ?? "all");
    const geo = resolveGeography(geoInput);
    const all = await listLocations({
      progressLabel: `Suggesting region for ${targets.length} resource type${
        targets.length === 1 ? "" : "s"
      }`,
      etaSeconds: 5,
      refresh: Boolean(opts.refresh),
    });
    const locations = filterByGeography(all, geo);
    if (locations.length === 0) {
      throw new ValidationError(`No regions matched geography '${geoInput}'.`);
    }

    const policy = await loadPolicyCheck({
      enabled: opts.policy !== false,
      required: true,
    });
    const {
      regionRows,
      targets: summaries,
      elapsedMs,
    } = await scanCompareResources({
      targets,
      locations,
      refresh: Boolean(opts.refresh),
      policy: policy.check,
    });

    const candidates = allSupportedRegionRows(regionRows).map((row) => row.location);
    const suggestion = chooseResourceSuggestion(candidates, targets.length, near);

    if (!suggestion) {
      if (isJsonOutput(mode)) {
        printJson(
          buildSuggestResourcePayload({
            targets,
            resolved: summaries.map((s) => s.resolved),
            geography: geo ?? "all",
            near: nearInput || null,
            elapsedMs,
            cache: armCacheSummary(),
            policy: policy.summary,
            suggestion: null,
          }),
        );
        process.exit(1);
      }
      process.stderr.write("No scanned region advertises every requested resource type.\n");
      const miss = closestMissSummary(summaries);
      if (miss) {
        process.stderr.write(
          `Why: ${compareResourceColumnLabel(miss.target)} is supported in ${miss.supportedCount} of ${regionRows.length} scanned regions.\n`,
        );
      }
      process.exit(1);
    }

    if (isJsonOutput(mode)) {
      printJson(
        buildSuggestResourcePayload({
          targets,
          resolved: summaries.map((s) => s.resolved),
          geography: geo ?? "all",
          near: nearInput || null,
          elapsedMs,
          cache: armCacheSummary(),
          policy: policy.summary,
          suggestion,
        }),
      );
      return;
    }

    printInfo(suggestion.location.name);
    if (mode !== "value") printInfo(suggestion.reason);
  } catch (err) {
    exitWithError(err, jsonErrors);
  }
}

function resolveVmTarget(
  kindOrSku: string | undefined,
  target: string | undefined,
  skuOption: string | undefined,
  verb: string,
): string | undefined {
  if (skuOption) return skuOption;
  if (!kindOrSku) return undefined;
  if (kindOrSku === "vm") return target;
  if (target) {
    throw new ValidationError(
      `Unsupported ${verb} kind '${kindOrSku}'. Use: azw ${verb} vm ${target}`,
    );
  }
  return kindOrSku;
}
