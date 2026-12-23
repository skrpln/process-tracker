// Process Tracker — date columns of the tracker table ([[date-grid]]).
// Pure module: no Obsidian API, covered by test/grid.test.ts.

import type { DateColumn, SortDirection } from "../model/types.ts";

export interface GridSpec {
	/** First day of the interval. `null` — the interval ends today. */
	start: Date | null;
	/** The day the table is rendered on; marks the `isToday` column. */
	today: Date;
	days: number;
	/** `desc` — newest column first, `asc` — oldest column first. */
	order: SortDirection;
}

/**
 * Builds the date columns of the table.
 *
 * The interval is always `days` long. With an explicit `start` it runs forward from
 * that day, so a note keeps its own window; without it the interval ends today and
 * moves with the calendar. `order` decides which end of the interval comes first.
 *
 * Dates are local: arithmetic runs on calendar components, so DST shifts are safe.
 */
export function buildDateColumns(spec: GridSpec): DateColumn[] {
	const days = Math.max(0, Math.trunc(spec.days));
	if (days === 0) return [];

	const first = spec.start ?? addDays(spec.today, -(days - 1));
	const today = toIsoDate(spec.today);

	const columns: DateColumn[] = [];
	for (let offset = 0; offset < days; offset++) {
		const date = addDays(first, offset);
		const iso = toIsoDate(date);
		columns.push({
			iso,
			day: date.getDate(),
			month: date.getMonth() + 1,
			year: date.getFullYear(),
			isToday: iso === today,
		});
	}

	return spec.order === "asc" ? columns : columns.reverse();
}

/**
 * The day of a checklist ([[checklist-view]]): the day the block names in `start`, or the day
 * the list is drawn on. A checklist is the one column of a table one day long.
 */
export function checklistDay(start: Date | null, today: Date): DateColumn {
	return buildDateColumns({ start, today, days: 1, order: "asc" })[0];
}

/**
 * Whether a checklist of "today" has outlived the day it was drawn on ([[expectation]] §8).
 *
 * A list with no `start` is drawn for the day of the render and stays on screen as long as the
 * note does. Left open overnight, it would write the closing of a track into yesterday — so
 * the day is asked again before every write: `today` is today as the plugin counts it at that
 * moment (`today.ts`). A list whose day the block names never moves.
 */
export function dayMoved(start: Date | null, drawn: string, today: Date): boolean {
	return start === null && toIsoDate(today) !== drawn;
}

/** Column caption: day of month, always two digits. */
export function formatDay(column: DateColumn): string {
	return String(column.day).padStart(2, "0");
}

const MONTH_NAMES = [
	"january",
	"february",
	"march",
	"april",
	"may",
	"june",
	"july",
	"august",
	"september",
	"october",
	"november",
	"december",
];

/**
 * Whether the day of a column is a Saturday or a Sunday: the days a heatmap captions
 * ([[rendering#Хитмап|Хитмап]]). The column holds the local calendar date, and the date is
 * made from it, so the answer is the same in every time zone.
 */
export function isWeekend(column: DateColumn): boolean {
	const weekday = new Date(column.year, column.month - 1, column.day).getDay();
	return weekday === 0 || weekday === 6;
}

/**
 * Caption above the pinned column: month and year of a column, in English, lower case.
 * The day captions carry no month, so this caption is always shown and follows
 * the scroll — see `captionLabel`.
 */
export function formatMonthYear(column: DateColumn): string {
	return `${MONTH_NAMES[column.month - 1] ?? column.month} ${column.year}`;
}

/**
 * Splits a caption back into its two parts, the `{{month}}` and the `{{year}}` of the corner
 * title ([[codeblock-syntax]]). Anything without a space stays whole, as the month.
 */
export function splitMonthYear(label: string): { month: string; year: string } {
	const cut = label.lastIndexOf(" ");
	if (cut === -1) return { month: label, year: "" };
	return { month: label.slice(0, cut), year: label.slice(cut + 1) };
}

/** Local calendar date as `YYYY-MM-DD` — the format used in entry frontmatter. */
export function toIsoDate(date: Date): string {
	const year = String(date.getFullYear()).padStart(4, "0");
	const month = String(date.getMonth() + 1).padStart(2, "0");
	const day = String(date.getDate()).padStart(2, "0");
	return `${year}-${month}-${day}`;
}

/**
 * A day with the time of a clock, `YYYY-MM-DD HH:mm` — the way the closing of an entry is
 * written ([[expectation]] §8). The day is the one the reader clicked in, the time is now:
 * a mark set for yesterday keeps yesterday's day.
 */
export function toDayTime(day: string, now: Date): string {
	const hours = String(now.getHours()).padStart(2, "0");
	const minutes = String(now.getMinutes()).padStart(2, "0");
	return `${day} ${hours}:${minutes}`;
}

/**
 * The day a number of days away from an ISO date, on the local calendar.
 *
 * The streak of a row runs past the edge of the window, so the table has to ask about days
 * it never drew ([[rendering]]). Arithmetic goes through calendar components, as everywhere
 * else here: a day is a day, whatever the clocks did that night.
 */
export function shiftIsoDate(iso: string, days: number): string {
	const [year, month, day] = iso.split("-").map(Number);
	return toIsoDate(new Date(year, month - 1, day + days));
}

function addDays(date: Date, days: number): Date {
	return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}
