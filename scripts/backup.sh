#!/usr/bin/env bash
#
# Şifreli yedek: PostgreSQL dökümü + video/sertifika deposu (artımlı).
#
#   sudo bash scripts/backup.sh            # /var/backups/lms altına
#   BACKUP_DIR=/mnt/yedek sudo -E bash scripts/backup.sh
#
# Çıktı (her çalıştırma için bir klasör):  <BACKUP_DIR>/<zaman>/
#   db.dump.enc         pg_dump -Fc, AES-256 ile şifreli
#   storage-full.tar.enc  veya  storage-incr-<n>.tar.enc   (depo; ayda bir tam, aradakiler artımlı)
#   env.enc             /etc/lms/lms.env (gizli anahtarlar; geri yükleme için gerekli)
#   SHA256SUMS
# Şifre anahtarı: /etc/lms/backup.key (kurulumda üretilir). Anahtarı yedeklerden AYRI bir yerde saklayın;
# kaybederseniz yedekler açılamaz.
#
set -Eeuo pipefail

ENV_FILE="${ENV_FILE:-/etc/lms/lms.env}"
KEY_FILE="${KEY_FILE:-/etc/lms/backup.key}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/lms}"
KEEP_DAYS="${KEEP_DAYS:-30}"
FULL_EVERY_DAYS="${FULL_EVERY_DAYS:-30}"

log() { echo "[yedek] $*"; }
die() { echo "[yedek] HATA: $*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || die "Kök yetkisi gerekir."
[ -r "$ENV_FILE" ] || die "$ENV_FILE okunamadı."
[ -r "$KEY_FILE" ] || die "$KEY_FILE yok (kurulum betiği üretir)."

set -a; . "$ENV_FILE"; set +a
: "${DATABASE_URL:?}" "${STORAGE_PATH:?}"
PGURL="${DATABASE_URL%%\?*}"          # pg_dump '?schema=' parametresini tanımaz
enc() { openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass "file:$KEY_FILE"; }

STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="$BACKUP_DIR/$STAMP"
SNAP="$BACKUP_DIR/storage.snar"
install -d -m 0700 "$OUT"
umask 077

log "Veritabanı dökülüyor"
pg_dump -Fc --no-owner "$PGURL" | enc > "$OUT/db.dump.enc"

log "Depo yedekleniyor ($STORAGE_PATH)"
# Anlık görüntü dosyası yoksa veya FULL_EVERY_DAYS'ten eskiyse tam yedek, değilse artımlı.
if [ ! -f "$SNAP" ] || [ -n "$(find "$SNAP" -mtime +"$FULL_EVERY_DAYS" 2>/dev/null)" ]; then
  rm -f "$SNAP"
  NAME="storage-full.tar.enc"
else
  N=$(( $(find "$BACKUP_DIR" -name 'storage-incr-*.tar.enc' | wc -l) + 1 ))
  NAME="storage-incr-$N.tar.enc"
fi
# Geçici yükleme dosyaları yedeğe girmez.
tar --listed-incremental="$SNAP" --exclude='./tmp' -C "$STORAGE_PATH" -cf - . | enc > "$OUT/$NAME"

log "Yapılandırma ve gizli anahtarlar"
enc < "$ENV_FILE" > "$OUT/env.enc"

( cd "$OUT" && sha256sum ./*.enc > SHA256SUMS )

# Denetim zinciri başı: dışarıda saklanması için (SECURITY.md).
if [ -d "$(dirname "$0")/../node_modules" ]; then
  ( cd "$(dirname "$0")/.." && npm run --silent audit:verify 2>/dev/null | tail -1 > "$OUT/audit-head.txt" ) || true
fi

# Yönetim panosundaki "son yedek" göstergesi.
psql "$PGURL" -qc "INSERT INTO \"SystemSetting\" (key, value, type, category, \"updatedAt\") VALUES ('system.backup.lastRunAt', now()::text, 'STRING', 'backup', now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, \"updatedAt\" = now()" || log "UYARI: son yedek zamanı yazılamadı."

# Eski yedekleri sil (tam yedeğin zinciri bozulmasın diye yalnızca KEEP_DAYS'ten eski klasörler).
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -mtime +"$KEEP_DAYS" -exec rm -rf {} +

log "Tamam: $OUT ($(du -sh "$OUT" | cut -f1))"
