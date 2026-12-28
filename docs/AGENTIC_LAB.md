# Agentic application engineering lab

This optional, read-only lab demonstrates implementation patterns relevant to enterprise agent engineering (including Qualcomm role 3099872). It does not use Qualcomm data or represent an employer-reviewed project.

## Run locally (no paid services)
From the repo root:
```bash
cd backend
python -m venv .agentic-venv
source .agentic-venv/bin/activate  # Windows: .agentic-venv\\Scripts\\activate
python -m pip install -r agentic_lab/requirements.txt
python -m pytest -q agentic_lab_tests
python -m agentic_lab.evaluate --output ../docs/agentic-results.json
```
Python 3.12; separate dependencies so production FastAPI, authentication, pgvector, SSE and existing CI are unaffected. To view replay locally: from root, `python -m http.server 8000 --directory docs`; open `http://localhost:8000/agentic-lab.html`.

## Agent phases and tool boundary
- Route (deterministic rules) → ontology or retrieval, or abstain.
- Execute via real official MCP SDK client/session and FastMCP stdio server; two typed, allowlisted read-only tools. Bounded question length; no shell, generated SQL/SPARQL, private data or credentials. Local transport only; no OAuth or enterprise authentication is implemented.
- Finish returns a citeable source and exact evidence or safe abstention/error. No hidden reasoning or raw provider errors.
- Transient timeout/connection errors retry at most three attempts with exponential delay. Permanent failures do not retry. Cancellation propagates; tools are idempotent and read-only. A failed transport may require opening a new session; no claim of automatic reconnection.

## Knowledge placement and decisions
| Fact type | Location | Why |
|---|---|---|
| Service owner and approver | RDF/OWL ontology | Stable typed service relationships, validated for cardinality |
| Procedural deadlines and instructions | Policy retrieval corpus | Long text changes independently; preserve exact source excerpts |
| Routing and abstention rules | Graph node code | Behavior rather than organizational facts; easy to test |
| Ambiguous or missing facts | Abstain / open review | Never fabricate an owner or source |

RDFLib loads a fictional Turtle ontology, validates two required properties per service and executes a fixed SPARQL query with bound IRIs. The retrieval tool is intentionally lexical/extractive, not an embedding pipeline; existing production RAG still uses PostgreSQL+pgvector. No live LLM is needed or evaluated. In future, a model decision adapter could replace rule routing behind the same typed state contract.

## Evaluation
30 explicitly labeled synthetic golden cases: 8 structured ontology lookups, 12 policy retrievals, 10 abstentions. Each checks route, status, source and an expected answer substring. Failure categories distinguish routing, tool, data/evidence and answer errors. Pytest additionally injects transient and permanent failures, checks bounded attempts, tool allowlisting and invalid input.

Local verification (Python 3.12): 9 pytest tests passed (including the complete real-MCP evaluation), 30/30 golden cases passed. See the checked-in [actual JSON report](agentic-results.json). This is fixture coverage, not generalization, production reliability or live model accuracy. GitHub Actions reruns tests and compares regenerated reports. Chromium browser QA checks the original document workspace and the replay's case selection, source, trace, abstention, and desktop/mobile layout; deployment of the static replay requires merging the PR and successful Pages publishing.

## Known limitations
Small fictional corpus, hand-authored cases with overlapping keywords, no trained routing or vector retrieval in the lab, no domain expert review, no authenticated remote MCP, no model-version comparison. The production service remains unchanged. Extend evaluation with independent cases and model adapters before making stronger claims.
