from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Literal

from rdflib import Graph, Namespace, RDF, Literal as RDFLiteral

ROOT = Path(__file__).parent
AF = Namespace("https://example.invalid/agentforge/")
SERVICES = ("access", "travel", "equipment", "incident")
FIELDS = ("owner", "approval")


def ontology() -> Graph:
    graph = Graph().parse(ROOT / "knowledge.ttl", format="turtle")
    for service in SERVICES:
        subject = AF[service]
        if (subject, RDF.type, AF.Service) not in graph:
            raise ValueError("Missing service class")
        for field in FIELDS:
            values = list(graph.objects(subject, AF[field]))
            if len(values) != 1 or not isinstance(values[0], RDFLiteral) or not str(values[0]).strip():
                raise ValueError("Invalid ontology entry")
    return graph


def lookup(service: Literal["access", "travel", "equipment", "incident"],
           field: Literal["owner", "approval"]) -> dict:
    if service not in SERVICES or field not in FIELDS:
        raise ValueError("Unsupported ontology lookup")
    graph = ontology()
    # Fixed query, bound IRIs; never execute user-supplied SPARQL.
    rows = list(graph.query(
        "SELECT ?value WHERE { ?service ?field ?value . }",
        initBindings={"service": AF[service], "field": AF[field]},
    ))
    return {"source": str(AF[service]), "answer": str(rows[0][0])}


def retrieve(query: str) -> dict:
    """Small extractive lexical baseline; no embedding or LLM quality claim."""
    if not 1 <= len(query) <= 500:
        raise ValueError("Invalid query length")
    tokens = set(re.findall(r"[a-z]+", query.lower()))
    docs = json.loads((ROOT / "policies.json").read_text())
    matched = [d for d in docs if d["topic"] in tokens]
    # Require at least one additional matching content term, ignoring question words.
    stop = {"the", "a", "an", "is", "what", "how", "when", "do", "i", "for", "to", "my", "of", "and", "must", "can", "be", "in"}
    scored = [(len((tokens - stop - {d["topic"]}) & set(re.findall(r"[a-z]+", d["text"].lower()))), d) for d in matched]
    ranked = sorted(((score, d) for score, d in scored if score > 0), key=lambda p: (-p[0], p[1]["id"]))
    if len(ranked) != 1:
        return {"source": None, "answer": None}
    doc = ranked[0][1]
    return {"source": doc["id"], "answer": doc["text"]}
