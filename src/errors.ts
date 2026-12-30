/**
 * Application error types.
 *
 * `UserError` separates expected, actionable failures (missing permissions,
 * validation mistakes, closed tickets) from unexpected programming/API errors.
 * Interaction handlers show UserError messages to Discord users and replace
 * anything else with a generic response after logging the details.
 */

/**
 * An error whose message is safe and useful to show directly to a Discord user.
 * Unexpected errors are logged and replaced with a generic message instead.
 */
export class UserError extends Error {
  constructor(message: string) {
    super(message);
    // Setting `name` keeps stack traces and logs readable.
    this.name = "UserError";
  }
}
