/**
 * The working demo stores RBI's text, so it only runs where NIYAM_DEMO=on (local and login-protected previews).
 * Everywhere else the site is a project page that ships none of that text, until RBI permits hosting it.
 */
export const DEMO = process.env.NIYAM_DEMO === "on";
