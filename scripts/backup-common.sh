#!/usr/bin/env bash
#
# backup.sh ve restore.sh için ortak işlevler (doğrudan çalıştırılmaz).
#
#  - Ortam dosyası ASLA `source` edilmez: yalnızca KEY=VALUE satırları okunur.
#  - Şifreleme: openssl AES-256-CBC (PBKDF2) + SHA256SUMS üzerinde HMAC-SHA256.
#    HMAC anahtarı, şifre anahtarından (/etc/lms/backup.key) ayrı türetilir;
#    geri yüklemede HMAC, herhangi bir şey çözülmeden ÖNCE doğrulanır
#    (şifreli-sonra-MAC: bozulmuş ya da değiştirilmiş yedek hiç çözülmez).
#  - Veritabanı parolası komut satırına girmez: PGPASSWORD ortam değişkeni.
#

enc() { openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass "file:$KEY_FILE"; }
dec() { openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass "file:$KEY_FILE"; }

# HMAC-SHA256 (hex) of stdin; the key never appears on a command line.
mac_stdin() {
  python3 -I -c '
import hashlib, hmac, sys
key = hashlib.sha256(b"lms-backup-mac-v1\0" + open(sys.argv[1], "rb").read()).digest()
print(hmac.new(key, sys.stdin.buffer.read(), hashlib.sha256).hexdigest())
' "$KEY_FILE"
}

# write_manifest <dir>: SHA256SUMS over every *.enc, plus its HMAC.
write_manifest() {
  ( cd "$1" && sha256sum ./*.enc > SHA256SUMS && mac_stdin < SHA256SUMS > SHA256SUMS.hmac )
}

# verify_manifest <dir>: HMAC first, then the checksums. Returns non-zero on any problem.
verify_manifest() {
  local dir="$1" want got
  [ -f "$dir/SHA256SUMS" ] && [ -f "$dir/SHA256SUMS.hmac" ] \
    || { echo "[doğrulama] $dir: SHA256SUMS/SHA256SUMS.hmac yok (eski veya değiştirilmiş yedek)." >&2; return 1; }
  want="$(tr -d '[:space:]' < "$dir/SHA256SUMS.hmac")"
  got="$(mac_stdin < "$dir/SHA256SUMS")"
  [ -n "$want" ] && [ "$want" = "$got" ] \
    || { echo "[doğrulama] $dir: HMAC uyuşmuyor; yedek değiştirilmiş ya da anahtar yanlış." >&2; return 1; }
  ( cd "$dir" && sha256sum --strict -c SHA256SUMS >/dev/null ) \
    || { echo "[doğrulama] $dir: sağlama toplamı uyuşmuyor." >&2; return 1; }
}

# env_value <file> <KEY>: the value of the first KEY=... line, without surrounding double quotes.
env_value() {
  local line
  line="$(grep -m1 "^$2=" "$1" || true)"
  line="${line#"$2"=}"
  line="${line#\"}"; line="${line%\"}"
  printf '%s' "$line"
}

# env_file_is_safe <file>: every line is blank, a comment, or KEY=VALUE where VALUE is
# either "double quoted without $ ` \" or an unquoted run of safe characters. Such a file
# means the same thing to bash, to systemd's EnvironmentFile and to any parser.
env_file_is_safe() {
  local n=0 line
  while IFS= read -r line || [ -n "$line" ]; do
    n=$((n + 1))
    case "$line" in ''|'#'*) continue ;; esac
    if [[ "$line" =~ ^[A-Z][A-Z0-9_]*=(\"[^\"\$\`\\]*\"|[A-Za-z0-9_@%+=:/.,?~-]*)$ ]]; then continue; fi
    echo "[doğrulama] ortam dosyası: $n. satır beklenen biçimde değil (içerik güvenlik için yazdırılmıyor)." >&2
    return 1
  done < "$1"
}

# load_db_env <DATABASE_URL>: exports PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE.
load_db_env() {
  local url="$1" re='^postgres(ql)?://([^:@/]+):([^@]*)@([^:/?]+)(:([0-9]+))?/([^?]+)'
  [[ "$url" =~ $re ]] || { echo "DATABASE_URL anlaşılamadı." >&2; return 1; }
  PGUSER="${BASH_REMATCH[2]}"
  PGPASSWORD="$(printf '%b' "${BASH_REMATCH[3]//%/\\x}")"   # URL-decode
  PGHOST="${BASH_REMATCH[4]}"
  PGPORT="${BASH_REMATCH[6]:-5432}"
  PGDATABASE="${BASH_REMATCH[7]}"
  export PGUSER PGPASSWORD PGHOST PGPORT PGDATABASE
}

# warn when the running script could be replaced by the application user (INF-6).
check_script_ownership() {
  local dir="$1" f
  for f in "$dir"/backup.sh "$dir"/restore.sh "$dir"/backup-common.sh; do
    [ -e "$f" ] || continue
    if [ "$(stat -c %u "$f")" != 0 ] || [ -n "$(find "$f" -perm /022 2>/dev/null)" ]; then
      echo "[uyarı] $f root'a ait değil ya da başkaları tarafından yazılabilir; kök olarak çalıştırmayın. Kurulumun yerleştirdiği /usr/local/sbin/lms-backup ve lms-restore komutlarını kullanın." >&2
      return 0
    fi
  done
}
