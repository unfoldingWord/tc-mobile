# Baked template packages

`manifest.json` lists the template packages a build bakes into the app, and
each package's bytes are vendored here, so a build needs no network.
`scripts/bake-template-packages.mjs` checks every entry at the start of each
build and refuses the build on a mismatch (#1450, a child of #1451).

Each entry gives:

| Field         | Meaning                                                                |
| ------------- | ---------------------------------------------------------------------- |
| `id`          | the package's own `id`                                                 |
| `source`      | the dataset repo                                                       |
| `revision`    | a release tag `vX.Y.Z`, or a full commit for a provisional entry       |
| `path`        | the file's path in the dataset repo at that revision                   |
| `asset`       | or: the release asset's name, at the release tag `revision`            |
| `file`        | the vendored copy, relative to this directory                          |
| `sha256`      | the SHA-256 of those bytes                                             |
| `provisional` | `true` for test data that must never reach production                  |
| `titles`      | title tables, each with its own `path` or `asset`, `file` and `sha256` |

An entry, and each of its title tables, names exactly one of `path` or
`asset`. The bake refuses both or neither, and an `asset` on a `revision`
that is not a release tag `vX.Y.Z`, since only a release has assets. Use
`asset` when the dataset publishes its packages as release assets: the
Bible Passages dataset stamps the tag into `source.revision` when it builds
them, while its tree keeps `"unreleased"`, which a non-provisional entry
cannot bake. The bake reads neither field; they record where the vendored
bytes came from, and the `sha256` is what it checks (#1797).

## Provisional packages

A provisional entry may pin a commit, and its package may say
`source.revision: "unreleased"` and `version: "0.0.0"`. A build bakes it only
when both hold:

- `TC_BAKE_PROVISIONAL_TEMPLATES=1` is set, and
- the build names a branch other than `main`: `WORKERS_CI_BRANCH` (Cloudflare
  Workers Builds) or `GITHUB_REF_NAME` (GitHub Actions) is non-empty, and none
  of them is `main`.

Anything else fails closed: the package is left out, the build goes on, and
the build log says why. That covers no branch variable, an empty one, `main`
in any of them, and a tag build (`GITHUB_REF_TYPE=tag`, or `GITHUB_REF`
starting with `refs/tags/`).

Every `file` in the manifest must be a relative path inside this directory.
An absolute path or one that climbs out with `..` stops the build.

### Baking locally

A local build has no CI branch variable, so name the branch yourself with
`TC_BAKE_BRANCH`:

```bash
TC_BAKE_PROVISIONAL_TEMPLATES=1 TC_BAKE_BRANCH=my-branch npm run build
TC_BAKE_PROVISIONAL_TEMPLATES=1 TC_BAKE_BRANCH=my-branch node scripts/bake-template-packages.mjs
```

`TC_BAKE_BRANCH=main` leaves provisional packages out, like a CI build of
`main`. The override is ignored in CI (when `CI`, `WORKERS_CI` or
`GITHUB_ACTIONS` is set), so it cannot stand in for a branch variable a CI
build did not provide.

## `bible-passages/`

The Bible Passages dataset's 66 Bible book packages and their English title
tables, vendored from its **v0.1.0 release assets**
(<https://github.com/unfoldingWord/bible-passages/releases/tag/v0.1.0>):
`<BOOK>.json` as `bible-passages/<BOOK>.json` and `titles.en.<BOOK>.json` as
`bible-passages/titles/en/<BOOK>.json`, byte for byte. Each manifest entry
names its `asset` and pins its SHA-256, and each pin matched the digest
GitHub publishes for that asset when it was vendored (#1797). The entries are
in canonical book order, Genesis to Revelation, which is the order the
Template Library lists them in. None is provisional, so every build bakes
them.

Licence: CC BY-SA 4.0 (each package's `dataLicence` and `attribution`:
unfoldingWord's versification and chunk divisions, and section headings from
the Berean Standard Bible, public domain). They are credited in Menu (≡) →
About & licenses (`src/components/licenses.ts`).

`tests/fixtures/templates/bible-passages-TIT.json` is the dataset's earlier,
pre-release Titus (#1791); the shipped Titus differs from it only in its
release stamp, `version` and `source.revision`, which a test pins.

To take a newer release, download its assets, replace the files, and rewrite
each entry's `revision`, `asset` and `sha256` together; the bake refuses a
package whose own `source.revision` and `version` don't match the tag.
