# Agent instructions

## Local skills

Before editing, check the skills available in the session and in the local skill folders. Use the skill catalog first. Read the relevant `SKILL.md` files and name the skills you are applying in your first progress update.

From the repository root, use this command to discover project and user skills, including symlinked installations. Consult the session catalog for plugin skills.

```sh
for dir in .agents/skills .codex/skills "$HOME/.agents/skills" "${CODEX_HOME:-$HOME/.codex}/skills"; do
  if [ -d "$dir" ]; then
    rg --files --hidden --follow --no-ignore -g SKILL.md "$dir"
  fi
done
```

- **Ponytail** for coding, debugging, and review. Inspect the existing flow and reuse its components, services, and tests. Make the smallest change that completes the whole task.
- **UI Skills Root** before changing screens, shared components, or user-facing copy. Follow its routing instructions to select the relevant UI skills.
- **UI Unslop** or the installed **Unslop** skill for copy cleanup, visual polish, and UI review. Use the installed animation, mobile, or accessibility skills when the change touches those areas.
- **GSD** for work that needs planning, investigation, or coordinated verification. Pick the installed workflow that matches the task, such as `gsd-quick` for a focused change, `gsd-debug` for a persistent defect, or `gsd-plan-phase` and `gsd-verify-work` for a larger feature.

Check all available skills for relevance and apply each one that fits the work. Follow skills explicitly requested by the user. When an applicable skill is unavailable, follow the rules below and say which skill was missing.

## UI and copy

- Preserve the app's Azure Mono light and dark themes. Use the existing tokens in [globals.css](src/app/globals.css), shared controls in [components/ui](src/components/ui), and the layout of neighboring screens. Keep borders and surfaces light, align labels and icons, and reserve cards for distinct sections.
- Write short, sentence-case labels in the language store staff use. Prefer “Upload sheet,” “Record payment,” “Find matches,” and “Save changes.” Keep supporting text when it explains a decision, a required field, or what happens next. If removing a sentence costs staff no information they need to finish the task, delete it. Omit taglines, decorative badges, and page subtitles on Integrations.
- Describe the work the app is doing. Use “Checking the sheet…,” “Review the matched columns,” or “No matching payment found.” Keep provider and model names in integration settings where administrators configure them. Use neutral labels such as “Get help” on everyday screens.
- Show payment and table statuses as plain text with an optional colored dot. Keep the status readable without color and avoid outlined or filled status pills.
- Use one **Upload sheet** entry point per workflow and offer available templates inside it. Keep one filter group per page. Show **All states** and **All stores** together when location filtering applies, and keep secondary options in **Filters**.
- Keep the desktop sidebar's hover expansion. Keep navigation rows, section dividers, and bottom controls in the same vertical position when the sidebar expands or collapses. Use the same control size for the profile button and adjacent header actions.
- Give actions immediate feedback. Show a specific pending label, prevent duplicate submission, and surface errors where users can act on them. Keep animations brief and honor reduced-motion settings.

## Verify UI changes

Read every added or edited user-facing string in the diff, including messages passed from API routes or services into dialogs, notifications, toasts, and empty states. For example, keep “Payment recorded” distinct from “Bank verified.” A proof upload alone establishes neither a bank match nor clearance. Exercise the changed controls in a browser and check affected shared components in both themes, on desktop and at narrow mobile widths. Verify keyboard focus and check for clipped text or horizontal page overflow. Run the relevant project checks and report what you actually verified.

## Commit subjects

Write every commit subject as a clean, specific headline with the light, witty voice shown here:

- `Catch duplicate statements before they double dip`
- `Let store reports breathe after the cleanup`
- `Give salary imports a safer landing`

Keep each subject in sentence case, 5–10 words, and under 60 characters. Preserve standard capitalization for proper names and acronyms. Use no prefix such as `feat:` or `fix:`, and no trailing period. Name the actual change first; keep the joke light, avoid generic wording, and do not reuse jokes. Clarity matters more than wordplay.

When squash-merging a pull request, set an explicit title and squash subject that follow this rule. Do not accept an auto-generated or dependency-bot subject without rewriting it. Check the final subject before completing the task.

## Version tracking

Record user-facing changes under **Unreleased** in `CHANGELOG.md` as they merge. Do not bump the application version for every commit. When preparing a release, update `package.json` and `package-lock.json` together, move the notes under a dated version heading, and create a `vX.Y.Z` tag on `main`. The release workflow validates the metadata and publishes the GitHub Release; do not create a release tag before the release is prepared.
