# Deploying Handmade Market on a VPS

Step-by-step guide: a single server running Docker with three containers (`db`, `backend`, `frontend`)
from `docker-compose.prod.yml`. Application ports are published on loopback only — external traffic
reaches them through a reverse proxy (nginx/Caddy) on the same server.

## 1. Server requirements

- Ubuntu 22.04/24.04 (or another Linux distribution with Docker Engine ≥ 25 and Compose v2), 2 vCPU, 2 GB RAM, 20 GB disk.
- A domain whose A record points to the server IP address.
- Install Docker (if it is not installed yet):

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker "$USER"   # log out and back in afterwards
docker compose version
```

## 2. Code and environment variables

```bash
sudo mkdir -p /srv/handmade-market && sudo chown "$USER":"$USER" /srv/handmade-market
git clone <repository-URL> /srv/handmade-market
cd /srv/handmade-market

cp .env.example .env
openssl rand -hex 32   # -> JWT_SECRET_KEY
openssl rand -hex 24   # -> POSTGRES_PASSWORD
nano .env              # fill in the database password, JWT, payment keys and domains
chmod 600 .env
```

Always verify the following values in `.env`:

- `FRONTEND_BASE_URL`, `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SITE_URL` — your public domain (`https://...`, without a trailing slash).
- `PAYPAL_API_BASE` — `https://api-m.paypal.com` for production (sandbox is for testing only).
- `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `PAYPAL_*` — live keys; without them checkout returns `503`.

## 3. Build and start

```bash
docker compose -f docker-compose.prod.yml build
docker compose -f docker-compose.prod.yml up -d
docker compose -f docker-compose.prod.yml ps          # all services healthy
docker compose -f docker-compose.prod.yml logs -f backend | head -n 50
```

What happens on startup:

- `db` starts PostgreSQL 16 with the `pgdata` volume and waits for `pg_isready`.
- `backend` runs `alembic upgrade head` and starts `uvicorn` (2 workers); media files live in the `media` volume.
- `frontend` starts `next start` once `backend` is healthy.

Verification:

```bash
curl -fsS http://127.0.0.1:8000/api/health     # {"status":"ok"}
curl -fsSI http://127.0.0.1:3000/en | head -n 1
```

## 4. Reverse proxy (nginx + certbot example)

The browser calls the API through the same domain (`/api`, `/uploads`), so no CORS setup is needed:
`ALLOWED_ORIGINS` in the backend contains only `http://localhost:3000` for local development.

```nginx
server {
    listen 80;
    server_name shop.example.com;

    client_max_body_size 16m;

    location /api/ {
        proxy_pass http://127.0.0.1:8000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /uploads/ {
        proxy_pass http://127.0.0.1:8000;
        proxy_set_header Host $host;
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
```

```bash
sudo apt install -y nginx certbot python3-certbot-nginx
sudo certbot --nginx -d shop.example.com
```

## 5. Payment webhooks

Register the following endpoints in the Stripe and PayPal dashboards:

- Stripe: `https://shop.example.com/api/webhooks/stripe`
- PayPal: `https://shop.example.com/api/webhooks/paypal`

Webhook secrets must match `STRIPE_WEBHOOK_SECRET` and `PAYPAL_WEBHOOK_ID` in `.env`.

## 6. Updating a deployment

```bash
cd /srv/handmade-market
git pull
docker compose -f docker-compose.prod.yml build
docker compose -f docker-compose.prod.yml up -d    # migrations are applied automatically
docker image prune -f
```

## 7. Backups and maintenance

```bash
# database dump
docker compose -f docker-compose.prod.yml exec db \
  pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB" | gzip > backup-$(date +%F).sql.gz

# archive of uploaded images
docker run --rm -v handmade-market_media:/media -v "$PWD":/backup alpine \
  tar czf /backup/media-$(date +%F).tar.gz -C /media .

# logs and restart
docker compose -f docker-compose.prod.yml logs -f --tail=100
docker compose -f docker-compose.prod.yml restart backend
```

Keep backups off the server (S3 or another host) and verify restoration:
`gunzip -c backup-YYYY-MM-DD.sql.gz | docker compose -f docker-compose.prod.yml exec -T db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"`.

## 8. Troubleshooting

- `503 Payment provider is not configured` — `STRIPE_SECRET_KEY`/`PAYPAL_*` are missing from `.env`; restart `backend`.
- The `frontend` container does not start after a domain change — `NEXT_PUBLIC_*` values are inlined at build time: rebuild the image (`build --no-cache frontend`).
- Migration error on startup — inspect `docker compose -f docker-compose.prod.yml logs backend` and apply migrations manually: `docker compose -f docker-compose.prod.yml run --rm backend alembic upgrade head`.
- Images are not served — check that the `media` volume is mounted and that `location /uploads/` is configured in the proxy.
