import { Command } from "commander";
import { armCacheSummary } from "../core/cache.js";
import {
  allDeployableRegions,
  buildCompareTable,
  compareColumnLabel,
  compareLegendLine,
  parseSkuList,
  scanCompare,
  sortCompareRowsForTable,
} from "../core/compare.js";
import {
  allSupportedRegions,
  buildCompareResourceTable,
  compareResourceColumnLabel,
  compareResourceLegendLine,
  parseResourceTargetList,
  scanCompareResources,
  sortCompareResourceRowsForTable,
} from "../core/compareResource.js";
import { c, colorEnabled } from "../core/color.js";
import {
  compareStorageTargets,
  parseStorageTargets,
  STORAGE_COMPARE_MARK,
} from "../core/compareStorage.js";
import { exitWithError, ValidationError } from "../core/errors.js";
import { filterByGeography, listLocations, resolveGeography } from "../core/geo.js";
import { printInfo, printJson, printTable } from "../core/output.js";
import {
  addJsonCompatibilityOptions,
  addOutputOption,
  isJsonOutput,
  isScriptOutput,
  resolveOutputMode,
} from "../core/outputMode.js";
import { buildCompareResourcePayload } from "../core/payloads.js";
import { loadPolicyCheck, type PolicySummary } from "../core/policy.js";

/**
 * `azw compare vm B1s,B2s,D2s_v5 --eu` — matrix of deployability verdicts
 * across regions × VM sizes (0.4.5).
 *
 * `azw compare resource storage-account,key-vault,aks --eu` — the same matrix
 * shape for generic resource availability verdicts (0.4.9).
 *
 * `value` and `name` are rejected as validation errors: a comparison has no
 * single script value or one-name-per-line meaning.
 */
export function createCompareCommand(): Command {
  const cmd = new Command("compare").description(
    "Compare VM sizes, resource types, or Storage configurations across regions.",
  );

  const vm = new Command("vm")
    .description("Matrix of deployability verdicts for several VM sizes across regions.")
    .argument("<skus>", "Comma-separated VM SKU list (e.g. B1s,B2s,D2s_v5)")
    .option("--region <name>", "Scope to a single region")
    .option("--eu", "Shortcut for --geography Europe")
    .option("--us", "Shortcut for --geography US")
    .option("--asia", "Shortcut for --geography 'Asia Pacific'")
    .option("--geography <group>", "Filter by geographyGroup", "all")
    .option("--concurrency <n>", "Parallel ARM calls (default 16)", "16")
    .option("--no-policy", "Skip Azure Policy allowed-location checks")
    .option("--refresh", "Bypass cached ARM location/SKU data")
    .action(async (skus: string, opts) => {
      await runCompareVmAction(skus, opts);
    });
  addOutputOption(addJsonCompatibilityOptions(vm, "Machine-readable JSON output"));

  const resource = new Command("resource")
    .description("Matrix of availability verdicts for several resource types across regions.")
    .argument("<targets>", "Comma-separated resource list (e.g. storage-account,key-vault,aks)")
    .option("--region <name>", "Scope to a single region")
    .option("--eu", "Shortcut for --geography Europe")
    .option("--us", "Shortcut for --geography US")
    .option("--asia", "Shortcut for --geography 'Asia Pacific'")
    .option("--geography <group>", "Filter by geographyGroup", "all")
    .option("--no-policy", "Skip Azure Policy allowed-location checks")
    .option("--refresh", "Bypass cached ARM location/provider data")
    .action(async (targets: string, opts) => {
      await runCompareResourceAction(targets, opts);
    });
  addOutputOption(addJsonCompatibilityOptions(resource, "Machine-readable JSON output"));

  const storage = new Command("storage")
    .description("Compare Storage account kind and SKU pairs across regions.")
    .argument(
      "<targets>",
      "Comma-separated kind/SKU pairs, e.g. StorageV2/Standard_LRS,StorageV2/Standard_ZRS",
    )
    .option("--region <name>", "Scope to a single region")
    .option("--eu", "Shortcut for --geography Europe")
    .option("--us", "Shortcut for --geography US")
    .option("--asia", "Shortcut for --geography 'Asia Pacific'")
    .option("--geography <group>", "Filter by geographyGroup", "all")
    .option("--no-policy", "Skip Azure Policy allowed-location checks")
    .option("--refresh", "Bypass cached ARM location data")
    .action(runCompareStorageAction);
  addOutputOption(addJsonCompatibilityOptions(storage, "Machine-readable JSON output"));

  cmd.addCommand(vm);
  cmd.addCommand(resource);
  cmd.addCommand(storage);
  return cmd;
}

async function runCompareStorageAction(
  positional: string,
  opts: {
    region?: string;
    eu?: boolean;
    us?: boolean;
    asia?: boolean;
    geography?: string;
    policy?: boolean;
    refresh?: boolean;
    json?: boolean;
    compact?: boolean;
    output?: string;
  },
): Promise<void> {
  let jsonErrors = Boolean(opts.json);
  try {
    const mode = resolveOutputMode(opts, { command: "compare storage" });
    jsonErrors = isJsonOutput(mode);
    const targets = parseStorageTargets(positional);
    if (opts.region !== undefined) {
      if (!opts.region.trim()) throw new ValidationError("Provide an Azure region name.");
      validateRegionScope(opts);
    }
    const geoInput = opts.eu
      ? "eu"
      : opts.us
        ? "us"
        : opts.asia
          ? "asia"
          : (opts.geography ?? "all");
    const geography = resolveGeography(geoInput);
    const started = Date.now();
    const list = await listLocations({
      progressLabel: `Comparing ${targets.length} Storage configurations`,
      refresh: Boolean(opts.refresh),
    });
    const locations = opts.region
      ? matchRegion(list, opts.region)
      : filterByGeography(list, geography);
    if (locations.length === 0) {
      throw new ValidationError(
        opts.region
          ? `Unknown region '${opts.region}'. Try: azw geos`
          : `No regions matched geography '${geoInput}'. Try: azw geos`,
      );
    }
    const axis = [...locations].sort((a, b) => a.name.localeCompare(b.name));
    const policy = await loadPolicyCheck({ enabled: opts.policy !== false, required: false });
    const results = await compareStorageTargets(targets, axis, policy.check);
    if (isJsonOutput(mode)) {
      printJson({
        schemaVersion: 1,
        kind: "compare",
        resourceKind: "storage",
        confidence: "availability",
        targets,
        regions: axis.map((location) => location.name),
        geography: opts.region ? null : (geography ?? "all"),
        region: opts.region ? axis[0].name : null,
        scannedAt: new Date().toISOString(),
        elapsedMs: Date.now() - started,
        cache: armCacheSummary(),
        policy: policy.summary,
        results,
      });
    } else {
      printPolicyWarning(policy.summary, mode);
      const labels = targets.map(({ accountKind, sku }) => `${accountKind}/${sku}`);
      printTable(
        axis.map((location, index) => [
          location.name,
          ...results.map((result) => STORAGE_COMPARE_MARK[result.regions[index].verdict]),
        ]),
        ["REGION", ...labels],
      );
      printInfo("A advertised · R restricted · - unlisted · ? inconclusive · P policy denied");
      for (const [index, result] of results.entries()) {
        printInfo(`${labels[index]}: ${result.advertisedCount}/${axis.length} regions advertised.`);
      }
      printInfo(
        `Confidence: availability. Allowed-location policy: ${policy.summary.checked ? "checked" : "unchecked"}.`,
      );
    }
    if (!results.some((result) => result.advertisedCount > 0)) process.exitCode = 1;
  } catch (err) {
    exitWithError(err, jsonErrors);
  }
}

export async function runCompareVmAction(
  positional: string,
  opts: {
    region?: string;
    eu?: boolean;
    us?: boolean;
    asia?: boolean;
    geography?: string;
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
    const mode = resolveOutputMode(opts, { command: "compare vm" });
    jsonErrors = isJsonOutput(mode);
    const skus = parseSkuList(positional);

    if (opts.region) validateRegionScope(opts);

    const geoInput = opts.eu
      ? "eu"
      : opts.us
        ? "us"
        : opts.asia
          ? "asia"
          : (opts.geography ?? "all");
    const geo = resolveGeography(geoInput);

    const list = await listLocations({
      progressLabel: `Comparing ${skus.length} VM size${skus.length === 1 ? "" : "s"}`,
      etaSeconds: 5,
      refresh: Boolean(opts.refresh),
    });
    const locations = opts.region ? matchRegion(list, opts.region) : filterByGeography(list, geo);
    if (locations.length === 0) {
      throw new ValidationError(
        opts.region
          ? `Unknown region '${opts.region}'. Try: azw geos`
          : `No regions matched geography '${geoInput}'. Try: azw geos`,
      );
    }

    const concurrency = Math.max(1, parseInt(opts.concurrency ?? "16", 10) || 16);
    const policy = await loadPolicyCheck({
      enabled: opts.policy !== false,
      required: false,
    });
    const {
      regionRows,
      skus: summaries,
      elapsedMs,
    } = await scanCompare({
      skus,
      locations,
      concurrency,
      refresh: Boolean(opts.refresh),
      policy: policy.check,
    });

    const anyDeployable = summaries.some((s) => s.deployableCount > 0);

    if (isJsonOutput(mode)) {
      printJson({
        schemaVersion: 1,
        kind: "compare",
        resourceKind: "vm",
        confidence: "deployability",
        skus,
        // Region axis shared by every per-SKU result below, in the same order.
        regions: regionRows.map((row) => row.location.name),
        geography: opts.region ? null : (geo ?? "all"),
        region: opts.region ? locations[0].name : null,
        scannedAt: new Date().toISOString(),
        elapsedMs,
        cache: armCacheSummary(),
        policy: policy.summary,
        results: summaries,
      });
      if (!anyDeployable) process.exit(1);
      return;
    }

    printPolicyWarning(policy.summary, mode);
    const sorted = sortCompareRowsForTable(regionRows);
    const { headers, body } = buildCompareTable(sorted, skus);
    printTable(body, headers);
    printInfo(compareLegendLine());

    console.log("");
    for (const summary of summaries) {
      const label = compareColumnLabel(summary.sku).padEnd(
        Math.max(...skus.map((s) => compareColumnLabel(s).length)),
      );
      const line = `${label}   deployable in ${summary.deployableCount}/${regionRows.length} regions`;
      printInfo(
        colorEnabled() ? (summary.deployableCount > 0 ? c.green(line) : c.red(line)) : line,
      );
    }

    if (skus.length > 1) {
      const everywhere = allDeployableRegions(sorted);
      if (everywhere.length > 0) {
        const msg = `All ${skus.length} SKUs deploy in ${everywhere.length} region${
          everywhere.length === 1 ? "" : "s"
        }: ${everywhere.join(", ")}`;
        printInfo(colorEnabled() ? c.green(c.bold(msg)) : msg);
      } else {
        const msg = "No single region can deploy every requested SKU.";
        printInfo(colorEnabled() ? c.yellow(msg) : msg);
      }
    }

    const seconds = (elapsedMs / 1000).toFixed(1);
    const footer = `Compared ${skus.length} VM size${skus.length === 1 ? "" : "s"} across ${
      regionRows.length
    } region${regionRows.length === 1 ? "" : "s"} in ${seconds}s.`;
    printInfo(colorEnabled() ? c.dim(footer) : footer);

    if (!anyDeployable) process.exit(1);
  } catch (err) {
    exitWithError(err, jsonErrors);
  }
}

export async function runCompareResourceAction(
  positional: string,
  opts: {
    region?: string;
    eu?: boolean;
    us?: boolean;
    asia?: boolean;
    geography?: string;
    policy?: boolean;
    refresh?: boolean;
    json?: boolean;
    compact?: boolean;
    output?: string;
  },
): Promise<void> {
  let jsonErrors = Boolean(opts.json);
  try {
    const mode = resolveOutputMode(opts, { command: "compare resource" });
    jsonErrors = isJsonOutput(mode);
    const targets = parseResourceTargetList(positional);

    if (opts.region) validateRegionScope(opts);

    const geoInput = opts.eu
      ? "eu"
      : opts.us
        ? "us"
        : opts.asia
          ? "asia"
          : (opts.geography ?? "all");
    const geo = resolveGeography(geoInput);

    const list = await listLocations({
      progressLabel: `Comparing ${targets.length} resource type${targets.length === 1 ? "" : "s"}`,
      etaSeconds: 5,
      refresh: Boolean(opts.refresh),
    });
    const locations = opts.region ? matchRegion(list, opts.region) : filterByGeography(list, geo);
    if (locations.length === 0) {
      throw new ValidationError(
        opts.region
          ? `Unknown region '${opts.region}'. Try: azw geos`
          : `No regions matched geography '${geoInput}'. Try: azw geos`,
      );
    }

    const policy = await loadPolicyCheck({
      enabled: opts.policy !== false,
      required: false,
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

    const anySupported = summaries.some((s) => s.supportedCount > 0);

    if (isJsonOutput(mode)) {
      printJson(
        buildCompareResourcePayload({
          targets,
          // Region axis shared by every per-target result below, in the same order.
          regions: regionRows.map((row) => row.location.name),
          geography: opts.region ? null : (geo ?? "all"),
          region: opts.region ? locations[0].name : null,
          scannedAt: new Date().toISOString(),
          elapsedMs,
          cache: armCacheSummary(),
          policy: policy.summary,
          results: summaries,
        }),
      );
      if (!anySupported) process.exit(1);
      return;
    }

    printPolicyWarning(policy.summary, mode);
    const sorted = sortCompareResourceRowsForTable(regionRows);
    const { headers, body } = buildCompareResourceTable(sorted, targets);
    printTable(body, headers);
    printInfo(compareResourceLegendLine());

    console.log("");
    for (const summary of summaries) {
      const label = compareResourceColumnLabel(summary.target).padEnd(
        Math.max(...targets.map((t) => compareResourceColumnLabel(t).length)),
      );
      const line = `${label}   supported in ${summary.supportedCount}/${regionRows.length} regions`;
      printInfo(colorEnabled() ? (summary.supportedCount > 0 ? c.green(line) : c.red(line)) : line);
    }

    if (targets.length > 1) {
      const everywhere = allSupportedRegions(sorted);
      if (everywhere.length > 0) {
        const msg = `All ${targets.length} types are supported in ${everywhere.length} region${
          everywhere.length === 1 ? "" : "s"
        }: ${everywhere.join(", ")}`;
        printInfo(colorEnabled() ? c.green(c.bold(msg)) : msg);
      } else {
        const msg = "No single region advertises every requested type.";
        printInfo(colorEnabled() ? c.yellow(msg) : msg);
      }
    }

    const seconds = (elapsedMs / 1000).toFixed(1);
    const footer = `Compared ${targets.length} resource type${targets.length === 1 ? "" : "s"} across ${
      regionRows.length
    } region${regionRows.length === 1 ? "" : "s"} in ${seconds}s.`;
    printInfo(colorEnabled() ? c.dim(footer) : footer);

    if (!anySupported) process.exit(1);
  } catch (err) {
    exitWithError(err, jsonErrors);
  }
}

function printPolicyWarning(
  policy: PolicySummary,
  mode: ReturnType<typeof resolveOutputMode>,
): void {
  if (isScriptOutput(mode)) return;
  if (!policy.error) return;
  process.stderr.write(`Azure Policy was not checked: ${policy.error}\n`);
}

function validateRegionScope(opts: {
  eu?: boolean;
  us?: boolean;
  asia?: boolean;
  geography?: string;
}): void {
  const conflicting = [
    opts.eu && "--eu",
    opts.us && "--us",
    opts.asia && "--asia",
    opts.geography && opts.geography !== "all" && `--geography ${opts.geography}`,
  ].filter(Boolean);
  if (conflicting.length > 0) {
    throw new ValidationError(
      `--region scopes to a single region and can't be combined with ${conflicting.join(", ")}.`,
    );
  }
}

function matchRegion(locations: Awaited<ReturnType<typeof listLocations>>, region: string) {
  const normalized = region.trim().toLowerCase();
  return locations.filter((l) => l.name.toLowerCase() === normalized);
}
