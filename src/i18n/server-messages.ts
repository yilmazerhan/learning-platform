/**
 * Catalogue of server-side message texts shown to people (API error envelopes and a few result
 * payloads). The key is the EXACT source text from the code; a template literal's `${expr}` is written
 * `{0}`, `{1}`... (in the key and in the values). Keys with placeholders are matched as patterns, in
 * the order listed here, so specific entries come before general ones.
 *
 * Not translated on purpose: emails, stored notifications, certificate PDFs, CSV headers, audit
 * metadata, logs.
 */
import type { Locale } from "./config";

type Entry = Record<Locale, string>;

export const SERVER_MESSAGES: Record<string, Entry> = {
  // ---- envelope / handler -------------------------------------------------
  "Sign in to continue.": {
    tr: "Devam etmek için giriş yapın.",
    en: "Sign in to continue.",
  },
  "Request could not be verified.": {
    tr: "İstek doğrulanamadı.",
    en: "Request could not be verified.",
  },
  "Some fields need attention.": {
    tr: "Bazı alanlar düzeltilmeli.",
    en: "Some fields need attention.",
  },
  "You must change your password before continuing.": {
    tr: "Devam etmeden önce parolanızı değiştirmelisiniz.",
    en: "You must change your password before continuing.",
  },
  "You must accept the privacy notice before continuing.": {
    tr: "Devam etmeden önce aydınlatma metnini onaylamalısınız.",
    en: "You must accept the privacy notice before continuing.",
  },
  "Not found.": { tr: "Bulunamadı.", en: "Not found." },
  "You are not authorized to do that.": {
    tr: "Bu işlem için yetkiniz yok.",
    en: "You are not authorized to do that.",
  },
  "Something went wrong.": {
    tr: "Bir şeyler ters gitti.",
    en: "Something went wrong.",
  },
  "Required.": { tr: "Zorunlu.", en: "Required." },
  "Çok fazla istek. Biraz bekleyip yeniden deneyin.": {
    tr: "Çok fazla istek. Biraz bekleyip yeniden deneyin.",
    en: "Too many requests. Wait a moment and try again.",
  },
  "Too many attempts. Try again later.": {
    tr: "Çok fazla deneme yapıldı. Daha sonra tekrar deneyin.",
    en: "Too many attempts. Try again later.",
  },
  "Enter a valid email address.": {
    tr: "Geçerli bir e-posta adresi girin.",
    en: "Enter a valid email address.",
  },
  "If an account exists for that email, a reset link has been sent.": {
    tr: "Bu e-posta adresine ait bir hesap varsa, sıfırlama bağlantısı gönderildi.",
    en: "If an account exists for that email, a reset link has been sent.",
  },
  "SAML sign-in is not enabled.": {
    tr: "SAML ile giriş etkin değil.",
    en: "SAML sign-in is not enabled.",
  },
  "Session not found.": { tr: "Oturum bulunamadı.", en: "Session not found." },

  // ---- sign-in, passwords ---------------------------------------------------
  "Incorrect email or password.": {
    tr: "E-posta veya parola hatalı.",
    en: "Incorrect email or password.",
  },
  required: { tr: "gerekli", en: "required" },
  "Devam etmek için doğrulama kodunu girin.": {
    tr: "Devam etmek için doğrulama kodunu girin.",
    en: "Enter the verification code to continue.",
  },
  "Doğrulama kodu hatalı. Yeni kodu girin.": {
    tr: "Doğrulama kodu hatalı. Yeni kodu girin.",
    en: "The verification code is wrong. Enter the new code.",
  },
  "Bu giriş yöntemi şu anda kapalı.": {
    tr: "Bu giriş yöntemi şu anda kapalı.",
    en: "This sign-in method is currently turned off.",
  },
  "Giriş şu anda yapılamıyor. Lütfen biraz sonra tekrar deneyin.": {
    tr: "Giriş şu anda yapılamıyor. Lütfen biraz sonra tekrar deneyin.",
    en: "Sign-in is unavailable right now. Please try again in a moment.",
  },
  "This account signs in with your corporate account.": {
    tr: "Bu hesap kurumsal hesabınızla giriş yapar.",
    en: "This account signs in with your corporate account.",
  },
  "This account is temporarily locked due to repeated failed sign-in attempts.":
    {
      tr: "Art arda başarısız giriş denemeleri nedeniyle bu hesap geçici olarak kilitlendi.",
      en: "This account is temporarily locked due to repeated failed sign-in attempts.",
    },
  "Password does not meet policy.": {
    tr: "Parola politikaya uymuyor.",
    en: "Password does not meet policy.",
  },
  "Current password is incorrect.": {
    tr: "Mevcut parola hatalı.",
    en: "Current password is incorrect.",
  },
  "This password reset link is invalid or has expired.": {
    tr: "Bu parola sıfırlama bağlantısı geçersiz veya süresi dolmuş.",
    en: "This password reset link is invalid or has expired.",
  },
  "This password was used recently. Choose a different one.": {
    tr: "Bu parola yakın zamanda kullanıldı. Farklı bir parola seçin.",
    en: "This password was used recently. Choose a different one.",
  },
  "Must be at least {0} characters.": {
    tr: "En az {0} karakter olmalı.",
    en: "Must be at least {0} characters.",
  },
  "Must contain an uppercase letter.": {
    tr: "En az bir büyük harf içermeli.",
    en: "Must contain an uppercase letter.",
  },
  "Must contain a lowercase letter.": {
    tr: "En az bir küçük harf içermeli.",
    en: "Must contain a lowercase letter.",
  },
  "Must contain a digit.": {
    tr: "En az bir rakam içermeli.",
    en: "Must contain a digit.",
  },
  "Must contain a symbol.": {
    tr: "En az bir simge içermeli.",
    en: "Must contain a symbol.",
  },
  "Must not contain your email address.": {
    tr: "E-posta adresinizi içermemeli.",
    en: "Must not contain your email address.",
  },
  "Must not contain your name.": {
    tr: "Adınızı içermemeli.",
    en: "Must not contain your name.",
  },
  "En az bir giriş yöntemi açık ve kullanılabilir kalmalıdır.": {
    tr: "En az bir giriş yöntemi açık ve kullanılabilir kalmalıdır.",
    en: "At least one sign-in method must stay on and available.",
  },

  // ---- administration -------------------------------------------------------
  "Bu grup dizinden içe aktarılıyor; üyeleri ve adı yalnızca dizinde değiştirilebilir.":
    {
      tr: "Bu grup dizinden içe aktarılıyor; üyeleri ve adı yalnızca dizinde değiştirilebilir.",
      en: "This group is imported from the directory; its members and name can only be changed there.",
    },
  "Rol bulunamadı.": { tr: "Rol bulunamadı.", en: "Role not found." },
  "Bu işlem şu anki durumla çakışıyor. Yeniden deneyin.": {
    tr: "Bu işlem şu anki durumla çakışıyor. Yeniden deneyin.",
    en: "This conflicts with the current state. Try again.",
  },
  "Şablon sayfası boş veya çizilemiyor. İçeriği olan bir sayfa yükleyin.": {
    tr: "Şablon sayfası boş veya çizilemiyor. İçeriği olan bir sayfa yükleyin.",
    en: "The template page is empty or cannot be drawn. Upload a page that has content.",
  },
  "Bu kategoride kurslar var; önce kursların kategorisini değiştirin.": {
    tr: "Bu kategoride kurslar var; önce kursların kategorisini değiştirin.",
    en: "This category has courses; change the courses' category first.",
  },
  "Grubun uygulanacak bir rolü yok.": {
    tr: "Grubun uygulanacak bir rolü yok.",
    en: "The group has no role to apply.",
  },
  "Only a dead or failed job can be retried.": {
    tr: "Yalnızca başarısız olmuş veya durdurulmuş bir iş yeniden denenebilir.",
    en: "Only a dead or failed job can be retried.",
  },
  "Only a pending job can be cancelled.": {
    tr: "Yalnızca bekleyen bir iş iptal edilebilir.",
    en: "Only a pending job can be cancelled.",
  },
  "Bu kullanıcı dizinden içe aktarılıyor; profil bilgileri yalnızca dizinde değiştirilebilir.":
    {
      tr: "Bu kullanıcı dizinden içe aktarılıyor; profil bilgileri yalnızca dizinde değiştirilebilir.",
      en: "This user is imported from the directory; profile details can only be changed there.",
    },
  "Bu kullanıcı Entra ID ile giriş yapıyor; e-posta adresi kimlik sağlayıcıdan gelir.":
    {
      tr: "Bu kullanıcı Entra ID ile giriş yapıyor; e-posta adresi kimlik sağlayıcıdan gelir.",
      en: "This user signs in with Entra ID; the email address comes from the identity provider.",
    },
  "Bu e-posta adresi başka bir kullanıcıda kayıtlı.": {
    tr: "Bu e-posta adresi başka bir kullanıcıda kayıtlı.",
    en: "This email address is already used by another user.",
  },
  "Uppercase letters, digits and underscores only.": {
    tr: "Yalnızca büyük harf, rakam ve alt çizgi kullanılabilir.",
    en: "Uppercase letters, digits and underscores only.",
  },

  // ---- assessments ----------------------------------------------------------
  "Önce bölümdeki tüm videoları izleyin.": {
    tr: "Önce bölümdeki tüm videoları izleyin.",
    en: "Watch all the videos in the section first.",
  },
  "Bölümün videolarını yeniden izlemeniz gerekiyor.": {
    tr: "Bölümün videolarını yeniden izlemeniz gerekiyor.",
    en: "You need to watch the section's videos again.",
  },
  "Bu sınavı zaten geçtiniz.": {
    tr: "Bu sınavı zaten geçtiniz.",
    en: "You have already passed this quiz.",
  },
  "Deneme hakkınız bitti.": {
    tr: "Deneme hakkınız bitti.",
    en: "You have no attempts left.",
  },
  "Bu deneme zaten gönderildi.": {
    tr: "Bu deneme zaten gönderildi.",
    en: "This attempt has already been submitted.",
  },
  "Cevaplar geçersiz.": {
    tr: "Cevaplar geçersiz.",
    en: "The answers are invalid.",
  },
  "Bir soru yalnızca kendi şıklarından, geçerli sayıda seçilebilir.": {
    tr: "Bir soru yalnızca kendi şıklarından, geçerli sayıda seçilebilir.",
    en: "A question can only be answered with its own options, and with a valid number of them.",
  },
  'Bölüm "{0}" durumundayken "{1}" olayı işlenemez.': {
    tr: 'Bölüm "{0}" durumundayken "{1}" olayı işlenemez.',
    en: 'The "{1}" event cannot be processed while the section is "{0}".',
  },
  "Şık boş olamaz.": {
    tr: "Şık boş olamaz.",
    en: "An option cannot be empty.",
  },
  "Soru metni boş olamaz.": {
    tr: "Soru metni boş olamaz.",
    en: "The question text cannot be empty.",
  },
  "Şıklar birbirinden farklı olmalı.": {
    tr: "Şıklar birbirinden farklı olmalı.",
    en: "Options must be different from each other.",
  },
  "Doğru/yanlış sorusunun iki şıkkı olur.": {
    tr: "Doğru/yanlış sorusunun iki şıkkı olur.",
    en: "A true/false question has exactly two options.",
  },
  "Tek doğru şık işaretleyin.": {
    tr: "Tek doğru şık işaretleyin.",
    en: "Mark exactly one correct option.",
  },
  "En az bir doğru şık işaretleyin.": {
    tr: "En az bir doğru şık işaretleyin.",
    en: "Mark at least one correct option.",
  },
  "En az bir soru ekleyin.": {
    tr: "En az bir soru ekleyin.",
    en: "Add at least one question.",
  },

  // ---- uploads (branding, TLS, certificate template, media) ------------------
  "Dosya yüklenmedi.": { tr: "Dosya yüklenmedi.", en: "No file was uploaded." },
  "Yalnızca tek dosya yüklenebilir.": {
    tr: "Yalnızca tek dosya yüklenebilir.",
    en: "Only one file can be uploaded.",
  },
  "Yükleme başarısız.": { tr: "Yükleme başarısız.", en: "Upload failed." },
  "Dosya bulunamadı.": { tr: "Dosya bulunamadı.", en: "File not found." },
  "Logo dosyası en fazla 2 MB olabilir.": {
    tr: "Logo dosyası en fazla 2 MB olabilir.",
    en: "The logo file can be at most 2 MB.",
  },
  "Şablon PDF'i en fazla 5 MB olabilir.": {
    tr: "Şablon PDF'i en fazla 5 MB olabilir.",
    en: "The template PDF can be at most 5 MB.",
  },
  "Favicon PNG, JPEG, WebP veya ICO olmalıdır. SVG kabul edilmez.": {
    tr: "Favicon PNG, JPEG, WebP veya ICO olmalıdır. SVG kabul edilmez.",
    en: "The favicon must be PNG, JPEG, WebP or ICO. SVG is not accepted.",
  },
  "Favicon dosyası en fazla 2 MB olabilir.": {
    tr: "Favicon dosyası en fazla 2 MB olabilir.",
    en: "The favicon file can be at most 2 MB.",
  },
  "Logo PNG, JPEG veya WebP olmalıdır. SVG kabul edilmez.": {
    tr: "Logo PNG, JPEG veya WebP olmalıdır. SVG kabul edilmez.",
    en: "The logo must be PNG, JPEG or WebP. SVG is not accepted.",
  },
  "Görsel okunamadı veya çok büyük.": {
    tr: "Görsel okunamadı veya çok büyük.",
    en: "The image could not be read or is too large.",
  },
  "Platform adı en fazla 60 karakter olabilir.": {
    tr: "Platform adı en fazla 60 karakter olabilir.",
    en: "The platform name can be at most 60 characters.",
  },
  "Platform adı boş olamaz.": {
    tr: "Platform adı boş olamaz.",
    en: "The platform name cannot be empty.",
  },
  "Şablon bir PDF dosyası olmalıdır.": {
    tr: "Şablon bir PDF dosyası olmalıdır.",
    en: "The template must be a PDF file.",
  },
  "PDF okunamadı. Parola korumalı veya bozuk olabilir.": {
    tr: "PDF okunamadı. Parola korumalı veya bozuk olabilir.",
    en: "The PDF could not be read. It may be password-protected or damaged.",
  },
  "PDF'te sayfa yok.": { tr: "PDF'te sayfa yok.", en: "The PDF has no pages." },
  "Şablon yatay (landscape) olmalıdır. Önerilen boyut A4 yatay: 297 × 210 mm.":
    {
      tr: "Şablon yatay (landscape) olmalıdır. Önerilen boyut A4 yatay: 297 × 210 mm.",
      en: "The template must be landscape. Recommended size is A4 landscape: 297 × 210 mm.",
    },
  "PDF sayfası çok büyük. A4 yatay önerilir.": {
    tr: "PDF sayfası çok büyük. A4 yatay önerilir.",
    en: "The PDF page is too large. A4 landscape is recommended.",
  },
  "Video çözümleyici çalıştırılamadı.": {
    tr: "Video çözümleyici çalıştırılamadı.",
    en: "The video analyser could not be started.",
  },
  "Dosya geçerli bir video değil veya bozuk.": {
    tr: "Dosya geçerli bir video değil veya bozuk.",
    en: "The file is not a valid video or is damaged.",
  },
  "Dosyada görüntü akışı yok (yalnızca ses olabilir).": {
    tr: "Dosyada görüntü akışı yok (yalnızca ses olabilir).",
    en: "The file has no video stream (it may be audio only).",
  },
  "Videonun çözünürlüğü 8K (7680x4320) sınırını aşıyor.": {
    tr: "Videonun çözünürlüğü 8K (7680x4320) sınırını aşıyor.",
    en: "The video's resolution exceeds the 8K (7680x4320) limit.",
  },
  "Dönüştürme zaman aşımına uğradı.": {
    tr: "Dönüştürme zaman aşımına uğradı.",
    en: "The conversion timed out.",
  },
  "Videonun süresi okunamadı.": {
    tr: "Videonun süresi okunamadı.",
    en: "The video's duration could not be read.",
  },
  "Dönüştürme başarısız: {0}": {
    tr: "Dönüştürme başarısız: {0}",
    en: "Conversion failed: {0}",
  },
  "Kapak görseli üretilemedi.": {
    tr: "Kapak görseli üretilemedi.",
    en: "The poster image could not be generated.",
  },
  "Ana oynatma listesi eksik üretildi.": {
    tr: "Ana oynatma listesi eksik üretildi.",
    en: "The master playlist was generated incompletely.",
  },
  "Dosya geçerli bir WebVTT altyazısı değil ('WEBVTT' ile başlamalı).": {
    tr: "Dosya geçerli bir WebVTT altyazısı değil ('WEBVTT' ile başlamalı).",
    en: "The file is not a valid WebVTT subtitle file (it must start with 'WEBVTT').",
  },
  "Altyazıda hiç zaman aralığı yok.": {
    tr: "Altyazıda hiç zaman aralığı yok.",
    en: "The subtitle file has no cues.",
  },
  "Dil kodu geçersiz (örn. tr, en).": {
    tr: "Dil kodu geçersiz (örn. tr, en).",
    en: "The language code is invalid (e.g. tr, en).",
  },
  "Altyazı dosyası en fazla 1 MB olabilir.": {
    tr: "Altyazı dosyası en fazla 1 MB olabilir.",
    en: "The subtitle file can be at most 1 MB.",
  },
  "Desteklenen biçimler: MP4, M4V, MOV, WebM, MKV.": {
    tr: "Desteklenen biçimler: MP4, M4V, MOV, WebM, MKV.",
    en: "Supported formats: MP4, M4V, MOV, WebM, MKV.",
  },
  "Dosya boş.": { tr: "Dosya boş.", en: "The file is empty." },
  "Dosya çok büyük. Üst sınır {0} GB.": {
    tr: "Dosya çok büyük. Üst sınır {0} GB.",
    en: "The file is too large. The limit is {0} GB.",
  },
  "Parça boş.": { tr: "Parça boş.", en: "The chunk is empty." },
  "Parça çok büyük.": { tr: "Parça çok büyük.", en: "The chunk is too large." },
  "Bu yükleme artık açık değil.": {
    tr: "Bu yükleme artık açık değil.",
    en: "This upload is no longer open.",
  },
  "Sunucu {0} bayt aldı; oradan devam edin.": {
    tr: "Sunucu {0} bayt aldı; oradan devam edin.",
    en: "The server received {0} bytes; continue from there.",
  },
  "Parça alınamadı; tekrar deneyin.": {
    tr: "Parça alınamadı; tekrar deneyin.",
    en: "The chunk could not be received; try again.",
  },
  "Parça, bildirilen dosya boyutunu aşıyor.": {
    tr: "Parça, bildirilen dosya boyutunu aşıyor.",
    en: "The chunk exceeds the declared file size.",
  },
  "Yükleme tamamlanmadı: {0}/{1} bayt alındı.": {
    tr: "Yükleme tamamlanmadı: {0}/{1} bayt alındı.",
    en: "Upload incomplete: {0}/{1} bytes received.",
  },
  "offset geçersiz.": { tr: "offset geçersiz.", en: "The offset is invalid." },
  "Negatif olmayan bir tam sayı olmalı.": {
    tr: "Negatif olmayan bir tam sayı olmalı.",
    en: "Must be a non-negative integer.",
  },
  "Could not read the keystore: {0}": {
    tr: "Anahtar deposu okunamadı: {0}",
    en: "Could not read the keystore: {0}",
  },
  "This keystore has no private key entry — it must contain a server certificate and its private key.":
    {
      tr: "Bu anahtar deposunda özel anahtar kaydı yok; bir sunucu sertifikası ve özel anahtarı içermelidir.",
      en: "This keystore has no private key entry — it must contain a server certificate and its private key.",
    },
  "This keystore has {0} private key entries; only a keystore with exactly one is supported.":
    {
      tr: "Bu anahtar deposunda {0} özel anahtar kaydı var; yalnızca tam olarak bir kayıt içeren depolar desteklenir.",
      en: "This keystore has {0} private key entries; only a keystore with exactly one is supported.",
    },
  "The certificate could not be parsed: {0}": {
    tr: "Sertifika ayrıştırılamadı: {0}",
    en: "The certificate could not be parsed: {0}",
  },
  "This certificate expired on {0}.": {
    tr: "Bu sertifikanın süresi {0} tarihinde doldu.",
    en: "This certificate expired on {0}.",
  },
  "The private key could not be parsed: {0}": {
    tr: "Özel anahtar ayrıştırılamadı: {0}",
    en: "The private key could not be parsed: {0}",
  },
  "The private key does not match the certificate.": {
    tr: "Özel anahtar sertifikayla eşleşmiyor.",
    en: "The private key does not match the certificate.",
  },
  "No file was uploaded.": {
    tr: "Dosya yüklenmedi.",
    en: "No file was uploaded.",
  },
  "Only one file per upload.": {
    tr: "Her yüklemede yalnızca bir dosya olabilir.",
    en: "Only one file per upload.",
  },
  "Upload failed.": { tr: "Yükleme başarısız.", en: "Upload failed." },
  "The keystore file is too large.": {
    tr: "Anahtar deposu dosyası çok büyük.",
    en: "The keystore file is too large.",
  },
  "No keystore file found in the upload.": {
    tr: "Yüklemede anahtar deposu dosyası bulunamadı.",
    en: "No keystore file found in the upload.",
  },
  "The keystore password is required.": {
    tr: "Anahtar deposu parolası gerekli.",
    en: "The keystore password is required.",
  },
  "Anahtar deposundaki sertifika okunamadı.": {
    tr: "Anahtar deposundaki sertifika okunamadı.",
    en: "The certificate in the keystore could not be read.",
  },
  "Özel anahtar bu sertifikaya ait değil.": {
    tr: "Özel anahtar bu sertifikaya ait değil.",
    en: "The private key does not belong to this certificate.",
  },
  "Sertifikanın süresi dolmuş.": {
    tr: "Sertifikanın süresi dolmuş.",
    en: "The certificate has expired.",
  },
  "Sertifika henüz geçerli değil.": {
    tr: "Sertifika henüz geçerli değil.",
    en: "The certificate is not valid yet.",
  },
  "Sertifika {0} alan adını kapsamıyor.": {
    tr: "Sertifika {0} alan adını kapsamıyor.",
    en: "The certificate does not cover the domain {0}.",
  },
  "Could not write the certificate to {0}: {1}": {
    tr: "Sertifika {0} konumuna yazılamadı: {1}",
    en: "Could not write the certificate to {0}: {1}",
  },

  // ---- catalogue (courses) ----------------------------------------------------
  "Yayındaki veya incelemedeki sürüm değiştirilemez. Düzenlemek için yeni bir taslak sürüm açın.":
    {
      tr: "Yayındaki veya incelemedeki sürüm değiştirilemez. Düzenlemek için yeni bir taslak sürüm açın.",
      en: "A published version or one under review cannot be changed. Open a new draft version to edit it.",
    },
  "Kategori bulunamadı.": {
    tr: "Kategori bulunamadı.",
    en: "Category not found.",
  },
  "Bölüm bulunamadı.": { tr: "Bölüm bulunamadı.", en: "Section not found." },
  "Ders bulunamadı.": { tr: "Ders bulunamadı.", en: "Lesson not found." },
  "Müfredat güncel değil. Sayfayı yenileyip tekrar deneyin.": {
    tr: "Müfredat güncel değil. Sayfayı yenileyip tekrar deneyin.",
    en: "The curriculum is out of date. Refresh the page and try again.",
  },
  "Kullanıcı bulunamadı.": {
    tr: "Kullanıcı bulunamadı.",
    en: "User not found.",
  },
  "Kursun sahibi eğitmenlikten çıkarılamaz.": {
    tr: "Kursun sahibi eğitmenlikten çıkarılamaz.",
    en: "The course owner cannot be removed as an instructor.",
  },
  "Bu isimde bir kategori zaten var.": {
    tr: "Bu isimde bir kategori zaten var.",
    en: "A category with this name already exists.",
  },
  "Bu dersin sürümü değiştirilemez. Düzenlemek için yeni bir taslak sürüm açın.":
    {
      tr: "Bu dersin sürümü değiştirilemez. Düzenlemek için yeni bir taslak sürüm açın.",
      en: "This lesson's version cannot be changed. Open a new draft version to edit it.",
    },
  "Başlık boş olamaz.": {
    tr: "Başlık boş olamaz.",
    en: "The title cannot be empty.",
  },
  "Düzeltme isterken ne değişmeli, yazın.": {
    tr: "Düzeltme isterken ne değişmeli, yazın.",
    en: "When requesting changes, say what should change.",
  },
  "Arşivlenmiş kursun sürümü değiştirilemez.": {
    tr: "Arşivlenmiş kursun sürümü değiştirilemez.",
    en: "The version of an archived course cannot be changed.",
  },
  "Sürüm bu arada değişti. Sayfayı yenileyin.": {
    tr: "Sürüm bu arada değişti. Sayfayı yenileyin.",
    en: "The version changed in the meantime. Refresh the page.",
  },
  "Sürüm henüz hazır değil.": {
    tr: "Sürüm henüz hazır değil.",
    en: "The version is not ready yet.",
  },
  "Arşivlenmiş kursta yeni sürüm açılamaz.": {
    tr: "Arşivlenmiş kursta yeni sürüm açılamaz.",
    en: "A new version cannot be opened on an archived course.",
  },
  "Yeni sürüm yalnızca yayındaki sürümden açılır; bu kursun açık bir taslağı zaten var.":
    {
      tr: "Yeni sürüm yalnızca yayındaki sürümden açılır; bu kursun açık bir taslağı zaten var.",
      en: "A new version can only be opened from the published version; this course already has an open draft.",
    },
  'Bu sürüm "{0}" durumundayken "{1}" yapılamaz.': {
    tr: 'Bu sürüm "{0}" durumundayken "{1}" yapılamaz.',
    en: 'This version cannot be "{1}" while it is "{0}".',
  },
  // Readiness checklist (submit / publish).
  "Kurs adı boş.": { tr: "Kurs adı boş.", en: "The course title is empty." },
  "En az bir bölüm ekleyin.": {
    tr: "En az bir bölüm ekleyin.",
    en: "Add at least one section.",
  },
  '"{0}" bölümünde ders yok.': {
    tr: '"{0}" bölümünde ders yok.',
    en: 'The section "{0}" has no lessons.',
  },
  '"{0}" bölümünde sınav yok.': {
    tr: '"{0}" bölümünde sınav yok.',
    en: 'The section "{0}" has no quiz.',
  },
  '"{0}" dersinde video yok.': {
    tr: '"{0}" dersinde video yok.',
    en: 'The lesson "{0}" has no video.',
  },
  '"{0}" dersinin videosu henüz hazır değil.': {
    tr: '"{0}" dersinin videosu henüz hazır değil.',
    en: 'The video of the lesson "{0}" is not ready yet.',
  },

  // ---- certificates, enrollment, progress, privacy ------------------------------
  "Kayıt tamamlanmamış; sertifika verilemez.": {
    tr: "Kayıt tamamlanmamış; sertifika verilemez.",
    en: "The enrollment is not completed; a certificate cannot be issued.",
  },
  "Kurs arşivlenmiş; sertifika verilemez.": {
    tr: "Kurs arşivlenmiş; sertifika verilemez.",
    en: "The course is archived; a certificate cannot be issued.",
  },
  "Bu sertifika iptal edilmiş.": {
    tr: "Bu sertifika iptal edilmiş.",
    en: "This certificate has been revoked.",
  },
  "Sertifika zaten iptal edilmiş.": {
    tr: "Sertifika zaten iptal edilmiş.",
    en: "The certificate has already been revoked.",
  },
  "İptal gerekçesi yazın.": {
    tr: "İptal gerekçesi yazın.",
    en: "Enter a reason for the revocation.",
  },
  "Son tarih geçmişte olamaz.": {
    tr: "Son tarih geçmişte olamaz.",
    en: "The due date cannot be in the past.",
  },
  "Son tarih gelecekte olmalı.": {
    tr: "Son tarih gelecekte olmalı.",
    en: "The due date must be in the future.",
  },
  "Bu kurs yayında değil; atanamaz.": {
    tr: "Bu kurs yayında değil; atanamaz.",
    en: "This course is not published; it cannot be assigned.",
  },
  "Tamamlanmış atama iptal edilemez.": {
    tr: "Tamamlanmış atama iptal edilemez.",
    en: "A completed assignment cannot be cancelled.",
  },
  "Bu atama zaten iptal edilmiş.": {
    tr: "Bu atama zaten iptal edilmiş.",
    en: "This assignment has already been cancelled.",
  },
  "Bir video hâlâ işleniyor. İşlem bitince tekrar deneyin.": {
    tr: "Bir video hâlâ işleniyor. İşlem bitince tekrar deneyin.",
    en: "A video is still being processed. Try again when it has finished.",
  },
  "En az bir kişi veya grup seçin.": {
    tr: "En az bir kişi veya grup seçin.",
    en: "Select at least one person or group.",
  },
  "Geçersiz durum.": { tr: "Geçersiz durum.", en: "Invalid status." },
  "Bu değişiklik, rolleri yönetebilen son etkin kullanıcıyı ortadan kaldıracağı için yapılamaz.":
    {
      tr: "Bu değişiklik, rolleri yönetebilen son etkin kullanıcıyı ortadan kaldıracağı için yapılamaz.",
      en: "This change cannot be made because it would leave no active user who can manage roles.",
    },
  "Yönetici rolünün yetkileri değiştirilemez.": {
    tr: "Yönetici rolünün yetkileri değiştirilemez.",
    en: "The permissions of the administrator role cannot be changed.",
  },
  "Bu video gözden geçirilmiş veya yayımlanmış bir sürümde kullanılıyor; altyazısı değiştirilemez. Yeni bir video yükleyin.":
    {
      tr: "Bu video gözden geçirilmiş veya yayımlanmış bir sürümde kullanılıyor; altyazısı değiştirilemez. Yeni bir video yükleyin.",
      en: "This video is used by a reviewed or published version, so its subtitles cannot be changed. Upload a new video.",
    },
  "Rapor filtresi geçersiz.": {
    tr: "Rapor filtresi geçersiz.",
    en: "The report filter is invalid.",
  },
  "Aydınlatma metni güncellendi; yeniden okuyun.": {
    tr: "Aydınlatma metni güncellendi; yeniden okuyun.",
    en: "The privacy notice has been updated; please read it again.",
  },
  "Bu dersin videosu henüz hazır değil.": {
    tr: "Bu dersin videosu henüz hazır değil.",
    en: "This lesson's video is not ready yet.",
  },

  // ---- directory ----------------------------------------------------------------
  "Bağlantı şifrelenmemiş. ldaps:// kullanın ya da StartTLS'i açın.": {
    tr: "Bağlantı şifrelenmemiş. ldaps:// kullanın ya da StartTLS'i açın.",
    en: "The connection is not encrypted. Use ldaps:// or turn on StartTLS.",
  },
  "Servis hesabı kimlik bilgileri reddedildi. Bind DN ve parolayı kontrol edin.":
    {
      tr: "Servis hesabı kimlik bilgileri reddedildi. Bind DN ve parolayı kontrol edin.",
      en: "The service account credentials were rejected. Check the Bind DN and password.",
    },
  "Dizin sunucusuna bağlanılamadı: bağlantı reddedildi. Adresi ve portu kontrol edin.":
    {
      tr: "Dizin sunucusuna bağlanılamadı: bağlantı reddedildi. Adresi ve portu kontrol edin.",
      en: "Could not connect to the directory server: connection refused. Check the address and port.",
    },
  "Dizin sunucusuna bağlanılamadı: zaman aşımı.": {
    tr: "Dizin sunucusuna bağlanılamadı: zaman aşımı.",
    en: "Could not connect to the directory server: timed out.",
  },
  "Dizin sunucusu adresi çözümlenemedi.": {
    tr: "Dizin sunucusu adresi çözümlenemedi.",
    en: "The directory server address could not be resolved.",
  },
  "Dizin sunucusunun TLS sertifikası doğrulanamadı. CA sertifikasını ekleyin veya sertifikayı kontrol edin.":
    {
      tr: "Dizin sunucusunun TLS sertifikası doğrulanamadı. CA sertifikasını ekleyin veya sertifikayı kontrol edin.",
      en: "The directory server's TLS certificate could not be verified. Add the CA certificate or check the certificate.",
    },
  "Dizin hatası: {0}": { tr: "Dizin hatası: {0}", en: "Directory error: {0}" },
  "Adres ldaps:// veya ldap:// ile başlamalıdır.": {
    tr: "Adres ldaps:// veya ldap:// ile başlamalıdır.",
    en: "The address must start with ldaps:// or ldap://.",
  },
  "Sunucu adresi ve Bind DN gerekli.": {
    tr: "Sunucu adresi ve Bind DN gerekli.",
    en: "Server address and Bind DN are required.",
  },
  "Bağlantı başarılı: {0} kullanıcı, {1} grup bulundu.": {
    tr: "Bağlantı başarılı: {0} kullanıcı, {1} grup bulundu.",
    en: "Connection successful: found {0} users and {1} groups.",
  },
  "Dizin bağlantısı tanımlı değil.": {
    tr: "Dizin bağlantısı tanımlı değil.",
    en: "No directory connection is configured.",
  },
  "Başka bir senkronizasyon sürüyor.": {
    tr: "Başka bir senkronizasyon sürüyor.",
    en: "Another synchronisation is already running.",
  },
  "Güvenlik durdurması: {0} aktif dizin kullanıcısından {1} tanesi dizin sonucunda yok. Filtreleri ve bağlantıyı kontrol edin; hiçbir şey değiştirilmedi.":
    {
      tr: "Güvenlik durdurması: {0} aktif dizin kullanıcısından {1} tanesi dizin sonucunda yok. Filtreleri ve bağlantıyı kontrol edin; hiçbir şey değiştirilmedi.",
      en: "Safety stop: {1} of {0} active directory users are missing from the directory result. Check the filters and the connection; nothing was changed.",
    },

  // ---- e-mail settings ------------------------------------------------------------
  "E-posta gönderimi açıkken sunucu adresi zorunludur.": {
    tr: "E-posta gönderimi açıkken sunucu adresi zorunludur.",
    en: "The server address is required when email sending is on.",
  },
  "E-posta gönderimi açıkken gönderen adresi zorunludur.": {
    tr: "E-posta gönderimi açıkken gönderen adresi zorunludur.",
    en: "The sender address is required when email sending is on.",
  },
  "Test için sunucu adresi ve gönderen adresi gerekli.": {
    tr: "Test için sunucu adresi ve gönderen adresi gerekli.",
    en: "A server address and a sender address are required for the test.",
  },
  "Sunucuya bağlanılamadı: bağlantı reddedildi. Adresi ve portu kontrol edin.":
    {
      tr: "Sunucuya bağlanılamadı: bağlantı reddedildi. Adresi ve portu kontrol edin.",
      en: "Could not connect to the server: connection refused. Check the address and port.",
    },
  "Sunucuya bağlanılamadı: zaman aşımı. Adres, port ve güvenlik duvarını kontrol edin.":
    {
      tr: "Sunucuya bağlanılamadı: zaman aşımı. Adres, port ve güvenlik duvarını kontrol edin.",
      en: "Could not connect to the server: timed out. Check the address, port and firewall.",
    },
  "Sunucu adresi çözümlenemedi. Adı kontrol edin.": {
    tr: "Sunucu adresi çözümlenemedi. Adı kontrol edin.",
    en: "The server address could not be resolved. Check the name.",
  },
  "Kimlik doğrulama başarısız. Kullanıcı adı ve parolayı kontrol edin.": {
    tr: "Kimlik doğrulama başarısız. Kullanıcı adı ve parolayı kontrol edin.",
    en: "Authentication failed. Check the username and password.",
  },
  "Sunucunun TLS sertifikası doğrulanamadı. Sertifikanın geçerli ve güvenilir olduğundan emin olun.":
    {
      tr: "Sunucunun TLS sertifikası doğrulanamadı. Sertifikanın geçerli ve güvenilir olduğundan emin olun.",
      en: "The server's TLS certificate could not be verified. Make sure the certificate is valid and trusted.",
    },
  "Gönderen veya alıcı adresi sunucu tarafından reddedildi.": {
    tr: "Gönderen veya alıcı adresi sunucu tarafından reddedildi.",
    en: "The sender or recipient address was rejected by the server.",
  },
  "E-posta gönderilemedi: {0}": {
    tr: "E-posta gönderilemedi: {0}",
    en: "The email could not be sent: {0}",
  },
  "Sunucu, port, güvenlik veya kullanıcı adı değiştirildi: kayıtlı parola başka bir sunucuya gönderilmez. Testi yapmak için parolayı yeniden girin.":
    {
      tr: "Sunucu, port, güvenlik veya kullanıcı adı değiştirildi: kayıtlı parola başka bir sunucuya gönderilmez. Testi yapmak için parolayı yeniden girin.",
      en: "The server, port, security or username was changed: the saved password is never sent to another server. Type the password again to run the test.",
    },
  "Sunucu adresi, Bind DN, StartTLS veya CA sertifikası değiştirildi: kayıtlı parola başka bir sunucuya gönderilmez. Testi yapmak için Bind parolasını yeniden girin.":
    {
      tr: "Sunucu adresi, Bind DN, StartTLS veya CA sertifikası değiştirildi: kayıtlı parola başka bir sunucuya gönderilmez. Testi yapmak için Bind parolasını yeniden girin.",
      en: "The server address, Bind DN, StartTLS or CA certificate was changed: the saved password is never sent to another server. Type the bind password again to run the test.",
    },
  "Test e-postası gönderildi.": {
    tr: "Test e-postası gönderildi.",
    en: "Test email sent.",
  },

  // ---- zod defaults (zod 4 wording) ------------------------------------------------
  "Invalid input: expected {0}, received undefined": {
    tr: "Bu alan zorunludur.",
    en: "This field is required.",
  },
  "Invalid input: expected string, received null": {
    tr: "Bu alan zorunludur.",
    en: "This field is required.",
  },
  "Invalid input: expected {0}, received {1}": {
    tr: "Geçersiz değer: {0} bekleniyordu, {1} alındı.",
    en: "Invalid value: expected {0}, received {1}.",
  },
  "Too small: expected string to have >={0} characters": {
    tr: "En az {0} karakter olmalı.",
    en: "Must be at least {0} characters.",
  },
  "Too small: expected string to have exactly {0} characters": {
    tr: "Tam olarak {0} karakter olmalı.",
    en: "Must be exactly {0} characters.",
  },
  "Too small: expected array to have >={0} items": {
    tr: "En az {0} öğe seçilmeli.",
    en: "Select at least {0} items.",
  },
  "Too small: expected number to be >={0}": {
    tr: "En az {0} olmalı.",
    en: "Must be at least {0}.",
  },
  "Too small: expected number to be >{0}": {
    tr: "{0} değerinden büyük olmalı.",
    en: "Must be greater than {0}.",
  },
  "Too big: expected string to have <={0} characters": {
    tr: "En fazla {0} karakter olabilir.",
    en: "Must be at most {0} characters.",
  },
  "Too big: expected array to have <={0} items": {
    tr: "En fazla {0} öğe olabilir.",
    en: "At most {0} items are allowed.",
  },
  "Too big: expected number to be <={0}": {
    tr: "En fazla {0} olabilir.",
    en: "Must be at most {0}.",
  },
  "Too big: expected number to be <{0}": {
    tr: "{0} değerinden küçük olmalı.",
    en: "Must be less than {0}.",
  },
  "Invalid email address": {
    tr: "Geçerli bir e-posta adresi girin.",
    en: "Enter a valid email address.",
  },
  "Invalid UUID": { tr: "Geçersiz kimlik.", en: "Invalid identifier." },
  "Invalid URL": { tr: "Geçersiz adres.", en: "Invalid URL." },
  "Invalid ISO datetime": {
    tr: "Geçersiz tarih ve saat.",
    en: "Invalid date and time.",
  },
  "Invalid ISO date": { tr: "Geçersiz tarih.", en: "Invalid date." },
  "Invalid string: must match pattern {0}": {
    tr: "Biçim geçersiz.",
    en: "Invalid format.",
  },
  "Invalid option: expected one of {0}": {
    tr: "Geçersiz seçenek.",
    en: "Invalid option.",
  },
  "Invalid input: expected {0}": {
    tr: "Geçersiz değer.",
    en: "Invalid value.",
  },
  "Unrecognized key: {0}": {
    tr: "Tanınmayan alan: {0}",
    en: "Unrecognized field: {0}",
  },
  "Invalid input": { tr: "Geçersiz değer.", en: "Invalid input." },
  "Invalid date.": { tr: "Geçersiz tarih.", en: "Invalid date." },
  "Invalid time zone.": {
    tr: "Geçersiz saat dilimi.",
    en: "Invalid time zone.",
  },
  "Invalid cron expression.": {
    tr: "Geçersiz cron ifadesi.",
    en: "Invalid cron expression.",
  },
  "Açık yükleme sayısı sınırına ({0}) ulaştınız. Birini tamamlayın veya iptal edin.":
    {
      tr: "Açık yükleme sayısı sınırına ({0}) ulaştınız. Birini tamamlayın veya iptal edin.",
      en: "You have reached the limit of open uploads ({0}). Finish or cancel one.",
    },
  "Video başka bir derse bağlandı; işlemi yeniden deneyin.": {
    tr: "Video başka bir derse bağlandı; işlemi yeniden deneyin.",
    en: "The video was attached to another lesson; try again.",
  },
  "Bu hesap dizinde bulunmadığı için devre dışı bırakıldı; dizinde yeniden görününce otomatik etkinleşir.":
    {
      tr: "Bu hesap dizinde bulunmadığı için devre dışı bırakıldı; dizinde yeniden görününce otomatik etkinleşir.",
      en: "This account was disabled because it is no longer in the directory; it is re-enabled automatically when it reappears there.",
    },
};
