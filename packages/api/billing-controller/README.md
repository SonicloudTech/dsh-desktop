---
description: "Read package usage and order status through the billing Remote in a Web client."
kind: "package-reference"
---

# @deepseek-ai/dsh-api-billing-controller

English | [中文](README.zh.md)

## Summary

Use the billing Remote to show available plans, inspect credit usage or follow an order through checkout. The host uses the signed-in account for these operations. Clients can distinguish a failed connection from a request that reached the service and was declined.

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

The [Web bundle](../../bundle/web-app/cordis.patch.yml) registers the controller with the host billing service and Typert. The [credits settings plugin](../../experimental/client-ui-settings-billing/src/client/index.ts) mounts the generated client. A view in that composition can read the first page of usage with `ctx.remote.billing.usage(1, 20)`.

Check the outer Remote result first. If delivery succeeded, inspect the inner `BillingResult` before rendering its value. A successful delivery can still carry a session failure.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation details</summary>

The [controller](src/index.ts) delegates requests to `ctx.billing`. The [response types](src/types.ts) distinguish the sale catalog from packages the account already holds. Use `packages()` for purchase choices and `usage()` for balances on individual packages.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Host billing service](../../credentials/billing/README.md)
- [Credits settings](../../experimental/client-ui-settings-billing/README.md)
- [Phone login Remote](../phone-login-controller/README.md)

-----

<a id="model-experience"></a>
## Model Experience

### Account queries

#### What the model sees

Calling `ctx.remote.billing.usage(1, 20)` returns account data to the requesting client. The controller adds no usage records to the model input.

#### Token effect

Reading another page adds no prompt or completion tokens.

#### KV Cache effect

The request leaves the conversation prefix and its KV cache unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Page numbers start at one. A single usage response covers one page, so the first row alone cannot establish the next expiry across the account.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Maintainer notes</summary>

The [settings data adapter](../../experimental/client-ui-settings-billing/src/client/billing-data.ts) handles both result layers and combines usage pages.

</details>
