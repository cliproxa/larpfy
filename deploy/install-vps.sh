#!/usr/bin/env bash
set -euo pipefail
if [ "$(id -u)" -ne 0 ]; then
  echo "Run this deployment command as root."
  exit 1
fi
cd /opt/larpfy/source
export PATH=/opt/larpfy/node/bin:$PATH
export DEPLOY_TARGET=vps
export NODE_OPTIONS=--max-old-space-size=640
unset LOVABLE_SANDBOX SANDBOX_ID NITRO_PRESET SERVER_PRESET
npm install --no-audit --no-fund
npm run build
test -f .output/server/index.mjs
install -d -m 755 /opt/larpfy/releases /etc/larpfy /var/www/larpfy-acme
release="/opt/larpfy/releases/$(date -u +%Y%m%d%H%M%S)"
mkdir -p "$release"
cp -a .output "$release/"
id larpfy >/dev/null 2>&1 || useradd --system --home /opt/larpfy --shell /usr/sbin/nologin larpfy
chown -R larpfy:larpfy "$release"
if [ ! -s /etc/larpfy/runtime.env ]; then
  umask 077
  read -r -s -p "OxaPay merchant API key (hidden): " merchant_key
  printf '\n'
  if [ -z "$merchant_key" ]; then echo "Payment key is required."; exit 1; fi
  printf 'OXAPAY_MERCHANT_API_KEY=%s\n' "$merchant_key" > /etc/larpfy/runtime.env
  unset merchant_key
fi
ln -sfn "$release" /opt/larpfy/current
sed 's|/usr/bin/node |/opt/larpfy/node/bin/node |' deploy/larpfy.service > /etc/systemd/system/larpfy.service
install -m 644 deploy/nginx.conf /etc/nginx/sites-available/larpfy
ln -sfn /etc/nginx/sites-available/larpfy /etc/nginx/sites-enabled/larpfy
nginx -t
systemctl daemon-reload
systemctl enable --now larpfy
systemctl restart larpfy
systemctl reload nginx
curl --fail --silent --output /dev/null http://127.0.0.1:3000/
printf 'Website is serving; point domain DNS here, then enable HTTPS before payments.\n'