/**
 * Barrel module for all embed builders.
 *
 * Each embed lives in its own file so formatting changes stay isolated; callers
 * can import the ones they need from this directory index.
 */
export { buildCloseLogEmbed } from "./close-log.js";
export { buildCloseNoticeEmbed } from "./close-notice.js";
export { buildCloseResultEmbed } from "./close-result.js";
export { buildConfigEmbed } from "./config.js";
export { buildErrorEmbed } from "./error.js";
export { buildPanelEmbed } from "./panel.js";
export { buildPanelPostedEmbed } from "./panel-posted.js";
export { buildSecurityAlertEmbed } from "./security-alert.js";
export { buildStatsEmbed } from "./stats.js";
export { buildTicketEmbed } from "./ticket.js";
export { buildTicketOpenedEmbed } from "./ticket-opened.js";
export { buildRegularTicketEmbed } from "./ticket-regular.js";
