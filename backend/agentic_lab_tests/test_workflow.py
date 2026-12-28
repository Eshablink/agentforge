import asyncio

import pytest
from agentic_lab.knowledge import lookup, ontology, retrieve
from agentic_lab.evaluate import evaluate
from agentic_lab.workflow import make_graph, mcp_tools


def test_golden_dataset_real_mcp():
    report = asyncio.run(evaluate())
    assert report["total"] == 30
    assert report["passed"] == report["total"], [r for r in report["results"] if not r["passed"]]


def test_ontology_and_bound_lookup():
    assert len(ontology()) > 10
    assert lookup("access", "owner")["answer"] == "Identity Operations"
    with pytest.raises(ValueError):
        lookup("access", "arbitrary SPARQL")


def test_retrieval_abstention():
    assert retrieve("Travel reimbursement receipts?")["source"] == "POL-02"
    assert retrieve("travel airline preference")["source"] is None


@pytest.mark.parametrize("failures,expected,status", [(0,1,"grounded"), (2,3,"grounded"), (3,3,"error")])
def test_bounded_transient_retry(failures, expected, status):
    calls = 0
    async def tool(name, args):
        nonlocal calls
        calls += 1
        if calls <= failures:
            raise TimeoutError()
        return {"answer": "fixture", "source": "POL-01"}
    result = asyncio.run(make_graph(tool, delay=0).ainvoke({"question":"Access ticket?"}))
    assert calls == result["attempts"] == expected
    assert result["status"] == status
    assert result["trace"].count("tool:transient_failure") == failures


def test_permanent_error_no_retry_and_no_leak():
    async def tool(name, args):
        raise ValueError("PRIVATE")
    result = asyncio.run(make_graph(tool, delay=0).ainvoke({"question":"Access ticket?"}))
    assert result["attempts"] == 1
    assert result["status"] == "error"
    assert result["source"] is None
    assert "PRIVATE" not in str(result)


def test_mcp_allowlist():
    async def run():
        async with mcp_tools() as call:
            with pytest.raises(ValueError):
                await call("arbitrary", {})
    asyncio.run(run())


def test_invalid_query_skips_tool():
    async def tool(name, args):
        pytest.fail("Invalid input must not call a tool")
    result = asyncio.run(make_graph(tool).ainvoke({"question": "x" * 501}))
    assert result["attempts"] == 0
    assert result["status"] == "abstain"
