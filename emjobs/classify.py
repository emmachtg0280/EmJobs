"""Decide whether a public posting is an early-career product role in Paris or London."""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from functools import lru_cache

from .config import Criteria, load_criteria


def normalize(value: str, *, keep_case: bool = False) -> str:
    """Accent-free words separated by single spaces, for whole-word matching."""
    text = unicodedata.normalize("NFKD", str(value or ""))
    text = "".join(char for char in text if not unicodedata.combining(char))
    if not keep_case:
        text = text.casefold()
    return re.sub(r"\s+", " ", re.sub(r"[^A-Za-z0-9]+", " ", text)).strip()


def _case_sensitive(expression: str) -> bool:
    """An expression written in CAPITALS (e.g. "VIE") must appear in capitals."""
    return expression.upper() == expression and any(char.isalpha() for char in expression)


@lru_cache(maxsize=4096)
def _pattern(expression: str) -> re.Pattern:
    words = normalize(expression, keep_case=_case_sensitive(expression))
    return re.compile(rf"(?<![A-Za-z0-9]){re.escape(words)}(?![A-Za-z0-9])")


def contains(text: str, expressions) -> str:
    """Return the first expression found as whole words in ``text``, or ''."""
    lower, cased = normalize(text), normalize(text, keep_case=True)
    for expression in expressions:
        if _pattern(expression).search(cased if _case_sensitive(expression) else lower):
            return expression
    return ""


# Normalised text: "3+ years of relevant experience" -> "3 years of relevant experience".
_YEARS = re.compile(
    r"(?<![a-z0-9])(\d{1,2})(?: (?:to |a )?\d{1,2})? (?:years?|yrs?|ans|annees)(?![a-z0-9])"
    r"(?: [a-z]+){0,6}? (?:experience|work|professional|relevant|industry)(?![a-z0-9])"
)


def _year_values(description: str) -> list[int]:
    values = [int(match.group(1)) for match in _YEARS.finditer(normalize(description))]
    return [value for value in values if value <= 15]


def minimum_years(description: str) -> int | None:
    """Smallest explicit experience requirement in the description (None if absent)."""
    values = _year_values(description)
    return min(values) if values else None


def maximum_years(description: str) -> int | None:
    """Largest explicit experience requirement: one « 5+ years » is enough to rule out a junior role."""
    values = _year_values(description)
    return max(values) if values else None


# Encadrement d’équipe : jamais gardé sans mention explicite d’un niveau débutant.
_PEOPLE_MANAGER = re.compile(
    r"\b(data science|design|analytics|data analytics|product design|engineering|group) (\w+ )?manager\b|\bmanager,|\b(leader|partner|founding)\b")


@dataclass(frozen=True)
class Match:
    kind: str
    family: str
    cities: tuple[str, ...]


def cities(locations: list[str], criteria: Criteria | None = None) -> tuple[str, ...]:
    criteria = criteria or load_criteria()
    return tuple(place.city for place in criteria.places
                 if any(contains(location, place.expressions) for location in locations if location))


# Expérience exigée en français : « 3 ans d'XP », « minimum 3 ans », « expérience de 2 ans ».
_YEARS_FR = re.compile(
    r"(?<![a-z0-9])(?:(?:au moins|minimum|min) (\d{1,2}) (?:ans|annees)|(\d{1,2}) (?:ans|annees) (?:d )?(?:xp|exp)"
    r"|experience (?:[a-z]+ ){0,4}?(?:de )?(\d{1,2}) (?:ans|annees))(?![a-z0-9])")


# « 3+ years as a Product Manager », « 3-5 years in product » : une exigence même sans le mot « experience ».
_YEARS_PLUS = re.compile(r"(?i)(?<![\w.])([1-8])\s*(?:\+\s*|(?:-|–|to|à)\s*\d{1,2}\s*\+?\s*)(?:years?|yrs?|ans)(?: of)?\s+(?:as|in|of|de|en|d['’])")


_SEASONED = re.compile(r"\b(extensive (?:professional |relevant )?experience|experience confirmee|solide experience|significant years of experience)\b")


def required_years(description: str) -> int | None:
    """Plus petit nombre d'années demandé, formulations anglaises et françaises confondues."""
    values = _year_values(description)
    values += [int(next(g for g in m.groups() if g)) for m in _YEARS_FR.finditer(normalize(description))]
    values += [int(m.group(1)) for m in _YEARS_PLUS.finditer(description or "")]
    values = [v for v in values if v <= 15]
    return max(values) if values else None


# Chef de produit parfum ou cosmétique : du développement produit, sauf si le titre dit le volet tech ou data.
_BEAUTY = re.compile(r"\b(parfums?|fragrances?|cosmetics?|cosmetiques?|maquillage|makeup|skincare|product training|product lifecycle)\b")
_PRODUCT = re.compile(r"\b(products?|produits?)\b")
_TECH = re.compile(r"\b(data|digital|digitale|ai|ia|tech|it|crm|e commerce|ecommerce|platform|product owner)\b")


def beauty_product(title: str) -> bool:
    text = normalize(title)
    return bool(_BEAUTY.search(text) and _PRODUCT.search(text) and not _TECH.search(text))


def classify(title: str, locations: list[str], *, employment: str = "", description: str = "",
             criteria: Criteria | None = None) -> Match | None:
    criteria = criteria or load_criteria()
    title = re.sub(r"\s+", " ", str(title or "")).strip()
    if not title:
        return None
    internship_words = dict(criteria.kinds).get("Stage", ())
    # Boards often file internships under "Apprenticeship / Internship": the
    # contract field excludes a posting only when it does not also say internship.
    excluded_contract = contains(employment, criteria.excluded_contracts) and not contains(employment, internship_words)
    if (contains(title, criteria.seniority) or contains(title, criteria.excluded_roles)
            or contains(title, criteria.excluded_contracts) or excluded_contract or beauty_product(title)):
        return None
    family = next((f.name for f in criteria.families if contains(title, f.expressions)), "")
    if not family:
        return None
    found = cities(locations, criteria)
    if not found:
        return None
    kind = next((name for name, expressions in criteria.kinds if contains(title, expressions)), "")
    if not kind:
        # Employer contract fields are trusted only for internships and VIE.
        kind = next((name for name, expressions in criteria.kinds
                     if name in {"Stage", "VIE"} and contains(employment, expressions)), "")
    years = required_years(description)
    if kind not in {"Stage", "VIE", "Alternance"} and _SEASONED.search(normalize(description)):
        return None  # « extensive experience » : pas un premier poste, même sans chiffre
    # Deux ans ou plus exigés : hors profil, sauf stage, VIE ou alternance.
    if years is not None and years > criteria.junior_max_years and kind not in {"Stage", "VIE", "Alternance"}:
        return None
    if not kind and (years is not None and years <= criteria.junior_max_years
                     or years is None and contains(description, criteria.junior_hints)):
        kind = "Junior"
    if not kind and years is None and description.strip() and not _PEOPLE_MANAGER.search(title.casefold()):
        kind = "À vérifier"  # l’annonce ne dit rien du niveau : montrée avec cette étiquette
    if not kind:
        return None
    if kind in {"Graduate", "Junior"} and years is not None and years > criteria.junior_max_years:
        return None
    return Match(kind, family, found)


def score(match: Match, *, ai: bool, age_days: int | None, criteria: Criteria | None = None) -> int:
    """Relevance out of 100: role up to 40, contract up to 30, AI focus 10, freshness up to 20."""
    criteria = criteria or load_criteria()
    weight = next((f.weight for f in criteria.families if f.name == match.family), 0)
    freshness = 20 if age_days is None else max(0, 20 - age_days // 3)
    return min(100, weight + criteria.kind_weights.get(match.kind, 20) + (10 if ai else 0) + freshness)
