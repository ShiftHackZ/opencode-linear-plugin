# OpenCode Linear Plugin

Use more than one Linear account or workspace from OpenCode Desktop. Each
connection has its own alias, OAuth sign-in, and tools from
[Linear’s official MCP server](https://linear.app/docs/mcp).

## Quick install

For OpenCode Desktop V2, install the plugin from [npm](https://www.npmjs.com/package/@morozinc/opencode-linear-plugin):

```sh
opencode plugin add @morozinc/opencode-linear-plugin
```

## Build from source

Requires OpenCode Desktop V2 and Node.js 20.19+ or 22.12+. The plugin was
built against OpenCode 2.4.3 and uses its experimental Desktop plugin API.

```sh
cd opencode-linear-plugin
npm ci
npm run build
```

Add the **absolute path to this directory** to `plugins` in your global
`~/.config/opencode/opencode.json(c)` (or `$XDG_CONFIG_HOME/opencode/opencode.json(c)`).
Keep your other plugin entries and settings.

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/absolute/path/to/opencode-linear-plugin"],
}
```

## Usage

1. Select OpenCode Desktop’s own server. Open **Settings > Linear** or choose
   **Linear** from the command palette.
2. Add an alias such as `work`. Enable **Read-only access** if you only need to
   look up issues.
3. Choose **Sign in** from the connection’s menu. Check the Linear account and
   workspace on the consent screen. Switch accounts or use a separate browser
   profile if needed. The alias is just a local label.
4. Name the alias in chat: “Using Linear work, show my open issues.” If more
   than one connection fits a request, OpenCode asks which one to use.

![Linear settings with the account alias and read-only access option](docs/screenshots/add-account.png)

The settings page shows each connection’s status and MCP namespace. You can
also find the connections under `/mcps`. **Disable** hides the tools and keeps
the sign-in. **Sign out** clears the credential and keeps the alias. **Remove**
deletes both.

OpenCode stores and refreshes OAuth credentials. The plugin keeps the alias,
server name, and connection settings.

## License and credits

[MIT License](LICENSE). Developed by [Moroz Inc.](https://moroz.cc).

Logo from [Simple Icons](https://simpleicons.org/).

This project is not affiliated with OpenCode or Anomaly.
