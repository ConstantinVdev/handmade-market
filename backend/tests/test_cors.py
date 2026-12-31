from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health_allows_frontend_origin() -> None:
    response = client.get("/api/health", headers={"Origin": "http://localhost:3000"})

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://localhost:3000"


def test_health_does_not_allow_foreign_origin() -> None:
    response = client.get("/api/health", headers={"Origin": "http://evil.example"})

    assert response.status_code == 200
    assert "access-control-allow-origin" not in response.headers
