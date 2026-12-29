import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:net";
import nodemailer from "nodemailer";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { prisma } from "@/server/db";
import { config } from "@/server/config";
import { processSamlAcs, SamlRejectedError } from "@/modules/auth/saml";
import { createRelayState } from "@/modules/auth/saml/relay-state";
import {
  sendSmtpTest,
  SmtpPasswordRequiredError,
  updateSmtpSettings,
} from "@/modules/email";
import {
  DirectoryPasswordRequiredError,
  LDAP_PRESET,
  testDirectoryConnection,
  updateDirectoryConnection,
  type DirectoryConnectionInput,
} from "@/modules/directory";
import {
  buildSignedSamlResponse,
  uniqueId,
} from "../fixtures/saml/build-response";

/**
 * Security assessment: C-4/L-1/L-2/C-5 (SAML ACS), C-6 (SMTP test) and C-7
 * (directory test) — see the findings list. Each test pins the behaviour
 * that closes the finding.
 */

const OBJECT_ID =
  "http://schemas.microsoft.com/identity/claims/objectidentifier";
const EMAIL =
  "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress";

const createdUserIds: string[] = [];
let actorId: string;

beforeAll(async () => {
  const actor = await prisma.user.create({
    data: {
      email: `secint-actor-${randomUUID()}@editortest.local`,
      displayName: "SecInt Actor",
      firstName: "SecInt",
      lastName: "Actor",
      authProvider: "LOCAL",
      passwordHash: "argon2id$fake$hash$for$testing",
    },
  });
  actorId = actor.id;
  createdUserIds.push(actor.id);
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  await prisma.$disconnect();
});

function signedFor(rid: string, objectId: string, email: string) {
  return buildSignedSamlResponse({
    inResponseTo: rid,
    nameId: objectId,
    attributes: { [OBJECT_ID]: objectId, [EMAIL]: email },
  });
}

describe("SAML ACS redirect target (C-4)", () => {
  const hostile = [
    "/\\evil.example/x",
    "/%5Cevil.example",
    "/\t/evil.example",
    "/%09/evil.example",
    "//evil.example",
    "https://evil.example/",
  ];

  it.each(hostile)(
    "keeps the post-login redirect on the app host for %j",
    async (path) => {
      const rid = uniqueId();
      const objectId = randomUUID();
      const result = await processSamlAcs({
        samlResponse: signedFor(
          rid,
          objectId,
          `saml-${randomUUID()}@authtest.local`,
        ),
        relayState: createRelayState(rid, path),
        browserBinding: rid,
      });
      createdUserIds.push(result.user.id);
      const target = new URL(result.redirectPath, config.APP_URL);
      expect(target.host).toBe(new URL(config.APP_URL).host);
    },
  );
});

describe("SAML login is bound to the browser (L-1)", () => {
  it.each([
    ["no cookie", undefined],
    ["a cookie from another login", "_someone-elses-request-id"],
  ])(
    "rejects a response when the browser presents %s",
    async (_label, cookie) => {
      const rid = uniqueId();
      await expect(
        processSamlAcs({
          samlResponse: signedFor(
            rid,
            randomUUID(),
            `saml-${randomUUID()}@authtest.local`,
          ),
          relayState: createRelayState(rid, "/dashboard"),
          browserBinding: cookie,
        }),
      ).rejects.toMatchObject({ reason: "BROWSER_BINDING_MISMATCH" });
    },
  );
});

describe("SAML replay key comes from the parsed assertion (L-2)", () => {
  it("rejects a response whose XML carries a comment", async () => {
    const rid = uniqueId();
    const objectId = randomUUID();
    const original = buildSignedSamlResponse({
      inResponseTo: rid,
      nameId: objectId,
      attributes: {
        [OBJECT_ID]: objectId,
        [EMAIL]: `saml-${randomUUID()}@authtest.local`,
      },
    });
    // A comment inside the signed content breaks the signature digest, so
    // this is rejected earlier or by the comment guard — either way never accepted.
    const xml = Buffer.from(original, "base64")
      .toString("utf8")
      .replace("<saml:Issuer>", "<!-- x --><saml:Issuer>");
    await expect(
      processSamlAcs({
        samlResponse: Buffer.from(xml, "utf8").toString("base64"),
        relayState: createRelayState(rid, "/"),
        browserBinding: rid,
      }),
    ).rejects.toBeInstanceOf(SamlRejectedError);
  });
});

describe("SAML never re-points an existing account (C-5)", () => {
  it("rejects a different object id for a SAML account's email and leaves the link alone", async () => {
    const linked = randomUUID();
    const email = `saml-linked-${randomUUID()}@authtest.local`;
    const user = await prisma.user.create({
      data: {
        email,
        displayName: "Linked",
        firstName: "Linked",
        lastName: "User",
        authProvider: "SAML",
        externalIdentityId: linked,
      },
    });
    createdUserIds.push(user.id);

    const rid = uniqueId();
    await expect(
      processSamlAcs({
        samlResponse: signedFor(rid, randomUUID(), email),
        relayState: createRelayState(rid, "/"),
        browserBinding: rid,
      }),
    ).rejects.toMatchObject({ reason: "IDENTITY_MISMATCH" });

    const after = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(after.externalIdentityId).toBe(linked);
  });

  it("does the same for a directory user already linked to another identity", async () => {
    const linked = randomUUID();
    const email = `saml-dir-${randomUUID()}@authtest.local`;
    const user = await prisma.user.create({
      data: {
        email,
        displayName: "Dir Linked",
        firstName: "Dir",
        lastName: "Linked",
        authProvider: "LDAP",
        source: "DIRECTORY",
        externalId: randomUUID(),
        externalIdentityId: linked,
      },
    });
    createdUserIds.push(user.id);

    const rid = uniqueId();
    await expect(
      processSamlAcs({
        samlResponse: signedFor(rid, randomUUID(), email),
        relayState: createRelayState(rid, "/"),
        browserBinding: rid,
      }),
    ).rejects.toMatchObject({ reason: "IDENTITY_MISMATCH" });
    const after = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(after.externalIdentityId).toBe(linked);
  });

  it("still links a directory user that has no SAML identity yet", async () => {
    const email = `saml-dir-first-${randomUUID()}@authtest.local`;
    const user = await prisma.user.create({
      data: {
        email,
        displayName: "Dir First",
        firstName: "Dir",
        lastName: "First",
        authProvider: "LDAP",
        source: "DIRECTORY",
        externalId: randomUUID(),
      },
    });
    createdUserIds.push(user.id);
    const objectId = randomUUID();
    const rid = uniqueId();
    const result = await processSamlAcs({
      samlResponse: signedFor(rid, objectId, email),
      relayState: createRelayState(rid, "/"),
      browserBinding: rid,
    });
    expect(result.user.id).toBe(user.id);
    expect(result.user.externalIdentityId).toBe(objectId);
  });
});

describe("SMTP test never sends the stored password elsewhere (C-6)", () => {
  const SECRET = "S3cret-smtp-password";
  const form = {
    enabled: true,
    host: "smtp.stored.local",
    port: 587,
    security: "STARTTLS" as const,
    username: "mailer",
    fromAddress: "no-reply@example.local",
    replyTo: null,
  };
  let original: Awaited<ReturnType<typeof prisma.smtpSettings.findUnique>>;
  const authSeen: Array<{ host: unknown; pass: unknown }> = [];

  beforeAll(async () => {
    original = await prisma.smtpSettings.findUnique({ where: { id: 1 } });
    await updateSmtpSettings({ ...form, password: SECRET }, actorId);
    vi.spyOn(nodemailer, "createTransport").mockImplementation((options) => {
      const o = options as { host?: unknown; auth?: { pass?: unknown } };
      authSeen.push({ host: o.host, pass: o.auth?.pass });
      return {
        sendMail: async () => ({}),
        close: () => undefined,
      } as unknown as ReturnType<typeof nodemailer.createTransport>;
    });
  });

  afterEach(() => {
    authSeen.length = 0;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    if (original) {
      const { id, ...rest } = original;
      void id;
      await prisma.smtpSettings.update({ where: { id: 1 }, data: rest });
    }
  });

  it.each([
    ["host", { host: "attacker.example" }],
    ["port", { port: 2525 }],
    ["security", { security: "NONE" as const }],
    ["username", { username: "someone-else" }],
  ])(
    "requires the password again when the %s changes",
    async (_what, change) => {
      await expect(
        sendSmtpTest(
          { to: "a@example.local", settings: { ...form, ...change } },
          "T",
        ),
      ).rejects.toBeInstanceOf(SmtpPasswordRequiredError);
      expect(authSeen).toEqual([]);
    },
  );

  it("uses a typed password for a changed server, never the stored one", async () => {
    await sendSmtpTest(
      {
        to: "a@example.local",
        settings: { ...form, host: "other.example", password: "typed-now" },
      },
      "T",
    );
    expect(authSeen).toEqual([{ host: "other.example", pass: "typed-now" }]);
  });

  it("still reuses the stored password when the target is unchanged", async () => {
    await sendSmtpTest({ to: "a@example.local", settings: { ...form } }, "T");
    expect(authSeen).toEqual([{ host: "smtp.stored.local", pass: SECRET }]);
  });
});

describe("directory test never sends the stored bind password elsewhere (C-7)", () => {
  const SECRET = "Sup3rS3cretBindPw-9f3a";
  let listener: Server;
  let port: number;
  let connections = 0;
  const received: Buffer[] = [];
  let original: Awaited<
    ReturnType<typeof prisma.directoryConnection.findUnique>
  >;
  let previousInsecure: boolean;

  function connection(
    overrides: Partial<DirectoryConnectionInput> = {},
  ): DirectoryConnectionInput {
    return {
      enabled: true,
      type: "LDAP",
      url: "ldap://127.0.0.1:1",
      startTls: false,
      caCertificate: null,
      bindDn: "cn=svc,dc=example,dc=org",
      userBase: "ou=people,dc=example,dc=org",
      userFilter: LDAP_PRESET.userFilter,
      groupBase: "ou=groups,dc=example,dc=org",
      groupFilter: LDAP_PRESET.groupFilter,
      attributeMap: {
        ...LDAP_PRESET.attributeMap,
        groupMemberDns: [...LDAP_PRESET.attributeMap.groupMemberDns],
      },
      nestedGroups: false,
      syncIntervalMinutes: 60,
      ...overrides,
    };
  }

  beforeAll(async () => {
    previousInsecure = config.ALLOW_INSECURE_LDAP;
    // Plain ldap:// so that, without the fix, a bind (carrying the password
    // in clear BER) would actually reach the listener.
    config.ALLOW_INSECURE_LDAP = true;
    original = await prisma.directoryConnection.findUnique({
      where: { id: 1 },
    });
    await updateDirectoryConnection(
      connection({
        url: "ldap://directory.stored.local:389",
        bindPassword: SECRET,
      }),
      actorId,
    );
    listener = createServer((socket) => {
      connections += 1;
      socket.on("data", (chunk) => {
        received.push(chunk);
        socket.destroy();
      });
      socket.on("error", () => undefined);
    });
    await new Promise<void>((resolve) =>
      listener.listen(0, "127.0.0.1", resolve),
    );
    const address = listener.address();
    port = typeof address === "object" && address ? address.port : 0;
  });

  afterAll(async () => {
    config.ALLOW_INSECURE_LDAP = previousInsecure;
    await new Promise<void>((resolve) => listener.close(() => resolve()));
    if (original) {
      const { id, attributeMap, ...rest } = original;
      void id;
      await prisma.directoryConnection.update({
        where: { id: 1 },
        data: {
          ...rest,
          ...(attributeMap !== null ? { attributeMap } : {}),
        },
      });
    }
  });

  it("requires the bind password again for another server and sends nothing to it", async () => {
    await expect(
      testDirectoryConnection(
        connection({ url: `ldap://127.0.0.1:${port}` }),
        actorId,
      ),
    ).rejects.toBeInstanceOf(DirectoryPasswordRequiredError);

    expect(connections).toBe(0);
    expect(Buffer.concat(received).includes(Buffer.from(SECRET))).toBe(false);
  });

  it.each([
    ["bind DN", { bindDn: "cn=other,dc=example,dc=org" }],
    ["StartTLS", { startTls: true }],
    [
      "CA certificate",
      {
        caCertificate:
          "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----",
      },
    ],
  ])("requires it again when the %s changes", async (_what, change) => {
    await expect(
      testDirectoryConnection(
        connection({ url: "ldap://directory.stored.local:389", ...change }),
        actorId,
      ),
    ).rejects.toBeInstanceOf(DirectoryPasswordRequiredError);
  });

  it("sends a freshly typed password (never the stored one) to the new server", async () => {
    const typed = "typed-in-just-now-77";
    await testDirectoryConnection(
      connection({ url: `ldap://127.0.0.1:${port}`, bindPassword: typed }),
      actorId,
    );
    const bytes = Buffer.concat(received);
    expect(bytes.includes(Buffer.from(typed))).toBe(true);
    expect(bytes.includes(Buffer.from(SECRET))).toBe(false);
  });

  it("audits the test with the target and without any secret", async () => {
    const row = await prisma.auditLog.findFirstOrThrow({
      where: { actorId, action: "DIRECTORY_TEST_RUN" },
      orderBy: { createdAt: "desc" },
    });
    const json = JSON.stringify(row.metadata);
    expect(json).toContain("127.0.0.1");
    expect(json).not.toContain(SECRET);
  });
});
