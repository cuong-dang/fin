/**
 * An error the client gets as is: its status, and its message as the
 * body's `error`. For a refusal deep in a write helper, such as
 * `resolveCategory`'s, which has no `reply` to send one with. The
 * error handler passes the message through for any 4xx status.
 */
export class HttpError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}
