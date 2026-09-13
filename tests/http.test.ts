import { describe, it, expect } from "vitest";
import { isAuthorized } from "../src/http.js";

describe("isAuthorized", () => {
  it("accepts an exact Bearer token match", () => {
    expect(isAuthorized("Bearer secret123", "secret123")).toBe(true);
  });

  it("rejects a missing Authorization header", () => {
    expect(isAuthorized(undefined, "secret123")).toBe(false);
  });

  it("rejects the wrong scheme", () => {
    expect(isAuthorized("Basic secret123", "secret123")).toBe(false);
  });

  it("rejects a wrong or empty token", () => {
    expect(isAuthorized("Bearer wrong", "secret123")).toBe(false);
    expect(isAuthorized("Bearer ", "secret123")).toBe(false);
  });
});
