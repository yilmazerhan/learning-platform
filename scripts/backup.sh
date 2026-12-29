#!/usr/bin/env bash
#
# Şifreli ve doğrulanabilir yedek: PostgreSQL dökümü + video/sertifika deposu (artımlı).
#
#   sudo lms-backup                     # /var/backups/lms altına (kurulum bu komutu ve günlük zamanlayıcıyı kurar)
#   sudo BACKUP_DIR=/mnt/yedek lms-backup
#
# Çıktı (her çalıştırma için bir klasör):  <BACKUP_DIR>/<zaman>/
#   db.dump.enc           pg_dump -Fc, AES-256 ile şifreli
#   storage-full.tar.enc  veya  storage-incr-<n>.tar.enc   (depo; FULL_EVERY_DAYS günde bir tam, aradakiler artımlı)
#   env.enc               /etc/lms/lms.env (gizli anahtarlar; geri yükleme için gerekli)
#   SHA256SUMS, SHA256SUMS.hmac   (HMAC-SHA256: geri yükleme çözmeden önce doğrular)
# Şifre/HMAC anahtarı: /etc/lms/backup.key (kurulum üretir). Anahtarı yedeklerden AYRI bir yerde saklayın;
# kaybederseniz yedekler açılamaz.
#
set -Eeuo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
# shellcheck source=scripts/backup-common.sh
. "$SCRIPT_DIR/backup-common.sh"

ENV_FILE="${ENV_FILE:-/etc/lms/lms.env}"
KEY_FILE="${KEY_FILE:-/etc/lms/backup.key}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/lms}"
APP_DIR="${APP_DIR:-/opt/lms}"
APP_USER="${APP_USER:-lms}"
KEEP_DAYS="${KEEP_DAYS:-30}"
FULL_EVERY_DAYS="${FULL_EVERY_DAYS:-30}"

log() { echo "[yedek] $*"; }
die() { echo "[yedek] HATA: $*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || die "Kök yetkisi gerekir."
[[ "$KEEP_DAYS" =~ ^[0-9]+$ && "$FULL_EVERY_DAYS" =~ ^[0-9]+$ ]] || die "KEEP_DAYS ve FULL_EVERY_DAYS sayı olmalı."
[ -r "$ENV_FILE" ] || die "$ENV_FILE okunamadı."
[ -r "$KEY_FILE" ] || die "$KEY_FILE yok (kurulum betiği üretir)."
check_script_ownership "$SCRIPT_DIR"

# Ortam dosyası okunur, çalıştırılmaz.
DATABASE_URL="$(env_value "$ENV_FILE" DATABASE_URL)"
STORAGE_PATH="$(env_value "$ENV_FILE" STORAGE_PATH)"
: "${DATABASE_URL:?}" "${STORAGE_PATH:?}"
[[ "$STORAGE_PATH" =~ ^/[A-Za-z0-9._/-]+$ ]] || die "STORAGE_PATH mutlak ve basit bir yol olmalı."
load_db_env "$DATABASE_URL"

STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="$BACKUP_DIR/$STAMP"
SNAP="$BACKUP_DIR/storage.snar"
LAST_FULL="$BACKUP_DIR/last-full"
install -d -m 0700 "$BACKUP_DIR" "$OUT"

log "Veritabanı dökülüyor"
pg_dump -Fc --no-owner | enc > "$OUT/db.dump.enc"

log "Depo yedekleniyor ($STORAGE_PATH)"
# Tam yedek: ilk çalıştırmada, anlık görüntü dosyası yoksa veya son tam yedek FULL_EVERY_DAYS'ten eskiyse.
# (Kararı anlık görüntü dosyasının mtime'ından vermeyin: tar her çalışmada onu günceller.)
if [ ! -f "$SNAP" ] || [ ! -f "$LAST_FULL" ] || [ -n "$(find "$LAST_FULL" -mmin +$((FULL_EVERY_DAYS * 1440)) 2>/dev/null)" ]; then
  FULL=1
  NAME="storage-full.tar.enc"
  : > "$SNAP.new"
else
  FULL=0
  N=$(( $(find "$BACKUP_DIR" -name 'storage-incr-*.tar.enc' | wc -l) + 1 ))
  NAME="storage-incr-$N.tar.enc"
  cp -p "$SNAP" "$SNAP.new"
fi
# Geçici yükleme dosyaları yedeğe girmez. Anlık görüntü yalnızca tar başarılıysa ilerler.
tar --listed-incremental="$SNAP.new" --exclude='./tmp' -C "$STORAGE_PATH" -cf - . | enc > "$OUT/$NAME"
mv -f "$SNAP.new" "$SNAP"
[ "$FULL" -eq 1 ] && touch "$LAST_FULL"

log "Yapılandırma ve gizli anahtarlar"
enc < "$ENV_FILE" > "$OUT/env.enc"

write_manifest "$OUT"

# Denetim zinciri başı: dışarıda saklanması için (SECURITY.md). npm, uygulama kullanıcısıyla çalışır, kökle değil.
if [ -d "$APP_DIR/node_modules" ] && id "$APP_USER" >/dev/null 2>&1; then
  su -s /bin/bash "$APP_USER" -c "cd '$APP_DIR' && set -a && . '$ENV_FILE' && set +a && npm run --silent audit:verify" 2>/dev/null | tail -1 > "$OUT/audit-head.txt" || true
fi

# Yönetim panosundaki "son yedek" göstergesi.
psql -qc "INSERT INTO \"SystemSetting\" (key, value, type, category, \"updatedAt\") VALUES ('system.backup.lastRunAt', now()::text, 'STRING', 'backup', now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, \"updatedAt\" = now()" || log "UYARI: son yedek zamanı yazılamadı."

# Zincire duyarlı saklama: KEEP_DAYS'ten eski OLAN EN YENİ tam yedek ve sonrası tutulur; yalnızca ondan
# önceki klasörler silinir. Böylece geri yüklenebilir bir tam yedek zinciri her zaman kalır.
CUTOFF="$(date -d "-$KEEP_DAYS days" +%Y%m%d-%H%M%S)"
KEEP_FROM=""
for d in $(find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*-[0-9]*' | sort); do
  b="$(basename "$d")"
  if [ -f "$d/storage-full.tar.enc" ] && [[ "$b" < "$CUTOFF" ]]; then KEEP_FROM="$b"; fi
done
if [ -n "$KEEP_FROM" ]; then
  for d in $(find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*-[0-9]*' | sort); do
    b="$(basename "$d")"
    [[ "$b" < "$KEEP_FROM" ]] && rm -rf -- "$d"
  done
fi

log "Tamam: $OUT ($(du -sh "$OUT" | cut -f1))"
