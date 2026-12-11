// Unit tests for the day the plugin counts as today.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { toIsoDate } from "../src/dates/grid.ts";
import { clockToday, namedDay, today } from "../src/dates/today.ts";
import type { TodayQuestion } from "../src/dates/today.ts";

/** Today by the clock, as the tables write a day. */
function clock(now: Date, dayStart: number): string {
	return toIsoDate(clockToday(now, dayStart));
}

describe("clockToday", () => {
	it("is the date of the computer when the day starts at midnight", () => {
		assert.equal(clock(new Date(2026, 11, 12, 0, 0), 0), "2026-12-12");
		assert.equal(clock(new Date(2026, 11, 12, 23, 59), 0), "2026-12-12");
	});

	it("stays on the previous date until the hour the day starts", () => {
		assert.equal(clock(new Date(2026, 11, 12, 2, 30), 5), "2026-12-11");
		assert.equal(clock(new Date(2026, 11, 12, 4, 59), 5), "2026-12-11");
	});

	it("moves to the new date on the hour the day starts", () => {
		assert.equal(clock(new Date(2026, 11, 12, 5, 0), 5), "2026-12-12");
		assert.equal(clock(new Date(2026, 11, 12, 23, 59), 5), "2026-12-12");
	});

	it("goes back over the end of a month and of a year", () => {
		assert.equal(clock(new Date(2026, 2, 1, 1, 0), 3), "2026-02-28");
		assert.equal(clock(new Date(2027, 0, 1, 2, 30), 5), "2026-12-31");
	});

	it("keeps a day that starts at 23:00 on the previous date until then", () => {
		assert.equal(clock(new Date(2026, 11, 12, 22, 59), 23), "2026-12-11");
		assert.equal(clock(new Date(2026, 11, 12, 23, 0), 23), "2026-12-12");
	});

	it("answers the start of the day, whatever the time", () => {
		const day = clockToday(new Date(2026, 11, 12, 17, 45, 10), 0);
		assert.deepEqual(
			[day.getHours(), day.getMinutes(), day.getSeconds(), day.getMilliseconds()],
			[0, 0, 0, 0],
		);
	});
});

describe("namedDay", () => {
	it("reads a day written as YYYY-MM-DD", () => {
		const day = namedDay("2026-12-11");
		assert.notEqual(day, null);
		assert.equal(toIsoDate(day as Date), "2026-12-11");
		assert.equal((day as Date).getHours(), 0);
	});

	it("does not take an answer that is not a string", () => {
		assert.equal(namedDay(null), null);
		assert.equal(namedDay(undefined), null);
		assert.equal(namedDay(20261211), null);
		assert.equal(namedDay(new Date(2026, 11, 11)), null);
		assert.equal(namedDay({ day: "2026-12-11" }), null);
	});

	it("does not take a day written any other way", () => {
		assert.equal(namedDay(""), null);
		assert.equal(namedDay("2026-12-1"), null);
		assert.equal(namedDay("11.12.2026"), null);
		assert.equal(namedDay(" 2026-12-11"), null);
		assert.equal(namedDay("2026-12-11T00:00"), null);
		assert.equal(namedDay("2026-12-11 01:30"), null);
	});

	it("does not take a date the calendar does not have", () => {
		assert.equal(namedDay("2026-02-30"), null);
		assert.equal(namedDay("2026-13-01"), null);
		assert.equal(namedDay("2026-00-10"), null);
		assert.equal(namedDay("2026-12-00"), null);
		assert.equal(namedDay("2027-02-29"), null);
	});

	it("takes the 29th of February of a leap year", () => {
		assert.equal(toIsoDate(namedDay("2028-02-29") as Date), "2028-02-29");
	});
});

describe("today", () => {
	const night = new Date(2026, 11, 12, 1, 30);

	it("counts by the clock when no plugin answers", () => {
		assert.equal(toIsoDate(today(night, 5, () => {})), "2026-12-11");
		assert.equal(toIsoDate(today(night, 0, () => {})), "2026-12-12");
	});

	it("asks with an empty day, once a call", () => {
		const asked: unknown[] = [];
		const ask = (question: TodayQuestion) => {
			asked.push(question.day);
		};
		today(night, 0, ask);
		today(night, 0, ask);
		assert.deepEqual(asked, [null, null]);
	});

	it("takes the day another plugin names, and the hour the day starts does not count", () => {
		const named = (question: TodayQuestion) => {
			question.day = "2026-12-10";
		};
		assert.equal(toIsoDate(today(night, 0, named)), "2026-12-10");
		assert.equal(toIsoDate(today(night, 5, named)), "2026-12-10");
	});

	it("counts by the clock when the answer is not a day", () => {
		const wrong = (question: TodayQuestion) => {
			question.day = "yesterday";
		};
		assert.equal(toIsoDate(today(night, 5, wrong)), "2026-12-11");
	});
});
