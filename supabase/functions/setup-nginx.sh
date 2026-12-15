#!/bin/bash
# Run once on the workstation with sudo: Nginx site for the integrations function and the DB gateway + Let's Encrypt certificate.
set -euo pipefail
DOMAIN=api.checker.baejeongwon.com
apt-get install -y certbot python3-certbot-nginx
cat > /etc/nginx/sites-available/checker-integrations <<CONF
server {
    listen 80;
    server_name $DOMAIN;
    client_max_body_size 30m;
    # DB 스택(selfhost/db)의 게이트웨이: PostgREST(/rest/v1), 로그인 서버(/auth/v1)
    location ~ ^/(rest|auth)/v1/ {
        proxy_pass http://127.0.0.1:4200;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
    location / {
        proxy_pass http://127.0.0.1:4100;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 300s;
    }
}
CONF
ln -sf /etc/nginx/sites-available/checker-integrations /etc/nginx/sites-enabled/checker-integrations
nginx -t && systemctl reload nginx
ufw status | grep -q inactive || { ufw allow 80/tcp; ufw allow 443/tcp; }
certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email --redirect
systemctl reload nginx
curl -s -o /dev/null -w "https://$DOMAIN/health -> %{http_code}\n" "https://$DOMAIN/health"
