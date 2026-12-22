"""The Tracker tab is published with the site and its calculations are checked with Node."""
import re
import shutil
import subprocess

import pytest

from emjobs import build as site
from emjobs.collect import Offer
from emjobs.config import ROOT, load_sources


def an_offer():
    return Offer(title="Product Manager Intern", company=load_sources()[0].name, sector="IA", kind="Stage",
                 family="Product Management", cities=("Paris",), location_source="Paris, France",
                 url="https://job-boards.greenhouse.io/example/jobs/1", published="2026-11-20",
                 published_inferred=False, start="2027-01", score=90, ai=True)


def test_tracker_files_are_published_and_versioned(tmp_path, monkeypatch):
    monkeypatch.setenv("GITHUB_REPOSITORY", "someone/em-jobs")
    out = tmp_path / "site"
    site.build(out, offers=[an_offer()], checks={})
    index = (out / "index.html").read_text(encoding="utf-8")
    for name in ("tracker.js", "tracker.css", "sync.js"):
        assert (out / name).is_file()
        assert f"{name}?v=" in index
    assert 'id="tracker-view"' in index and 'href="#tracker"' in index
    assert "<script>" not in index and " style=" not in index  # the page's security policy forbids both


def test_tracker_never_touches_the_network():
    source = (ROOT / "site" / "tracker.js").read_text(encoding="utf-8")
    for forbidden in ("fetch(", "XMLHttpRequest", "sendBeacon", "WebSocket", "innerHTML", "eval(", "document.write"):
        assert forbidden not in source


def test_sync_only_talks_to_the_private_database():
    source = (ROOT / "site" / "sync.js").read_text(encoding="utf-8")
    for forbidden in ("XMLHttpRequest", "sendBeacon", "WebSocket", "innerHTML", "eval(", "document.write"):
        assert forbidden not in source
    hosts = set(re.findall(r"https?://[\w.-]+", source))
    assert hosts == {"https://teeloxpgmhetpeeodfpk.supabase.co"}
    index = (ROOT / "site" / "index.html").read_text(encoding="utf-8")
    assert "connect-src 'self' https://teeloxpgmhetpeeodfpk.supabase.co;" in index
    assert "service_role" not in source and "@" not in source.replace("@supabase", "")  # no e-mail address or secret key in the public file


@pytest.mark.skipif(shutil.which("node") is None, reason="Node n'est pas installé")
def test_tracker_calculations():
    result = subprocess.run(["node", str(ROOT / "tests" / "tracker_logic.js")], capture_output=True, text=True, timeout=60)
    assert result.returncode == 0, result.stdout + result.stderr
