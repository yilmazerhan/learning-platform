/** Typed failures the login/reset/change flows can raise — route handlers map these to API.md's error codes. */
export class InvalidCredentialsError extends Error {
  constructor() {
    super("Incorrect email or password.");
  }
}

/** The user's login method exists but an administrator has switched it off. */
export class AuthMethodDisabledError extends Error {
  constructor() {
    super("Bu giriş yöntemi şu anda kapalı.");
  }
}

/** The directory could not be reached; nothing is known about the password. */
export class LoginUnavailableError extends Error {
  constructor() {
    super("Giriş şu anda yapılamıyor. Lütfen biraz sonra tekrar deneyin.");
  }
}

export class ProviderMismatchError extends Error {
  constructor() {
    super("This account signs in with your corporate account.");
  }
}

export class AccountLockedError extends Error {
  constructor(public readonly lockedUntil: Date) {
    super(
      "This account is temporarily locked due to repeated failed sign-in attempts.",
    );
  }
}

export class RateLimitedError extends Error {
  constructor() {
    super("Too many attempts. Try again later.");
  }
}

export class PasswordPolicyError extends Error {
  constructor(public readonly violations: string[]) {
    super("Password does not meet policy.");
  }
}

export class InvalidResetTokenError extends Error {
  constructor() {
    super("This password reset link is invalid or has expired.");
  }
}

/** Too many failed sign-ins for this name: the request must carry a correct CAPTCHA answer. */
export class CaptchaRequiredError extends Error {
  constructor(public readonly invalid: boolean) {
    super(
      invalid
        ? "Doğrulama kodu hatalı. Yeni kodu girin."
        : "Devam etmek için doğrulama kodunu girin.",
    );
  }
}
