"""Add the central 50-store AR showroom registry.

Revision ID: 0017_ar_showroom
Revises: 0016_sales_scores
"""

import os

import sqlalchemy as sa
from alembic import op

revision = "0017_ar_showroom"
down_revision = "0016_sales_scores"
branch_labels = None
depends_on = None


def upgrade() -> None:
    if os.getenv("MIGRATION_PLANE", "clinic") != "control":
        return
    inspector = sa.inspect(op.get_bind())
    if inspector.has_table("ar_showcase_stores"):
        return
    op.create_table(
        "ar_showcase_stores",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(160), nullable=False),
        sa.Column("slug", sa.String(80), nullable=False),
        sa.Column("android_glb_url", sa.Text(), nullable=False),
        sa.Column("android_audio_url", sa.Text()),
        sa.Column("iphone_usdz_url", sa.Text(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("slug", name="uq_ar_showcase_stores_slug"),
    )
    op.create_index("ix_ar_showcase_stores_slug", "ar_showcase_stores", ["slug"])
    op.create_index("ix_ar_showcase_stores_is_active", "ar_showcase_stores", ["is_active"])


def downgrade() -> None:
    if os.getenv("MIGRATION_PLANE", "clinic") != "control":
        return
    op.drop_index("ix_ar_showcase_stores_is_active", table_name="ar_showcase_stores")
    op.drop_index("ix_ar_showcase_stores_slug", table_name="ar_showcase_stores")
    op.drop_table("ar_showcase_stores")
