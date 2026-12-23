"""Membrete de los informes: Administración (o el titular) sube una hoja A4 en PDF; el sistema la
convierte en imagen, sugiere márgenes y cualquier usuario de la clínica la usa al imprimir.

Los PDF de estas pruebas se arman acá (hojas en blanco con un rectángulo), sin datos reales."""

import io

from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, NameObject
from sqlalchemy import select

from app import letterhead
from app.models import AuditEvent

OCTET = {"Content-Type": "application/octet-stream"}
MM = 72 / 25.4  # puntos de PDF por milímetro


def _pdf(width_mm=210, height_mm=297, bands=((262, 287),), pages=1) -> bytes:
    """PDF con rectángulos negros a lo ancho de la hoja; ``bands`` = (desde, hasta) en mm
    medidos desde abajo de la hoja."""
    writer = PdfWriter()
    for _ in range(pages):
        page = writer.add_blank_page(width=width_mm * MM, height=height_mm * MM)
        ops = "".join(f"0 0 0 rg {20 * MM:.2f} {lo * MM:.2f} {170 * MM:.2f} {(hi - lo) * MM:.2f} re f\n"
                      for lo, hi in bands)
        stream = DecodedStreamObject()
        stream.set_data(ops.encode())
        page[NameObject("/Contents")] = writer._add_object(stream)
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def _upload(client, data):
    return client.post("/api/clinic/letterhead", content=data, headers=OCTET)


def _settings(client, **kw):
    body = {"margin_top": 40, "margin_bottom": 20, "margin_left": 20, "margin_right": 20, "all_pages": True}
    body.update(kw)
    return client.put("/api/clinic/letterhead/settings", json=body)


def test_render_makes_a4_png_and_suggests_margins_below_the_header():
    # Encabezado de 10 a 35 mm desde arriba (262–287 desde abajo) y pie de 10 a 18 mm desde abajo.
    rendered = letterhead.render(_pdf(bands=((262, 287), (10, 18))))
    assert rendered.png.startswith(b"\x89PNG\r\n\x1a\n")
    # El texto empieza 8 mm después del encabezado y termina 8 mm antes del pie.
    assert 41 <= rendered.margins["top"] <= 45
    assert 24 <= rendered.margins["bottom"] <= 28
    assert rendered.margins["left"] == rendered.margins["right"] == 20
    # Sin dibujo, los márgenes de siempre.
    assert letterhead.render(_pdf(bands=())).margins == letterhead.DEFAULT_MARGINS


def test_admin_uploads_letterhead_and_everyone_in_clinic_sees_it(world, login, db):
    adm = login(world.admin_a)
    assert adm.get("/api/clinic/letterhead").status_code == 404  # todavía no hay
    r = _upload(adm, _pdf())
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["letterhead_updated_at"] and body["letterhead_all_pages"] is True
    assert body["letterhead_margin_top"] > 35 and body["letterhead_margin_left"] == 20
    for user in (world.admin_a, world.reception_a, world.lucia):
        client = login(user)
        got = client.get("/api/clinic/letterhead")
        assert got.status_code == 200 and got.content.startswith(b"\x89PNG")
        assert got.headers["content-type"] == "image/png"
        assert got.headers["x-content-type-options"] == "nosniff"
        # La sesión trae el membrete y sus márgenes (la hoja para imprimir los usa).
        clinic = client.get("/api/auth/me").json()["clinic"]
        assert clinic["letterhead_updated_at"] and clinic["letterhead_margin_top"] == body["letterhead_margin_top"]
    assert login(world.admin_b).get("/api/clinic/letterhead").status_code == 404  # la otra clínica no lo ve
    actions = db.scalars(select(AuditEvent.action).where(AuditEvent.actor_id == world.admin_a.id)).all()
    assert actions.count("clinic.letterhead_update") == 1


def test_only_admin_changes_letterhead(world, login):
    assert _upload(login(world.admin_a), _pdf()).status_code == 200
    for user in (world.reception_a, world.lucia):
        client = login(user)
        assert _upload(client, _pdf()).status_code == 403
        assert _settings(client).status_code == 403
        assert client.delete("/api/clinic/letterhead").status_code == 403


def test_letterhead_must_be_an_a4_pdf(world, login):
    adm = login(world.admin_a)
    assert _upload(adm, b"").status_code == 422
    assert _upload(adm, b"\x89PNG\r\n\x1a\n" + b"\x00" * 32).status_code == 415
    r = _upload(adm, _pdf(width_mm=216, height_mm=279))  # tamaño carta
    assert r.status_code == 422 and "A4" in r.json()["detail"]
    assert _upload(adm, _pdf(width_mm=297, height_mm=210)).status_code == 422  # A4 apaisada
    assert _upload(adm, b"%PDF-1.7 roto").status_code == 422
    big = _pdf() + b"%" + b"0" * letterhead.PDF_MAX_BYTES
    assert _upload(adm, big).status_code == 413
    assert adm.get("/api/clinic/letterhead").status_code == 404  # nada quedó guardado
    # Con varias hojas se usa la primera.
    assert _upload(adm, _pdf(pages=3)).status_code == 200


def test_margins_and_pages_can_be_adjusted(world, login, db):
    adm = login(world.admin_a)
    assert _settings(adm).status_code == 404  # sin membrete no hay márgenes
    assert _upload(adm, _pdf()).status_code == 200
    r = _settings(adm, margin_top=90, margin_left=25, all_pages=False)
    assert r.status_code == 200, r.text
    body = r.json()
    assert (body["letterhead_margin_top"], body["letterhead_margin_left"], body["letterhead_all_pages"]) == (90, 25, False)
    assert _settings(adm, margin_top=2).status_code == 422
    assert _settings(adm, margin_left=80).status_code == 422
    r = _settings(adm, margin_top=150, margin_bottom=100)  # no queda lugar para el texto
    assert r.status_code == 422 and "texto" in r.json()["detail"]
    event = db.scalars(select(AuditEvent).where(AuditEvent.action == "clinic.letterhead_settings")).one()
    assert event.details == {"fields": ["all_pages", "left", "top"]}


def test_letterhead_can_be_removed(world, login, db):
    adm = login(world.admin_a)
    assert _upload(adm, _pdf()).status_code == 200
    r = adm.delete("/api/clinic/letterhead")
    assert r.status_code == 200 and r.json()["letterhead_updated_at"] is None
    assert r.json()["letterhead_margin_top"] is None
    assert adm.get("/api/clinic/letterhead").status_code == 404
    assert adm.delete("/api/clinic/letterhead").status_code == 404
    actions = db.scalars(select(AuditEvent.action).where(AuditEvent.actor_id == world.admin_a.id)).all()
    assert "clinic.letterhead_remove" in actions


def test_export_carries_the_letterhead_pdf(world, login, db, capsys):
    from tests.test_dueno_sistema import _ready_owner
    from tests.test_exportacion_clinica import _export, _open

    pdf = _pdf()
    assert _upload(login(world.admin_a), pdf).status_code == 200
    owner, _ = _ready_owner(db, capsys)
    r = _export(owner, world.clinic_a)
    assert r.status_code == 200, r.text
    zf, root = _open(r)
    assert zf.read(f"{root}/clinica/membrete.pdf") == pdf
