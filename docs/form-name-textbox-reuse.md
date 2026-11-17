# Pilot 3: Form Name inspector

Only the Form v1 artifact's `identity/name` manifest property uses the existing
`uib-forms-textbox`. Other strings and all numeric/Boolean/collection controls are
unchanged. UI Base owns the label/input presentation; Platform keeps source
compatibility checks, paths, commit grouping, mutation authority and rerendering.
The shell recognizes the textbox's public focus and selection API. No production
adapter inspects its internal input. Commits remain on the public `input` event,
once per edit, without also committing the retargeted native event or blur/change.

## Forms dependency provenance

Forms remains `0.1.2`, consumed from the same
`file:vendor/native/ui-base-forms-0.1.2.tgz` path. This is the accepted integration
version; the earlier original-workspace `0.1.1` label does not govern this dependency.
The existing archive is patched in one entry only:
`package/src/controls/uib-forms-textbox.js`, whose bytes come from UI-Base commit
`8065d9db2f353714ef78d73a59fff72fc721b114`. All other archive entries, including the
accepted integration's shared base/Select implementation, are preserved.

`node scripts/prepare-textbox-focus-dependency.mjs [ui-base-repository]` reproduces
the archive patch and matching lockfile integrity, and synchronizes that module in
the current installed package. It requires the accepted commit locally and the
existing installed Forms package; it runs no installation or source build. Future
installs use the patched archive and its integrity record. Package versions and
dependency paths do not change. No unrelated staged original UI-Base changes are
consumed. The script is idempotent.

Focused verification uses the real installed textbox and property/shell adapters,
with an in-memory editor context. It checks source guards and commit grouping,
disabled/read-only behavior, labels, events, and focus/selection across shell
rerenders. It does not repeat Pilot 3A's component suite or qualify browser Tab
traversal. Restore selection after connection; changing component values/attributes
can rebuild its internal input, so the adapter configures it before attachment.
