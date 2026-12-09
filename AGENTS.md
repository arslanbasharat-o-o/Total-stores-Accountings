# Agent Instructions

Read [DESIGN.md](DESIGN.md) before making any UI, navigation, copy, API, or schema changes. `DESIGN.md` is the single source of truth for product behavior, visual rules, security boundaries, and release standards.

## Local skills

Check local skills under `.agents/skills` and `.codex/skills` before starting non-trivial tasks, apply **Ponytail** for minimal clean engineering, **UI Skills Root** + **UI Unslop** for interface work, and **GSD** workflows when investigation or phased planning is needed.

## Verification & commits

- Keep `CHANGELOG.md` updated under `## [Unreleased]` for user-facing changes (validated by CI).
- Write commit subjects and PR squash titles in sentence case, 5–10 words, under 60 characters, with no prefix (`feat:`, `fix:`) and no trailing period.
- Run `npm run typecheck`, `npm run lint`, `npm test`, and `next build` after edits, and test affected pages in light/dark themes across desktop and mobile viewports.
