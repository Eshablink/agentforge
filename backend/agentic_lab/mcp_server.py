"""Read-only MCP server using official SDK and local stdio transport."""
import json
from typing import Literal
from mcp.server.fastmcp import FastMCP
from .knowledge import lookup, retrieve

server = FastMCP("AgentForge fictional workflow tools")


@server.tool()
def search_policy(query: str) -> str:
    """Retrieve a fictional policy excerpt and source identifier."""
    return json.dumps(retrieve(query))


@server.tool()
def lookup_service(service: Literal["access", "travel", "equipment", "incident"],
                   field: Literal["owner", "approval"]) -> str:
    """Return one validated RDF fact using a fixed SPARQL query."""
    return json.dumps(lookup(service, field))


if __name__ == "__main__":
    server.run(transport="stdio")
