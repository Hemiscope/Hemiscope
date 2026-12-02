"""Dated steps and summary flags of a legislative dossier (Assemblée open data)."""

from __future__ import annotations

from dataclasses import dataclass

CHAMBERS = ("AN", "SN", "CMP", "CC", "PROM")


@dataclass(frozen=True)
class DossierStep:
    code: str
    chamber: str
    date: str
    label: str
    organ: str
    # Decision wording (statutConclusion.libelle) when the act carries one.
    outcome: str = ""


@dataclass(frozen=True)
class DossierFlags:
    accelerated: bool
    cmp: bool
    cc_referral: str
    cc_decision: str
    cc_decision_label: str
    promulgated: str


def _clean(value: object) -> str:
    """Text of a value, "" for None or the {"@xsi:nil": "true"} dict."""
    return value.strip() if isinstance(value, str) else ""


def _chamber(code: str) -> str:
    head = code.split("-")[0]
    if head.startswith("AN"):
        return "AN"
    if head.startswith("SN"):
        return "SN"
    return head if head in ("CMP", "CC", "PROM") else ""


def parse_steps(acts: object) -> list[DossierStep]:
    steps: list[DossierStep] = []

    def walk(node: object) -> None:
        if isinstance(node, list):
            for item in node:
                walk(item)
        elif isinstance(node, dict):
            code = _clean(node.get("codeActe"))
            if code:
                label = node.get("libelleActe")
                conclusion = node.get("statutConclusion")
                steps.append(
                    DossierStep(
                        code=code,
                        chamber=_chamber(code),
                        date=_clean(node.get("dateActe"))[:10],
                        label=_clean(label.get("nomCanonique")) if isinstance(label, dict) else "",
                        organ=_clean(node.get("organeRef")),
                        outcome=_clean(conclusion.get("libelle")) if isinstance(conclusion, dict) else "",
                    )
                )
            for value in node.values():
                if isinstance(value, (dict, list)):
                    walk(value)

    walk(acts)
    return sorted(steps, key=lambda s: (s.date == "", s.date, s.code))


def dossier_flags(steps: list[DossierStep]) -> DossierFlags:
    def first(match) -> DossierStep | None:
        return next((s for s in steps if match(s.code)), None)

    referral = first(lambda c: c.startswith("CC-SAISIE"))
    decision = first(lambda c: c == "CC-CONCLUSION")
    promulgation = first(lambda c: c == "PROM-PUB")
    return DossierFlags(
        accelerated=any("PROCACC" in s.code for s in steps),
        cmp=any(s.code.startswith("CMP") for s in steps),
        cc_referral=referral.date if referral else "",
        cc_decision=decision.date if decision else "",
        cc_decision_label=decision.outcome if decision else "",
        promulgated=promulgation.date if promulgation else "",
    )
