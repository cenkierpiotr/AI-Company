"""Sidecar Presidio (M1-T03, ADR-0006): HTTP na 127.0.0.1:5002, tylko CPU, bez Ollamy."""
import re

from flask import Flask, jsonify, request
from presidio_analyzer import AnalyzerEngine, Pattern, PatternRecognizer
from presidio_analyzer.nlp_engine import NlpEngineProvider


def _chk(d, w):
    return sum(int(x) * y for x, y in zip(d, w))


def pesel_ok(s):
    d = re.sub(r"\D", "", s)
    return len(d) == 11 and (10 - _chk(d[:10], [1, 3, 7, 9, 1, 3, 7, 9, 1, 3]) % 10) % 10 == int(d[10])


def nip_ok(s):
    d = re.sub(r"\D", "", s)
    if len(d) != 10:
        return False
    c = _chk(d[:9], [6, 5, 7, 2, 3, 4, 5, 6, 7]) % 11
    return c != 10 and c == int(d[9])


def regon_ok(s):
    d = re.sub(r"\D", "", s)
    if len(d) == 9:
        c = _chk(d[:8], [8, 9, 2, 3, 4, 5, 6, 7]) % 11
        return (0 if c == 10 else c) == int(d[8])
    if len(d) == 14 and regon_ok(d[:9]):
        c = _chk(d[:13], [2, 4, 8, 5, 0, 9, 7, 3, 6, 1, 2, 4, 8]) % 11
        return (0 if c == 10 else c) == int(d[13])
    return False


def id_ok(s):
    t = re.sub(r"\s", "", s).upper()
    if not re.fullmatch(r"[A-Z]{3}\d{6}", t):
        return False
    v = [10 + ord(c) - 65 if c.isalpha() else int(c) for c in t]
    return sum(a * b for a, b in zip(v, [7, 3, 1, 9, 7, 3, 1, 7, 3])) % 10 == 0


class Checked(PatternRecognizer):
    def __init__(self, entity, regex, check):
        super().__init__(supported_entity=entity, patterns=[Pattern(entity, regex, 0.6)], supported_language="pl")
        self._check = check

    def validate_result(self, text):
        return self._check(text)


def build():
    nlp = NlpEngineProvider(nlp_configuration={
        "nlp_engine_name": "spacy",
        "models": [{"lang_code": "pl", "model_name": "pl_core_news_md"}],
    }).create_engine()
    eng = AnalyzerEngine(nlp_engine=nlp, supported_languages=["pl"])
    for rec in (
        Checked("PL_PESEL", r"(?<!\d)\d{11}(?!\d)", pesel_ok),
        Checked("PL_NIP", r"(?<![\d-])\d{3}-?\d{3}-?\d{2}-?\d{2}(?![\d-])", nip_ok),
        Checked("PL_REGON", r"(?<![\d-])(?:\d{14}|\d{9})(?![\d-])", regon_ok),
        Checked("PL_ID_CARD", r"(?<![A-Za-z\d])[A-Z]{3}\s?\d{6}(?!\d)", id_ok),
    ):
        eng.registry.add_recognizer(rec)
    return eng


app = Flask(__name__)
_engine = None


@app.get("/healthz")
def healthz():
    return jsonify(ok=True)


@app.post("/analyze")
def analyze():
    global _engine
    if _engine is None:
        _engine = build()
    body = request.get_json(force=True)
    res = _engine.analyze(text=body["text"], language="pl")
    return jsonify([{"entity_type": r.entity_type, "start": r.start, "end": r.end, "score": r.score} for r in res])


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5002)
