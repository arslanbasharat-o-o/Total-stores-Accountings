# Agent instructions

## Commit subjects

Write every commit subject as a clean, specific headline with the light, witty voice shown here:

- `Catch duplicate statements before they double dip`
- `Let store reports breathe after the cleanup`
- `Give salary imports a safer landing`

Keep each subject in sentence case, 5–10 words, and under 60 characters. Preserve standard capitalization for proper names and acronyms. Use no prefix such as `feat:` or `fix:`, and no trailing period. Name the actual change first; keep the joke light, avoid generic wording, and do not reuse jokes. Clarity matters more than wordplay.

When squash-merging a pull request, set an explicit title and squash subject that follow this rule. Do not accept an auto-generated or dependency-bot subject without rewriting it. Check the final subject before completing the task.

## Version tracking

Record user-facing changes under **Unreleased** in `CHANGELOG.md` as they merge. Do not bump the application version for every commit. When preparing a release, update `package.json` and `package-lock.json` together, move the notes under a dated version heading, and create a `vX.Y.Z` tag on `main`. The release workflow validates the metadata and publishes the GitHub Release; do not create a release tag before the release is prepared.
