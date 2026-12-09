# Contributing to Lyree X

## Branch model

Trunk-based development. `main` is protected and always releasable.

- Branch from up-to-date `main`.
- Use `feat/`, `fix/`, `perf/`, `refactor/`, `design/`, `docs/`, `test/`, `chore/`.
- Keep branches short-lived; rebase or merge `main` daily.
- One feature or fix per PR; target under 400 changed lines.
- Squash merge; linear history; delete the branch.

## Commits

Use Conventional Commits:

```
feat(media): add folder import
fix(timeline): keep snap when Alt is released
perf(export): use NVENC for 1080p
design(text): add karaoke preset
docs(release): describe update gate
```

## Pull requests

Every PR must:

- Explain what and why.
- Include a test plan and risk/rollback notes.
- Include screenshots or a recording for UI changes.
- Pass CI: frontend lint/typecheck/test/build; Rust fmt/clippy/test.
- Keep `main` green.

No direct pushes to `main`. No merging with red CI.

## Code style

- TypeScript strict; no `any` unless documented.
- Rust: `cargo fmt`, `clippy -D warnings`.
- Colors, spacing and radii come from the design tokens.
- UI strings are Russian and externalized.
- No secrets, binaries, models or installers in git.

## Stage-gated work

The project is built in stages. Each stage has a branch, a PR, a report and an explicit user approval gate.

- Plan: `docs/planning/PLAN.md`
- Stages: `docs/planning/STAGES.md`
- Agent checklist: `AGENTS.md`
- Release and updates: `docs/planning/RELEASE.md`

Do not start the next stage before the current one is approved.
