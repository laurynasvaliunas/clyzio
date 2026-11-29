import React, { useState, useRef, useEffect, memo } from "react";
import {
  View,
  TouchableOpacity,
  Modal,
  StyleSheet,
  Animated,
  Platform,
  Keyboard,
  ActivityIndicator,
  Alert,
  ScrollView,
  useWindowDimensions,
} from "react-native";
import { KeyboardAvoidingView, useKeyboardState } from "react-native-keyboard-controller";
import { KeyboardScroll, ADDRESS_FIELD_OFFSET } from "./ui/KeyboardScroll";
import { Text, TextInput } from "./ui/AppText";
import {
  Car,
  Users,
  Footprints,
  X,
  MapPin,
  Navigation2,
  ChevronDown,
  ChevronUp,
  Calendar,
  Clock,
  Plus,
  Minus,
  School,
} from "lucide-react-native";
import { modeIconFor } from "./ModeIcon";
import { modeKgPerKm } from "../lib/emissionFactors";
import { formatCO2kg, formatTimeOfDay } from "../lib/format";
import * as Haptics from "expo-haptics";
import DateTimePicker from "@react-native-community/datetimepicker";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { tabBarSpace, useSheetBottomPadding, usesButtonNavigation } from "../lib/sheetInsets";
import { supabase } from "../lib/supabase";
import { friendlyError } from "../lib/friendlyError";
import { useToast } from "../contexts/ToastContext";
import { computeLocalModes, getFuelBaseCO2, getVehicleCO2, getPrimaryVehicle } from "../lib/commuteUtils";
import { Vehicle, parseVehicles } from "../lib/vehicles";
import { useDailyCommuteStore, CarpoolError } from "../store/useDailyCommuteStore";
import { cancelRide } from "../lib/cancelRide";
import { dayLabel } from "../lib/localDate";
import OpenTripToggle from "./OpenTripToggle";

import { searchAddresses, MIN_QUERY_LENGTH, type AddressSuggestion, type LatLng } from "../lib/addressSearch";
import { elevation as ELEVATION, depth } from "../lib/theme/tokens";
/**
 * Sheet size for the current window and keyboard. Once the mode section is
 * visible the sheet has a fixed height, so toggling Solo/Driver/Rider swaps
 * inner content without resizing (and jumping) it. With the keyboard up the
 * sheet never grows past the space between the status bar and the keyboard —
 * it used to keep its 85 % height and push the address fields off the top.
 */
export function plannerSheetSize(windowHeight: number, keyboardHeight: number, topInset: number) {
  const maxHeight = Math.min(windowHeight * 0.92, windowHeight - keyboardHeight - topInset - 8);
  return { fixedHeight: Math.min(windowHeight * 0.85, maxHeight), maxHeight };
}

// Editorial reskin — local palette re-pointed onto the warm "paper" system.
const COLORS = {
  textMuted: "#5B6B7A",   // WCAG-AA muted text (#8B989C is 2.97:1 on white)
  primary: "#007C89",   // cyan
  white: "#FFFFFF",     // ivory
  gray: "#8B989C",      // ink-4
  lightGray: "#EEF6F7", // paper-2
  dark: "#0B2540",      // teal
  accent: "#F59E0B",    // sun
  green: "#059669",     // leaf
  red: "#DC2626",       // clay
  roleLayer: "#D3F4F7", // brand cyan tint: the Solo / Driver / Passenger layer
  roleLayerEdge: "#AEE9EE",
  greenestBg: "#ECFDF5", // light green: the greenest option for this trip
  greenestEdge: "#A7F3D0",
};

/** A stop on the way (school, kindergarten…), in the order it's visited. */
interface PlannerStop {
  key: string;
  /** Null until an address is picked; such a stop isn't saved. */
  coords: { lat: number; lng: number } | null;
  description: string;
}
/** Stops one trip can have (Mapbox routes through up to 25 points). */
const MAX_STOPS = 5;
let stopSeq = 0;
const newStop = (): PlannerStop => ({ key: `stop-${++stopSeq}`, coords: null, description: "" });

/** One vertical gap between every stacked block in the sheet. */
const GAP = 12;

/** The pinned footer's bottom padding before it clears Android's navigation bar. */
const FOOTER_BASE_PADDING = 32;

// Base transport modes, in the design's display order — "my_car" co2 is
// patched at runtime from user's fuel type
// One brand colour for every mode icon (the impact signal is the CO₂ dot,
// not a rainbow of per-mode hues).
const BASE_TRANSPORT_MODES = [
  { id: "public",  label: "Public transport",   icon: modeIconFor("public"),  co2: modeKgPerKm("public"), color: COLORS.primary },
  { id: "my_car",  label: "Car",                icon: modeIconFor("my_car"),  co2: modeKgPerKm("my_car"), color: COLORS.primary },
  { id: "bike",    label: "Bike",               icon: modeIconFor("bike"),    co2: 0,     color: COLORS.primary },
  { id: "ebike",   label: "E-bike / E-scooter", icon: modeIconFor("ebike"),   co2: modeKgPerKm("ebike"), color: COLORS.primary },
  { id: "walking", label: "Walking",            icon: modeIconFor("walking"), co2: 0,     color: COLORS.primary },
  // Taxi — CO₂ estimated as an average hybrid car (Prius is the most common
  // EU taxi). A disclaimer is shown when this mode is selected. (PDF Branch C)
  { id: "taxi",    label: "Taxi",               icon: modeIconFor("taxi"),    co2: modeKgPerKm("taxi"), color: COLORS.primary },
  { id: "moto",    label: "Motorcycle / Moped", icon: modeIconFor("moto"),    co2: modeKgPerKm("moto"), color: COLORS.primary },
  // Kick scooter, skateboard, roller skates… zero emissions.
  { id: "nomotor", label: "Other, no motor",    icon: modeIconFor("nomotor"), co2: 0,     color: COLORS.primary },
  // Working from home — a zero-commute day. No route required. (PDF Stage 3)
  { id: "wfh",     label: "Working from home",  icon: modeIconFor("wfh"),     co2: 0,     color: COLORS.primary },
];

/** The Solo action button's words for each mode; "Go with <label>" for any mode not listed. */
const MODE_ACTION_LABELS: Record<string, string> = {
  public: "Take public transport",
  my_car: "Drive to work",
  bike: "Bike to work",
  ebike: "Ride electric",
  walking: "Walk to work",
  taxi: "Take a taxi",
  moto: "Ride your motorcycle",
  nomotor: "Roll to work",
  wfh: "Log a home day",
};

/**
 * CO₂ intensity → dot colour (PDF Stage 3: "each card shows a small CO₂
 * indicator — a colored dot green/yellow/orange — so the user associates
 * transport with impact before choosing"). Thresholds in kg/km.
 */
function co2DotColor(co2PerKm: number): string {
  if (co2PerKm <= 0.001) return "#059669";   // leaf — zero/near-zero
  if (co2PerKm < 0.05) return "#059669";      // leaf — low (e-bike, transit)
  if (co2PerKm < 0.13) return "#F59E0B";      // sun — medium (hybrid/taxi)
  return "#DC2626";                            // clay — high (car/moto)
}

// --- ISOLATED INPUT COMPONENT ---
interface CustomAddressInputProps {
  placeholder: string;
  icon: React.ReactNode;
  onSelect: (data: { description: string; location: { lat: number; lng: number } }) => void;
  inputRef?: React.RefObject<TextInput | null>;
  initialValue?: string;
  /** Keyboard return key: "next" jumps to `onSubmitEditing`'s field. */
  returnKeyType?: "next" | "done";
  onSubmitEditing?: () => void;
  /** Search around this point (the trip's other end) instead of the saved home. */
  near?: LatLng | null;
  /** Stacking order; a field higher up needs a higher one so its list covers the fields below. */
  zIndex?: number;
}
const CustomAddressInput = ({
  placeholder,
  icon,
  onSelect,
  inputRef,
  initialValue,
  returnKeyType = "done",
  onSubmitEditing,
  near,
  zIndex,
}: CustomAddressInputProps) => {
  const [text, setText] = useState(initialValue ?? "");
  const [results, setResults] = useState<AddressSuggestion[]>([]);
  const [isFocused, setIsFocused] = useState(false);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Only the latest search may fill the list (see lib/addressSearch.ts).
  const searchSeq = useRef(0);
  // A field that goes away (stop removed, planner closed) drops its pending search.
  useEffect(
    () => () => {
      searchSeq.current += 1;
      if (debounceTimer.current) clearTimeout(debounceTimer.current);
    },
    [],
  );

  const searchPlaces = (searchText: string) => {
    setText(searchText);
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    const seq = ++searchSeq.current;
    if (searchText.trim().length < MIN_QUERY_LENGTH) {
      setResults([]);
      return;
    }
    debounceTimer.current = setTimeout(async () => {
      const found = await searchAddresses(searchText, { near });
      if (seq === searchSeq.current) setResults(found);
    }, 350);
  };

  const handleSelect = (item: AddressSuggestion) => {
    Keyboard.dismiss();
    // A search still on its way must not reopen the list after the pick.
    searchSeq.current += 1;
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    setText(item.place_name);
    setResults([]);
    setIsFocused(false);
    const [lng, lat] = item.coordinates;
    onSelect({ description: item.place_name, location: { lat, lng } });
  };

  return (
    <View style={[styles.inputContainer, zIndex != null && { zIndex }]}>
      <View style={styles.inputRow}>
        {icon}
        <TextInput
          ref={inputRef}
          style={styles.input}
          placeholder={placeholder}
          value={text}
          onChangeText={searchPlaces}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setTimeout(() => setIsFocused(false), 200)}
          placeholderTextColor={COLORS.gray}
          autoCapitalize="words"
          autoCorrect={false}
          textContentType="fullStreetAddress"
          autoComplete="street-address"
          returnKeyType={returnKeyType}
          onSubmitEditing={onSubmitEditing}
          blurOnSubmit={returnKeyType === "done"}
        />
      </View>

      {isFocused && results.length > 0 && (
        // Its own scroll box: five rows are taller than the space under the field.
        <ScrollView
          style={styles.resultsList}
          contentContainerStyle={styles.resultsListContent}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
        >
          {results.map((item, index) => (
            <TouchableOpacity
              key={`${item.id}-${index}`}
              style={styles.resultItem}
              onPress={() => handleSelect(item)}
              accessibilityRole="button"
              accessibilityLabel={item.place_name}
            >
              <MapPin size={16} color={COLORS.gray} />
              <View style={styles.resultTextWrap}>
                <Text style={styles.resultTitle} numberOfLines={1}>{item.title}</Text>
                {!!item.subtitle && (
                  <Text style={styles.resultSubtitle} numberOfLines={1}>{item.subtitle}</Text>
                )}
              </View>
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}
    </View>
  );
};

interface TripPlannerModalProps {
  visible: boolean;
  onClose: () => void;
  onTripStart: (data: {
    rideId?: string | null;
    origin: { lat: number; lng: number; description: string };
    destination: { lat: number; lng: number; description: string };
    /** Stops on the way, in order. */
    waypoints?: Array<{ lat: number; lng: number; description: string }>;
    mode: any;
    role: string;
    scheduledTime?: Date;
    /** Public transport: the chosen option's route as an encoded polyline. */
    routePolyline?: string | null;
  }) => void;
  initialMode?: string; // Pre-select a transport mode when opened from AI Planner
  initialOrigin?: { lat: number; lng: number; description: string }; // Pre-fill origin (AI Planner / Map home)
  initialDest?: { lat: number; lng: number; description: string };   // Pre-fill destination (AI Planner / Map work)
  initialDate?: Date; // Seed the scheduled date (e.g. from the Today/Tomorrow toggle)
}

const TripPlannerModal: React.FC<TripPlannerModalProps> = ({ visible, onClose, onTripStart, initialMode, initialOrigin, initialDest, initialDate }) => {
  const { showToast } = useToast();
  const insets = useSafeAreaInsets();
  // Live sizes: the window can change (split screen, rotation, Android
  // resizing) and the keyboard takes part of it while typing.
  const { height } = useWindowDimensions();
  const keyboardHeight = useKeyboardState((k) => (k.isVisible ? k.height : 0));
  const keyboardOpen = keyboardHeight > 0;
  const sheetSize = plannerSheetSize(height, keyboardHeight, insets.top);
  // The pinned footer sits on the sheet's bottom edge. This Modal draws under
  // Android's navigation bar, and a fixed 32 left half the button behind the
  // 48 dp 3-button bar; iOS keeps 32.
  const footerPad = useSheetBottomPadding(FOOTER_BASE_PADDING);
  const destInputRef = useRef<TextInput>(null);
  // Tab bar height = standard 49px + device bottom safe area (home indicator).
  // With Android 3-button navigation the floating bar sits higher, above the
  // system bar, so use its real space there.
  const TAB_BAR_HEIGHT = usesButtonNavigation(Platform.OS, insets.bottom)
    ? tabBarSpace(Platform.OS, insets.bottom)
    : 49 + insets.bottom;
  const [step, setStep] = useState<"location" | "mode">("location");
  const [role, setRole] = useState<"solo" | "driver" | "rider">("solo");
  
  // Location state (isolated from parent)
  const [originCoords, setOriginCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [destCoords, setDestCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [originDescription, setOriginDescription] = useState("");
  const [destDescription, setDestDescription] = useState("");
  // Stops on the way, in order (was a single school / kindergarten stop).
  const [stops, setStops] = useState<PlannerStop[]>([]);
  const [routeDistance, setRouteDistance] = useState<number>(0); // Distance in km
  
  // Mode state
  const [selectedMode, setSelectedMode] = useState<any>(null);
  
  // User's actual car CO₂ factor — fetched from profile on first open
  const [userCarCO2, setUserCarCO2] = useState<number>(0.192);
  // Garage: pick which vehicle this trip uses for the CO₂ comparison.
  const [garage, setGarage] = useState<Vehicle[]>([]);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);
  // Rider privacy: share exact pickup address with the driver? (default from profile)
  const [sharePickup, setSharePickup] = useState<boolean>(true);

  // Build transport modes with the user's real car CO₂ factor applied to "my_car"
  const TRANSPORT_MODES = BASE_TRANSPORT_MODES.map(m =>
    m.id === "my_car" ? { ...m, co2: userCarCO2 } : m
  );

  // Carpool (Driver/Rider) inline form state.
  const [capacity, setCapacity] = useState(1);          // driver seats
  const [isSubmittingCarpool, setIsSubmittingCarpool] = useState(false);
  // Employees can open this trip to commuters outside their company (045).
  const [hasCompany, setHasCompany] = useState(false);
  const [openToIndependents, setOpenToIndependents] = useState(false);

  // Branch B — public-transit options (Google Directions via transit-routes fn)
  type TransitOption = {
    summary: string; submode: string; duration_min: number;
    departure_text: string | null; arrival_text: string | null;
    // Unix seconds; absent from responses cached before the 28 Oct 2026 deploy.
    departure_ts?: number | null; arrival_ts?: number | null;
    distance_km: number; co2_per_km: number; co2_kg: number;
    // The option's own route (encoded polyline); absent from older responses.
    polyline?: string | null;
  };
  /** "08:09" in the phone's own clock format, else Google's text. */
  const transitLeaves = (opt: TransitOption) =>
    (opt.departure_ts ? formatTimeOfDay(opt.departure_ts * 1000) : null) ?? opt.departure_text;
  const [transitOptions, setTransitOptions] = useState<TransitOption[]>([]);
  const [isLoadingTransit, setIsLoadingTransit] = useState(false);
  const [transitFetched, setTransitFetched] = useState(false);
  const [selectedTransitIdx, setSelectedTransitIdx] = useState<number | null>(null);

  // Key used to force re-mount address inputs (so they reset when modal closes/pre-fills)
  const [addressMountKey, setAddressMountKey] = useState(0);

  // Scheduling state - default to 15 minutes from now so trips appear in "Upcoming"
  const [scheduledDate, setScheduledDate] = useState(() => {
    const date = new Date();
    date.setMinutes(date.getMinutes() + 15);
    return date;
  });
  // Which carpool picker is open: separate Date and Time controls.
  const [pickerField, setPickerField] = useState<"date" | "time" | null>(null);

  const slideAnim = useRef(new Animated.Value(0)).current;

  // ── Minimize state ──────────────────────────────────────────────────────────
  const [isMinimized, setIsMinimized] = useState(false);
  const minimizeTranslate = useRef(new Animated.Value(0)).current;
  const backdropOpacityAnim = useRef(new Animated.Value(0.35)).current;
  const sheetHeightRef = useRef(0);
  const MINI_BAR_H = 82; // handle(25) + header row(57)

  const toggleMinimize = () => {
    const nextMinimized = !isMinimized;
    // Translate down by (sheetHeight - miniBar - tabBar) so the mini bar floats
    // just above the tab bar rather than sliding behind it.
    const tabBarOffset = TAB_BAR_HEIGHT + 8; // 8px breathing room above tab bar
    const offset = nextMinimized
      ? (sheetHeightRef.current > 0
          ? sheetHeightRef.current - MINI_BAR_H - tabBarOffset
          : height * 0.55)
      : 0;
    Animated.parallel([
      Animated.spring(minimizeTranslate, {
        toValue: offset,
        friction: 9,
        tension: 60,
        useNativeDriver: true,
      }),
      Animated.timing(backdropOpacityAnim, {
        toValue: nextMinimized ? 0 : 0.35,
        duration: 200,
        useNativeDriver: true,
      }),
    ]).start();
    setIsMinimized(nextMinimized);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  };

  // Fetch user's fuel type once on first open to set accurate "My Car" CO₂
  React.useEffect(() => {
    if (!visible) return;
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      // Try the full select; if the new columns aren't present yet (prod
      // schema lagging migration 20260520_014), fall back to the legacy
      // single-column read so "My Car" CO₂ is still accurate for review.
      let resp = await supabase
        .from("profiles")
        .select("car_fuel_type, vehicles, primary_vehicle_id, share_pickup_address, company_id")
        .eq("id", user.id)
        .single();
      if (resp.error) {
        resp = await supabase
          .from("profiles")
          .select("car_fuel_type")
          .eq("id", user.id)
          .single();
      }
      const data = resp.data;
      if (!data) return;
      const vehicles = parseVehicles((data as any).vehicles);
      setGarage(vehicles);
      setSharePickup((data as any).share_pickup_address ?? true);
      setHasCompany((data as any).company_id != null);
      const primary = getPrimaryVehicle(vehicles, (data as any).primary_vehicle_id);
      if (primary) {
        setSelectedVehicleId(primary.id);
        setUserCarCO2(getVehicleCO2(primary));
      } else if (data.car_fuel_type) {
        // Legacy single-car users with no garage yet
        setUserCarCO2(getFuelBaseCO2(data.car_fuel_type));
      }
    })();
  }, [visible]);

  // Recompute the "My Car" baseline whenever the chosen garage vehicle changes.
  React.useEffect(() => {
    if (!selectedVehicleId) return;
    const v = garage.find((x) => x.id === selectedVehicleId);
    if (v) setUserCarCO2(getVehicleCO2(v));
  }, [selectedVehicleId, garage]);

  React.useEffect(() => {
    if (visible) {
      Animated.spring(slideAnim, { toValue: 0, useNativeDriver: true }).start();
    } else {
      // Reset minimize state when modal hides
      minimizeTranslate.setValue(0);
      backdropOpacityAnim.setValue(0.35);
      setIsMinimized(false);
    }
  }, [visible]);

  // Pre-select mode (and role) when opened from AI Planner with a suggested mode
  React.useEffect(() => {
    if (!visible || !initialMode) return;
    if (initialMode === 'carpool') {
      // Carpool suggestion → set role to rider
      setRole('rider');
      setSelectedMode(null);
    } else {
      const found = TRANSPORT_MODES.find(m => m.id === initialMode);
      if (found) {
        setSelectedMode(found);
        setRole('solo');
      }
    }
  }, [visible, initialMode]);

  // Pre-fill origin & destination when opened from AI Planner with pre-set locations
  React.useEffect(() => {
    if (!visible) return;
    if (initialOrigin) {
      setOriginDescription(initialOrigin.description);
      setOriginCoords({ lat: initialOrigin.lat, lng: initialOrigin.lng });
    }
    if (initialDest) {
      setDestDescription(initialDest.description);
      setDestCoords({ lat: initialDest.lat, lng: initialDest.lng });
    }
    if (initialOrigin || initialDest) {
      setAddressMountKey(k => k + 1); // Re-mount inputs so they show the pre-filled values
    }
    // Cards-first: when BOTH endpoints are known (e.g. opened from the Map with
    // the user's home→work prefilled), skip the location step and land directly
    // on the transport cards. Restores the PDF's 4-tap planning flow.
    if (initialOrigin && initialDest) {
      setStep("mode");
    }
  }, [visible, initialOrigin, initialDest]);

  // Seed the scheduled date from the caller (Today/Tomorrow toggle). Keeps the
  // planner's own date picker for fine-tuning, but defaults to the chosen day.
  React.useEffect(() => {
    if (visible && initialDate) {
      setScheduledDate(new Date(initialDate));
    }
  }, [visible, initialDate]);

  // Calculate route distance when origin and destination are set
  React.useEffect(() => {
    if (originCoords && destCoords) {
      const distance = calculateDistance(
        originCoords.lat,
        originCoords.lng,
        destCoords.lat,
        destCoords.lng
      );
      setRouteDistance(distance);
    } else {
      setRouteDistance(0);
    }
  }, [originCoords, destCoords]);

  // Branch B — fetch real transit options when Public Transport is selected.
  useEffect(() => {
    if (selectedMode?.id !== "public" || !originCoords || !destCoords) {
      setTransitOptions([]);
      setTransitFetched(false);
      setSelectedTransitIdx(null);
      return;
    }
    // A new time or route brings new options: drop the old pick (its index
    // would point at a different route) and its line/CO₂ on the mode.
    setSelectedTransitIdx(null);
    const basePublic = BASE_TRANSPORT_MODES.find((m) => m.id === "public");
    setSelectedMode((prev: any) =>
      prev?.id === "public" && basePublic ? { ...prev, co2: basePublic.co2, label: basePublic.label } : prev,
    );
    let cancelled = false;
    const t = setTimeout(async () => {
      setIsLoadingTransit(true);
      setTransitFetched(false);
      try {
        const { data, error } = await supabase.functions.invoke<{ options: TransitOption[] }>(
          "transit-routes",
          {
            body: {
              origin_lat: originCoords.lat,
              origin_long: originCoords.lng,
              dest_lat: destCoords.lat,
              dest_long: destCoords.lng,
              departure_time: scheduledDate.toISOString(),
            },
          },
        );
        if (cancelled) return;
        if (error) { setTransitOptions([]); }
        else { setTransitOptions(data?.options ?? []); }
      } catch {
        if (!cancelled) setTransitOptions([]);
      } finally {
        if (!cancelled) { setIsLoadingTransit(false); setTransitFetched(true); }
      }
    }, 350);
    return () => { cancelled = true; clearTimeout(t); };
  }, [selectedMode?.id, originCoords, destCoords, scheduledDate]);

  // Helper: Calculate distance using Haversine formula (returns km)
  const calculateDistance = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
    const R = 6371; // Earth's radius in km
    const dLat = (lat2 - lat1) * (Math.PI / 180);
    const dLon = (lon2 - lon1) * (Math.PI / 180);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * (Math.PI / 180)) *
        Math.cos(lat2 * (Math.PI / 180)) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  };

  // The greenest practical mode for this distance (walk up to 4 km, bike up
  // to 20 km, else e-bike), highlighted in the solo mode list.
  const greenestModeId =
    role === "solo" && routeDistance > 0
      ? computeLocalModes(routeDistance, 1, userCarCO2)[0]?.id ?? null
      : null;

  /** "Which vehicle?" chips, shown right under the Car card when it is picked. */
  const renderVehiclePicker = () => (
    <View style={styles.vehiclePickerWrap}>
      <Text style={styles.vehiclePickerLabel}>Which vehicle?</Text>
      <View style={styles.vehicleChipRow}>
        {garage.map((v) => {
          const active = v.id === selectedVehicleId;
          const name =
            [v.make, v.model].filter(Boolean).join(" ") ||
            v.type.charAt(0).toUpperCase() + v.type.slice(1);
          return (
            <TouchableOpacity
              key={v.id}
              style={[styles.vehicleChip, active && styles.vehicleChipActive]}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setSelectedVehicleId(v.id);
              }}
            >
              <Text
                style={[
                  styles.vehicleChipText,
                  active && { color: COLORS.primary, fontWeight: "700" },
                ]}
                numberOfLines={1}
              >
                {name}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );

  const getModesByRole = () => {
    if (role === "solo") {
      // Solo: every mode, in display order (PDF Stage 3 option cards).
      return TRANSPORT_MODES;
    } else if (role === "driver") {
      // Driver: only Car and Motorcycle / Moped (for carpooling)
      return TRANSPORT_MODES.filter((m) => ["my_car", "moto"].includes(m.id));
    } else {
      // Rider: No modes (will show message instead)
      return [];
    }
  };

  const handleTripSubmit = async () => {
    // Validation: For riders, no mode selection needed
    const requiresMode = role !== "rider";
    if (!originCoords || !destCoords || (requiresMode && !selectedMode)) {
      return;
    }

    // M2: reject degenerate/past trips before they hit the DB.
    const previewKm = calculateDistance(originCoords.lat, originCoords.lng, destCoords.lat, destCoords.lng);
    if (previewKm < 0.1) {
      showToast({ title: "Same start and destination", message: "Pick a destination different from your starting point.", type: "warning" });
      return;
    }
    if (scheduledDate.getTime() < Date.now() - 60_000) {
      showToast({ title: "That time has passed", message: "Choose a departure time in the future.", type: "warning" });
      return;
    }

    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    
    // Save to Supabase
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        showToast({ title: "Not signed in", message: "Please sign in to save a trip.", type: "error" });
        return;
      }

      // Fetch user's profile for car details
      const { data: profile } = await supabase
        .from("profiles")
        .select("car_make, car_model")
        .eq("id", user.id)
        .single();

      // Update "My Car" label if user has car details
      let transportLabel = selectedMode?.label || (role === "rider" ? "Looking for driver" : "N/A");
      if (selectedMode?.id === "my_car" && profile?.car_make && profile?.car_model) {
        transportLabel = `${profile.car_make} ${profile.car_model}`;
      }

      // Calculate distance (in km)
      const distance = calculateDistance(
        originCoords.lat,
        originCoords.lng,
        destCoords.lat,
        destCoords.lng
      );

      // Calculate CO₂ saved vs user's actual car fuel type (not a fixed petrol assumption)
      const baselineCO2 = distance * userCarCO2;
      const tripCO2 = distance * (selectedMode?.co2 || 0);
      const co2SavedKg = Math.max(0, baselineCO2 - tripCO2);

      // Stops with a picked address, in order.
      const tripStops = stops.flatMap((s) =>
        s.coords ? [{ lat: s.coords.lat, lng: s.coords.lng, description: s.description }] : [],
      );

      const rideData: any = {
        // For solo rides, set rider_id to track ownership
        driver_id: role === "driver" ? user.id : null,
        rider_id: (role === "rider" || role === "solo") ? user.id : null,
        origin_lat: originCoords.lat,
        origin_long: originCoords.lng,
        origin_address: originDescription,
        dest_lat: destCoords.lat,
        dest_long: destCoords.lng,
        dest_address: destDescription,
        status: "scheduled", // ALL trips start as scheduled
        // Passenger pickup privacy: only riders gate this; solo/driver always true.
        share_origin_address: role === "rider" ? sharePickup : true,
        scheduled_at: scheduledDate.toISOString(),
        transport_mode: selectedMode?.id || null,
        transport_label: transportLabel,
        // The picked transit option's vehicle: the server credits its CO₂ factor (060).
        transit_submode:
          selectedMode?.id === "public" && selectedTransitIdx !== null
            ? transitOptions[selectedTransitIdx]?.submode ?? null
            : null,
        co2_saved: parseFloat(co2SavedKg.toFixed(3)), // Store in kg with 3 decimal precision
        waypoints: tripStops.length > 0 ? JSON.stringify(tripStops) : null,
      };
      
      if (__DEV__) {
        console.log(
          `Saving ride | distance=${distance.toFixed(2)}km co2=${co2SavedKg.toFixed(3)}kg`,
        );
      }
      
      const { data, error } = await supabase.from("rides").insert([rideData]).select();
      if (error) {
        console.error("❌ Error saving ride:", error);
        showToast({ title: "Could not save trip", message: friendlyError(error), type: "error" });
        return;
      }

      if (__DEV__) { console.log("Ride saved successfully"); }
      showToast({
        title: "Trip scheduled!",
        message: `You'll save ${co2SavedKg.toFixed(2)} kg CO₂. Check Activity → Upcoming.`,
        type: "success",
        duration: 5000,
      });
      
      // Call parent callback — include the DB ride id so the home screen can
      // cancel or update the row if the user taps "Cancel Search".
      onTripStart({
        rideId: data?.[0]?.id ?? null,
        origin: { ...originCoords, description: originDescription },
        destination: { ...destCoords, description: destDescription },
        waypoints: tripStops,
        mode: selectedMode,
        role,
        scheduledTime: scheduledDate,
        // Public transport: the picked option's own route (the fastest one
        // when none was tapped), so the map draws it and not a car route.
        routePolyline:
          selectedMode?.id === "public"
            ? transitOptions[selectedTransitIdx ?? 0]?.polyline ?? null
            : null,
      });
      
      // Reset state
      setStep("location");
      setOriginCoords(null);
      setDestCoords(null);
      setOriginDescription("");
      setDestDescription("");
      setStops([]);
      setSelectedMode(null);
      // Reset to 15 minutes in the future
      const futureDate = new Date();
      futureDate.setMinutes(futureDate.getMinutes() + 15);
      setScheduledDate(futureDate);
      onClose();
    } catch (error) {
      console.error("❌ Error in handleTripSubmit:", error);
      showToast({ title: "Something went wrong", message: friendlyError(error), type: "error" });
    }
  };

  const handleClose = () => {
    Keyboard.dismiss();
    // Reset minimize state
    minimizeTranslate.setValue(0);
    backdropOpacityAnim.setValue(0.35);
    setIsMinimized(false);
    // Reset all form state so the modal opens fresh next time
    setOriginDescription("");
    setDestDescription("");
    setOriginCoords(null);
    setDestCoords(null);
    setStops([]);
    setSelectedMode(null);
    setRole("solo");
    setAddressMountKey(k => k + 1); // Re-mount address inputs fresh
    onClose();
  };

  // All three roles stay in the planner. Solo shows transport modes; Driver/Rider
  // show the inline carpool form (date + time + seats) below.
  const handleRoleSelect = (r: "solo" | "driver" | "rider") => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRole(r);
    setSelectedMode(null);
  };

  // Local date/time formatters (avoid toISOString → UTC off-by-one for date).
  const ymdLocal = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const hhmmLocal = (d: Date) =>
    `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

  // Driver/Rider → submit a carpool INTENT for the typed origin/dest on the
  // chosen date + leaving time (matched instantly by daily-commute-matcher).
  const handleCarpoolSubmit = async () => {
    if (!originCoords || !destCoords) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setIsSubmittingCarpool(true);
    try {
      await submitCarpool();
    } catch (err) {
      if (err instanceof CarpoolError && err.code === "has_confirmed_ride") {
        // One carpool per day: offer to replace the confirmed one.
        const day = dayLabel(ymdLocal(scheduledDate));
        Alert.alert(
          "You already have a carpool",
          `There's a confirmed carpool ${day === "Today" || day === "Tomorrow" ? day.toLowerCase() : `on ${day}`}. Cancel it to plan this one instead? Everyone in it is told right away.`,
          [
            { text: "Keep it", style: "cancel" },
            {
              text: "Cancel it and continue",
              style: "destructive",
              onPress: async () => {
                setIsSubmittingCarpool(true);
                try {
                  // A driver can have several confirmed passengers: the server
                  // names one ride per refusal, so cancel each in turn, then save.
                  let rideId: string | null = err.rideId;
                  for (let attempt = 0; ; attempt++) {
                    if (!rideId || attempt >= 10) throw new Error("Couldn't cancel the earlier carpool. Please try again.");
                    const cancelled = await cancelRide(rideId);
                    if (!cancelled.ok) throw new Error(cancelled.message);
                    try {
                      await submitCarpool();
                      break;
                    } catch (again) {
                      if (again instanceof CarpoolError && again.code === "has_confirmed_ride") {
                        rideId = again.rideId;
                        continue;
                      }
                      throw again;
                    }
                  }
                } catch (e) {
                  showToast({ title: "Could not submit", message: friendlyError(e), type: "error" });
                } finally {
                  setIsSubmittingCarpool(false);
                }
              },
            },
          ],
        );
        return;
      }
      showToast({
        title: "Could not submit",
        message: "Please try again in a moment.",
        type: "error",
      });
      if (__DEV__) console.error("carpool submit failed:", err);
    } finally {
      setIsSubmittingCarpool(false);
    }
  };

  /** Offer the ride / ask for one, then close the planner. */
  const submitCarpool = async () => {
    if (!originCoords || !destCoords) return;
    await useDailyCommuteStore.getState().submitIntent({
      role: role === "driver" ? "driver" : "passenger",
      passenger_capacity: role === "driver" ? capacity : undefined,
      departure_time: hhmmLocal(scheduledDate),
      trip_date: ymdLocal(scheduledDate),
      origin_lat: originCoords.lat,
      origin_long: originCoords.lng,
      dest_lat: destCoords.lat,
      dest_long: destCoords.lng,
      origin_address: originDescription,
      dest_address: destDescription,
      open_to_independents: openToIndependents,
    });
    showToast({
      title: role === "driver" ? "Ride offered!" : "Looking for a match",
      message: "We'll match you with someone on your route. Track it on the map.",
      type: "success",
      duration: 5000,
    });
    handleClose();
  };

  const modeReady = originCoords && destCoords;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={handleClose}
      statusBarTranslucent
      // Edge-to-edge Android: the modal window spans the nav bar too, so the
      // keyboard library measures the same frame as the rest of the app.
      navigationBarTranslucent
    >
      <KeyboardAvoidingView
        behavior="padding"
        style={styles.sheetWrapper}
        pointerEvents="box-none"
      >
        {/* Backdrop — dims map when expanded, transparent when minimized */}
        <Animated.View
          style={[styles.backdrop, { opacity: backdropOpacityAnim }]}
          pointerEvents={isMinimized ? "none" : "auto"}
        >
          <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={handleClose} />
        </Animated.View>

        <Animated.View
          style={[
            styles.sheet,
            { maxHeight: sheetSize.maxHeight },
            modeReady && { height: sheetSize.fixedHeight },
            { transform: [{ translateY: minimizeTranslate }] },
          ]}
          onLayout={(e) => { sheetHeightRef.current = e.nativeEvent.layout.height; }}
        >
          {/* ── Handle — tap to minimize/expand ── */}
          <TouchableOpacity onPress={toggleMinimize} activeOpacity={0.7} style={styles.handleContainer}>
            <View style={styles.handle} />
          </TouchableOpacity>

          {/* ── Header — changes when minimized ── */}
          {isMinimized ? (
            <View style={[styles.header, styles.miniHeader]}>
              <TouchableOpacity onPress={toggleMinimize} style={styles.miniExpandArea} activeOpacity={0.7}>
                <ChevronUp size={18} color={COLORS.primary} />
                <Text style={styles.miniRouteText} numberOfLines={1}>
                  {originDescription
                    ? `${originDescription.split(",")[0]}${destDescription ? ` → ${destDescription.split(",")[0]}` : ""}`
                    : "Tap to expand"}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={handleClose} hitSlop={8}>
                <X size={20} color="#999" />
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.header}>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Minimise planner" onPress={toggleMinimize} hitSlop={8}>
                <ChevronDown size={20} color={COLORS.gray} />
              </TouchableOpacity>
              <Text style={styles.title}>Plan your route</Text>
              <TouchableOpacity onPress={handleClose}>
                <X size={24} color="#999" />
              </TouchableOpacity>
            </View>
          )}

          {/* ── Scrollable body — hidden while minimized (state is preserved) ── */}
          {!isMinimized && (
          <KeyboardScroll
            style={modeReady ? styles.scrollFill : undefined}
            showsVerticalScrollIndicator={false}
            // The focused address AND its suggestion list stay above the keyboard.
            bottomOffset={ADDRESS_FIELD_OFFSET}
            // Room for the pinned footer, which grows with footerPad on Android.
            contentContainerStyle={{ paddingBottom: keyboardOpen ? 24 : 120 + (footerPad - FOOTER_BASE_PADDING) }}
          >
            {/* ── Role selector (top) — Solo, Driver, Passenger are all handled
                 inline in this sheet (Passenger is the "rider" role). ── */}
            <View style={styles.roleSelector}>
              {([
                { key: "solo",   label: "Solo",   sub: "Just me",      Icon: Footprints },
                { key: "driver", label: "Driver", sub: "Offer a ride", Icon: Car },
                { key: "rider",  label: "Passenger", sub: "Get a ride", Icon: Users },
              ] as const).map(({ key, label, sub, Icon }) => {
                const active = role === key; // only Solo can be active in-planner
                const tint = active ? COLORS.primary : COLORS.textMuted;
                return (
                  <TouchableOpacity
                    key={key}
                    style={[styles.roleSelectorItem, active && styles.roleSelectorItemActive]}
                    onPress={() => handleRoleSelect(key)}
                    activeOpacity={0.85}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={`${label} - ${sub}`}
                  >
                    <Icon size={24} color={tint} />
                    {/* One line each: with large text "Passenger" broke into
                        "Passeng / er" in a third of a narrow phone. Shrink it
                        to fit instead. */}
                    <Text style={[styles.roleSelectorLabel, { color: tint }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{label}</Text>
                    <Text style={styles.roleSelectorSub} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{sub}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* ── Location Inputs ── */}
            <CustomAddressInput
              key={`origin-${addressMountKey}`}
              placeholder="Origin"
              icon={<Navigation2 size={20} color={COLORS.green} />}
              zIndex={60}
              initialValue={originDescription}
              returnKeyType="next"
              onSubmitEditing={() => destInputRef.current?.focus()}
              onSelect={(data) => {
                setOriginDescription(data.description);
                setOriginCoords({ lat: data.location.lat, lng: data.location.lng });
              }}
            />

            {/* Stops on the way, in order (school, kindergarten…) */}
            {stops.map((stop, i) => (
              <View key={stop.key} style={[styles.stopRow, { zIndex: 50 - i }]}>
                <View style={styles.stopField}>
                  <CustomAddressInput
                    placeholder={i === 0 ? "School / Kindergarten stop" : `Stop ${i + 1}`}
                    icon={<School size={20} color={COLORS.accent} />}
                    near={stops[i - 1]?.coords ?? originCoords}
                    initialValue={stop.description}
                    returnKeyType="next"
                    onSubmitEditing={() => destInputRef.current?.focus()}
                    onSelect={(data) =>
                      setStops((prev) =>
                        prev.map((s) =>
                          s.key === stop.key
                            ? { ...s, description: data.description, coords: { lat: data.location.lat, lng: data.location.lng } }
                            : s,
                        ),
                      )
                    }
                  />
                </View>
                <TouchableOpacity
                  onPress={() => setStops((prev) => prev.filter((s) => s.key !== stop.key))}
                  style={styles.removeStopBtn}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove stop ${i + 1}`}
                >
                  <X size={18} color={COLORS.red} />
                </TouchableOpacity>
              </View>
            ))}
            {stops.length < MAX_STOPS && (
              <TouchableOpacity
                onPress={() => setStops((prev) => [...prev, newStop()])}
                style={styles.addWaypointBtn}
                accessibilityRole="button"
              >
                <Plus size={18} color={COLORS.primary} />
                <Text style={styles.addWaypointText}>
                  {stops.length === 0 ? "Add Stop (like Kindergarten / School)" : "Add another stop"}
                </Text>
              </TouchableOpacity>
            )}

            <CustomAddressInput
              key={`dest-${addressMountKey}`}
              placeholder="Destination"
              icon={<MapPin size={20} color={COLORS.red} />}
              near={originCoords}
              inputRef={destInputRef}
              initialValue={destDescription}
              onSelect={(data) => {
                setDestDescription(data.description);
                setDestCoords({ lat: data.location.lat, lng: data.location.lng });
              }}
            />

            {/* ── Mode Section — appears once both addresses are filled ── */}
            {modeReady && (
              <>
                {/* Divider */}
                <View style={styles.modeSectionDivider} />

                {/* Solo: transport modes · Driver/Rider: inline carpool form */}
                {role !== "solo" ? (
                  <View style={styles.carpoolForm}>
                    {/* Date + Time, side by side */}
                    <View style={styles.dtRow}>
                      <View style={styles.dtCol}>
                        <Text style={styles.fieldLabelSm}>Date</Text>
                        <TouchableOpacity
                          style={styles.dtBtn}
                          onPress={() => {
                            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                            setPickerField(pickerField === "date" ? null : "date");
                          }}
                        >
                          <Calendar size={18} color={COLORS.primary} />
                          <Text style={styles.dtBtnText}>
                            {scheduledDate.toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                          </Text>
                        </TouchableOpacity>
                      </View>
                      <View style={styles.dtCol}>
                        <Text style={styles.fieldLabelSm}>Time</Text>
                        <TouchableOpacity
                          style={styles.dtBtn}
                          onPress={() => {
                            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                            setPickerField(pickerField === "time" ? null : "time");
                          }}
                        >
                          <Clock size={18} color={COLORS.primary} />
                          <Text style={styles.dtBtnText}>
                            {formatTimeOfDay(scheduledDate)}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>

                    {pickerField && (
                      <View>
                        {Platform.OS === "ios" && (
                          <TouchableOpacity
                            onPress={() => setPickerField(null)}
                            style={{ alignSelf: "flex-end", paddingHorizontal: 12, paddingVertical: 4 }}
                          >
                            <Text style={{ color: COLORS.primary, fontWeight: "700", fontSize: 15 }}>Done</Text>
                          </TouchableOpacity>
                        )}
                        <DateTimePicker
                          value={scheduledDate}
                          mode={pickerField}
                          display={Platform.OS === "ios" ? "spinner" : "default"}
                          minimumDate={pickerField === "date" ? new Date() : undefined}
                          onChange={(event, date) => {
                            if (Platform.OS !== "ios") setPickerField(null);
                            if (date) setScheduledDate(date);
                          }}
                        />
                      </View>
                    )}

                    {/* Seats (driver only) */}
                    {role === "driver" && (
                      <View style={styles.seatsRow}>
                        <Text style={styles.fieldLabelSm}>Seats for passengers</Text>
                        <View style={styles.stepper}>
                          <TouchableOpacity hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }} accessibilityRole="button" accessibilityLabel="One fewer seat"
                            style={styles.stepperBtn}
                            onPress={() => {
                              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                              setCapacity((c) => Math.max(0, c - 1));
                            }}
                          >
                            <Minus size={18} color={COLORS.primary} />
                          </TouchableOpacity>
                          <Text style={styles.stepperValue}>{capacity}</Text>
                          <TouchableOpacity hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }} accessibilityRole="button" accessibilityLabel="One more seat"
                            style={styles.stepperBtn}
                            onPress={() => {
                              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                              setCapacity((c) => Math.min(9, c + 1));
                            }}
                          >
                            <Plus size={18} color={COLORS.primary} />
                          </TouchableOpacity>
                        </View>
                      </View>
                    )}

                    {hasCompany && (
                      <OpenTripToggle value={openToIndependents} onChange={setOpenToIndependents} />
                    )}

                    <Text style={styles.carpoolHint}>
                      {role === "driver"
                        ? "We'll match you with riders on your way who leave within 30 min of when you pass them."
                        : "We'll match you with a driver on this route who can pick you up within 30 min of this time."}
                    </Text>
                  </View>
                ) : (
                  <View style={styles.modeListContainer}>
                    {getModesByRole().map((m) => {
                      const IconComponent = m.icon;
                      const isSelected = selectedMode?.id === m.id;
                      const totalCO2Kg = routeDistance * m.co2;
                      const totalCO2Grams = totalCO2Kg * 1000;
                      const isWfh = m.id === "wfh";
                      let co2Display = "0 g";
                      if (isWfh) {
                        co2Display = "No commute";
                      } else if (m.co2 === 0) {
                        co2Display = "Zero Emissions";
                      } else if (routeDistance === 0) {
                        co2Display = "-";
                      } else if (totalCO2Kg < 1) {
                        co2Display = `${totalCO2Grams.toFixed(0)} g CO₂`;
                      } else {
                        co2Display = `${totalCO2Kg.toFixed(1)} kg CO₂`;
                      }
                      const isGreenest = m.id === greenestModeId;
                      return (
                        <React.Fragment key={m.id}>
                        <TouchableOpacity
                          style={[styles.modeItem, isGreenest && styles.modeItemGreenest, isSelected && styles.modeItemActive]}
                          onPress={() => {
                            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                            setSelectedMode(m);
                          }}
                          accessibilityRole="button"
                          accessibilityState={{ selected: isSelected }}
                          accessibilityLabel={`${m.label}, ${co2Display}${isGreenest ? ", greenest option" : ""}`}
                        >
                          <View style={[styles.iconBox, { backgroundColor: m.color + '20' }]}>
                            <IconComponent size={24} color={m.color} strokeWidth={1.6} />
                            {/* CO₂ intensity dot (PDF Stage 3) */}
                            <View style={[styles.co2Dot, { backgroundColor: co2DotColor(m.co2) }]} />
                          </View>
                          <View style={styles.modeLabelWrap}>
                            <Text style={[styles.modeLabel, isSelected && { color: COLORS.primary, fontWeight: "700" }]}>
                              {m.label}
                            </Text>
                            {isGreenest && <Text style={styles.greenestTag}>Greenest option</Text>}
                          </View>
                          <Text style={styles.modeCo2}>{co2Display}</Text>
                        </TouchableOpacity>
                        {/* Which garage vehicle for this trip? (drives the CO₂ comparison) */}
                        {m.id === "my_car" && isSelected && garage.length > 0 && renderVehiclePicker()}
                        </React.Fragment>
                      );
                    })}
                  </View>
                )}

                {/* Taxi disclaimer (PDF Branch C) */}
                {selectedMode?.id === "taxi" && (
                  <View style={styles.disclaimerRow}>
                    <Text style={styles.disclaimerText}>
                      Taxi CO₂ is estimated based on an average hybrid car.
                    </Text>
                  </View>
                )}

                {/* Branch B — public-transit options (Google Directions) */}
                {selectedMode?.id === "public" && (
                  <View style={styles.transitWrap}>
                    {isLoadingTransit ? (
                      <View style={styles.transitLoading}>
                        <ActivityIndicator size="small" color={COLORS.primary} />
                        <Text style={styles.transitLoadingText}>Finding transit routes…</Text>
                      </View>
                    ) : transitOptions.length > 0 ? (
                      transitOptions.map((opt, idx) => {
                        const active = selectedTransitIdx === idx;
                        return (
                          <TouchableOpacity
                            key={`${opt.summary}-${idx}`}
                            style={[styles.transitRow, active && styles.transitRowActive]}
                            onPress={() => {
                              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                              setSelectedTransitIdx(idx);
                              // Refine the selected mode so the saved trip records
                              // this sub-mode's CO₂ + label (handleTripSubmit reuses it).
                              setSelectedMode((prev: any) => ({
                                ...prev,
                                co2: opt.co2_per_km,
                                label: opt.summary,
                              }));
                            }}
                            accessibilityRole="button"
                            accessibilityState={{ selected: active }}
                            accessibilityLabel={`${opt.summary}, ${opt.duration_min} minutes, ${formatCO2kg(opt.co2_kg)} CO₂, leaves ${transitLeaves(opt) ?? "soon"}`}
                          >
                            <View style={[styles.co2Dot, styles.transitDot, { backgroundColor: co2DotColor(opt.co2_per_km) }]} />
                            <View style={{ flex: 1 }}>
                              <Text style={[styles.transitSummary, active && { color: COLORS.primary }]} numberOfLines={1}>
                                {opt.summary}
                              </Text>
                              <Text style={styles.transitMeta} numberOfLines={1}>
                                {opt.duration_min} min · {formatCO2kg(opt.co2_kg)} CO₂{transitLeaves(opt) ? ` · leaves ${transitLeaves(opt)}` : ""}
                              </Text>
                            </View>
                          </TouchableOpacity>
                        );
                      })
                    ) : transitFetched ? (
                      <Text style={styles.disclaimerText}>
                        No transit routes found - we'll estimate with an average.
                      </Text>
                    ) : null}
                  </View>
                )}

              </>
            )}
          </KeyboardScroll>
          )}

          {/* Submit button — pinned to bottom, hidden while minimized and while
              typing (the keyboard needs the room; it returns when it closes). */}
          {!isMinimized && modeReady && !keyboardOpen && (
            <View style={[styles.submitBtn, { paddingBottom: footerPad }]}>
              {role !== "solo" ? (
                <TouchableOpacity
                  style={[styles.btn, isSubmittingCarpool && styles.btnDisabled]}
                  onPress={handleCarpoolSubmit}
                  disabled={isSubmittingCarpool}
                >
                  {isSubmittingCarpool ? (
                    <ActivityIndicator color="#0B2540" />
                  ) : (
                    <Text style={styles.btnText}>
                      {role === "driver" ? "Offer ride" : "Find a match"}
                    </Text>
                  )}
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={[styles.btn, !selectedMode && styles.btnDisabled]}
                  onPress={handleTripSubmit}
                  disabled={!selectedMode}
                >
                  <Text style={styles.btnText}>
                    {selectedMode
                      ? MODE_ACTION_LABELS[selectedMode.id] ?? `Go with ${selectedMode.label}`
                      : "Select a mode above"}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          )}
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  sheetWrapper: {
    flex: 1,
    justifyContent: "flex-end",
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.35)",
  },
  sheet: {
    backgroundColor: "white",
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    paddingHorizontal: 24,
    paddingBottom: 32,
    boxShadow: ELEVATION.light.e3,
  },
  // Lets the body fill the fixed-height sheet (modeReady) and scroll, instead of
  // the content dictating the sheet height.
  scrollFill: {
    flex: 1,
  },
  handleContainer: {
    alignItems: "center",
    paddingTop: 12,
    paddingBottom: 8,
  },
  handle: {
    width: 40,
    height: 5,
    backgroundColor: "#EEF6F7",
    borderRadius: 12,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
  },
  miniHeader: {
    marginBottom: 0,
    paddingVertical: 6,
  },
  miniExpandArea: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingRight: 12,
  },
  miniRouteText: {
    flex: 1,
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.dark,
  },
  title: {
    fontWeight: "700",
    fontSize: 26,
    lineHeight: 32,
    flex: 1,
    textAlign: 'center',
  },

  // Input Styles
  inputContainer: {
    marginBottom: GAP,
    zIndex: 10,
  },
  inputRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.lightGray,
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
  },
  input: {
    flex: 1,
    fontSize: 16,
    color: COLORS.dark,
  },
  resultsList: {
    position: "absolute",
    top: 60,
    left: 0,
    right: 0,
    backgroundColor: "white",
    borderRadius: 15,
    // About four rows; the rest scroll inside the box.
    maxHeight: 232,
    zIndex: 1000,
    boxShadow: ELEVATION.light.e2,
  },
  resultsListContent: {
    padding: 8,
  },
  resultItem: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 9,
    paddingHorizontal: 12,
    gap: 10,
  },
  resultTextWrap: {
    flex: 1,
  },
  resultTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.dark,
  },
  resultSubtitle: {
    fontSize: 12,
    color: COLORS.gray,
    marginTop: 1,
  },

  // Role selector (top of sheet) — Solo / Driver / Rider
  roleSelector: {
    flexDirection: "row",
    gap: 8,
    marginBottom: GAP,
    backgroundColor: COLORS.roleLayer,
    borderWidth: 1.5,
    borderColor: COLORS.roleLayerEdge,
    borderRadius: 20,
    padding: 5,
  },
  roleSelectorItem: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    paddingHorizontal: 6,
    borderRadius: 15,
    gap: 4,
    minHeight: 64,
  },
  roleSelectorItemActive: {
    backgroundColor: COLORS.white,
    boxShadow: ELEVATION.light.e2,
  },
  roleSelectorLabel: {
    fontSize: 14,
    fontWeight: "700",
  },
  roleSelectorSub: {
    fontSize: 11,
    fontWeight: "600",
    color: COLORS.textMuted,
  },

  // Carpool (Driver/Rider) inline form
  carpoolForm: {
    paddingBottom: 8,
    gap: GAP,
  },
  dtRow: {
    flexDirection: "row",
    gap: 12,
  },
  dtCol: {
    flex: 1,
  },
  fieldLabelSm: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.textMuted,
    marginBottom: 8,
  },
  dtBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 14,
    paddingHorizontal: 12,
    backgroundColor: COLORS.lightGray,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: COLORS.primary,
  },
  dtBtnText: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.dark,
  },
  seatsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  stepper: {
    flexDirection: "row",
    alignItems: "center",
    gap: 18,
  },
  stepperBtn: {
    width: 40,
    height: 40,
    borderRadius: 25,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.primary + "14",
    borderWidth: 1,
    borderColor: COLORS.primary + "55",
    boxShadow: depth.embossLight,
  },
  stepperValue: {
    fontSize: 20,
    fontWeight: "700",
    color: COLORS.dark,
    minWidth: 24,
    textAlign: "center",
  },
  carpoolHint: {
    fontSize: 12,
    color: COLORS.textMuted,
    lineHeight: 16,
  },

  // Garage vehicle picker
  vehiclePickerWrap: { marginBottom: GAP, paddingHorizontal: 4 },
  vehiclePickerLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: COLORS.textMuted,
    marginBottom: 8,
  },
  vehicleChipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  vehicleChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.gray + "55",
    maxWidth: 200,
  },
  vehicleChipActive: {
    borderColor: COLORS.primary,
    backgroundColor: COLORS.primary + "14",
    boxShadow: depth.selected,
  },
  vehicleChipText: { fontSize: 13, color: COLORS.textMuted },

  // Mode List
  modeItem: {
    flexDirection: "row",
    alignItems: "center",
    padding: 16,
    backgroundColor: COLORS.white,
    borderRadius: 20,
    marginBottom: GAP,
    borderWidth: 2,
    borderColor: COLORS.lightGray,
  },
  modeItemActive: {
    borderColor: COLORS.primary,
    backgroundColor: COLORS.primary + "10",
    boxShadow: depth.selected,
  },
  modeItemGreenest: {
    backgroundColor: COLORS.greenestBg,
    borderColor: COLORS.greenestEdge,
  },
  modeLabelWrap: {
    flex: 1,
  },
  greenestTag: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.green,
    marginTop: 2,
  },
  iconBox: {
    width: 48,
    height: 48,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
    position: "relative",
  },
  // CO₂ intensity dot, top-right of the mode icon (PDF Stage 3).
  co2Dot: {
    position: "absolute",
    top: -2,
    right: -2,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: COLORS.white,
  },
  modeLabel: {
    fontSize: 16,
    fontWeight: "600",
    color: COLORS.dark,
  },
  modeCo2: {
    fontSize: 12,
    color: COLORS.textMuted,
    fontWeight: "600",
  },
  disclaimerRow: {
    paddingHorizontal: 4,
    paddingBottom: 8,
  },
  disclaimerText: {
    fontSize: 12,
    color: COLORS.textMuted,
    fontStyle: "italic",
    lineHeight: 16,
  },

  // Branch B — transit options
  transitWrap: {
    paddingBottom: 8,
    gap: 8,
  },
  transitLoading: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  transitLoadingText: {
    fontSize: 13,
    color: COLORS.textMuted,
  },
  transitRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 12,
    backgroundColor: COLORS.white,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: COLORS.lightGray,
  },
  transitRowActive: {
    borderColor: COLORS.primary,
    backgroundColor: COLORS.primary + "10",
    boxShadow: depth.selected,
  },
  transitDot: {
    position: "relative",
    top: 0,
    right: 0,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 0,
  },
  transitSummary: {
    fontSize: 15,
    fontWeight: "600",
    color: COLORS.dark,
  },
  transitMeta: {
    fontSize: 12,
    color: COLORS.textMuted,
    marginTop: 2,
  },

  // Mode List Container
  modeListContainer: {
    paddingVertical: 8,
  },

  // Submit button pinned to bottom of sheet
  // Pinned footer: an opaque bar so the scrolling options pass behind it
  // instead of showing through the button (was a bare button at bottom: 32).
  submitBtn: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 24,
    paddingTop: 12,
    // paddingBottom is set inline (footerPad) so it clears Android's nav bar.
    backgroundColor: "white",
  },

  // Button
  // Bright cyan pill with a chunky edge (navy label), like the app's other CTAs.
  btn: {
    backgroundColor: "#09E0E8",
    borderRadius: 999,
    paddingVertical: 17,
    alignItems: "center",
    boxShadow: depth.ctaGlow,
    borderTopWidth: 1.5,
    borderTopColor: "rgba(255,255,255,0.45)",
  },
  btnDisabled: {
    // Solid light grey — 0.5 opacity let the list show through.
    backgroundColor: "#DCE7EA",
    boxShadow: "none",
    borderTopWidth: 0,
  },
  btnText: {
    color: "#0B2540",
    fontSize: 18,
    fontWeight: "800",
  },

  // Waypoint buttons
  addWaypointBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: 16,
    backgroundColor: COLORS.lightGray,
    borderRadius: 20,
    marginBottom: GAP,
    gap: 8,
  },
  addWaypointText: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.primary,
  },
  // One stop: its address field and a remove button
  stopRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  stopField: {
    flex: 1,
  },
  removeStopBtn: {
    width: 44,
    height: 52,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 16,
    backgroundColor: COLORS.lightGray,
  },

  // Divider between location section and mode section
  modeSectionDivider: {
    height: 1,
    backgroundColor: "#EEF6F7",
    marginBottom: GAP,
  },
});

export default memo(TripPlannerModal);

