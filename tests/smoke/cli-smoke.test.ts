import { describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, "../../dist/cli.js");
// Read version from package.json so the smoke test tracks the published
// version automatically — previously hardcoded to "0.0.1", which broke CI
// on every release bump.
const PKG_VERSION = (
  JSON.parse(readFileSync(path.resolve(__dirname, "../../package.json"), "utf-8")) as {
    version: string;
  }
).version;

function run(args: string[]): string {
  return execFileSync(process.execPath, [CLI_PATH, ...args], {
    encoding: "utf-8",
    env: { ...process.env, NO_COLOR: "1", CI: "1" },
  });
}

function runFail(args: string[]) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    encoding: "utf-8",
    env: { ...process.env, NO_COLOR: "1", CI: "1" },
  });
}

describe("CLI smoke tests", () => {
  it("exposes the App Service quota check and its named inputs", () => {
    const help = run(["check", "app-service", "--help"]);
    expect(help).toContain("instance quota");
    for (const flag of ["--sku <sku>", "--region <name>", "--no-policy", "--refresh"]) {
      expect(help).toContain(flag);
    }
  });

  it.each([["Basic", "francecentral"], ["*", "francecentral"], ["B1", " "]])(
    "rejects invalid App Service input %s / %s before querying Azure",
    (sku, region) => {
      const result = runFail(["check", "app-service", "--sku", sku, "--region", region, "-o", "json"]);
      expect(result.status).toBe(3);
      expect(result.stdout).toBe("");
      expect(JSON.parse(result.stderr)).toMatchObject({ code: "ValidationError" });
    },
  );

  it("exposes PostgreSQL check with tier, SKU, and region options", () => {
    const help = run(["check", "postgres", "--help"]);
    expect(help).toContain("--tier <tier>");
    expect(help).toContain("--sku <sku>");
    expect(help).toContain("--region <name>");
  });

  it("validates the PostgreSQL compute SKU before querying Azure", () => {
    const result = runFail([
      "check", "postgres", "--tier", "GeneralPurpose", "--sku", "D2ds_v5",
      "--region", "francecentral", "-o", "compact",
    ]);
    expect(result.status).toBe(3);
    expect(result.stdout).toBe("");
    expect(JSON.parse(result.stderr)).toMatchObject({ code: "ValidationError" });
  });

  it("exposes Storage pick and its named inputs", () => {
    const help = run(["pick", "storage", "--help"]);
    expect(help).toContain("--kind <kind>");
    expect(help).toContain("--sku <sku>");
    expect(help).toContain("--geography");
  });

  it("validates the Storage pick SKU before querying Azure", () => {
    const result = runFail(["pick", "storage", "--kind", "StorageV2", "--sku", "ZRS", "-o", "json"]);
    expect(result.status).toBe(3);
    expect(result.stdout).toBe("");
    expect(JSON.parse(result.stderr)).toMatchObject({ status: "error", code: "ValidationError" });
  });

  it("exposes compare storage with configuration pairs and geographic scope", () => {
    const output = run(["compare", "storage", "--help"]);
    expect(output).toContain("kind/SKU");
    expect(output).toContain("--geography");
  });

  it.each([
    { args: ["StorageV2", "-o", "json"], error: "kind/SKU pairs" },
    { args: ["StorageV2/Standard_LRS", "--region", "westeurope", "--eu"], error: "--region" },
    { args: ["StorageV2/Standard_LRS", "-o", "name"], error: "not supported" },
  ])("validates Storage comparisons before querying Azure ($error)", ({ args, error }) => {
    const res = runFail(["compare", "storage", ...args]);
    expect(res.status).toBe(3);
    expect(res.stdout).toBe("");
    expect(res.stderr).toContain(error);
  });

  it("exposes Storage availability with geography filters and name output", () => {
    const output = run(["availability", "storage", "--help"]);
    for (const flag of ["--kind", "--sku", "--eu", "--geography", "--name"]) {
      expect(output).toContain(flag);
    }
  });

  it("rejects conflicting Storage availability scopes before Azure calls", () => {
    const res = runFail([
      "availability", "storage", "--kind", "StorageV2", "--sku", "Standard_ZRS",
      "--region", "westeurope", "--eu", "-o", "json",
    ]);
    expect(res.status).toBe(3);
    expect(res.stdout).toBe("");
    expect(JSON.parse(res.stderr)).toMatchObject({
      code: "ValidationError",
      message: expect.stringContaining("--region"),
    });
  });

  it("exposes the Storage check with explicit kind, SKU, and region options", () => {
    const output = run(["check", "storage", "--help"]);
    expect(output).toContain("--kind <kind>");
    expect(output).toContain("--sku <sku>");
    expect(output).toContain("--region <name>");
  });

  it("rejects an invalid Storage SKU before querying Azure", () => {
    const res = runFail([
      "check", "storage", "--kind", "StorageV2", "--sku", "ZRS", "--region", "westeurope",
      "-o", "json",
    ]);
    expect(res.status).toBe(3);
    expect(res.stdout).toBe("");
    expect(JSON.parse(res.stderr)).toMatchObject({
      status: "error",
      code: "ValidationError",
      message: expect.stringContaining("Standard_ZRS"),
    });
  });

  it("shows version", () => {
    const output = run(["--version"]);
    expect(output.trim()).toBe(PKG_VERSION);
  });

  it("shows help", () => {
    const output = run(["--help"]);
    expect(output).toContain("az-where");
    expect(output).toContain("Commands");
  });

  it("lists all top-level commands", () => {
    const output = run(["--help"]);
    for (const cmd of [
      "where",
      "regions",
      "pick",
      "quota",
      "geos",
      "skus",
      "resources",
      "suggest",
      "available",
      "availability",
      "check",
      "compare",
      "verify",
      "price",
      "update",
      "doctor",
    ]) {
      expect(output).toContain(cmd);
    }
  });

  it("update command has a help screen", () => {
    const output = run(["update", "--help"]);
    expect(output).toContain("update");
    expect(output).toContain("--json");
  });

  it("skus command has a help screen with filters", () => {
    const output = run(["skus", "--help"]);
    expect(output).toContain("--eu");
    expect(output).toContain("--family");
    expect(output).toContain("--json");
  });

  it("regions command has a --sku flag and geography shortcuts", () => {
    const output = run(["regions", "--help"]);
    expect(output).toContain("--sku");
    expect(output).toContain("--eu");
    expect(output).toContain("--us");
    expect(output).toContain("--asia");
    expect(output).toContain("--all");
    expect(output).toContain("--json");
    expect(output).toContain("--name");
    expect(output).toContain("--output");
    expect(output).toContain("--no-policy");
    expect(output).toContain("--refresh");
  });

  it("quota command accepts --all", () => {
    const output = run(["quota", "--help"]);
    expect(output).toContain("--all");
    expect(output).toContain("--no-policy");
    expect(output).toContain("--refresh");
  });

  it("pick command exists and has a help screen", () => {
    const output = run(["pick", "--help"]);
    expect(output).toContain("pick");
    expect(output).toContain("--eu");
    expect(output).toContain("--no-policy");
    expect(output).toContain("--refresh");
  });

  it("pick and suggest teach the resource kind in their argument help (0.4.10)", () => {
    const pickHelp = run(["pick", "--help"]);
    expect(pickHelp).toContain("resource");
    expect(pickHelp).toContain("pick resource storage-account,aks");
    const suggestHelp = run(["suggest", "--help"]);
    expect(suggestHelp).toContain("resource");
    expect(suggestHelp).toContain("suggest resource storage-account,aks");
  });

  it("pick resource validates targets and output modes before Azure calls", () => {
    const empty = runFail(["pick", "resource"]);
    expect(empty.status).toBe(3);
    expect(empty.stderr).toContain("Missing resource list");
    expect(empty.stderr).toContain("azw pick resource");

    const bogus = runFail(["pick", "resource", "storage-account,made-up", "--eu"]);
    expect(bogus.status).toBe(3);
    expect(bogus.stderr).toContain("Unknown resource alias or invalid Azure resource type");

    const name = runFail(["pick", "resource", "storage-account", "-o", "name"]);
    expect(name.status).toBe(3);
    expect(name.stderr).toContain("--output name is not supported for pick resource");

    // A SKU-shaped token in the resource slot is a target validation error,
    // not a VM scan.
    const vm = runFail(["pick", "resource", "B1s"]);
    expect(vm.status).toBe(3);
    expect(vm.stderr).toContain("Unknown resource alias or invalid Azure resource type 'B1s'");
  });

  it("pick resource rejects --sku, which is VM-only", () => {
    const res = runFail(["pick", "resource", "aks", "--sku", "B1s"]);
    expect(res.status).toBe(3);
    expect(res.stderr).toContain("--sku is VM-only");
  });

  it("suggest resource validates targets and --near before Azure calls", () => {
    const empty = runFail(["suggest", "resource"]);
    expect(empty.status).toBe(3);
    expect(empty.stderr).toContain("Missing resource list");
    expect(empty.stderr).toContain("azw suggest resource");

    const near = runFail(["suggest", "resource", "aks", "--eu", "--near", "Atlantis"]);
    expect(near.status).toBe(3);
    expect(near.stderr).toContain("Unknown --near city 'Atlantis'");

    const name = runFail(["suggest", "resource", "storage-account", "-o", "name"]);
    expect(name.status).toBe(3);
    expect(name.stderr).toContain("--output name is not supported for suggest resource");

    const sku = runFail(["suggest", "resource", "aks", "--sku", "B1s"]);
    expect(sku.status).toBe(3);
    expect(sku.stderr).toContain("--sku is VM-only");
  });

  it("suggest command exists and has near/json flags", () => {
    const output = run(["suggest", "--help"]);
    expect(output).toContain("suggest");
    expect(output).toContain("--near");
    expect(output).toContain("--no-policy");
    expect(output).toContain("--json");
    expect(output).toContain("--output");
  });

  it("availability command exposes canonical vm and resource subcommands", () => {
    const output = run(["availability", "--help"]);
    expect(output).toContain("vm");
    expect(output).toContain("resource");
    expect(run(["availability", "vm", "--help"])).toContain("--output");
    expect(run(["availability", "resource", "--help"])).toContain("--name");
  });

  it("check command exposes vm and resource subcommands", () => {
    const output = run(["check", "--help"]);
    expect(output).toContain("vm");
    expect(output).toContain("resource");
    expect(run(["check", "vm", "--help"])).toContain("--region");
    expect(run(["check", "resource", "--help"])).toContain("--output");
  });

  it("compare command exposes the vm matrix subcommand", () => {
    const output = run(["compare", "--help"]);
    expect(output).toContain("vm");
    const vmHelp = run(["compare", "vm", "--help"]);
    expect(vmHelp).toContain("--region");
    expect(vmHelp).toContain("--eu");
    expect(vmHelp).toContain("--us");
    expect(vmHelp).toContain("--asia");
    expect(vmHelp).toContain("--geography");
    expect(vmHelp).toContain("--no-policy");
    expect(vmHelp).toContain("--refresh");
    expect(vmHelp).toContain("--output");
    expect(vmHelp).toContain("--json");
  });

  it("compare vm rejects value and name output modes before Azure calls", () => {
    const value = runFail(["compare", "vm", "B1s,B2s", "-o", "value"]);
    expect(value.status).toBe(3);
    expect(value.stderr).toContain("--output value is not supported for compare vm");

    const name = runFail(["compare", "vm", "B1s,B2s", "-o", "name"]);
    expect(name.status).toBe(3);
    expect(name.stderr).toContain("--output name is not supported for compare vm");
  });

  it("compare vm validates the SKU list before Azure calls", () => {
    const empty = runFail(["compare", "vm", ""]);
    expect(empty.status).toBe(3);
    expect(empty.stderr).toContain("Missing SKU list");

    const gap = runFail(["compare", "vm", "B1s,,B2s"]);
    expect(gap.status).toBe(3);
    expect(gap.stderr).toContain("empty entry");

    const tooMany = runFail([
      "compare",
      "vm",
      Array.from({ length: 31 }, (_, i) => `B${i}s`).join(","),
    ]);
    expect(tooMany.status).toBe(3);
    expect(tooMany.stderr).toContain("up to 30 SKUs");
  });

  it("compare vm rejects --region combined with geography flags before Azure calls", () => {
    const res = runFail(["compare", "vm", "B1s,B2s", "--region", "westeurope", "--eu"]);
    expect(res.status).toBe(3);
    expect(res.stderr).toContain("--region scopes to a single region");
  });

  it("compare command exposes the resource matrix subcommand", () => {
    const output = run(["compare", "--help"]);
    expect(output).toContain("resource");
    const resourceHelp = run(["compare", "resource", "--help"]);
    expect(resourceHelp).toContain("--region");
    expect(resourceHelp).toContain("--eu");
    expect(resourceHelp).toContain("--us");
    expect(resourceHelp).toContain("--asia");
    expect(resourceHelp).toContain("--geography");
    expect(resourceHelp).toContain("--no-policy");
    expect(resourceHelp).toContain("--refresh");
    expect(resourceHelp).toContain("--output");
    expect(resourceHelp).toContain("--json");
    // One shared provider-catalog call per run — nothing to parallelize.
    expect(resourceHelp).not.toContain("--concurrency");
  });

  it("compare resource rejects value and name output modes before Azure calls", () => {
    const value = runFail(["compare", "resource", "storage-account,aks", "-o", "value"]);
    expect(value.status).toBe(3);
    expect(value.stderr).toContain("--output value is not supported for compare resource");

    const name = runFail(["compare", "resource", "storage-account,aks", "-o", "name"]);
    expect(name.status).toBe(3);
    expect(name.stderr).toContain("--output name is not supported for compare resource");
  });

  it("compare resource validates the target list before Azure calls", () => {
    const empty = runFail(["compare", "resource", ""]);
    expect(empty.status).toBe(3);
    expect(empty.stderr).toContain("Missing resource list");

    const gap = runFail(["compare", "resource", "storage-account,,aks"]);
    expect(gap.status).toBe(3);
    expect(gap.stderr).toContain("empty entry");

    const bogus = runFail(["compare", "resource", "storage-account,made-up"]);
    expect(bogus.status).toBe(3);
    expect(bogus.stderr).toContain("Unknown resource alias or invalid Azure resource type");

    const tooMany = runFail([
      "compare",
      "resource",
      Array.from({ length: 31 }, (_, i) => `Microsoft.Nonsense/type${i}`).join(","),
    ]);
    expect(tooMany.status).toBe(3);
    expect(tooMany.stderr).toContain("up to 30 resource types");
  });

  it("compare resource rejects --region combined with geography flags before Azure calls", () => {
    const res = runFail([
      "compare",
      "resource",
      "storage-account,aks",
      "--region",
      "westeurope",
      "--eu",
    ]);
    expect(res.status).toBe(3);
    expect(res.stderr).toContain("--region scopes to a single region");
  });

  it("verify command has a help screen with file arguments and no scope flags", () => {
    const output = run(["verify", "--help"]);
    expect(output).toContain("verify");
    expect(output).toContain(".tf");
    expect(output).toContain(".bicep");
    expect(output).toContain("--no-policy");
    expect(output).toContain("--refresh");
    expect(output).toContain("--output");
    expect(output).toContain("--json");
    // Regions come from the files — verify has no geography scope flags.
    expect(output).not.toContain("--eu");
  });

  it("verify rejects value and name output modes before Azure calls", () => {
    const value = runFail(["verify", "main.tf", "-o", "value"]);
    expect(value.status).toBe(3);
    expect(value.stderr).toContain("--output value is not supported for verify");

    const name = runFail(["verify", "main.tf", "-o", "name"]);
    expect(name.status).toBe(3);
    expect(name.stderr).toContain("--output name is not supported for verify");
  });

  it("verify validates files before Azure calls", () => {
    const missing = runFail(["verify", "does-not-exist.tf"]);
    expect(missing.status).toBe(3);
    expect(missing.stderr).toContain("Cannot read file");

    const badExt = runFail(["verify", "README.md"]);
    expect(badExt.status).toBe(3);
    expect(badExt.stderr).toContain(".tf (Terraform) or .bicep");

    const tfJson = runFail(["verify", "main.tf.json"]);
    expect(tfJson.status).toBe(3);
    expect(tfJson.stderr).toContain("JSON-syntax Terraform");
  });

  it("verify names the generic resource types it understands when nothing is checkable", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "azw-smoke-"));
    try {
      const tfFile = path.join(dir, "unsupported.tf");
      writeFileSync(
        tfFile,
        [
          'resource "azurerm_resource_group" "rg" {',
          '  name     = "rg"',
          '  location = "westeurope"',
          "}",
          "",
        ].join("\n"),
      );
      const res = runFail(["verify", tfFile]);
      expect(res.status).toBe(3);
      expect(res.stderr).toContain("No checkable resources found");
      // The hint lists both VM types and the generic types added in 0.4.8.
      expect(res.stderr).toContain("azurerm_storage_account");
      expect(res.stderr).toContain("azurerm_kubernetes_cluster");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("available command exists and has deployability filters", () => {
    const output = run(["available", "--help"]);
    expect(output).toContain("available");
    expect(output).toContain("--family");
    expect(output).toContain("--region");
    expect(output).toContain("--all");
    expect(output).toContain("--price");
    expect(output).toContain("--currency");
    expect(output).toContain("--sort");
    expect(output).toContain("--no-policy");
    expect(output).toContain("--refresh");
    expect(output).toContain("--json");
  });

  it("price command exists and has pricing flags", () => {
    const output = run(["price", "--help"]);
    expect(output).toContain("price");
    expect(output).toContain("--region");
    expect(output).toContain("--currency");
    expect(output).toContain("--os");
    expect(output).toContain("--hours");
    expect(output).toContain("--json");
  });

  it("resources command exposes discovery filters and output flags", () => {
    const output = run(["resources", "--help"]);
    expect(output).toContain("--namespace");
    expect(output).toContain("--grep");
    expect(output).toContain("--name");
    expect(output).toContain("--json");
    expect(output).toContain("--output");
    expect(output).toContain("--refresh");
  });

  it("skus and geos expose --refresh", () => {
    expect(run(["skus", "--help"])).toContain("--refresh");
    expect(run(["geos", "--help"])).toContain("--refresh");
  });

  it("rejects unsupported output modes before Azure calls", () => {
    const geos = runFail(["geos", "-o", "value"]);
    expect(geos.status).toBe(3);
    expect(geos.stderr).toContain("--output value is not supported for geos");

    const check = runFail(["check", "vm", "B1s", "--region", "westeurope", "-o", "name"]);
    expect(check.status).toBe(3);
    expect(check.stderr).toContain("--output name is not supported for check vm");
  });

  it("doctor command has a help screen with output flags", () => {
    const output = run(["doctor", "--help"]);
    expect(output).toContain("doctor");
    expect(output).toContain("prerequisites");
    expect(output).toContain("--output");
    expect(output).toContain("--json");
  });

  it("doctor rejects value and name modes before Azure calls", () => {
    const value = runFail(["doctor", "-o", "value"]);
    expect(value.status).toBe(3);
    expect(value.stderr).toContain("--output value is not supported for doctor");

    const name = runFail(["doctor", "-o", "name"]);
    expect(name.status).toBe(3);
    expect(name.stderr).toContain("--output name is not supported for doctor");
  });
});
