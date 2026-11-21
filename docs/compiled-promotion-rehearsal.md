# Compiled Windows schema promotion rehearsal

Use the accepted UI Platform and Data Services commits recorded in the promotion V1 acceptance checkpoint, with the compiled compatibility changes applied to the disposable UI Platform build. Keep the source trees and runtime state separate. The build expects UI Platform, UI Base and Data Services as sibling directories. Keep all previously installed workspace dependencies outside the disposable trees.

## Build

On Windows with npm workspace links available, use Node.js with `node:sqlite` support and install from each checkout's lockfile. The rehearsal used Node 24.19.0 and npm 11.17.0. UI Base contributes sibling packages and the UI Platform lockfile also references two checked-in native archives.

```powershell
Set-Location 'C:\disposable-build\UI Platform Data Services'
npm ci
npm run build
Set-Location 'C:\disposable-build\ui-platform'
npm ci
npm run build:promotion-rehearsal
```

The Windows sandbox used for verification denied workspace links. In that environment, install the Data Services lockfile with `npm ci --workspaces=false --install-links --offline --no-audit --no-fund --cache <cache>`. Run `node node_modules/typescript/bin/tsc -p packages/<package>/tsconfig.json` in this order. Copy each freshly built package manifest and `dist` to the disposable `node_modules/@ui-platform/<package>` before compiling its dependents.

1. `orm`
2. `versioned-definition-registry`
3. `i-am`
4. `schema-manager`
5. `schema-application`
6. `trigger-manager`
7. `dataset-operations`

For UI Platform in the same sandbox, install the external entries from its lockfile in a disposable dependency directory. Retain their locked tarball integrity values. Supply the sibling UI Base packages from the pinned source snapshot, extract the two lockfile-verified native tarballs, and copy the seven Data Services compiled packages to the disposable UI Platform dependency tree. Supply the lockfile's nested TypeScript 6.0.3 for Artifacts and Visual Artifacts. The root UI Platform compiler is TypeScript 7.0.2.

```powershell
node node_modules/typescript/bin/tsc -p packages/platform-core/tsconfig.build.json
node packages/artifacts/node_modules/typescript/bin/tsc -p packages/artifacts/tsconfig.build.json --noEmitOnError
node packages/visual-artifacts/node_modules/typescript/bin/tsc -p packages/visual-artifacts/tsconfig.json --noEmitOnError
node node_modules/typescript/bin/tsc -p tsconfig.server.promotion-rehearsal.json
node node_modules/vite/bin/vite.js build --config vite.promotion-rehearsal.config.ts
```

Expose each UI workspace build in the disposable `node_modules` before compiling its dependents. Launch with plain Node and keep `NODE_PATH`, `NODE_OPTIONS`, and `TSX_TSCONFIG_PATH` unset. Verify every Data Services library from the UI directory with `import.meta.resolve` and a direct import. Its default export entry must resolve to the disposable UI directory's `node_modules/@ui-platform/<package>/dist/index.js`. Scoped builds cover the Builder and worker entry points and the packaged rehearsal page.

## Launch

Provision a real, non-linked `builder-promotion-<nonce>` directory directly under the operating-system temp directory. Use the existing managed registry format in `managed-promotion.json`. Set the Builder origin to its configured literal IPv4 loopback API port, and give each environment its own IPv4 loopback port, transport key, approval key, and revision. Keep the registry operator-only. Preserve the matching approval keys and revisions for pending durable approvals. Use the seeded development identity only for disposable records.

```powershell
$env:NODE_ENV = 'development'
$env:UI_PLATFORM_COMPILED_PROMOTION_REHEARSAL = '1'
$env:UI_PLATFORM_V1_DEVELOPMENT_IDENTITY = '1'
$env:UI_PLATFORM_MANAGED_PROMOTION_CONFIG = Join-Path $fixture 'managed-promotion.json'
$env:UI_PLATFORM_API_PORT = '<builder port>'
$env:UI_PLATFORM_UI_PORT = $env:UI_PLATFORM_API_PORT
$env:UI_APPS_DIR = Join-Path $fixture 'apps'
$env:UI_RUNTIME_DIR = Join-Path $fixture 'runtime'
$env:UI_PLATFORM_V1_POLICY_STORE = Join-Path $fixture 'builder-policy.sqlite'
node dist-server/server/index.js
```

Leave `UI_PLATFORM_BUILDER_WP0`, `UI_PLATFORM_DISPOSABLE_PROMOTION_FIXTURE`, and `UI_PLATFORM_WP5_APPLICATION_DATA` unset for this mode. In separate local processes with `NODE_ENV=development`, start one worker per environment.

```powershell
node dist-server/server/managed-promotion-target.js $config development
node dist-server/server/managed-promotion-target.js $config uat
node dist-server/server/managed-promotion-target.js $config stage
node dist-server/server/managed-promotion-target.js $config qa
```

Open `http://127.0.0.1:<builder port>/promotion-rehearsal.html`. Sign in with a disposable development identity and select a registered application and Dataset. The compiled Builder uses its existing identity, artifact admission, workspace, and promotion handlers. The rehearsal entry exposes discovery and promotion operations while source editing, administration, CLI pairing, and other development mutations stay behind their existing boundary. The ordinary compiled entry still rejects the full source-mode Builder flag.

## Recovery and backups

Stop workers and Builder from their console. On graceful shutdown the listeners stop admitting new connections and allow in-flight HTTP requests to finish before closing. The coordinator journal and admission gate remain authoritative if a process is interrupted. On restart use the same disposable roots, port mapping, policies, and key set. Inspect protected readiness and use the separately authorized recovery action when the ledger reports recovery required. An unresolved or corrupt journal continues to block that Dataset.

Keep the Dataset records, schema publications, applied state, resource registry, generation and admission gate databases, coordinator journal, activation and promotion evidence, policies, Builder registry, and request audit store in a consistent backup. Quiesce writers before a filesystem copy. Store the registry's keys separately with equivalent access restrictions. Verify a restore on a disposable clone before relying on it. Existing lock markers and activation ownership require their documented operator review.

Real-environment qualification still requires reviewed service identity, credential provisioning and rotation, service isolation, transport, and an exercised backup and recovery procedure. The rehearsal uses literal IPv4 loopback and the existing disposable non-production authorization model.
