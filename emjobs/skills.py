"""Skills named in a job ad, picked from a short closed list (nothing else of the description is published)."""
from __future__ import annotations

import re

SKILLS = (
    ("SQL", r"\bsql\b"),
    ("Python", r"\bpython\b"),
    ("analyse de données", r"\bdata anal\w+|\banalytics\b|analyse de données"),
    ("A/B testing", r"\ba/b[- ]?test\w*"),
    ("discovery utilisateur", r"\b(user|product) discovery\b|\buser research\b|recherche utilisateur"),
    ("roadmap", r"\broadmaps?\b|feuille de route"),
    ("Figma", r"\bfigma\b"),
    ("IA / LLM", r"\bllms?\b|generative ai|gen ?ai\b|\bia générative\b|machine learning"),
    ("APIs", r"\bapis?\b"),
    ("méthodes agiles", r"\bagile\b|\bscrum\b"),
    ("go-to-market", r"go[- ]to[- ]market"),
)
_PATTERNS = tuple((label, re.compile(pattern, re.I)) for label, pattern in SKILLS)


def skills_in(title: str, description: str, limit: int = 4) -> tuple[str, ...]:
    text = f"{title}\n{description}"
    return tuple(label for label, pattern in _PATTERNS if pattern.search(text))[:limit]
