"""add product_id to sale campaigns

Revision ID: c4d2a8f1b7e5
Revises: 1e665733095f
Create Date: 2027-01-01 09:15:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = 'c4d2a8f1b7e5'
down_revision: Union[str, Sequence[str], None] = '1e665733095f'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column('sale_campaigns', sa.Column('product_id', sa.Integer(), nullable=True))
    op.create_foreign_key(
        'sale_campaigns_product_id_fkey',
        'sale_campaigns',
        'products',
        ['product_id'],
        ['id'],
        ondelete='CASCADE',
    )
    op.create_index(
        op.f('ix_sale_campaigns_product_id'), 'sale_campaigns', ['product_id'], unique=False
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index(op.f('ix_sale_campaigns_product_id'), table_name='sale_campaigns')
    op.drop_constraint('sale_campaigns_product_id_fkey', 'sale_campaigns', type_='foreignkey')
    op.drop_column('sale_campaigns', 'product_id')
