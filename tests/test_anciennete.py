"""Les offres trop anciennes sont écartées ; celles sans date publiée ne le sont pas."""
import dataclasses
from datetime import date

from emjobs import collect as collector
from emjobs.config import Source, load_criteria
from emjobs.connectors import RawJob

SOURCE = Source("Startup Test", "ashby", "startup", "IA", "", True)
TODAY = date(2026, 12, 21)


def kept(published):
    criteria = dataclasses.replace(load_criteria(), max_age_days=60)
    jobs = [RawJob("Product Manager Intern", ["Paris, France"], "https://jobs.ashbyhq.com/startup/1", published)]
    return collector.offers_from(SOURCE, jobs, criteria=criteria, today=TODAY, first_seen={})


def test_old_offer_is_dropped():
    assert kept("2026-10-01") == []


def test_recent_offer_is_kept():
    assert len(kept("2026-12-01")) == 1


def test_offer_without_publication_date_is_kept():
    assert len(kept("")) == 1


def test_limit_is_read_from_the_criteria_file():
    assert load_criteria().max_age_days == 60
