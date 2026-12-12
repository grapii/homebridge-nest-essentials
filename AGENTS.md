# Homebridge – Nest Essentials contributor instructions

> Modified by the Nest Essentials fork from homebridge-nest-accfactory beta.16 for engineering guidance, working model and project scope. See [modifications](MODIFICATIONS.md).

This is an independently maintained fork of [homebridge-nest-accfactory](https://github.com/n0rt0nthec4t/homebridge-nest-accfactory). The engineering rules below adapt its beta.16 instructions. Preserve the upstream licence, copyright, notices, attribution and Git history. See [UPSTREAM.md](UPSTREAM.md).

## Identity and decision order

The package is `homebridge-nest-essentials`, display name **Nest Essentials**, platform alias `NestEssentials`, initial development version `0.1.0-alpha.1`. Keep publishing disabled until explicitly authorised. Use [the personal repository](https://github.com/grapii/homebridge-nest-essentials) only for explicitly authorised pushes. Never push to upstream or work repositories. Never publish to npm without explicit authorisation. Check workflow triggers before pushing tags or branches.

Confirm the approved milestone and its scope before work. Establish a working isolated upstream baseline before functional changes. Preserve all existing functionality during baseline establishment. Retain the default protobuf API initially. Implement and verify hot water enhancements before streamlining. Maintain upstream compatibility where practical.

Keep development and production completely separate. Never access or modify production without explicit product owner authorisation. Use isolated storage, bridge identity and caches. Never expose credentials, tokens, device identifiers, sensitive payloads or private configuration in any output. Use fabricated fixtures. Keep names, private installation details, personal paths and network details out of public additions.

## Working model

The product owner sets priorities, approves milestones, makes consequential product decisions and performs physical acceptance testing. Contributors and coding agents own design, implementation, testing and documentation within an approved milestone. Milestone approval does not grant permission for unrelated changes, live access, publication or pushes. Ask only for consequential decisions, required permissions, secure credential setup or physical testing. Reproduce suspected defects before remediation and respect the scope of assessment-only and regression-only milestones.

## Target scope

- Support Nest Learning Thermostat, UK/EU Nest Heat Link and Nest Protect through Homebridge HAP and Apple Home. Preserve child bridge support and optional Eve history.
- Use Google Home refresh token and Device ID authentication with automatic renewal and reconnection. Discover multiple homes, require explicit inclusion and let home exclusion take precedence. Deny unknown or ambiguous homes. Apply device filters within permitted homes, including for manual configuration. Support global defaults with individual overrides.
- Thermostat requirements cover current and target temperature, heating mode and control, actual activity, optional humidity and optional battery percentage disabled by default.
- Provide manual hot water boost and cancellation with configurable duration. Keep read-only scheduled period ON/OFF and actual heating activity independent. Include schedule enabled status, next transition and remaining boost only where verified. Never infer scheduled activity solely from boiler activity or absence of boost. Verify field semantics independently for each API.
- Protect must report smoke, carbon monoxide, connectivity, faults and low battery. Support optional motion or occupancy, supported replacement and expiry information, and optional battery percentage disabled by default. Never present unknown, missing, stale or invalid safety data as confirmed normal. Never clear an alarm because information disappeared.
- Outside the final scope are cameras, doorbells, Yale locks, Nest Secure, weather stations, Home/Away occupancy accessories, streaming, FFmpeg, HomeKit Secure Video, legacy Google cookie and original Nest account authentication, and physical cylinder temperature monitoring. Matter is excluded from the initial release. The safeguards below apply to all inherited paths while present.

## Engineering practice

Apply `core-engineering-principles` when available. These repository rules take precedence and stand alone when it is unavailable. Trace callers and data ownership before editing. Prefer small, maintainable changes that preserve existing contracts. Avoid unrelated rewrites and formatting churn. Follow surrounding ESM conventions, ESLint and Prettier. Validate boundary inputs, handle partial failures explicitly, bound retries and clean up owned resources. Cover changed behaviour and failure paths with regression tests. Keep per-module line, function and branch coverage floors intact.

Separate verified facts, assumptions and proposals. Never claim a test passed without evidence. Record exact versions, commands, results and outstanding checks. At the end of substantial work record evidence, decisions, known defects and outstanding work in the project documentation. Preserve upstream release records separately from fork changes. Documentation-only work does not require executing application code.

## Provenance and Attribution

Preserve accurate authorship, source history, copyright notices, licence notices, and attribution when modifying or reusing code.

Distinguish inherited implementation from subsequent contributions. Renaming, restructuring, translating, or extending existing code does not by itself establish independent development. Independent maintenance does not imply independent development.

When assessing code from a fork, establish its relationship to this project using commit history and actual code comparisons. Do not attribute inherited upstream functionality to the fork, or attribute the fork's original additions to upstream.

Support provenance statements with specific evidence and identify uncertainty where the history is incomplete. Do not infer authorship solely from repository ownership, package names, rewritten history, or project descriptions. Keep individual disputes and unsupported allegations out of project instructions.

## Runtime and Homebridge Support

- Use `engines.node` and `engines.homebridge` in `package.json` for the declared runtime ranges.
- The inherited plugin supports Homebridge 2.x from 2.4.0 with Node.js 22.13.0 or later within Node 22, Node 24 and Node 26, as declared in `package.json`. Retain Node.js 22 support until 30 April 2027. Homebridge 1.x compatibility is no longer required for the plugin. Preserve independently supported standalone HAP environments in shared modules.
- Use Node.js APIs available across the declared range. When validating Node.js 26, check the specific Homebridge version in use and report the pairing tested.

## Repository Map

| Area | Path |
| --- | --- |
| Shared accessory lifecycle | `src/HomeKitDevice/HomeKitDevice.js` |
| Shared streaming and transport interface | `src/plugins/camera/streamer.js`, `src/plugins/camera/streamtransport.js` |
| Camera transports | `src/plugins/camera/webrtc.js`, `src/plugins/camera/nexustalk.js` |
| FFmpeg probing and capabilities | `src/plugins/camera/ffmpeg.js` |
| Nest and Google API clients and gRPC transport | `src/api/protobuf.js`, `src/api/homegraph.js`, `src/grpctransport.js` |
| Support dumps | `src/supportdump.js` |

## Documentation and JSDoc

Do not add JSDoc solely because existing code is undocumented. Update existing JSDoc when a change makes it inaccurate. Add new JSDoc only when the task requests documentation, a new public or shared API needs a documented contract, or the surrounding documented interface requires it.

Use ordinary comments for non-obvious implementation reasoning, protocol behaviour, lifecycle decisions, compatibility requirements, workarounds, and failure handling.

## HomeKitDevice

`HomeKitDevice` provides the shared accessory lifecycle and HomeKit abstraction. Changes affecting it can impact many device types and runtime environments.

When changing its integration or callers, identify and verify the affected paths from this list:

- Homebridge HAP
- Standalone HAP-NodeJS where supported
- Optional Homebridge Matter
- Cached Homebridge accessories
- Accessory registration and removal
- Persistence
- Lifecycle messages including `ADD`, `UPDATE`, `REMOVE`, and `SHUTDOWN`
- Existing accessory identity

Preserve the accessory UUID derived by `HomeKitDevice.generateUUID` from the plugin name and device serial number. Preserve each existing HAP service's type UUID and the subtype supplied by its device plugin, including where a subtype is absent. When changing device mapping or registration, check that an existing cached accessory and its services still resolve to the same identities.

Fix genuinely shared lifecycle behaviour in `HomeKitDevice`. Keep device-specific behaviour in the relevant device plugin.

## Nest and Google APIs

The same physical device may be represented through both Nest and Google data sources.

Where both sources are available:

- Preserve the established preference for Google data where applicable.
- Check each source's schema and semantics before treating properties as equivalent.
- Normalise equivalent states at an appropriate shared boundary.
- Retain source-specific handling where behaviour genuinely differs.
- Preserve required fallback behaviour.

Nest REST and Google Observe/gRPC connections are long-running infrastructure. Preserve established authentication refresh, retry, backoff, reconnect, and shutdown semantics unless the change specifically addresses them.

Before removing a Nest fallback, establish that supported devices and accounts no longer require it.

## Transitional media safeguards

The following camera, doorbell, streaming, HKSV and FFmpeg instructions apply only while those inherited components remain. They impose no permanent product requirement and must not block planned removal after baseline and hot water validation.

### Cameras and Doorbells

Trace camera changes across the affected layers, including camera plugin logic, `Streamer`, `StreamTransport`, WebRTC, NexusTalk, FFmpeg, RTP/H264 handling, media timelines, jitter buffering, snapshots, HomeKit live streaming, HomeKit Secure Video, and two-way audio.

Keep transport-specific behaviour in the relevant transport implementation. Keep genuinely protocol-independent media scheduling, buffering, lifecycle, and output behaviour in the shared streaming layer.

When changing streaming lifecycle behaviour, identify and verify the affected transitions from this list:

- Startup and source acquisition
- Replacement and reconnect
- Requested stop and unexpected termination
- Stale sessions
- HomeKit failing to send a STOP request
- Asynchronous teardown
- Application shutdown

A stale or stopping stream must not tear down its replacement.

Ownership of transports, FFmpeg processes, timers, listeners, and gRPC connections must remain clear.

### HomeKit Secure Video

HKSV is required for supported camera and doorbell accessories.

For changes affecting recording, identify and verify the affected parts of the recording path:

- Decoder-safe H264 startup
- SPS/PPS availability
- Keyframe handling
- MP4 initialisation
- Recording session teardown
- FFmpeg encoder behaviour
- Hardware and software encoding
- HomeKit recording lifecycle behaviour

Do not assume behaviour verified for live streaming is automatically correct for HKSV recording.

### FFmpeg

Camera live streaming, HKSV recording, and talkback depend on FFmpeg.

- Use `FFMPEG_VERSION` in `src/consts.js` as the minimum-version requirement, enforced through `FFmpeg.hasMinimumSupport` in `src/plugins/camera/ffmpeg.js`.
- Keep required codec checks enforced.
- Preserve software encoding fallback where supported.
- Select hardware acceleration only when the relevant encoder is actually usable.
- Raspberry Pi DRM graphics nodes are not evidence of NVENC, QSV, or VAAPI encoding support.
- Raspberry Pi V4L2 encoder detection must identify the encoder rather than assuming a fixed `/dev/video*` number.

Avoid unnecessary FFmpeg probes, particularly in frequently constructed or latency-sensitive paths.

### Streaming Performance

RTP processing, jitter buffering, H264 handling, media timelines, and output scheduling are latency-sensitive paths.

Be particularly cautious about introducing:

- Repeated packet or queue scans
- Repeated sorting
- Unnecessary buffer copies
- Unbounded queues
- Synchronous external operations
- Repeated codec parsing
- Diagnostics work when diagnostics are disabled

Preserve bounded buffering, decoder recovery, and stream correctness. Support any performance improvement claim with evidence.

## Native HomeKit Functionality

Follow the [native HomeKit functionality policy in CONTRIBUTING.md](CONTRIBUTING.md#native-homekit-functionality) when implementing or reviewing device functionality.

The sole fork exception is [hot water status research](CONTRIBUTING.md#native-homekit-functionality). Optional, read-only standard HAP sensors may be evaluated for verified scheduled periods and actual heating. Require separate implementation approval and Apple Home evaluation before adopting a mapping. Never invent temperatures, make status writable or convert uncertainty to OFF. Document any repurposing and allow users to disable it.

Otherwise expose device functionality only through HomeKit services and characteristics that accurately represent its purpose. Prefer standard HomeKit representations. A custom characteristic can be appropriate when it accurately represents a real device capability and follows the identifier, data type, permission, and value requirements in `CONTRIBUTING.md`. A project maintainer decides whether to accept a new custom characteristic. An explicit implementation request from a maintainer is sufficient authorisation to proceed.

Do not create artificial switches, outlets or lights for status. Outside the research exception, do not repurpose standard HomeKit characteristics or their defined values to represent unrelated device functionality.

Leave functionality unexposed until an appropriate representation is approved. Optionality alone does not justify a workaround.

## Device Plugins

Device plugins own interpretation and behaviour specific to their Nest or Google device type.

- Preserve existing HomeKit service and characteristic identity where possible.
- Update service state without recreating the service.
- Add or remove optional services according to actual device capability and configuration.
- Expose controls only for operations the underlying device supports.
- Keep device-specific workarounds in the relevant plugin unless evidence establishes that the behaviour is shared.

## Configuration

Preserve existing configuration compatibility unless a breaking change is explicitly intended.

The project supports plugin-level options, account configuration, per-home configuration, device configuration, and per-device overrides.

Preserve the meaning and default of existing options unless the change explicitly updates them. Prefer reliable automatic detection over adding a configuration option. Keep Homebridge UI configuration consistent with the schema and documented behaviour.

## Logging and Support Dumps

Keep normal logs useful without flooding them with expected camera, network, polling, or lifecycle events. Put detailed streaming and protocol diagnostics in debug logging or support dumps where appropriate.

Keep support-dump collection bounded and avoid significant background processing when it is disabled.

Never expose Nest or Google authentication credentials, cookies, OAuth tokens, or other secrets in logs or support dumps.

When suppressing expected errors or warnings, preserve visibility of unexpected variants that may indicate a real failure.

## Security

Apply security by design to this plugin's account, device, network, and process boundaries. Preserve these protections in failure and recovery paths as well as successful operations. Follow the [security guidance in CONTRIBUTING.md](CONTRIBUTING.md#security).

When changing security-sensitive code, verify the affected paths:

- For authentication, session refresh, or device routing, preserve TLS certificate validation and check that credentials, device data, and commands stay scoped to the correct account and device. When changing refresh or reconnect behaviour, check whether a response from a superseded session can affect the current session.
- For logging or support dumps, prevent secret disclosure and check redaction in debug output and error paths as well as normal output. Use fabricated credentials in regression tests.
- For FFmpeg or other external commands, pass arguments separately from the executable and keep shell execution disabled. Validate externally supplied values against the expected type, range, format, and supported protocols where applicable.
- For Nest and Google input, validate source-specific data before using it to select accounts or devices, construct requests, or update accessory state. Reject unsupported or unauthorised commands without reporting success. Preserve bounded queues, buffers, retries, and resource cleanup in the affected paths.
- For dependency security fixes, check the resolved version in the lockfile, including affected transitive dependencies.

Report the security checks performed and any affected live paths that remain unverified.

## Dependencies

Reuse the runtime or an existing dependency where it meets the requirement. When adding a dependency, explain the gap it fills and verify compatibility with the declared runtime ranges.

## Project Documentation

- During alpha or beta development, record meaningful changes under the current fork-specific pre-release heading once established in `PRERELEASE_NOTES.md`. Never add fork changes to an upstream release heading. Each heading covers that release only. If no heading is established, flag the missing target and leave version assignment to release preparation.
- When preparing a final release, consolidate meaningful outcomes into `CHANGELOG.md`.
- Shared modules such as `HomeKitDevice` may maintain a separate code-date changelog. Follow the module's existing convention.
- Update existing code-version dates in modified source files using the task environment's current date in `YYYY.MM.DD` format. Use the local date as a fallback. Find source files with these dates using `rg -n -i 'code version' src`.

## Repository-Specific Verification

| Check | Command |
| --- | --- |
| Tests | `npm test` |
| Lint | `npm run lint` |
| Tests with coverage | `npm run test:coverage` |
| Build | `npm run build` |
| Lint, coverage, and build | `npm run check` |

Follow the coverage requirements in [CONTRIBUTING.md](CONTRIBUTING.md). New production modules require test coverage and an entry in `test/coverage-baseline.json`.

Choose checks that cover the changed behaviour. For streaming and HKSV, follow affected behaviour across the transport, `Streamer`, FFmpeg, and HomeKit boundaries. For shared `HomeKitDevice` changes, check the affected lifecycle paths and HAP environments. For Nest and Google data processing, check both sources where either can produce the affected input.

Report which affected paths were exercised and identify any relevant paths that could not be checked. Hardware-specific behaviour that cannot be exercised locally must be identified as **not hardware-verified**. Do not treat successful unit tests as evidence that camera hardware, FFmpeg hardware acceleration, Google or Nest backend behaviour, or physical HomeKit devices have been verified.
