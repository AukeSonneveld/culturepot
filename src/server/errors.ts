export type DomainErrorCode = "not_member" | "forbidden" | "invalid" | "not_found";

/** Base class for errors the UI maps to a message or status (see `code`). */
export class DomainError extends Error {
  constructor(
    readonly code: DomainErrorCode,
    message: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

/** The user is not an active member of the community. */
export class NotMemberError extends DomainError {
  constructor(message = "You are not a member of this community") {
    super("not_member", message);
  }
}

/** The user is a member but may not do this (e.g. not an admin, not the author). */
export class ForbiddenError extends DomainError {
  constructor(message = "You are not allowed to do this") {
    super("forbidden", message);
  }
}

/** The input breaks a rule (e.g. rating out of range, reply to a reply). */
export class InvalidError extends DomainError {
  constructor(message: string) {
    super("invalid", message);
  }
}

export class NotFoundError extends DomainError {
  constructor(message = "Not found") {
    super("not_found", message);
  }
}

export function isDomainError(error: unknown): error is DomainError {
  return error instanceof DomainError;
}
