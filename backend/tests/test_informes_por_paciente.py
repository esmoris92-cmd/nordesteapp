"""Informes por paciente: completo (hay un informe finalizado) o incompleto, y qué ve cada rol."""

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.main import app
from app.models import AccessLevel, AuditEvent, Branch, Patient, PatientAccess

URL = "/api/patient-reports"


def _patient(db, world, last_name, prof=None, branch=None):
    p = Patient(clinic_id=world.clinic_a.id, first_name="Zoe", last_name=last_name, affiliation="ayex",
                created_by=world.admin_a.id, branch_id=(branch or world.branch_a).id)
    db.add(p)
    db.flush()
    if prof:
        db.add(PatientAccess(clinic_id=world.clinic_a.id, patient_id=p.id, user_id=prof.id,
                             level=AccessLevel.responsible.value, granted_by=world.admin_a.id))
    db.commit()
    return p


def _report(client, pid, title, finalize):
    rid = client.post(f"/api/patients/{pid}/reports", json={"title": title, "content": "Ficticio"}).json()["id"]
    if finalize:
        assert client.post(f"/api/reports/{rid}/finalize").status_code == 200
    return rid


def _row(client, pid, **params):
    return next((r for r in client.get(URL, params=params).json() if r["patient_id"] == str(pid)), None)


def test_complete_until_a_new_report_is_started(world, login):
    lucia = login(world.lucia)
    pid = world.patient_a.id
    row = _row(lucia, pid)
    assert (row["complete"], row["has_draft"], row["report_id"], row["final_count"]) == (False, False, None, 0)

    draft = _report(lucia, pid, "Primero", finalize=False)
    row = _row(lucia, pid)
    assert (row["complete"], row["has_draft"], row["report_id"]) == (False, True, None)

    lucia.post(f"/api/reports/{draft}/finalize")
    row = _row(lucia, pid)
    assert (row["complete"], row["has_draft"], row["report_id"], row["report_title"]) == (True, False, draft, "Primero")

    # Un informe nuevo lo vuelve incompleto hasta terminarlo; se sigue imprimiendo el último finalizado.
    second = _report(lucia, pid, "Segundo", finalize=True)
    assert _row(lucia, pid)["complete"] is True
    third = _report(lucia, pid, "Tercero", finalize=False)
    row = _row(lucia, pid)
    assert (row["complete"], row["has_draft"], row["report_id"], row["final_count"]) == (False, True, second, 2)
    assert _row(lucia, pid, report="complete") is None and _row(lucia, pid, report="incomplete")
    lucia.post(f"/api/reports/{third}/finalize")
    assert _row(lucia, pid, report="complete")["report_id"] == third


def test_an_older_draft_does_not_undo_complete(world, login):
    lucia = login(world.lucia)
    pid = world.patient_a.id
    _report(lucia, pid, "Abandonado", finalize=False)
    final = _report(lucia, pid, "Definitivo", finalize=True)
    row = _row(lucia, pid, report="complete")
    assert (row["complete"], row["has_draft"], row["report_id"]) == (True, True, final)
    assert _row(lucia, pid, report="incomplete") is None


def test_filters_total_and_pages(world, login, db):
    _patient(db, world, "Uno")
    _patient(db, world, "Dos")
    _report(login(world.lucia), world.patient_a.id, "Final", finalize=True)
    adm = login(world.admin_a)

    done = adm.get(URL, params={"report": "complete"})
    assert [r["patient_id"] for r in done.json()] == [str(world.patient_a.id)]
    assert done.headers["X-Total-Count"] == "1"
    pending = adm.get(URL, params={"report": "incomplete", "page_size": 1, "page": 2})
    assert pending.headers["X-Total-Count"] == "2" and len(pending.json()) == 1
    assert [r["last_name"] for r in adm.get(URL, params={"q": "Dos"}).json()] == ["Dos"]
    assert adm.get(URL, params={"report": "otro"}).status_code == 422


def test_staff_is_not_told_about_drafts(world, login):
    _report(login(world.lucia), world.patient_a.id, "Título reservado", finalize=False)
    for user in (world.admin_a, world.reception_a):
        client = login(user)
        row = _row(client, world.patient_a.id)
        assert row["complete"] is False and row["has_draft"] is None and row["report_id"] is None
        assert "reservado" not in client.get(URL).text


def test_each_role_sees_only_its_patients(world, login, db):
    pando = Branch(clinic_id=world.clinic_a.id, name="Pando")
    db.add(pando)
    db.commit()
    other = _patient(db, world, "DePando", branch=pando)

    lucia = login(world.lucia).get(URL).json()
    assert [r["patient_id"] for r in lucia] == [str(world.patient_a.id)]
    assert login(world.mateo).get(URL).json() == []
    assert _row(login(world.reception_a), other.id, branch="all") is None  # AYEX de otra sucursal

    adm = login(world.admin_a)
    adm.post("/api/auth/branch", json={"branch_id": str(world.branch_a.id)})
    assert _row(adm, other.id) is None
    assert _row(adm, other.id, branch="all")["branch_name"] == "Pando"
    assert _row(adm, world.patient_b.id, branch="all") is None  # otra clínica


def test_requires_login_and_is_audited(world, login, db):
    assert TestClient(app).get(URL).status_code == 401
    login(world.admin_a).get(URL)
    assert db.scalar(select(AuditEvent.id).where(AuditEvent.action == "report.by_patient",
                                                 AuditEvent.actor_id == world.admin_a.id))
