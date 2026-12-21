from emjobs import connectors
from emjobs.config import Source

SOURCE = Source(name="Fonds", ats="getro", slug="jobs.example-fund.com/246", sector="Logiciels & outils",
                domain="jobs.example-fund.com")


class FakeResponse:
    status_code = 200
    headers: dict = {}

    def __init__(self, payload):
        self.payload = payload

    def raise_for_status(self):
        pass

    def json(self):
        return self.payload


class FakeSession:
    def __init__(self):
        self.calls = []

    def post(self, url, json=None, **kwargs):
        self.calls.append(json["filters"]["searchable_locations"][0])
        jobs = [
            {"id": 1, "slug": "1-product-intern", "title": "Product Intern", "created_at": 1796126691,
             "locations": ["Paris, France"], "organization": {"name": "BigCo", "slug": "bigco", "head_count": 4}},
            {"id": 2, "slug": "2-product-intern", "title": "Product Intern", "created_at": 1796126691,
             "locations": ["Paris, France"], "organization": {"name": "TinyCo", "slug": "tinyco", "head_count": 1}},
        ] if json["filters"]["searchable_locations"][0].startswith("Paris") else []
        return FakeResponse({"results": {"jobs": jobs, "count": len(jobs)}})


def test_getro_keeps_established_companies_and_builds_board_urls(monkeypatch):
    monkeypatch.setattr(connectors.time, "sleep", lambda *_: None)
    session = FakeSession()
    jobs = connectors.getro(SOURCE, session)
    assert session.calls == ["Paris, France", "London, UK", "Dublin, Ireland"]
    assert [(job.company, job.url) for job in jobs] == [
        ("BigCo", "https://jobs.example-fund.com/companies/bigco/jobs/1-product-intern")]
    assert jobs[0].published == "2026-12-01"
