# Nest Essentials modification inventory

Baseline [homebridge-nest-accfactory v1.0.0-beta.16](UPSTREAM.md) at `b591fb518d4c02af082f69e6e1cdc7afddaf88ed`. This inventory supplements file-level notices under [Apache 2.0 section 4](LICENSE). It covers all fork changes on `develop` since that baseline.

## Modified inherited files

| Path | Fork changes | Notice location |
|---|---|---|
| `AGENTS.md` | Scope, engineering rules and working model | Below title |
| `README.md`, `CONTRIBUTING.md` | Preview, safety, development setup, release guidance and the limited hot water research exception | Below each title |
| `CHANGELOG.md`, `PRERELEASE_NOTES.md` | Separate fork entries from archived releases | Below each title |
| `.github/FUNDING.yml`, `.github/ISSUE_TEMPLATE/config.yml` | Remove funding and redirect help to development documentation | Opening comments |
| `.github/workflows/macos-sign-in.yml` | Disable signing and release triggers on develop | Opening comment |
| `src/index.js`, `src/system.js` | Platform identity, cache retirement, excluded fallback handling and safe credential notification | Source headers |
| `src/accountsession.js`, `src/accounts.js`, `src/api/homegraph.js`, `src/grpctransport.js`, `src/credentials.js`, `homebridge-ui/public/credentials.js` | Authentication validation, bounded exchanges, recovery, cancellation and diagnostic privacy | Source headers |
| `test/system.test.js`, `test/accounts.test.js` | Task 008B session and camera credential delivery regressions | Opening comments |
| `homebridge-ui/server.js`, `homebridge-ui/public/accounts.js`, `homebridge-ui/public/main.js`, `homebridge-ui/public/app.js` | Plugin identity, configuration routing, home permissions and help links | Source headers |
| `homebridge-ui/public/index.html` | Branding, home permissions and development links | Opening HTML comment |
| `test/account-ui.test.js`, `test/hvac.test.js`, `test/platform.test.js`, `test/publish.test.js` | UI links, UUID seeds, registration and publishing safeguards | Opening comments |
| `test/accounts.test.js`, `test/config.test.js`, `test/account-ui.test.js`, `test/grpc.test.js`, `test/homegraph-api.test.js`, `test/homegraph-push.test.js`, `test/supportdump.test.js` | Task 008A authentication and session regressions | Opening comments |
| `src/config.js`, `src/system.js`, `src/api/protobuf.js`, `src/api/homegraph.js` | Explicit home grants, source isolation, cache retirement and command permissions | Source headers |
| `test/account-ui-server.test.js`, `test/account-ui.test.js`, `test/cloud-flow.test.js`, `test/config.test.js`, `test/helpers/platform-harness.js`, `test/homeaway.test.js`, `test/homegraph-api.test.js`, `test/hvac.test.js`, `test/mapping-contracts.test.js`, `test/platform.test.js`, `test/system-commands.test.js`, `test/system.test.js`, `test/weather.test.js` | Task 009 permission regressions and explicit home fixtures | Opening comments |
| `src/plugins/protect.js`, `src/system.js` | Protect alarm safety: explicit alarm states, retained alarms on unknown or offline input, faulted restore until fresh state | Source headers |
| `test/protect.test.js`, `test/device-state.test.js`, `test/helpers/discovery-fixtures.js` | Task 011 Protect alarm state expectations and explicit fixtures | Opening comments |
| `src/plugins/thermostat.js`, `src/plugins/heatlink.js` | Supported thermostat modes, target read-back, valid humidity and battery readings, optional battery percentage, unambiguous Heat Link association and identity | Source headers |
| `src/config.js`, `homebridge-ui/public/app.js`, `config.schema.json` | Optional battery percentage setting, off by default; provisional hot-water schedule sensor trial option (`off`/`occupancy`/`contact`), off by default | Source headers; nested schema description |
| `src/plugins/heatlink.js` | Provisional read-only hot-water schedule sensor and Task 015 state model integration | Source header |
| `package.json` | Identity, private flag, maintainer, links and packaged files | Package description |
| `config.schema.json` | Alias, default name, home exclusion defaults and guidance | Nested schema description |
| `package-lock.json` | Root name, version and funding metadata in Task 006 | No embedded notice. See below |

## Other classifications

- Unchanged relocation from `.github/workflows/npm-publish.yml` to `.github/tests/npm-publish.yml`. The archived test fixture is byte-identical to upstream.
- New fork files are `UPSTREAM.md`, `MODIFICATIONS.md`, `homebridge-ui/public/icons/essentials.svg`, `src/plugins/heatlink-hotwater.js`, `test/ownership.test.js`, `test/protect-safety.test.js`, `test/thermostat-heatlink.test.js`, `test/hot-water-state.test.js` and `test/helpers/hot-water-fixtures.js`. Fork planning, requirements, verification and research documents previously in the repository are now maintained outside it.
- The licence, original credits, submodule pins and inherited implementation history remain intact.

## Open source review

JSON has no comment syntax. The package description and the JSON Schema description annotation identify changes without adding configuration settings. The generated lockfile has no documented modification-notice field identified here. Task 007B left its contents untouched. Review the treatment of generated metadata and notice prominence before redistribution.

Fork history was consolidated before first publication, so every published commit already carries these notices. This record does not establish legal clearance. See [remaining distribution checks](UPSTREAM.md#outstanding-release-review).
