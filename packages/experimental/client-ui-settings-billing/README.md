---
description: "Check balances, review credit history and follow a package purchase in Settings."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-client-ui-settings-billing

English | [中文](README.zh.md)

## Summary

Open Credits in Settings to see your balance, check which package expires next or buy more credits. The usage cards distinguish available, used-up and expired packages. Open Credit history to review individual entries.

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

The [Web bundle](../../bundle/web-app/cordis.patch.yml) includes both settings sections. The [client entry](src/client/index.ts) waits for the phone login and billing Remotes before registering them. Sign in to load the account data.

Paging through the cards changes only the visible packages. The balance and nearest expiry still refer to the whole account. Only available packages with an expiry date qualify for the reminder.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation details</summary>

The [data adapter](src/client/billing-data.ts) reads usage pages, merges rows by package ID and sorts available packages by expiry. The [purchase dialog](src/client/PurchaseDialog.tsx) checks the open order. A paid result triggers a refresh of the mounted views.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Settings sections](../../client/ui-settings/README.md)
- [Billing Remote](../../api/billing-controller/README.md)
- [Host billing service](../../credentials/billing/README.md)

-----

<a id="model-experience"></a>
## Model Experience

### Viewing account data

#### What the model sees

`BillingPackagesSection` renders balances and purchase details in Settings. It adds no account data to the conversation.

#### Token effect

Opening a card or changing pages consumes no model tokens.

#### KV Cache effect

Refreshing the account view leaves the conversation KV cache unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- A network error during loading hides the nearest expiry. Choose Retry to fetch the list again. If the session has expired, sign in first.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Maintainer notes</summary>

The [data tests](tests/billing-data.client.spec.ts) cover paging and sorting. The [view tests](tests/sections.client.spec.tsx) cover what the user sees during loading and checkout.

</details>
