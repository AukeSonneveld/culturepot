import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import PrivacyPage from "@/app/privacy/page";
import { CONTACT_EMAIL } from "@/lib/contact";

// If the page ever touched the session, these would throw: it must render signed out.
vi.mock("@/auth", () => ({ auth: () => { throw new Error("privacy page must not read the session"); } }));
vi.mock("@/server/viewer", () => ({ getViewer: () => { throw new Error("privacy page must not require a member"); } }));

describe("/privacy", () => {
  it("renders without a session and names the contact address", () => {
    const html = renderToStaticMarkup(createElement(PrivacyPage));
    expect(html).toContain("Privacy");
    expect(html).toContain(`mailto:${CONTACT_EMAIL}`);
    expect(html).toContain("No ads and no tracking");
  });
});
