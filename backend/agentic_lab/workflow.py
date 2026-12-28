from __future__ import annotations

import asyncio
import json
import os
import re
import sys
from contextlib import asynccontextmanager
from typing import Awaitable, Callable, Literal, TypedDict

from langgraph.graph import END, START, StateGraph
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

Tool = Callable[[str, dict], Awaitable[dict]]
ALLOWED = {"search_policy", "lookup_service"}


class State(TypedDict, total=False):
    question: str
    route: Literal["ontology", "retrieval", "abstain"]
    tool: str
    arguments: dict
    answer: str
    source: str | None
    status: str
    attempts: int
    trace: list[str]
    failure: str | None


@asynccontextmanager
async def mcp_tools():
    # No shell, remote endpoint, user-controlled executable or credentials.
    env = {k: v for k, v in os.environ.items() if k in {"PATH", "SYSTEMROOT", "HOME", "PYTHONPATH", "USERPROFILE"}}
    params = StdioServerParameters(command=sys.executable, args=["-m", "agentic_lab.mcp_server"], env=env)
    async with stdio_client(params) as (read, write):
        async with ClientSession(read, write) as session:
            await asyncio.wait_for(session.initialize(), timeout=10)
            async def call(name: str, arguments: dict) -> dict:
                if name not in ALLOWED:
                    raise ValueError("Tool not allowlisted")
                result = await session.call_tool(name, arguments)
                if result.isError or not result.content or result.content[0].type != "text":
                    raise ValueError("Invalid tool result")
                payload = json.loads(result.content[0].text)
                if not isinstance(payload, dict) or set(payload) != {"source", "answer"}:
                    raise ValueError("Invalid evidence schema")
                if not all(v is None or isinstance(v, str) for v in payload.values()):
                    raise ValueError("Invalid evidence values")
                return payload
            yield call


def route(state: State) -> State:
    question = state["question"].strip()
    words = set(re.findall(r"[a-z]+", question.lower()))
    services = words & {"access", "travel", "equipment", "incident"}
    fields = ({"owner"} if words & {"owner", "owns"} else set()) | ({"approval"} if words & {"approval", "approves", "approve", "approver"} else set())
    if not question or len(question) > 500:
        return {"route": "abstain", "trace": ["route:invalid_input"]}
    if fields:
        if len(services) != 1 or len(fields) != 1:
            return {"route": "abstain", "trace": ["route:ambiguous_ontology"]}
        return {"route": "ontology", "tool": "lookup_service", "arguments": {"service": next(iter(services)), "field": next(iter(fields))}, "trace": ["route:ontology"]}
    return {"route": "retrieval", "tool": "search_policy", "arguments": {"query": question}, "trace": ["route:retrieval"]}


def make_graph(call: Tool, timeout: float = 5.0, delay: float = 0.05):
    async def execute(state: State) -> State:
        trace = list(state["trace"])
        for attempt in range(1, 4):
            try:
                result = await asyncio.wait_for(call(state["tool"], state["arguments"]), timeout=timeout)
                answer, source = result["answer"], result["source"]
                if not isinstance(answer, str) or not answer.strip() or not isinstance(source, str) or not source.strip():
                    return {"attempts": attempt, "trace": trace + ["tool:no_evidence"], "status": "abstain", "failure": "data"}
                return {"attempts": attempt, "trace": trace + ["tool:success"], "answer": answer, "source": source, "status": "grounded", "failure": None}
            except (TimeoutError, ConnectionError):
                trace.append("tool:transient_failure")
                if attempt < 3:
                    await asyncio.sleep(delay * 2 ** (attempt - 1))
            except Exception:
                return {"attempts": attempt, "trace": trace + ["tool:permanent_failure"], "status": "error", "failure": "tool"}
        return {"attempts": 3, "trace": trace + ["tool:retry_exhausted"], "status": "error", "failure": "tool"}

    def finish(state: State) -> State:
        status = state.get("status", "abstain")
        return {"status": status, "attempts": state.get("attempts", 0),
                "answer": state.get("answer", "Tool unavailable." if status == "error" else "Insufficient evidence."),
                "source": state.get("source"), "failure": state.get("failure", "agent"),
                "trace": state["trace"] + ["finish:" + status]}

    graph = StateGraph(State)
    graph.add_node("route", route)
    graph.add_node("execute", execute)
    graph.add_node("finish", finish)
    graph.add_edge(START, "route")
    graph.add_conditional_edges("route", lambda s: "finish" if s["route"] == "abstain" else "execute", {"finish": "finish", "execute": "execute"})
    graph.add_edge("execute", "finish")
    graph.add_edge("finish", END)
    return graph.compile()
