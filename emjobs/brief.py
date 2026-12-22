"""What an ad says about the team behind it: units, manager, perimeter. Only short terms are published."""
from __future__ import annotations

import re

# Sujets de périmètre : (libellé, motif). Seuls ceux que l'annonce cite sont retenus.
TOPICS = (
    ("IA", r"\b(IA|AI)\b|intelligence artificielle|artificial intelligence|gen ?ai\b|\bLLMs?\b|machine learning"),
    ("Data", r"\bdata\b|données"),
    ("Retail", r"\bretail\b|\bmagasins?\b|\bboutiques?\b|\bstores?\b"),
    ("E-commerce", r"e-?commerce"),
    ("Digital", r"\bdigital\w*"),
    ("Supply chain", r"supply chain|logistique|logistics|distribution cent|centres de distribution"),
    ("CRM", r"\bCRM\b|relation client|customer relationship"),
    ("Parfums Beauté", r"parfums?\b|fragrance|beauté|beauty"),
    ("Paiements", r"\bpayments?\b|\bpaiements?\b"),
    ("Fraude", r"\bfraud\w*|financial crime|\bAML\b"),
    ("Conformité", r"compliance|conformité|regulatory|réglementaire"),
    ("Crédit", r"\bcredit\b|\blending\b|\bcrédit\b"),
    ("Marketing", r"\bmarketing\b"),
    ("Design", r"\bdesign\w*|\bUX\b|\bUI\b"),
    ("Finance", r"\bfinance\b|financial planning|contrôle de gestion"),
    ("Ressources humaines", r"human resources|ressources humaines|\bHR\b|\bRH\b"),
    ("Cybersécurité", r"cyber\w*|\bsecurity\b|sécurité informatique"),
    ("Cloud", r"\bcloud\b"),
    ("Publicité", r"\badvertis\w*|\bads\b|publicité"),
    ("Mobile", r"\bmobile\b|\biOS\b|\bandroid\b"),
)
TECH = (("LLM", r"\bLLMs?\b"), ("RAG", r"\bRAG\b"), ("GenAI", r"gen ?ai\b|generative ai|ia générative"),
        ("SQL", r"\bSQL\b"), ("Python", r"\bpython\b"), ("Figma", r"\bfigma\b"), ("Power BI", r"power ?bi\b"),
        ("Salesforce", r"\bsalesforce\b"), ("SAP", r"\bSAP\b"), ("APIs", r"\bAPIs?\b"), ("A/B testing", r"\bA/B\b"))

_WORD = r"(?:[A-ZÀ-Ü][\wÀ-ÿ’'\-]*|&|/)"
_NAME = rf"({_WORD}(?:(?:,\s+|\s+(?:de la |de |des |du |et |and )?){_WORD}){{0,5}})"
_UNITS = tuple(re.compile(pattern) for pattern in (
    rf"\b(?i:direction|domaine|pôle|département|tribu|division)\s+(?:(?i:des|de la|de l’|du|de)\s+)?{_NAME}",
    rf"\b(?i:équipe|squad)\s+{_NAME}",
    rf"\b(?i:join|joining|within|in)\s+(?i:the|our)\s+{_NAME}\s+(?i:team|department|division|squad|organisation|organization)\b",
    r"\b((?:Data|Product|Digital|Transformation|CTO|CIO|CDO) Office(?: & [A-Z]\w+)?)",
))
_MANAGER = re.compile(
    r"(?i:en appui (?:du|de la|de l’|de l')|rattaché(?:\(e\)|e)? (?:au|à la|à l’|à l')|sous la responsabilité (?:du|de la|de l’)|"
    r"report(?:ing|s)? (?:directly )?(?:to|into) (?:the |our |a )?)\s*([A-ZÀ-Ü][^,.:;()]{2,45})")
_NOT_UNIT = re.compile(r"^(vous|nous|les?|la|our|the|a|you|we|h/f|f/h|france|paris|london|londres|dublin|europe|emea|uk|global)$", re.I)


def _clean(value: str) -> str:
    return re.sub(r"\s+", " ", value).strip(" ,/&-")[:60]


def brief_of(title: str, description: str) -> dict:
    """{} when the ad says nothing usable."""
    text = re.sub(r"\s+", " ", description or "")
    units: list[str] = []
    for pattern in _UNITS:
        for match in pattern.finditer(text):
            unit = _clean(match.group(1))
            if len(unit) >= 2 and not _NOT_UNIT.match(unit) and not any(unit.lower() in other.lower() for other in units):
                units.append(unit)
    manager = _MANAGER.search(text)
    # Périmètre : ce qui est dans l'intitulé d'abord, puis ce que l'annonce répète le plus.
    scored = []
    for label, pattern in TOPICS:
        in_title = bool(re.search(pattern, title, re.I if label != "IA" else 0))
        count = len(re.findall(pattern, text, re.I if label != "IA" else 0))
        if in_title or count >= 3:
            scored.append((in_title, count, label))
    scored.sort(key=lambda item: (not item[0], -item[1]))
    result = {
        "units": units[:4],
        "manager": _clean(manager.group(1)) if manager else "",
        "terms": [label for _, _, label in scored[:4]],
        "tech": [label for label, pattern in TECH if re.search(pattern, text, re.I)][:5],
    }
    return {key: value for key, value in result.items() if value}
