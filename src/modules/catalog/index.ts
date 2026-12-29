/**
 * Courses, versions, sections, lessons, categories. Public surface of this module.
 */
export {
  courseDeletionImpact,
  purgeCourse,
  type CourseDeletionImpactDto,
} from "./purge";
export {
  addInstructor,
  authorizeLessonEdit,
  lockCourse,
  coursesUsingVideo,
  videoUsedByLockedVersion,
  removeLessonVideo,
  addLesson,
  addSection,
  createCategory,
  createCourse,
  deleteCategory,
  updateCategory,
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
export {
  compareVersions,
  getWorkflow,
  openDraftVersion,
  publishIssues,
  transitionVersion,
  type TransitionInput,
  type VersionDiffDto,
  type VersionSummaryDto,
  type WorkflowDto,
} from "./versions";
export {
  WORKFLOW_ACTIONS,
  actionsFrom,
  nextStatus,
  type WorkflowAction,
} from "./workflow";
export {
  getCatalogCourse,
  listCatalog,
  type CatalogCourseDto,
  type CatalogDetailDto,
  type CatalogFilter,
} from "./browse";
export * from "./validation";
export type * from "./types";
