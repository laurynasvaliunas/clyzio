import { useState, useCallback, useMemo, useRef, useEffect } from "react";
import {
  View,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Keyboard,
  Alert,
} from "react-native";
import { KeyboardScroll, ADDRESS_FIELD_OFFSET } from "../../components/ui/KeyboardScroll";
import { Text, TextInput } from "../../components/ui/AppText";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useRouter } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import {
  Sparkles,
  RefreshCw,
  Users,
  ChevronRight,
  Leaf,
  AlertCircle,
  TrendingDown,
  Zap,
  Clock,
  Euro,
  Navigation,
  MapPin,
  Pencil,
  ArrowLeft,
  X,
} from "lucide-react-native";
import ModeIcon from "../../components/ModeIcon";
import { searchAddresses, MIN_QUERY_LENGTH, type AddressSuggestion } from "../../lib/addressSearch";
import { supabase } from "../../lib/supabase";
import { useAIStore, CommuteSuggestion } from "../../store/useAIStore";
import { useTheme } from "../../contexts/ThemeContext";
import { getThemeColors } from "../../lib/theme";
import { useTabScreenBottomPadding } from "../../lib/sheetInsets";
import { haversineKm, computeLocalModes, MODES, CAR_CO2, CAR_COST, WORKING_DAYS, LocalMode } from "../../lib/commuteUtils";
import CarpoolMatchModal from "../../components/CarpoolMatchModal";
import { elevation as ELEVATION } from "../../lib/theme/tokens";
import { GlowBackdrop } from "../../components/ui";

// Ambient light across the top of the screen (decorative).
const GLOW_TOP = { bottom: undefined, height: 420 } as const;

// ─── Brand Colors ─────────────────────────────────────────────────────────────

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
  grayLight: "#EEF6F7", // paper-2
  green: "#059669",     // leaf
  orange: "#D97706",    // amber
  red: "#DC2626",       // clay
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getModeIcon(icon: string, color: string, size = 22) {
  return <ModeIcon mode={icon} size={size} color={color} />;
}

function getDifficultyColor(level: string) {
  switch (level) {
    case "easy": return COLORS.green;
    case "medium": return COLORS.orange;
    default: return COLORS.red;
  }
}

// ─── Skeleton placeholder card ────────────────────────────────────────────────

function SkeletonCard() {
  // Note: SkeletonCard doesn't need TC since it's a loading placeholder
  return (
    <View style={styles.skeletonCard}>
      <View style={styles.skeletonLine} />
      <View style={[styles.skeletonLine, { width: "60%", marginTop: 8 }]} />
      <View style={[styles.skeletonLine, { width: "80%", marginTop: 8 }]} />
    </View>
  );
}

// ─── Suggestion Card ──────────────────────────────────────────────────────────

function SuggestionCard({
  suggestion,
  isTop,
  onPlanIt,
  TC,
}: {
  suggestion: CommuteSuggestion;
  isTop: boolean;
  onPlanIt: (mode: string) => void;
  TC: ReturnType<typeof getThemeColors>;
}) {
  const difficultyColor = getDifficultyColor(suggestion.difficulty_level);
  const iconColor = isTop ? COLORS.white : COLORS.primary;

  return isTop ? (
    <LinearGradient
      colors={[COLORS.primary, COLORS.dark]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[styles.card, styles.topCard]}
    >
      {/* Best Pick badge */}
      <View style={styles.bestPickBadge}>
        <Text style={styles.bestPickText}>Best pick</Text>
      </View>

      <View style={styles.cardHeader}>
        <View style={[styles.modeIconBg, { backgroundColor: "rgba(255,255,255,0.2)" }]}>
          {getModeIcon(suggestion.mode_icon, iconColor, 20)}
        </View>
        <View style={styles.cardHeaderText}>
          <Text style={[styles.modeName, { color: COLORS.white, fontSize: 22 }]}>{suggestion.mode}</Text>
          <View style={[styles.difficultyPill, { backgroundColor: "rgba(255,255,255,0.2)" }]}>
            <Text style={[styles.difficultyText, { color: COLORS.white }]}>
              {suggestion.difficulty_level}
            </Text>
          </View>
        </View>
        <View style={styles.co2Badge}>
          <TrendingDown size={14} color={COLORS.white} />
          <Text style={styles.co2BadgeText}>–{suggestion.co2_reduction_pct}%</Text>
        </View>
      </View>

      <View style={[styles.statsRow, { backgroundColor: "rgba(255,255,255,0.15)" }]}>
        <View style={styles.stat}>
          <Text style={[styles.statValue, { color: COLORS.white }]}>
            {suggestion.estimated_co2_kg.toFixed(2)} kg
          </Text>
          <Text style={[styles.statLabel, { color: "rgba(255,255,255,0.7)" }]}>CO₂ / trip</Text>
        </View>
        <View style={styles.statDivider} />
        <View style={styles.stat}>
          <Text style={[styles.statValue, { color: COLORS.white }]}>
            {suggestion.estimated_time_min} min
          </Text>
          <Text style={[styles.statLabel, { color: "rgba(255,255,255,0.7)" }]}>Est. time</Text>
        </View>
        <View style={styles.statDivider} />
        <View style={styles.stat}>
          <Text style={[styles.statValue, { color: COLORS.accent }]}>
            €{suggestion.cost_saving_eur_monthly}
          </Text>
          <Text style={[styles.statLabel, { color: "rgba(255,255,255,0.7)" }]}>saved/mo</Text>
        </View>
      </View>

      {suggestion.tips.slice(0, 2).map((tip, i) => (
        <View key={i} style={styles.tipRow}>
          <Leaf size={13} color="rgba(255,255,255,0.8)" />
          <Text style={[styles.tipText, { color: "rgba(255,255,255,0.9)" }]}>{tip}</Text>
        </View>
      ))}

      <TouchableOpacity style={styles.ctaButtonTop} onPress={() => onPlanIt(suggestion.mode)}>
        <Text style={styles.ctaButtonTopText}>{suggestion.cta_label} →</Text>
      </TouchableOpacity>
    </LinearGradient>
  ) : (
    <View style={[styles.card, { backgroundColor: TC.surface }]}>
      <View style={styles.cardHeader}>
        <View style={[styles.modeIconBg, { backgroundColor: COLORS.light }]}>
          {getModeIcon(suggestion.mode_icon, COLORS.primary, 20)}
        </View>
        <View style={styles.cardHeaderText}>
          <Text style={[styles.modeName, { color: TC.text }]}>{suggestion.mode}</Text>
          <View style={[styles.difficultyPill, { backgroundColor: difficultyColor + "20" }]}>
            <Text style={[styles.difficultyText, { color: difficultyColor }]}>
              {suggestion.difficulty_level}
            </Text>
          </View>
        </View>
        <View style={[styles.co2Badge, { backgroundColor: COLORS.green + "20" }]}>
          <TrendingDown size={14} color={COLORS.green} />
          <Text style={[styles.co2BadgeText, { color: COLORS.green }]}>
            –{suggestion.co2_reduction_pct}%
          </Text>
        </View>
      </View>

      <View style={[styles.statsRow, { backgroundColor: TC.surface2 }]}>
        <View style={styles.stat}>
          <Text style={[styles.statValue, { color: TC.text }]}>
            {suggestion.estimated_co2_kg.toFixed(2)} kg
          </Text>
          <Text style={[styles.statLabel, { color: TC.textSecondary }]}>CO₂ / trip</Text>
        </View>
        <View style={[styles.statDivider, { backgroundColor: TC.border }]} />
        <View style={styles.stat}>
          <Text style={[styles.statValue, { color: TC.text }]}>
            {suggestion.estimated_time_min} min
          </Text>
          <Text style={[styles.statLabel, { color: TC.textSecondary }]}>Est. time</Text>
        </View>
        <View style={[styles.statDivider, { backgroundColor: TC.border }]} />
        <View style={styles.stat}>
          <Text style={[styles.statValue, { color: COLORS.green }]}>
            €{suggestion.cost_saving_eur_monthly}
          </Text>
          <Text style={[styles.statLabel, { color: TC.textSecondary }]}>saved/mo</Text>
        </View>
      </View>

      {suggestion.tips.slice(0, 2).map((tip, i) => (
        <View key={i} style={styles.tipRow}>
          <Leaf size={13} color={COLORS.green} />
          <Text style={[styles.tipText, { color: TC.textSecondary }]}>{tip}</Text>
        </View>
      ))}

      <TouchableOpacity
        style={styles.ctaButton}
        onPress={() => onPlanIt(suggestion.mode)}
      >
        <Text style={styles.ctaButtonText}>{suggestion.cta_label} →</Text>
      </TouchableOpacity>
    </View>
  );
}

// ─── Local Insights Panel ─────────────────────────────────────────────────────

function LocalInsightsPanel({
  distKm,
  homeAddress,
  workAddress,
  onPlanIt,
  TC,
}: {
  distKm: number;
  homeAddress: string;
  workAddress: string;
  onPlanIt: (mode: string) => void;
  TC: ReturnType<typeof getThemeColors>;
}) {
  const modes = useMemo(() => computeLocalModes(distKm), [distKm]);
  const bestCO2 = modes[0];
  const weeklyKg = (CAR_CO2 * distKm * 2 * 5) - (bestCO2.co2PerKm * distKm * 2 * 5);
  const yearlyTrees = Math.round((weeklyKg * 52) / 20); // 20kg CO₂ per tree/year

  return (
    <View>
      {/* Distance hero card */}
      <LinearGradient
        colors={[COLORS.primary, COLORS.dark]}
        start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}
        style={styles.insightCard}
      >
        <Sparkles size={22} color={COLORS.white} style={{ marginBottom: 10 }} />
        <Text style={styles.insightText}>
          Your <Text style={{ fontWeight: "800" }}>{distKm.toFixed(1)} km</Text> commute has real potential.
          Switch to {bestCO2.label.toLowerCase()} and you'd save{" "}
          <Text style={{ color: COLORS.accent }}>~{weeklyKg.toFixed(1)} kg CO₂/week</Text>
          {yearlyTrees > 0 ? `. That's like planting ${yearlyTrees} tree${yearlyTrees !== 1 ? "s" : ""} a year` : ""}.
          {" "}Want to give it a try this week?
        </Text>
        <View style={styles.savingPill}>
          <Text style={styles.savingPillText}>
            Save up to €{modes[0]?.monthlySaving}/month on travel costs
          </Text>
        </View>
      </LinearGradient>

      {/* Route snapshot */}
      <View style={[styles.routeSnapshotCard, { backgroundColor: TC.surface }]}>
        <View style={styles.routeSnapshotRow}>
          <View style={styles.routeDot} />
          <Text style={[styles.routeSnapshotText, { color: TC.text }]} numberOfLines={1}>
            {homeAddress}
          </Text>
        </View>
        <View style={styles.routeSnapshotLine} />
        <View style={styles.routeSnapshotRow}>
          <Navigation size={12} color={COLORS.primary} />
          <Text style={[styles.routeSnapshotText, { color: TC.text }]} numberOfLines={1}>
            {workAddress}
          </Text>
        </View>
      </View>

      {/* Mode cards */}
      {modes.map((m, i) => (
        <View key={m.id} style={[
          styles.localModeCard,
          { backgroundColor: TC.surface },
          i === 0 && { borderColor: m.color, borderWidth: 2 },
        ]}>
          {i === 0 && (
            <View style={[styles.localModeTagBadge, { backgroundColor: m.color }]}>
              <Text style={styles.localModeTagText}>{m.tag}</Text>
            </View>
          )}

          <View style={styles.cardHeader}>
            <View style={[styles.modeIconBg, { backgroundColor: m.color + "18" }]}>
              {getModeIcon(m.id, m.color, 20)}
            </View>
            <View style={styles.cardHeaderText}>
              <Text style={[styles.modeName, { color: TC.text }]}>{m.label}</Text>
              {i > 0 && (
                <View style={[styles.difficultyPill, { backgroundColor: m.tagColor + "20" }]}>
                  <Text style={[styles.difficultyText, { color: m.tagColor }]}>{m.tag}</Text>
                </View>
              )}
            </View>
            <View style={[styles.co2Badge, { backgroundColor: COLORS.green + "18" }]}>
              <TrendingDown size={13} color={COLORS.green} />
              <Text style={[styles.co2BadgeText, { color: COLORS.green }]}>–{m.reductionPct}%</Text>
            </View>
          </View>

          <View style={[styles.statsRow, { backgroundColor: TC.surface2 }]}>
            <View style={styles.stat}>
              <Text style={[styles.statValue, { color: TC.text }]}>
                {m.tripCO2 < 0.01 ? "0" : m.tripCO2.toFixed(2)} kg
              </Text>
              <Text style={[styles.statLabel, { color: TC.textSecondary }]}>CO₂ / trip</Text>
            </View>
            <View style={[styles.statDivider, { backgroundColor: TC.border }]} />
            <View style={styles.stat}>
              <Text style={[styles.statValue, { color: TC.text }]}>{m.timeMin} min</Text>
              <Text style={[styles.statLabel, { color: TC.textSecondary }]}>Est. time</Text>
            </View>
            <View style={[styles.statDivider, { backgroundColor: TC.border }]} />
            <View style={styles.stat}>
              <Text style={[styles.statValue, { color: COLORS.green }]}>€{m.monthlySaving}</Text>
              <Text style={[styles.statLabel, { color: TC.textSecondary }]}>saved/mo</Text>
            </View>
          </View>

          <TouchableOpacity style={styles.ctaButton} onPress={() => onPlanIt(m.id)}>
            <Text style={styles.ctaButtonText}>Plan with {m.label} →</Text>
          </TouchableOpacity>
        </View>
      ))}

      {/* Fun eco fact */}
      <View style={[styles.ecoFactCard, { backgroundColor: "#ECFDF5" }]}>
        <Leaf size={18} color={COLORS.green} />
        <Text style={styles.ecoFactText}>
          If every commuter in your city switched to green transport one day per week,
          city CO₂ emissions would drop by ~20%. Small habits, massive impact.
        </Text>
      </View>

      {/* Upgrade nudge */}
      <View style={[styles.upgradeNudge, { backgroundColor: TC.surface }]}>
        <Sparkles size={16} color={COLORS.primary} />
        <Text style={[styles.upgradeNudgeText, { color: TC.textSecondary }]}>
          These are estimated based on your route. Tap refresh for AI-personalised suggestions using your commute history.
        </Text>
      </View>
    </View>
  );
}

// ─── Planner Location type ────────────────────────────────────────────────────

export interface PlannerLocation {
  lat: number;
  lng: number;
  description: string;
}

// ─── Inline geocoding input for AI Planner ────────────────────────────────────

interface PlannerAddressInputProps {
  placeholder: string;
  value: string;
  onSelect: (loc: PlannerLocation) => void;
  TC: ReturnType<typeof getThemeColors>;
}

function PlannerAddressInput({ placeholder, value, onSelect, TC }: PlannerAddressInputProps) {
  const [text, setText] = useState(value);
  const [results, setResults] = useState<AddressSuggestion[]>([]);
  const [isFocused, setIsFocused] = useState(false);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Only the latest search may fill the list (see lib/addressSearch.ts).
  const searchSeq = useRef(0);

  // Sync external value changes (e.g. when profile loads)
  useEffect(() => { setText(value); }, [value]);

  const searchPlaces = (searchText: string) => {
    setText(searchText);
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    const seq = ++searchSeq.current;
    if (searchText.trim().length < MIN_QUERY_LENGTH) { setResults([]); return; }
    debounceTimer.current = setTimeout(async () => {
      const found = await searchAddresses(searchText);
      if (seq === searchSeq.current) setResults(found);
    }, 350);
  };

  const handleSelect = (item: AddressSuggestion) => {
    Keyboard.dismiss();
    // A search still on its way must not reopen the list after the pick.
    searchSeq.current += 1;
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    const [lng, lat] = item.coordinates;
    setText(item.place_name);
    setResults([]);
    setIsFocused(false);
    onSelect({ lat, lng, description: item.place_name });
  };

  return (
    <View style={{ marginBottom: 4 }}>
      <View style={[plannerInputStyles.row, { backgroundColor: TC.surface2, borderColor: isFocused ? COLORS.primary : 'transparent' }]}>
        <MapPin size={15} color={COLORS.primary} />
        <TextInput
          style={[plannerInputStyles.input, { color: TC.text }]}
          placeholder={placeholder}
          placeholderTextColor={COLORS.gray}
          value={text}
          onChangeText={searchPlaces}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setTimeout(() => setIsFocused(false), 200)}
          autoCapitalize="none"
          autoCorrect={false}
        />
        {text.length > 0 && isFocused && (
          <TouchableOpacity
            onPress={() => {
              searchSeq.current += 1;
              if (debounceTimer.current) clearTimeout(debounceTimer.current);
              setText("");
              setResults([]);
            }}
            accessibilityRole="button"
            accessibilityLabel="Clear address"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <X size={16} color={COLORS.textMuted} />
          </TouchableOpacity>
        )}
      </View>
      {isFocused && results.length > 0 && (
        <View style={[plannerInputStyles.dropdown, { backgroundColor: TC.surface }]}>
          {results.map((item, idx) => (
            <TouchableOpacity
              key={`${item.id}-${idx}`}
              style={plannerInputStyles.dropdownItem}
              onPress={() => handleSelect(item)}
              accessibilityRole="button"
              accessibilityLabel={item.place_name}
            >
              <MapPin size={14} color={COLORS.gray} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 13, fontWeight: "600", color: TC.text }} numberOfLines={1}>
                  {item.title}
                </Text>
                {!!item.subtitle && (
                  <Text style={{ fontSize: 12, color: COLORS.gray, marginTop: 1 }} numberOfLines={1}>
                    {item.subtitle}
                  </Text>
                )}
              </View>
            </TouchableOpacity>
          ))}
        </View>
      )}
    </View>
  );
}

const plannerInputStyles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 15,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1.5,
  },
  input: { flex: 1, fontSize: 13, fontWeight: "500" },
  dropdown: {
    borderRadius: 15,
    marginTop: 4,
    zIndex: 999,
    boxShadow: ELEVATION.light.e2,
  },
  dropdownItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "rgba(0,0,0,0.06)",
  },
});

// ─── Main Screen ──────────────────────────────────────────────────────────────

interface UserProfile {
  home_address?: string;
  work_address?: string;
  home_lat?: number;
  home_long?: number;
  work_lat?: number;
  work_long?: number;
  first_name?: string;
}

export default function AIPlannerScreen() {
  const router = useRouter();
  const { isDark } = useTheme();
  const TC = getThemeColors(isDark);
  // Clears the floating tab bar, which sits higher with Android 3-button navigation.
  const bottomPad = useTabScreenBottomPadding();
  const {
    commuteResult, isLoadingCommute, commuteError, fetchCommuteSuggestions, clearCommuteResult,
    carpoolResult, isLoadingCarpool, fetchCarpoolMatches, clearCarpoolResult,
    aiConsent, setAiConsent,
  } = useAIStore();
  const [savingConsent, setSavingConsent] = useState(false);
  const [consentDismissed, setConsentDismissed] = useState(false);

  const handleEnableAi = async () => {
    setSavingConsent(true);
    try {
      await setAiConsent(true);
      fetchCommuteSuggestions(true);
    } catch (e) {
      Alert.alert("Couldn't turn on AI suggestions", e instanceof Error ? e.message : "Please try again.");
    } finally {
      setSavingConsent(false);
    }
  };
  const [hasLocations, setHasLocations] = useState(true);
  // A failed profile read is not "you have no addresses".
  const [profileLoadError, setProfileLoadError] = useState(false);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [showCarpoolModal, setShowCarpoolModal] = useState(false);

  // Editable planner locations (default to home→work, user can override here)
  const [plannerOrigin, setPlannerOrigin] = useState<PlannerLocation | null>(null);
  const [plannerDest, setPlannerDest] = useState<PlannerLocation | null>(null);

  // Use plannerOrigin/Dest when set (user-edited), fall back to profile coords
  const distKm = useMemo(() => {
    const oLat = plannerOrigin?.lat ?? userProfile?.home_lat;
    const oLng = plannerOrigin?.lng ?? userProfile?.home_long;
    const dLat = plannerDest?.lat ?? userProfile?.work_lat;
    const dLng = plannerDest?.lng ?? userProfile?.work_long;
    if (!oLat || !oLng || !dLat || !dLng) return 0;
    return haversineKm(oLat, oLng, dLat, dLng);
  }, [plannerOrigin, plannerDest, userProfile]);

  // Re-fetch carpool and clear AI cache when user changes a location
  const isInitialLoad = useRef(true);
  useEffect(() => {
    if (isInitialLoad.current) return; // skip on mount
    if (!plannerOrigin || !plannerDest) return;
    fetchCarpoolMatches({
      origin_lat:     plannerOrigin.lat,
      origin_long:    plannerOrigin.lng,
      dest_lat:       plannerDest.lat,
      dest_long:      plannerDest.lng,
      departure_time: new Date().toISOString(),
      role:           "rider",
    }).catch(() => {});
    // Clear cached AI suggestions so the new distKm-based local panel shows
    clearCommuteResult();
  }, [plannerOrigin, plannerDest]);

  useFocusEffect(
    useCallback(() => {
      isInitialLoad.current = true;
      checkLocationsAndFetch().finally(() => {
        isInitialLoad.current = false;
      });
    }, [])
  );

  const checkLocationsAndFetch = async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("home_address, work_address, home_lat, home_long, work_lat, work_long, first_name")
      .eq("id", user.id)
      .maybeSingle();

    if (profileError) {
      setProfileLoadError(true);
      return;
    }
    setProfileLoadError(false);
    setUserProfile(profile);
    const hasAddresses = !!(profile?.home_address && profile?.work_address);
    setHasLocations(hasAddresses);

    // Initialise editable planner locations from profile (only if not already overridden)
    if (profile?.home_lat && profile?.home_long && profile?.home_address) {
      setPlannerOrigin({ lat: profile.home_lat, lng: profile.home_long, description: profile.home_address });
    }
    if (profile?.work_lat && profile?.work_long && profile?.work_address) {
      setPlannerDest({ lat: profile.work_lat, lng: profile.work_long, description: profile.work_address });
    }

    if (hasAddresses) {
      fetchCommuteSuggestions();

      // Auto-fetch carpool matches for the home→work commute route
      if (profile?.home_lat && profile?.home_long && profile?.work_lat && profile?.work_long) {
        fetchCarpoolMatches({
          origin_lat:     profile.home_lat,
          origin_long:    profile.home_long,
          dest_lat:       profile.work_lat,
          dest_long:      profile.work_long,
          departure_time: new Date().toISOString(),
          role:           "rider",
        }).catch(() => {}); // silent fail — carpool section just hides if unavailable
      }
    }
  };

  const handlePlanIt = (mode: string) => {
    // Navigate to the map/home tab — TripPlannerModal picks up mode + locations via query params
    router.push({
      pathname: "/(tabs)",
      params: {
        preset_mode: mode,
        ...(plannerOrigin && {
          preset_origin_lat: String(plannerOrigin.lat),
          preset_origin_lng: String(plannerOrigin.lng),
          preset_origin_desc: plannerOrigin.description,
        }),
        ...(plannerDest && {
          preset_dest_lat: String(plannerDest.lat),
          preset_dest_lng: String(plannerDest.lng),
          preset_dest_desc: plannerDest.description,
        }),
      },
    });
  };

  const handlePlanWithOther = () => {
    // Open TripPlannerModal with locations pre-filled but no mode selected
    router.push({
      pathname: "/(tabs)",
      params: {
        ...(plannerOrigin && {
          preset_origin_lat: String(plannerOrigin.lat),
          preset_origin_lng: String(plannerOrigin.lng),
          preset_origin_desc: plannerOrigin.description,
        }),
        ...(plannerDest && {
          preset_dest_lat: String(plannerDest.lat),
          preset_dest_lng: String(plannerDest.lng),
          preset_dest_desc: plannerDest.description,
        }),
      },
    });
  };

  const handleRefresh = () => {
    fetchCommuteSuggestions(true);
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: TC.background }]}>
      <GlowBackdrop variant="brand" style={GLOW_TOP} />
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          style={[styles.backBtn, { backgroundColor: TC.surface }]}
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <ArrowLeft size={20} color={TC.text} />
        </TouchableOpacity>
        <View style={styles.headerLeft}>
          <Sparkles size={18} color={COLORS.primary} />
          <Text style={[styles.headerTitle, { color: TC.text }]} numberOfLines={1}>
            Commute coach
          </Text>
        </View>
        <TouchableOpacity hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
          style={[styles.refreshBtn, { backgroundColor: TC.surface }]}
          onPress={handleRefresh}
          disabled={isLoadingCommute}
          accessibilityRole="button"
          accessibilityLabel="Refresh suggestions"
        >
          <RefreshCw size={18} color={isLoadingCommute ? COLORS.textMuted : COLORS.primary} />
        </TouchableOpacity>
      </View>

      <KeyboardScroll style={styles.scroll} showsVerticalScrollIndicator={false} bottomOffset={ADDRESS_FIELD_OFFSET}>

        {profileLoadError && (
          <View style={[styles.errorCard, { backgroundColor: TC.surface }]}>
            <AlertCircle size={20} color={COLORS.orange} />
            <Text style={[styles.errorText, { color: TC.text }]}>
              Couldn&apos;t load your commute. Check your connection and try again.
            </Text>
            <TouchableOpacity
              style={styles.retryBtn}
              onPress={() => { checkLocationsAndFetch(); }}
              accessibilityRole="button"
            >
              <Text style={styles.retryText}>Retry</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* AI opt-in (App Store 5.1.2(i)): say exactly what goes to whom
            before anything is sent. */}
        {hasLocations && aiConsent === false && !consentDismissed && (
          <View style={[styles.emptyCard, { backgroundColor: TC.surface, alignItems: "stretch" }]}>
            <Sparkles size={28} color={COLORS.primary} style={{ alignSelf: "center" }} />
            <Text style={[styles.emptyTitle, { color: TC.text }]}>Turn on AI suggestions?</Text>
            <Text style={[styles.emptySubtitle, { color: TC.textSecondary, textAlign: "left" }]}>
              Personalised tips are written by Claude, an AI model made by Anthropic. To do that
              we send Anthropic your commute distance, usual transport modes and working days,
              departure time, car fuel type and CO₂ totals.
            </Text>
            <Text style={[styles.emptySubtitle, { color: TC.textSecondary, textAlign: "left" }]}>
              We never send your name, your addresses or your exact location. You can turn this off
              anytime in Settings.
            </Text>
            <TouchableOpacity
              style={styles.generateBtn}
              onPress={handleEnableAi}
              disabled={savingConsent}
              accessibilityRole="button"
              accessibilityLabel="Turn on AI suggestions"
            >
              <LinearGradient colors={["#5CF2F6", "#09E0E8", "#00CBD6"]} style={styles.generateGradient}>
                {savingConsent ? (
                  <ActivityIndicator color="#0B2540" />
                ) : (
                  <Text style={styles.generateText}>Turn on AI suggestions</Text>
                )}
              </LinearGradient>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setConsentDismissed(true)}
              accessibilityRole="button"
              style={{ minHeight: 44, justifyContent: "center", alignItems: "center" }}
            >
              <Text style={{ color: COLORS.primary, fontWeight: "600", fontSize: 15 }}>Not now</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Profile completion banner */}
        {!hasLocations && !profileLoadError && (
          <TouchableOpacity
            style={styles.completionBanner}
            onPress={() => router.push("/settings/edit-profile?section=places")}
            accessibilityRole="button"
            accessibilityLabel="Set up your commute profile"
          >
            <AlertCircle size={20} color={COLORS.orange} />
            <View style={styles.completionText}>
              <Text style={styles.completionTitle}>Set up your commute profile</Text>
              <Text style={styles.completionSubtitle}>
                Add your home & work address to get AI suggestions
              </Text>
            </View>
            <ChevronRight size={18} color={COLORS.orange} />
          </TouchableOpacity>
        )}

        {/* ─── Editable commute route ───────────────────────────────── */}
        {hasLocations && (
          <View style={[styles.editableRouteCard, { backgroundColor: TC.surface }]}>
            <View style={styles.editableRouteHeader}>
              <Navigation size={14} color={COLORS.primary} />
              <Text style={[styles.editableRouteTitle, { color: TC.textSecondary }]}>Your commute route</Text>
            </View>

            <PlannerAddressInput
              placeholder="Home / Origin"
              value={plannerOrigin?.description ?? userProfile?.home_address ?? ""}
              onSelect={setPlannerOrigin}
              TC={TC}
            />
            <View style={styles.editableRouteDivider} />
            <PlannerAddressInput
              placeholder="Work / Destination"
              value={plannerDest?.description ?? userProfile?.work_address ?? ""}
              onSelect={setPlannerDest}
              TC={TC}
            />

            <TouchableOpacity
              style={styles.planWithOtherBtn}
              onPress={handlePlanWithOther}
              accessibilityRole="button"
              accessibilityLabel="Plan with a custom transport mode"
            >
              <MapPin size={15} color={COLORS.primary} />
              <Text style={styles.planWithOtherText}>Plan with custom mode</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Hero insight card */}
        {commuteResult && (
          <LinearGradient
            colors={[COLORS.primary, COLORS.dark]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.insightCard}
          >
            <Sparkles size={24} color={COLORS.white} style={{ marginBottom: 10 }} />
            <Text style={styles.insightText}>{commuteResult.insight}</Text>
            <View style={styles.savingPill}>
              <Text style={styles.savingPillText}>
                Save ~{commuteResult.weekly_potential_saving_kg.toFixed(1)} kg/week
              </Text>
            </View>
          </LinearGradient>
        )}

        {/* Loading skeleton */}
        {isLoadingCommute && !commuteResult && (
          <>
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </>
        )}

        {/* Error state — show local insights instead of bare error */}
        {!!commuteError && !isLoadingCommute && (
          <>
            {distKm > 0 ? (
              <LocalInsightsPanel
                distKm={distKm}
                homeAddress={plannerOrigin?.description ?? userProfile?.home_address ?? ""}
                workAddress={plannerDest?.description ?? userProfile?.work_address ?? ""}
                onPlanIt={handlePlanIt}
                TC={TC}
              />
            ) : (
              <View style={[styles.errorCard, { backgroundColor: TC.surface }]}>
                <AlertCircle size={20} color={COLORS.orange} />
                <Text style={[styles.errorText, { color: TC.text }]}>
                  AI suggestions temporarily unavailable.
                </Text>
                <TouchableOpacity style={styles.retryBtn} onPress={handleRefresh}>
                  <Text style={styles.retryText}>Retry</Text>
                </TouchableOpacity>
              </View>
            )}
          </>
        )}

        {/* Suggestion cards */}
        {commuteResult?.suggestions.map((suggestion, index) => (
          <SuggestionCard
            key={suggestion.rank}
            suggestion={suggestion}
            isTop={index === 0}
            onPlanIt={handlePlanIt}
            TC={TC}
          />
        ))}

        {/* Local insights when AI result was cleared after location change */}
        {hasLocations && !isLoadingCommute && !commuteResult && !commuteError && distKm > 0 && !isInitialLoad.current && (
          <LocalInsightsPanel
            distKm={distKm}
            homeAddress={plannerOrigin?.description ?? userProfile?.home_address ?? ""}
            workAddress={plannerDest?.description ?? userProfile?.work_address ?? ""}
            onPlanIt={handlePlanIt}
            TC={TC}
          />
        )}

        {/* Empty state when locations are set but no result yet (initial load) */}
        {hasLocations && aiConsent === true && !isLoadingCommute && !commuteResult && !commuteError && distKm === 0 && (
          <View style={[styles.emptyCard, { backgroundColor: TC.surface }]}>
            <Sparkles size={32} color={COLORS.primary} />
            <Text style={[styles.emptyTitle, { color: TC.text }]}>Ready to suggest your green commute</Text>
            <Text style={[styles.emptySubtitle, { color: TC.textSecondary }]}>
              Tap the refresh button to generate your personalised suggestions
            </Text>
            <TouchableOpacity style={styles.generateBtn} onPress={handleRefresh}>
              <LinearGradient
                colors={["#5CF2F6", "#09E0E8", "#00CBD6"]}
                style={styles.generateGradient}
              >
                <Sparkles size={16} color="#0B2540" />
                <Text style={styles.generateText}>Generate Suggestions</Text>
              </LinearGradient>
            </TouchableOpacity>
          </View>
        )}

        {/* ─── Matches Near Your Route ──────────────────────────── */}
        {hasLocations && (
          <View style={[styles.matchSection, { backgroundColor: TC.surface }]}>
            <View style={styles.matchSectionHeader}>
              <Users size={18} color={COLORS.primary} />
              <Text style={[styles.matchSectionTitle, { color: TC.text }]}>
                Matches Near Your Route
              </Text>
              {isLoadingCarpool && (
                <ActivityIndicator size="small" color={COLORS.primary} style={{ marginLeft: "auto" }} />
              )}
            </View>

            {/* Empty state */}
            {!isLoadingCarpool && (carpoolResult?.ranked_matches?.length ?? 0) === 0 && (
              <Text style={[styles.matchSectionSubtitle, { color: TC.textSecondary }]}>
                No matches found for your commute yet. Check back after planning a trip.
              </Text>
            )}

            {/* Top 2 match previews */}
            {carpoolResult?.ranked_matches?.slice(0, 2).map((match) => (
              <View key={match.ride_id} style={styles.matchPreviewRow}>
                <View style={styles.matchPreviewAvatar}>
                  <Users size={14} color={COLORS.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.matchPreviewName, { color: TC.text }]}>
                    {match.user_first_name}
                  </Text>
                  <Text style={[styles.matchPreviewScore, { color: TC.textSecondary }]}>
                    {match.compatibility_score}% match · saves {match.co2_saving_kg.toFixed(2)} kg CO₂
                  </Text>
                </View>
              </View>
            ))}

            {/* View all CTA */}
            {(carpoolResult?.ranked_matches?.length ?? 0) > 0 && (
              <TouchableOpacity
                onPress={() => setShowCarpoolModal(true)}
                accessibilityRole="button"
                accessibilityLabel="View all carpool matches"
              >
                <Text style={styles.viewMatchesBtn}>View all matches</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        <View style={{ height: bottomPad }} />
      </KeyboardScroll>

      {/* Carpool Match Modal */}
      <CarpoolMatchModal
        visible={showCarpoolModal}
        result={carpoolResult}
        loading={isLoadingCarpool}
        rideId={null}
        onClose={() => setShowCarpoolModal(false)}
        onMatchAccepted={() => {
          setShowCarpoolModal(false);
          router.push("/(tabs)");
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  headerLeft: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8, marginLeft: 4 },
  headerTitle: {
    fontWeight: "700",
    fontSize: 18,
    color: "#0B2540",
    flexShrink: 1,
  },
  backBtn: {
    // Shared header spec (44pt target, light chip) — keep in sync across stack screens.
    width: 44,
    height: 44,
    borderRadius: 28,
    backgroundColor: "#F4FAFB",
    alignItems: "center",
    justifyContent: "center",
  },
  refreshBtn: {
    width: 40,
    height: 40,
    borderRadius: 999,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: "rgba(11,37,64,0.10)",
    alignItems: "center",
    justifyContent: "center",
  },
  scroll: { flex: 1, paddingHorizontal: 16 },

  // Editable commute route card
  editableRouteCard: {
    borderRadius: 20,
    padding: 14,
    marginBottom: 14,
    zIndex: 10,
    boxShadow: ELEVATION.light.e2,
  },
  editableRouteHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 10,
  },
  editableRouteTitle: {
    fontSize: 12,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  editableRouteDivider: {
    height: 8,
  },
  planWithOtherBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
    backgroundColor: COLORS.light,
    borderRadius: 15,
  },
  planWithOtherText: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.primary,
  },

  // Profile completion banner — yellow left-border style
  completionBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#FFFBEB",
    borderRadius: 20,
    padding: 16,
    marginBottom: 16,
    borderLeftWidth: 4,
    borderLeftColor: "#F59E0B",
  },
  completionText: { flex: 1 },
  completionTitle: { fontSize: 14, fontWeight: "600", color: COLORS.dark },
  completionSubtitle: { fontSize: 12, color: COLORS.textMuted, marginTop: 2 },

  // Insight hero — dark gradient card
  insightCard: {
    borderRadius: 30,
    padding: 24,
    marginBottom: 16,
  },
  insightText: {
    fontWeight: "700",
    fontSize: 21,
    color: COLORS.white,
    lineHeight: 27,
    marginBottom: 16,
  },
  savingPill: {
    alignSelf: "flex-start",
    backgroundColor: "rgba(255,255,255,0.18)",
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  savingPillText: {
    fontWeight: "600",
    fontSize: 11,
    letterSpacing: 0.6,
    textTransform: "uppercase",
    color: COLORS.white,
  },

  // Skeleton
  skeletonCard: {
    backgroundColor: COLORS.white,
    borderRadius: 25,
    padding: 20,
    marginBottom: 12,
  },
  skeletonLine: {
    height: 14,
    backgroundColor: COLORS.grayLight,
    borderRadius: 8,
    width: "100%",
  },

  // Cards
  card: {
    backgroundColor: COLORS.white,
    borderRadius: 30,
    padding: 20,
    marginBottom: 12,
    boxShadow: ELEVATION.light.e3,
  },
  topCard: {
    boxShadow: ELEVATION.light.e4,
  },
  bestPickBadge: {
    alignSelf: "flex-start",
    backgroundColor: COLORS.white,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5,
    marginBottom: 16,
  },
  bestPickText: { fontSize: 12, fontWeight: "700", color: COLORS.primary },
  cardHeader: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 16 },
  modeIconBg: {
    width: 44,
    height: 44,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  cardHeaderText: { flex: 1 },
  modeName: { fontWeight: "700", fontSize: 21, letterSpacing: -0.2 },
  difficultyPill: {
    alignSelf: "flex-start",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    marginTop: 4,
  },
  difficultyText: { fontSize: 11, fontWeight: "600", textTransform: "capitalize" },
  co2Badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(255,255,255,0.25)",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 15,
  },
  co2BadgeText: { fontSize: 13, fontWeight: "700", color: COLORS.white },

  // Stats row
  statsRow: {
    flexDirection: "row",
    justifyContent: "space-around",
    backgroundColor: "rgba(255,255,255,0.15)",
    borderRadius: 18,
    paddingVertical: 12,
    marginBottom: 14,
  },
  stat: { alignItems: "center", flex: 1 },
  statValue: { fontWeight: "700", fontSize: 19, letterSpacing: -0.3 },
  statLabel: {
    fontWeight: "600",
    fontSize: 11,
    letterSpacing: 0.6,
    textTransform: "uppercase",
    color: COLORS.textMuted,
    marginTop: 4,
  },
  statDivider: {
    width: 1,
    backgroundColor: "rgba(255,255,255,0.3)",
    marginVertical: 4,
  },

  // Tips
  tipRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    marginBottom: 6,
  },
  tipText: { flex: 1, fontSize: 13, color: COLORS.textMuted, lineHeight: 18 },

  // CTA buttons
  ctaButtonTop: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#09E0E8",
    borderRadius: 999,
    paddingVertical: 15,
    marginTop: 12,
  },
  ctaButtonTopText: {
    fontWeight: "800",
    fontSize: 12,
    letterSpacing: 0.6,
    textTransform: "uppercase",
    color: "#0B2540",
  },
  ctaButton: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 999,
    paddingVertical: 15,
    marginTop: 12,
    overflow: "hidden",
    backgroundColor: "#09E0E8",
  },
  ctaButtonText: {
    fontWeight: "800",
    fontSize: 12,
    letterSpacing: 0.6,
    textTransform: "uppercase",
    color: "#0B2540",
  },

  // Local mode cards
  localModeCard: {
    borderRadius: 25,
    padding: 20,
    marginBottom: 12,
    borderWidth: 0,
    borderColor: "transparent",
    boxShadow: ELEVATION.light.e2,
  },
  localModeTagBadge: {
    alignSelf: "flex-start",
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5,
    marginBottom: 14,
  },
  localModeTagText: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.white,
  },

  // Route snapshot card
  routeSnapshotCard: {
    borderRadius: 20,
    padding: 16,
    marginBottom: 12,
  },
  routeSnapshotRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  routeDot: {
    width: 10,
    height: 10,
    borderRadius: 8,
    backgroundColor: COLORS.primary,
  },
  routeSnapshotLine: {
    width: 2,
    height: 14,
    backgroundColor: COLORS.gray,
    marginLeft: 4,
    marginVertical: 4,
    opacity: 0.4,
  },
  routeSnapshotText: {
    flex: 1,
    fontSize: 13,
    fontWeight: "500",
  },

  // Eco fact
  ecoFactCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    borderRadius: 20,
    padding: 16,
    marginBottom: 12,
  },
  ecoFactText: {
    flex: 1,
    fontSize: 13,
    color: "#047857",
    lineHeight: 20,
  },

  // Upgrade nudge
  upgradeNudge: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    borderRadius: 18,
    padding: 14,
    marginBottom: 12,
    opacity: 0.85,
  },
  upgradeNudgeText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
  },

  // Error
  errorCard: {
    backgroundColor: "#FEF2F2",
    borderRadius: 20,
    padding: 20,
    alignItems: "center",
    gap: 10,
    marginBottom: 16,
  },
  errorText: { fontSize: 14, color: COLORS.dark, textAlign: "center" },
  retryBtn: {
    paddingHorizontal: 20,
    paddingVertical: 8,
    backgroundColor: COLORS.primary,
    borderRadius: 15,
  },
  retryText: { color: COLORS.white, fontWeight: "600" },

  // Empty
  emptyCard: {
    backgroundColor: COLORS.white,
    borderRadius: 25,
    padding: 32,
    alignItems: "center",
    gap: 12,
    marginBottom: 16,
  },
  emptyTitle: { fontSize: 16, fontWeight: "700", color: COLORS.dark, textAlign: "center" },
  emptySubtitle: { fontSize: 13, color: COLORS.textMuted, textAlign: "center", lineHeight: 20 },
  generateBtn: {
    minHeight: 56, borderRadius: 28, overflow: "hidden", marginTop: 8, width: "100%" },
  generateGradient: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 14,
    gap: 8,
  },
  generateText: { color: "#0B2540", fontWeight: "800", fontSize: 17 },

  // Matches Near Your Route section
  matchSection: {
    borderRadius: 25,
    padding: 18,
    marginBottom: 16,
    boxShadow: ELEVATION.light.e2,
  },
  matchSectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 10,
  },
  matchSectionTitle: {
    fontSize: 16,
    fontWeight: "700",
    flex: 1,
  },
  matchSectionSubtitle: {
    fontSize: 13,
    lineHeight: 19,
  },
  matchPreviewRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginBottom: 10,
  },
  matchPreviewAvatar: {
    width: 34,
    height: 34,
    borderRadius: 15,
    backgroundColor: "#E3FAFB",
    alignItems: "center",
    justifyContent: "center",
  },
  matchPreviewName: {
    fontSize: 14,
    fontWeight: "600",
  },
  matchPreviewScore: {
    fontSize: 12,
    marginTop: 1,
  },
  viewMatchesBtn: {
    fontSize: 14,
    fontWeight: "700",
    color: "#007C89",
    marginTop: 4,
  },

});
