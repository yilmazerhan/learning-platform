# AUTHENTICATION.md

## Giriş yöntemleri

| Yöntem          | Kim                             | Parola nerede                                |
| --------------- | ------------------------------- | -------------------------------------------- |
| Yerel           | `source=LOCAL` kullanıcılar     | Argon2id hash, veritabanında                 |
| LDAP bind       | `source=DIRECTORY` kullanıcılar | Saklanmaz; LMS'ten geçip dizine doğrulatılır |
| SAML (Entra ID) | `source=DIRECTORY` kullanıcılar | LMS'e hiç gelmez                             |

Her yöntem `AuthMethodSetting` ile açılıp kapanır. Kapalı yöntemle giriş girişimi 403 döner, kullanıcıya genel hata gösterilir. Giriş sayfası yalnızca açık yöntemleri gösterir. Yerel kullanıcı yalnızca yerel yöntemle girer.

## Oturum

Rastgele 32 bayt jeton, veritabanında SHA-256 özeti. Çerez: `HttpOnly; Secure; SameSite=Lax`. Mutlak ömür ve boşta kalma süresi yapılandırılır. Kullanıcı pasifleşince tüm oturumları silinir.

## Kilitleme

Yerel: N başarısız denemede süreli kilit. LDAP bind: LMS eşiği dizinin eşiğinden **düşük** tutulur; böylece LMS'e yapılan hatalı denemeler dizin hesabını kilitlemez. Kilit durumu kullanıcı bazında tutulur; hata mesajı hesabın var olup olmadığını sızdırmaz.

## LDAP bind akışı

1. Servis hesabıyla kullanıcı adı (RFC 4515 ile kaçışlanmış) üzerinden `userFilter` ile kullanıcı DN'si bulunur; tek sonuç değilse ve bulunan nesnenin kalıcı kimliği LMS'in bildiğiyle aynı değilse ret (yeniden kullanılan kullanıcı adına karşı).
2. Kullanıcının kendi DN'si ve parolasıyla LDAPS üzerinden bind denenir. Boş parola reddedilir (anonim bind tuzağı).
3. Başarılıysa kullanıcı `externalId` ile eşleşir, `ACTIVE` değilse ret. Parola hiçbir yerde saklanmaz veya loglanmaz.

## SAML

`@node-saml/node-saml`. RelayState doğrulaması, imza kontrolü, tekrar oynatma koruması, süre kontrolü. Kullanıcı eşleşme anahtarı yapılandırılır (NameID, e-posta veya özel talep) ve `externalId` veya `email` ile aranır; dizinde karşılığı olmayan kullanıcı otomatik oluşturulmaz.

## Yetkilendirme

`authorize(user, permission, resource?)` tek giriş noktasıdır. Geçerli izin = doğrudan roller ∪ üyesi olunan grupların rolleri. Kaynak kuralları üstüne gelir: eğitmen yalnızca sahibi/ortak eğitmeni olduğu kursu düzenler ve raporlarını görür. Sunucu her istekte hesaplar; arayüz menüyü aynı fonksiyonun sonucuyla şekillendirir ama bu güvenlik kontrolü sayılmaz.

## Parola politikası

Uzunluk ≥ 12, yaygın parola listesi kontrolü, süreli yenileme **yok** (NIST SP 800-63B-4). Ele geçirilme belirtisinde zorunlu değişim.

## Dizin erişilemezse

Dizin ulaşılamazsa giriş 503 `LOGIN_UNAVAILABLE` döner ve başarısız deneme olarak **sayılmaz**: parola hakkında bir şey bilinmiyor.

## SAML ve dizin kullanıcısı

Dizinden gelen bir kullanıcı SAML ile de girebilir. Profil dizine ait olduğu için SAML yalnızca kendi kimliğini (`externalIdentityId`) kaydeder, ad veya unvanı değiştirmez.
