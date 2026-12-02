#!/usr/bin/env bash
#
# Şifreli yedekten geri yükleme (boş veya mevcut sunucuya).
#
#   sudo bash scripts/restore.sh /var/backups/lms/20261201-030000 [--with-env]
#
# Önce install-ubuntu.sh ile boş bir kurulum yapın (veritabanı ve kullanıcılar oluşsun),
# yedek anahtarını /etc/lms/backup.key olarak koyun, sonra bu betiği çalıştırın.
# Depo için, yedek klasörünün bulunduğu üst dizindeki TÜM storage-full/incr dosyaları
# zaman sırasıyla uygulanır (yalnızca verilen klasördekiler değil).
# --with-env: gizli anahtarları (SESSION_SECRET, SECRETS_KEY...) yedekten de geri yükler;
# veritabanındaki SMTP/LDAP parolaları yalnızca eski SECRETS_KEY ile çözülür.
#
set -Eeuo pipefail

ENV_FILE="${ENV_FILE:-/etc/lms/lms.env}"
KEY_FILE="${KEY_FILE:-/etc/lms/backup.key}"
log() { echo "[geri yükleme] $*"; }
die() { echo "[geri yükleme] HATA: $*" >&2; exit 1; }

SRC="${1:-}"; shift || true
WITH_ENV=0
for a in "$@"; do [ "$a" = "--with-env" ] && WITH_ENV=1; done
[ -d "$SRC" ] || die "Kullanım: restore.sh <yedek klasörü> [--with-env]"
[ "$(id -u)" -eq 0 ] || die "Kök yetkisi gerekir."
[ -r "$KEY_FILE" ] || die "$KEY_FILE yok: yedeğin şifre anahtarını oraya koyun."
dec() { openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass "file:$KEY_FILE"; }

log "Bütünlük denetimi"
( cd "$SRC" && sha256sum -c SHA256SUMS )

if [ "$WITH_ENV" -eq 1 ]; then
  log "Yapılandırma geri yükleniyor (mevcut dosya $ENV_FILE.önce olarak saklanır)"
  [ -f "$ENV_FILE" ] && cp -p "$ENV_FILE" "$ENV_FILE.önce"
  dec < "$SRC/env.enc" > "$ENV_FILE"; chmod 0640 "$ENV_FILE"; chown root:lms "$ENV_FILE" 2>/dev/null || true
fi
set -a; . "$ENV_FILE"; set +a
PGURL="${DATABASE_URL%%\?*}"

log "Uygulama durduruluyor"
systemctl stop lms-web lms-worker 2>/dev/null || true

log "Veritabanı geri yükleniyor"
dec < "$SRC/db.dump.enc" | pg_restore --clean --if-exists --no-owner -d "$PGURL"

log "Depo geri yükleniyor"
PARENT="$(dirname "$SRC")"
install -d -o lms -g lms "$STORAGE_PATH"
# Tam yedek en eskisi olmalı; artımlılar onu izler. Klasör adları zaman sırasındadır.
for d in $(ls -1d "$PARENT"/*/ | sort); do
  for f in "$d"storage-full.tar.enc "$d"storage-incr-*.tar.enc; do
    [ -f "$f" ] || continue
    [ "$d" \> "$SRC/" ] && continue    # seçilen yedekten sonrakileri uygulama
    log "  $(basename "$d")/$(basename "$f")"
    dec < "$f" | tar --listed-incremental=/dev/null -C "$STORAGE_PATH" -xf -
  done
done
chown -R lms:lms "$STORAGE_PATH"

log "Zincir doğrulaması ve başlatma"
systemctl start lms-web lms-worker 2>/dev/null || true
if [ -d /opt/lms/node_modules ]; then
  ( cd /opt/lms && su -s /bin/bash lms -c "set -a; . $ENV_FILE; set +a; npm run --silent audit:verify" ) || log "UYARI: denetim zinciri doğrulanamadı; incelenmeli."
fi
log "Tamam. Giriş yapıp bir kurs açın, bir video oynatın ve sertifika indirmeyi deneyin."
