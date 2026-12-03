import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

/**
 * C-11: the secrets shipped as examples or dev fixtures must not pass the
 * production start-up check. config.ts exits the process on a bad
 * configuration, so it is loaded in a child process.
 */
function loadConfigAs(secrets: {
  SESSION_SECRET: string;
  SECRETS_KEY: string;
}) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: "production",
    ...secrets,
  };
  delete env.SESSION_SECRET_FILE;
  delete env.SECRETS_KEY_FILE;
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "-e", 'import("./src/server/config.ts")'],
    { env, cwd: process.cwd(), encoding: "utf8" },
  );
  return `${result.stdout}${result.stderr}`;
}

describe("production secrets check", () => {
  it("rejects the values from .env.example and the dev fixtures", () => {
    const output = loadConfigAs({
      SESSION_SECRET:
        "replace-this-with-32-or-more-random-characters-before-running",
      SECRETS_KEY: "dev-secrets-key-for-local-use-only-0123456789abcdef",
    });
    expect(output).toMatch(/SESSION_SECRET looks like a placeholder/);
    expect(output).toMatch(/SECRETS_KEY looks like a placeholder/);
  });

  it("accepts random values", () => {
    const output = loadConfigAs({
      SESSION_SECRET:
        "9f2c1b7e5a4d8c3f6b0a1e2d7c9b4a8f5e3d2c1b0a9f8e7d6c5b4a3f2e1d0c9b",
      SECRETS_KEY:
        "3a7d9e1c5b8f2a4d6c0e9b1f7a3d5c8e2b4f6a0d9c1e7b3a5f8d2c4e6b0a9f1d",
    });
    expect(output).not.toMatch(/placeholder/);
  });
});
