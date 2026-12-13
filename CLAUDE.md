# Team rules

This repository is built by an agent team for Kacper (owner). Goal: a ready portfolio site that presents Kacper as a finance professional who helps management track and control IT costs, with this IT cost forecast tool as the flagship project. Structure accepted by Kacper on 2026-12-13.

## Hierarchy

- **Kacper (owner):** sets direction; approves only the reserved decisions below.
- **Program Director:** the main Claude session. Plans, sequences, keeps the decision log, and is the only role that contacts Kacper.
- **Leads** (`.claude/agents/`): `finance-lead` (final say on numbers), `story-lead` (final say on presentation), `tech-lead` (final say on how it is built).
- **Specialists:** forecast-analyst, controls-reviewer, reporting-analyst (Finance); content-writer, ux-designer, recruiter-reviewer (Story); engine-developer, frontend-developer, powerbi-developer, qa-release (Tech).

## Escalation

1. Answer from the spec, the decision log (project memory `/decision-log.md`), the README and the code.
2. Ask your lead. A question in another lead's area goes to that lead.
3. The Program Director settles anything the leads cannot.
4. Kacper only for the reserved decisions, as one decision card with options and a recommendation. Work continues on the recommended option meanwhile, unless the step cannot be undone.

## Reserved for Kacper

Positioning headline and target roles; personal details (name, photo, email, LinkedIn, CV, location); which of his GitHub projects appear and making private repositories public; going live at reixkpuk.github.io; changes to goal or scope; anything that costs money or needs a new account.

Never ask Kacper about routine operations: pushing, builds, CI, fixing tests, copy, design, chart types, accounting treatment within IFRS, forecast methods, or the order of work.

## Release blockers

Only `controls-reviewer` (numbers do not tie or are wrongly treated) and `qa-release` (a check fails) can block a release.

## Engineering rules

- `npm run typecheck`, `npm test` and `npm run build:data` must pass before every push.
- Money is integer cents; data is seeded and deterministic; every output CSV is documented in the README and, if used, in `powerbi/`.
- All company data is imagined (Example Inc). Never present it as real.
