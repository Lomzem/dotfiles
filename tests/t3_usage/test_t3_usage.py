"""Behavior tests for t3-usage."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile
import time
import unittest

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "dot_local" / "lib"))

from t3_usage.cli import collect_report, format_text_report
from t3_usage.models import ProviderError, ProviderSpec, format_iso_utc

NOW = datetime(2026, 11, 25, 22, 0, 0, tzinfo=timezone.utc)


def _write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def _make_t3_env(
    root: Path,
    *,
    claude_agent_cache: dict | None = None,
    claude_team_cache: dict | None = None,
    extra_providers: dict | None = None,
    binary_path: str = "claude",
) -> tuple[Path, Path]:
    t3_dir = root / ".t3"
    cache_dir = root / ".cache" / "t3-usage"
    team_home = str(root / ".claude_team")

    instances: dict = {
        "claudeAgent": {
            "driver": "claudeAgent",
            "enabled": True,
            "displayName": None,
            "config": {"binaryPath": binary_path, "homePath": ""},
        },
        "claudeTeam": {
            "driver": "claudeAgent",
            "enabled": True,
            "displayName": "AJA",
            "config": {"binaryPath": binary_path, "homePath": team_home},
        },
    }
    if extra_providers:
        instances.update(extra_providers)

    _write_json(t3_dir / "userdata" / "settings.json", {"providerInstances": instances})

    if claude_agent_cache is not None:
        _write_json(t3_dir / "caches" / "claudeAgent.json", claude_agent_cache)
    if claude_team_cache is not None:
        _write_json(t3_dir / "caches" / "claudeTeam.json", claude_team_cache)
    return t3_dir, cache_dir


def _cache_doc(
    instance_id: str,
    display_name: str,
    *,
    checked_at: datetime,
    five_used: float,
    five_reset: datetime | None,
    seven_used: float,
    seven_reset: datetime | None,
    opus_seven_used: float | None = None,
    opus_seven_reset: datetime | None = None,
    driver: str = "claudeAgent",
) -> dict:
    windows = [
        {
            "id": "five_hour",
            "kind": "session",
            "label": "Session",
            "windowDurationMins": 300,
            "usedPercent": five_used,
            **({"resetsAt": format_iso_utc(five_reset)} if five_reset else {}),
        },
        {
            "id": "seven_day",
            "kind": "weekly",
            "label": "Weekly",
            "windowDurationMins": 10080,
            "usedPercent": seven_used,
            **({"resetsAt": format_iso_utc(seven_reset)} if seven_reset else {}),
        },
    ]
    if opus_seven_used is not None:
        windows.append(
            {
                "id": "seven_day_opus",
                "kind": "weekly",
                "label": "Opus Weekly",
                "windowDurationMins": 10080,
                "usedPercent": opus_seven_used,
                "modelScope": "opus",
                **({"resetsAt": format_iso_utc(opus_seven_reset)} if opus_seven_reset else {}),
            }
        )
    return {
        "instanceId": instance_id,
        "driver": driver,
        "displayName": display_name,
        "enabled": True,
        "models": [{"slug": "claude-opus-5-5", "isDefault": True}],
        "usageLimits": {
            "checkedAt": format_iso_utc(checked_at),
            "windows": windows,
            "resetCredits": {"availableCount": 1, "nextExpiresAt": "2026-12-10T22:00:00Z"},
        },
    }


def _probe_payload(five_used: float, five_reset: datetime | None, seven_used: float, seven_reset: datetime | None) -> dict:
    return {
        "rate_limits_available": True,
        "rate_limits": {
            "five_hour": {
                "utilization": five_used,
                "resets_at": format_iso_utc(five_reset),
            },
            "seven_day": {
                "utilization": seven_used,
                "resets_at": format_iso_utc(seven_reset),
            },
            "seven_day_opus": None,
        },
    }


ANTIGRAVITY_PROVIDER = {"antigravity": {"driver": "antigravity", "enabled": True, "displayName": "Antigravity"}}


def _antigravity_cache_doc(
    *,
    checked_at: datetime,
    p3_5h_used: float,
    p3_weekly_used: float,
    p3_weekly_reset: datetime,
    gemini_weekly_used: float,
) -> dict:
    return {
        "instanceId": "antigravity",
        "driver": "antigravity",
        "displayName": "Antigravity",
        "enabled": True,
        "models": [
            {"slug": "gemini-4-neon", "isDefault": True},
            {"slug": "claude-opus-5-5", "isDefault": None},
        ],
        "usageLimits": {
            "checkedAt": format_iso_utc(checked_at),
            "windows": [
                {"id": "3p-5h", "kind": "session", "label": "Claude and GPT models · 5-hour",
                 "usedPercent": p3_5h_used, "resetsAt": format_iso_utc(NOW + timedelta(hours=4)), "windowDurationMins": 300},
                {"id": "gemini-5h", "kind": "session", "label": "Gemini Models · 5-hour",
                 "usedPercent": 0, "windowDurationMins": 300},
                {"id": "3p-weekly", "kind": "weekly", "label": "Claude and GPT models · Weekly",
                 "usedPercent": p3_weekly_used, "resetsAt": format_iso_utc(p3_weekly_reset), "windowDurationMins": 10080},
                {"id": "gemini-weekly", "kind": "weekly", "label": "Gemini Models · Weekly",
                 "usedPercent": gemini_weekly_used, "resetsAt": format_iso_utc(NOW + timedelta(days=3)), "windowDurationMins": 10080},
            ],
        },
    }


def _install_antigravity_stub(t3_dir: Path, log_file: Path, *, exit_code: int = 0, p3_5h_disabled: bool = False) -> None:
    """Install a fake T3-managed antigravity CLI that answers `usage --json`."""
    root = t3_dir / "tools" / "antigravity-acp" / "linux-x64"
    _write_json(root / "active.json", {"releaseId": "rel123"})
    payload = {
        "status": "SUCCESS",
        "command": {
            "name": "usage",
            "data": {
                "groups": [
                    {"name": "Gemini Models", "buckets": [
                        {"id": "gemini-weekly", "window": "weekly", "remaining_fraction": 0,
                         "reset_time": format_iso_utc(NOW + timedelta(days=3))},
                        {"id": "gemini-5h", "window": "5h", "disabled": True, "remaining_fraction": 0.99},
                    ]},
                    {"name": "Claude and GPT models", "buckets": [
                        {"id": "3p-weekly", "window": "weekly", "remaining_fraction": 0.75,
                         "reset_time": format_iso_utc(NOW + timedelta(days=2))},
                        {"id": "3p-5h", "window": "5h", "remaining_fraction": 0.8,
                         "reset_time": format_iso_utc(NOW + timedelta(hours=3)),
                         **({"disabled": True} if p3_5h_disabled else {})},
                    ]},
                ]
            },
        },
    }
    stub = root / "versions" / "rel123" / "antigravity"
    stub.parent.mkdir(parents=True, exist_ok=True)
    stub.write_text(
        f"""#!/usr/bin/env python3
import sys
with open({str(log_file)!r}, "a", encoding="utf-8") as fh:
    fh.write(" ".join(sys.argv[1:]) + "\\n")
if {exit_code}:
    sys.stderr.write("not signed in\\n")
    sys.exit({exit_code})
print({json.dumps(payload)!r})
""",
        encoding="utf-8",
    )
    stub.chmod(stub.stat().st_mode | stat.S_IXUSR)


class TestAntigravityOpus(unittest.TestCase):
    def _env(self, root: Path, antigravity_cache: dict) -> tuple[Path, Path]:
        t3_dir, cache_dir = _make_t3_env(
            root,
            claude_agent_cache=_cache_doc(
                "claudeAgent",
                "Claude",
                checked_at=NOW - timedelta(seconds=10),
                five_used=10,
                five_reset=NOW + timedelta(hours=4),
                seven_used=10,
                seven_reset=NOW + timedelta(days=6),
            ),
            claude_team_cache=_cache_doc(
                "claudeTeam",
                "AJA",
                checked_at=NOW - timedelta(seconds=10),
                five_used=10,
                five_reset=NOW + timedelta(hours=4),
                seven_used=97,
                seven_reset=NOW + timedelta(days=1),
            ),
            extra_providers=ANTIGRAVITY_PROVIDER,
        )
        _write_json(t3_dir / "caches" / "antigravity.json", antigravity_cache)
        return t3_dir, cache_dir

    def test_exhausted_gemini_pool_does_not_block_opus_and_recommendation_names_thought_level(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            t3_dir, cache_dir = self._env(
                Path(tmp),
                _antigravity_cache_doc(
                    checked_at=NOW - timedelta(seconds=10),
                    p3_5h_used=5,
                    p3_weekly_used=3,
                    p3_weekly_reset=NOW + timedelta(days=2),
                    gemini_weekly_used=100,
                ),
            )

            def fail_if_called(spec: ProviderSpec, _timeout: float):
                raise AssertionError("fresh cache should not invoke probe")

            report = collect_report(t3_dir=t3_dir, cache_dir=cache_dir, now=NOW, probe_fn=fail_if_called)

            by_id = {p["providerInstanceId"]: p for p in report["providers"]}
            self.assertEqual(by_id["antigravity"]["status"], "eligible")
            rec = report["recommended"]
            self.assertEqual(rec["providerInstanceId"], "antigravity")
            self.assertEqual(rec["model"], "claude-opus-5-5")
            self.assertEqual(rec["effortOptionId"], "thought_level")
            self.assertIn("95% 5h and 97% 7d", rec["reason"])
            self.assertIn("effortOption=thought_level", format_text_report(report).splitlines()[0])

    def test_3p_weekly_below_floor_is_not_eligible(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            t3_dir, cache_dir = self._env(
                Path(tmp),
                _antigravity_cache_doc(
                    checked_at=NOW - timedelta(seconds=10),
                    p3_5h_used=5,
                    p3_weekly_used=95,
                    p3_weekly_reset=NOW + timedelta(days=2),
                    gemini_weekly_used=0,
                ),
            )
            report = collect_report(t3_dir=t3_dir, cache_dir=cache_dir, now=NOW, no_refresh=True)

            by_id = {p["providerInstanceId"]: p for p in report["providers"]}
            self.assertEqual(by_id["antigravity"]["status"], "low_headroom")
            self.assertEqual(report["recommended"]["providerInstanceId"], "claudeAgent")
            self.assertEqual(report["recommended"]["effortOptionId"], "effort")

    def test_stale_cache_runs_live_cli_probe_and_failure_falls_back_to_cache(self) -> None:
        stale_cache = _antigravity_cache_doc(
            checked_at=NOW - timedelta(minutes=10),
            p3_5h_used=50,
            p3_weekly_used=50,
            p3_weekly_reset=NOW + timedelta(days=2),
            gemini_weekly_used=100,
        )
        with self.subTest("probe succeeds"), tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            t3_dir, cache_dir = self._env(root, stale_cache)
            log = root / "agy.log"
            _install_antigravity_stub(t3_dir, log)

            report = collect_report(t3_dir=t3_dir, cache_dir=cache_dir, now=NOW)

            self.assertEqual(log.read_text(encoding="utf-8").splitlines(), ["usage --json"])
            agy = {p["providerInstanceId"]: p for p in report["providers"]}["antigravity"]
            self.assertEqual(agy["freshness"], "fresh")
            self.assertEqual(agy["status"], "eligible")
            wins = {w["id"]: w["remainingPercent"] for w in agy["windows"]}
            self.assertEqual(wins["3p-5h"], 80)
            self.assertEqual(wins["3p-weekly"], 75)
            self.assertEqual(wins["gemini-5h"], 0)  # disabled bucket is unusable
            self.assertEqual(report["recommended"]["providerInstanceId"], "antigravity")

            # The probe result is cached; a second call inside the TTL does not re-run the CLI.
            collect_report(t3_dir=t3_dir, cache_dir=cache_dir, now=NOW + timedelta(seconds=30))
            self.assertEqual(len(log.read_text(encoding="utf-8").splitlines()), 1)

        with self.subTest("probe fails"), tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            t3_dir, cache_dir = self._env(root, stale_cache)
            log = root / "agy.log"
            _install_antigravity_stub(t3_dir, log, exit_code=1)

            report = collect_report(t3_dir=t3_dir, cache_dir=cache_dir, now=NOW)

            self.assertEqual(log.read_text(encoding="utf-8").splitlines(), ["usage --json"])
            agy = {p["providerInstanceId"]: p for p in report["providers"]}["antigravity"]
            self.assertEqual(agy["freshness"], "stale")
            self.assertEqual(agy["status"], "unknown")
            self.assertEqual(agy["source"], "t3-cache")
            self.assertIsNotNone(agy["error"])
            self.assertEqual({w["id"]: w["remainingPercent"] for w in agy["windows"]}["3p-5h"], 50)
            self.assertEqual(report["recommended"]["providerInstanceId"], "claudeAgent")

    def test_disabled_3p_bucket_makes_antigravity_unusable_for_opus(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            t3_dir, cache_dir = self._env(
                root,
                _antigravity_cache_doc(
                    checked_at=NOW - timedelta(minutes=10),
                    p3_5h_used=0,
                    p3_weekly_used=0,
                    p3_weekly_reset=NOW + timedelta(days=2),
                    gemini_weekly_used=0,
                ),
            )
            _install_antigravity_stub(t3_dir, root / "agy.log", p3_5h_disabled=True)

            report = collect_report(t3_dir=t3_dir, cache_dir=cache_dir, now=NOW)

            agy = {p["providerInstanceId"]: p for p in report["providers"]}["antigravity"]
            self.assertEqual(agy["status"], "exhausted")
            self.assertEqual(report["recommended"]["providerInstanceId"], "claudeAgent")


class TestOpusRoutingPolicy(unittest.TestCase):
    def test_case_a_prefers_earlier_weekly_reset_and_reports_remaining_percent(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            t3_dir, cache_dir = _make_t3_env(
                root,
                claude_agent_cache=_cache_doc(
                    "claudeAgent",
                    "Claude",
                    checked_at=NOW - timedelta(seconds=30),
                    five_used=0,
                    five_reset=None,
                    seven_used=2,
                    seven_reset=NOW + timedelta(days=6),
                ),
                claude_team_cache=_cache_doc(
                    "claudeTeam",
                    "AJA",
                    checked_at=NOW - timedelta(seconds=20),
                    five_used=10,
                    five_reset=NOW + timedelta(hours=4),
                    seven_used=40,
                    seven_reset=NOW + timedelta(hours=8),
                ),
            )
            probe_calls: list[str] = []

            def fail_if_called(spec: ProviderSpec, _timeout: float):
                probe_calls.append(spec.instance_id)
                raise AssertionError("fresh cache should not invoke probe")

            report = collect_report(t3_dir=t3_dir, cache_dir=cache_dir, now=NOW, probe_fn=fail_if_called)

            self.assertEqual(probe_calls, [])
            self.assertEqual(report["recommended"]["providerInstanceId"], "claudeTeam")
            self.assertEqual(report["recommended"]["model"], "claude-opus-5-5")
            self.assertEqual(report["recommended"]["effortOptionId"], "effort")
            self.assertFalse(report["recommended"]["lowHeadroom"])

            by_id = {p["providerInstanceId"]: p for p in report["providers"]}
            team_wins = {w["id"]: w for w in by_id["claudeTeam"]["windows"]}
            self.assertEqual(team_wins["five_hour"]["remainingPercent"], 90)
            self.assertEqual(team_wins["seven_day"]["remainingPercent"], 60)
            self.assertNotIn("usedPercent", team_wins["five_hour"])

    def test_case_b_and_c_safety_floors_protect_low_headroom_instances(self) -> None:
        for label, team_5h_used, team_7d_used in (
            ("5h_below_15_remaining", 90, 50),
            ("7d_below_10_remaining", 10, 95),
        ):
            with self.subTest(label):
                with tempfile.TemporaryDirectory() as tmp:
                    t3_dir, cache_dir = _make_t3_env(
                        Path(tmp),
                        claude_agent_cache=_cache_doc(
                            "claudeAgent",
                            "Claude",
                            checked_at=NOW - timedelta(seconds=10),
                            five_used=5,
                            five_reset=NOW + timedelta(hours=5),
                            seven_used=10,
                            seven_reset=NOW + timedelta(days=6),
                        ),
                        claude_team_cache=_cache_doc(
                            "claudeTeam",
                            "AJA",
                            checked_at=NOW - timedelta(seconds=10),
                            five_used=team_5h_used,
                            five_reset=NOW + timedelta(hours=3),
                            seven_used=team_7d_used,
                            seven_reset=NOW + timedelta(days=1),
                        ),
                    )
                    report = collect_report(t3_dir=t3_dir, cache_dir=cache_dir, now=NOW, no_refresh=True)
                    self.assertEqual(report["recommended"]["providerInstanceId"], "claudeAgent")
                    by_id = {p["providerInstanceId"]: p for p in report["providers"]}
                    self.assertEqual(by_id["claudeTeam"]["status"], "low_headroom")

    def test_case_d_active_ticking_weekly_window_beats_unstarted_weekly_window(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            t3_dir, cache_dir = _make_t3_env(
                Path(tmp),
                claude_agent_cache=_cache_doc(
                    "claudeAgent",
                    "Claude",
                    checked_at=NOW - timedelta(seconds=10),
                    five_used=0,
                    five_reset=None,
                    seven_used=0,
                    seven_reset=None,
                ),
                claude_team_cache=_cache_doc(
                    "claudeTeam",
                    "AJA",
                    checked_at=NOW - timedelta(seconds=10),
                    five_used=20,
                    five_reset=NOW + timedelta(hours=4),
                    seven_used=30,
                    seven_reset=NOW + timedelta(days=3),
                ),
            )
            report = collect_report(t3_dir=t3_dir, cache_dir=cache_dir, now=NOW, no_refresh=True)
            self.assertEqual(report["recommended"]["providerInstanceId"], "claudeTeam")
            self.assertIn("not started", report["recommended"]["reason"])

    def test_both_below_floor_warns_and_picks_higher_bottleneck(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            t3_dir, cache_dir = _make_t3_env(
                Path(tmp),
                claude_agent_cache=_cache_doc(
                    "claudeAgent",
                    "Claude",
                    checked_at=NOW - timedelta(seconds=10),
                    five_used=88,  # 12% remaining
                    five_reset=NOW + timedelta(hours=2),
                    seven_used=20,
                    seven_reset=NOW + timedelta(days=5),
                ),
                claude_team_cache=_cache_doc(
                    "claudeTeam",
                    "AJA",
                    checked_at=NOW - timedelta(seconds=10),
                    five_used=94,  # 6% remaining
                    five_reset=NOW + timedelta(hours=2),
                    seven_used=20,
                    seven_reset=NOW + timedelta(days=1),
                ),
            )
            report = collect_report(t3_dir=t3_dir, cache_dir=cache_dir, now=NOW, no_refresh=True)
            self.assertEqual(report["recommended"]["providerInstanceId"], "claudeAgent")
            self.assertTrue(report["recommended"]["lowHeadroom"])
            self.assertIn("low-headroom", report["recommended"]["reason"])

    def test_exhausted_instance_excluded_and_all_exhausted_returns_none(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            t3_dir, cache_dir = _make_t3_env(
                Path(tmp),
                claude_agent_cache=_cache_doc(
                    "claudeAgent",
                    "Claude",
                    checked_at=NOW - timedelta(seconds=10),
                    five_used=100,
                    five_reset=NOW + timedelta(hours=2),
                    seven_used=2,
                    seven_reset=NOW + timedelta(days=6),
                ),
                claude_team_cache=_cache_doc(
                    "claudeTeam",
                    "AJA",
                    checked_at=NOW - timedelta(seconds=10),
                    five_used=20,
                    five_reset=NOW + timedelta(hours=2),
                    seven_used=10,
                    seven_reset=NOW + timedelta(days=5),
                    opus_seven_used=100,
                    opus_seven_reset=NOW + timedelta(days=2),
                ),
            )
            report = collect_report(t3_dir=t3_dir, cache_dir=cache_dir, now=NOW, no_refresh=True)
            self.assertIsNone(report["recommended"])
            self.assertIn("exhausted", report["recommendationReason"])
            by_id = {p["providerInstanceId"]: p for p in report["providers"]}
            self.assertEqual(by_id["claudeAgent"]["status"], "exhausted")
            self.assertEqual(by_id["claudeTeam"]["status"], "exhausted")


class TestDeterministicRefreshAndCaching(unittest.TestCase):
    def test_passed_reset_triggers_refresh_even_within_ttl_and_avoids_false_exhausted_on_failure(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            t3_dir, cache_dir = _make_t3_env(
                Path(tmp),
                claude_agent_cache=_cache_doc(
                    "claudeAgent",
                    "Claude",
                    checked_at=NOW - timedelta(seconds=90),
                    five_used=100,
                    five_reset=NOW - timedelta(seconds=10),  # reset just passed!
                    seven_used=2,
                    seven_reset=NOW + timedelta(days=6),
                ),
                claude_team_cache=_cache_doc(
                    "claudeTeam",
                    "AJA",
                    checked_at=NOW - timedelta(seconds=30),
                    five_used=10,
                    five_reset=NOW + timedelta(hours=4),
                    seven_used=15,
                    seven_reset=NOW + timedelta(days=5),
                ),
            )
            probed: list[str] = []

            def failing_probe(spec: ProviderSpec, _timeout: float):
                probed.append(spec.instance_id)
                return None, ProviderError("lookup_throttled", "429 throttled", retry_after_seconds=120)

            report = collect_report(t3_dir=t3_dir, cache_dir=cache_dir, now=NOW, probe_fn=failing_probe)
            self.assertEqual(probed, ["claudeAgent"])
            self.assertEqual(report["recommended"]["providerInstanceId"], "claudeTeam")

            by_id = {p["providerInstanceId"]: p for p in report["providers"]}
            agent = by_id["claudeAgent"]
            self.assertEqual(agent["status"], "unknown")
            self.assertEqual(agent["freshness"], "stale")
            self.assertEqual(agent["error"]["code"], "lookup_throttled")
            five_w = {w["id"]: w for w in agent["windows"]}["five_hour"]
            self.assertTrue(five_w["resetPassed"])

            # Subsequent call during cooldown must not hammer the probe again.
            report2 = collect_report(
                t3_dir=t3_dir,
                cache_dir=cache_dir,
                now=NOW + timedelta(seconds=30),
                probe_fn=failing_probe,
            )
            self.assertEqual(probed, ["claudeAgent"])
            agent2 = {p["providerInstanceId"]: p for p in report2["providers"]}["claudeAgent"]
            self.assertIn("cooldown", agent2["error"]["message"])

    def test_concurrent_refresh_shares_one_probe_per_instance(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            t3_dir, cache_dir = _make_t3_env(
                Path(tmp),
                claude_agent_cache=_cache_doc(
                    "claudeAgent",
                    "Claude",
                    checked_at=NOW - timedelta(minutes=10),
                    five_used=50,
                    five_reset=NOW + timedelta(hours=2),
                    seven_used=10,
                    seven_reset=NOW + timedelta(days=6),
                ),
                claude_team_cache=_cache_doc(
                    "claudeTeam",
                    "AJA",
                    checked_at=NOW - timedelta(seconds=10),
                    five_used=10,
                    five_reset=NOW + timedelta(hours=4),
                    seven_used=15,
                    seven_reset=NOW + timedelta(days=5),
                ),
            )
            calls: list[str] = []

            def slow_probe(spec: ProviderSpec, _timeout: float):
                calls.append(spec.instance_id)
                time.sleep(0.15)
                return _probe_payload(20, NOW + timedelta(hours=3), 10, NOW + timedelta(days=6)), None

            with ThreadPoolExecutor(max_workers=3) as pool:
                futs = [
                    pool.submit(collect_report, t3_dir=t3_dir, cache_dir=cache_dir, now=NOW, probe_fn=slow_probe)
                    for _ in range(3)
                ]
                results = [f.result() for f in futs]

            self.assertEqual(calls, ["claudeAgent"])
            for res in results:
                by_id = {p["providerInstanceId"]: p for p in res["providers"]}
                self.assertEqual(by_id["claudeAgent"]["freshness"], "fresh")
                self.assertEqual(
                    {w["id"]: w for w in by_id["claudeAgent"]["windows"]}["five_hour"]["remainingPercent"],
                    80,
                )

    def test_real_subprocess_probe_cli_and_all_flag(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            counter_file = root / "probe_calls.log"
            stub_bin = root / "fake-claude"
            stub_bin.write_text(
                f"""#!/usr/bin/env python3
import json, os, sys
cfg = os.environ.get("CLAUDE_CONFIG_DIR", "")
with open({str(counter_file)!r}, "a", encoding="utf-8") as fh:
    fh.write(cfg + "\\n")
for raw in sys.stdin:
    msg = json.loads(raw)
    req_id = msg.get("request_id")
    subtype = (msg.get("request") or {{}}).get("subtype")
    if subtype == "initialize":
        print(json.dumps({{"type": "control_response", "response": {{"subtype": "success", "request_id": req_id, "response": {{}}}}}}), flush=True)
    elif subtype == "get_usage":
        is_team = cfg.endswith(".claude_team")
        payload = {{
            "rate_limits_available": True,
            "rate_limits": {{
                "five_hour": {{"utilization": 25 if is_team else 100, "resets_at": "2099-11-26T02:10:00Z"}},
                "seven_day": {{"utilization": 12 if is_team else 2, "resets_at": "2099-12-01T19:00:00Z"}},
            }},
        }}
        print(json.dumps({{"type": "control_response", "response": {{"subtype": "success", "request_id": req_id, "response": payload}}}}), flush=True)
        break
""",
                encoding="utf-8",
            )
            stub_bin.chmod(stub_bin.stat().st_mode | stat.S_IXUSR)

            t3_dir, cache_dir = _make_t3_env(
                root,
                binary_path=str(stub_bin),
                extra_providers={
                    "codex": {
                        "driver": "codex",
                        "enabled": True,
                        "displayName": "Codex",
                        "config": {},
                    }
                },
            )
            _write_json(
                t3_dir / "caches" / "codex.json",
                _cache_doc(
                    "codex",
                    "Codex",
                    driver="codex",
                    checked_at=datetime.now(timezone.utc) - timedelta(seconds=15),
                    five_used=0,
                    five_reset=None,
                    seven_used=5,
                    seven_reset=datetime(2099, 12, 2, 0, 0, tzinfo=timezone.utc),
                ),
            )

            exe = REPO_ROOT / "dot_local" / "bin" / "executable_t3-usage"
            run1 = subprocess.run(
                [sys.executable, str(exe), "--t3-dir", str(t3_dir), "--cache-dir", str(cache_dir), "--all", "--json"],
                capture_output=True,
                text=True,
                check=True,
            )
            data1 = json.loads(run1.stdout)
            self.assertEqual(data1["recommended"]["providerInstanceId"], "claudeTeam")
            ids = [p["providerInstanceId"] for p in data1["providers"]]
            self.assertEqual(ids, ["claudeAgent", "claudeTeam", "codex"])
            by_id = {p["providerInstanceId"]: p for p in data1["providers"]}
            self.assertEqual(by_id["claudeTeam"]["source"], "claude-probe")
            self.assertEqual(by_id["claudeAgent"]["status"], "exhausted")
            self.assertEqual(by_id["codex"]["status"], "eligible")

            # Verify CLAUDE_CONFIG_DIR isolation for both instances.
            logged = sorted(counter_file.read_text(encoding="utf-8").splitlines())
            self.assertEqual(logged, ["", str(root / ".claude_team")])

            # Second run with no format flag outputs text by default and hits tool-cache.
            run2 = subprocess.run(
                [sys.executable, str(exe), "--t3-dir", str(t3_dir), "--cache-dir", str(cache_dir)],
                capture_output=True,
                text=True,
                check=True,
            )
            self.assertIn("RECOMMENDED: claudeTeam (AJA)", run2.stdout)
            self.assertIn("75% rem", run2.stdout)
            self.assertEqual(len(counter_file.read_text(encoding="utf-8").splitlines()), 2)

            # Text formatter handles null recommendation cleanly.
            empty_text = format_text_report({"recommended": None, "recommendationReason": "all exhausted", "providers": []})
            self.assertIn("RECOMMENDED: none - all exhausted", empty_text)


if __name__ == "__main__":
    unittest.main()
