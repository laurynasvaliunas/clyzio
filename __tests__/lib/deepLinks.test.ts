import { buildLink, buildWebLink, parseLink, toRoutePath } from "../../lib/deepLinks";
import { redirectSystemPath } from "../../app/+native-intent";

// The app's own links (`clyzio://…`) and the universal links
// (`https://clyzio.com/…`) must resolve to the same screens. The custom
// scheme parses its first segment as the URL's host, which used to send
// every `clyzio://` link to "unknown".
describe("parseLink", () => {
  it("reads custom-scheme links, whose first segment is the URL host", () => {
    expect(parseLink("clyzio://ride/abc-123")).toEqual({ type: "ride", id: "abc-123" });
    expect(parseLink("clyzio://profile/u-9")).toEqual({ type: "profile", id: "u-9" });
    expect(parseLink("clyzio://invite/CODE42")).toEqual({ type: "invite", code: "CODE42" });
    expect(parseLink("clyzio://join/Tok3nCase")).toEqual({ type: "join", token: "Tok3nCase" });
  });

  it("reads the same targets from universal links", () => {
    expect(parseLink("https://clyzio.com/ride/abc-123")).toEqual({ type: "ride", id: "abc-123" });
    expect(parseLink("https://clyzio.com/invite/CODE42")).toEqual({ type: "invite", code: "CODE42" });
    expect(parseLink("https://clyzio.com/join?token=Tok3n")).toEqual({ type: "join", token: "Tok3n" });
  });

  it("recognises the password-recovery link in both forms", () => {
    expect(parseLink("clyzio://reset-password#access_token=a&refresh_token=b")).toEqual({ type: "reset" });
    expect(parseLink("clyzio://reset-password?error_description=x")).toEqual({ type: "reset" });
    expect(parseLink("https://clyzio.com/reset-password")).toEqual({ type: "reset" });
  });

  it("takes the join token from the query when the path has none", () => {
    expect(parseLink("clyzio://join?token=Tok3n")).toEqual({ type: "join", token: "Tok3n" });
  });

  it("still reads a triple-slash custom link, which has no host", () => {
    expect(parseLink("clyzio:///ride/abc-123")).toEqual({ type: "ride", id: "abc-123" });
  });

  it("round-trips every link the app shares", () => {
    const targets = [
      { type: "ride", id: "abc-123" },
      { type: "profile", id: "u-9" },
      { type: "invite", code: "CODE42" },
    ] as const;
    for (const t of targets) {
      expect(parseLink(buildLink(t))).toEqual(t);
      expect(parseLink(buildWebLink(t))).toEqual(t);
    }
  });

  it("leaves links it doesn't know as unknown", () => {
    expect(parseLink("clyzio://ride").type).toBe("unknown");
    expect(parseLink("clyzio://something/else").type).toBe("unknown");
    expect(parseLink("exp+clyzio://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081").type).toBe("unknown");
  });
});

describe("redirectSystemPath (app/+native-intent)", () => {
  it("sends custom-scheme links to the real routes", () => {
    expect(redirectSystemPath({ path: "clyzio://ride/abc-123", initial: true })).toBe("/trip/abc-123");
    expect(redirectSystemPath({ path: "clyzio://invite/CODE42", initial: false })).toBe("/(auth)/onboarding?ref=CODE42");
    expect(redirectSystemPath({ path: "clyzio://join/Tok3n", initial: true })).toBe("/join?token=Tok3n");
    expect(toRoutePath(parseLink("clyzio://reset-password#access_token=a"))).toBe("/reset-password");
  });

  it("passes the dev-client launcher URL through untouched", () => {
    const devUrl = "exp+clyzio://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081";
    expect(redirectSystemPath({ path: devUrl, initial: true })).toBe(devUrl);
  });
});
