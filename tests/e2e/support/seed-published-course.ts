/** Publishes a course (one lesson, READY video row) for the e2e suite; prints its id. Usage: tsx seed-published-course.ts <title> */
import { prisma } from "@/server/db";
import { loadAuthorizedUser } from "@/modules/authorization";
import { publishedCourse } from "../../support/courses";

(async () => {
  const teacher = await prisma.user.findUniqueOrThrow({
    where: { email: "jane.manager@example.local" },
  });
  const course = await publishedCourse(
    await loadAuthorizedUser(teacher.id),
    process.argv[2],
    {
      description: "E2E için hazırlanmış kurs.",
      outcomes: ["Kuralları bilir"],
    },
  );
  console.log(`COURSE_ID=${course.id}`);
  await prisma.$disconnect();
})();
