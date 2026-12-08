/**
 * Single source of truth for INFI-TAC web/PWA version & GitHub repository metadata.
 * Kept in sync with package.json, android/app/build.gradle, and version.json by scripts/release.py.
 */
export const APP_VERSION = '1.5.1';
export const APP_VERSION_CODE = 16;
export const GITHUB_OWNER = 'exsaopig';
export const GITHUB_REPO = 'INFI-TAC';
export const GITHUB_REPO_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}`;
export const GITHUB_RELEASES_URL = `${GITHUB_REPO_URL}/releases`;
