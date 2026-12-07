# @spatialdata/mcp

Shows local SpatialData stores in Claude and other MCP Apps hosts. Not published yet.

| tool | does |
| --- | --- |
| `list_stores` | the `.zarr` and `.zarr.zip` stores under the folder the server was given |
| `describe_store` | coordinate systems, elements and tables, with sizes and storage warnings |
| `show_spatialdata` | opens the viewer tile |
| `viewer_status` | what that tile is showing, or why it failed, and which viewers are open |

Only the newest 3 viewer tiles keep their data (`--max-viewers`). Older ones show a button that
reloads them. A paused tile still holds the viewer's code, so many tiles still add up.

In Claude Desktop, add to `claude_desktop_config.json` and restart:

```json
{
  "mcpServers": {
    "spatialdata": {
      "command": "node",
      "args": ["/path/to/SpatialData.js/packages/mcp/dist/main.js", "/path/to/data"]
    }
  }
}
```

The server serves only that folder, on a loopback port under an unguessable path. Both are
fixed per folder (from a secret in `~/.spatialdata-mcp`), because a host may run several
instances and mix them. Stores on the web
need `--allow-origin https://host`. `--http <port>` serves MCP over loopback HTTP instead of
stdio, which the harness in `apps/embed` uses (`?view=viewer&store=<path>`).

Known limit: the viewer resource is about 30 MB. Claude Desktop loads it over stdio, but the
MCP TypeScript SDK's stdio client rejects messages over 10 MB unless `maxBufferSize` is raised.
