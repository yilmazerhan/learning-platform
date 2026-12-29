/**
 * Platform branding: name and logo. Public surface of this module.
 */
export {
  getPlatformName,
  updatePlatformName,
  getLogoInfo,
  readLogo,
  setLogo,
  removeLogo,
  type LogoInfoDto,
} from "./service";
export { platformNameSchema, type PlatformNameInput } from "./validation";
export { receiveLogoUpload } from "./receive-upload";
export {
  getFaviconInfo,
  readDefaultFavicon,
  readFavicon,
  removeFavicon,
  setFavicon,
  type FaviconInfoDto,
} from "./favicon";
