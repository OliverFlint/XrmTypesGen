# XrmTypesGen v2 proposal

Rebuild XrmTypesGen as a shared declaration generator for Dataverse model-driven app forms, with a TypeScript CLI and a Power Platform ToolBox (PPTB) tool. Keep `@types/xrm` as the foundation and preserve the existing `Xrm.Ext.Forms.<table>.<kind>.<form>.Form` entry point for forms with unambiguous names. Replace the generation pipeline so the same metadata produces repeatable declarations for both entry points.

- [Repository review](repository-review.md) records the v1 behavior, confirmed defects, and baseline checks.
- [Technical design](v2-design.md) defines the proposed CLI, metadata pipeline, declaration contract, and output behavior.
- [Implementation and migration plan](implementation-plan.md) turns the design into ordered work with acceptance criteria and release gates.
- [Power Platform ToolBox integration](pptb-integration.md) describes the host connection, preview and export workflow, CLI handoff and marketplace release gates.

The proposed first releases cover Dataverse Online Main and Quick Create forms. The first implementation milestone is an offline run that regenerates representative declarations and compiles them with `skipLibCheck: false`. The CLI and PPTB tool can then test live discovery against the same generator and ship independently.
