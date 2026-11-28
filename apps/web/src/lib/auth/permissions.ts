/**
 * Permission checks for the web app.
 *
 * The catalogue itself lives in `@sensei/shared` so the Android app and the API
 * can never drift apart: one list, three consumers.
 */
export {
  PERMISSIONS,
  ROLE_PERMISSIONS,
  permissionsForRole,
  roleHasPermission,
} from "@sensei/shared";

export type { Permission } from "@sensei/shared";
