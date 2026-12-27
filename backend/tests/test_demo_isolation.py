"""Demo data must survive cache expiry without mixing with NOAA observations."""

from datetime import timedelta

import pytest
import respx
from httpx import Response
from sqlalchemy import func, select, update

from app import seed_demo as demo
from app.mcp_server import _station_surge, _surge_history, _surge_overview
from app.models import Anomaly, DemoRun, FetchLog, Reading, Station
from app.service import utcnow
from tests.conftest import NOAA_URL

STATION = "9414290"


@pytest.fixture()
def small_demo(db, monkeypatch):
    monkeypatch.setattr(demo, "MAX_LOOKBACK_HOURS", 1)
    monkeypatch.setattr(demo, "PREDICTIONS_LOOKAHEAD_HOURS", 1)
    return demo.seed_demo(db, days=1, seed=171)


@pytest.mark.parametrize("days", [0, -1])
def test_invalid_days_leave_stations_untouched(db, days):
    db.get(Station, STATION).flood_minor = 88.0
    db.commit()
    with pytest.raises(ValueError, match="positive"):
        demo.seed_demo(db, days=days)
    assert db.get(Station, STATION).flood_minor == 88.0
    assert db.get(DemoRun, 1) is None


@pytest.mark.parametrize("kind", ["reading", "fetch", "anomaly"])
def test_nonempty_database_refused_without_replacing_data(db, kind):
    now = utcnow()
    if kind == "reading":
        saved = Reading(station_id=STATION, product="water_level", ts=now, value=8.5)
    elif kind == "fetch":
        saved = FetchLog(station_id=STATION, product="water_level", fetched_at=now)
    else:
        saved = Anomaly(
            station_id=STATION,
            product="water_level",
            ts=now,
            value=8.5,
            kind="flood",
            severity="major",
            detected_at=now,
        )
    db.add(saved)
    db.commit()
    with pytest.raises(ValueError, match="fresh demo database"):
        demo.seed_demo(db, days=1)
    db.expire_all()
    assert db.scalar(select(type(saved))) is saved
    assert db.get(DemoRun, 1) is None


def test_existing_snapshot_is_not_discarded(db, small_demo):
    with pytest.raises(ValueError, match="already exists"):
        demo.seed_demo(db, days=1, seed=999)
    assert db.get(DemoRun, 1).random_seed == "171"
    assert db.scalar(select(func.count()).select_from(Reading)) == small_demo


def test_failed_generation_does_not_commit_marker_or_station_edits(db, monkeypatch):
    db.get(Station, STATION).flood_minor = 88.0
    db.commit()

    def fail(*args):
        raise RuntimeError("synthetic failure")

    monkeypatch.setattr(demo, "_prediction", fail)
    with pytest.raises(RuntimeError, match="synthetic failure"):
        demo.seed_demo(db, days=1)
    db.rollback()
    assert db.get(Station, STATION).flood_minor == 88.0
    assert db.get(DemoRun, 1) is None
    assert db.scalar(select(func.count()).select_from(Reading)) == 0


@respx.mock
def test_api_and_sweep_never_fetch_when_log_stale_or_missing(db, client, small_demo):
    route = respx.get(NOAA_URL).mock(return_value=Response(500))
    db.execute(update(FetchLog).values(fetched_at=utcnow() - timedelta(days=100)))
    db.delete(db.get(FetchLog, (STATION, "water_level")))
    db.commit()

    overview = client.get("/api/overview").json()
    assert overview["synthetic"] is True
    assert len(overview["stations"]) == 13
    for path in ("readings", "predictions", "readings?product=water_temperature"):
        series = client.get(f"/api/stations/{STATION}/{path}").json()
        assert series["source"] == "demo"
        assert series["readings"]
    assert route.call_count == 0
    assert db.scalar(select(func.count()).select_from(Reading)) == small_demo


def test_demo_exports_and_tools_are_labelled(db, client, small_demo):
    for path in ("export", "history"):
        resp = client.get(f"/api/stations/{STATION}/{path}")
        assert resp.status_code == 200
        assert resp.headers["X-Tideline-Source"] == "synthetic"
        if path == "export":
            assert 'filename="synthetic_tideline_' in resp.headers["Content-Disposition"]
            assert resp.text.startswith("ts,observed_m,predicted_m,surge_m")
    assert all(row["synthetic"] for row in _surge_overview(db))
    assert _station_surge(db, STATION)["synthetic"] is True
    assert _surge_history(db, STATION, 7)["synthetic"] is True


def test_normal_database_keeps_original_export(client):
    resp = client.get(f"/api/stations/{STATION}/export")
    assert "X-Tideline-Source" not in resp.headers
    assert 'filename="tideline_' in resp.headers["Content-Disposition"]
