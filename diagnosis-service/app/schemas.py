from typing import Any, Literal, Optional

from pydantic import BaseModel, Field, field_validator


class DiagnosisRequest(BaseModel):
    incident_id: str = Field(min_length=1, max_length=128)
    incident_type: str = Field(min_length=1, max_length=128)
    service: Optional[str] = Field(default=None, max_length=128)
    severity: Optional[str] = Field(default="medium", max_length=32)
    status: Optional[str] = Field(default=None, max_length=64)
    diagnosis: Optional[str] = Field(default=None, max_length=2000)
    evidence: Any = Field(default_factory=dict)
    scenario: Optional[str] = Field(default=None, max_length=128)
    retry_count: int = Field(default=0, ge=0)

    @field_validator("incident_id", "incident_type")
    @classmethod
    def strip_required_strings(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("This field cannot be blank.")
        return value

    @field_validator("evidence", mode="before")
    @classmethod
    def normalize_evidence(cls, value: Any) -> Any:
        return {} if value is None else value


class DiagnosisResponse(BaseModel):
    incident_id: str
    incident_type: str
    root_cause: str
    confidence: float = Field(ge=0.0, le=1.0)
    severity: str
    recommended_action: str
    explanation: str
    evidence_summary: list[str] = Field(default_factory=list)
    requires_admin_approval: Literal[True] = True
    automatic_recovery_allowed: Literal[False] = False
    diagnosis_source: str = "python_rules"
    ai_status: str = "not_configured"
    ai_model: Optional[str] = None
    ai_recommendation: Optional[str] = None
    ai_error: Optional[str] = None
