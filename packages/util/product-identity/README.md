---
description: "Read the product display name, application identifiers and default data directory name from one module."
kind: "package-reference"
---

# @deepseek-ai/dsh-product-identity

English | [中文](README.zh.md)

## Summary

Use the shared product identity when a caller needs the display name or the default data directory name. A build can supply a different title without changing the application identifiers. Use the home path helpers when you need the actual directory on disk.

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

Import `PRODUCT_IDENTITY` from `@deepseek-ai/dsh-product-identity`. Read `PRODUCT_IDENTITY.productName` for display text and `PRODUCT_IDENTITY.homeDirName` for the default directory name. The module requires no plugin registration.

For an absolute path that respects user configuration, call `resolveDshHome()` from the [home path library](../home-paths/README.md).

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation details</summary>

The [module](src/index.ts) reads `DSH_CLIENT_TITLE` when it loads and falls back to `DSH Mouse` when the variable is absent. The application name and platform identifiers are separate fields. The [path resolver](../home-paths/src/index.ts) uses the directory name to construct its default.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Home path helpers](../home-paths/README.md)
- [Desktop application](../../../apps/desktop/README.md)
- [Web application bundle](../../bundle/web-app/README.md)

-----

<a id="model-experience"></a>
## Model Experience

### Reading product identity

#### What the model sees

Reading `PRODUCT_IDENTITY` returns local constants without adding fields to model requests.

#### Token effect

Reading a display name consumes no model tokens.

#### KV Cache effect

Reading constants leaves the model’s KV cache unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Changing the title after the module has loaded leaves the exported value unchanged. A title change alone does not move existing user data.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Maintainer notes</summary>

The [home path tests](../home-paths/tests/home-paths.spec.ts) exercise default and configured paths. Check both when changing the default directory name.

</details>
