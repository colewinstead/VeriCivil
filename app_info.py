"""Authoritative product and calculation-engine release identifiers."""

APP_NAME = "Superelevation Calculator"
APP_VERSION = "1.13.5"
CALCULATION_ENGINE_VERSION = "1.11.2"



def version_label() -> str:
    return f"{APP_NAME} {APP_VERSION}"
