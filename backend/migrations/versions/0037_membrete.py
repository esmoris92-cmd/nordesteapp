"""Membrete de la clínica: plantilla A4 en PDF que sale de fondo en los informes impresos.

Se guarda el PDF original y la imagen PNG de su primera hoja (la que usa el navegador al
imprimir), los márgenes donde va el texto y si el membrete va en todas las hojas o solo en
la primera.

Revision ID: 0037_membrete
Revises: 0036_clinica_borrada
Create Date: 2026-12-23
"""

import sqlalchemy as sa
from alembic import op

revision = "0037_membrete"
down_revision = "0036_clinica_borrada"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("clinics", sa.Column("letterhead_pdf", sa.LargeBinary()))
    op.add_column("clinics", sa.Column("letterhead_image", sa.LargeBinary()))
    op.add_column("clinics", sa.Column("letterhead_updated_at", sa.DateTime(timezone=True)))
    op.add_column("clinics", sa.Column("letterhead_margin_top", sa.SmallInteger()))
    op.add_column("clinics", sa.Column("letterhead_margin_bottom", sa.SmallInteger()))
    op.add_column("clinics", sa.Column("letterhead_margin_left", sa.SmallInteger()))
    op.add_column("clinics", sa.Column("letterhead_margin_right", sa.SmallInteger()))
    op.add_column("clinics", sa.Column("letterhead_all_pages", sa.Boolean(), nullable=False,
                                       server_default=sa.true()))


def downgrade() -> None:
    for column in ("letterhead_all_pages", "letterhead_margin_right", "letterhead_margin_left",
                   "letterhead_margin_bottom", "letterhead_margin_top", "letterhead_updated_at",
                   "letterhead_image", "letterhead_pdf"):
        op.drop_column("clinics", column)
