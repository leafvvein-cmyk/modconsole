from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any


BASE_DIR = Path(__file__).resolve().parent.parent
SETTINGS_FILE = BASE_DIR / "settings.json"


def _read_settings_file() -> dict[str, Any]:
    if not SETTINGS_FILE.exists():
        return {}
    raw = SETTINGS_FILE.read_text(encoding="utf-8").lstrip("\ufeff")
    if not raw.strip():
        return {}
    return json.loads(raw)


def _write_settings_file(settings: dict[str, Any]) -> None:
    SETTINGS_FILE.write_text(json.dumps(settings, ensure_ascii=False, indent=2), encoding="utf-8")


def get_llm_settings() -> dict[str, Any]:
    root = _read_settings_file()
    settings = dict(root.get("llm", {}))
    base = _normalize_llm_settings(settings)
    return {
        **base,
        "profiles": _normalize_llm_profiles(root.get("llm_profiles"), base),
    }


def update_llm_settings(payload: dict[str, Any]) -> dict[str, Any]:
    root = _read_settings_file()
    current = dict(root.get("llm", {}))
    for key in ("api_key", "api_url", "base_url", "model"):
        if key in payload:
            current[key] = str(payload.get(key) or "").strip()
    if "timeout" in payload:
        current["timeout"] = float(payload.get("timeout") or 60)
    if "temperature" in payload:
        current["temperature"] = float(payload.get("temperature") if payload.get("temperature") is not None else 0.2)
    if "fallback_to_mock" in payload:
        current["fallback_to_mock"] = _bool_value(payload.get("fallback_to_mock"), False)
    root["llm"] = current

    if "profiles" in payload:
        root["llm_profiles"] = _profiles_to_settings(payload.get("profiles"))

    _write_settings_file(root)
    return get_llm_settings()


def get_llm_config(profile: str | None = None) -> dict[str, Any]:
    root_settings = _read_settings_file()
    settings = dict(root_settings.get("llm", {}))

    if profile:
        profiles = root_settings.get("llm_profiles", {})
        if isinstance(profiles, dict):
            profile_settings = profiles.get(profile, {})
            if isinstance(profile_settings, dict):
                for key, value in profile_settings.items():
                    if value not in (None, ""):
                        settings[key] = value

    normalized = _normalize_llm_settings(settings)
    return {
        "api_key": os.getenv("MOD_LLM_API_KEY") or settings.get("api_key", ""),
        "api_url": os.getenv("MOD_LLM_API_URL") or normalized["api_url"],
        "base_url": os.getenv("MOD_LLM_BASE_URL") or normalized["base_url"],
        "model": os.getenv("MOD_LLM_MODEL") or normalized["model"],
        "timeout": float(os.getenv("MOD_LLM_TIMEOUT") or normalized["timeout"]),
        "temperature": float(os.getenv("MOD_LLM_TEMPERATURE") or normalized["temperature"]),
        "fallback_to_mock": _bool_value(normalized["fallback_to_mock"], False),
    }


def _normalize_llm_settings(settings: dict[str, Any]) -> dict[str, Any]:
    return {
        "api_key": str(settings.get("api_key", "")),
        "api_url": str(settings.get("api_url", settings.get("url", ""))),
        "base_url": str(settings.get("base_url", "https://api.openai.com/v1")),
        "model": str(settings.get("model", "gpt-4o-mini")),
        "timeout": float(settings.get("timeout", 60) or 60),
        "temperature": float(settings.get("temperature", 0.2) if settings.get("temperature") is not None else 0.2),
        "fallback_to_mock": _bool_value(settings.get("fallback_to_mock"), False),
    }


def _normalize_llm_profiles(raw_profiles: Any, base: dict[str, Any]) -> list[dict[str, Any]]:
    profiles: list[dict[str, Any]] = []
    if isinstance(raw_profiles, dict):
        for key, value in raw_profiles.items():
            if not isinstance(value, dict):
                continue
            profile = _normalize_llm_settings({**base, **value})
            profile["key"] = str(key).strip()
            profile["name"] = str(value.get("name") or value.get("label") or key).strip()
            if profile["key"]:
                profiles.append(profile)

    if not any(profile["key"] == "quality" for profile in profiles):
        profiles.insert(0, {"key": "quality", "name": "默认模型", **base})
    return profiles


def _profiles_to_settings(raw_profiles: Any) -> dict[str, Any]:
    result: dict[str, Any] = {}
    profiles = raw_profiles if isinstance(raw_profiles, list) else []
    for item in profiles:
        if not isinstance(item, dict):
            continue
        key = str(item.get("key") or "").strip()
        if not key:
            continue
        normalized = _normalize_llm_settings(item)
        result[key] = {
            "name": str(item.get("name") or key).strip(),
            **normalized,
        }
    return result


def _bool_value(value: Any, fallback: bool) -> bool:
    if isinstance(value, bool):
        return value
    if value is None:
        return fallback
    if isinstance(value, (int, float)):
        return value != 0
    if isinstance(value, str):
        normalized = value.strip().lower()
        if normalized in {"1", "true", "yes", "on"}:
            return True
        if normalized in {"0", "false", "no", "off", ""}:
            return False
    return fallback


def get_api_keys() -> set[str]:
    settings_value = _read_settings_file().get("api_keys", [])
    raw_value = os.getenv("MOD_API_KEYS")

    if raw_value:
        return {item.strip() for item in raw_value.split(",") if item.strip()}
    if isinstance(settings_value, list):
        return {str(item).strip() for item in settings_value if str(item).strip()}
    if isinstance(settings_value, str):
        return {item.strip() for item in settings_value.split(",") if item.strip()}
    return set()


def get_database_url() -> str:
    return os.getenv(
        "MOD_DATABASE_URL",
        "postgresql+psycopg://mod_workflow_user:mod_workflow_dev@127.0.0.1:5432/mod_workflow",
    )
