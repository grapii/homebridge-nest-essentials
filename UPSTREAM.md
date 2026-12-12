# Source provenance and distribution review

[Nest Essentials](https://github.com/grapii/homebridge-nest-essentials) is independently maintained and inherits the implementation of [homebridge-nest-accfactory](https://github.com/n0rt0nthec4t/homebridge-nest-accfactory). The local tag `v1.0.0-beta.16` resolves to [b591fb518d4c02af082f69e6e1cdc7afddaf88ed](https://github.com/n0rt0nthec4t/homebridge-nest-accfactory/commit/b591fb518d4c02af082f69e6e1cdc7afddaf88ed). Local main, origin/main and upstream/main matched that commit at assessment. No remote freshness claim is made.

Task 002 started develop at this commit. Documentation changes begin the fork history. Preserve the tag, original Git authorship, source notices, [upstream guide](README.md), [release history](CHANGELOG.md) and [pre-release notes](PRERELEASE_NOTES.md). For future imports record the upstream commit, compare actual changes and document subsequent local adaptations separately.

## Pinned dependencies

[Submodule origins](.gitmodules) and Git tree entries define the baseline. Task 003 verified public GitHub metadata and exact HTTPS origins before checkout. No URL rewrites or submodule URL overrides were present. Each clean checkout matched both the documented revision below and the parent gitlink at `b3ef945d59e71ad34cbec1de9c34fa72ebc8ca92`. No nested declarations or gitlinks were found. These results describe the pinned snapshots only.

| Module | Exact revision |
|---|---|
| HomeKitDevice | `3ee66051b1e6f3d74e57e809ee75759a55f223a7` |
| HomeKitHistory | `5440ef958f8c52341538d2de0bb540b4a8699281` |
| fetchWrapper | `12a62cfe8fa0ee0859baedf5b4e360e73ea80732` |

## Verified module notices

All three LICENSE files are identical Apache License 2.0 texts. Their terms match the parent through END OF TERMS AND CONDITIONS. They also include the standard application appendix. Its placeholder copyright line is a template. Each implementation credits its upstream author in the header. No separate project copyright declaration, NOTICE file or module-specific AGENTS.md was found in these snapshots.

| Public source | Licence at checkout | Author credit |
|---|---|---|
| [HomeKitDevice](https://github.com/n0rt0nthec4t/HomeKitDevice) | [Apache-2.0](src/HomeKitDevice/LICENSE) | [Header](src/HomeKitDevice/HomeKitDevice.js#L98) |
| [HomeKitHistory](https://github.com/n0rt0nthec4t/HomeKitHistory) | [Apache-2.0](src/HomeKitHistory/LICENSE) | [Header](src/HomeKitHistory/HomeKitHistory.js#L39) |
| [fetchWrapper](https://github.com/n0rt0nthec4t/fetchWrapper) | [Apache-2.0](src/fetchWrapper/LICENSE) | [Header](src/fetchWrapper/fetchWrapper.js#L17) |

Under [Apache 2.0 section 4](https://www.apache.org/licenses/LICENSE-2.0), provide recipients a licence copy, prominently identify modifications in changed files, retain applicable source notices and reproduce applicable NOTICE attributions if supplied. Preserve the existing author headers. No module source was modified.

## Task 006 identity and automation

The fork package retains the upstream author field and records grapii as maintainer. Original source headers, licence, the archived README, branding, release history and the separately named sign-in helper preserve attribution. The active UI uses its own mark. Upstream funding links were removed from fork metadata. Account artwork remains subject to the review below.

On `develop` the package is private. The default branch `main` retains inherited automation. See the [modification inventory and open source review](MODIFICATIONS.md). The inherited npm workflow moved intact to [an inactive test fixture](.github/tests/npm-publish.yml) so its routing and note extraction can still be tested. It formerly accepted main pushes and published releases, used npm trusted publishing and could create tags and GitHub releases. The [helper workflow](.github/workflows/macos-sign-in.yml) retains build tests but has no tag trigger and its signing and release job is disabled. Its original signing secret references belong to that inactive job. Test and media workflows remain available. Scheduled stale issue handling and dependency update rules are separate from publishing.

Before enabling releases, decide package ownership and availability, supported release matrix, trusted publisher and GitHub permissions, helper distribution and signing, and final notice packaging. Review changes before merging into branches that still contain upstream automation. No tags, releases or remote workflow runs were created.

## Outstanding release review

- Preserve [Apache 2.0](LICENSE), applicable notices and attribution. Mark changed files prominently and check any NOTICE material in distributed components. No separate root NOTICE was found.
- Retain embedded Google notices in [status.proto](src/protobuf/google/rpc/status.proto) and [stream_body.proto](src/protobuf/google/rpc/stream_body.proto) and Chromium BSD-style conditions in [mcs.proto](src/protobuf/googlehome/mcs.proto). Check binary and source packaging.
- The [build](scripts/build.js#L36) copies the three implementations without their individual licence files. The package manifest includes the root licence. Inspect the final archive for author headers, complete licence coverage and any additional notices before distribution. The local build has been checked. Distribution clearance remains open.
- Audit the resolved [lockfile](package-lock.json) and actual artifacts, including MIT, BSD, Apache and MPL entries. Review mediabunny 1.66.5 under MPL-2.0 for applicable source availability obligations.
- Review trademark permissions for account artwork separately from the root licence. Establish provenance of bundled media and branding. Check FFmpeg terms if distributed.
- Review the [macOS helper](tools/macos-sign-in/README.md) separately for bundled components, branding, client identifiers, service terms, signing and release packaging. Its release process is separate from the plugin.
- Review workflow targets, package contents and publication authority before release. No licence clearance or permission to publish is implied.
