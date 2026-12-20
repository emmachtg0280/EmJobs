"""Collection keeps working when one company's site is down."""
import requests

from emjobs import collect as collector
from emjobs.config import Source
from emjobs.connectors import RawJob

GROUP = Source("Groupe Test", "bpce", "export", "Banque & finance", "example.com")
STARTUP = Source("Startup Test", "ashby", "startup", "IA", "", True)


def test_failing_source_keeps_its_previous_offers(monkeypatch):
    def down(source, session):
        raise requests.ConnectionError("down")

    def up(source, session):
        return [RawJob("Product Manager Intern", ["Paris, France"], "https://jobs.ashbyhq.com/startup/1", "2026-11-20")]

    monkeypatch.setitem(collector.CONNECTORS, "bpce", down)
    monkeypatch.setitem(collector.CONNECTORS, "ashby", up)
    previous = [{"title": "Stage Product Owner", "company": "Filiale A", "source": "Groupe Test", "kind": "Stage",
                 "family": "Product Management", "cities": ["Paris"], "location_source": "Paris",
                 "url": "https://example.com/job/1", "published": "2026-11-01",
                 "date_label": "Publiée le 1 novembre 2026", "start": "Non précisé", "start_month": "", "score": 80}]
    offers, checks = collector.collect(previous, sources=(GROUP, STARTUP))
    assert checks["Groupe Test"]["status"] == "retained"
    assert checks["Startup Test"] == {"status": "ok", "count": 1}
    kept = {offer.company: offer for offer in offers}
    assert kept["Filiale A"].source == "Groupe Test"
    assert kept["Startup Test"].kind == "Stage" and kept["Startup Test"].ai


def test_previous_offers_are_filtered_with_todays_criteria(monkeypatch):
    def down(source, session):
        raise requests.ConnectionError("down")

    monkeypatch.setitem(collector.CONNECTORS, "bpce", down)
    previous = [{"title": "Stage - Chargé(e) de Conformité Produits", "company": "Filiale A", "source": "Groupe Test",
                 "kind": "Stage", "family": "Produit (autres)", "cities": ["Paris"], "location_source": "Paris",
                 "url": "https://example.com/job/2", "published": "2026-11-01",
                 "date_label": "Publiée le 1 novembre 2026", "start": "Non précisé", "start_month": "", "score": 60}]
    offers, checks = collector.collect(previous, sources=(GROUP,))
    assert offers == [] and checks["Groupe Test"]["status"] == "error"


def test_undated_offer_keeps_its_first_seen_date(monkeypatch):
    monkeypatch.setitem(collector.CONNECTORS, "ashby", lambda source, session: [
        RawJob("Junior Product Owner", ["London"], "https://jobs.ashbyhq.com/startup/2")])
    previous = [{"url": "https://jobs.ashbyhq.com/startup/2", "published": "2026-10-02"}]
    offers, _ = collector.collect(previous, sources=(STARTUP,))
    assert offers[0].published == "2026-10-02" and offers[0].published_inferred


def test_source_metiers_keep_only_listed_families(monkeypatch):
    def board(source, session):
        return [RawJob("Stage Data Analyst", ["Paris, France"], "https://x.example.com/1", "2026-11-20"),
                RawJob("Stage Assistant Chef de Produit Maquillage", ["Paris, France"], "https://x.example.com/2", "2026-11-20")]

    monkeypatch.setitem(collector.CONNECTORS, "ashby", board)
    tech_only = Source("Maison", "ashby", "x", "Grands groupes", "x.example.com", False, ("Data",))
    offers, _ = collector.collect([], sources=(tech_only,))
    assert [o.title for o in offers] == ["Stage Data Analyst"]


def test_lvmh_reads_algolia_hits_and_builds_public_links():
    from emjobs.connectors import lvmh

    class Reply:
        def raise_for_status(self): pass
        def json(self):
            return {"results": [{"nbPages": 1, "hits": [
                {"objectID": "LVM1", "name": "Stage - Data Analyst", "city": "Paris", "country": "France",
                 "contract": "Internship", "requiredExperience": "Beginner", "maison": "Sephora",
                 "publicationTimestamp": 1797552000000, "description": "<p>Mission</p>"}]}]}

    class Session:
        def post(self, url, **kwargs):
            assert "algolia.net" in url
            return Reply()

    [job] = lvmh(Source("LVMH", "lvmh", "lvmh", "Grands groupes", "lvmh.com"), Session())
    assert job.url == "https://www.lvmh.com/en/join-us/our-job-offers/LVM1"
    assert job.company == "Sephora" and job.locations == ["Paris, France"] and job.published == "2026-12-18"


def test_talentbrew_reads_result_cards():
    from emjobs.connectors import talentbrew

    page = ('<section id="search-results" data-total-pages="1"></section><ul>'
            '<li><a class="search-results-list__job-link" href="/en/job/paris/data-analyst-intern/3456/1" data-job-id="1">'
            '<h3 class="search-results-list__job-title">Data Analyst Intern</h3>'
            '<span class="search-results-list__job-info job-location">Paris, France</span></a></li></ul>')

    class Reply:
        text = page
        def raise_for_status(self): pass

    class Session:
        def get(self, url, **kwargs):
            return Reply()

    [job] = talentbrew(Source("Groupe", "talentbrew", "careers.example.com/en", "Grands groupes", "example.com"), Session())
    assert job.title == "Data Analyst Intern" and job.locations == ["Paris, France"]
    assert job.url == "https://careers.example.com/en/job/paris/data-analyst-intern/3456/1"


class _Json:
    def __init__(self, payload):
        self.payload, self.text, self.status_code = payload, "", 200

    def raise_for_status(self):
        pass

    def json(self):
        return self.payload


class _Session:
    def __init__(self, reply):
        self.reply = reply

    def get(self, url, **kwargs):
        return self.reply


def test_amazonjobs_reads_search_json():
    from emjobs.connectors import amazonjobs

    hit = {"title": "Data Analyst Intern", "job_path": "/en/jobs/1/data-analyst-intern", "city": "London",
           "normalized_location": "London, GBR", "posted_date": "December 18, 2026",
           "job_schedule_type": "full-time", "description_short": "Analyse data"}
    source = Source("Amazon", "amazonjobs", "amazon", "Grands groupes", "amazon.jobs")
    [job] = amazonjobs(source, _Session(_Json({"hits": 1, "jobs": [hit]})))
    assert job.url == "https://www.amazon.jobs/en/jobs/1/data-analyst-intern"
    assert job.published == "2026-12-18" and job.locations == ["London, London, GBR"]


def test_eightfold_reads_positions():
    from emjobs.connectors import eightfold

    hit = {"name": "Product Intern", "location": "Paris,France", "t_create": 1797552000,
           "canonicalPositionUrl": "https://explore.jobs.example.net/careers/job/7"}
    source = Source("Exemple", "eightfold", "explore.jobs.example.net/example.com", "Grands groupes", "example.com")
    [job] = eightfold(source, _Session(_Json({"positions": [hit]})))
    assert job.title == "Product Intern" and job.url.endswith("/careers/job/7") and job.published == "2026-12-18"


def test_eightfold_falls_back_to_pcsx_search():
    from emjobs.connectors import eightfold

    class Session:
        def get(self, url, **kwargs):
            if "pcsx" in url:
                return _Json({"data": {"count": 1, "positions": [
                    {"name": "Data Intern", "locations": ["Paris, France"], "postedTs": 1797552000,
                     "positionUrl": "/careers/job/9"}]}})
            reply = _Json({})
            reply.status_code = 403
            return reply

    source = Source("Kering", "eightfold", "careers.kering.com/kering.com", "Grands groupes", "kering.com")
    [job] = eightfold(source, Session())
    assert job.url == "https://careers.kering.com/careers/job/9" and job.locations == ["Paris, France"]


def test_richemont_reads_cards_and_stops_on_empty_page():
    from emjobs.connectors import richemont

    card = ('<div class="card"><div class="card-body"><h2 class="card-title"><a class="stretched-link js-view-job" '
            'href="/en/jobs/jr137355/data-analyst-intern/">Data Analyst Intern</a></h2>'
            '<ul class="list-inline job-meta"><li class="list-inline-item"> Cartier </li>'
            '<li class="list-inline-item"> Marketing </li><li class="list-inline-item"> Paris, FR </li></ul></div></div>')

    class Page:
        def __init__(self, text):
            self.text = text
        def raise_for_status(self): pass

    class Session:
        def get(self, url, params=None, **kwargs):
            return Page(card if params["page"] == 1 else "")

    source = Source("Richemont", "richemont", "careers.richemont.com", "Grands groupes", "richemont.com")
    [job] = richemont(source, Session())
    assert job.title == "Data Analyst Intern" and job.company == "Cartier" and job.locations == ["Paris, FR"]
    assert job.url == "https://careers.richemont.com/en/jobs/jr137355/data-analyst-intern/"


def test_phenom_reads_embedded_json_and_paginates():
    import json as _json

    from emjobs.connectors import phenom

    def page(jobs):
        data = {"status": 200, "totalHits": 11, "data": {"jobs": jobs}}
        return "<script>phApp.ddo = {\"eagerLoadRefineSearch\":" + _json.dumps(data) + ",\"x\":1}</script>"

    first = [{"jobId": f"R_{n}", "title": f"Data Intern {n}", "cityStateCountry": "London, United Kingdom",
              "postedDate": "2026-12-01T00:00:00.000+0000"} for n in range(10)]
    second = [{"jobId": "R_10", "title": "Junior Product Manager", "city": "Dublin", "country": "Ireland"}]

    class Page:
        def __init__(self, text):
            self.text = text
        def raise_for_status(self): pass

    class Session:
        def get(self, url, params=None, **kwargs):
            return Page(page(first if params["from"] == 0 else second))

    source = Source("Just Eat Takeaway", "phenom", "careers.justeattakeaway.com/global/en", "Grands groupes", "justeattakeaway.com")
    jobs = phenom(source, Session())
    assert len(jobs) == 11
    assert jobs[0].url == "https://careers.justeattakeaway.com/global/en/job/R_0/Data-Intern-0"
    assert jobs[0].published == "2026-12-01" and jobs[-1].locations == ["Dublin, Ireland"]


def test_digitalrecruiters_reads_job_ads_and_stops_at_count():
    from emjobs.connectors import digitalrecruiters

    ads = [{"url": f"{n}-data-analyst-stage-75013-paris", "title": f"Data Analyst Stage {n}",
            "contract": "Stage", "location": "Paris"} for n in range(25)]

    class Reply:
        status_code = 200
        headers: dict = {}
        def __init__(self, data):
            self.data = data
        def raise_for_status(self): pass
        def json(self): return self.data

    class Session:
        def post(self, url, params=None, **kwargs):
            start = (params["page"] - 1) * 20
            return Reply({"count": 25, "items": ads[start:start + 20]})

    source = Source("Decathlon", "digitalrecruiters", "joinus.decathlon.fr", "Grands groupes", "decathlon.fr")
    jobs = digitalrecruiters(source, Session())
    assert len(jobs) == 25
    assert jobs[0].url == "https://joinus.decathlon.fr/fr/annonce/0-data-analyst-stage-75013-paris"
    assert jobs[0].locations == ["Paris"] and jobs[0].employment == "Stage"


def test_axafr_reads_listing_pages_from_sitemap():
    from emjobs.connectors import axafr

    sitemap = ("<urlset><url><loc>https://recrutement.axa.fr/emplois/tech-paris/3441/1/2/4</loc></url>"
               "<url><loc>https://recrutement.axa.fr/autre</loc></url></urlset>")
    listing = ('<a href="/emploi/paris/stage-data-and-actuary-cat-nat-f-h/3441/46647479296">x</a>'
               '<a href="/emploi/paris/stage-data-and-actuary-cat-nat-f-h/3441/46647479296">x</a>')

    class Page:
        def __init__(self, text):
            self.text = text
            self.status_code = 200
            self.headers = {}
        def raise_for_status(self): pass

    class Session:
        def get(self, url, **kwargs):
            return Page(sitemap if url.endswith("sitemap.xml") else listing)

    source = Source("AXA", "axafr", "recrutement.axa.fr", "Grands groupes", "axa.fr")
    [job] = axafr(source, Session())
    assert job.title == "Stage data and actuary cat nat (F/H)" and job.locations == ["paris"]
    assert job.url == "https://recrutement.axa.fr/emploi/paris/stage-data-and-actuary-cat-nat-f-h/3441/46647479296"


def test_danone_reads_sitemap_and_page_location():
    from emjobs.connectors import danone

    sitemap = ("<urlset><url><loc>https://careers.danone.com/en-global/jobs/data-analyst-intern-123-en-us.html</loc></url>"
               "<url><loc>https://careers.danone.com/en-global/stories.html</loc></url></urlset>")
    detail = '<x country="France" positionType="Intern" city="Paris" description="d">'

    class Page:
        def __init__(self, text):
            self.text = text
            self.status_code = 200
            self.headers = {}
        def raise_for_status(self): pass

    class Session:
        def get(self, url, **kwargs):
            return Page(sitemap if url.endswith("sitemap.xml") else detail)

    source = Source("Danone", "danone", "careers.danone.com", "Grands groupes", "danone.com")
    [job] = danone(source, Session())
    assert job.title == "Data analyst intern" and job.locations == []
    job.load_details()
    assert job.locations == ["Paris, France"]


def test_manuel_returns_only_the_named_source(tmp_path, monkeypatch):
    import emjobs.config as config
    from emjobs.connectors import manuel

    (tmp_path / "offres_manuelles.toml").write_text(
        '[[offre]]\nsource = "Richemont"\ntitre = "Stage Data"\nlieu = "Paris"\nurl = "https://careers.richemont.com/en/jobs/jr1/x/"\n'
        '[[offre]]\nsource = "Autre"\ntitre = "Stage"\nlieu = "Lyon"\nurl = "https://example.com/x"\n', encoding="utf-8")
    monkeypatch.setattr(config, "CONFIG_DIR", tmp_path)
    source = Source("Richemont", "manuel", "careers.richemont.com", "Grands groupes", "richemont.com")
    [job] = manuel(source, None)
    assert job.title == "Stage Data" and job.locations == ["Paris"]
