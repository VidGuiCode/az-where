# Roadmap

[Work queue](#work-queue) · [Shipped releases](#shipped-releases) · [Later versions](#later-versions) · [Changelog](../CHANGELOG.md) · [GitHub Issues](https://github.com/VidGuiCode/az-where/issues)

`az-where` helps people choose Azure regions before they deploy. It checks VM deployability, generic resource availability, and App Service instance quota. It also checks subscription-scoped SKU listings for Storage and PostgreSQL Flexible Server.

## Where the project stands

[v0.6.0](https://github.com/VidGuiCode/az-where/releases/tag/v0.6.0) checks one PostgreSQL Flexible Server compute tier and SKU in one region. It distinguishes an advertised SKU, an unlisted SKU in a populated tier, an explicit restriction, and incomplete evidence. Storage checks, region selection, and Terraform and Bicep preflight use the subscription's Storage SKU catalog. VM checks combine SKU, policy, subscription restrictions, and live VM-family quota.

## Work queue

| Order | Task | Target | Deliverable |
| --- | --- | --- | --- |
| 1 | [App Service quota](#app-service-feasibility) | `v0.7.0` | Release the [single-region quota check](json-contracts.md#app-service-quota-check). Provider validation confirmed a quota error in France Central. |
| 2 | [Revisit AKS node-size checks](#revisit-aks-node-size-checks) | Before `v0.8.0` | A decision on a supported source for AKS-specific node-size restrictions. |

## Shipped releases

The Storage series (`v0.5.0` to `v0.5.4`) and the PostgreSQL Flexible Server check (`v0.6.0`) shipped on 2026-11-20. The [changelog](../CHANGELOG.md) describes each release. The research sections below keep the evidence and decisions behind them.

| Version | Shipped |
| --- | --- |
| `v0.5.0` | `check storage` for one account kind, SKU, and region |
| `v0.5.1` | `availability storage` to scan regions for one configuration |
| `v0.5.2` | `compare storage` for a configuration matrix |
| `v0.5.3` | Storage preflight in `verify` for Terraform and Bicep |
| `v0.5.4` | `pick storage` for scripts |
| `v0.6.0` | `check postgres` for one compute tier, SKU, and region |

## Research Storage SKU availability

**Status.** Complete. Shipped in `v0.5.0`.

**User question.** Can my current subscription use a `StorageV2` account with `Standard_ZRS` in the region I’m considering?

**Starting point.** Microsoft documents a subscription-scoped SKU list with account kinds, SKU names, locations, and restrictions. Use it to investigate which fields establish that a specific combination is advertised or explicitly restricted. [Storage SKUs List API](https://learn.microsoft.com/en-us/rest/api/storagerp/skus/list?view=rest-storagerp-2026-09-01)

**Work to do**

1. Compare an advertised kind and SKU combination with a region where the combination is absent or explicitly restricted. Record which response fields explain each result.
2. Check how region names, pagination, and provider registration affect the result. Probe what a limited-permission account can read when one is available.
3. Capture representative redacted responses. Include an API failure case through a fixture if it is impractical to reproduce live.
4. Write a short decision note that maps each evidence case to an advertised, restricted, or unknown outcome. Document whether a missing row is authoritative enough to report an unsupported combination and which conditions remain outside the API’s scope.

**Done when** another contributor can reproduce the observations and explain what the check would say for an advertised SKU, a region restriction, missing evidence, and a failed request. If the evidence is incomplete, propose a narrower answer or leave Storage on the generic catalog check.

**Decision.** Ship a single-region check at availability confidence. In a live read against one registered subscription, `StorageV2 / Standard_ZRS` was listed for `australiaeast` and absent for `australiacentral`. The Storage catalog used ARM region identifiers and returned multiple rows for the same kind and SKU. Treat absence as unlisted in that catalog. An explicit location restriction can override a listed row. No restricted row appeared in the live sample, so restriction and request-error handling are covered by fixtures. Behavior under a limited-permission account remains unverified.

## Research PostgreSQL and App Service

Use the Storage research format for each service. Record the user question, API scope, minimum permissions where known, a positive and a negative or inconclusive example, and the verdict the evidence supports.

| Service | First question | Starting point |
| --- | --- | --- |
| PostgreSQL Flexible Server | Is a requested compute SKU advertised for this subscription and region? Determine whether the response distinguishes a missing SKU from a service restriction before considering HA or capacity. | [Capabilities by Location API](https://learn.microsoft.com/en-us/rest/api/postgresql/capabilities-by-location/list?view=rest-postgresql-2026-10-01) |
| App Service | Is the exact plan SKU listed for the region, and does its tier advertise Linux workers there? Keep the two observations separate unless an exact-SKU Linux capability is verified. | [List SKUs API](https://learn.microsoft.com/en-us/rest/api/appservice/list-skus/list-skus?view=rest-appservice-2026-07-15) · [List Geo Regions API](https://learn.microsoft.com/en-us/rest/api/appservice/list-geo-regions/list-geo-regions?view=rest-appservice-2026-07-15) |

**Done when** each note recommends a command, a narrower result, or keeping the existing generic behavior. Each proposed command should identify the exact claim the API can support.

### PostgreSQL Flexible Server feasibility

**Status.** Complete. Shipped in `v0.6.0`.

The stable `2026-10-01` Capabilities by Location API supplies subscription-scoped evidence for one region. Match the requested tier in `value[].supportedServerEditions[].name` and the exact compute SKU in that edition's `supportedServerSkus[].name`. Follow `nextLink` before interpreting a missing SKU. The documented read action is `Microsoft.DBforPostgreSQL/locations/capabilities/read`. The live probe used an existing sign-in. Minimum-role and provider-registration behavior remain unverified. [Capabilities by Location API](https://learn.microsoft.com/en-us/rest/api/postgresql/capabilities-by-location/list?view=rest-postgresql-2026-10-01) · [Azure RBAC database permissions](https://learn.microsoft.com/en-us/azure/role-based-access-control/permissions/databases)

On 2026-11-20, read-only probes against one subscription returned one capability record and no continuation link in each of ten sampled regions. The results distinguish a listed compute SKU, a missing SKU in a populated tier, and a subscription offer restriction.

| Case | Live evidence |
| --- | --- |
| Advertised | `francecentral` and `swedencentral` reported `OfferRestricted: Disabled` and listed `GeneralPurpose / Standard_D2ds_v5` with 2 vCores. The capability, tier, and matching SKU omitted `status`, so a positive check cannot require that field. |
| Unlisted SKU | `norwayeast` reported `OfferRestricted: Disabled` and returned 30 `GeneralPurpose` SKU names. `Standard_D16as_v5` was absent there and listed among the 82 names in `francecentral`. |
| Offer restriction | `westeurope`, `eastus`, `eastus2`, and `germanywestcentral` reported `OfferRestricted: Enabled` and returned no edition rows. |

To reproduce a sample with the active Azure CLI subscription, change `francecentral` to the region under test.

```powershell
$subscription = az account show --query id -o tsv
$region = 'francecentral'
az rest --method get --url "https://management.azure.com/subscriptions/$subscription/providers/Microsoft.DBforPostgreSQL/locations/$region/capabilities?api-version=2026-10-01"
```

**Decision.** Implement a single-region `azw check postgres` at availability confidence with explicit tier and SKU inputs. Treat an enabled offer restriction as blocked, even when the edition list is empty. A matching SKU in a populated, unrestricted catalog supports an advertised verdict when no explicit status blocks it. A populated requested tier with an absent SKU supports an unlisted verdict. Incomplete or ambiguous evidence remains inconclusive. Treat failed requests as errors. Cover documented tier and SKU status fields, incomplete responses, and pagination with fixtures. Evaluate allowed-location policy separately. HA, zones, quota, and live capacity remain outside v0.6.0. [Azure PostgreSQL capacity errors](https://learn.microsoft.com/en-us/azure/postgresql/troubleshoot/how-to-resolve-capacity-errors)

### App Service feasibility

On 2026-12-22, read-only probes tested three sources against an Azure for Students subscription and a pay-as-you-go subscription. `Microsoft.Web` was registered in both. The region filter was tested on the student subscription only.

| Source | Live evidence | Usable for a verdict |
| --- | --- | --- |
| `Microsoft.Web/skus` | Returned an empty `value` array on both subscriptions with `2024-11-01`, and on the student subscription with `2026-09-01`. The specification documents a `skus` array instead. | No |
| `Microsoft.Web/geoRegions` | The invented tier `NotReal` returned the same regions as no filter, with and without `linuxWorkersEnabled=true`. `Basic` matched `NotReal` in both cases. `PremiumV4` and `FlexConsumption` returned shorter lists. | Not for `Basic`. An unrecognized tier looks the same as a tier offered everywhere. |
| `Microsoft.Web/locations/{location}/usages` | Returned a usage and limit row per exact SKU, such as `B1` and `P1v3`, in 51 physical regions. On the student subscription, the sampled dedicated plan limits were 0. The consumption SKU `Y1` had a positive limit in some regions. On pay-as-you-go, `B1` had a limit of 30 in 37 regions and 0 in the other 14, including `francecentral` and `northeurope`. `2026-09-01` was rejected in two regions, while `2026-08-01` and `2024-11-01` worked. | Yes, as quota evidence. Limits vary by subscription and region. A positive limit does not show that the SKU is offered. |

This replaces the earlier tier-level Linux observation. The `Basic` Linux listing does not show that Azure evaluated the tier.

**Offering caveat.** The pay-as-you-go subscription reported a `P1v4` limit of 30 in regions missing from the `PremiumV4` region list on the student subscription, such as `australiasoutheast`. Quota and offering are separate observations.

**Validation on 2026-12-25.** The student subscription reported `B1` usage 0 and limit 0 in both regions below with API versions `2024-11-01` and `2026-08-01`. Both regions were allowed by policy. ARM provider validation used an existing resource group and a template containing one `Microsoft.Web/serverfarms` resource at API version `2024-11-01`, with Basic SKU `B1` and capacity 1. No resources were deployed.

| Region | Default plan and Linux plan (`kind: linux`, `reserved: true`) |
| --- | --- |
| `francecentral` | Both failed with `SubscriptionIsOverQuotaForSku`. Azure reported limit 0, usage 0, and 1 instance required. |
| `swedencentral` | Both passed provider validation despite the same reported limit. |

The separate [App Service validation endpoint](https://learn.microsoft.com/en-us/rest/api/appservice/validate/validate?view=rest-appservice-2026-07-15) returned success even for the Linux B1 request in France Central. To repeat the provider check with an equivalent template, run [`az deployment group validate`](https://learn.microsoft.com/cli/azure/deployment/group#az-deployment-group-validate) with `--validation-level Provider`, `--resource-group <existing-group>`, and `--template-file <template.json>`.

**Decision.** Report the subscription’s [regional usage](https://learn.microsoft.com/en-us/rest/api/appservice/get-usages-in-location/list?view=rest-appservice-2026-03-15) for one exact SKU. A zero limit can correspond to a real quota error. Neither a zero limit nor a positive balance reliably predicts deployment acceptance. The CLI only reads the usage list and location and policy metadata. Keep offering, Linux support and capacity outside the verdict.

## Revisit AKS node-size checks

An AKS node-size check needs evidence that the size can be used in a node pool. The AKS-specific SKU operation appears in the preview REST contract and is absent from the stable contract reviewed. The preview lists regional SKUs and restrictions for a subscription. Pool mode, OS, and node count still require separate evidence. Keep v0.8.0 deferred until a supported source is available. [Preview REST reference](https://learn.microsoft.com/en-us/rest/api/aks/vm-skus/list?view=rest-aks-2026-09-02-preview) · [Stable ARM specification](https://github.com/Azure/azure-rest-api-specs/blob/main/specification/containerservice/resource-manager/Microsoft.ContainerService/aks/stable/2026-07-01/managedClusters.json)

**Done when** a feasibility note explains which AKS-specific restrictions can be observed, how those relate to the existing VM quota and SKU checks, and whether the resulting confidence is useful enough to ship. While deferred, `availability resource aks` remains the catalog-level check.

## Later versions

These targets give each roadmap area a place in the release sequence. Review the slot after the corresponding research or workflow has enough evidence to choose a scope.

| Target | Purpose | Planned first deliverable | Decision before implementation |
| --- | --- | --- | --- |
| `v0.7.0` | App Service | A single-region quota check for an exact plan SKU. | The [validation results](#app-service-feasibility) support reporting instance headroom. Offering and deployment acceptance remain unverified. |
| `v0.8.0` | AKS | A single-region node-pool VM size check for a defined pool configuration. | Identify a supported read-only source for AKS-specific restrictions and document how it relates to Compute quota. |
| `v0.9.0` | Shell and CI workflows | Package a small helper for a concrete workflow built around `pick -o value` or `verify -o json`. | Identify a recurring use case and define the helper’s output and failure behavior. Runnable examples may be sufficient. |
| `v0.10.0` onward | Further Azure development | Assign additional minor versions to validated service checks and workflow improvements as they take shape. | Give each release a concrete user outcome and evidence that the planned behavior can be verified. |

### Stability milestone

Target `v1.0.0` when the command surface and script-facing contracts are ready for a published compatibility policy. Review the grammar, verdicts, upgrade behavior, and packaging before tagging. The pre-1.0 minor version can continue through `v0.10.0`, `v0.11.0`, and beyond while that work develops.

### Other clouds

Revisit another provider when Azure’s service checks have established a reusable approach to evidence and confidence. Assign a release target after choosing a discovery workflow and verifying what the provider can support.

## How roadmap tasks become issues

Use the [contributor guide](../CONTRIBUTING.md#turn-roadmap-work-into-an-issue) when turning a task into a GitHub issue. Keep research and implementation work separate when the API evidence can change the design. Use the [command standard](command-standard.md) and [JSON contracts](json-contracts.md) for any public CLI changes.
