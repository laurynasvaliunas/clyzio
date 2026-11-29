import { useState, useCallback, useMemo } from "react";
import {
  View,
  TouchableOpacity,
  FlatList,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Alert,
  LayoutAnimation,
  Platform,
  UIManager,
  RefreshControl,
} from "react-native";
import { Text } from "../../components/ui/AppText";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter, useFocusEffect } from "expo-router";
import { format, isToday, isTomorrow, parseISO } from "date-fns";
import {
  Clock,
  Leaf,
  X,
  ChevronRight,
  CheckCircle2,
} from "lucide-react-native";
import { supabase } from "../../lib/supabase";
import TripCompletionModal from "../../components/TripCompletionModal";
import ModeIcon from "../../components/ModeIcon";
import CommuteCalendar, { type CalendarRide } from "../../components/CommuteCalendar";
import { useTheme } from "../../contexts/ThemeContext";
import { getThemeColors } from "../../lib/theme";
import { useTabScreenBottomPadding } from "../../lib/sheetInsets";
import { formatCO2 } from "../../lib/format";
// Gamification math now lives server-side in the `complete-trip` edge fn.
// Profile counters (xp_points / total_co2_saved / trips_completed / badges)
// are protected against direct client writes by migration 018.
import { useToast } from "../../contexts/ToastContext";
import { completeTrip, shouldEndRide, co2Share } from "../../lib/completeTrip";
import { cancelRide } from "../../lib/cancelRide";
import { elevation as ELEVATION, depth, motion } from "../../lib/theme/tokens";
import Reanimated, { FadeInDown } from "react-native-reanimated";
import { GlowBackdrop } from "../../components/ui";

// Enable LayoutAnimation on Android
if (Platform.OS === "android" && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

// Editorial reskin — local palette re-pointed onto the warm "paper" system.
const COLORS = {
  textMuted: "#5B6B7A",   // WCAG-AA muted text (#8B989C is 2.97:1 on white)
  primary: "#007C89",   // cyan
  primaryDark: "#0B2540",// teal
  accent: "#F59E0B",    // sun
  dark: "#0B2540",      // teal
  light: "#E3FAFB",     // cyan-fog
  background: "#F4FAFB",// paper
  white: "#FFFFFF",     // ivory
  gray: "#8B989C",      // ink-4
  textSecondary: "#5B6B7A", // ink-3
  red: "#DC2626",       // clay
  green: "#059669",     // leaf
  black: "#0B2540",     // ink
};

interface Ride {
  id: string;
  rider_id: string | null;
  driver_id: string | null;
  status: string;
  origin_lat: number;
  origin_long: number;
  origin_address?: string;
  dest_lat: number;
  dest_long: number;
  dest_address?: string;
  transport_mode?: string;
  transport_label?: string;
  co2_saved: number | null;
  scheduled_at: string;
  completed_at?: string | null;
  created_at: string;
}

type TabType = "upcoming" | "history";

/**
 * UpcomingCard - Card component for upcoming trips
 */
interface UpcomingCardProps {
  item: Ride;
  userId: string | null;
  onPress: () => void;
  onComplete: () => void;
  onCancel: () => void;
  completing?: boolean;
  TC: ReturnType<typeof getThemeColors>;
}

function UpcomingCard({ item, userId, onPress, onComplete, onCancel, completing = false, TC }: UpcomingCardProps) {
  const formatScheduledTime = (dateStr: string) => {
    const date = parseISO(dateStr);
    const time = format(date, "h:mm a");

    if (isToday(date)) return { time, day: "Today" };
    if (isTomorrow(date)) return { time, day: "Tomorrow" };
    return { time, day: format(date, "MMM d") };
  };

  const getRoleBadge = () => {
    if (!userId) return null;
    if (item.driver_id === userId) return { label: "Driver", color: COLORS.primary };
    if (item.rider_id === userId) return { label: "Rider", color: COLORS.accent };
    return null;
  };

  const { time, day } = formatScheduledTime(item.scheduled_at);
  const role = getRoleBadge();
  // close-stale-rides closes open rides 24 h after their planned time; say so
  // on a ride that's already past it, instead of it vanishing unexplained.
  const overdue = parseISO(item.scheduled_at).getTime() < Date.now() - 60 * 60 * 1000;

  return (
    <TouchableOpacity style={[styles.card, { backgroundColor: TC.surface }]} onPress={onPress} activeOpacity={0.7}>
      {/* Date badge */}
      <View style={styles.dateBadge}>
        <Text style={styles.dateBadgeText}>{day}</Text>
      </View>

      {/* Route connector */}
      <View style={styles.routeConnector}>
        <View style={styles.routeDots}>
          <View style={styles.routeDotOrigin} />
          <View style={[styles.routeDotLine, { backgroundColor: TC.border }]} />
          <View style={styles.routeDotDest} />
        </View>
        <View style={styles.routeAddresses}>
          <Text style={[styles.routeText, { color: TC.text }]} numberOfLines={1}>
            {item.origin_address || "Pickup location"}
          </Text>
          <Text style={[styles.routeText, { color: TC.text }]} numberOfLines={1}>
            {item.dest_address || "Destination"}
          </Text>
        </View>
      </View>

      {/* Details row */}
      <View style={styles.cardDetailsRow}>
        <View style={styles.modeCircle}>
          <ModeIcon mode={item.transport_mode} size={18} color={COLORS.white} />
        </View>
        <View style={styles.timeChip}>
          <Clock size={14} color={TC.textSecondary} />
          <Text style={[styles.timeText, { color: TC.textSecondary }]}>{time}</Text>
        </View>
        {co2Share(item) > 0 && (
          <View style={styles.co2Chip}>
            <Leaf size={14} color={COLORS.green} />
            <Text style={styles.co2ChipText}>–{formatCO2(co2Share(item))} kg</Text>
          </View>
        )}
        <View style={{ flex: 1 }} />
        {role && (
          <View style={[styles.roleBadge, { backgroundColor: role.color + "20" }]}>
            <Text style={[styles.roleBadgeText, { color: role.color }]}>{role.label}</Text>
          </View>
        )}
      </View>

      {overdue && (
        <Text style={[styles.overdueNote, { color: TC.textSecondary }]}>
          Not completed yet. Unfinished trips close automatically 24 h after the planned time.
        </Text>
      )}

      {/* Action buttons */}
      <View style={[styles.cardActions, { borderTopColor: TC.border }]}>
        <TouchableOpacity
          style={[styles.completeBtn, completing && styles.completeBtnLoading]}
          onPress={onComplete}
          disabled={completing}
          activeOpacity={0.8}
        >
          {completing ? (
            <ActivityIndicator size="small" color="#0B2540" />
          ) : (
            <CheckCircle2 size={16} color="#0B2540" />
          )}
          <Text style={styles.completeBtnText}>
            {completing ? "Saving..." : "Mark Complete"}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.cancelBtn} onPress={onCancel} disabled={completing}>
          <X size={16} color={completing ? COLORS.gray : COLORS.red} />
          <Text style={[styles.cancelText, completing && { color: COLORS.textMuted }]}>Cancel</Text>
        </TouchableOpacity>
      </View>
    </TouchableOpacity>
  );
}

/**
 * HistoryCard - Card component for completed/past trips
 */
interface HistoryCardProps {
  item: Ride;
  onPress: () => void;
  TC: ReturnType<typeof getThemeColors>;
}

function HistoryCard({ item, onPress, TC }: HistoryCardProps) {
  const formatScheduledTime = (dateStr: string) => {
    const date = parseISO(dateStr);
    const time = format(date, "h:mm a");
    
    if (isToday(date)) return { time, day: "Today" };
    if (isTomorrow(date)) return { time, day: "Tomorrow" };
    return { time, day: format(date, "MMM d") };
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case "completed": return COLORS.green;
      case "cancelled": return COLORS.red;
      case "in_progress": return COLORS.primary;
      default: return COLORS.gray;
    }
  };

  const { time, day } = formatScheduledTime(item.scheduled_at);
  const isCancelled = item.status === "cancelled";

  return (
    <TouchableOpacity
      style={[styles.card, { backgroundColor: TC.surface }, isCancelled && styles.cardCancelled]}
      onPress={onPress}
      activeOpacity={0.7}
    >
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <View style={styles.historyLeft}>
          <View style={[styles.modeIcon, isCancelled && { opacity: 0.4 }]}>
            {item.status === "completed" ? (
              <CheckCircle2 size={20} color={COLORS.white} />
            ) : (
              <ModeIcon mode={item.transport_mode} size={20} color={COLORS.white} />
            )}
          </View>
        </View>

        <View style={styles.historyCenter}>
          <Text style={[styles.historyDate, { color: TC.text }, isCancelled && styles.textCancelled]}>
            {day} • {time}
          </Text>
          <Text style={[styles.historyRoute, { color: TC.textSecondary }, isCancelled && styles.textCancelled]} numberOfLines={1}>
            {item.origin_address?.split(",")[0] || "Origin"} → {item.dest_address?.split(",")[0] || "Destination"}
          </Text>
          <View style={styles.statusRow}>
            <View style={[styles.statusDot, { backgroundColor: getStatusColor(item.status) }]} />
            <Text style={[styles.statusText, { color: getStatusColor(item.status) }]}>
              {item.status.charAt(0).toUpperCase() + item.status.slice(1)}
            </Text>
            {!!item.transport_label && (
              <Text style={[styles.transportModeSmall, { color: TC.textSecondary }]}> • {item.transport_label}</Text>
            )}
          </View>
        </View>

        <View style={styles.historyRight}>
          {co2Share(item) > 0 && !isCancelled ? (
            <View style={styles.co2Badge}>
              <Leaf size={13} color={COLORS.green} />
              <Text style={styles.co2Text}>–{formatCO2(co2Share(item))} kg</Text>
            </View>
          ) : (
            <ChevronRight size={20} color={TC.textSecondary} />
          )}
        </View>
      </View>
    </TouchableOpacity>
  );
}

/**
 * EmptyState - Shown when no rides are available
 */
interface EmptyStateProps {
  isUpcoming: boolean;
  onPlanTrip: () => void;
  /** Upcoming is empty: offer or find a carpool (Daily Commute). */
  onOfferRide: () => void;
  TC: ReturnType<typeof getThemeColors>;
}

function EmptyState({ isUpcoming, onPlanTrip, onOfferRide, TC }: EmptyStateProps) {
  return (
    <View style={styles.emptyState}>
      <View style={styles.emptyIcon}>
        <Leaf size={48} color={COLORS.primary} />
      </View>
      <Text style={[styles.emptyTitle, { color: TC.text }]}>
        {isUpcoming ? "Nothing planned yet" : "No history yet"}
      </Text>
      <Text style={[styles.emptySubtitle, { color: TC.textSecondary }]}>
        {isUpcoming
          ? "Share your route, and a colleague might join you"
          : "Complete some rides to see your impact here."}
      </Text>
      <TouchableOpacity style={styles.emptyButton} onPress={isUpcoming ? onOfferRide : onPlanTrip}>
        <Text style={styles.emptyButtonText}>{isUpcoming ? "Offer / find a ride" : "Plan your route"}</Text>
      </TouchableOpacity>
    </View>
  );
}

/**
 * ActivityScreen - Main component showing upcoming and completed trips
 */
export default function ActivityScreen() {
  const router = useRouter();
  const { isDark } = useTheme();
  const TC = getThemeColors(isDark);
  // Clears the floating tab bar, which sits higher with Android 3-button navigation.
  const bottomPad = useTabScreenBottomPadding();
  const { showToast } = useToast();
  const [activeTab, setActiveTab] = useState<TabType>("upcoming");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  // A failed load must not look like "No commutes planned".
  const [loadError, setLoadError] = useState(false);
  const [rides, setRides] = useState<Ride[]>([]);
  const [userId, setUserId] = useState<string | null>(null);
  // Trip completion modal state
  const [showCompletionModal, setShowCompletionModal] = useState(false);
  const [completionData, setCompletionData] = useState({
    xpEarned: 0,
    co2Saved: 0,
    distance: 0,
    leveledUp: false,
    newLevel: 0,
  });
  const [completingId, setCompletingId] = useState<string | null>(null);

  // Commute calendar (moved here from the Impact tab — it's activity history,
  // so it belongs with the trip list). Fed by the already-loaded history rides.
  const calendarRides: CalendarRide[] = useMemo(
    () =>
      activeTab === "history"
        ? rides
            .filter((r) => r.status === "completed" && r.completed_at)
            .map((r) => ({ completed_at: r.completed_at ?? null, transport_mode: r.transport_mode ?? null }))
        : [],
    [rides, activeTab],
  );

  /**
   * Load rides based on active tab
   * Fetches upcoming or history rides from Supabase
   */
  const loadRides = useCallback(async (opts?: { pull?: boolean }) => {
    if (opts?.pull) setRefreshing(true);
    else setLoading(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        setLoading(false);
        return;
      }
      setUserId(user.id);

      const now = new Date().toISOString();

      let query = supabase
        .from("rides")
        .select("*")
        .or(`rider_id.eq.${user.id},driver_id.eq.${user.id}`);

      if (activeTab === "upcoming") {
        // Upcoming: any active status — user must manually complete or cancel
        query = query
          .in("status", ["scheduled", "requested", "accepted", "in_progress"])
          .order("scheduled_at", { ascending: true });
      } else {
        // History: only explicitly completed or cancelled trips
        query = query
          .in("status", ["completed", "cancelled"])
          .order("scheduled_at", { ascending: false });
      }

      const { data, error } = await query.limit(50);

      if (error) {
        console.error("Error fetching rides:", error);
        setLoadError(true);
      } else {
        if (__DEV__) { console.log(`✅ Fetched ${data?.length || 0} rides for ${activeTab}:`, data); }
        setRides(data || []);
        setLoadError(false);
      }
    } catch (error) {
      console.error("Error:", error);
      setLoadError(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [activeTab]);

  // Reload rides when tab changes or screen comes into focus
  useFocusEffect(
    useCallback(() => {
      loadRides();
    }, [loadRides])
  );

  /**
   * Handle tab change with animation
   */
  const handleTabChange = (tab: TabType) => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setActiveTab(tab);
  };

  /**
   * Cancel a ride
   */
  const confirmCancel = useCallback(async (rideId: string) => {
    Alert.alert(
      "Cancel Ride",
      "Are you sure you want to cancel this ride?",
      [
        { text: "No", style: "cancel" },
        {
          text: "Yes, Cancel",
          style: "destructive",
          onPress: async () => {
            // cancel-ride also releases a confirmed carpool and tells the partner.
            const outcome = await cancelRide(rideId);
            if (!outcome.ok) {
              showToast({ title: "Couldn't cancel", message: outcome.message, type: "error" });
              return;
            }
            loadRides();
          },
        },
      ]
    );
  }, [loadRides, showToast]);

  /**
   * Complete a trip
   *
   * As of audit fix C2, the entire XP / CO₂ / trips_completed / badges
   * write happens in the `complete-trip` edge function — those columns are
   * protected against direct client writes by the BEFORE-UPDATE trigger
   * added in migration 018. This handler now:
   *   1. Confirms with native Alert (reversible action guard)
   *   2. Shows per-card loading state
   *   3. Calls the edge function (server computes XP, CO₂, badges, distance)
   *   4. Shows the celebration modal with the server-returned deltas
   *   5. Refreshes the list so the trip moves to History
   */
  const handleComplete = useCallback(async (ride: Ride) => {
    Alert.alert(
      "Complete Trip",
      "Mark this trip as completed?",
      [
        { text: "Not Yet", style: "cancel" },
        {
          text: "Yes, Complete",
          style: "default",
          onPress: async () => {
            setCompletingId(ride.id);
            try {
              const outcome = await completeTrip(ride.id, shouldEndRide(ride, userId));
              if (!outcome.ok) {
                showToast({ title: "Couldn't complete trip", message: outcome.message, type: "error" });
                return;
              }
              const data = outcome.data;
              if (data.already_completed) {
                showToast({ title: 'Already completed', message: 'This trip was already marked complete.', type: 'info' });
              } else {
                setCompletionData({
                  xpEarned: data.xp_earned,
                  co2Saved: data.co2_saved,
                  distance: data.distance_km,
                  leveledUp: data.leveled_up,
                  newLevel: data.new_level ?? 0,
                });
                setShowCompletionModal(true);
              }

              // Refresh the list either way so status updates locally.
              loadRides();
            } finally {
              setCompletingId(null);
            }
          },
        },
      ]
    );
  }, [loadRides, showToast, userId]);

  /**
   * Render function for FlatList items
   */
  const renderCard = useCallback(({ item, index }: { item: Ride; index: number }) => {
    // Cards rise in one after another (first screenful only).
    const entering = FadeInDown.delay(Math.min(index, 6) * motion.stagger).springify().damping(18);
    if (activeTab === "upcoming") {
      return (
        <Reanimated.View entering={entering}>
        <UpcomingCard
          item={item}
          userId={userId}
          onPress={() => router.push(`/trip/${item.id}`)}
          onComplete={() => handleComplete(item)}
          onCancel={() => confirmCancel(item.id)}
          completing={completingId === item.id}
          TC={TC}
        />
        </Reanimated.View>
      );
    } else {
      return (
        <Reanimated.View entering={entering}>
        <HistoryCard
          item={item}
          onPress={() => router.push(`/trip/${item.id}`)}
          TC={TC}
        />
        </Reanimated.View>
      );
    }
  }, [activeTab, userId, router, handleComplete, confirmCancel, completingId, TC]);

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: TC.background }]}>
      <GlowBackdrop variant="subtle" style={styles.glow} />
      {/* Header */}
      <View style={styles.header}>
        <Text style={[styles.headerTitle, { color: TC.text }]}>Activity</Text>
      </View>

      {/* Tab Switcher */}
      <View style={styles.tabContainer}>
        <View style={[styles.tabSwitcher, { backgroundColor: TC.surface }]}>
          <TouchableOpacity
            style={[
              styles.tab,
              activeTab === "upcoming" ? styles.tabActive : { backgroundColor: TC.surface2 },
            ]}
            onPress={() => handleTabChange("upcoming")}
          >
            <Text style={[styles.tabText, { color: TC.text }, activeTab === "upcoming" && styles.tabTextActive]}>
              Upcoming
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.tab,
              activeTab === "history" ? styles.tabActive : { backgroundColor: TC.surface2 },
            ]}
            onPress={() => handleTabChange("history")}
          >
            <Text style={[styles.tabText, { color: TC.text }, activeTab === "history" && styles.tabTextActive]}>
              History
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Content */}
      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={COLORS.primary} />
        </View>
      ) : loadError && rides.length === 0 ? (
        <View style={styles.loadingContainer}>
          <Text style={[styles.emptyTitle, { color: TC.text }]}>Couldn&apos;t load your trips</Text>
          <Text style={[styles.emptySubtitle, { color: TC.textSecondary }]}>
            Check your connection and try again.
          </Text>
          <TouchableOpacity
            style={styles.emptyButton}
            onPress={() => loadRides()}
            accessibilityRole="button"
          >
            <Text style={styles.emptyButtonText}>Try again</Text>
          </TouchableOpacity>
        </View>
      ) : rides.length === 0 ? (
        /* Zero-history users still get the calendar — it's the clearest
           explanation of what this tab will fill up with (it used to be a
           ListHeaderComponent, so it never rendered for them). */
        <ScrollView
          contentContainerStyle={[styles.listContent, { paddingBottom: bottomPad }]}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => loadRides({ pull: true })}
              tintColor={COLORS.primary}
            />
          }
        >
          {activeTab === "history" && (
            <CommuteCalendar rides={calendarRides} isDark={isDark} />
          )}
          <EmptyState
            isUpcoming={activeTab === "upcoming"}
            onPlanTrip={() => router.push("/(tabs)")}
            onOfferRide={() => router.push("/daily-commute")}
            TC={TC}
          />
        </ScrollView>
      ) : (
        <FlatList
          data={rides}
          keyExtractor={(item) => item.id}
          renderItem={renderCard}
          contentContainerStyle={[styles.listContent, { paddingBottom: bottomPad }]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => loadRides({ pull: true })}
              tintColor={COLORS.primary}
            />
          }
          ListHeaderComponent={
            activeTab === "history" ? (
              <CommuteCalendar rides={calendarRides} isDark={isDark} />
            ) : null
          }
        />
      )}

      {/* Trip Completion Modal */}
      <TripCompletionModal
        visible={showCompletionModal}
        onClose={() => {
          setShowCompletionModal(false);
          // Switch to History so the user immediately sees their completed trip
          handleTabChange("history");
        }}
        xpEarned={completionData.xpEarned}
        co2Saved={completionData.co2Saved}
        distance={completionData.distance}
        leveledUp={completionData.leveledUp}
        newLevel={completionData.newLevel}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  // ===== CONTAINER & HEADER =====
  container: {
    flex: 1,
    backgroundColor: COLORS.background
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 8,
  },
  headerTitle: {
    fontWeight: "700",
    fontSize: 40,
    lineHeight: 48,
    letterSpacing: -0.8,
    color: COLORS.dark
  },

  // ===== TAB SWITCHER =====
  tabContainer: {
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  tabSwitcher: {
    flexDirection: "row",
    backgroundColor: COLORS.white,
    borderRadius: 999,
    padding: 4,
    boxShadow: ELEVATION.light.e2,
  },
  tab: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    borderRadius: 999,
  },
  tabActive: {
    backgroundColor: "#09E0E8",
    boxShadow: "inset 0px -3px 0px rgba(11,37,64,0.14), 0px 6px 14px rgba(9,224,232,0.35)",
    borderTopWidth: 1.5,
    borderTopColor: "rgba(255,255,255,0.45)",
  },
  glow: { bottom: undefined, height: 360 },
  tabText: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.textMuted
  },
  tabTextActive: {
    color: "#0B2540",
    fontWeight: "800",
  },
  
  // ===== LOADING & LIST =====
  loadingContainer: { 
    flex: 1, 
    alignItems: "center", 
    justifyContent: "center" 
  },
  listContent: {
    padding: 16,
    // paddingBottom is set inline (bottomPad) so it clears the tab bar.
    gap: 12
  },
  
  // ===== CARD SHARED =====
  card: {
    backgroundColor: COLORS.white,
    borderRadius: 28,
    padding: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(11,37,64,0.06)",
    boxShadow: ELEVATION.light.e3,
  },
  cardCancelled: {
    opacity: 0.5
  },

  // Date badge (shown at top of card)
  dateBadge: {
    alignSelf: "flex-start",
    backgroundColor: COLORS.light,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    marginBottom: 10,
  },
  dateBadgeText: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.primary,
  },

  // ===== UPCOMING CARD =====
  cardLeft: {
    width: 70,
    alignItems: "center"
  },
  cardTime: {
    fontSize: 16,
    fontWeight: "700",
    color: COLORS.dark
  },
  cardDay: {
    fontSize: 12,
    color: COLORS.textMuted,
    marginTop: 2
  },
  cardCenter: {
    flex: 1,
    paddingHorizontal: 12
  },

  // Route connector (dots + line)
  routeConnector: {
    flexDirection: "row",
    gap: 12,
    marginBottom: 12,
  },
  routeDots: {
    alignItems: "center",
    paddingTop: 2,
  },
  routeDotOrigin: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: COLORS.primary,
  },
  routeDotLine: {
    width: 2,
    flex: 1,
    backgroundColor: "#EEF6F7",
    marginVertical: 3,
    minHeight: 14,
  },
  routeDotDest: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: COLORS.accent,
  },
  routeAddresses: {
    flex: 1,
    gap: 10,
  },
  routeText: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.dark,
  },

  routeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8
  },
  routeDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: COLORS.gray
  },
  routeLine: {
    width: 2,
    height: 16,
    backgroundColor: COLORS.light,
    marginLeft: 4,
    marginVertical: 2
  },
  transportMode: {
    fontSize: 12,
    color: COLORS.textMuted,
    marginTop: 4,
    fontWeight: "500"
  },

  // Details row (mode icon + time + co2)
  cardDetailsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    marginTop: 4,
  },
  modeCircle: {
    width: 38,
    height: 38,
    borderRadius: 24,
    backgroundColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
    boxShadow: depth.emboss,
  },
  timeChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  timeText: {
    fontSize: 13,
    color: COLORS.textSecondary,
    fontWeight: "500",
  },
  co2Chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  co2ChipText: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.green,
  },

  cardRight: {
    alignItems: "flex-end",
    justifyContent: "space-between"
  },
  roleBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8
  },
  roleBadgeText: {
    fontSize: 11,
    fontWeight: "700"
  },
  completeBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 48, // was ~41 pt — under the 44 pt minimum
    backgroundColor: "#09E0E8",
    paddingVertical: 12,
    borderRadius: 30, // pill, like the app's other primary buttons
    boxShadow: depth.ctaGlow,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.22)",
  },
  completeBtnLoading: {
    opacity: 0.7,
  },
  completeBtnText: {
    fontSize: 14,
    color: "#0B2540",
    fontWeight: "800",
  },
  cancelBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 4,
  },
  cancelText: {
    fontSize: 13,
    color: COLORS.red,
    fontWeight: "500",
  },
  overdueNote: {
    fontSize: 12,
    lineHeight: 17,
    marginTop: 12,
  },
  cardActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "#EEF6F7",
  },

  // Partner row
  partnerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "#EEF6F7",
  },
  partnerAvatar: {
    width: 30,
    height: 30,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  partnerAvatarText: {
    fontSize: 11,
    fontWeight: "700",
    color: COLORS.white,
  },
  partnerName: {
    fontSize: 13,
    color: COLORS.textSecondary,
    fontWeight: "500",
  },

  // ===== HISTORY CARD =====
  historyLeft: {
    width: 50,
    alignItems: "center",
    justifyContent: "center"
  },
  modeIcon: {
    width: 38,
    height: 38,
    borderRadius: 24,
    backgroundColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
    boxShadow: depth.emboss,
  },
  historyCenter: {
    flex: 1,
    paddingHorizontal: 12,
    justifyContent: "center"
  },
  historyDate: {
    fontSize: 14,
    color: COLORS.dark,
    fontWeight: "500"
  },
  historyRoute: {
    fontSize: 13,
    color: COLORS.textMuted,
    marginTop: 2
  },
  textCancelled: {
    textDecorationLine: "line-through",
    color: COLORS.textMuted
  },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 4
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4
  },
  statusText: {
    fontSize: 12,
    fontWeight: "500"
  },
  transportModeSmall: {
    fontSize: 12,
    color: COLORS.textMuted,
    fontWeight: "400"
  },
  historyRight: {
    alignItems: "flex-end",
    justifyContent: "center"
  },
  co2Badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: COLORS.green + "15",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
  },
  co2Text: {
    fontSize: 14,
    fontWeight: "700",
    color: COLORS.green
  },
  
  // ===== EMPTY STATE =====
  emptyState: { 
    flex: 1, 
    alignItems: "center", 
    justifyContent: "center", 
    padding: 32 
  },
  emptyIcon: {
    width: 100,
    height: 100,
    borderRadius: 999,
    backgroundColor: COLORS.light,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 20,
  },
  emptyTitle: { 
    fontSize: 20, 
    fontWeight: "700", 
    color: COLORS.dark, 
    marginBottom: 8 
  },
  emptySubtitle: { 
    fontSize: 14, 
    color: COLORS.textMuted, 
    textAlign: "center", 
    lineHeight: 22 
  },
  emptyButton: {
    minHeight: 56,
    backgroundColor: "#09E0E8",
    paddingHorizontal: 24,
    paddingVertical: 14,
    borderRadius: 28,
    marginTop: 24,
    boxShadow: depth.ctaGlow,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.22)",
  },
  emptyButtonText: { 
    color: "#0B2540", 
    fontSize: 16, 
    fontWeight: "800"
  },
});

