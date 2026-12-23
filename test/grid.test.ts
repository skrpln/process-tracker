// Unit tests for the date grid.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildDateColumns,
	checklistDay,
	dayMoved,
	formatDay,
	formatMonthYear,
	isWeekend,
	splitMonthYear,
	toDayTime,
	toIsoDate,
} from "../src/dates/grid.ts";
import type { SortDirection } from "../src/model/types.ts";

/** Shorthand: a grid that ends today, newest column first. */
function back(today: Date, days: number, order: SortDirection = "desc") {
	return buildDateColumns({ start: null, today, days, order });
}

/** Shorthand: a grid that starts on an explicit day. */
function from(start: Date, days: number, today = start, order: SortDirection = "desc") {
	return buildDateColumns({ start, today, days, order });
}

const iso = (columns: { iso: string }[]) => columns.map((column) => column.iso);

describe("toIsoDate", () => {
	it("formats a local date with padding", () => {
		assert.equal(toIsoDate(new Date(2026, 8, 5)), "2026-09-05");
	});

	it("uses local components, not UTC", () => {
		// 23:30 local time still belongs to the same local day.
		assert.equal(toIsoDate(new Date(2026, 0, 1, 23, 30)), "2026-01-01");
	});
});

describe("buildDateColumns — interval ending today", () => {
	it("puts today first and walks back", () => {
		assert.deepEqual(iso(back(new Date(2026, 8, 11), 3)), [
			"2026-09-11",
			"2026-09-10",
			"2026-09-09",
		]);
	});

	it("marks today and nothing else", () => {
		assert.deepEqual(
			back(new Date(2026, 8, 11), 3).map((column) => column.isToday),
			[true, false, false],
		);
	});

	it("fills day, month and year", () => {
		const [first] = back(new Date(2026, 8, 11), 1);
		assert.deepEqual(first, { iso: "2026-09-11", day: 11, month: 9, year: 2026, isToday: true });
	});

	it("crosses month, year and a leap day", () => {
		assert.deepEqual(iso(back(new Date(2026, 8, 2), 3)), [
			"2026-09-02",
			"2026-09-01",
			"2026-08-31",
		]);
		assert.deepEqual(iso(back(new Date(2026, 0, 1), 2)), ["2026-01-01", "2025-12-31"]);
		assert.deepEqual(iso(back(new Date(2028, 2, 1), 2)), ["2028-03-01", "2028-02-29"]);
	});

	it("returns an empty grid for zero or negative days", () => {
		assert.deepEqual(back(new Date(2026, 8, 11), 0), []);
		assert.deepEqual(back(new Date(2026, 8, 11), -3), []);
	});

	it("returns exactly the requested number of columns", () => {
		assert.equal(back(new Date(2026, 8, 11), 365).length, 365);
	});
});

describe("buildDateColumns — explicit start", () => {
	it("runs forward from the start day", () => {
		const columns = from(new Date(2026, 8, 1), 30);
		assert.equal(columns[columns.length - 1].iso, "2026-09-01");
		assert.equal(columns[0].iso, "2026-09-30");
	});

	it("keeps the window fixed whatever day it is now", () => {
		const september = from(new Date(2026, 8, 1), 30, new Date(2026, 10, 20));
		assert.deepEqual(
			[september[0].iso, september[29].iso],
			["2026-09-30", "2026-09-01"],
		);
		assert.ok(september.every((column) => !column.isToday));
	});

	it("marks today when the interval contains it", () => {
		const columns = from(new Date(2026, 8, 1), 30, new Date(2026, 8, 13));
		const today = columns.filter((column) => column.isToday);
		assert.deepEqual(iso(today), ["2026-09-13"]);
	});
});

describe("buildDateColumns — direction", () => {
	it("asc puts the oldest column first", () => {
		assert.deepEqual(iso(from(new Date(2026, 8, 1), 3, new Date(2026, 8, 1), "asc")), [
			"2026-09-01",
			"2026-09-02",
			"2026-09-03",
		]);
	});

	it("asc and desc are mirror images of the same interval", () => {
		const today = new Date(2026, 8, 11);
		const ascending = iso(back(today, 10, "asc"));
		const descending = iso(back(today, 10, "desc"));
		assert.deepEqual(ascending, [...descending].reverse());
	});
});

describe("formatDay", () => {
	it("pads the day to two digits", () => {
		assert.equal(formatDay(back(new Date(2026, 8, 5), 1)[0]), "05");
		assert.equal(formatDay(back(new Date(2026, 11, 25), 1)[0]), "25");
	});
});

describe("formatMonthYear", () => {
	it("names the month in lower case English and adds the year", () => {
		assert.equal(formatMonthYear(back(new Date(2026, 4, 20), 1)[0]), "may 2026");
		assert.equal(formatMonthYear(back(new Date(2025, 11, 31), 1)[0]), "december 2025");
	});
});

describe("splitMonthYear", () => {
	it("splits a caption into month and year", () => {
		assert.deepEqual(splitMonthYear("september 2026"), { month: "september", year: "2026" });
	});

	it("keeps a caption without a year whole", () => {
		assert.deepEqual(splitMonthYear("september"), { month: "september", year: "" });
		assert.deepEqual(splitMonthYear(""), { month: "", year: "" });
	});
});

describe("toDayTime", () => {
	it("writes the day asked for with the time of the clock", () => {
		assert.equal(toDayTime("2026-11-09", new Date(2026, 10, 10, 14, 5)), "2026-11-09 14:05");
	});

	it("pads the hours and minutes", () => {
		assert.equal(toDayTime("2026-11-10", new Date(2026, 10, 10, 7, 3)), "2026-11-10 07:03");
	});
});

describe("checklistDay", () => {
	it("is today when the block names no day", () => {
		const day = checklistDay(null, new Date(2026, 10, 12, 23, 59));
		assert.deepEqual(day, { iso: "2026-11-12", day: 12, month: 11, year: 2026, isToday: true });
	});

	it("is the day the block names", () => {
		const day = checklistDay(new Date(2026, 10, 5), new Date(2026, 10, 12));
		assert.deepEqual(day, { iso: "2026-11-05", day: 5, month: 11, year: 2026, isToday: false });
	});

	it("knows a named day that happens to be today", () => {
		assert.equal(checklistDay(new Date(2026, 10, 12), new Date(2026, 10, 12, 8)).isToday, true);
	});
});

describe("dayMoved", () => {
	it("holds while the day the list was drawn on lasts", () => {
		assert.equal(dayMoved(null, "2026-11-12", new Date(2026, 10, 12, 23, 59)), false);
	});

	it("says so once midnight has passed", () => {
		assert.equal(dayMoved(null, "2026-11-12", new Date(2026, 10, 13, 0, 0)), true);
	});

	it("never moves a list whose day the block named", () => {
		const start = new Date(2026, 10, 5);
		assert.equal(dayMoved(start, "2026-11-05", new Date(2026, 10, 13)), false);
		assert.equal(dayMoved(start, "2026-11-05", new Date(2027, 0, 1)), false);
	});
});

describe("isWeekend", () => {
	/** The column of one day of December 2026, which begins on a Tuesday. */
	const december = (day: number) =>
		buildDateColumns({ start: new Date(2026, 11, day), today: new Date(2026, 11, 23), days: 1, order: "asc" })[0];

	it("names Saturday and Sunday", () => {
		assert.equal(isWeekend(december(5)), true);
		assert.equal(isWeekend(december(6)), true);
		assert.equal(isWeekend(december(26)), true);
		assert.equal(isWeekend(december(27)), true);
	});

	it("leaves out the days from Monday to Friday", () => {
		for (const day of [1, 2, 3, 4, 7, 28, 31]) assert.equal(isWeekend(december(day)), false);
	});
});
