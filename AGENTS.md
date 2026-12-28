# AI agent work history

Copilot, Antigravity, and OpenCode share this repository's instructions and work history.

After completing each user request, create one Markdown file in `.agents/history/` containing:

- The agent name (`copilot`, `antigravity`, or `opencode`).
- A heading with the JST date/time and a short title.
- A short summary of the request and the outcome.
- A detailed description of the changes.
- The changed files and checks run, when applicable.

Use the shared command:

```sh
npm run agent:log -- --agent copilot --title "History title" --request "Request summary" --result "Outcome summary" --details "Detailed changes" --files "path/to/file" --checks "npm run build (pass)"
```

The command is implemented in `.agents/scripts/add-agent-history.mjs` and creates a uniquely named file for each entry. Replace `copilot` with the agent you are using. Omit `--files` or `--checks` when there is nothing relevant to report. Keep the title and summaries brief, and describe concrete changes in `--details`; separate multiple changes with newlines. Do not copy full prompts or outputs. Never record patient or user identifying information, care details, credentials, tokens, or other secrets. Summarize or omit sensitive details instead.

The history is shared through version control. Do not edit or remove earlier entries as part of normal logging; one request must correspond to one file.
