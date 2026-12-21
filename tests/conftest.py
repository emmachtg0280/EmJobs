"""Les tests utilisent des dates fixes : on désactive la règle d'ancienneté, sauf dans test_anciennete."""
import dataclasses

import pytest

from emjobs import collect as collector


@pytest.fixture(autouse=True)
def no_age_limit(monkeypatch):
    real = collector.load_criteria
    monkeypatch.setattr(collector, "load_criteria", lambda: dataclasses.replace(real(), max_age_days=0))
