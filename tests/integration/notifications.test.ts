import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import {
  writeNotification,
  listNotifications,
  getUnreadCount,
  markRead,
  markAllRead,
  getPreferences,
  updatePreferences,
  NOTIFICATION_TYPES,
} from "@/modules/notifications";
import { NotFoundError } from "@/server/http/handler";

/**
 * Notifications: `writeNotification` is the one write path, it honours the
 * per-type preference (in-app and e-mail are separate switches), and a
 * recipient can only ever read or mark their own rows.
 */

const createdUserIds: string[] = [];

afterAll(async () => {
  if (createdUserIds.length) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await prisma.$disconnect();
});

async function createUser(name: string) {
  const user = await prisma.user.create({
    data: {
      email: `notif-${randomUUID()}@editortest.local`,
      displayName: name,
      firstName: name,
      lastName: "Test",
      authProvider: "LOCAL",
      passwordHash: "argon2id$fake$hash$for$testing",
    },
  });
  createdUserIds.push(user.id);
  return user;
}

function assignment(recipientId: string, title = "Bilgi Güvenliği") {
  return {
    recipientId,
    type: "ASSIGNMENT_CREATED" as const,
    title: `Yeni atama: ${title}`,
    body: "Size bir eğitim atandı.",
    entityType: "course",
    entityId: randomUUID(),
  };
}

describe("writeNotification", () => {
  it("writes one in-app row per call", async () => {
    const user = await createUser("Writer");
    await writeNotification(assignment(user.id));
    const rows = await listNotifications(user.id, "all");
    expect(rows).toHaveLength(1);
    expect(rows[0].type).toBe("ASSIGNMENT_CREATED");
    expect(rows[0].readAt).toBeNull();
  });

  it("skips the in-app write when the type's in-app preference is off", async () => {
    const user = await createUser("Opted out");
    await updatePreferences(user.id, [
      { type: "ASSIGNMENT_CREATED", inAppEnabled: false },
    ]);
    await writeNotification(assignment(user.id));
    expect(await listNotifications(user.id, "all")).toHaveLength(0);
  });

  it("queues an e-mail log only while the e-mail preference is on", async () => {
    const on = await createUser("Email on");
    const off = await createUser("Email off");
    await updatePreferences(off.id, [
      { type: "ASSIGNMENT_CREATED", emailEnabled: false },
    ]);
    const email = {
      templateKey: "assignment_cancelled",
      variables: { courseTitle: "X" },
    };
    await writeNotification({ ...assignment(on.id), email });
    await writeNotification({ ...assignment(off.id), email });

    expect(
      await prisma.emailLog.count({ where: { toAddress: on.email } }),
    ).toBe(1);
    expect(
      await prisma.emailLog.count({ where: { toAddress: off.email } }),
    ).toBe(0);
  });
});

describe("reading and marking", () => {
  it("counts unread, filters, marks one and all as read", async () => {
    const user = await createUser("Reader");
    await writeNotification(assignment(user.id, "A"));
    await writeNotification(assignment(user.id, "B"));
    expect(await getUnreadCount(user.id)).toBe(2);

    const [first] = await listNotifications(user.id, "all");
    await markRead(first.id, user.id);
    expect(await getUnreadCount(user.id)).toBe(1);
    expect(await listNotifications(user.id, "unread")).toHaveLength(1);

    await markAllRead(user.id);
    expect(await getUnreadCount(user.id)).toBe(0);
  });

  it("404s marking someone else's notification as read", async () => {
    const owner = await createUser("Owner");
    const other = await createUser("Other");
    await writeNotification(assignment(owner.id));
    const [row] = await listNotifications(owner.id, "all");
    await expect(markRead(row.id, other.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe("preferences", () => {
  it("defaults every type to on and persists updates", async () => {
    const user = await createUser("Prefs");
    const defaults = await getPreferences(user.id);
    expect(defaults.map((p) => p.type).sort()).toEqual(
      [...NOTIFICATION_TYPES].sort(),
    );
    expect(defaults.every((p) => p.inAppEnabled && p.emailEnabled)).toBe(true);

    const updated = await updatePreferences(user.id, [
      { type: "ASSIGNMENT_OVERDUE", emailEnabled: false },
    ]);
    const overdue = updated.find((p) => p.type === "ASSIGNMENT_OVERDUE");
    expect(overdue).toMatchObject({ inAppEnabled: true, emailEnabled: false });
  });
});
