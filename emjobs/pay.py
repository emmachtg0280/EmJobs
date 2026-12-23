"""Salary stated in an ad. Nothing is estimated: no amount with a period and a pay word, no pay."""
from __future__ import annotations

import re

_AMOUNT = r"(\d{1,3}(?:[ \u00a0\u202f.,]\d{3})+|\d{3,6}|\d{2,3}(?= ?[kK]\b))(?:[.,]\d{2})?( ?[kK]\b)?"
_MONEY = rf"(?:(€|£|\$) ?{_AMOUNT}|{_AMOUNT} ?(€|£|\$|EUR\b|euros?\b|GBP\b|USD\b))"
_RANGE = re.compile(rf"{_MONEY}(?: ?(?:-|–|—|to|à|and|et) ?{_MONEY})?")
_PAY_WORD = re.compile(r"salar|salaire|r[ée]mun[ée]ration|gratification|indemnit|compensation|stipend|base pay|pay range|\bpay\b|package", re.I)
_YEAR = re.compile(r"per (?:year|annum)|a year|annual|annuel|par an\b|/ ?(?:an|year|yr)\b|p\.a\.", re.I)
_MONTH = re.compile(r"per month|a month|monthly|mensuel|par mois|/ ?(?:mois|month)\b", re.I)
_OTHER = re.compile(r"per (?:day|hour)|par (?:jour|heure)|/ ?(?:day|jour|hour|h)\b|million|billion|milliard|\bbonus\b|\bprime\b", re.I)
_CURRENCY = {"€": "€", "EUR": "€", "EURO": "€", "EUROS": "€", "£": "£", "GBP": "£", "$": "$", "USD": "$"}
_LIMITS = {"mois": (500, 8000), "an": (15000, 200000)}


def _value(digits: str, thousands: str | None) -> int:
    number = int(re.sub(r"\D", "", digits))
    return number * 1000 if thousands else number


def pay_of(description: str) -> dict:
    """{"low", "high", "unit"} for the first salary written in the ad, else {}."""
    text = re.sub(r"\s+", " ", description or "")
    for match in _RANGE.finditer(text):
        g = match.groups()
        first = (g[0] or g[5], g[1] or g[3], g[2] or g[4])
        second = (g[6] or g[11], g[7] or g[9], g[8] or g[10])
        before, after = text[max(0, match.start() - 90):match.start()], text[match.end():match.end() + 40]
        if not _PAY_WORD.search(before + after) or _OTHER.search(after[:20]):
            continue
        currency = _CURRENCY.get(first[0].upper(), "")
        low = _value(first[1], first[2])
        high = _value(second[1], second[2]) if second[1] else low
        near = after[:30] + " | " + before[-60:]
        period = "mois" if _MONTH.search(near) else "an" if _YEAR.search(near) else "an" if low >= 20000 else ""
        unit = f"{currency}/{period}"
        if not period or unit not in ("€/mois", "€/an", "£/mois", "£/an", "$/an"):
            continue
        floor, ceiling = _LIMITS[period]
        if floor <= low <= high <= ceiling:
            return {"low": low, "high": high, "unit": unit}
    return {}
