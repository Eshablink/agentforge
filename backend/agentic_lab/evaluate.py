"""Run all fixed synthetic cases through LangGraph and real MCP stdio."""
import argparse
import asyncio
import json
from pathlib import Path

from .knowledge import ROOT
from .workflow import make_graph, mcp_tools


async def evaluate() -> dict:
    cases = json.loads((ROOT / "golden.json").read_text())
    results = []
    async with mcp_tools() as call:
        graph = make_graph(call)
        for case in cases:
            state = await graph.ainvoke({"question": case["question"]})
            checks = {key: state.get(key) == case[key] for key in ("route", "status", "source")}
            checks["answer"] = case["contains"] in state["answer"]
            passed = all(checks.values())
            category = None if passed else ("tool" if state["status"] == "error" else "agent" if not checks["route"] else "data" if not checks["source"] else "answer")
            results.append({"id": case["id"], "question": case["question"], "expected": {k: case[k] for k in ("route","status","source","contains")}, "actual": {k: state.get(k) for k in ("route","status","source","answer","attempts","trace")}, "checks": checks, "passed": passed, "failure_category": category})
    return {"fixture_type": "synthetic, deterministic, extractive; not live LLM accuracy", "total": len(results), "passed": sum(r["passed"] for r in results), "results": results}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    report = asyncio.run(evaluate())
    if args.output:
        args.output.write_text(json.dumps(report, indent=2) + "\n")
    print(f"{report['passed']}/{report['total']} golden cases passed")
    for r in report["results"]:
        if not r["passed"]:
            print(r["id"], r["failure_category"], r["checks"])
    raise SystemExit(report["passed"] != report["total"])


if __name__ == "__main__":
    main()
