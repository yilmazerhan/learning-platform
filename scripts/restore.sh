#!/usr/bin/env bash
#
# Şifreli yedekten geri yükleme (boş veya mevcut sunucuya).
#
#   sudo lms-restore /var/backups/lms/20261201-030000 [--with-env]
#
# Önce install-ubuntu.sh ile boş bir kurulum yapın (veritabanı ve kullanıcılar oluşsun),
# yedek anahtarını /etc/lms/backup.key olarak koyun, sonra bu betiği çalıştırın.
# Hiçbir şey çözülmeden ÖNCE kullanılacak her klasörün HMAC'i ve sağlama toplamları doğrulanır;
# biri tutmazsa betik hiçbir şeye dokunmadan durur.
# Depo için, seçilen yedekten önceki EN YENİ tam yedek ve ondan sonraki artımlılar zaman
# sırasıyla uygulanır (yalnızca verilen klasördekiler değil). tar, uygulama kullanıcısıyla çalışır.
# --with-env: gizli anahtarları (SESSION_SECRET, SECRETS_KEY...) yedekten de geri yükler;
# veritabanındaki SMTP/LDAP parolaları yalnızca eski SECRETS_KEY ile çözülür. Ortam dosyası
# çalıştırılmaz; her satırı KEY=VALUE biçiminde olmalı, aksi halde geri yükleme durur.
#
set -Eeuo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
# shellcheck source=scripts/backup-common.sh
. "$SCRIPT_DIR/backup-common.sh"

ENV_FILE="${ENV_FILE:-/etc/lms/lms.env}"
KEY_FILE="${KEY_FILE:-/etc/lms/backup.key}"
APP_DIR="${APP_DIR:-/opt/lms}"
APP_USER="${APP_USER:-lms}"
log() { echo "[geri yükleme] $*"; }
die() { echo "[geri yükleme] HATA: $*" >&2; exit 1; }

SRC="${1:-}"; shift || true
WITH_ENV=0
for a in "$@"; do [ "$a" = "--with-env" ] && WITH_ENV=1; done
[ -d "$SRC" ] || die "Kullanım: restore.sh <yedek klasörü> [--with-env]"
SRC="$(cd "$SRC" && pwd)"
[ "$(id -u)" -eq 0 ] || die "Kök yetkisi gerekir."
[ -r "$KEY_FILE" ] || die "$KEY_FILE yok: yedeğin şifre anahtarını oraya koyun."
check_script_ownership "$SCRIPT_DIR"

# --- 1. Çözmeden önce her şeyi doğrula -------------------------------------
log "Doğrulama (HMAC ve bütünlük)"
PARENT="$(dirname "$SRC")"
SRC_NAME="$(basename "$SRC")"
CHAIN=()
for d in $(find "$PARENT" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*-[0-9]*' | sort); do
  b="$(basename "$d")"
  [[ "$b" > "$SRC_NAME" ]] && continue          # seçilen yedekten sonrakileri uygulama
  if [ -f "$d/storage-full.tar.enc" ]; then CHAIN=("$d"); continue; fi   # daha yeni bir tam yedek zinciri sıfırlar
  if compgen -G "$d/storage-incr-*.tar.enc" >/dev/null; then CHAIN+=("$d"); fi
done
verify_manifest "$SRC" || die "Seçilen yedek doğrulanamadı; hiçbir şey değiştirilmedi."
for d in "${CHAIN[@]}"; do
  verify_manifest "$d" || die "$d doğrulanamadı; hiçbir şey değiştirilmedi."
done
[ "${#CHAIN[@]}" -gt 0 ] && [ -f "${CHAIN[0]}/storage-full.tar.enc" ] || die "Seçilen yedekten önce bir tam depo yedeği (storage-full) bulunamadı."

# --- 2. Ortam ---------------------------------------------------------------
if [ "$WITH_ENV" -eq 1 ]; then
  log "Yapılandırma geri yükleniyor (mevcut dosya $ENV_FILE.onceki olarak saklanır)"
  TMP_ENV="$(mktemp)"
  trap 'rm -f "$TMP_ENV"' EXIT
  dec < "$SRC/env.enc" > "$TMP_ENV"
  env_file_is_safe "$TMP_ENV" || die "Yedekteki ortam dosyası güvenli biçimde değil; geri yükleme durduruldu."
  [ -f "$ENV_FILE" ] && cp -p "$ENV_FILE" "$ENV_FILE.onceki"
  install -m 0640 -o root -g "$APP_USER" "$TMP_ENV" "$ENV_FILE"
fi
[ -r "$ENV_FILE" ] || die "$ENV_FILE okunamadı."
DATABASE_URL="$(env_value "$ENV_FILE" DATABASE_URL)"
STORAGE_PATH="$(env_value "$ENV_FILE" STORAGE_PATH)"
: "${DATABASE_URL:?}" "${STORAGE_PATH:?}"
[[ "$STORAGE_PATH" =~ ^/[A-Za-z0-9._/-]+$ ]] || die "STORAGE_PATH mutlak ve basit bir yol olmalı."
load_db_env "$DATABASE_URL"

log "Uygulama durduruluyor"
systemctl stop lms-web lms-worker 2>/dev/null || true

log "Veritabanı geri yükleniyor"
dec < "$SRC/db.dump.enc" | pg_restore --clean --if-exists --no-owner -d "$PGDATABASE"

log "Depo geri yükleniyor"
install -d -m 0750 -o "$APP_USER" -g "$(id -gn "$APP_USER")" "$STORAGE_PATH"
for d in "${CHAIN[@]}"; do
  for f in "$d"/storage-full.tar.enc "$d"/storage-incr-*.tar.enc; do
    [ -f "$f" ] || continue
    log "  $(basename "$d")/$(basename "$f")"
    # Uygulama kullanıcısıyla ve sahiplik uygulanmadan: depo dışına yazamaz.
    dec < "$f" | su -s /bin/bash "$APP_USER" -c "tar --listed-incremental=/dev/null --no-same-owner -C '$STORAGE_PATH' -xf -"
  done
done

log "Zincir doğrulaması ve başlatma"
systemctl start lms-web lms-worker 2>/dev/null || true
if [ -d "$APP_DIR/node_modules" ]; then
  su -s /bin/bash "$APP_USER" -c "cd '$APP_DIR' && set -a && . '$ENV_FILE' && set +a && npm run --silent audit:verify" || log "UYARI: denetim zinciri doğrulanamadı; incelenmeli."
fi
log "Tamam. Giriş yapıp bir kurs açın, bir video oynatın ve sertifika indirmeyi deneyin."
