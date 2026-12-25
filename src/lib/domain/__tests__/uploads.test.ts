import { describe, expect, it } from "vitest";
import path from "path";
import {
  canAccessApplicationDeck,
  validateUploadKeySegments,
} from "@/lib/domain/uploads";

describe("validateUploadKeySegments", () => {
  const root = path.resolve("/tmp/test-local-uploads");

  it("accepts clean nested PDF keys", () => {
    const res = validateUploadKeySegments(
      ["4cd", "2027", "app_123-initial-1700000000.pdf"],
      root
    );
    expect(res.ok).toBe(true);
    expect(res.normalizedKey).toBe("4cd/2027/app_123-initial-1700000000.pdf");
    expect(res.urlPath).toBe(
      "/api/uploads/4cd/2027/app_123-initial-1700000000.pdf"
    );
  });

  it("rejects parent directory traversal and encoded traversal attempts", () => {
    expect(validateUploadKeySegments(["..", "etc", "passwd"], root).ok).toBe(
      false
    );
    expect(
      validateUploadKeySegments(["4cd", "..", "..", ".env.local"], root).ok
    ).toBe(false);
    expect(
      validateUploadKeySegments(["%2e%2e", "secret.pdf"], root).ok
    ).toBe(false);
    expect(
      validateUploadKeySegments(["4cd", "foo..bar.pdf"], root).ok
    ).toBe(false);
    expect(
      validateUploadKeySegments(["4cd", "sub\\file.pdf"], root).ok
    ).toBe(false);
    expect(validateUploadKeySegments([], root).ok).toBe(false);
  });
});

describe("canAccessApplicationDeck", () => {
  const baseRoles = {
    isSuperAdmin: false,
    isTenantAdmin: false,
    isCycleAdmin: false,
    isAssignedScreener: false,
    isActiveScreener: false,
    isActiveJudge: false,
    hasRecused: false,
  };

  it("allows lead applicant and tenant/platform admins", () => {
    expect(
      canAccessApplicationDeck({
        ...baseRoles,
        userId: "user_lead",
        deckKind: "initial",
        application: { leadUserId: "user_lead", status: "submitted" },
      })
    ).toBe(true);

    expect(
      canAccessApplicationDeck({
        ...baseRoles,
        userId: "user_admin",
        isTenantAdmin: true,
        deckKind: "final",
        application: { leadUserId: "user_lead", status: "finalist" },
      })
    ).toBe(true);

    expect(
      canAccessApplicationDeck({
        ...baseRoles,
        userId: "user_super",
        isSuperAdmin: true,
        deckKind: "initial",
        application: { leadUserId: "user_lead", status: "draft" },
      })
    ).toBe(true);
  });

  it("keeps both decks from a screener or judge who recused, but not from the owner or an admin", () => {
    const application = { leadUserId: "user_lead", status: "finalist" };
    for (const deckKind of ["initial", "final"] as const) {
      const open = (roles: object, userId = "user_panel") =>
        canAccessApplicationDeck({ ...baseRoles, userId, deckKind, application, ...roles });
      const panelist = { isAssignedScreener: true, isActiveScreener: true, isActiveJudge: true };
      expect(open(panelist)).toBe(true);
      expect(open({ ...panelist, hasRecused: true })).toBe(false);
      expect(open({ hasRecused: true, isTenantAdmin: true })).toBe(true);
      expect(open({ hasRecused: true }, "user_lead")).toBe(true);
    }
  });

  it("denies unrelated authenticated users", () => {
    expect(
      canAccessApplicationDeck({
        ...baseRoles,
        userId: "user_stranger",
        deckKind: "initial",
        application: { leadUserId: "user_lead", status: "submitted" },
      })
    ).toBe(false);

    expect(
      canAccessApplicationDeck({
        ...baseRoles,
        userId: "user_stranger",
        deckKind: "final",
        application: { leadUserId: "user_lead", status: "finalist" },
      })
    ).toBe(false);
  });

  it("allows assigned or active screeners for initial decks, but only assigned screeners for final decks", () => {
    expect(
      canAccessApplicationDeck({
        ...baseRoles,
        userId: "user_scr",
        isActiveScreener: true,
        deckKind: "initial",
        application: { leadUserId: "user_lead", status: "under_review" },
      })
    ).toBe(true);

    expect(
      canAccessApplicationDeck({
        ...baseRoles,
        userId: "user_scr",
        isActiveScreener: true,
        isAssignedScreener: false,
        deckKind: "final",
        application: { leadUserId: "user_lead", status: "finalist" },
      })
    ).toBe(false);

    expect(
      canAccessApplicationDeck({
        ...baseRoles,
        userId: "user_scr",
        isAssignedScreener: true,
        deckKind: "final",
        application: { leadUserId: "user_lead", status: "finalist" },
      })
    ).toBe(true);
  });

  it("allows active judges only for finalists' final decks (or initial fallback when no final deck exists)", () => {
    expect(
      canAccessApplicationDeck({
        ...baseRoles,
        userId: "user_judge",
        isActiveJudge: true,
        deckKind: "final",
        application: {
          leadUserId: "user_lead",
          status: "finalist",
          finalDeckUrl: "/api/uploads/4cd/2027/final.pdf",
        },
      })
    ).toBe(true);

    expect(
      canAccessApplicationDeck({
        ...baseRoles,
        userId: "user_judge",
        isActiveJudge: true,
        deckKind: "initial",
        application: {
          leadUserId: "user_lead",
          status: "submitted",
        },
      })
    ).toBe(false);

    expect(
      canAccessApplicationDeck({
        ...baseRoles,
        userId: "user_judge",
        isActiveJudge: true,
        deckKind: "initial",
        application: {
          leadUserId: "user_lead",
          status: "finalist",
          finalDeckUrl: "/api/uploads/4cd/2027/final.pdf",
        },
      })
    ).toBe(false);

    expect(
      canAccessApplicationDeck({
        ...baseRoles,
        userId: "user_judge",
        isActiveJudge: true,
        deckKind: "initial",
        application: {
          leadUserId: "user_lead",
          status: "finalist",
          finalDeckUrl: null,
        },
      })
    ).toBe(true);
  });
});
