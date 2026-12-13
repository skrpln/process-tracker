// Unit tests for the share of a day in a heatmap: which tracks at the bottom are due on a day,
// and how many of them were done.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Entry } from "../src/model/types.ts";
import { ShareBook, dueOn } from "../src/tracks/share.ts";
import type { BottomTrack } from "../src/tracks/share.ts";

const DAILY = { months: 0, days: 1 };
const THREE_DAYS = { months: 0, days: 3 };
const MONTHLY = { months: 1, days: 0 };

/** A track whose card was made long before the days of the tests. */
function track(period: BottomTrack["period"], since = "2026-11-01"): BottomTrack {
	return { period, since };
}

/** An entry note of a track, made and closed on the day it names unless told otherwise. */
function entry(trackPath: string, day: string, overrides: Partial<Entry> = {}): Entry {
	return {
		path: `${trackPath.replace(".md", "")} ${day}.md`,
		trackPath,
		created: day,
		closed: day,
		mark: null,
		record: null,
		...overrides,
	};
}

/** A record of a journal, closed on its day. */
function record(trackPath: string, journal: string, day: string): Entry {
	return entry(trackPath, day, {
		path: journal,
		record: { nth: 0, heading: day, line: 0 },
	});
}

describe("dueOn", () => {
	it("holds a track closed on a day done in it, regular or not", () => {
		assert.equal(dueOn(track(null), ["2026-12-05"], "2026-12-05"), "done");
		assert.equal(dueOn(track(DAILY), ["2026-12-05"], "2026-12-05"), "done");
	});

	it("never holds a track with no period due on a day it is not closed in", () => {
		assert.equal(dueOn(track(null), [], "2026-12-05"), null);
		assert.equal(dueOn(track(null), ["2026-12-01"], "2026-12-05"), null);
	});

	it("holds a regular track never closed due from the day its card was made", () => {
		const made = track(DAILY, "2026-12-10");
		assert.equal(dueOn(made, [], "2026-12-09"), null);
		assert.equal(dueOn(made, [], "2026-12-10"), "due");
		assert.equal(dueOn(made, [], "2026-12-15"), "due");
	});

	it("holds a regular track due once its period has run out since the last closing", () => {
		const closed = ["2026-12-01"];
		assert.equal(dueOn(track(THREE_DAYS), closed, "2026-12-02"), null);
		assert.equal(dueOn(track(THREE_DAYS), closed, "2026-12-03"), null);
		assert.equal(dueOn(track(THREE_DAYS), closed, "2026-12-04"), "due");
	});

	it("keeps a track due every day until it is closed", () => {
		const closed = ["2026-12-01"];
		for (const day of ["2026-12-04", "2026-12-05", "2026-12-20"]) {
			assert.equal(dueOn(track(THREE_DAYS), closed, day), "due", day);
		}
		assert.equal(dueOn(track(DAILY), closed, "2026-12-02"), "due");
		assert.equal(dueOn(track(DAILY), closed, "2026-12-03"), "due");
	});

	it("counts from the last closing before the day, not from the first", () => {
		const closed = ["2026-12-01", "2026-12-04"];
		assert.equal(dueOn(track(THREE_DAYS), closed, "2026-12-06"), null);
		assert.equal(dueOn(track(THREE_DAYS), closed, "2026-12-07"), "due");
	});

	it("does not look at the closings after the day", () => {
		// Never closed before 3 December: due since its card was made, whatever came later.
		assert.equal(dueOn(track(THREE_DAYS), ["2026-12-05"], "2026-12-03"), "due");
		// Closed on the 1st, not due again before the 4th, though closed on the 3rd after all.
		assert.equal(dueOn(track(THREE_DAYS), ["2026-12-01", "2026-12-03"], "2026-12-02"), null);
	});

	it("counts a month by the calendar", () => {
		assert.equal(dueOn(track(MONTHLY), ["2026-01-31"], "2026-02-27"), null);
		assert.equal(dueOn(track(MONTHLY), ["2026-01-31"], "2026-02-28"), "due");
	});
});

describe("ShareBook", () => {
	/** An area of life with three tracks at the bottom: daily, every three days, and no period. */
	const tracks = new Map<string, BottomTrack>([
		["teeth.md", track(DAILY)],
		["mask.md", track(THREE_DAYS)],
		["walk.md", track(null)],
	]);
	const rows = new Map<string, readonly string[]>([
		["area.md", ["teeth.md", "mask.md", "walk.md"]],
		["outdoors.md", ["walk.md"]],
	]);
	const done = [
		entry("teeth.md", "2026-12-01"),
		entry("teeth.md", "2026-12-02"),
		entry("teeth.md", "2026-12-04"),
		entry("mask.md", "2026-12-01"),
		entry("walk.md", "2026-12-02"),
	];

	function book(entries: Entry[] = done): ShareBook {
		return new ShareBook(rows, tracks, entries);
	}

	it("counts the tracks done out of the tracks due, day by day", () => {
		const shares = book();
		assert.deepEqual(shares.shareOf("area.md", "2026-12-01"), { done: 2, due: 2 });
		// The walk is due on the day it was done; the mask is not due again before the 4th.
		assert.deepEqual(shares.shareOf("area.md", "2026-12-02"), { done: 2, due: 2 });
		assert.deepEqual(shares.shareOf("area.md", "2026-12-03"), { done: 0, due: 1 });
		assert.deepEqual(shares.shareOf("area.md", "2026-12-04"), { done: 1, due: 2 });
		assert.deepEqual(shares.shareOf("area.md", "2026-12-05"), { done: 0, due: 2 });
	});

	it("has no share for a row with no regular track below it", () => {
		assert.equal(book().shareOf("outdoors.md", "2026-12-02"), null);
	});

	it("has no share for a row it was not given", () => {
		assert.equal(book().shareOf("teeth.md", "2026-12-01"), null);
	});

	it("counts a track once in a row, however often the row names it", () => {
		const twice = new ShareBook(
			new Map([["area.md", ["teeth.md", "teeth.md"]]]),
			tracks,
			done,
		);
		assert.deepEqual(twice.shareOf("area.md", "2026-12-01"), { done: 1, due: 1 });
	});

	it("counts the entries the index gives twice once", () => {
		// The index lists an entry under the day it was made and the day it was closed.
		const late = entry("teeth.md", "2026-12-06", { closed: "2026-12-07" });
		const shares = book([...done, late, late]);
		assert.deepEqual(shares.shareOf("area.md", "2026-12-07"), { done: 1, due: 2 });
	});

	it("does not count a day closed only by a later closing of an entry made in it", () => {
		const late = entry("teeth.md", "2026-12-06", { closed: "2026-12-07" });
		const shares = book([...done, late]);
		assert.deepEqual(shares.shareOf("area.md", "2026-12-06"), { done: 0, due: 2 });
	});

	it("does not count a day an open entry keeps a draft", () => {
		const open = entry("teeth.md", "2026-12-04", { path: "teeth 2026-12-04 2.md", closed: null });
		const shares = book([...done, open]);
		assert.deepEqual(shares.shareOf("area.md", "2026-12-04"), { done: 0, due: 2 });
	});

	it("counts a closing made after the render, and names the rows it changes", () => {
		const shares = book();
		const back = entry("teeth.md", "2026-12-03");
		assert.deepEqual(Array.from(shares.update([back.path], [back])), ["area.md"]);
		assert.deepEqual(shares.shareOf("area.md", "2026-12-03"), { done: 1, due: 1 });
	});

	it("drops a closing taken back", () => {
		const shares = book();
		const reopened = { ...done[2], closed: null };
		shares.update([reopened.path], [reopened]);
		assert.deepEqual(shares.shareOf("area.md", "2026-12-04"), { done: 0, due: 2 });
	});

	it("drops an entry that is gone", () => {
		const shares = book();
		shares.update([done[2].path], []);
		assert.deepEqual(shares.shareOf("area.md", "2026-12-04"), { done: 0, due: 2 });
	});

	it("moves a note that now belongs to another track", () => {
		const shares = book();
		const moved = { ...done[4], trackPath: "teeth.md" };
		// Nothing regular stands below the outdoors, so its row has no share to change.
		assert.deepEqual(Array.from(shares.update([moved.path], [moved])), ["area.md"]);
		// The walk is no longer done on the 2nd; the teeth were done on it already.
		assert.deepEqual(shares.shareOf("area.md", "2026-12-02"), { done: 1, due: 1 });
	});

	it("names no row for an entry of a track it does not know", () => {
		const other = entry("other.md", "2026-12-03");
		assert.deepEqual(Array.from(book().update([other.path], [other])), []);
	});

	it("drops the records of a journal named by its path", () => {
		const journal = record("teeth.md", "teeth log.md", "2026-12-03");
		const shares = book([...done, journal]);
		assert.deepEqual(shares.shareOf("area.md", "2026-12-03"), { done: 1, due: 1 });
		assert.deepEqual(Array.from(shares.update(["teeth log.md"], [])), ["area.md"]);
		assert.deepEqual(shares.shareOf("area.md", "2026-12-03"), { done: 0, due: 1 });
	});

	it("counts records given with no address to drop", () => {
		const shares = book();
		const fresh = record("teeth.md", "teeth log.md", "2026-12-03");
		assert.deepEqual(Array.from(shares.update([], [fresh, fresh])), ["area.md"]);
		assert.deepEqual(shares.shareOf("area.md", "2026-12-03"), { done: 1, due: 1 });
	});

	it("keeps no track that stands below no row with a share", () => {
		const shares = new ShareBook(
			new Map([["outdoors.md", ["walk.md"]]]),
			tracks,
			done,
		);
		assert.deepEqual(Array.from(shares.tracks()), []);
	});

	it("lists the tracks at the bottom it keeps", () => {
		assert.deepEqual(Array.from(book().tracks()).sort(), ["mask.md", "teeth.md", "walk.md"]);
	});
});
