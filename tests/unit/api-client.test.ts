import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, getJson, postJson } from "@/lib/api-client";

afterEach(() => vi.unstubAllGlobals());

function respond(body: string, status: number) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(body, { status })),
  );
}

describe("api client errors", () => {
  it("names the HTTP status when a proxy answers with an HTML page", async () => {
    respond("<html>413 Request Entity Too Large</html>", 413);
    const err = await postJson("/x", {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe("HTTP_413");
    expect((err as ApiError).message).toContain("413");
  });

  it("keeps the server's own message for a normal error envelope", async () => {
    respond(JSON.stringify({ error: { code: "X", message: "Nope." } }), 409);
    await expect(getJson("/x")).rejects.toMatchObject({
      code: "X",
      message: "Nope.",
    });
  });

  it("reports a lost connection as a NETWORK error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    await expect(getJson("/x")).rejects.toMatchObject({ code: "NETWORK" });
  });
});
