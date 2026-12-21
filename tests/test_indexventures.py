from emjobs import connectors
from emjobs.config import Source

SOURCE = Source(name="Fonds", ats="indexventures", slug="www.example-fund.com", sector="Logiciels & outils",
                domain="example-fund.com")


class FakeResponse:
    status_code = 200
    headers: dict = {}

    def __init__(self, payload):
        self.payload = payload

    def raise_for_status(self):
        pass

    def json(self):
        return self.payload


def hit(path, company, size):
    return {"_source": {"url_filter": path, "job_company_title_filter": company, "title": "Product Intern",
                        "job_geolocations_display_name_filter": ["Paris, France"],
                        "job_company_num_employees_filter": size,
                        "last_published_at_filter": "2026-12-18T10:00:00+00:00"}}


class FakeSession:
    def __init__(self):
        self.places = []

    def get(self, url, params=None, **kwargs):
        self.places.append(params["locations"])
        hits = [hit("/startup-jobs/big/a/", "Big", 201), hit("/startup-jobs/tiny/b/", "Tiny", 11),
                hit("/startup-jobs/unknown/c/", "Unknown", None), hit("/elsewhere/d/", "Odd", 500)]
        return FakeResponse({"hits": {"hits": hits if params["locations"].startswith("Paris") else []}})


def test_indexventures_keeps_established_companies(monkeypatch):
    monkeypatch.setattr(connectors.time, "sleep", lambda *_: None)
    session = FakeSession()
    jobs = connectors.indexventures(SOURCE, session)
    assert session.places == ["Paris, France", "London", "Dublin, Ireland"]
    assert [(job.company, job.url) for job in jobs] == [
        ("Big", "https://www.example-fund.com/startup-jobs/big/a/"),
        ("Unknown", "https://www.example-fund.com/startup-jobs/unknown/c/")]
    assert jobs[0].published == "2026-12-18"
