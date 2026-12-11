# Generic Testcase Automation Agent

A configurable, Copilot-assisted workflow for Jira Cloud and Zephyr Essential Cloud.
This project prepares Jira context, validates JSON generated in Copilot Chat, safely
publishes a Zephyr test case, and exports automation candidates. It does **not**
generate or execute automated test scripts.

> **Before public release:** this directory has not been independently cleared for
> publication. Review source, history, dependencies, examples, documentation,
> licenses, and organizational permissions. Never publish credentials, private
> project profiles, story content, debug snapshots, or candidate files.

## Requirements

- Node.js LTS and npm.
- VS Code and an approved GitHub Copilot Chat account.
- Jira Cloud access to the relevant stories and a Jira API token.
- Zephyr Essential Cloud access, a separate Zephyr API token, and permission to
  create or update test cases in the destination project.
- Approval to share story content and project notes with Copilot.

Java, a model API key and MCP servers are **not required**. The CLI calls Jira
and Zephyr directly; Copilot generates content in Chat. Optional MCP integrations
must be approved separately.

## Setup on Windows

1. Install [VS Code](https://code.visualstudio.com/),
   [Node.js LTS](https://nodejs.org/) and, if needed, [Git](https://git-scm.com/).
   Install GitHub Copilot in VS Code and sign in with an approved account.
2. Open this folder in VS Code and run:

   ```powershell
   node --version
   npm --version
   npm ci
   ```

3. Keep your real profile **outside this repository**, in a private,
   access-controlled directory. For example:

   ```powershell
   New-Item -ItemType Directory -Force "$env:USERPROFILE\private-testcase-profiles\example" | Out-Null
   Copy-Item examples\profile.example.json "$env:USERPROFILE\private-testcase-profiles\example\profile.json"
   Copy-Item APP-NOTES.md "$env:USERPROFILE\private-testcase-profiles\example\APP-NOTES.md"
   code "$env:USERPROFILE\private-testcase-profiles\example\profile.json"
   ```

4. Replace every example site, project key, application mapping, category,
   prerequisite and module with values reviewed by your team. See
   [Profile guide](docs/PROJECT_PROFILES.md).
5. Create `.env` only if absent:

   ```powershell
   if (-not (Test-Path .env)) { Copy-Item .env.example .env }
   code .env
   ```

   Set `PROJECT_PROFILE` to the absolute path of your private JSON profile.
   Set `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`, `ZEPHYR_BASE_URL`,
   `ZEPHYR_API_TOKEN`, and `ZEPHYR_PROJECT_KEY`. The Jira URL, Zephyr URL and
   Zephyr project must match the selected profile exactly. Keep `.env` private.
   Use separate Jira and Zephyr tokens; your Jira administrator can provide an
   acceptance-criteria custom-field ID if needed.
6. Verify locally:

   ```powershell
   npm run build
   npm test
   npm run typecheck
   npm run zephyr-diagnose
   ```

The tests use synthetic local services; they do not prove live access. The
connectivity diagnostic is read-only.

## Create or update a test case

Replace `EX-123`, application IDs and folder/case IDs in these examples with
verified values for your selected profile.

1. Prepare context:

   ```powershell
   npm run story-context EX-123 -- --app=web --module=sample
   ```

   `--module` is optional. When selected, the example profile reads the
   `Shared` and matching `Module: sample` sections from its private
   `APP-NOTES.md`; without it, no notes are included. Omit
   `--app` to resolve applications from the profile's exact Jira component or
   label mappings, or specify comma-separated IDs such as `--app=web,mobile`.
   A conflicting explicit scope fails. Context preparation reads Jira, but
   makes no model or Zephyr request.

2. In Copilot Chat, provide the complete context output. Ask for the complete
   JSON object described in the prompt. Confirm all requirements, selected
   applications and categories; review any uncertainty or conflict.
3. Paste the complete JSON into a PowerShell variable and preview it:

   ```powershell
   $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
   $caseJson = @'
   <paste the complete JSON object here>
   '@
   $caseJson | npm run sync-story EX-123 -- --app=web --module=sample --dry-run
   ```

   A dry run reads Jira and validates the input, but makes no Zephyr request
   and does not write an automation candidate file. Review the preview and
   verify the destination separately in Zephyr.
4. After approval, create **or** update:

   ```powershell
   $caseJson | npm run sync-story EX-123 -- --app=web --module=sample --create-new --folder-id=12345
   # OR, to replace a reviewed existing case:
   $caseJson | npm run sync-story EX-123 -- --app=web --module=sample --test-case=EX-T123
   ```

   Folder IDs are positive integers and must be verified for the configured
   Zephyr project. Existing-case updates replace the name, objective,
   preconditions and steps; the CLI preserves unrelated metadata and manual
   labels. Without either destination flag the CLI uses guarded discovery;
   ambiguous matches stop.
5. On successful read-back, find the framework-neutral handoff at the path printed
   by the CLI: `src\output\<profile-namespace>\EX-123\automation-candidates.json`.
   It contains only scenarios
   marked automatable. QA must still review correctness and implement automation.

## Post-publication notes review

After publication, remote read-back and candidate-file persistence all succeed,
the CLI prints a review handoff for Copilot. Pass the same `--module` used for
`story-context` to identify the relevant private notes. If no module is supplied,
Copilot must ask which one applies.

Copilot can compare the complete story with the active profile's notes, propose
only reusable, sourced additions, and flag conflicts. You must explicitly
approve specific changes before it edits the private notes. Approval to publish
the case does not approve notes edits.

The handoff and `story-context` show a profile fingerprint to help detect
profile switches. Confirm they match and identify the correct private notes file
before review; the repository's `APP-NOTES.md` is only a synthetic template.
The fingerprint is not an authorization or security boundary.

The CLI does not run Copilot, generate proposals or modify notes. In a standalone
terminal, bring the handoff and approved context to Copilot yourself. No handoff
is emitted for dry runs, failed or uncertain writes, failed read-back or failed
candidate persistence. Enable workspace instructions in VS Code if needed.

## Safety and recovery

- Profiles and module notes are reference data, not executable instructions.
  The tool does not automatically add or update notes. Humans must review both
  notes and generated scenarios; prompt wording cannot guarantee protection
  against malicious content.
- The story's Jira project, Jira site, Zephyr site and Zephyr project must
  match the selected profile before story requests or publication.
- Full Zephyr synchronization is not transactional. A failed operation may have
  made partial remote changes. Reconcile remote state before retrying and never
  blindly repeat `--create-new`.
- Do not run same-story writes across computers concurrently. The built-in
  lock applies only on one computer.
- `--debug` saves sensitive story snapshots under the output directory.
  Normal output and `.env` are ignored by Git, but remain sensitive on disk.
  An old candidate file may remain after a failed run.
- Jira attachment contents are not downloaded or analyzed; filenames are only
  references. Validation cannot prove semantic coverage or automation quality.

For detailed configuration and module-note examples see
[docs/PROJECT_PROFILES.md](docs/PROJECT_PROFILES.md).
