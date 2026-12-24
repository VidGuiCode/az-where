import { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCheckCommand } from "../../src/commands/check.js";
import {
  checkAppServiceQuota,
  classifyAppServiceQuota,
  validateAppServiceSku,
} from "../../src/core/appService.js";

vi.mock("../../src/core/az.js", () => ({
  az: vi.fn().mockResolvedValue({ accessToken: "test-token", subscription: "test-subscription" }),
}));

vi.mock("../../src/core/cache.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/core/cache.js")>()),
  readArmCache: vi.fn().mockResolvedValue(undefined),
  writeArmCache: vi.fn().mockResolvedValue(undefined),
}));

const region = "francecentral";
const sku = "P1v3";
const usage = { name: { value: sku }, currentValue: 2, limit: 30, unit: "Instances" };
const zonal = { ...usage, name: { value: "P1v3_AZ" }, limit: 2 };
const noEvidence = { used: null, limit: null, free: null };

describe("App Service quota evidence", () => {
  it("matches the exact SKU case-insensitively and keeps zonal usage separate", () => {
    expect(classifyAppServiceQuota([zonal, usage], "p1V3", region)).toMatchObject({
      verdict: "APP_SERVICE_QUOTA_AVAILABLE",
      evidence: { used: 2, limit: 30, free: 28 },
    });
    const requested = validateAppServiceSku(" P1v3_AZ ");
    expect(classifyAppServiceQuota([usage, zonal], requested, region)).toMatchObject({
      verdict: "APP_SERVICE_QUOTA_FULL",
      evidence: { used: 2, limit: 2, free: 0 },
    });
  });

  it.each([
    [0, 0],
    [30, 30],
    [31, 30],
  ])("reports no headroom for %i used of %i", (used, limit) => {
    expect(
      classifyAppServiceQuota([{ ...usage, currentValue: used, limit }], sku, region),
    ).toMatchObject({
      verdict: "APP_SERVICE_QUOTA_FULL",
      evidence: { used, limit, free: 0 },
    });
  });

  it.each([
    { rows: [] },
    { rows: [zonal, { ...usage, name: { value: "*" } }] },
    { rows: [usage, { ...usage, limit: 0 }] },
    { rows: [{ ...usage, unit: "Cores" }] },
    { rows: [{ ...usage, limit: undefined }] },
    { rows: [{ ...usage, limit: -1 }] },
    { rows: [{ ...usage, limit: Number.MAX_SAFE_INTEGER + 1 }] },
    { rows: [{ ...usage, currentValue: undefined }] },
    { rows: [{ ...usage, currentValue: -1 }] },
    { rows: [{ ...usage, currentValue: 0.5 }] },
  ])("returns unknown for missing or unreliable instance counts (#$#)", ({ rows }) => {
    expect(classifyAppServiceQuota(rows, sku, region)).toMatchObject({
      verdict: "APP_SERVICE_QUOTA_UNKNOWN",
      evidence: noEvidence,
    });
  });
});

describe("App Service quota lookup and command", () => {
  const fetch = vi.fn();
  let originalExitCode: typeof process.exitCode;

  beforeEach(() => {
    originalExitCode = process.exitCode;
    process.exitCode = 0;
    vi.stubGlobal("fetch", fetch.mockReset());
  });

  afterEach(() => {
    process.exitCode = originalExitCode;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("reads every page and does not reuse quota between checks", async () => {
    const nextLink = "https://management.azure.com/next";
    fetch
      .mockResolvedValueOnce(Response.json({ value: [zonal], nextLink }))
      .mockResolvedValueOnce(Response.json({ value: [usage] }))
      .mockResolvedValueOnce(Response.json({ value: [] }));
    await expect(checkAppServiceQuota(sku, region)).resolves.toMatchObject({
      verdict: "APP_SERVICE_QUOTA_AVAILABLE",
    });
    await expect(checkAppServiceQuota(sku, region)).resolves.toMatchObject({
      verdict: "APP_SERVICE_QUOTA_UNKNOWN",
    });
    const url =
      "https://management.azure.com/subscriptions/test-subscription/providers/Microsoft.Web/locations/francecentral/usages?api-version=2024-11-01";
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([url, nextLink, url]);
  });

  it("rejects a malformed next page even after finding a match", async () => {
    fetch
      .mockResolvedValueOnce(
        Response.json({ value: [usage], nextLink: "https://management.azure.com/next" }),
      )
      .mockResolvedValueOnce(Response.json({}));
    await expect(checkAppServiceQuota(sku, region)).rejects.toThrow("invalid list response");
  });

  async function run(...flags: string[]) {
    const stdout = vi.spyOn(console, "log").mockImplementation(() => {});
    const stderr = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
    await new Command()
      .addCommand(createCheckCommand())
      .parseAsync(["check", "app-service", "--region", "FranceCentral", "--sku", sku, ...flags], {
        from: "user",
      });
    return { stdout, stderr, exit };
  }

  const locations = () => Response.json({ value: [{ name: region }] });

  it("reports quota and a failed policy lookup separately in versioned JSON", async () => {
    fetch
      .mockResolvedValueOnce(locations())
      .mockResolvedValueOnce(Response.json({}, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ value: [usage] }));
    const { stdout, stderr, exit } = await run("-o", "json");
    expect(JSON.parse(stdout.mock.calls[0][0])).toEqual({
      schemaVersion: 1,
      kind: "check",
      resourceKind: "app-service",
      sku,
      region,
      verdict: "APP_SERVICE_QUOTA_AVAILABLE",
      confidence: "quota",
      cache: expect.any(Object),
      policy: expect.objectContaining({ checked: false, error: expect.stringContaining("403") }),
      evidence: { used: 2, limit: 30, free: 28 },
      explanation: {
        code: "APP_SERVICE_QUOTA_AVAILABLE",
        reason: expect.stringContaining(region),
        hint: null,
      },
    });
    expect(exit).not.toHaveBeenCalled();
    expect(stderr).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(0);
  });

  it("skips the quota request when policy excludes the region", async () => {
    fetch.mockResolvedValueOnce(locations()).mockResolvedValueOnce(
      Response.json({
        value: [{ properties: { parameters: { listOfAllowedLocations: { value: ["eastus"] } } } }],
      }),
    );
    const { stdout } = await run("-o", "value");
    expect(stdout.mock.calls).toEqual([["POLICY_DENIED"]]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(process.exitCode).toBe(1);
  });

  it("prints a single unknown verdict for missing evidence", async () => {
    fetch.mockResolvedValueOnce(locations()).mockResolvedValueOnce(Response.json({ value: [] }));
    const { stdout } = await run("--no-policy", "-o", "value");
    expect(stdout.mock.calls).toEqual([["APP_SERVICE_QUOTA_UNKNOWN"]]);
    expect(process.exitCode).toBe(1);
  });

  it("reports a failed usage request on stderr without a verdict", async () => {
    fetch
      .mockResolvedValueOnce(locations())
      .mockResolvedValueOnce(Response.json({}, { status: 403 }));
    const { stdout, stderr, exit } = await run("--no-policy", "-o", "json");
    expect(stdout).not.toHaveBeenCalled();
    expect(JSON.parse(stderr.mock.calls[0][0])).toMatchObject({
      code: "ARM_HTTP_ERROR",
      details: { statusCode: 403 },
    });
    expect(exit).toHaveBeenCalledWith(1);
  });
});
