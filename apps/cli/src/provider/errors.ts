/** A user-facing error whose message never references internal libraries. */
export class IshError extends Error {
  constructor(
    message: string,
    readonly hint?: string,
  ) {
    super(message);
    this.name = "IshError";
  }
}
