# Budge MCP

Chezmoi registers the local Budge server with Codex and both Claude profiles
when `~/proj/budge/scripts/agent.ts` exists. The server reads the existing
Agent Key from `~/.config/budge/agent.json`. Keep that file outside Git.
For first-time credentials, follow the [Budge agent access instructions](
https://github.com/Lomzem/budge#agent-access). Setup replaces the server's
accepted key, so reuse a working key on this machine.

T3 Code supplies Budge to all providers in the Budge project, including
Antigravity. When restoring the project, use `t3_mcp_server_update` in T3 Code
with the Budge project's ID and expand `<home>` to the local home directory.

```json
{
  "projectId": "<Budge project ID>",
  "name": "budge",
  "server": {
    "command": "/usr/bin/bun",
    "args": ["--no-env-file", "<home>/proj/budge/scripts/agent.ts", "serve"],
    "enabled": true
  }
}
```

In a fresh T3 Code session in the Budge project, call `budge_categories`.
A successful response includes a `groups` array. Confirm that
`budge_manage_categories`, `budge_set_targets`, `budge_assign_money`, and
`budge_approve_transactions` appear in tool discovery.
