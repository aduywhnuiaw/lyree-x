# Lyree X — planning folder

This folder is the source of truth for the plan, stage gates and execution rules.
The code lives in the public GitHub repository.

## Files

| File | Purpose |
|---|---|
| `PLAN.md` | Product vision, architecture, fixed decisions, feature map, risks |
| `STAGES.md` | Stage-by-stage execution plan, gates, demos, acceptance criteria |
| `DESIGN.md` | Approved visual and interaction direction, tokens, UI rules |
| `RELEASE.md` | Branch workflow, CI, installer, updates, signing, QA |
| `AGENT_CHECKLIST.md` | Mandatory checklist and prohibitions for the executing agent |
| `STATUS.md` | Live status: current stage, approvals, blockers, next step |
| `README.md` | This file: how the agent must use the planning folder |

## Stage-gate rules

1. Work only in stages. Never write the whole product at once.
2. Before a stage starts, update `STATUS.md`, create a branch from up-to-date `main`, and announce the stage scope.
3. Do only the current stage scope. Do not start the next stage.
4. Run all checks, write a stage report in the repo at `docs/reports/stage-NN.md`, and prepare a demo.
5. Show what can be shown: screenshots, screen recording, benchmark, logs, exported file.
6. Wait for explicit user approval. Silence is not approval.
7. If the user requests corrections, fix them in the same branch, re-run checks, and re-report.
8. After approval: merge the PR, update `STATUS.md`, and only then start the next stage.
9. If an architecture or scope change is needed, stop and present options. Do not silently pivot.
10. Never publish a release or merge a release PR without explicit user approval.

## Definition of done for a stage

- Scope complete; out-of-scope untouched.
- Tests green; `clippy` has no warnings; no P0/P1 bugs.
- Performance budget met.
- Design tokens used; all five states; reduced motion respected.
- Russian UI strings; docs and changelog updated.
- Stage report and demo delivered.
- User explicitly approved.

## Agent contract

- `AGENT_CHECKLIST.md` is mandatory, not advisory.
- The agent must be honest about what does not work.
- The agent must not claim "done" without evidence.
- The agent must not hide failed tests, skipped QA, or known bugs.
- The agent must keep `main` releasable at all times.
- The agent must not commit secrets, binaries, models or installers.

## Current open items

- License choice: AGPL-3.0 vs MIT/Apache-2.0.
- Windows Authenticode certificate: optional, needed for clean SmartScreen.
- Whisper model size: `small` vs `large-v3-turbo` q5; decide after tests.
- GitHub owner/repo: `lyree-x` on user account or a separate org.
- Sample JSON/CSV timing file from the user.
- Beta update channel: later, not in v1.
