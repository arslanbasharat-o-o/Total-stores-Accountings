# Agent Instructions

Read [DESIGN.md](DESIGN.md) before making any UI, navigation, copy, API, or schema changes. `DESIGN.md` is the single source of truth for product behavior, visual rules, security boundaries, and release standards.

## Local skills

Check local skills under `.agents/skills` and `.codex/skills` before starting non-trivial tasks, apply **Ponytail** for minimal clean engineering, **UI Skills Root** + **UI Unslop** for interface work, and **GSD** workflows when investigation or phased planning is needed.

## Verification & commits

- Keep `CHANGELOG.md` updated under `## [Unreleased]` for user-facing changes (validated by CI).
- Write commit subjects and PR squash titles in sentence case, 5–10 words, under 60 characters, with no prefix (`feat:`, `fix:`) and no trailing period.
- Run `npm run typecheck`, `npm run lint`, `npm test`, and `next build` after edits, and test affected pages in light/dark themes across desktop and mobile viewports.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
