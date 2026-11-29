import { buildMonthWeeks } from "../../components/CommuteCalendar";

const days = (week: { day: number | null }[]) => week.map((c) => c.day);

// Monday-first weeks of exactly seven cells, so every date sits under its own
// weekday. (A wrapping grid used to put Sunday 1 Nov 2026 under Monday.)
describe("buildMonthWeeks", () => {
  it("starts November 2026 on Sunday, the last column", () => {
    const { weeks } = buildMonthWeeks(new Date(2026, 10, 29, 12), []);
    expect(weeks).toHaveLength(6);
    expect(days(weeks[0])).toEqual([null, null, null, null, null, null, 1]);
    expect(days(weeks[1])).toEqual([2, 3, 4, 5, 6, 7, 8]);
    expect(days(weeks[4])).toEqual([23, 24, 25, 26, 27, 28, 29]);
    expect(days(weeks[5])).toEqual([30, null, null, null, null, null, null]);
  });

  it("gives every week seven cells with unique keys", () => {
    const { weeks } = buildMonthWeeks(new Date(2026, 10, 29, 12), []);
    for (const w of weeks) expect(w).toHaveLength(7);
    const keys = weeks.flat().map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("marks today, a Sunday, in the Sunday column", () => {
    const { weeks } = buildMonthWeeks(new Date(2026, 10, 29, 12), []);
    const today = weeks.flat().filter((c) => c.today);
    expect(today).toHaveLength(1);
    expect(weeks[4][6]).toMatchObject({ day: 29, today: true });
  });

  it("starts a month that begins on Monday in the first column", () => {
    // 1 June 2026 is a Monday; 30 days fill exactly five rows with two spare.
    const { weeks } = buildMonthWeeks(new Date(2026, 5, 10, 12), []);
    expect(weeks).toHaveLength(5);
    expect(days(weeks[0])).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(days(weeks[4])).toEqual([29, 30, null, null, null, null, null]);
  });

  it("colours a day by its most frequent completed mode, ignoring other months", () => {
    const { weeks } = buildMonthWeeks(new Date(2026, 10, 29, 12), [
      { completed_at: "2026-11-10T08:00:00", transport_mode: "public" },
      { completed_at: "2026-11-10T18:00:00", transport_mode: "public" },
      { completed_at: "2026-11-10T19:00:00", transport_mode: "my_car" },
      { completed_at: "2026-10-10T08:00:00", transport_mode: "walking" },
      { completed_at: null, transport_mode: "walking" },
    ]);
    const cells = weeks.flat();
    expect(cells.find((c) => c.day === 10)?.color).toBe("#F59E0B");
    expect(cells.filter((c) => c.color != null)).toHaveLength(1);
  });
});
