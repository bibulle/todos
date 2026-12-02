// Version de l'interface chargée dans le navigateur (mise à jour par release-please dans frontend/package.json).
import pkg from '../../package.json';

export const APP_VERSION: string = pkg.version;

/** Vrai si `server` est une version publiée (x.y.z) différente de celle de l'interface chargée. */
export function isNewerBuild(server: string | undefined, loaded = APP_VERSION): boolean {
  const semver = /^\d+\.\d+\.\d+$/;
  return !!server && semver.test(server) && semver.test(loaded) && server !== loaded;
}
