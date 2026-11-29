import { Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { TAB_BAR_PILL_HEIGHT, TAB_SCREEN_BOTTOM_PADDING } from "./theme/tokens";

/**
 * Bottom padding for a sheet or bar that sits on the bottom edge of a Modal.
 *
 * With edge-to-edge on (app.config.ts), React Native 0.81 draws every Android
 * Modal under the navigation bar, so a fixed padding leaves the sheet's last
 * row behind it: 48 dp with 3-button navigation, about 24 dp with gestures.
 * Android gets at least the bar's height plus `gap`; iOS keeps `base` as is.
 */
export function sheetBottomPadding(os: string, base: number, insetBottom: number, gap = 16): number {
  return os === "android" ? Math.max(base, insetBottom + gap) : base;
}

export function useSheetBottomPadding(base: number, gap = 16): number {
  const { bottom } = useSafeAreaInsets();
  return sheetBottomPadding(Platform.OS, base, bottom, gap);
}

/**
 * Android's 3-button navigation bar is 48 dp; gesture navigation reports about
 * 16–32 dp. Anything this tall or taller is treated as a bar of buttons.
 */
const BUTTON_NAV_MIN_INSET = 40;

/** True on Android with 3-button navigation (a bar of buttons, not a gesture handle). */
export function usesButtonNavigation(os: string, insetBottom: number): boolean {
  return os === "android" && insetBottom >= BUTTON_NAV_MIN_INSET;
}

/**
 * Gap between the floating tab bar and the screen's bottom edge.
 *
 * The bar may dip 10 into the iPhone home indicator or Android's gesture
 * handle: both are thin and transparent. Android's 3-button bar is drawn by
 * the system on top of the app, so the tab bar must sit fully above it, or
 * the system bar hides the tab labels.
 */
export function tabBarBottomGap(os: string, insetBottom: number): number {
  if (usesButtonNavigation(os, insetBottom)) return insetBottom + 6;
  return Math.max(insetBottom - 10, 12);
}

/** How far up from the screen's bottom edge the floating tab bar reaches. */
export function tabBarSpace(os: string, insetBottom: number): number {
  return TAB_BAR_PILL_HEIGHT + tabBarBottomGap(os, insetBottom);
}

export function useTabBarBottomGap(): number {
  const { bottom } = useSafeAreaInsets();
  return tabBarBottomGap(Platform.OS, bottom);
}

/**
 * Space the floating tab bar takes at the bottom of a tab screen. Never less
 * than `minimum`, so layouts that were tuned to fixed offsets (cards at
 * bottom: 100, scroll padding 104) stay exactly as they were, and only grow
 * where the bar sits higher (Android 3-button navigation).
 */
export function useTabBarSpace(minimum = 0): number {
  const { bottom } = useSafeAreaInsets();
  return Math.max(minimum, tabBarSpace(Platform.OS, bottom));
}

/**
 * Bottom padding for a tab screen's scroll content: TAB_SCREEN_BOTTOM_PADDING,
 * or more where the tab bar sits higher (Android 3-button navigation).
 */
export function useTabScreenBottomPadding(): number {
  return useTabBarSpace(TAB_SCREEN_BOTTOM_PADDING - 16) + 16;
}
