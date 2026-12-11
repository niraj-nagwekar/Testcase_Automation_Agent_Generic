# Project profiles and module notes

A profile selects one Jira site/project, one Zephyr site/project, applications,
coverage categories and optional module notes. Select it explicitly using
`PROJECT_PROFILE` in the private `.env` file. Store real profiles and notes in
an access-controlled directory outside the public repository. Never put tokens
or production/personal data in them.

The example in `examples\profile.example.json` is synthetic. Copy it privately,
then configure:

| Field | Meaning |
|---|---|
| `jiraBaseUrl` | Exact Jira site URL without credentials or query. |
| `jiraProjectKey` | Uppercase project prefix of allowed Jira story keys. |
| `zephyrBaseUrl` | Exact Zephyr API base URL. |
| `zephyrProjectKey` | Uppercase destination project key. |
| `applications` | Non-empty array of application definitions. |
| `applications[].id` | Lowercase identifier containing letters, digits, `_` or `-`; first character must be a letter. |
| `components`, `labels` | Arrays of exact Jira names, compared case-insensitively. |
| `preconditions` | Reviewed common prerequisites for this application, added to generated cases. |
| `requiredCategories` | Non-empty list; each category must appear in the generated scenarios. |
| `optionalCategories` | Additional accepted category names; can be empty. |
| `modules` | Module IDs and relative or absolute note file paths; can be empty. |

Use the application's ID in generated scenarios and in `--app`. For a story
covering multiple apps use a comma-separated selection, e.g.
`--app=web,mobile`. If Jira components/labels resolve to a different scope, the
command stops. One combined case is created, with at least one scenario per
selected app. Scenario IDs include the application ID.

All arrays above must be present, including empty arrays. IDs, category names
and entries must be unique within their respective lists. Scenario priorities
are P1-P4; category names come from the selected profile. Scenario context
supports string values with simple alphanumeric/underscore field names.

## Module notes

Notes belong to the team that owns the project. Copy the synthetic
`APP-NOTES.md` template to the private profile directory. Give each module an
ID and point it to that file:

```json
{ "id": "sign-in", "notesFile": "APP-NOTES.md" }
```

Select it explicitly:

```powershell
npm run story-context EX-123 -- --app=web --module=sign-in
```

Add a `## Module: sign-in` section to the private file. With `--module=sign-in`,
only `## Shared` and that module's section are included; other module sections
are excluded. No notes are loaded without `--module`. Existing profiles can
also continue using a separate, unstructured notes file for each module.
Files named `APP-NOTES.md` must use the exact structured headings above;
missing or duplicate structured sections fail explicitly.

Notes are included as untrusted reference data in the prompt. They are not
silently applied to publication or automatically edited. Store reviewed facts,
sources, review dates and unresolved questions, not secrets. Where notes
conflict with current requirements, have a human resolve the conflict.
The operator must authorize sharing notes and story content with Copilot.

After verified publication and candidate persistence, Copilot may use the
printed review handoff to propose additions. Confirm the handoff and
`story-context` profile fingerprints match, and confirm the private notes
location before editing; ask the user if either is unclear. Never add real
project information to the repository's synthetic template. Require explicit
approval for each proposed addition, cite the story key and record review
status/date. Report unresolved conflicts without overwriting existing notes.
The CLI does not perform the review or edit the notes.

## Isolation and limitations

Each invocation uses one explicitly selected profile. The story project, Jira
site, Zephyr site, and Zephyr project must match it; no project is inferred
from another profile. This is a local configuration safeguard, **not** an
authorization or multi-tenant security boundary: protect private files with OS
permissions and use least-privilege Jira and Zephyr accounts. Profiles or notes
from untrusted sources should be reviewed before use.

The example URLs and project keys are placeholders. Jira and Zephyr credentials
stay in `.env`, not in profiles or notes. When switching projects, update the
profile path and corresponding environment settings before starting a new CLI
process. Output directories can be customized with `OUTPUT_DIR`; each selected
Jira/Zephyr site and project combination uses a separate deterministic
namespace within it, including when story keys overlap.
