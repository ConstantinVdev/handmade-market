from uuid import uuid4

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.user import User, UserRole


def make_email() -> str:
    return f"user-{uuid4().hex}@example.com"


def test_database_connection_is_alive(db_session: Session) -> None:
    assert db_session.execute(text("SELECT 1")).scalar_one() == 1


@pytest.mark.parametrize("role", [UserRole.SUPERADMIN, UserRole.MASTER, UserRole.BUYER])
def test_user_is_created_with_role(db_session: Session, role: UserRole) -> None:
    user = User(email=make_email(), role=role)
    db_session.add(user)
    db_session.commit()

    db_session.expire_all()
    stored = db_session.scalar(select(User).where(User.id == user.id))

    assert stored is not None
    assert stored.role == role
    assert stored.role.value == role.value


def test_user_defaults(db_session: Session) -> None:
    user = User(email=make_email())
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)

    assert user.role == UserRole.BUYER
    assert user.is_active is True
    assert user.marketing_opt_in is False
    assert user.hashed_password is None
    assert user.gdpr_accepted_at is None
    assert user.created_at is not None
    assert user.created_at.tzinfo is not None


def test_email_must_be_unique(db_session: Session) -> None:
    email = make_email()
    db_session.add(User(email=email))
    db_session.commit()

    with pytest.raises(IntegrityError):
        with db_session.begin_nested():
            db_session.add(User(email=email))
