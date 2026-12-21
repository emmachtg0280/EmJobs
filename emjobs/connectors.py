"""Read public job boards. Each connector returns every listed posting, unfiltered.

Only documented public endpoints are used: no account, cookie or API key.
Detail pages are fetched lazily through ``RawJob.details`` so that only the
postings that pass the title filter cost an extra request.
"""
from __future__ import annotations

import html
import json
import re
import time
from datetime import datetime
from dataclasses import dataclass, field
from typing import Callable
from urllib.parse import quote

import requests

from .classify import contains
from .config import Source, load_criteria
from .dates import iso_day, workday_posted

TIMEOUT = (8, 25)
HEADERS = {"User-Agent": "EmJobs/1.0 (public job board reader)", "Accept": "application/json"}


@dataclass
class RawJob:
    title: str
    locations: list[str]
    url: str
    published: str = ""
    employment: str = ""
    description: str = ""
    deadline: str = ""
    details: Callable[["RawJob"], None] | None = field(default=None, repr=False)
    company: str = ""  # Job boards listing several employers (JobTeaser) set the employer here.

    def load_details(self) -> None:
        if self.details:
            loader, self.details = self.details, None
            loader(self)


def plain_text(value: str) -> str:
    text = html.unescape(str(value or ""))
    text = re.sub(r"(?is)<(script|style).*?</\1>", " ", text)
    text = re.sub(r"(?s)<[^>]+>", " ", text)
    return re.sub(r"\s+", " ", html.unescape(text)).strip()


def _get(session: requests.Session, url: str, **kwargs):
    response = session.get(url, headers=HEADERS, timeout=TIMEOUT, **kwargs)
    response.raise_for_status()
    return response.json()


def greenhouse(source: Source, session: requests.Session) -> list[RawJob]:
    payload = _get(session, f"https://boards-api.greenhouse.io/v1/boards/{source.slug}/jobs",
                   params={"content": "true"})
    if not isinstance(payload, dict) or not isinstance(payload.get("jobs"), list):
        raise ValueError("réponse Greenhouse inattendue")
    jobs = []
    for item in payload["jobs"]:
        if not isinstance(item, dict):
            continue
        locations = [str((item.get("location") or {}).get("name") or "")]
        locations += [str(office.get("name") or "") + " " + str(office.get("location") or "")
                      for office in item.get("offices") or [] if isinstance(office, dict)]
        employment = " ".join(str(m.get("value") or "") for m in item.get("metadata") or []
                              if isinstance(m, dict) and isinstance(m.get("value"), str))
        jobs.append(RawJob(
            title=str(item.get("title") or ""), locations=locations,
            url=str(item.get("absolute_url") or ""), published=iso_day(item.get("first_published")),
            employment=employment, description=plain_text(item.get("content") or ""),
            deadline=iso_day(item.get("application_deadline")),
        ))
    return jobs


def lever(source: Source, session: requests.Session) -> list[RawJob]:
    payload = None
    for host in ("api.lever.co", "api.eu.lever.co"):
        try:
            payload = _get(session, f"https://{host}/v0/postings/{source.slug}", params={"mode": "json"})
        except requests.HTTPError as error:
            if error.response is not None and error.response.status_code == 404:
                continue
            raise
        if payload:
            break
    if not isinstance(payload, list):
        raise ValueError("tableau Lever introuvable")
    jobs = []
    for item in payload:
        if not isinstance(item, dict):
            continue
        categories = item.get("categories") or {}
        locations = [str(categories.get("location") or "")] + [str(v) for v in categories.get("allLocations") or []]
        jobs.append(RawJob(
            title=str(item.get("text") or ""), locations=locations,
            url=str(item.get("hostedUrl") or ""), published=iso_day(item.get("createdAt")),
            employment=str(categories.get("commitment") or ""),
            description=plain_text(" ".join(str(item.get(k) or "") for k in ("descriptionPlain", "additionalPlain"))
                                   + " " + " ".join(plain_text(str(l.get("content") or ""))
                                                    for l in item.get("lists") or [] if isinstance(l, dict))),
        ))
    return jobs


def ashby(source: Source, session: requests.Session) -> list[RawJob]:
    payload = _get(session, f"https://api.ashbyhq.com/posting-api/job-board/{source.slug}")
    if not isinstance(payload, dict) or not isinstance(payload.get("jobs"), list):
        raise ValueError("réponse Ashby inattendue")
    jobs = []
    for item in payload["jobs"]:
        if not isinstance(item, dict) or item.get("isListed") is False:
            continue
        address = ((item.get("address") or {}).get("postalAddress") or {})
        locations = [str(item.get("location") or ""), str(address.get("addressLocality") or "")]
        locations += [str(loc.get("location") or "") for loc in item.get("secondaryLocations") or []
                      if isinstance(loc, dict)]
        jobs.append(RawJob(
            title=str(item.get("title") or ""), locations=locations,
            url=str(item.get("jobUrl") or ""), published=iso_day(item.get("publishedAt")),
            employment=str(item.get("employmentType") or ""),
            description=str(item.get("descriptionPlain") or "") or plain_text(item.get("descriptionHtml") or ""),
        ))
    return jobs


def smartrecruiters(source: Source, session: requests.Session) -> list[RawJob]:
    base = f"https://api.smartrecruiters.com/v1/companies/{quote(source.slug)}/postings"
    jobs, offset = [], 0
    while offset < 2000:
        payload = _get(session, base, params={"limit": 100, "offset": offset})
        rows = payload.get("content") if isinstance(payload, dict) else None
        if not isinstance(rows, list):
            raise ValueError("réponse SmartRecruiters inattendue")
        for item in rows:
            if not isinstance(item, dict) or not item.get("id"):
                continue
            location = item.get("location") or {}
            identity = str(item["id"])
            levels = " ".join(str((item.get(k) or {}).get("label") or "") for k in ("typeOfEmployment", "experienceLevel"))

            def details(job: RawJob, identity=identity) -> None:
                data = _get(session, f"{base}/{identity}")
                sections = ((data.get("jobAd") or {}).get("sections") or {}) if isinstance(data, dict) else {}
                job.description = plain_text(" ".join(str((s or {}).get("text") or "") for s in sections.values()))

            jobs.append(RawJob(
                title=str(item.get("name") or ""),
                locations=[" ".join(str(location.get(k) or "") for k in ("city", "region", "country"))],
                url=f"https://jobs.smartrecruiters.com/{source.slug}/{identity}",
                published=iso_day(item.get("releasedDate")), employment=levels, details=details,
            ))
        offset += 100
        if offset >= int(payload.get("totalFound") or 0):
            break
    return jobs


def _patient(send, *args, attempts: int = 5, **kwargs) -> requests.Response:
    """Retry rate limits (429) and transient 5xx with a growing pause."""
    headers = {**HEADERS, **kwargs.pop("headers", {})}
    for attempt in range(attempts):
        response = send(*args, headers=headers, timeout=TIMEOUT, **kwargs)
        if response.status_code not in (429, 500, 502, 503, 504) or attempt == attempts - 1:
            response.raise_for_status()
            return response
        retry = response.headers.get("Retry-After", "")
        # Short pauses: a source still refusing after a few tries keeps its previous offers.
        time.sleep(min(30, int(retry)) if retry.isdigit() else 3 * 2 ** attempt)
    raise AssertionError("unreachable")


# Searches sent to platforms that cannot list a whole catalogue cheaply.
SEARCH_TERMS = ("product", "produit", "intern", "internship", "stage", "graduate", "UX", "growth", "data", "digital")
# Fallback when a Workday board has no Paris/London location filter.
WORKDAY_TERMS = ("product", "produit", "intern", "graduate", "UX", "growth")


def _workday_place_facets(facets, parameter: str = "") -> dict[str, list[str]]:
    """Location filter values naming a configured city (Paris, London…), grouped by filter."""
    places = [e for place in load_criteria().places for e in place.expressions]
    found: dict[str, list[str]] = {}
    for node in facets or []:
        if not isinstance(node, dict):
            continue
        name = str(node.get("facetParameter") or parameter)
        if isinstance(node.get("values"), list):
            for key, ids in _workday_place_facets(node["values"], name).items():
                found.setdefault(key, []).extend(ids)
        elif node.get("id") and "location" in name.lower() and contains(str(node.get("descriptor") or ""), places):
            found.setdefault(name, []).append(str(node["id"]))
    return found


def workday(source: Source, session: requests.Session) -> list[RawJob]:
    host, tenant, site = source.slug.split("/")
    api = f"https://{host}/wday/cxs/{tenant}/{site}"
    found: dict[str, RawJob] = {}

    def page(facets: dict, term: str, offset: int) -> dict:
        payload = _patient(session.post, f"{api}/jobs", headers={"Content-Type": "application/json"},
                           json={"appliedFacets": facets, "limit": 20, "offset": offset, "searchText": term}).json()
        if not isinstance(payload, dict) or not isinstance(payload.get("jobPostings"), list):
            raise ValueError("réponse Workday inattendue")
        return payload

    first = page({}, "", 0)
    # Preferred: list every posting in Paris/London through the board's own location
    # filter (a few pages). Otherwise: a handful of keyword searches.
    queries = [({name: ids}, "") for name, ids in _workday_place_facets(first.get("facets")).items()]
    queries = queries or [({}, term) for term in WORKDAY_TERMS]
    for facets, term in queries:
        total = None
        for offset in range(0, 600, 20):
            payload = page(facets, term, offset)
            total = total if total is not None else int(payload.get("total") or 0)
            postings = payload["jobPostings"]
            for item in postings:
                path = str(item.get("externalPath") or "")
                if not path.startswith("/job/") or path in found:
                    continue

                def details(job: RawJob, path=path) -> None:
                    info = (_patient(session.get, f"{api}{path}").json() or {}).get("jobPostingInfo") or {}
                    job.locations = [str(info.get("location") or "")] + [str(l) for l in info.get("additionalLocations") or []]
                    job.description = plain_text(info.get("jobDescription") or "")
                    job.employment = str(info.get("timeType") or "")
                    job.published = iso_day(info.get("startDate")) or job.published

                found[path] = RawJob(
                    title=str(item.get("title") or ""), locations=[str(item.get("locationsText") or "")],
                    url=f"https://{host}/{site}{path}", published=workday_posted(str(item.get("postedOn") or "")),
                    details=details,
                )
            if len(postings) < 20 or offset + 20 >= total or (term and offset >= 80):
                break
    return list(found.values())


def oracle(source: Source, session: requests.Session) -> list[RawJob]:
    """Oracle Recruiting Cloud (Candidate Experience): host/siteNumber, e.g. jpmc.fa.oraclecloud.com/CX_1001."""
    host, site = source.slug.split("/")
    root = f"https://{host}"
    endpoint = f"{root}/hcmRestApi/resources/11.13.18.05/recruitingCEJobRequisitions"
    found: dict[str, RawJob] = {}
    for term in SEARCH_TERMS:
        offset = 0
        while offset < 400:
            payload = _patient(session.get, endpoint, params={
                "onlyData": "true", "expand": "requisitionList.secondaryLocations",
                "finder": f"findReqs;siteNumber={site},keyword=\"{term}\",limit=50,offset={offset}"}).json()
            items = payload.get("items") or []
            meta = items[0] if items and isinstance(items[0], dict) else {}
            rows = meta.get("requisitionList") or []
            for row in rows:
                identity = str(row.get("Id") or "")
                if not identity or identity in found:
                    continue
                locations = [str(row.get("PrimaryLocation") or "")]
                locations += [str(l.get("Name") or "") for l in row.get("secondaryLocations") or [] if isinstance(l, dict)]

                def details(job: RawJob, identity=identity) -> None:
                    data = _patient(session.get, f"{root}/hcmRestApi/resources/11.13.18.05/recruitingCEJobRequisitionDetails",
                                    params={"onlyData": "true", "expand": "all",
                                            "finder": f"ById;Id=\"{identity}\",siteNumber={site}"}).json()
                    info = (data.get("items") or [{}])[0]
                    job.description = plain_text(" ".join(str(info.get(k) or "") for k in (
                        "ExternalDescriptionStr", "ExternalQualificationsStr", "ExternalResponsibilitiesStr")))
                    job.employment = " ".join(str(info.get(k) or "") for k in ("WorkerType", "JobSchedule", "ContractType"))

                found[identity] = RawJob(
                    title=str(row.get("Title") or ""), locations=locations,
                    url=f"{root}/hcmUI/CandidateExperience/en/sites/{site}/job/{identity}",
                    published=iso_day(row.get("PostedDate")), details=details,
                    description=plain_text(row.get("ShortDescriptionStr") or ""),
                )
            total = int(meta.get("TotalJobsCount") or 0)
            offset += 50
            if not rows or offset >= total:
                break
    return list(found.values())


def successfactors(source: Source, session: requests.Session) -> list[RawJob]:
    """SAP SuccessFactors career sites: host/path, e.g. careers.example.com/search (keyword search pages)."""
    host, _, path = source.slug.partition("/")
    base = f"https://{host}/{path or 'search'}/"
    found: dict[str, RawJob] = {}
    row_pattern = re.compile(r'<tr class="data-row".*?</tr>', re.S | re.I)
    for term in SEARCH_TERMS:
        for start in range(0, 250, 25):
            page = _patient(session.get, base, params={"q": term, "startrow": start},
                            headers={"Accept": "text/html"}).text
            rows = row_pattern.findall(page)
            if not rows:  # variante « tuiles » (Coty…) : <li class="job-tile …"> au lieu d'un tableau
                rows = ["<li " + part for part in page.split('<li class="job-tile')[1:]]
            for row in rows:
                link = re.search(r'href="(/(?:[^"]*?/)?job/[^"]+?/(\d+)/)"[^>]*>(.*?)</a>', row, re.S)
                if not link or link.group(2) in found:
                    continue
                location = (re.search(r'class="jobLocation"[^>]*>(.*?)</span>', row, re.S)
                            or re.search(r'section-location-value">(.*?)</div>', row, re.S))
                published = (re.search(r'class="jobDate"[^>]*>(.*?)</span>', row, re.S)
                             or re.search(r'section-date-value">(.*?)</div>', row, re.S))
                url = f"https://{host}{html.unescape(link.group(1))}"

                def details(job: RawJob, url=url) -> None:
                    text = _patient(session.get, url, headers={"Accept": "text/html"}).text
                    body = re.search(r'<span class="jobdescription">(.*?)</span>\s*</div>', text, re.S)
                    job.description = plain_text(body.group(1) if body else text)[:20000]

                found[link.group(2)] = RawJob(
                    title=plain_text(link.group(3)), locations=[plain_text(location.group(1)) if location else ""],
                    url=url, published=_sf_date(plain_text(published.group(1)) if published else ""), details=details)
            if len(rows) < 25:
                break
    return list(found.values())


def _sf_date(value: str) -> str:
    for fmt in ("%b %d, %Y", "%d %b %Y", "%d/%m/%Y", "%m/%d/%Y", "%d.%m.%Y"):
        try:
            return time.strftime("%Y-%m-%d", time.strptime(value, fmt))
        except ValueError:
            continue
    return ""


def teamtailor(source: Source, session: requests.Session) -> list[RawJob]:
    """Teamtailor public RSS feed: slug is the career subdomain (slug.teamtailor.com) or a full host."""
    host = source.slug if "." in source.slug else f"{source.slug}.teamtailor.com"
    response = _patient(session.get, f"https://{host}/jobs.rss", headers={"Accept": "application/rss+xml"})
    if "<rss" not in response.text[:1000]:
        raise ValueError("flux RSS Teamtailor introuvable")
    jobs = []
    for item in re.findall(r"<item>(.*?)</item>", response.text, re.S):
        def tag(name: str) -> str:
            match = re.search(rf"<{name}[^>]*>(.*?)</{name}>", item, re.S)
            return plain_text(re.sub(r"<!\[CDATA\[(.*?)\]\]>", r"\1", match.group(1), flags=re.S)) if match else ""
        locations = [plain_text(m) for m in re.findall(r"<tt:(?:city|name|country)>(.*?)</tt:(?:city|name|country)>", item, re.S)]
        published = ""
        try:
            published = time.strftime("%Y-%m-%d", time.strptime(tag("pubDate")[:16], "%a, %d %b %Y"))
        except ValueError:
            pass
        jobs.append(RawJob(title=tag("title"), locations=[" ".join(locations)] or [""], url=tag("link"),
                           published=published, description=tag("description"),
                           employment=tag("tt:employment-type") or tag("tt:employmentType")))
    return jobs


def workable(source: Source, session: requests.Session) -> list[RawJob]:
    payload = _patient(session.get, f"https://apply.workable.com/api/v1/widget/accounts/{source.slug}",
                       params={"details": "true"}).json()
    if not isinstance(payload, dict) or not isinstance(payload.get("jobs"), list):
        raise ValueError("réponse Workable inattendue")
    jobs = []
    for item in payload["jobs"]:
        locations = [" ".join(str(item.get(k) or "") for k in ("city", "state", "country"))]
        locations += [" ".join(str(l.get(k) or "") for k in ("city", "country")) for l in item.get("locations") or []
                      if isinstance(l, dict)]
        jobs.append(RawJob(title=str(item.get("title") or ""), locations=locations,
                           url=str(item.get("url") or item.get("shortlink") or ""),
                           published=iso_day(item.get("published_on") or item.get("created_at")),
                           employment=str(item.get("employment_type") or ""),
                           description=plain_text(item.get("description") or "")))
    return jobs


def recruitee(source: Source, session: requests.Session) -> list[RawJob]:
    payload = _patient(session.get, f"https://{source.slug}.recruitee.com/api/offers/").json()
    if not isinstance(payload, dict) or not isinstance(payload.get("offers"), list):
        raise ValueError("réponse Recruitee inattendue")
    jobs = []
    for item in payload["offers"]:
        locations = [str(item.get("location") or ""), str(item.get("city") or "")]
        locations += [str(l.get("city") or "") for l in item.get("locations") or [] if isinstance(l, dict)]
        jobs.append(RawJob(title=str(item.get("title") or ""), locations=locations,
                           url=str(item.get("careers_url") or ""), published=iso_day(item.get("published_at")),
                           employment=str(item.get("employment_type_code") or ""),
                           description=plain_text(str(item.get("description") or "") + " " + str(item.get("requirements") or ""))))
    return jobs


def _html(session: requests.Session, url: str, **kwargs) -> str:
    return _patient(session.get, url, headers={"Accept": "text/html"}, **kwargs).text


def _fr_day(value: str) -> str:
    """YYYY-MM-DD from "24/11/2026" (day first), "2026/11/24" or ISO text; "" if unreadable."""
    match = re.search(r"(\d{1,2})/(\d{1,2})/(\d{4})", value or "")
    text = f"{match[3]}-{int(match[2]):02d}-{int(match[1]):02d}" if match else str(value or "")[:10].replace("/", "-")
    return text if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text) else ""


def _jsonld_posting(page: str) -> dict:
    for block in re.findall(r"<script[^>]*application/ld\+json[^>]*>(.*?)</script>", page, re.S):
        try:
            data = json.loads(block)
        except ValueError:
            continue
        if isinstance(data, dict) and data.get("@type") == "JobPosting":
            return data
    return {}


def socgen(source: Source, session: requests.Session) -> list[RawJob]:
    """Société Générale careers site: its worldwide (English) and French public offer indexes."""
    found: dict[str, RawJob] = {}
    card = re.compile(r'data-offer-id="([A-Z0-9]+)".*?<a href="(https://[^"]+)"[^>]*>(.*?)</a>(.*?)</div>', re.S)
    for path in ("en/Technical/all-job-offers", "fr/Technical/toutes-les-offres"):
        cards = card.findall(_html(session, f"https://{source.slug}/{path}"))
        if not cards:
            raise ValueError("liste d'offres Société Générale introuvable")
        for identity, url, title, tags in cards:
            if identity in found:
                continue

            def tag(icon: str, tags=tags) -> str:
                match = re.search(rf"fa-{icon}[^>]*></i>(.*?)</span>", tags, re.S)
                return plain_text(match[1]) if match else ""

            def details(job: RawJob) -> None:
                posting = _jsonld_posting(_html(session, job.url))
                job.description = plain_text(posting.get("description") or "")
                # validThrough is not used: this site fills it with the start date, not a closing date.
                job.published = iso_day(_fr_day(str(posting.get("datePosted") or "")))

            found[identity] = RawJob(title=plain_text(title), locations=[tag("location-arrow")], url=url,
                                     employment=tag("copy"), details=details)
    return list(found.values())


def bpce(source: Source, session: requests.Session) -> list[RawJob]:
    """Groupe BPCE open-data export: Natixis, Banques Populaires, Caisses d'Epargne, BRED..."""
    rows = _patient(session.get, f"https://bpce.opendatasoft.com/api/explore/v2.1/catalog/datasets/{source.slug}/exports/json",
                    params={"select": "title,url,city,state,country,jobtype,organization,description"}).json()
    if not isinstance(rows, list):
        raise ValueError("export Open Data BPCE inattendu")
    jobs = []
    for row in rows:
        url = str((row or {}).get("url") or "")
        if not url.startswith("https://recrutement.bpce.fr/job/"):
            continue
        # The feed has no publication date (only a refresh timestamp): Em Jobs dates it on first sight.
        jobs.append(RawJob(
            title=plain_text(row.get("title") or ""),
            locations=[", ".join(str(row[k]) for k in ("city", "state", "country") if row.get(k))],
            url=url, employment=str(row.get("jobtype") or ""), company=str(row.get("organization") or ""),
            description=plain_text(row.get("description") or "")))
    return jobs


def talentsoft(source: Source, session: requests.Session) -> list[RawJob]:
    """Talent-soft (Cegid) career sites: slug is the host, e.g. jobs.ca-cib.com. Reads the whole listing."""
    base = f"https://{source.slug}"
    found: dict[str, RawJob] = {}
    card = re.compile(r'<a\s[^>]*href="(/offre-de-emploi/emploi-[^"]*_(\d+)\.aspx)"[^>]*>(.*?)</a>.*?<ul[^>]*>(.*?)</ul>', re.S)
    for page in range(1, 40):
        text = _html(session, f"{base}/offre-de-emploi/liste-offres.aspx", params={"page": page, "LCID": 1036})
        total = re.search(r"\((\d+)\s+offres?,\s+page", text)
        if not total:
            raise ValueError("liste Talent-soft inattendue")
        before = len(found)
        for path, identity, title, tags in card.findall(text):
            items = [plain_text(li) for li in re.findall(r"<li[^>]*>(.*?)</li>", tags, re.S)]

            def details(job: RawJob) -> None:
                detail = _html(session, job.url)
                start = detail.find('class="JobDescription">')
                job.description = plain_text(detail[start + 23:] if start >= 0 else detail)[:20000]

            found.setdefault(identity, RawJob(title=plain_text(title), locations=[", ".join(filter(None, items[1:]))],
                                              url=base + path, employment=items[0] if items else "", details=details))
        # An out-of-range page silently shows page 1 again: stop when nothing new appears.
        if len(found) >= int(total[1]) or len(found) == before:
            break
    return list(found.values())


def avature(source: Source, session: requests.Session) -> list[RawJob]:
    """Avature portals: slug is host/portal, e.g. bloomberg.avature.net/careers.

    The portal serves 12 offers per page whatever size is asked; its whole catalogue
    (about 300 offers) costs fewer pages than the keyword searches, which match descriptions.
    """
    host, portal = source.slug.split("/")
    jobs: dict[str, RawJob] = {}
    for offset in range(0, 3000, 12):
        text = _html(session, f"https://{host}/{portal}/SearchJobs/", params={"jobRecordsPerPage": 12, "jobOffset": offset})
        total = re.search(r'aria-label="(\d+) results"', text)
        if not total:
            raise ValueError("catalogue Avature inattendu")
        rows = re.findall(r"<article\b[^>]*article--result\b.*?</article>", text, re.S)
        for row in rows:
            link = re.search(rf'href="(https://{re.escape(host)}/{portal}/JobDetail/[^"]+/(\d+))"[^>]*>(.*?)</a>', row, re.S)
            place = re.search(r"list-item-location[^>]*>(.*?)</span>", row, re.S)
            if not link or link[2] in jobs:
                continue

            def details(job: RawJob) -> None:
                blocks = re.findall(r"<article\b[^>]*article--details\b[^>]*>(.*?)</article>", _html(session, job.url), re.S)
                job.description = plain_text(" ".join(blocks[1:]))[:20000]

            jobs[link[2]] = RawJob(title=plain_text(link[3]), locations=[plain_text(place[1]) if place else ""],
                                   url=link[1], details=details)
        if not rows or offset + 12 >= int(total[1]):
            break
    return list(jobs.values())


def cagroup(source: Source, session: requests.Session) -> list[RawJob]:
    """groupecreditagricole.jobs keyword search; each offer carries its entity (Amundi, CACEIS, LCL...)."""
    found: dict[str, RawJob] = {}
    for term in SEARCH_TERMS:
        for page in range(1, 20):
            try:
                text = _html(session, f"https://{source.slug}/fr/nos-offres/mot-cles/{quote(term.replace(' ', '-'))}/page/{page}/")
            except requests.HTTPError as error:
                if error.response is not None and error.response.status_code == 404:
                    break  # no result for this term, or past its last page
                raise
            if not re.search(r"offres? disponibles?", text):
                raise ValueError("recherche groupecreditagricole.jobs inattendue")
            cards = re.findall(r'<article class="card offer[^"]*"(.*?)>(.*?)</article>', text, re.S)
            for attributes, body in cards:
                link = re.search(rf'href="(https://{re.escape(source.slug)}/fr/nos-offres-emploi/[^"]+)"', body)
                if not link or link[1] in found:
                    continue

                def attr(name: str, attributes=attributes) -> str:
                    match = re.search(rf'data-gtm-{name}="([^"]*)"', attributes)
                    return html.unescape(match[1]).strip() if match else ""

                def details(job: RawJob) -> None:
                    posting = _jsonld_posting(_html(session, job.url))
                    job.description = plain_text(posting.get("description") or "")
                    job.published = iso_day(_fr_day(str(posting.get("datePosted") or "")))

                found[link[1]] = RawJob(title=attr("jobTitle"), locations=[attr("jobCity")], url=link[1],
                                        employment=attr("jobContract"), company=attr("jobEntity"), details=details)
            if len(cards) < 33:
                break
    return list(found.values())


# Offres du groupe LVMH (Dior, Louis Vuitton, Sephora…) : le site lvmh.com les lit dans un index Algolia
# avec une clé de recherche publique, fournie à tous les navigateurs (lecture seule). Autorisé par la propriétaire du site.
_LVMH_ALGOLIA = ("SDMQTD2J9T", "a5c6f4c87dea9aac0732631cd87583b2", "PRD-en-us-timestamp-desc")
_LVMH_FILTER = ('category:job AND (countryRegionFilter:"France" OR countryRegionFilter:"United Kingdom") '
                'AND (contractFilter:"Internship" OR contractFilter:"Graduate Program" OR contractFilter:"VIE" '
                'OR requiredExperienceFilter:"Beginner")')


def lvmh(source: Source, session: requests.Session) -> list[RawJob]:
    app, key, index = _LVMH_ALGOLIA
    jobs: dict[str, RawJob] = {}
    for page in range(0, 20):
        response = session.post(
            f"https://{app}-dsn.algolia.net/1/indexes/*/queries",
            headers={**HEADERS, "X-Algolia-Application-Id": app, "X-Algolia-API-Key": key}, timeout=TIMEOUT,
            json={"requests": [{"indexName": index, "params": "&".join([
                "query=", "hitsPerPage=100", f"page={page}", "filters=" + quote(_LVMH_FILTER),
                "attributesToRetrieve=" + quote("name,city,country,contract,maison,publicationTimestamp,"
                                                "requiredExperience,function,description,objectID"),
                "attributesToHighlight=", "attributesToSnippet="])}]})
        response.raise_for_status()
        results = response.json().get("results")
        if not isinstance(results, list) or not results or not isinstance(results[0].get("hits"), list):
            raise ValueError("réponse LVMH inattendue")
        for hit in results[0]["hits"]:
            reference = str(hit.get("objectID") or "")
            link = f"https://www.lvmh.com/en/join-us/our-job-offers/{quote(reference)}" if reference else ""
            if not link or link in jobs:
                continue
            stamp = hit.get("publicationTimestamp")
            published = ""
            if isinstance(stamp, (int, float)):
                published = time.strftime("%Y-%m-%d", time.gmtime(stamp / 1000 if stamp > 1e11 else stamp))
            jobs[link] = RawJob(
                title=str(hit.get("name") or ""),
                locations=[f"{hit.get('city') or ''}, {hit.get('country') or ''}".strip(", ")],
                url=link, published=published,
                employment=f"{hit.get('contract') or ''} {hit.get('requiredExperience') or ''}".strip(),
                description=plain_text(hit.get("description") or ""), company=str(hit.get("maison") or ""))
        if page + 1 >= int(results[0].get("nbPages") or 0):
            break
    return list(jobs.values())


# TalentBrew (Radancy) : portails carrière de grands groupes (L'Oréal, Unilever…). Pages de résultats publiques en HTML ;
# slug = « hôte/langue », ex. careers.loreal.com/en. On lance une recherche par mot-clé et par ville ; la suite du
# filtrage (ville, contrat, métier) est faite par les critères d'Em Jobs. Deux habillages existent : on lit les deux.
_TALENTBREW_TERMS = ("stage", "internship", "graduate", "VIE", "data", "digital", "product", "analyst")
_TALENTBREW_PLACES = ("Paris", "London", "Dublin")
_TALENTBREW_MAX_PAGES = 4  # 7 à 15 offres par page, pages de plus de 500 Ko : on reste léger


def talentbrew(source: Source, session: requests.Session) -> list[RawJob]:
    host, lang = source.slug.split("/")
    jobs: dict[str, RawJob] = {}
    for place in _TALENTBREW_PLACES:
        for term in _TALENTBREW_TERMS:
            total_pages = 1
            page = 1
            while page <= min(total_pages, _TALENTBREW_MAX_PAGES):
                response = session.get(f"https://{host}/{lang}/search-jobs", params={"k": term, "l": place, "p": page},
                                       headers={**HEADERS, "Accept": "text/html"}, timeout=TIMEOUT)
                response.raise_for_status()
                text = response.text
                pages = re.search(r'id="search-results"[^>]*data-total-pages="(\d+)"', text)
                if not pages:
                    raise ValueError("page de résultats TalentBrew inattendue")
                total_pages = int(pages[1])
                for link, body in re.findall(
                        r'<a [^>]*href="(/[a-z]{2}/job/[^"]+)"[^>]*data-job-id[^>]*>(.*?)</a>', text, re.S):
                    url = f"https://{host}{html.unescape(link)}"
                    title = re.search(r'<h\d[^>]*>(.*?)</h\d>', body, re.S)
                    where = re.search(r'job-location[^>]*>(.*?)</span>', body, re.S)
                    if url in jobs or not title:
                        continue
                    jobs[url] = RawJob(title=plain_text(title[1]), locations=[plain_text(where[1]) if where else ""], url=url)
                page += 1
    return list(jobs.values())


# Amazon / AWS : la page « Search jobs » du site s'appuie sur un JSON public (search.json).
# On lit tous les pays voulus (France, Royaume-Uni, Irlande) : une dizaine de pages de 100.
_AMAZON_COUNTRIES = ("FRA", "GBR", "IRL")


def amazonjobs(source: Source, session: requests.Session) -> list[RawJob]:
    jobs: dict[str, RawJob] = {}
    for offset in range(0, 3000, 100):
        response = session.get(
            "https://www.amazon.jobs/en/search.json", headers=HEADERS, timeout=TIMEOUT,
            params=[("result_limit", 100), ("offset", offset), ("sort", "recent")]
            + [("normalized_country_code[]", code) for code in _AMAZON_COUNTRIES])
        response.raise_for_status()
        data = response.json()
        hits = data.get("jobs")
        if not isinstance(hits, list):
            raise ValueError("réponse Amazon inattendue")
        for hit in hits:
            path = str(hit.get("job_path") or "")
            if not path.startswith("/") or path in jobs:
                continue
            published = ""
            try:
                published = datetime.strptime(str(hit.get("posted_date") or ""), "%B %d, %Y").strftime("%Y-%m-%d")
            except ValueError:
                pass
            place = ", ".join(part for part in (hit.get("city"), hit.get("normalized_location")) if part)
            jobs[path] = RawJob(
                title=str(hit.get("title") or ""), locations=[place or str(hit.get("location") or "")],
                url=f"https://www.amazon.jobs{path}", published=published,
                employment=str(hit.get("job_schedule_type") or ""),
                description=plain_text(" ".join(str(hit.get(key) or "") for key in
                                                ("description_short", "basic_qualifications"))))
        if len(hits) < 100 or offset + 100 >= int(data.get("hits") or 0):
            break
    return list(jobs.values())


# Google : la page de résultats du site carrière embarque ses offres en JSON (bloc AF_initDataCallback « ds:1 »).
# Une page = 20 offres ; on lit chaque ville voulue sans mot-clé, le tri se fait ensuite sur les intitulés.
_GOOGLE_PLACES = ("Paris, France", "London, UK", "Dublin, Ireland")
_GOOGLE_BASE = "https://www.google.com/about/careers/applications/jobs/results/"


def googlecareers(source: Source, session: requests.Session) -> list[RawJob]:
    jobs: dict[str, RawJob] = {}
    for place in _GOOGLE_PLACES:
        for page in range(1, 8):
            response = session.get(_GOOGLE_BASE, params={"location": place, "page": page},
                                   headers={**HEADERS, "Accept": "text/html"}, timeout=TIMEOUT)
            response.raise_for_status()
            block = re.search(r"AF_initDataCallback\(\{key: 'ds:1', hash: '\d+', data:(.*?), sideChannel", response.text, re.S)
            if not block:
                raise ValueError("page de résultats Google inattendue")
            data = json.loads(block[1])
            hits = data[0] if isinstance(data, list) and data else None
            if hits is None:
                break
            if not isinstance(hits, list):
                raise ValueError("liste d'offres Google inattendue")
            for hit in hits:
                reference, title = str(hit[0]), str(hit[1])
                slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")
                url = f"{_GOOGLE_BASE}{reference}-{slug}"
                places = [str(entry[0]) for entry in (hit[9] or []) if entry]
                posted = hit[12][0] if len(hit) > 12 and isinstance(hit[12], list) and hit[12] else None
                jobs[url] = RawJob(
                    title=title, locations=places, url=url,
                    published=time.strftime("%Y-%m-%d", time.gmtime(posted)) if isinstance(posted, int) else "",
                    description=plain_text(" ".join(str(part[1]) for part in (hit[3], hit[4]) if part and len(part) > 1)))
            if len(hits) < 20:
                break
    return list(jobs.values())


# Eightfold : portails carrière « explore.jobs.<entreprise> » ou « careers.<entreprise> » (Netflix, Kering…).
# Deux API publiques existent selon le client : /api/apply/v2/jobs (ancienne) et /api/pcsx/search (récente, 10 offres par
# page). On essaie l'ancienne puis la récente. slug = « hôte/domaine », ex. careers.kering.com/kering.com.
_EIGHTFOLD_PLACES = ("Paris", "London", "Dublin")


def _eightfold_day(stamp) -> str:
    return time.strftime("%Y-%m-%d", time.gmtime(stamp)) if isinstance(stamp, int) and stamp > 0 else ""


def eightfold(source: Source, session: requests.Session) -> list[RawJob]:
    host, domain = source.slug.split("/")
    jobs: dict[str, RawJob] = {}
    legacy_works = False
    for place in _EIGHTFOLD_PLACES:
        legacy = session.get(f"https://{host}/api/apply/v2/jobs", headers=HEADERS, timeout=TIMEOUT,
                             params={"domain": domain, "start": 0, "num": 50, "location": place})
        if legacy.status_code == 200:
            legacy_works = True
            start = 0
            while True:
                positions = legacy.json().get("positions")
                if not isinstance(positions, list):
                    raise ValueError("réponse Eightfold inattendue")
                for hit in positions:
                    url = str(hit.get("canonicalPositionUrl") or "")
                    if url and url not in jobs:
                        jobs[url] = RawJob(
                            title=str(hit.get("name") or ""), locations=[str(hit.get("location") or "")], url=url,
                            published=_eightfold_day(hit.get("t_create")),
                            description=plain_text(hit.get("job_description") or ""))
                start += 50
                if len(positions) < 50 or start >= 500:
                    break
                legacy = session.get(f"https://{host}/api/apply/v2/jobs", headers=HEADERS, timeout=TIMEOUT,
                                     params={"domain": domain, "start": start, "num": 50, "location": place})
                legacy.raise_for_status()
            continue
        if legacy_works:  # cette ville n'a rien à renvoyer par l'ancienne API : on ne bascule pas
            continue
        start = 0
        while start < 600:
            response = session.get(f"https://{host}/api/pcsx/search", headers=HEADERS, timeout=TIMEOUT,
                                   params={"domain": domain, "query": "", "location": place, "start": start})
            response.raise_for_status()
            data = (response.json().get("data") or {})
            positions = data.get("positions")
            if not isinstance(positions, list):
                raise ValueError("réponse Eightfold inattendue")
            for hit in positions:
                path = str(hit.get("positionUrl") or "")
                if not path.startswith("/") or f"https://{host}{path}" in jobs:
                    continue
                url = f"https://{host}{path}"
                jobs[url] = RawJob(title=str(hit.get("name") or ""), locations=[str(x) for x in hit.get("locations") or []],
                                   url=url, published=_eightfold_day(hit.get("postedTs") or hit.get("creationTs")))
            start += len(positions)
            if not positions or start >= int(data.get("count") or 0):
                break
    return list(jobs.values())


# Richemont (Cartier, Van Cleef & Arpels, Montblanc…) : site carrière maison, liste HTML paginée (20 offres par page,
# ?page=N), brand / métier / lieu dans la fiche. slug = hôte, ex. careers.richemont.com.
_RICHEMONT_MAX_PAGES = 80


def richemont(source: Source, session: requests.Session) -> list[RawJob]:
    host = source.slug
    jobs: dict[str, RawJob] = {}
    for page in range(1, _RICHEMONT_MAX_PAGES + 1):
        response = session.get(f"https://{host}/en/jobs/", params={"page": page},
                               headers={**HEADERS, "Accept": "text/html"}, timeout=TIMEOUT)
        response.raise_for_status()
        cards = re.findall(
            r'class="card-title"><a [^>]*href="(/en/jobs/jr\d+/[^"]*)"[^>]*>(.*?)</a></h2>.*?job-meta">(.*?)</ul>',
            response.text, re.S)
        if not cards:
            if page == 1:
                raise ValueError("liste Richemont inattendue")
            break
        fresh = 0
        for link, title, meta in cards:
            url = f"https://{host}{html.unescape(link)}"
            if url in jobs:
                continue
            fresh += 1
            items = [plain_text(item) for item in re.findall(r"<li[^>]*>(.*?)</li>", meta, re.S)]
            jobs[url] = RawJob(title=plain_text(title), locations=[items[2]] if len(items) > 2 else [],
                               url=url, company=items[0] if items else "")
        if not fresh:
            break
    return list(jobs.values())


# Phenom (Just Eat Takeaway…) : la page de résultats embarque déjà les offres en JSON (eagerLoadRefineSearch),
# 10 par page via ?from=N. slug = "hôte/région/langue", ex. careers.justeattakeaway.com/global/en.
_PHENOM_MAX_PAGES = 60


def phenom(source: Source, session: requests.Session) -> list[RawJob]:
    host, region, lang = source.slug.split("/")
    base = f"https://{host}/{region}/{lang}"
    jobs: dict[str, RawJob] = {}
    total = None
    for page in range(_PHENOM_MAX_PAGES):
        response = session.get(f"{base}/search-results", params={"from": page * 10, "s": 1},
                               headers={**HEADERS, "Accept": "text/html"}, timeout=TIMEOUT)
        response.raise_for_status()
        marker = re.search(r'"eagerLoadRefineSearch":(?=\{"status")', response.text)
        if not marker:
            raise ValueError("liste Phenom inattendue")
        data, _ = json.JSONDecoder().raw_decode(response.text[marker.end():])
        hits = (data.get("data") or {}).get("jobs") or []
        total = data.get("totalHits", total)
        if not hits:
            break
        for hit in hits:
            job_id = str(hit.get("jobId") or hit.get("reqId") or "")
            title = plain_text(hit.get("title") or "")
            if not job_id or not title or job_id in jobs:
                continue
            slug = re.sub(r"[^A-Za-z0-9]+", "-", title).strip("-")
            place = hit.get("cityStateCountry") or ", ".join(
                part for part in (hit.get("city"), hit.get("country")) if part)
            jobs[job_id] = RawJob(title=title, locations=[place] if place else [],
                                  url=f"{base}/job/{job_id}/{slug}",
                                  published=iso_day(hit.get("postedDate") or ""))
        if total is not None and (page + 1) * 10 >= int(total):
            break
    return list(jobs.values())


# DigitalRecruiters (Decathlon…) : API publique du site carrière, 20 annonces par page.
# slug = nom de domaine du site carrière, ex. joinus.decathlon.fr.
_DR_MAX_PAGES = 80


def digitalrecruiters(source: Source, session: requests.Session) -> list[RawJob]:
    domain = source.slug
    jobs: dict[str, RawJob] = {}
    for page in range(1, _DR_MAX_PAGES + 1):
        payload = _patient(session.post, "https://api.digitalrecruiters.com/public/v1/careers-site/job-ads",
                           params={"domainName": domain, "limit": 20, "page": page, "locale": "fr_FR"},
                           headers={"Content-Type": "application/json", "Accept": "application/json"},
                           json={"filters": {}}).json()
        items = payload.get("items") if isinstance(payload, dict) else None
        if not isinstance(items, list):
            raise ValueError("réponse DigitalRecruiters inattendue")
        if not items:
            break
        for item in items:
            slug = str(item.get("url") or "")
            title = plain_text(str(item.get("title") or ""))
            url = f"https://{domain}/fr/annonce/{slug}"
            if not slug or not title or url in jobs:
                continue
            place = str(item.get("location") or "")
            jobs[url] = RawJob(title=title, locations=[place] if place else [], url=url,
                               employment=str(item.get("contract") or ""))
        if page * 20 >= int(payload.get("count") or 0):
            break
    return list(jobs.values())


def _sitemap_urls(session: requests.Session, host: str) -> list[str]:
    """Pages listed in the site's own public sitemap (robots.txt allows crawling them)."""
    response = _patient(session.get, f"https://{host}/sitemap.xml", headers={"Accept": "application/xml"})
    return [html.unescape(u) for u in re.findall(r"<loc>\s*([^<]+?)\s*</loc>", response.text)]


def _title_from_slug(slug: str) -> str:
    """Readable title from an address slug: « stage data f h » → « Stage data (F/H) »."""
    text = slug.replace("-", " ").strip()
    text = re.sub(r"\b(?:f h|h f|f m|m f|h f x)\b$", lambda m: "(" + m.group(0).upper().replace(" ", "/") + ")", text)
    return text[:1].upper() + text[1:]


def axafr(source: Source, session: requests.Session) -> list[RawJob]:
    """AXA France : les pages de liste du plan de site portent les offres, ville et intitulé dans l'adresse."""
    host = source.slug
    lists = [u for u in _sitemap_urls(session, host) if "/emplois/" in u and u.startswith(f"https://{host}/")]
    if not lists:
        raise ValueError("plan de site AXA inattendu")
    jobs: dict[str, RawJob] = {}
    for url in lists[:250]:
        page = _patient(session.get, url, headers={"Accept": "text/html"}).text
        for path, city, slug, job_id in re.findall(r'href="(/emploi/([a-z0-9-]+)/([a-z0-9-]+)/\d+/(\d+))"', page):
            full = f"https://{host}{path}"
            if full not in jobs:
                jobs[full] = RawJob(title=_title_from_slug(slug), locations=[city.replace("-", " ")], url=full)
    return list(jobs.values())


def danone(source: Source, session: requests.Session) -> list[RawJob]:
    """Danone : offres du plan de site (intitulé dans l'adresse) ; ville et pays lus dans la fiche."""
    host = source.slug
    jobs: dict[str, RawJob] = {}
    for url in _sitemap_urls(session, host):
        match = re.match(rf"https://{re.escape(host)}/[a-z]{{2}}-[a-z]+/jobs/(.+)-(\d+)-([a-z]{{2}}-[a-z]{{2}})\.html$", url)
        if not match:
            continue
        slug, job_id, locale = match.groups()
        if job_id in jobs and not locale.startswith("en"):
            continue

        def details(job: RawJob, url=url) -> None:
            page = _patient(session.get, url, headers={"Accept": "text/html"}).text
            found = re.search(r'country="([^"]*)"[^>]*?city="([^"]*)"', page)
            if found:
                job.locations = [f"{html.unescape(found.group(2))}, {html.unescape(found.group(1))}"]

        jobs[job_id] = RawJob(title=_title_from_slug(slug), locations=[], url=url, details=details)
    return list(jobs.values())


def manuel(source: Source, session: requests.Session) -> list[RawJob]:
    """Offres vérifiées à la main (config/offres_manuelles.toml) pour un site qui bloque les robots."""
    from .config import CONFIG_DIR
    import tomllib

    data = tomllib.loads((CONFIG_DIR / "offres_manuelles.toml").read_text(encoding="utf-8"))
    jobs = []
    for row in data.get("offre", []):
        if row.get("source") != source.name:
            continue
        if not row.get("titre") or not row.get("url") or not row.get("lieu"):
            raise ValueError("offre manuelle incomplète (titre, lieu et url requis)")
        jobs.append(RawJob(title=str(row["titre"]), locations=[str(row["lieu"])], url=str(row["url"]),
                           published=str(row.get("publiee", ""))))
    return jobs


# Jobboards de fonds de capital-risque bâtis sur Getro (Insight Partners…) : la page appelle une API
# publique, sans clé. slug = "hôte/identifiant du réseau", ex. jobs.insightpartners.com/246.
# Une offre = une entreprise du portefeuille ; on écarte les très petites structures (head_count Getro
# 1 = 1-10 et 2 = 11-50 salariés) pour ne garder que des postes assez structurés.
_GETRO_PLACES = ("Paris, France", "London, UK", "Dublin, Ireland")
_GETRO_MIN_HEAD_COUNT = 3
_GETRO_PAGES = 30


def getro(source: Source, session: requests.Session) -> list[RawJob]:
    host, network = source.slug.split("/")
    jobs: dict[str, RawJob] = {}
    for place in _GETRO_PLACES:
        for page in range(_GETRO_PAGES):
            response = _patient(session.post, f"https://api.getro.com/api/v2/collections/{network}/search/jobs",
                                json={"hitsPerPage": 20, "page": page, "query": "",
                                      "filters": {"searchable_locations": [place]}},
                                headers={"Content-Type": "application/json", "Accept": "application/json"})
            results = (response.json() or {}).get("results")
            if not isinstance(results, dict) or not isinstance(results.get("jobs"), list):
                raise ValueError("réponse Getro inattendue")
            hits = results["jobs"]
            for hit in hits:
                company = hit.get("organization") or {}
                try:
                    size = int(company.get("head_count") or 0)
                except (TypeError, ValueError):
                    size = 0
                job_id, slug, org = str(hit.get("id") or ""), str(hit.get("slug") or ""), str(company.get("slug") or "")
                if not (job_id and slug and org and company.get("name")) or size < _GETRO_MIN_HEAD_COUNT:
                    continue
                jobs.setdefault(job_id, RawJob(
                    title=plain_text(hit.get("title") or ""),
                    locations=[str(item) for item in hit.get("locations") or []],
                    url=f"https://{host}/companies/{org}/jobs/{slug}",
                    published=iso_day((hit.get("created_at") or 0) * 1000), company=str(company["name"])))
            if len(hits) < 20:
                break
            time.sleep(2)  # on espace les appels : une petite pause entre deux pages
        time.sleep(2)
    return list(jobs.values())


# Jobboard d'Index Ventures : la page appelle sa propre recherche (/startup-jobs-search), sans clé, avec un
# filtre « entry level » fourni par le site. On lit Paris, Londres et Dublin, quelques pages, en espaçant les appels,
# et on écarte les entreprises de moins de 51 salariés (taille inconnue : on garde).
_IV_PLACES = ("Paris, France", "London", "Dublin, Ireland")
_IV_PAGES = 5
_IV_MIN_EMPLOYEES = 51


def indexventures(source: Source, session: requests.Session) -> list[RawJob]:
    host = source.slug
    jobs: dict[str, RawJob] = {}
    for place in _IV_PLACES:
        for page in range(1, _IV_PAGES + 1):
            response = _patient(session.get, f"https://{host}/startup-jobs-search",
                                params={"entry_level": 1, "page": page, "locations": place},
                                headers={"Accept": "application/json"})
            hits = ((response.json() or {}).get("hits") or {}).get("hits")
            if not isinstance(hits, list):
                raise ValueError("réponse Index Ventures inattendue")
            for hit in hits:
                item = hit.get("_source") or {}
                path, company = str(item.get("url_filter") or ""), str(item.get("job_company_title_filter") or "")
                size = item.get("job_company_num_employees_filter")
                if not (path.startswith("/startup-jobs/") and company and item.get("title")):
                    continue
                if isinstance(size, int) and size < _IV_MIN_EMPLOYEES:
                    continue
                jobs.setdefault(path, RawJob(
                    title=plain_text(item["title"]),
                    locations=[str(g) for g in item.get("job_geolocations_display_name_filter") or []],
                    url=f"https://{host}{path}", published=iso_day(str(item.get("last_published_at_filter") or "")[:10]),
                    company=company))
            if len(hits) < 10:
                break
            time.sleep(2)
        time.sleep(2)
    return list(jobs.values())


CONNECTORS = {"greenhouse": greenhouse, "lever": lever, "ashby": ashby,
              "smartrecruiters": smartrecruiters, "workday": workday, "oracle": oracle,
              "successfactors": successfactors, "teamtailor": teamtailor, "workable": workable,
              "recruitee": recruitee, "socgen": socgen, "bpce": bpce, "talentsoft": talentsoft,
              "avature": avature, "cagroup": cagroup, "lvmh": lvmh, "talentbrew": talentbrew,
              "amazonjobs": amazonjobs, "googlecareers": googlecareers,
              "eightfold": eightfold,
              "richemont": richemont,
              "phenom": phenom,
              "digitalrecruiters": digitalrecruiters,
              "axafr": axafr, "danone": danone, "manuel": manuel, "getro": getro, "indexventures": indexventures}
