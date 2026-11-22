# CLI Page V1 historical acceptance

Accepted and closed for local development. This record covers authorized Page discovery, composed Page creation and update, protected OS-trash deletion, and same-application composed Page duplication and cleanup.

## Disposable fixture

The historical runs used local Windows loopback services. Builder was at `http://127.0.0.1:5574` and the API was at `http://127.0.0.1:5590`. The registered application ID was `e0ef34bb-c3c7-4694-b2e2-2f582c0625c8` and its fixture path was `cli-normal-windows/apps/cli-readonly-fixture`. The fixture persists across runs. Inspect its existing state before reuse.

All archive paths below are relative to the integration workspace root. The archive evidence stays outside the repository.

## Historical results

### Authorized list and show

**PASS.** The authorized listing returned two Pages. The selected Page's five source roles and bundle hash matched the saved evidence. The report records a byte-identical source bundle and preservation of 155 files.

| Evidence | Value |
| --- | --- |
| Report | `cli-normal-windows/page-acceptance-9aee374ac7214668a0fb006c9085c939/result.json` |
| Page ID | `art_e0ef34bb-c3c7-4694-b2e2-2f582c0625c8_public_page` |
| Bundle hash | `bea5d8c9820d7e1d3f633e41988d43705c8f02b09bce976aae05433a96f5d94d` |

### Composed create, update, and delete

**PASS.** Creation used composed mode and retained the intended Shell. The update preserved both Page and Route identities. Its five-role bundle matched the saved candidate, and the updated hash differed from the initial hash. The protected delete response recorded `commitOutcome: committed`, `removed: true`, and `mode: os-trash`. The target was absent from the subsequent authorized listing and its fixture source folder was absent. The report records preservation of 155 files.

| Evidence | Value |
| --- | --- |
| Report | `cli-normal-windows/page-lifecycle-4fa3ce0c95fb40f19fc0af1219f98dc0/result.json` |
| Page ID | `art_19c51778-27da-4381-962e-175401716c83` |
| Route and Route ID | `/cli-accept-4fa3ce0c95fb` and `route_1ac20307-59bd-414e-863f-660d01adcd0a` |
| Shell ID | `art_e0ef34bb-c3c7-4694-b2e2-2f582c0625c8_public_shell` |
| Initial bundle hash | `e0197912181f9ac5b756eed2fb8c1f8115feb245e33ff6012b743dc3f25216b4` |
| Updated bundle hash | `071a591a8d001953419731c28574b65c7db8894a80603bd79af8ee21ce8592d4` |

### Same-application composed duplication and cleanup

**PASS.** The duplicate received distinct Page and Route IDs and retained the intended Shell. Its non-metadata roles matched the source, and authorized list and show verified the duplicate and its hash. After protected OS-trash deletion of the duplicate, the authorized listing omitted the duplicate and still included the original at its original hash. The source remained byte-identical. The report records preservation of 178 files.

| Evidence | Value |
| --- | --- |
| Report | `cli-normal-windows/page-duplicate-d0d53d838067450693881b360cfdd758/result.json` |
| Original Page and Route IDs | `art_e0ef34bb-c3c7-4694-b2e2-2f582c0625c8_public_page` and `route_e0ef34bb-c3c7-4694-b2e2-2f582c0625c8_public` |
| Original bundle hash | `bea5d8c9820d7e1d3f633e41988d43705c8f02b09bce976aae05433a96f5d94d` |
| Duplicate Page and Route IDs | `art_5199de29-bcd5-4eae-ba8c-6a21c5f50330` and `route_96711535-c35a-4db2-ae13-657e1ffdef57` |
| Duplicate route | `/cli-copy-d0d53d838067` |
| Duplicate bundle hash | `aa6f46931783e7ef3b5ea6148cc5b7b4f2358e2453f9f7e4917b0b9c56cbb7c4` |
| Shell ID | `art_e0ef34bb-c3c7-4694-b2e2-2f582c0625c8_public_shell` |

## Documentation baseline and limits

The following commits identify the checked-out documentation baseline immediately before the acceptance-record commit. Both repositories use `integration/troop883-v1.1-20261112`.

| Repository | Documentation baseline |
| --- | --- |
| UI Platform | `b8010d978d82b12e277f06d1d01eb692b7e8a25e` |
| Data Services | `eb501848e910f7d52bd567e3c597068b5c7eeea0` |

- The archived reports do not pin these repository commits. The evidence is historical, and this closure did not rerun any acceptance workflow.
- Repository-level focused tests cover plain-mode creation and the update path. The archived interactive create and update run exercised composed mode.
- Duplication acceptance covers same-application copying.
- The archived results establish neither current runtime readiness nor current effective delete authority.

## Preconditions for any future replay

1. Verify the resolved fixture and storage roots are disposable and separate from live Troop 883 storage.
2. Verify the registered fixture application ID before using Builder or issuing any Page command.
3. Verify the paired session's effective permissions for each operation.
4. Establish effective `ui.page.admin` authority on the disposable target before deletion. The assessment found that the stock fixture author role omits this grant.
5. Resolve the stale policy-correction marker. The assessment found that the replacement database at its recorded path was missing.
6. Verify same-volume Windows NTFS hard-link behavior. The assessment found a historical `EPERM` hard-link failure.
7. Verify the Windows trash provider works for the disposable target.
8. Verify fresh Builder, API, and application readiness. The assessment found that the saved ready marker outlived its recorded processes.
9. Verify the actual repository revisions and resolved build dependencies used for the replay.
10. Reconcile the Page identity, revision hash, and presence through authoritative fixture state before resuming an interrupted mutation. `scripts/resume-cli-page-delete.ps1` targets the lifecycle Page whose archived deletion is already complete. Reassess the script and the intended target before any reuse.
