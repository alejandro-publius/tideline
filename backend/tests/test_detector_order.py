"""Replay post-commit events with a fast consumer and no live broker."""

import json
from dataclasses import asdict
from datetime import datetime, timedelta
from unittest.mock import Mock

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import metrics, service
from app.broker import ReadingEvent
from app.detector import handle_message
from app.models import Anomaly, Reading, Station

TS = datetime(2026, 8, 8, 12)
STATION = "9414290"


def _body(product: str, value: float, ts: datetime = TS, station: str = STATION) -> bytes:
    return json.dumps(asdict(ReadingEvent.build(station, product, ts, value))).encode()


@pytest.mark.parametrize("first", ["water_level", "predictions"])
def test_detector_agrees_in_both_commit_orders(
    first: str, db: Session, session_factory, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Let the consumer finish each batch *before* the next one commits."""
    station = db.get(Station, STATION)
    assert station is not None
    station.flood_minor, station.flood_moderate, station.flood_major = 1.1, 1.3, 1.5
    db.commit()
    times = [TS + timedelta(minutes=6 * i) for i in range(8)]
    series = {
        "water_level": [0.90, 0.50, 0.65, 0.0, 0.649, 0.351, 1.4, 1.55],
        "predictions": [0.50, 0.90, 0.50, 0.15, 0.50, 0.50, 0.50, 1.55],
    }
    floods = [
        (times[6], "flood", "moderate", 1.4, None),
        (times[7], "flood", "major", 1.55, None),
    ]
    expected = sorted(
        [
            *floods,
            (times[0], "surge", "above", 0.90, 0.40),
            (times[1], "surge", "below", 0.50, -0.40),
            (times[2], "surge", "above", 0.65, 0.15),
            (times[3], "surge", "below", 0.0, -0.15),
            # Both 0.149 m deviations are inside the threshold.
            (times[6], "surge", "above", 1.4, 0.90),
        ]
    )

    def findings():
        with session_factory() as reader:
            rows = reader.scalars(select(Anomaly).order_by(Anomaly.ts, Anomaly.kind)).all()
            assert all(r.station_id == STATION and r.product == "water_level" for r in rows)
            return [(r.ts, r.kind, r.severity, r.value, r.residual) for r in rows]

    delivered = []

    def publish(events: list[ReadingEvent]) -> int:
        for event in events:
            body = json.dumps(asdict(event)).encode()
            with session_factory() as consumer:
                handle_message(consumer, body)
            delivered.append(body)
        return len(events)

    publisher = Mock()
    publisher.publish.side_effect = publish
    monkeypatch.setattr(service, "get_publisher", lambda: publisher)
    second = "predictions" if first == "water_level" else "water_level"
    service._store(db, STATION, first, list(zip(times, series[first], strict=True)))
    assert findings() == (floods if first == "water_level" else [])
    service._store(db, STATION, second, list(zip(times, series[second], strict=True)))
    assert len(delivered) == 16
    assert findings() == expected  # No redelivery required.

    for body in reversed(delivered):
        with session_factory() as consumer:
            handle_message(consumer, body)
    assert findings() == expected
    counts = metrics.ANOMALY_EVENTS.samples()
    assert counts[("flood",)] == 2
    assert counts[("surge",)] == 5


def test_prediction_requires_same_station_and_instant(db: Session) -> None:
    later = TS + timedelta(minutes=6)
    db.add_all(
        [
            Reading(station_id=STATION, product="water_level", ts=TS, value=0.5),
            Reading(station_id=STATION, product="predictions", ts=TS, value=1.0),
            Reading(station_id=STATION, product="predictions", ts=later, value=9.9),
            Reading(station_id="9414750", product="predictions", ts=TS, value=9.9),
        ]
    )
    db.commit()
    handle_message(db, _body("predictions", 9.9, station="9414750"))
    handle_message(db, _body("predictions", 9.9, ts=later))
    handle_message(db, _body("air_temperature", 9.9))
    assert db.scalars(select(Anomaly)).all() == []
    assert metrics.ANOMALY_EVENTS.samples() == {("no_verdict",): 3}


@pytest.mark.parametrize("partial", [True, False], ids=["missing-surge", "both-present"])
def test_requeue_only_partial_insert_collisions(
    partial: bool, db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Another consumer committed flood alone or both kinds while we were writing."""
    observation = _body("water_level", 3.5)
    if partial:
        handle_message(db, observation)
    db.add(Reading(station_id=STATION, product="predictions", ts=TS, value=3.0))
    db.commit()
    if not partial:
        handle_message(db, observation)
    # Simulate a stale pre-insert check. The real database enforces uniqueness.
    scalars = db.scalars

    def stale_read(query):
        monkeypatch.setattr(db, "scalars", scalars)
        return iter(())

    monkeypatch.setattr(db, "scalars", stale_read)
    if partial:
        with pytest.raises(IntegrityError):  # Broker must requeue the partial collision.
            handle_message(db, observation)
        handle_message(db, observation)
    else:
        handle_message(db, observation)  # The competing writer already completed all work.
    assert sorted(db.scalars(select(Anomaly.kind))) == ["flood", "surge"]
    counts = metrics.ANOMALY_EVENTS.samples()
    assert counts[("flood",)] == counts[("surge",)] == 1
    assert counts.get(("duplicate",), 0) == int(not partial)
