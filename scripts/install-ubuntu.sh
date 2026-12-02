#!/usr/bin/env bash
#
# Kurum İçi Eğitim Platformu — Ubuntu 24.04 kurulum betiği.
#
# Depoyu (veya açılmış arşivi) sunucuya kopyalayın, kök dizinden çalıştırın:
#
#   sudo bash scripts/install-ubuntu.sh --host egitim.sirket.local \
#        --admin-email admin@sirket.local
#
# Yaptıkları: gerekli paketleri kurar (Node.js 22, PostgreSQL (dağıtımın sürümü: 24.04'te 16, 26.04'te 18), FFmpeg, Nginx),
# veritabanını ve sistem kullanıcısını oluşturur, gizli anahtarları üretir,
# uygulamayı derler, migration'ları uygular, ilk yöneticiyi oluşturur, systemd
# birimlerini (lms-web, lms-worker) ve TLS'li Nginx yapılandırmasını kurar.
# Yeniden çalıştırmak güvenlidir: mevcut gizli anahtarlar ve veriler korunur.
#
# Seçenekler:
#   --host <ad|ip>          Tarayıcıda kullanılacak ad (varsayılan: sunucunun ilk IP'si)
#   --admin-email <e-posta> İlk yönetici (yoksa kurulum sonunda sorulur)
#   --admin-name  <ad>      İlk yöneticinin adı (varsayılan: Yönetici)
#   --admin-password <p>    Verilmezse rastgele üretilir ve bir kez gösterilir
#   --cert <crt> --key <key> Kurumsal TLS sertifikası (yoksa kendinden imzalı üretilir)
#   --no-nginx              Nginx kurma (kendi ters vekilinizi kullanın)
#   --check                 Yalnızca ön koşulları denetle, hiçbir şey değiştirme
#
set -Eeuo pipefail

# ----------------------------------------------------------------- ayarlar
APP_USER="lms"
APP_DIR="/opt/lms"
ENV_DIR="/etc/lms"
ENV_FILE="$ENV_DIR/lms.env"
CERT_DIR="$ENV_DIR/certs"
DATA_DIR="/var/lib/lms"
DB_NAME="lms"
DB_USER="lms"
APP_PORT="3000"
NODE_MAJOR="22"

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HOST_NAME=""
ADMIN_EMAIL=""
ADMIN_NAME="Yönetici"
ADMIN_PASSWORD=""
CERT_FILE=""
KEY_FILE=""
WITH_NGINX=1
CHECK_ONLY=0

# ------------------------------------------------------------------ yardımcılar
c_ok=$'\033[32m'; c_warn=$'\033[33m'; c_err=$'\033[31m'; c_off=$'\033[0m'
step() { printf '\n%s==>%s %s\n' "$c_ok" "$c_off" "$*"; }
info() { printf '    %s\n' "$*"; }
warn() { printf '%s    UYARI:%s %s\n' "$c_warn" "$c_off" "$*" >&2; }
die()  { printf '%sHATA:%s %s\n' "$c_err" "$c_off" "$*" >&2; exit 1; }
trap 'die "Satır $LINENO başarısız oldu: $BASH_COMMAND"' ERR

random() { openssl rand -base64 "$1" | tr -d '/+=\n' | cut -c1-"$2"; }

usage() { sed -n '3,28p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

while [ $# -gt 0 ]; do
  case "$1" in
    --host) HOST_NAME="${2:?--host değer ister}"; shift 2 ;;
    --admin-email) ADMIN_EMAIL="${2:?--admin-email değer ister}"; shift 2 ;;
    --admin-name) ADMIN_NAME="${2:?--admin-name değer ister}"; shift 2 ;;
    --admin-password) ADMIN_PASSWORD="${2:?--admin-password değer ister}"; shift 2 ;;
    --cert) CERT_FILE="${2:?--cert değer ister}"; shift 2 ;;
    --key) KEY_FILE="${2:?--key değer ister}"; shift 2 ;;
    --no-nginx) WITH_NGINX=0; shift ;;
    --check) CHECK_ONLY=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "Bilinmeyen seçenek: $1 (yardım için --help)" ;;
  esac
done

# ------------------------------------------------------------ ön koşullar
step "Ön koşullar denetleniyor"
[ "$(id -u)" -eq 0 ] || die "Kök yetkisi gerekir: sudo bash scripts/install-ubuntu.sh ..."
[ -f "$SRC_DIR/package.json" ] && [ -d "$SRC_DIR/prisma" ] || die "Betik, projenin 'scripts/' klasöründen çalıştırılmalı ($SRC_DIR bir proje kökü değil)."
if [ -r /etc/os-release ]; then
  # shellcheck disable=SC1091
  . /etc/os-release
  [ "${ID:-}" = "ubuntu" ] || die "Yalnızca Ubuntu desteklenir (bulunan: ${ID:-bilinmiyor})."
  case "${VERSION_ID:-}" in 24.04|22.04|26.04) ;; *) warn "Ubuntu ${VERSION_ID:-?} denenmedi; 24.04 önerilir." ;; esac
fi
[ "$(uname -m)" = "x86_64" ] || [ "$(uname -m)" = "aarch64" ] || warn "Beklenmeyen mimari: $(uname -m)"
command -v systemctl >/dev/null || die "systemd gerekir."
FREE_GB=$(df -BG --output=avail /var | tail -1 | tr -dc '0-9')
[ "${FREE_GB:-0}" -ge 10 ] || warn "/var altında yalnızca ${FREE_GB} GB boş yer var; videolar için daha fazlası gerekir."
MEM_MB=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
[ "$MEM_MB" -ge 3500 ] || warn "RAM ${MEM_MB} MB; derleme için en az 4 GB önerilir."
if [ -n "$CERT_FILE$KEY_FILE" ]; then
  [ -r "$CERT_FILE" ] && [ -r "$KEY_FILE" ] || die "--cert ve --key birlikte, okunabilir dosyalar olmalı."
fi
if [ -z "$HOST_NAME" ]; then
  HOST_NAME="$(hostname -I 2>/dev/null | awk '{print $1}')"
  [ -n "$HOST_NAME" ] || HOST_NAME="localhost"
  info "--host verilmedi; $HOST_NAME kullanılacak."
fi
info "Kaynak: $SRC_DIR  →  Hedef: $APP_DIR  ·  Adres: https://$HOST_NAME"
if [ "$CHECK_ONLY" -eq 1 ]; then
  info "Ön koşullar tamam (--check: hiçbir şey değiştirilmedi)."
  exit 0
fi

export DEBIAN_FRONTEND=noninteractive

# ------------------------------------------------------------------ paketler
step "Paketler kuruluyor"
apt-get update -y
apt-get install -y --no-install-recommends \
  ca-certificates curl gnupg openssl rsync build-essential python3 \
  postgresql postgresql-contrib ffmpeg poppler-utils \
  $([ "$WITH_NGINX" -eq 1 ] && echo nginx)

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" != "$NODE_MAJOR" ]; then
  info "Node.js $NODE_MAJOR kuruluyor (NodeSource)"
  install -d -m 0755 /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_${NODE_MAJOR}.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
  apt-get update -y
  apt-get install -y nodejs
fi
info "Node $(node -v), npm $(npm -v), $(psql --version | head -1), $(ffmpeg -version | head -1 | cut -d' ' -f1-3)"

systemctl enable --now postgresql

# ------------------------------------------------------------ kullanıcı, dizinler
step "Sistem kullanıcısı ve dizinler"
id "$APP_USER" >/dev/null 2>&1 || useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin "$APP_USER"
install -d -m 0755 -o "$APP_USER" -g "$APP_USER" "$APP_DIR"
install -d -m 0750 -o "$APP_USER" -g "$APP_USER" "$DATA_DIR" "$DATA_DIR/storage"
install -d -m 0750 -o root -g "$APP_USER" "$ENV_DIR"
install -d -m 0750 -o "$APP_USER" -g "$APP_USER" "$CERT_DIR"

# ---------------------------------------------------------- yapılandırma ve sırlar
step "Yapılandırma ve gizli anahtarlar"
if [ -f "$ENV_FILE" ]; then
  info "$ENV_FILE zaten var; gizli anahtarlar ve veritabanı parolası korunuyor."
  # shellcheck disable=SC1090
  DB_PASSWORD="$(set -a; . "$ENV_FILE"; set +a; printf '%s' "$DATABASE_URL" | sed -E 's#^[a-z]+://[^:]+:([^@]+)@.*#\1#')"
  # Adres değiştiyse güncelle.
  sed -i -E "s#^APP_URL=.*#APP_URL=https://${HOST_NAME}#; s#^SAML_ACS_URL=.*#SAML_ACS_URL=https://${HOST_NAME}/api/v1/auth/saml/acs#" "$ENV_FILE"
else
  DB_PASSWORD="$(random 48 32)"
  umask 077
  cat > "$ENV_FILE" <<ENV
# Bu dosya kurulum betiği tarafından üretildi. Tüm değişkenler: CONFIGURATION.md
NODE_ENV=production
APP_NAME="Eğitim Platformu"
APP_URL=https://${HOST_NAME}
PORT=${APP_PORT}
APP_TIMEZONE=Europe/Istanbul
LOG_LEVEL=info
LOG_FORMAT=json
TRUST_PROXY=true
TRUST_PROXY_HOPS=1
COOKIE_SECURE=true

DATABASE_URL=postgresql://${DB_USER}:${DB_PASSWORD}@127.0.0.1:5432/${DB_NAME}?schema=public
SESSION_SECRET=$(random 64 48)
SECRETS_KEY=$(random 64 48)

STORAGE_PATH=${DATA_DIR}/storage
TLS_CERT_DIR=${CERT_DIR}
FFMPEG_PATH=/usr/bin/ffmpeg
FFPROBE_PATH=/usr/bin/ffprobe

WORKER_ENABLED=true
SCHEDULER_ENABLED=true
ENV
  umask 022
  info "$ENV_FILE oluşturuldu (yalnızca root ve $APP_USER okuyabilir)."
fi
chown root:"$APP_USER" "$ENV_FILE"; chmod 0640 "$ENV_FILE"

# ----------------------------------------------------------------- veritabanı
step "PostgreSQL"
psql_admin() { su - postgres -c "psql -v ON_ERROR_STOP=1 -tAc \"$1\""; }
if [ "$(psql_admin "SELECT 1 FROM pg_roles WHERE rolname='${DB_USER}'")" != "1" ]; then
  psql_admin "CREATE ROLE ${DB_USER} LOGIN PASSWORD '${DB_PASSWORD}'"
else
  psql_admin "ALTER ROLE ${DB_USER} PASSWORD '${DB_PASSWORD}'"
fi
if [ "$(psql_admin "SELECT 1 FROM pg_database WHERE datname='${DB_NAME}'")" != "1" ]; then
  su - postgres -c "createdb -O ${DB_USER} -E UTF8 ${DB_NAME}"
fi
for ext in citext pg_trgm pgcrypto unaccent; do
  su - postgres -c "psql -v ON_ERROR_STOP=1 -d ${DB_NAME} -c 'CREATE EXTENSION IF NOT EXISTS ${ext}'" >/dev/null
done
info "Veritabanı '${DB_NAME}' hazır (yalnızca 127.0.0.1)."

# --------------------------------------------------------- uygulama kodu ve derleme
step "Uygulama kopyalanıyor, bağımlılıklar kuruluyor ve derleniyor (birkaç dakika sürer)"
rsync -a --delete \
  --exclude node_modules --exclude .next --exclude .git --exclude data \
  --exclude test-results --exclude playwright-report --exclude '.env*' \
  "$SRC_DIR"/ "$APP_DIR"/
chown -R "$APP_USER":"$APP_USER" "$APP_DIR"

run_app() { # uygulama kullanıcısı olarak, ortam değişkenleriyle
  su -s /bin/bash "$APP_USER" -c "cd '$APP_DIR' && set -a && . '$ENV_FILE' && set +a && $1"
}
# NODE_ENV=production iken npm geliştirme paketlerini atlar; derleme (Tailwind/PostCSS, TypeScript) ve worker (tsx) bunlara ihtiyaç duyar.
run_app "npm ci --include=dev --no-audit --no-fund"
run_app "npx prisma generate"
run_app "npm run build"
run_app "npx prisma migrate deploy"

step "Sistem verileri ve ilk yönetici"
if [ -z "$ADMIN_EMAIL" ]; then
  if [ -t 0 ]; then read -r -p "    İlk yönetici e-postası: " ADMIN_EMAIL; fi
fi
if [ -n "$ADMIN_EMAIL" ]; then
  GENERATED=0
  if [ -z "$ADMIN_PASSWORD" ]; then ADMIN_PASSWORD="$(random 48 16)Aa1"; GENERATED=1; fi
  if su -s /bin/bash "$APP_USER" -c "cd '$APP_DIR' && set -a && . '$ENV_FILE' && set +a && \
      BOOTSTRAP_ADMIN_EMAIL='$ADMIN_EMAIL' BOOTSTRAP_ADMIN_NAME='$ADMIN_NAME' BOOTSTRAP_ADMIN_PASSWORD='$ADMIN_PASSWORD' \
      npm run db:bootstrap"; then
    if [ "$GENERATED" -eq 1 ]; then
      info "Yönetici parolası (bir kez gösterilir, ilk girişte değiştirin): $ADMIN_PASSWORD"
    fi
  else
    warn "İlk yönetici oluşturulamadı (zaten var olabilir). Sistem verileri yine de yüklendi."
  fi
else
  run_app "npx tsx prisma/bootstrap-data.ts"
  warn "Yönetici oluşturulmadı. Sonra: cd $APP_DIR && sudo -u $APP_USER bash -c 'set -a; . $ENV_FILE; set +a; npm run db:bootstrap'"
fi

# ----------------------------------------------------------------------- TLS
step "TLS sertifikası"
if [ -n "$CERT_FILE" ]; then
  install -m 0640 -o "$APP_USER" -g "$APP_USER" "$CERT_FILE" "$CERT_DIR/server.crt"
  install -m 0640 -o "$APP_USER" -g "$APP_USER" "$KEY_FILE" "$CERT_DIR/server.key"
  info "Verilen sertifika kuruldu."
elif [ ! -f "$CERT_DIR/server.crt" ]; then
  # Yalnızca gerçek ad/IP: loopback SAN'ı yok. Geçerlilik en çok 397 gün.
  SAN="DNS:${HOST_NAME}"
  [[ "$HOST_NAME" =~ ^[0-9.]+$ ]] && SAN="IP:${HOST_NAME}"
  openssl req -x509 -newkey rsa:3072 -nodes -days 397 -sha256 \
    -keyout "$CERT_DIR/server.key" -out "$CERT_DIR/server.crt" \
    -subj "/CN=${HOST_NAME}" -addext "subjectAltName=${SAN}" 2>/dev/null
  chown "$APP_USER":"$APP_USER" "$CERT_DIR"/server.*; chmod 0640 "$CERT_DIR"/server.*
  warn "Kendinden imzalı sertifika üretildi; tarayıcılar uyarı gösterir. Yönetim > Ayarlar > SSL sertifikası'ndan (JKS) veya --cert/--key ile kurumsal sertifikayı yükleyin."
else
  info "Mevcut sertifika korunuyor."
fi
# Nginx (www-data) sertifikayı okuyabilmeli.
usermod -aG "$APP_USER" www-data 2>/dev/null || true

# -------------------------------------------------------------------- systemd
step "systemd birimleri"
cat > /etc/systemd/system/lms-web.service <<UNIT
[Unit]
Description=Egitim Platformu (web)
After=network.target postgresql.service
Requires=postgresql.service

[Service]
User=${APP_USER}
WorkingDirectory=${APP_DIR}
EnvironmentFile=${ENV_FILE}
ExecStart=/usr/bin/npx next start -p ${APP_PORT} -H 127.0.0.1
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
ProtectSystem=full
ReadWritePaths=${ENV_DIR}/certs ${DATA_DIR}
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
cat > /etc/systemd/system/lms-worker.service <<UNIT
[Unit]
Description=Egitim Platformu (worker: video, e-posta, dizin, hatirlatma)
After=network.target postgresql.service
Requires=postgresql.service

[Service]
User=${APP_USER}
WorkingDirectory=${APP_DIR}
EnvironmentFile=${ENV_FILE}
ExecStart=/usr/bin/npm run worker
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
ProtectSystem=full
ReadWritePaths=${ENV_DIR}/certs ${DATA_DIR}
PrivateTmp=true
# Dönüştürme CPU'yu doyurur; web isteklerini yavaşlatmasın.
Nice=10
# PrivateNetwork=yes KULLANILMAZ: aynı süreç veritabanına, SMTP'ye ve LDAP'a
# bağlanır. ffmpeg ağ erişimini uygulama katmanı kapatır (-protocol_whitelist).
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable lms-web lms-worker >/dev/null
systemctl restart lms-web lms-worker

# ---------------------------------------------------------------------- Nginx
if [ "$WITH_NGINX" -eq 1 ]; then
  step "Nginx"
  cat > /etc/nginx/sites-available/lms <<NGINX
# Adını bilmediğimiz Host başlığına (IP, başka bir DNS adı) uygulama cevap vermez; sabit adrese yönlendirilir
# (hedef yapılandırmadaki ad, istekteki Host başlığı yansıtılmaz).
server {
    server_tokens off;
    listen 80 default_server;
    server_name _;
    return 301 https://${HOST_NAME}\$request_uri;
}

server {
    server_tokens off;
    listen 443 ssl default_server;
    http2 on;
    server_name _;
    ssl_certificate     ${CERT_DIR}/server.crt;
    ssl_certificate_key ${CERT_DIR}/server.key;
    return 301 https://${HOST_NAME}\$request_uri;
}

server {
    server_tokens off;
    listen 80;
    server_name ${HOST_NAME};
    return 301 https://\$host\$request_uri;
}

server {
    server_tokens off;
    listen 443 ssl;
    http2 on;
    server_name ${HOST_NAME};

    ssl_certificate     ${CERT_DIR}/server.crt;
    ssl_certificate_key ${CERT_DIR}/server.key;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:SSL:10m;

    # Videolar 8 MB'lık parçalarla yüklenir; tek istek küçüktür.
    client_max_body_size 32m;
    proxy_request_buffering off;
    proxy_http_version 1.1;
    proxy_read_timeout 300s;
    proxy_send_timeout 300s;

    add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;
    add_header X-Content-Type-Options "nosniff" always;

    location /_next/static/ {
        proxy_pass http://127.0.0.1:${APP_PORT};
        proxy_set_header Host \$host;
        # Konumdaki add_header üsttekileri yok sayar: başlıklar burada tekrarlanır.
        add_header Cache-Control "public, max-age=31536000, immutable";
        add_header Strict-Transport-Security "max-age=63072000; includeSubDomains" always;
        add_header X-Content-Type-Options "nosniff" always;
    }

    location / {
        proxy_pass http://127.0.0.1:${APP_PORT};
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto https;
    }
}
NGINX
  rm -f /etc/nginx/sites-enabled/default
  ln -sf /etc/nginx/sites-available/lms /etc/nginx/sites-enabled/lms
  nginx -t
  systemctl enable nginx >/dev/null
  systemctl restart nginx

  # Yönetim > Ayarlar > SSL sertifikası'ndan yüklenen sertifika CERT_DIR'e yazılır, ama
  # Nginx dosyayı yalnızca başlarken/yeniden yüklenirken okur. Bu birim, klasörde bir değişiklik
  # olunca (yazma + yeniden adlandırma bittikten sonra) Nginx'i yeniden yükler. Docker kurulumundaki
  # nginx/watch-and-reload.sh'in karşılığıdır.
  cat > /etc/systemd/system/lms-cert-reload.service <<UNIT
[Unit]
Description=Sertifika degisince Nginx'i yeniden yukle

[Service]
Type=oneshot
# Sertifika ve anahtar art arda yazilir; ikisinin de yerine oturmasini bekle.
ExecStartPre=/bin/sleep 3
ExecStart=/bin/sh -c 'nginx -t && systemctl reload nginx'
UNIT
  cat > /etc/systemd/system/lms-cert-reload.path <<UNIT
[Unit]
Description=Sertifika klasorunu izle

[Path]
PathChanged=${CERT_DIR}

[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload
  systemctl enable --now lms-cert-reload.path >/dev/null
  if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
    ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
    info "ufw: 80 ve 443 açıldı."
  fi
fi

# ------------------------------------------------------------------ doğrulama
step "Doğrulama"
OK=0
for _ in $(seq 1 30); do
  if curl -fsk -o /dev/null "http://127.0.0.1:${APP_PORT}/login"; then OK=1; break; fi
  sleep 2
done
[ "$OK" -eq 1 ] || { journalctl -u lms-web -n 30 --no-pager || true; die "Uygulama 60 saniyede yanıt vermedi (yukarıdaki günlüğe bakın)."; }
systemctl is-active --quiet lms-worker || warn "lms-worker çalışmıyor: journalctl -u lms-worker -n 50"

cat <<DONE

${c_ok}Kurulum tamam.${c_off}
  Adres      : https://${HOST_NAME}
  Yapılandırma: ${ENV_FILE}
  Veri       : ${DATA_DIR}/storage   (videolar, sertifikalar; yedeğe alın)
  Günlükler  : journalctl -u lms-web -f   |   journalctl -u lms-worker -f
  Güncelleme : yeni kodla bu betiği yeniden çalıştırın (veriler korunur)

Sonraki adımlar: giriş yapın, Yönetim > Ayarlar'dan platform adı/logo/e-posta (SMTP)
ve Yönetim > Dizin'den AD/LDAP bağlantısını yapılandırın. Yedekleme için BACKUP_RESTORE.md.
DONE
