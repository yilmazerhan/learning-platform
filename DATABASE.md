# DATABASE.md

> **Uygulanan şema `prisma/schema.prisma`'dır.** Bu belge hedef modeli anlatır; F2 sonunda şemada olanlar: kimlik ve yetki (`User`, `Session`, `Role`, `Permission`, `RolePermission`, `UserRole`, `Group`, `UserGroup`, `GroupRole`, `Department`; `User.source/externalId/username/managerId`, `Group.source/externalId`), `Category`, `Course`, `CourseInstructor`, `CourseVersion`, `CourseVisibilityRule`, `Section`, `Lesson`, parola sıfırlama, giriş denemeleri, SAML tekrar koruması, `SystemSetting`, `SmtpSettings`, `BrandAsset`, `AuthMethodSetting`, `DirectoryConnection`, `DirectorySyncRun`, bildirim, e-posta, iş kuyruğu, `RetentionPolicy/Run`, `AuditLog`. Geri kalanı ilgili fazda eklenir.

PostgreSQL 16, Prisma. Her şema değişikliği için migration; uygulanmış migration düzenlenmez. Zaman damgaları `timestamptz`, kimlikler UUID (`gen_random_uuid()`). Eklentiler: `citext`, `unaccent`, `pg_trgm`.

## Varlıklar

**Kimlik ve yetki**

- `User` — id, email (citext, benzersiz), username, displayName, firstName, lastName, jobTitle, departmentName, managerExternalId, `source` (LOCAL|DIRECTORY), externalId, `status` (ACTIVE|INACTIVE), passwordHash, failedLoginCount, lockedUntil, lastLoginAt, deactivatedAt
- `Session` — tokenHash (benzersiz), userId, expiresAt, lastSeenAt, ip, userAgent
- `Role` — key, name, isSystem
- `Permission` — key (`course.view`…), category
- `RolePermission` — roleId, permissionId
- `UserRole` — userId, roleId, grantedById
- `Group` — name, `source` (DIRECTORY), externalId, isActive
- `GroupMember` — groupId, userId
- `GroupRole` — groupId, roleId
- `AuthMethodSetting` — method (SAML|LDAP|LOCAL), enabled
- `DirectoryConnection` — type (AD|LDAP), url, startTls, bindDn, bindPasswordEnc, userBase, userFilter, groupBase, groupFilter, attributeMap (jsonb), syncCron, lastSyncAt
- `DirectorySyncRun` — startedAt, finishedAt, dryRun, status, summary (jsonb)

**Ayarlar**

- `SystemSetting` — key, value (jsonb), updatedById
- `SmtpSettings` — tek satır: host, port, security, username, passwordEnc, fromAddress, replyTo, enabled
- `BrandAsset` — kind (LOGO, FAVICON: sekme simgesi (64×64 PNG ya da olduğu gibi saklanan .ico), CERTIFICATE_TEMPLATE: sertifikanın arkasına çizilen tek sayfalık PDF), storageKey, mime, width, height, sha256

**İçerik**

- `Category`
- `Course` — id, ownerId, categoryId, status (ACTIVE|ARCHIVED), currentVersionId (düzenlenen), publishedVersionId (katılımcıların gördüğü)
- `CourseInstructor` — courseId, userId
- `CourseVersion` — courseId, number, submittedById/At, reviewedById/At, reviewNote, status (DRAFT|IN_REVIEW|CHANGES_REQUESTED|APPROVED|PUBLISHED|ARCHIVED), title, description, passRate, visibility, publishedAt
- `CourseVisibility` — versionId, kind (ALL|GROUP|USER), targetId
- `Section` — versionId, position, title
- `Lesson` — sectionId, `lessonKey` (sürümler arası sabit), position, kind (VIDEO), title, description, videoId
- `Video` — uploaderId, status (UPLOADED|PROCESSING|READY|FAILED), originalName/originalKey/originalBytes, durationSec, width, height, renditions, hlsPrefix, posterKey, progressPercent, error
- `Subtitle` — videoId, language, label; benzersiz (videoId, language)
- `UploadSession` — userId, lessonId, sizeBytes, receivedBytes, status (OPEN|COMPLETE|ABORTED), videoId, expiresAt
- `Quiz` — sectionId (benzersiz), passRate (boşsa kursunki), maxAttempts (boşsa sistem varsayılanı, `quiz.defaultMaxAttempts`), shuffleQuestions, shuffleChoices
- `Question` — quizId, questionKey (sürümler arası sabit), position, kind (SINGLE|MULTI|TRUE_FALSE), text
- `Choice` — questionId, position, text, isCorrect

**Öğrenme**

- `Enrollment` — userId, courseId, versionId, source (SELF|ASSIGNED), assignedById, dueAt, status (ACTIVE|COMPLETED|CANCELLED), completedAt; benzersiz (userId, courseId) etkin kayıt için
- `EnrollmentReminder` — enrollmentId, kind (FIRST|FINAL|OVERDUE; gün sayıları `REMINDER_FIRST_DAYS`/`REMINDER_FINAL_DAYS`), sentAt; benzersiz (enrollmentId, kind)
- `WatchSession` — enrollmentId, userId, lessonId, cycle, startedAt, endedAt, reportedSec/acceptedSec/rejectedSec
- `WatchInterval` — watchSessionId, startSec, endSec
- `LessonProgress` — enrollmentId, lessonId, cycle, covered (birleşik aralıklar), coveredSec, completed, lastPosition, lastSignalAt
- `SectionProgress` — enrollmentId, sectionId, state (`SectionState`: LOCKED|OPEN|PASSED|REWATCH), cycle; satır yoksa LOCKED
- `QuizAttempt` — enrollmentId, userId, quizId, cycle, attemptNo, startedAt, submittedAt, scorePercent, passed, layout (kişiye gösterilen sıra), answers (jsonb); kısmi benzersiz: (enrollmentId, quizId) where submittedAt is null
- `Certificate` — userId, courseId, versionId, number (benzersiz, rastgele), issuedAt, revokedAt, revokeReason, storageKey

**Altyapı**

- `AuditLog` — bigserial, actorId, action, entityType, entityId, metadata, prevHash, hash, createdAt
- `BackgroundJob`, `JobSchedule`
- `EmailOutbox`, `Notification`

## Kısıtlar ve indeksler

- `User.email`, `Certificate.number`, `Session.tokenHash` benzersiz
- Aktif `Enrollment`: (userId, courseId) benzersiz, `status <> 'CANCELLED'`
- Açık deneme: `QuizAttempt (userId, quizId)` kısmi benzersiz, `submittedAt IS NULL`
- Arama: `tr_norm()` (Türkçe harfleri katlar, aksanı ve büyük/küçük harfi atar; IMMUTABLE) ve `CourseVersion.title` üzerinde `pg_trgm` GIN indeksi
- `AuditLog`: uygulama rolü yalnızca INSERT/SELECT

## İki rol modeli

`migrator` şemayı değiştirir, `app` yalnızca veri (SELECT/INSERT/UPDATE/DELETE); `AuditLog` için UPDATE/DELETE iptal.

## Tohum verisi

İzinler, roller (Admin, Eğitmen, Katılımcı), `AuthMethodSetting` (yalnızca LOCAL açık), ilk Admin hesabı (ilk kurulumda `db:bootstrap`).
