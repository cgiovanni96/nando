import { describe, expect, it } from "vitest";

import {
  DOCUMENT_TITLE_MAX_LENGTH,
  documentRestoreViolation,
  documentTitleViolation,
} from "./domain";

describe("document title", () => {
  it("accepts an empty title and refuses one over the limit", () => {
    expect(documentTitleViolation("")).toBeNull();
    expect(documentTitleViolation(` ${"a".repeat(DOCUMENT_TITLE_MAX_LENGTH)} `)).toBeNull();
    expect(documentTitleViolation("a".repeat(DOCUMENT_TITLE_MAX_LENGTH + 1))).toMatchObject({
      code: "validation_error",
    });
  });
});

describe("document grace window", () => {
  const deletedAt = new Date("2026-12-01T10:00:00.000Z");

  it("lasts exactly seven days", () => {
    expect(documentRestoreViolation(deletedAt, new Date("2026-12-08T10:00:00.000Z"))).toBeNull();
    expect(documentRestoreViolation(deletedAt, new Date("2026-12-08T10:00:00.001Z"))).toMatchObject(
      { code: "domain_rule_violation" },
    );
  });
});
