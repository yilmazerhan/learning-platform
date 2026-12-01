/** Read side for videos: status for the builder, and the access check for who may see it. */
import { prisma } from "@/server/db";
import { NotFoundError } from "@/server/http/handler";
import { can, type AuthorizedUser } from "@/modules/authorization";
import { coursesUsingVideo } from "@/modules/catalog";
import { isEnrolledForVideo } from "@/modules/enrollment";
import { listSubtitles, type SubtitleDto } from "./subtitles";

export interface VideoDto {
  id: string;
  status: "UPLOADED" | "PROCESSING" | "READY" | "FAILED";
  progressPercent: number;
  durationSec: number | null;
  width: number | null;
  height: number | null;
  originalName: string;
  renditions: { height: number; bandwidth: number }[];
  error: string | null;
  subtitles: SubtitleDto[];
}

/**
 * Who may see a video: its uploader, the instructors of a course that uses it
 * (and admins), and participants enrolled in a version that contains it.
 */
export async function canAccessVideo(
  authz: AuthorizedUser,
  video: { id: string; uploaderId: string },
): Promise<boolean> {
  if (video.uploaderId === authz.id) return true;
  const courses = await coursesUsingVideo(video.id);
  if (
    courses.some((c) =>
      can(authz, "COURSE_VIEW", {
        kind: "course",
        ownerId: c.ownerId,
        instructorIds: c.instructorIds,
      }),
    )
  ) {
    return true;
  }
  // A participant sees the videos of the version they are enrolled in.
  return isEnrolledForVideo(authz.id, video.id);
}

/** Instructors of a course using the video (or admins) may see its processing state. Anyone else gets 404. */
export async function getVideoForEditor(
  authz: AuthorizedUser,
  videoId: string,
): Promise<VideoDto> {
  const video = await prisma.video.findUnique({ where: { id: videoId } });
  if (!video) throw new NotFoundError();
  if (!(await canAccessVideo(authz, video))) throw new NotFoundError();
  return {
    id: video.id,
    status: video.status,
    progressPercent: video.progressPercent,
    durationSec: video.durationSec,
    width: video.width,
    height: video.height,
    originalName: video.originalName,
    renditions: video.renditions as { height: number; bandwidth: number }[],
    error: video.error,
    subtitles: await listSubtitles(videoId),
  };
}
