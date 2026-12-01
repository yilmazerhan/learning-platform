/**
 * Local file storage. See ARCHITECTURE.md.
 *
 * Public surface of this module. Other modules and route handlers import
 * from here — never from a file inside this directory directly.
 */
export {
  getFileStorage,
  generateStorageKey,
  withKeySuffix,
  type FileStorage,
} from "./file-storage";
