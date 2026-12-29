# Canvas component bundle

Install the declared UI Base dependencies, then run:

```powershell
node scripts/build-canvas-heading.mjs
```

The generator bundles the existing Canvas entry with esbuild. It resolves every `@ui-base/ui` import from the Platform installation, including imports made by linked Forms dependencies, and refuses to build if the dependency graph contains more than one Heading module. This prevents an adjacent workspace copy from contributing a stale Heading. Run `vitest run tests/canvas-bundle-generation.test.ts` to check two independent builds and the checked-in candidate bundle.
