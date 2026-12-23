# Verified npm build toolchain

`bootstrap.mjs` verifies official registry archives by SHA512, the npm CLI and
complete installed dependency tree by SHA256, and every physical package version
against OSV. The advisory positive control must also match. No advisories are
currently accepted. Source checkouts and site lockfiles remain untouched.

## tar8 migration

npm11.21.1 bundles tar7.5.22, affected by
[GHSA-25mm-r35j-6hgm](https://github.com/advisories/GHSA-25mm-r35j-6hgm) and
other tar7 advisories. Official npm12.2.3 still declares tar7. A direct replacement
with tar8 breaks npm's stream consumers.

The official tar8.1.0 archive is locked in `archives.json`. The seven npm/pacote,
libnpmdiff and node-gyp consumers are migrated to
[tar8's documented API](https://github.com/isaacs/node-tar#readme) by
`tar8-migration.mjs`: file extraction, `Readable.fromWeb`, sync listing and
entry bytes. Pacote first consumes the complete integrity-checked stream through
Node pipeline into a private temporary file, and only then calls tar8. The
temporary directory is created synchronously so pipeline attaches error handlers
before an asynchronous cache miss or download error can be emitted. Node-gyp
also consumes the complete header download before extracting in its private
staging area; the SHA is compared before any final header installation. `tar8-patches.json` contains exact reviewed substitutions plus the
SHA256 of every input and output file. All original inputs are checked before
writing. A failed stage is removed; an unexpected upstream consumer is rejected.
No compatibility shim or vulnerable tar7 code is retained. Old dependencies still
needed elsewhere in npm remain in the physical inventory and audit.

Every bootstrap runs `tar8-checks.mjs` against its verified installation. The local
HTTP registry fixtures exercise npm ci, ignored lifecycle scripts, bin execution
through npx, unchanged locks, lock mismatch and integrity refusal (including a delayed input tail), pack, diff,
stage download, pacote link filtering, and node-gyp streaming headers with valid
and invalid checksums. These tests run without credentials or an external
registry. Existing bootstrap tamper and advisory-control tests remain required.

To verify locally, use the repository's patched Node release:

```sh
node --test .github/verified-npm/bootstrap-checks.mjs
node .github/verified-npm/bootstrap.mjs
```

The JSON result identifies the verified bin directory. CI uses GITHUB_PATH.
Use that directory before any system npm in PATH, install the site's exact lock,
and run the existing audit/build checks. Updating npm or tar requires reviewing
the upstream changes, updating locked input/output checksums and the complete
tree digest, and rerunning all contracts. Do not edit versions to suppress OSV.

Rollback is a revert of this isolated toolchain change. That restores the tar7
finding and must leave deployment blocked until a safe repair is available. The
normal exact-SHA CI and deployment provenance gates remain in force.

Project dependency audits and lockfile maintenance remain separate checks.

## Build CLI scope

The private build CLI omits classic interactive project generation. The pinned
npm archive includes promzard 3.0.1 (GHSA-fc4x-77cm-c82f) through init-package-json.
The bootstrap verifies both versions, removes both packages before execution,
and replaces the sole import with an explicit error. The final tree digest and
OSV inventory cover all remaining package versions. The system npm is unchanged.
