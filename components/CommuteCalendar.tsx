import { useMemo } from "react";
import { View, StyleSheet } from "react-native";
import { Text } from "./ui/AppText";
import { elevation as ELEVATION } from "../lib/theme/tokens";

/**
 * CommuteCalendar — Stage 5 of the customer-journey PDF.
 *
 * A month grid where each day with a completed commute is colour-coded by its
 * dominant transport mode:
 *   green  = active / zero-emission (walk, bike, e-bike, scooter, WFH)
 *   yellow = public transport
 *   orange = car / taxi / motorbike / carpool
 *
 * Presentational — the Stats screen passes the user's completed rides.
 */

export interface CalendarRide {
  completed_at: string | null;
  transport_mode: string | null;
}

interface Props {
  rides: CalendarRide[];
  isDark?: boolean;
}

const COLORS = {
  surface: "#FFFFFF",
  surfaceDark: "#0E1F23",
  ink: "#0B2540",
  inkDark: "#FFFFFF",
  inkSoft: "#5B6B7A",
  inkSoftDark: "#8B989C",
  green: "#059669",
  yellow: "#F59E0B",
  orange: "#DC2626",
  emptyCell: "#EEF6F7",
  emptyCellDark: "#1B3035",
};

const GREEN_MODES = new Set(["walking", "bike", "ebike", "escooter", "scooter", "nomotor", "wfh"]);
const YELLOW_MODES = new Set(["public"]);
// everything else (my_car, car, taxi, moto, motorbike, carpool) → orange

function modeColor(mode: string | null): string | null {
  if (!mode) return null;
  if (GREEN_MODES.has(mode)) return COLORS.green;
  if (YELLOW_MODES.has(mode)) return COLORS.yellow;
  return COLORS.orange;
}

const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];

export interface CalendarCell {
  key: string;
  day: number | null;
  color: string | null;
  today: boolean;
}

/**
 * The month containing `now` as Monday-first weeks of exactly seven cells
 * (empty cells before day 1 and after the last day), each day coloured by its
 * dominant completed-commute mode.
 */
export function buildMonthWeeks(
  now: Date,
  rides: CalendarRide[],
): { monthLabel: string; weeks: CalendarCell[][] } {
  const year = now.getFullYear();
  const month = now.getMonth();
  const first = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  // Monday-first offset (JS getDay: 0=Sun).
  const startOffset = (first.getDay() + 6) % 7;

  // Tally modes per day-of-month for the current month.
  const perDay: Record<number, Record<string, number>> = {};
  for (const r of rides) {
    if (!r.completed_at) continue;
    const d = new Date(r.completed_at);
    if (d.getFullYear() !== year || d.getMonth() !== month) continue;
    const day = d.getDate();
    const mode = r.transport_mode ?? "unknown";
    perDay[day] = perDay[day] || {};
    perDay[day][mode] = (perDay[day][mode] ?? 0) + 1;
  }

  const dominantColor = (day: number): string | null => {
    const tally = perDay[day];
    if (!tally) return null;
    let best: string | null = null;
    let bestN = 0;
    for (const [mode, n] of Object.entries(tally)) {
      if (n > bestN) { best = mode; bestN = n; }
    }
    return modeColor(best);
  };

  const cells: CalendarCell[] = [];
  for (let i = 0; i < startOffset; i++) cells.push({ key: `pad-${i}`, day: null, color: null, today: false });
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push({
      key: `d-${day}`,
      day,
      color: dominantColor(day),
      today: day === now.getDate(),
    });
  }
  // Fill the last week, so every row has seven cells.
  for (let i = 0; cells.length % 7 !== 0; i++) cells.push({ key: `tail-${i}`, day: null, color: null, today: false });

  const weeks: CalendarCell[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));

  return {
    monthLabel: now.toLocaleDateString(undefined, { month: "long", year: "numeric" }),
    weeks,
  };
}

export default function CommuteCalendar({ rides, isDark = false }: Props) {
  const surface = isDark ? COLORS.surfaceDark : COLORS.surface;
  const ink = isDark ? COLORS.inkDark : COLORS.ink;
  const inkSoft = isDark ? COLORS.inkSoftDark : COLORS.inkSoft;
  const emptyCell = isDark ? COLORS.emptyCellDark : COLORS.emptyCell;

  // Build the current month grid + per-day dominant-mode colour.
  const { monthLabel, weeks } = useMemo(() => buildMonthWeeks(new Date(), rides), [rides]);

  return (
    <View style={[styles.card, { backgroundColor: surface }]}>
      <Text style={[styles.title, { color: ink }]}>Commute calendar</Text>
      <Text style={[styles.month, { color: inkSoft }]}>{monthLabel}</Text>

      <View style={styles.weekRow}>
        {WEEKDAYS.map((w, i) => (
          <Text key={`wd-${i}`} style={[styles.weekday, { color: inkSoft }]}>{w}</Text>
        ))}
      </View>

      {/* One row per week, each cell flex: 1, lines up with the weekday
          header. (A single wrapping grid of 1/7-width cells broke: rounding
          wrapped rows after six days, so dates sat under the wrong weekday.) */}
      <View>
        {weeks.map((week, w) => (
          <View key={`week-${w}`} style={styles.gridRow}>
            {week.map((c) => (
              <View key={c.key} style={styles.cellWrap}>
                {c.day != null && (
                  <View
                    style={[
                      styles.cell,
                      { backgroundColor: c.color ?? emptyCell },
                      c.today && styles.cellToday,
                    ]}
                  >
                    <Text style={[styles.cellText, { color: c.color ? "#fff" : inkSoft }]}>{c.day}</Text>
                  </View>
                )}
              </View>
            ))}
          </View>
        ))}
      </View>

      {/* Legend */}
      <View style={styles.legend}>
        <Legend color={COLORS.green} label="Walk / bike" />
        <Legend color={COLORS.yellow} label="Transit" />
        <Legend color={COLORS.orange} label="Car / taxi" />
      </View>
    </View>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <View style={styles.legendItem}>
      <View style={[styles.legendDot, { backgroundColor: color }]} />
      <Text style={styles.legendText}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 30,
    padding: 18,
    // No horizontal margin: hosts already pad by 16 (Activity's list content),
    // and the extra margin double-inset the card to 32 vs 16 for trip cards.
    marginBottom: 16,
    boxShadow: ELEVATION.light.e2,
  },
  title: { fontSize: 16, fontWeight: "700" },
  month: { fontSize: 12, marginTop: 2, marginBottom: 12 },
  weekRow: { flexDirection: "row", marginBottom: 6 },
  weekday: { flex: 1, textAlign: "center", fontSize: 11, fontWeight: "600" },
  gridRow: { flexDirection: "row" },
  cellWrap: {
    flex: 1,
    aspectRatio: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 3,
  },
  cell: {
    width: "100%",
    height: "100%",
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  cellToday: {
    borderWidth: 2,
    borderColor: "#007C89",
  },
  cellText: { fontSize: 11, fontWeight: "600" },
  legend: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 16,
    marginTop: 14,
  },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 5 },
  legendDot: { width: 10, height: 10, borderRadius: 5 },
  legendText: { fontSize: 11, color: "#5B6B7A", fontWeight: "600" },
});
