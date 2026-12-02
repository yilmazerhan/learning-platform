import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getServerSessionContext } from "@/server/http/request-context";
import { ForbiddenError, loadAuthorizedUser } from "@/modules/authorization";
import { getCourse } from "@/modules/catalog";
import { NotFoundError } from "@/server/http/handler";
import { CourseBuilder } from "./course-builder";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("editor");
  return { title: t("metaTitle") };
}

export default async function EditCoursePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getServerSessionContext();
  if (!session) redirect("/login");
  const authz = await loadAuthorizedUser(session.user.id);
  if (!authz.permissions.has("COURSE_VIEW")) notFound();
  const { id } = await params;
  // Someone else's course is a plain 404, the same as one that does not exist.
  try {
    await getCourse(authz, id);
  } catch (err) {
    if (err instanceof ForbiddenError || err instanceof NotFoundError)
      notFound();
    throw err;
  }
  return (
    <CourseBuilder
      courseId={id}
      currentUserId={session.user.id}
      canTuneAttempts={authz.permissions.has("COURSE_MANAGE_ALL")}
    />
  );
}
