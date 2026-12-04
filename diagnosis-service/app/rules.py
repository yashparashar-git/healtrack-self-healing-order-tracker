"""Evidence-aware deterministic HealTrack diagnosis rules."""

import json
import re
from typing import Any


def _flatten(value: Any, prefix: str = "") -> list[tuple[str, str]]:
    rows: list[tuple[str, str]] = []
    if isinstance(value, dict):
        for key, item in value.items():
            path = f"{prefix}.{key}" if prefix else str(key)
            rows.extend(_flatten(item, path))
    elif isinstance(value, list):
        for index, item in enumerate(value[:100]):
            rows.extend(_flatten(item, f"{prefix}[{index}]"))
    elif value is not None:
        rows.append((prefix or "evidence", str(value)[:1000]))
    return rows


def _has(text: str, patterns: tuple[str, ...]) -> bool:
    return any(re.search(pattern, text, re.IGNORECASE) for pattern in patterns)


def _summary(data, rows: list[tuple[str, str]]) -> list[str]:
    result = [
        f"Incident ID: {data.incident_id}",
        f"Incident type: {data.incident_type}",
        f"Service: {data.service or 'unknown'}",
        f"Current status: {data.status or 'unknown'}",
    ]
    if data.scenario:
        result.append(f"Chaos scenario: {data.scenario}")
    if data.retry_count:
        result.append(f"Retry count: {data.retry_count}")
    result.extend(f"Evidence {key}: {value[:240]}" for key, value in rows[:12])
    return result


def diagnose_with_rules(data):
    incident_type = (data.incident_type or "").strip().lower()
    scenario = (data.scenario or "").strip().lower()
    evidence = data.evidence or {}
    try:
        evidence_text = json.dumps(evidence, ensure_ascii=False, default=str)
    except (TypeError, ValueError):
        evidence_text = str(evidence)
    rows = _flatten(evidence)
    searchable = " ".join(
        [incident_type, scenario, (data.service or ""), evidence_text]
    ).lower()
    summary = _summary(data, rows)

    if incident_type in {"invalid_tracking_data", "invalid_gps_data"} or scenario == "invalid_tracking_data":
        invalid = _has(searchable, (
            r"invalid.?coordinate", r"out.?of.?range", r"latitude", r"longitude",
            r"\bnan\b", r"\binfinity\b", r"malformed", r"rejected",
        ))
        preserved = _has(searchable, (
            r"lastValidLocationPreserved[\"']?\s*[:=]\s*true",
            r"last.?valid.?location.*preserv", r"protectiveAction",
        ))
        details = [
            "This is a data-integrity protection incident: invalid location updates must be rejected."
        ]
        details.append(
            "Evidence contains an invalid-coordinate, malformed, or rejected-payload signal."
            if invalid else "The exact invalid field is not established by the supplied evidence."
        )
        details.append(
            "Evidence indicates that the last valid location was preserved."
            if preserved else "Preservation of the last valid location still needs verification."
        )
        return {
            "root_cause": "An incoming rider tracking payload failed location-data validation; the precise invalid field must be confirmed from payload evidence.",
            "confidence": 0.98 if invalid and preserved else (0.93 if invalid else 0.82),
            "severity": "medium",
            "recommended_action": (
                "Inspect the rejected payload and validation reason, confirm the last valid order location remains unchanged, "
                "and review the source device/data format. Use admin review and verification; do not restart the database "
                "or overwrite the customer's last valid location."
            ),
            "explanation": " ".join(details),
            "evidence_summary": summary,
        }

    if incident_type in {"rider_tracking_stale", "rider_tracking"} or scenario == "rider_tracking":
        stale = _has(searchable, (
            r"\bstale\b", r"\bstuck_worker\b", r"\bdevice_offline\b",
            r"no.?location.?update", r"last.?location",
        ))
        return {
            "root_cause": "Rider tracking updates are stale or the tracking worker/device is not producing fresh locations.",
            "confidence": 0.97 if stale else 0.86,
            "severity": "high",
            "recommended_action": (
                "Inspect worker state, device connectivity, last update timestamp and retry evidence. "
                "After explicit admin approval, execute tracking recovery and verify a fresh valid location."
            ),
            "explanation": (
                "Evidence contains a tracking-staleness or worker/device failure signal."
                if stale else "Tracking failure is identified, but evidence does not establish the precise worker or device cause."
            ),
            "evidence_summary": summary,
        }

    if incident_type in {"external_route_service_failure", "routing_failure"} or scenario == "osrm_outage":
        circuit_open = _has(searchable, (r"\bcircuit.?open\b", r"circuitState[\"']?\s*[:=]\s*[\"']open"))
        fallback = _has(searchable, (r"\bcache\b", r"\bfallback\b"))
        facts = []
        if circuit_open:
            facts.append("circuit-breaker evidence indicates an open state")
        if fallback:
            facts.append("cached-route/fallback evidence is present")
        if not facts:
            facts.append("the supplied evidence does not identify the exact upstream response")
        return {
            "root_cause": "The external OSRM route dependency may be unavailable or returning failed/invalid route responses.",
            "confidence": 0.95 if circuit_open else 0.86,
            "severity": "high",
            "recommended_action": (
                "Check OSRM errors, timeout/retry evidence, circuit state and cached-route validity. "
                "After explicit admin approval, run routing recovery and verify a valid route with the circuit closed."
            ),
            "explanation": "Routing incident identified; " + "; ".join(facts) +
                ". A successful cache fallback does not prove OSRM itself recovered.",
            "evidence_summary": summary,
        }

    if incident_type in {"database_operation_failure", "database_failure"} or scenario == "db_failure":
        count = re.search(r"(?:actualFailures|failedAttempts|failCount)[\"']?\s*[:=]\s*(\d+)", evidence_text, re.I)
        return {
            "root_cause": "A database operation failed; evidence must distinguish an injected test fault from a real MongoDB connectivity or operation failure.",
            "confidence": 0.96 if count else 0.85,
            "severity": "high",
            "recommended_action": (
                "Inspect MongoDB readyState, ping results, operation name, failure count and probe cleanup. "
                "After explicit admin approval, run the database recovery probe and verify create/read/delete."
            ),
            "explanation": (
                f"The incident is classified as a database operation failure. Evidence reports {count.group(1)} failed operation(s). "
                if count else "The incident is classified as a database operation failure, but no structured failure count was found. "
            ) + "A failed test operation alone does not prove MongoDB remains unavailable.",
            "evidence_summary": summary,
        }

    if incident_type in {"process_crash", "process_failure", "api_process_crash"} or scenario == "process_crash":
        restart = _has(searchable, (r"restartVerification", r"\bnewProcess\b", r"\bpm2\b", r"\bhealthOk\b"))
        return {
            "root_cause": "The API process stopped unexpectedly or a process-crash test was injected; supervisor restart evidence must establish recovery.",
            "confidence": 0.94 if restart else 0.82,
            "severity": "critical",
            "recommended_action": (
                "Inspect process exit logs, PM2 restart count, old/new PID, MongoDB ping and /api/health. "
                "Only after startup verification and explicit admin approval may the incident be closed."
            ),
            "explanation": (
                "Process-crash incident identified. Supervisor/startup evidence is present and needs field-by-field verification."
                if restart else "Process-crash incident identified, but conclusive supervisor restart verification was not found."
            ),
            "evidence_summary": summary,
        }

    return {
        "root_cause": "The current diagnosis rules do not recognize this incident type.",
        "confidence": 0.30,
        "severity": data.severity or "medium",
        "recommended_action": "Inspect the incident type, service logs and structured evidence. Do not execute recovery until the failure mechanism is established.",
        "explanation": "No matching rule exists for this incident type. The result is intentionally low-confidence and requires further investigation.",
        "evidence_summary": summary + [f"Evidence payload: {evidence_text[:800]}"],
    }
