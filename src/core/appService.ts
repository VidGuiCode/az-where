import { armList } from "./arm.js";
import { ValidationError } from "./errors.js";
import type { PolicyCheck } from "./policy.js";

interface AppServiceUsage {
  name?: { value?: string };
  unit?: string;
  currentValue?: number;
  limit?: number;
}

interface AppServiceQuota {
  verdict:
    | "APP_SERVICE_QUOTA_AVAILABLE"
    | "APP_SERVICE_QUOTA_FULL"
    | "APP_SERVICE_QUOTA_UNKNOWN"
    | "POLICY_DENIED";
  evidence: { used: number | null; limit: number | null; free: number | null };
  reason: string;
}

export function validateAppServiceSku(input: string): string {
  const sku = input.trim();
  if (!/^[a-z]+[0-9][a-z0-9]*(?:_[a-z0-9]+)*$/i.test(sku)) {
    throw new ValidationError("Use an exact App Service plan SKU such as B1 or P1v3.");
  }
  return sku;
}

export async function checkAppServiceQuota(
  sku: string,
  region: string,
  policy?: PolicyCheck,
): Promise<AppServiceQuota> {
  if (policy?.isAllowed(region) === false) {
    return {
      verdict: "POLICY_DENIED",
      evidence: { used: null, limit: null, free: null },
      reason: policy.reason(region) ?? `Allowed-location policy excludes ${region}.`,
    };
  }

  const path = `/providers/Microsoft.Web/locations/${encodeURIComponent(region)}/usages?api-version=2024-11-01`;
  const rows = await armList<AppServiceUsage>(path, { cache: false, requireValueArray: true });
  return classifyAppServiceQuota(rows, sku, region);
}

export function classifyAppServiceQuota(
  rows: AppServiceUsage[],
  sku: string,
  region: string,
): AppServiceQuota {
  // Azure can list P1v3, P1v3_AZ and a wildcard in the same response.
  const matches = rows.filter(
    (row) =>
      typeof row?.name?.value === "string" && row.name.value.toLowerCase() === sku.toLowerCase(),
  );
  const { currentValue: used, limit, unit } = matches[0] ?? {};
  if (matches.length !== 1 || unit !== "Instances" || !isCount(used) || !isCount(limit)) {
    return {
      verdict: "APP_SERVICE_QUOTA_UNKNOWN",
      evidence: { used: null, limit: null, free: null },
      reason:
        matches.length === 0
          ? `Azure returned no exact quota row for ${sku} in ${region}.`
          : `Azure returned incomplete or ambiguous instance quota for ${sku} in ${region}.`,
    };
  }

  const free = Math.max(0, limit - used);
  return {
    verdict: free > 0 ? "APP_SERVICE_QUOTA_AVAILABLE" : "APP_SERVICE_QUOTA_FULL",
    evidence: { used, limit, free },
    reason:
      limit === 0
        ? `Azure reports a zero instance limit for ${sku} in ${region}.`
        : `Azure reports ${used} of ${limit} ${sku} instances used in ${region}, with ${free} remaining.`,
  };
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
