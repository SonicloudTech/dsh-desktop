---
kind: upgrade-guide
description: "First-use default Workspace moves from <Documents>/deepseek-harness/default-workspace to <Documents>/maohao-harness/default-workspace; installations that already initialized the default keep their persisted path."
---

# Default workspace path renamed

English | [中文](guide.zh.md)

## Change

First-use initialization creates the default Workspace under the account's `<Documents>/maohao-harness` directory instead of `<Documents>/deepseek-harness`. Only a registry that has never initialized a default Workspace observes the new path: an installation that already ran the default initialization keeps its persisted `<Documents>/deepseek-harness/default-workspace` entry and folder untouched, because the Workspace registry persists the path rather than re-deriving it ([default-directory](../../../../packages/api/workspace-controller/src/default-directory.ts)).

## Migration

1. Existing installations need no action: the next cold start resolves the persisted default Workspace at its old path. Confirm in the workspace list that the default row still opens `Documents\deepseek-harness\default-workspace`.
2. A fresh installation (or a reset account registry) creates `Documents\maohao-harness\default-workspace` on first use. Confirm after first login that the default workspace row opens that path.
3. A machine whose registry is reset with the old folder still present ends up with both folders; only the new one is registered. Delete the unused `deepseek-harness` folder manually if the workspace list shows no row pointing at it.
