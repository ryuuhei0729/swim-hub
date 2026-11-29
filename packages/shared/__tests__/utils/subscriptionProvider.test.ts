import { describe, expect, it } from "vitest";
import { toSubscriptionProvider } from "../../utils/subscriptionProvider";

describe("toSubscriptionProvider", () => {
  it("stripe はそのまま", () => {
    expect(toSubscriptionProvider("stripe")).toBe("stripe");
  });

  it("DB の正しい綴り revenuecat を revenuecat にする", () => {
    expect(toSubscriptionProvider("revenuecat")).toBe("revenuecat");
  });

  it("旧綴り revenucat も revenuecat として扱う", () => {
    expect(toSubscriptionProvider("revenucat")).toBe("revenuecat");
  });

  it("null・未知の値は null", () => {
    expect(toSubscriptionProvider(null)).toBeNull();
    expect(toSubscriptionProvider(undefined)).toBeNull();
    expect(toSubscriptionProvider("paypal")).toBeNull();
  });
});
