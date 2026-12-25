---
description: "Use the signed-in account to list credit packages, retrieve usage and check purchase orders on the host."
kind: "package-reference"
---

# @deepseek-ai/dsh-billing

English | [中文](README.zh.md)

## Summary

Read the packages available for purchase, the credits an account holds and its usage over a date range. The host can also create a purchase order and look up its status. Each operation uses the current phone login session, so a signed-out caller receives a session error.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The [Web bundle](../../bundle/web-app/cordis.patch.yml) loads this service alongside phone login. A host plugin that injects `billing` can call `ctx.billing.packages()` and read `value` when `ok` is true. For an existing order, pass its order number to `ctx.billing.orderStatus(orderNo)`.

Keep `baseURL` and `companyId` consistent with the login configuration when changing deployments. Browser views access account operations through the [billing controller](../../api/billing-controller/README.md).

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation details</summary>

The [service](src/index.ts) checks the login session before each call. The [HTTP adapter](src/http.ts) validates response fields and filters the catalog to plans on sale. `failure.kind` distinguishes a missing session, an expired session, a network failure and a service rejection.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Phone login](../phone-login/README.md)
- [Billing Remote](../../api/billing-controller/README.md)
- [Credits settings](../../experimental/client-ui-settings-billing/README.md)

-----

<a id="model-experience"></a>
## Model Experience

### Billing operations

#### What the model sees

`consumeSummary(start, end)` retrieves historical usage for the host. Calling it adds no usage data to the model input.

#### Token effect

Fetching a consumption summary reads existing usage and consumes no model tokens.

#### KV Cache effect

Looking up an order leaves the model’s cached conversation prefix intact.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- An order number identifies a purchase but does not establish payment. Query that order for its current status before displaying the result.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Maintainer notes</summary>

The [service tests](tests/billing-service.spec.ts) cover session availability. The [HTTP tests](tests/billing-http.spec.ts) cover catalog filtering and response validation.

</details>
