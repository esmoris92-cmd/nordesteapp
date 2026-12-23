"""Informes por paciente: un renglón por paciente que dice si su informe está completo.

* Completo: el paciente tiene al menos un informe FINALIZADO.
* Incompleto: no tiene ninguno (hay solo borradores, o no se empezó).

Cada rol ve los mismos pacientes que en el listado de Pacientes. Los borradores solo se
informan a los profesionales con acceso: Administración y Recepción no saben si existen.
"""

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy import exists, func, select
from sqlalchemy.orm import Session

from app import audit
from app.branches import branch_names
from app.db import get_db
from app.deps import CurrentUser, get_current_user
from app.models import Patient, PatientStatus, Report, ReportStatus
from app.routers.patients import _responsibles, branch_filter_id, filtered_patients
from app.schemas import PatientReportsItem

router = APIRouter(prefix="/api/patient-reports", tags=["informes por paciente"])


def _has_final(user: CurrentUser):
    return exists().where(
        Report.clinic_id == user.clinic_id, Report.patient_id == Patient.id,
        Report.status == ReportStatus.final.value,
    )


def _latest_finals(db: Session, clinic_id: uuid.UUID,
                   patient_ids: list[uuid.UUID]) -> dict[uuid.UUID, tuple]:
    """Último informe finalizado de cada paciente y cuántos finalizados tiene."""
    ranked = (
        select(
            Report.patient_id, Report.id, Report.title, Report.finalized_at,
            func.count().over(partition_by=Report.patient_id).label("total"),
            func.row_number().over(partition_by=Report.patient_id,
                                   order_by=(Report.finalized_at.desc(), Report.id)).label("position"),
        )
        .where(Report.clinic_id == clinic_id, Report.patient_id.in_(patient_ids),
               Report.status == ReportStatus.final.value)
        .subquery()
    )
    rows = db.execute(select(ranked).where(ranked.c.position == 1)).all()
    return {r.patient_id: r for r in rows}


def _with_drafts(db: Session, clinic_id: uuid.UUID, patient_ids: list[uuid.UUID]) -> set[uuid.UUID]:
    return set(db.scalars(
        select(Report.patient_id).distinct()
        .where(Report.clinic_id == clinic_id, Report.patient_id.in_(patient_ids),
               Report.status == ReportStatus.draft.value)
    ).all())


@router.get("", response_model=list[PatientReportsItem])
def list_patient_reports(
    request: Request,
    response: Response,
    q: str | None = Query(default=None, max_length=100),
    status_filter: PatientStatus | None = Query(default=None, alias="status"),
    report: Literal["complete", "incomplete"] | None = None,
    branch: str | None = Query(default=None, max_length=40),
    page: int = Query(default=1, ge=1, le=10000),
    page_size: int = Query(default=50, ge=1, le=200),
    user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Listado paginado. El total va en la cabecera ``X-Total-Count``."""
    query = filtered_patients(user, q, status_filter, None, branch_filter_id(user, branch))
    if report == "complete":
        query = query.where(_has_final(user))
    elif report == "incomplete":
        query = query.where(~_has_final(user))
    total = db.scalar(select(func.count()).select_from(query.order_by(None).subquery()))
    # El id desempata a quienes se llaman igual, para que nadie se repita ni falte entre páginas.
    patients = db.scalars(query.order_by(Patient.id).offset((page - 1) * page_size).limit(page_size)).all()
    response.headers["X-Total-Count"] = str(total)
    ids = [p.id for p in patients]
    finals = _latest_finals(db, user.clinic_id, ids)
    drafts = _with_drafts(db, user.clinic_id, ids) if user.is_professional else set()
    responsibles = _responsibles(db, user.clinic_id, ids)
    names = branch_names(db, user.clinic_id)
    audit.record(db, clinic_id=user.clinic_id, actor_id=user.id, action="report.by_patient",
                 entity_type="report", details={"count": len(patients)}, request=request)
    db.commit()
    items = []
    for p in patients:
        final = finals.get(p.id)
        items.append(PatientReportsItem(
            patient_id=p.id, first_name=p.first_name, middle_name=p.middle_name,
            last_name=p.last_name, second_last_name=p.second_last_name,
            document_number=p.document_number, branch_name=names.get(p.branch_id),
            responsible_name=responsibles.get(p.id, (None, None))[1],
            complete=final is not None,
            report_id=final.id if final else None,
            report_title=final.title if final else None,
            finalized_at=final.finalized_at if final else None,
            final_count=final.total if final else 0,
            has_draft=(p.id in drafts) if user.is_professional else None,
        ))
    return items
