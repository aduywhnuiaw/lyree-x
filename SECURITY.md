# Security policy

## Reporting

If you find a security issue, do not open a public issue with exploit details. Contact the maintainer privately through GitHub security advisories.

## Scope

Lyree X is local-first:

- No cloud accounts or telemetry by default.
- Media stays on the user's machine.
- Updates must be signed and verified before installation.
- Secrets and signing keys never live in the repository.

## Release security

- Tauri updater signatures are mandatory.
- Authenticode signing is recommended for clean SmartScreen.
- Dependencies are checked with `cargo deny`, `cargo audit`, `npm audit`, Dependabot and CodeQL.
- Release tags are protected.
- Draft releases are invisible to the updater until a maintainer publishes them.
