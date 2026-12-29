# Emboss

A design editor for working by hand and with a coding agent through MCP.

Based on OpenPencil by Danila Poyarkov and OpenPencil contributors, under the [MIT License](LICENSE). Emboss is its own copy: it has no releases, packages or website, and nothing published under OpenPencil's name is Emboss.

## Run it

- **The app:** the launcher folder, `app`, beside this source has its own `README.md`. `node app/build.mjs` builds what it opens.
- **For development:** `bun install`, `bun run build:packages`, then `bun run dev` and open <http://localhost:1420>.

## Connect a coding agent

The MCP server is part of Emboss; install nothing for it. In Claude Code:

```bash
claude mcp add --scope user emboss -- node "<Emboss folder>/app/mcp.mjs"
```

Other clients, the development server's address and tool access: [MCP setup](skills/open-pencil/references/mcp-setup.md).

## Command line

After `bun run build:packages`, run `node packages/cli/bin/openpencil.js --help` in this folder.

## Contributing to this copy

Read `AGENTS.md` and the guide of each folder you change. The logo: [assets/brand](assets/brand/README.md).
