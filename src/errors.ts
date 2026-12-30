/**
 * An error whose message is safe and useful to show directly to a Discord user.
 * Unexpected errors are logged and replaced with a generic message instead.
 */
export class UserError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserError";
  }
}
