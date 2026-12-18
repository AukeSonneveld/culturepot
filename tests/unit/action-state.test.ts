import { describe, expect, it } from "vitest";
import { userErrorMessage } from "@/lib/action-state";
import { ForbiddenError, InvalidError, NotFoundError, NotMemberError } from "@/server/errors";
import { ExternalError } from "@/server/external/types";

describe("userErrorMessage", () => {
  it("shows domain and external errors to the user", () => {
    expect(userErrorMessage(new ForbiddenError("The last admin cannot be removed"))).toBe(
      "The last admin cannot be removed",
    );
    expect(userErrorMessage(new InvalidError("Comment cannot be empty"))).toBe("Comment cannot be empty");
    expect(userErrorMessage(new NotFoundError("Comment not found"))).toBe("Comment not found");
    expect(userErrorMessage(new NotMemberError())).toMatch(/not a member/);
    expect(userErrorMessage(new ExternalError("tmdb", "Couldn't reach TMDB."))).toBe("Couldn't reach TMDB.");
  });

  it("leaves unexpected errors alone, so they surface", () => {
    expect(userErrorMessage(new Error("connection refused"))).toBeNull();
    expect(userErrorMessage("nope")).toBeNull();
  });
});
