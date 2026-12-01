/**
 * Courses, versions, sections, lessons, categories. Public surface of this module.
 */
export {
  addInstructor,
  authorizeLessonEdit,
  coursesUsingVideo,
  removeLessonVideo,
  addLesson,
  addSection,
  createCategory,
  createCourse,
  deleteLesson,
  deleteOrArchiveCourse,
  deleteSection,
  getCourse,
  listCategories,
  listCourseOptions,
  searchPeople,
  listCourses,
  removeInstructor,
  renameSection,
  reorderOutline,
  updateCourse,
  updateLesson,
  updateVersion,
  type CourseOptionsDto,
} from "./service";
export * from "./validation";
export type * from "./types";
