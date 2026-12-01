# API.md

REST, JSON, `/api/v1`. Başarılı yanıt: `{ "data": … }`. Hata: `{ "error": { "code", "message" } }`. Kodlar: 400 doğrulama, 401 kimlik yok, 403 yetki yok, 404, 409 çakışma/geçersiz durum, 422 iş kuralı, 429 oran sınırı.

**Kural:** İstek gövdesinde `userId`, `score`, `passed`, `completed` gibi alanlar kabul edilmez; Zod şeması bilinmeyen alanı reddeder (`.strict()`). Kimlik oturumdan gelir.

| Alan        | Uç nokta                                                                                                                              | Yetki                                             |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Auth        | `POST /auth/login`, `POST /auth/logout`, `GET /auth/methods`, `GET/POST /auth/saml/*`                                                 | herkes                                            |
| Ben         | `GET /me`, `GET /me/permissions`                                                                                                      | oturum                                            |
| Kullanıcı   | `GET/POST /users`, `PATCH /users/:id`, `POST /users/:id/deactivate`                                                                   | `user.view/edit`                                  |
| Rol/Grup    | `GET/POST /roles`, `PUT /roles/:id/permissions`, `PUT /users/:id/roles`, `PUT /groups/:id/roles`, `GET /groups`                       | `role.*`, `group.*`                               |
| Dizin       | `GET/PUT /directory/connection`, `POST /directory/test`, `POST /directory/sync?dryRun=`, `GET /directory/runs`                        | `directory.edit`                                  |
| Ayarlar     | `GET/PUT /settings/general`, `PUT /settings/logo`, `GET/POST /settings/tls`, `GET/PUT /settings/email`, `POST /settings/email/test`   | `settings.view/edit`                              |
| Kurs        | `GET/POST /courses`, `GET/PATCH/DELETE /courses/:id`, sürüm, bölüm, ders, sınav alt kaynakları                                        | `course.*` + sahiplik                             |
| Video       | `POST /uploads`, `PUT/HEAD /uploads/:id`, `POST /uploads/:id/complete`, `GET /videos/:id/playlist.m3u8`, `GET /videos/:id/segments/*` | `course.edit` / kayıtlı kullanıcı                 |
| Katalog     | `GET /catalog`, `GET /catalog/search?q=`                                                                                              | oturum                                            |
| Kayıt/Atama | `POST /courses/:id/enroll`, `POST /assignments`, `DELETE /assignments/:id`, `GET /me/assignments`                                     | oturum / `enrollment.assign`                      |
| İlerleme    | `POST /lessons/:id/progress` (yalnızca aralıklar), `GET /courses/:id/progress`                                                        | kayıtlı                                           |
| Sınav       | `POST /quizzes/:id/attempts` (aç), `POST /attempts/:id/submit` (yalnızca cevaplar)                                                    | kayıtlı                                           |
| Sertifika   | `GET /certificates/:id/pdf`, `GET /certificates/verify/:number`, `POST /certificates/:id/revoke`                                      | sahip / `certificate.view` / `certificate.revoke` |
| Rapor       | `GET /reports/{progress,course,assignments,certificates}?format=json\|csv`                                                            | `report.view` + kapsam                            |
| Denetim     | `GET /audit`, `GET /audit/verify`                                                                                                     | `audit.view`                                      |
