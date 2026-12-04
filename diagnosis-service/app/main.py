
import asyncio
import hmac
import json
import logging
import os
from datetime import datetime, timezone
from contextlib import asynccontextmanager
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException
from openai import AsyncOpenAI

from app.rules import diagnose_with_rules
from app.schemas import DiagnosisRequest, DiagnosisResponse

load_dotenv()

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)

logger = logging.getLogger("healtrack-diagnosis")

API_KEY = os.getenv("DIAGNOSIS_API_KEY", "").strip()
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "").strip()
OPENAI_MODEL = os.getenv("OPENAI_MODEL", "gpt-4.1-mini").strip()

AI_TIMEOUT_SECONDS = float(
    os.getenv("AI_TIMEOUT_SECONDS", "25")
)

# Do not repeatedly call an unavailable AI provider.
AI_RETRY_COOLDOWN_SECONDS = int(
    os.getenv("AI_RETRY_COOLDOWN_SECONDS", "300")
)

ai_client = (
    AsyncOpenAI(
        api_key=OPENAI_API_KEY,
        timeout=AI_TIMEOUT_SECONDS,
        max_retries=0,
    )
    if OPENAI_API_KEY
    else None
)

# Runtime AI health state.
ai_state = {
    "status": "configured_unverified" if ai_client else "not_configured",
    "error": None,
    "last_checked": None,
    "retry_after": 0.0,
}


def update_ai_state(status: str, error: str | None = None):
    ai_state["status"] = status
    ai_state["error"] = error
    ai_state["last_checked"] = datetime.now(
        timezone.utc
    ).isoformat()

    if status == "available":
        ai_state["retry_after"] = 0.0
    elif status == "unavailable":
        ai_state["retry_after"] = (
            asyncio.get_running_loop().time()
            + AI_RETRY_COOLDOWN_SECONDS
        )


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info(
        "HealTrack Diagnosis Service started; "
        "OpenAI configured=%s; model=%s",
        ai_client is not None,
        OPENAI_MODEL if ai_client else "not configured",
    )

    yield

    if ai_client is not None:
        await ai_client.close()

    logger.info("HealTrack Diagnosis Service stopped")


app = FastAPI(
    title="HealTrack Diagnosis Service",
    version="1.3.0",
    description=(
        "Python rule-based diagnosis with optional "
        "OpenAI second-opinion analysis."
    ),
    lifespan=lifespan,
)


def verify_api_key(provided_key: str | None) -> None:
    if not API_KEY:
        raise HTTPException(
            status_code=503,
            detail="DIAGNOSIS_API_KEY is not configured.",
        )

    if not provided_key or not hmac.compare_digest(
        provided_key, API_KEY
    ):
        raise HTTPException(
            status_code=401,
            detail="Invalid diagnosis API key.",
        )


def json_safe(value: Any) -> Any:
    secret_names = {
        "password",
        "token",
        "authorization",
        "secret",
        "api_key",
        "jwt",
        "access_token",
        "refresh_token",
        "cookie",
    }

    if isinstance(value, dict):
        return {
            str(key): (
                "[REDACTED]"
                if str(key).lower() in secret_names
                else json_safe(item)
            )
            for key, item in value.items()
        }

    if isinstance(value, (list, tuple)):
        return [json_safe(item) for item in value[:100]]

    if isinstance(value, str):
        return value[:3000]

    if value is None or isinstance(value, (bool, int, float)):
        return value

    return str(value)[:500]


def classify_ai_error(exc: Exception) -> tuple[str, str]:
    status_code = getattr(exc, "status_code", None)
    code = getattr(exc, "code", None)

    message = str(
        getattr(exc, "message", None) or str(exc)
    ).lower()

    # Actual account credit exhaustion.
    if (
        "insufficient_quota" in message
        or "no credits" in message
        or "credit balance" in message
        or "billing hard limit" in message
    ):
        return (
            "credit_balance_exhausted",
            "OpenAI API credits are exhausted. "
            "Python rule-based diagnosis remains active.",
        )

    if status_code == 401:
        return (
            "invalid_api_key",
            "OpenAI authentication failed. Check the API key.",
        )

    if status_code == 429:
        return (
            "rate_limit",
            "OpenAI rate limit reached. "
            "Python rule-based diagnosis remains active.",
        )

    if status_code is not None and status_code >= 500:
        return (
            "provider_error",
            "OpenAI provider is temporarily unavailable.",
        )

    if isinstance(exc, asyncio.TimeoutError):
        return (
            "timeout",
            "OpenAI request timed out.",
        )

    return (
        str(code or "provider_error"),
        "OpenAI request failed. "
        "Python rule-based diagnosis remains active.",
    )


async def get_ai_recommendation(
    data: DiagnosisRequest,
    rule_result: dict,
) -> tuple[str | None, str, str | None]:

    if ai_client is None:
        return (
            None,
            "not_configured",
            "OpenAI is not configured. Python rules are active.",
        )

    # Respect cooldown after an AI failure.
    loop = asyncio.get_running_loop()

    if (
        ai_state["status"] == "unavailable"
        and loop.time() < ai_state["retry_after"]
    ):
        return (
            None,
            "error",
            ai_state["error"]
            or "OpenAI temporarily unavailable. Python rules are active.",
        )

    evidence = json_safe(data.evidence or {})

    prompt = f"""
You are the incident-analysis assistant for HealTrack,
an order-tracking and delivery platform.

Analyze only the incident information supplied below.

Incident ID: {data.incident_id}
Incident type: {data.incident_type}
Scenario: {data.scenario or "not supplied"}
Service: {data.service or "unknown"}
Severity: {data.severity or "unknown"}
Current status: {data.status or "unknown"}
Existing diagnosis: {data.diagnosis or "not supplied"}

Incident evidence:
{json.dumps(evidence, indent=2, ensure_ascii=False, default=str)}

Python rule-engine findings:

Root cause:
{rule_result["root_cause"]}

Explanation:
{rule_result["explanation"]}

Recommendation:
{rule_result["recommended_action"]}

Provide a concise technical second opinion with these headings:

Likely cause:
Evidence supporting it:
What is still unknown:
Recommended checks:
Safe manual recovery approach:

Do not invent evidence or claim recovery has happened.

Do not approve, execute, or authorize recovery.
Recovery requires separate authorized administrator approval
and manual execution.
"""

    try:
        response = await asyncio.wait_for(
            ai_client.responses.create(
                model=OPENAI_MODEL,
                input=prompt,
            ),
            timeout=AI_TIMEOUT_SECONDS + 2,
        )

        answer = getattr(response, "output_text", None)

        if not isinstance(answer, str) or not answer.strip():
            update_ai_state(
                "unavailable",
                "OpenAI returned an empty response.",
            )

            return (
                None,
                "empty_response",
                "OpenAI returned an empty response.",
            )

        update_ai_state("available")

        logger.info(
            "AI second opinion successful for incident %s",
            data.incident_id,
        )

        return answer.strip(), "available", None

    except Exception as exc:
        error_code, safe_message = classify_ai_error(exc)

        update_ai_state("unavailable", safe_message)

        logger.exception(
            "OpenAI request failed for incident %s; reason=%s",
            data.incident_id,
            error_code,
        )

        return None, "error", safe_message


@app.get("/health")
async def health():
    rule_engine_status = "enabled"

    return {
        "success": True,
        "service": "healtrack-diagnosis",

        # Service health depends on the rule engine,
        # not the optional OpenAI provider.
        "status": "healthy",

        "rule_engine": rule_engine_status,

        # Configuration does not guarantee API availability.
        "ai_configured": ai_client is not None,

        # Actual runtime state.
        "ai_status": ai_state["status"],
        "ai_available": ai_state["status"] == "available",
        "ai_model": OPENAI_MODEL if ai_client else None,
        "ai_error": ai_state["error"],
        "ai_last_checked": ai_state["last_checked"],

        "diagnosis_mode": (
            "python_rules_primary"
            if ai_state["status"] != "available"
            else "python_rules_with_ai_second_opinion"
        ),

        "recovery_policy": {
            "admin_approval_required": True,
            "automatic_recovery_allowed": False,
        },

        "message": (
            "Diagnosis service is operational. "
            "Python rule engine is active. "
            "OpenAI is available."
            if ai_state["status"] == "available"
            else
            "Diagnosis service is operational. "
            "Python rule engine is active. "
            "OpenAI is currently unavailable or unverified."
        ),
    }


@app.post(
    "/api/diagnose",
    response_model=DiagnosisResponse,
)
async def diagnose(
    data: DiagnosisRequest,
    x_api_key: str | None = Header(default=None),
):
    verify_api_key(x_api_key)

    logger.info(
        "Diagnosis requested: incident_id=%s type=%s scenario=%s",
        data.incident_id,
        data.incident_type,
        data.scenario or "unspecified",
    )

    # PRIMARY DIAGNOSIS: Python rules.
    try:
        rule_result = diagnose_with_rules(data)

    except Exception as exc:
        logger.exception(
            "Rule diagnosis failed for incident %s",
            data.incident_id,
        )

        raise HTTPException(
            status_code=500,
            detail="The Python rule diagnosis engine failed.",
        ) from exc

    # OPTIONAL SECOND OPINION: OpenAI.
    # Its failure must never prevent the rule result.
    ai_recommendation, ai_status, ai_error = (
        await get_ai_recommendation(data, rule_result)
    )

    try:
        return DiagnosisResponse(
            incident_id=data.incident_id,
            incident_type=data.incident_type,

            root_cause=rule_result["root_cause"],
            confidence=rule_result["confidence"],
            severity=rule_result["severity"],
            recommended_action=rule_result["recommended_action"],
            explanation=rule_result["explanation"],
            evidence_summary=rule_result["evidence_summary"],

            requires_admin_approval=True,
            automatic_recovery_allowed=False,

            diagnosis_source="python_rules",

            ai_status=ai_status,
            ai_model=(
                OPENAI_MODEL
                if ai_status == "available"
                else None
            ),
            ai_recommendation=ai_recommendation,
            ai_error=ai_error,
        )

    except Exception as exc:
        logger.exception(
            "Could not format diagnosis response for %s",
            data.incident_id,
        )

        raise HTTPException(
            status_code=500,
            detail=(
                "Diagnosis result could not be formatted. "
                "Check the response schema."
            ),
        ) from exc
