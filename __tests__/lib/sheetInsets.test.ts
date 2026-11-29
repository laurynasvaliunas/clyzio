import { sheetBottomPadding, tabBarBottomGap, tabBarSpace, usesButtonNavigation } from "../../lib/sheetInsets";

// Android draws every Modal under the navigation bar (edge-to-edge), so a
// sheet's bottom padding must clear the bar; iOS keeps what it had.
describe("sheetBottomPadding", () => {
  it("keeps iOS exactly as it was, home indicator or not", () => {
    expect(sheetBottomPadding("ios", 40, 34)).toBe(40);
    expect(sheetBottomPadding("ios", 24, 0)).toBe(24);
  });

  it("clears Android's 3-button navigation bar (48 dp)", () => {
    expect(sheetBottomPadding("android", 40, 48)).toBe(64);
    expect(sheetBottomPadding("android", 24, 48)).toBe(64);
  });

  it("keeps the sheet's own padding when it already clears gesture navigation", () => {
    expect(sheetBottomPadding("android", 40, 24)).toBe(40);
    expect(sheetBottomPadding("android", 24, 0)).toBe(24);
  });

  it("takes a custom gap", () => {
    expect(sheetBottomPadding("android", 12, 48, 8)).toBe(56);
  });
});

// The floating tab bar may dip into the iPhone home indicator or Android's
// gesture handle, but must sit fully above Android's 3-button bar, which the
// system draws on top of the app (it hid the tab labels).
describe("tabBarBottomGap / tabBarSpace", () => {
  it("keeps iPhone and gesture navigation exactly as before", () => {
    expect(tabBarBottomGap("ios", 34)).toBe(24);
    expect(tabBarBottomGap("ios", 0)).toBe(12);
    expect(tabBarBottomGap("android", 24)).toBe(14);
    expect(tabBarBottomGap("android", 0)).toBe(12);
    expect(tabBarSpace("ios", 34)).toBe(86);
    expect(tabBarSpace("android", 24)).toBe(76);
  });

  it("lifts the bar fully above Android's 3-button navigation", () => {
    expect(usesButtonNavigation("android", 48)).toBe(true);
    expect(tabBarBottomGap("android", 48)).toBe(54);
    expect(tabBarSpace("android", 48)).toBe(116);
  });

  it("never treats iOS or a gesture handle as 3-button navigation", () => {
    expect(usesButtonNavigation("ios", 48)).toBe(false);
    expect(usesButtonNavigation("android", 32)).toBe(false);
  });
});
