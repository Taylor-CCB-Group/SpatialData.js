# @spatialdata/mcp

Shows local SpatialData stores in Claude and other MCP Apps hosts. Not published yet.

| tool | does |
| --- | --- |
| `list_stores` | the `.zarr` and `.zarr.zip` stores under the folder the server was given |
| `describe_store` | coordinate systems, elements and tables |
| `show_spatialdata` | opens the viewer tile; the host can ask it what it is showing (`get_view`) |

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

The server serves only that folder, on a loopback port under a random path. Stores on the web
need `--allow-origin https://host`. `--http <port>` serves MCP over loopback HTTP instead of
stdio, which the harness in `apps/embed` uses (`?view=viewer&store=<path>`).

Known limit: the viewer resource is about 30 MB. Claude Desktop loads it over stdio, but the
MCP TypeScript SDK's stdio client rejects messages over 10 MB unless `maxBufferSize` is raised.
