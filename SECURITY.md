# SECURITY.md

| Tehdit                                                          | Kontrol                                                                                                       | Test                                  |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| Başkası adına izleme/sınav kaydı (IDOR, sahte `userId`/`score`) | Kimlik oturumdan; Zod `.strict()`; puan sunucuda                                                              | entegrasyon: sahte alanlar reddedilir |
| Dikey yetki aşımı                                               | Her route `authorize()`; arayüz kontrolü güvenlik sayılmaz                                                    | Katılımcı → yönetim uçları 403        |
| Yatay yetki aşımı (başkasının kursu/sertifikası/raporu)         | Kaynak kuralları: sahiplik, kayıt                                                                             | IDOR testleri                         |
| Sınav cevabı sızıntısı                                          | Deneme bitmeden `isCorrect` hiçbir yanıtta yok                                                                | yanıt şeması testi                    |
| Süre/hız hilesi                                                 | Aralık birleştirme, gerçek süre × azami hız                                                                   | birim testleri                        |
| Yetkisiz video erişimi                                          | Her playlist/bölüt isteği oturum + kayıt kontrolü                                                             | oturumsuz istek 401                   |
| Kaba kuvvet                                                     | Hesap kilidi, IP oran sınırı; LMS eşiği dizinden düşük                                                        | kilit testi                           |
| LDAP enjeksiyonu                                                | Filtre değerleri RFC 4515 ile kaçışlanır; boş parola reddedilir                                               | birim testleri                        |
| SAML sahteciliği                                                | İmza, RelayState, tekrar oynatma, süre kontrolü                                                               | fixture testleri                      |
| Zararlı yükleme                                                 | Uzantı + magic-byte; SVG reddi; logo Sharp ile yeniden kodlanır; video `ffprobe`; boyut sınırı akış sırasında | hazırlanmış dosyalar                  |
| Yol aşımı (storage)                                             | Opak anahtar, normalize yol kontrolü                                                                          | birim testi                           |
| XSS                                                             | React kaçışlaması; Tiptap çıktısı temizlenir; CSP, nonce                                                      | e2e                                   |
| CSRF                                                            | SameSite=Lax + `Origin` kontrolü, JSON-only                                                                   | entegrasyon                           |
| CSV formül enjeksiyonu                                          | `= + - @` önekleri kaçışlanır                                                                                 | birim testi                           |
| Sır sızıntısı                                                   | AES-256-GCM; API/log'da yok; Pino redaksiyon listesi                                                          | log/yanıt taraması                    |
| Denetim kaydı kurcalama                                         | INSERT-only rol, hash zinciri, `audit/verify`                                                                 | zincir testi                          |
| Sertifika sahteciliği                                           | Rastgele numara + doğrulama sayfası + iptal                                                                   | doğrulama testi                       |
| Zorunlu LDAP kısıtları                                          | LDAPS/StartTLS, DC imzalama + kanal bağlama kabul testi                                                       | kabul testi                           |

## Başlıklar

CSP (`default-src 'self'`, dış kaynak yok), `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, HSTS (Nginx).

## Bilinen sınırlar

Ekran kaydı engellenemez; filigran caydırıcıdır. LDAP bind, Entra çok faktörlü doğrulamasını atlar; ayrı ayarla açılır.
