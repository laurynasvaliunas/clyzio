import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  View,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Animated,
  Image,
} from "react-native";
import { Text } from "../../components/ui/AppText";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter, useFocusEffect } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { LevelGem } from "../../components/three";
import { KeyboardScroll, ADDRESS_FIELD_OFFSET } from "../../components/ui/KeyboardScroll";
import { GlowBackdrop } from "../../components/ui";
import { LogOut, Check, Settings, CalendarRange } from "lucide-react-native";
import { supabase } from "../../lib/supabase";
import { signOut } from "../../lib/signOut";
import { useTheme } from "../../contexts/ThemeContext";
import { getThemeColors } from "../../lib/theme";
import { useTabScreenBottomPadding } from "../../lib/sheetInsets";
import { useToast } from "../../contexts/ToastContext";
import ProfileEditor from "../../components/ProfileEditor";
import CommuteMixEditor, {
  type CommuteHabit,
  computeBaseline,
} from "../../components/CommuteMixEditor";
import { elevation as ELEVATION } from "../../lib/theme/tokens";

// Editorial reskin — local palette re-pointed onto the warm "paper" system.
const COLORS = {
  textMuted: "#5B6B7A",   // WCAG-AA muted text (#8B989C is 2.97:1 on white)
  primary: "#007C89",   // cyan
  primaryDark: "#0B2540",// teal-2
  accent: "#F59E0B",    // sun
  dark: "#0B2540",      // teal
  light: "#E3FAFB",     // cyan-fog
  background: "#F4FAFB",// paper
  white: "#FFFFFF",     // ivory
  gray: "#8B989C",      // ink-4
  black: "#0B2540",     // ink
  red: "#DC2626",       // clay
  transparent: "transparent",
};

/**
 * Get eco level badge based on baseline CO₂
 */
function getEcoLevel(baseline: number | null) {
  if (baseline === null) return { label: "Not set", color: COLORS.textMuted };
  if (baseline === 0) return { label: "Zero Hero!", color: COLORS.accent };
  if (baseline < 0.04) return { label: "Eco Champion!", color: COLORS.accent };
  if (baseline < 0.08) return { label: "Green Warrior!", color: COLORS.primary };
  if (baseline < 0.12) return { label: "Good Progress!", color: COLORS.primary };
  return { label: "Getting Started", color: COLORS.textMuted };
}

/** Gem tier for the 3D crown, from the same baseline bands as getEcoLevel. */
function gemTier(baseline: number | null): number {
  if (baseline === null || baseline >= 0.12) return 1;
  if (baseline === 0) return 9;
  if (baseline < 0.04) return 7;
  if (baseline < 0.08) return 5;
  return 4;
}

/**
 * ScoreCard - Displays CO₂ baseline score with glow effect
 */
interface ScoreCardProps {
  /** null = the user hasn't set a commute mix yet — show a prompt, not a number. */
  baseline: number | null;
  scaleAnim: Animated.Value;
  glowOpacity: Animated.AnimatedInterpolation<string | number>;
  ecoLevel: { label: string; color: string };
}

function ScoreCard({ baseline, scaleAnim, glowOpacity, ecoLevel }: ScoreCardProps) {
  return (
    <View style={styles.scoreCardContainer}>
      <Animated.View style={[styles.scoreGlow, { opacity: glowOpacity }]} />
      <LinearGradient
        colors={["#00838F", "#00626D"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.scoreCard}
      >
        {/* A floating 3D gem whose colour climbs with the eco tier. */}
        <LevelGem level={gemTier(baseline)} style={styles.scoreGem} />
        <Text style={styles.scoreLabel}>Your carbon baseline</Text>
        {baseline === null ? (
          <>
            {/* Previously this rendered a hardcoded 0.192 kg/km (petrol car)
                as if it were the user's measured baseline. */}
            <Text style={styles.scoreEmpty}>Not set yet</Text>
            <Text style={styles.scoreUnit}>
              Pick your weekly commute mix below to set it
            </Text>
          </>
        ) : (
          <>
            <Animated.Text style={[styles.scoreValue, { transform: [{ scale: scaleAnim }] }]}>
              {baseline.toFixed(3)}
            </Animated.Text>
            <Text style={styles.scoreUnit}>kg CO₂ per km</Text>
            <View style={styles.levelBadge}>
              <Text style={styles.levelText}>{ecoLevel.label}</Text>
            </View>
          </>
        )}
      </LinearGradient>
    </View>
  );
}

/**
 * ProfileScreen - User profile and commute baseline configuration
 * Allows users to set their weekly commute habits and calculate CO₂ baseline
 */
export default function ProfileScreen() {
  const router = useRouter();
  const { isDark } = useTheme();
  const TC = getThemeColors(isDark);
  // Clears the floating tab bar, which sits higher with Android 3-button navigation.
  const bottomPad = useTabScreenBottomPadding();
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  // DATA-LOSS GUARD: the mix is only ever written after a confirmed load.
  // Saving an unloaded (empty) mix used to wipe commuting_habits and null the
  // baseline whenever the read failed.
  const [mixLoaded, setMixLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [habits, setHabits] = useState<CommuteHabit[]>([]);
  const [baseline, setBaseline] = useState<number | null>(null);
  // Last persisted mix, so a focus reload doesn't discard unsaved edits.
  const habitsRef = useRef<CommuteHabit[]>(habits);
  habitsRef.current = habits;
  const savedHabitsRef = useRef<string | null>(null);
  /** Stored baseline_co2 — first-run setup sets it from the picked modes
   *  without any days, so it stands until the weekly mix has days. */
  const storedBaselineRef = useRef<number | null>(null);
  const scaleAnim = useRef(new Animated.Value(1)).current;
  const glowAnim = useRef(new Animated.Value(0)).current;

  /**
   * Persist the weekly commute mix + derived baseline.
   *
   * Runs as part of ProfileEditor's single Save (passed as `onExtraSave`), so
   * the screen has ONE save button instead of the two competing ones that used
   * to sit two screens apart — editing the top half then tapping the bottom
   * button silently discarded those edits.
   *
   * Throws on failure so ProfileEditor reports it instead of showing success.
   */
  const persistCommuteMix = useCallback(async () => {
    // The mix section is replaced by a retry card when it failed to load, so
    // there is nothing the user could have meant to save here.
    if (!mixLoaded) return;

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error("Please sign in first");

    const { error } = await supabase
      .from("profiles")
      .update({ commuting_habits: habits, baseline_co2: baseline })
      .eq("id", user.id);

    if (error) throw error;
    savedHabitsRef.current = JSON.stringify(habits);
  }, [habits, baseline, mixLoaded]);

  /**
   * Sign out user and redirect to login
   */
  const handleSignOut = useCallback(async () => {
    await signOut();
    router.replace("/(auth)/login");
  }, [router]);

  /**
   * Load the commute mix + baseline. Identity/avatar/company are owned by
   * ProfileEditor, so this only reads what this screen renders.
   */
  const loadData = useCallback(async () => {
    // Focus reload: keep the user's unsaved mix edits instead of overwriting
    // them with the stored copy.
    if (
      savedHabitsRef.current !== null &&
      JSON.stringify(habitsRef.current) !== savedHabitsRef.current
    ) {
      return;
    }
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const { data: profile, error } = await supabase
          .from("profiles")
          .select("commuting_habits, baseline_co2")
          .eq("id", user.id)
          .maybeSingle();

        if (error || !profile) {
          setLoadError(true);
        } else {
          const loaded = Array.isArray(profile.commuting_habits)
            ? (profile.commuting_habits as CommuteHabit[])
            : [];
          storedBaselineRef.current = profile.baseline_co2 ?? null;
          setHabits(loaded);
          savedHabitsRef.current = JSON.stringify(loaded);
          if (profile.baseline_co2 != null) setBaseline(profile.baseline_co2);
          setLoadError(false);
          setMixLoaded(true);
        }
      }
    } catch (error) {
      console.error("Error loading data:", error);
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData]),
  );

  // Recompute the baseline whenever the mix changes, and give the number a
  // small pulse so the change is noticeable. A mix without days keeps the
  // stored baseline (from setup) instead of wiping it on the next save.
  useEffect(() => {
    setBaseline(computeBaseline(habits) ?? storedBaselineRef.current);
    Animated.sequence([
      Animated.timing(scaleAnim, { toValue: 1.08, duration: 150, useNativeDriver: true }),
      Animated.spring(scaleAnim, { toValue: 1, useNativeDriver: true, friction: 4 }),
    ]).start();
  }, [habits, scaleAnim]);

  // Ambient glow behind the score. `Animated.loop` runs forever, so it MUST be
  // stopped on unmount — an un-stopped loop kept firing after tear-down, which
  // is why the screen's test was skipped.
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(glowAnim, { toValue: 1, duration: 2000, useNativeDriver: false }),
        Animated.timing(glowAnim, { toValue: 0, duration: 2000, useNativeDriver: false }),
      ]),
    );
    loop.start();
    return () => {
      loop.stop();
      glowAnim.stopAnimation();
    };
  }, [glowAnim]);

  // Memoize derived values
  const ecoLevel = useMemo(() => getEcoLevel(baseline), [baseline]);
  const glowOpacity = useMemo(() => glowAnim.interpolate({ inputRange: [0, 1], outputRange: [0.3, 0.6] }), [glowAnim]);

  if (loading) {
    return (
      <SafeAreaView style={[styles.container, { backgroundColor: TC.background }]}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={COLORS.primary} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: TC.background }]}>
      <GlowBackdrop variant="brand" style={styles.screenGlow} />
      {/* Address fields open a suggestion list, so keep room for it above the keyboard. */}
      <KeyboardScroll
        style={styles.scroll}
        showsVerticalScrollIndicator={false}
        bottomOffset={ADDRESS_FIELD_OFFSET}
      >
        {/* Header with Settings */}
        <View style={styles.headerRow}>
          <Text style={[styles.pageTitle, { color: TC.text }]}>Profile</Text>
          <TouchableOpacity
            style={[styles.settingsButton, { backgroundColor: TC.surface }]}
            onPress={() => router.push("/settings")}
            accessibilityRole="button"
            accessibilityLabel="Settings"
          >
            <Settings size={22} color={TC.text} />
          </TouchableOpacity>
        </View>

        {/* Profile editor — the primary Profile view. The eco-score and the
            weekly commute mix are injected into it via `extraSections` and
            persist through its single Save, so the screen has exactly one
            save action (there used to be two, two screens apart). */}
        <View style={{ paddingHorizontal: 16 }}>
          <ProfileEditor
            saveLabel="Save profile"
            onExtraSave={persistCommuteMix}
            extraSections={
              <>
                {mixLoaded && (
                  <ScoreCard
                    baseline={baseline}
                    scaleAnim={scaleAnim}
                    glowOpacity={glowOpacity}
                    ecoLevel={ecoLevel}
                  />
                )}

                {/* Weekly commute mix */}
                <View style={styles.section}>
                  <View style={styles.sectionHeaderRow}>
                    <CalendarRange size={18} color={COLORS.primary} />
                    <Text style={[styles.sectionTitle, { color: TC.text }]}>
                      Average weekly commute mix
                    </Text>
                  </View>
                  {mixLoaded ? (
                    <>
                      <Text style={[styles.sectionSubtitle, { color: TC.textSecondary }]}>
                        Select modes and tap the days you use them - this sets your CO₂ baseline.
                      </Text>
                      <CommuteMixEditor habits={habits} onChange={setHabits} bleed={16} />
                    </>
                  ) : (
                    <View style={[styles.mixErrorCard, { backgroundColor: TC.surface }]}>
                      <Text style={[styles.sectionSubtitle, { color: TC.textSecondary, marginBottom: 12 }]}>
                        {loadError
                          ? "Your commute mix couldn't load. Your saved mix is safe - saving the profile won't change it."
                          : "Loading your commute mix…"}
                      </Text>
                      {loadError && (
                        <TouchableOpacity
                          style={styles.mixRetryBtn}
                          onPress={loadData}
                          accessibilityRole="button"
                          accessibilityLabel="Retry loading your commute mix"
                        >
                          <Text style={styles.mixRetryText}>Try again</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  )}
                </View>
              </>
            }
          />
        </View>

        {/* Sign Out */}
        <TouchableOpacity style={styles.signOutButton} onPress={handleSignOut}>
          <LogOut size={18} color={COLORS.red} />
          <Text style={styles.signOutText}>Sign Out</Text>
        </TouchableOpacity>

        <View style={{ height: bottomPad }} />
      </KeyboardScroll>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  // ===== CONTAINER & SCROLL =====
  container: { flex: 1, backgroundColor: COLORS.background },
  screenGlow: { bottom: undefined, height: 420 },
  scroll: { flex: 1 },
  loadingContainer: { flex: 1, alignItems: "center", justifyContent: "center" },
  
  // ===== HEADER =====
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 8,
  },
  pageTitle: { fontWeight: "700", fontSize: 40, lineHeight: 48, letterSpacing: -0.8, color: COLORS.dark },
  settingsButton: {
    width: 44,
    height: 44,
    borderRadius: 28,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(11,37,64,0.08)",
    backgroundColor: COLORS.white,
    alignItems: "center",
    justifyContent: "center",
    boxShadow: ELEVATION.light.e2,
  },
  

  // ===== SCORE CARD =====
  // Rendered inside ProfileEditor's 16 pt wrapper — no extra inset (was 32 pt).
  scoreCardContainer: { marginBottom: 20, position: "relative" },
  // Hidden behind the card; only its teal glow spills out (and pulses).
  scoreGlow: {
    position: "absolute",
    top: 24,
    left: 24,
    right: 24,
    bottom: 8,
    backgroundColor: COLORS.primary,
    borderRadius: 28,
    zIndex: -1,
    boxShadow: "0px 18px 44px rgba(0,124,137,0.65)",
  },
  scoreCard: {
    borderRadius: 28,
    padding: 24,
    paddingTop: 8,
    alignItems: "center",
    overflow: "hidden",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255,255,255,0.16)",
    borderTopColor: "rgba(255,255,255,0.32)",
  },
  scoreGem: { width: 150, height: 120 },
  scoreLabel: { fontSize: 14, color: COLORS.white, opacity: 0.9, marginTop: 2 },
  // Animated.Text bypasses AppText, so the rounded font is set here.
  scoreValue: { fontFamily: "Nunito_800ExtraBold", fontSize: 72, lineHeight: 86, letterSpacing: -2, color: COLORS.white, marginVertical: 4 },
  scoreEmpty: {
    fontSize: 30,
    fontWeight: "800",
    color: COLORS.white,
    marginTop: 4,
    marginBottom: 2,
  },
  scoreUnit: { fontSize: 14, color: COLORS.white, opacity: 0.8 },
  // White pill on the teal card: dark-teal text on it is ~11:1 (it was teal
  // text on a teal pill, ~1.4:1).
  levelBadge: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 25,
    marginTop: 12,
    backgroundColor: COLORS.white,
    boxShadow: "0px 6px 16px rgba(0,0,0,0.18)",
  },
  levelText: { color: COLORS.dark, fontWeight: "700", fontSize: 14 },
  
  // ===== COMMUTE SECTION =====
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginBottom: 4,
  },
  // Same edge and title size as ProfileEditor's sections ("Personal Details"…).
  section: { marginBottom: 20 },
  sectionTitle: { fontWeight: "700", fontSize: 16, color: COLORS.dark },
  sectionSubtitle: { fontSize: 13, color: COLORS.textMuted, marginTop: 4, marginBottom: 16 },
  mixErrorCard: { borderRadius: 20, padding: 16, marginTop: 8 },
  mixRetryBtn: {
    alignSelf: "flex-start",
    minHeight: 44,
    paddingHorizontal: 20,
    borderRadius: 15,
    backgroundColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  mixRetryText: { color: COLORS.white, fontWeight: "700", fontSize: 15 },
  modeCardsContainer: { paddingVertical: 8, gap: 12 },
  
  // ===== MODE CARDS =====
  modeCard: {
    width: 100,
    backgroundColor: COLORS.white,
    borderRadius: 25,
    padding: 14,
    alignItems: "center",
    marginRight: 12,
    borderWidth: 2,
    borderColor: COLORS.transparent,
    position: "relative",
    boxShadow: ELEVATION.light.e2,
  },
  modeCardSelected: { backgroundColor: COLORS.primary, borderColor: COLORS.primaryDark, shadowColor: COLORS.primary, shadowOpacity: 0.3, shadowOffset: { width: 0, height: 2 }, elevation: 8 },
  modeCardHasData: { borderColor: COLORS.primary },
  daysBadge: { position: "absolute", top: -8, right: -8, width: 24, height: 24, borderRadius: 15, backgroundColor: COLORS.primary, alignItems: "center", justifyContent: "center" },
  daysBadgeSelected: { backgroundColor: COLORS.white },
  daysBadgeText: { fontSize: 12, fontWeight: "700", color: COLORS.white },
  daysBadgeTextSelected: { color: COLORS.primary },
  modeEmoji: { fontSize: 32, marginBottom: 8 },
  modeName: { fontSize: 13, fontWeight: "600", color: COLORS.dark },
  modeNameSelected: { color: COLORS.white },
  modeCo2: { fontSize: 11, color: COLORS.textMuted, marginTop: 4 },
  modeCo2Selected: { color: COLORS.white, opacity: 0.8 },
  
  // ===== DAY SELECTOR =====
  daySelector: {
    backgroundColor: COLORS.white,
    borderRadius: 25,
    padding: 20,
    marginTop: 16,
    boxShadow: ELEVATION.light.e2,
  },
  daySelectorTitle: { fontSize: 14, color: COLORS.dark, marginBottom: 16, textAlign: "center" },
  dayBubbles: { flexDirection: "row", justifyContent: "center", gap: 10 },
  dayBubble: {
    width: 40,
    height: 40,
    borderRadius: 25,
    backgroundColor: COLORS.light,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: COLORS.transparent,
  },
  dayBubbleActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primaryDark },
  dayText: { fontSize: 14, fontWeight: "600", color: COLORS.textMuted },
  
  // ===== SAVE BUTTON =====
  saveButton: { marginHorizontal: 16, marginBottom: 12, borderRadius: 28, overflow: "hidden" },
  saveButtonDisabled: { opacity: 0.7 },
  saveButtonGradient: { flexDirection: "row", alignItems: "center", justifyContent: "center", paddingVertical: 18, gap: 10 },
  saveButtonText: { color: COLORS.white, fontSize: 17, fontWeight: "700" },

  // ===== SIGN OUT BUTTON =====
  signOutButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: COLORS.transparent,
    borderRadius: 28,
    borderWidth: 1.5,
    borderColor: COLORS.red,
    paddingVertical: 14,
    marginHorizontal: 16,
    marginTop: 12, // was flush against Save profile
  },
  signOutText: { color: COLORS.red, fontSize: 15, fontWeight: "600" },
});
