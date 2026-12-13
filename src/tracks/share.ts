// Process Tracker — the share of a day in a heatmap: how many of the tracks at the bottom of a
// row were done that day, out of those due that day ([[rendering#Хитмап по доле|Хитмап по доле]]).
// Pure module: no Obsidian API, covered by test/share.test.ts.

import { cellState, daysOf, entryId } from "../entry/state.ts";
import type { Entry } from "../model/types.ts";
import { addPeriod } from "./due.ts";
import type { Period } from "./due.ts";

/**
 * A track at the bottom of the tree — one with no tracks below it — as the share counts it
 * ([[expectation]] §12, «Актуальные треки дня»).
 */
export interface BottomTrack {
	/** How often it is to be repeated; `null` — it is not regular. */
	period: Period | null;
	/** The day its card was made, `YYYY-MM-DD`: a regular track never closed is due from it. */
	since: string;
}

/** One day of a row: the tracks at the bottom done that day, out of those due that day. */
export interface Share {
	done: number;
	due: number;
}

/**
 * How a track at the bottom stands on a day ([[expectation]] §12): `"done"` — closed in it;
 * `"due"` — not closed, and either its period has run out since the last day it was closed,
 * or it was never closed before and its card was made by then; `null` — neither.
 *
 * Only a regular track is ever due, and once due it stays due every day until it is closed.
 * A track with no period counts on the days it is closed in and on no other. The closings
 * after the day are not looked at: what was due on a day is what had been done by then.
 *
 * `closed` are the days the track is closed in, in order.
 */
export function dueOn(
	track: BottomTrack,
	closed: readonly string[],
	day: string,
): "done" | "due" | null {
	const at = placeOf(closed, day);
	if (closed[at] === day) return "done";
	if (track.period === null) return null;

	const last = at === 0 ? null : closed[at - 1];
	// ISO dates sort as text.
	const from = last === null ? track.since : addPeriod(last, track.period);
	return from <= day ? "due" : null;
}

/** Where a day stands among days in order: the first of them that is not before it. */
function placeOf(days: readonly string[], day: string): number {
	let low = 0;
	let high = days.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (days[middle] < day) low = middle + 1;
		else high = middle;
	}
	return low;
}

/**
 * What a heatmap counts the share of its rows from, for as long as the table is on screen: the
 * tracks at the bottom below each row and their entries.
 *
 * Whether a track is due on a day turns on the last day it was closed before it, which can lie
 * far beyond the edge of the table, so the book keeps every entry of those tracks and nothing
 * else — not a copy of the vault. A row is in the book only when a regular track stands below
 * it: the rest are filled by their marks.
 *
 * The entries change as the reader works, and the book follows: `update` takes an entry as a
 * write or an event left it, and answers with the rows it changes. A closing changes what is
 * due on the days after it, so those rows are recounted whole ([[nested-tracks]]).
 */
export class ShareBook {
	/** The period and the day of the card of every track at the bottom, by path. */
	private readonly cards: ReadonlyMap<string, BottomTrack>;
	/** The tracks at the bottom below each row the book counts, each once. */
	private readonly bottom = new Map<string, readonly string[]>();
	/** The rows each track at the bottom stands below. */
	private readonly above = new Map<string, string[]>();
	/** The entries of each track at the bottom, by address. */
	private readonly entries = new Map<string, Map<string, Entry>>();
	/** The days each track at the bottom is closed in, in order; counted when first asked for. */
	private readonly closed = new Map<string, readonly string[]>();

	constructor(
		rows: ReadonlyMap<string, readonly string[]>,
		tracks: ReadonlyMap<string, BottomTrack>,
		entries: readonly Entry[],
	) {
		this.cards = tracks;
		for (const [row, below] of rows) {
			const known = Array.from(new Set(below)).filter((path) => tracks.has(path));
			if (!known.some((path) => tracks.get(path)?.period != null)) continue;

			this.bottom.set(row, known);
			for (const path of known) {
				const rowsAbove = this.above.get(path);
				if (rowsAbove === undefined) this.above.set(path, [row]);
				else rowsAbove.push(row);
				this.entries.set(path, new Map());
			}
		}
		for (const entry of entries) this.add(entry);
	}

	/** The tracks at the bottom the book keeps the entries of. */
	tracks(): IterableIterator<string> {
		return this.entries.keys();
	}

	/** The share of one day of a row; `null` — the row is not counted by its share. */
	shareOf(row: string, date: string): Share | null {
		const below = this.bottom.get(row);
		if (below === undefined) return null;

		let done = 0;
		let due = 0;
		for (const path of below) {
			const track = this.cards.get(path);
			if (track === undefined) continue;
			const standing = dueOn(track, this.closedOf(path), date);
			if (standing !== null) due++;
			if (standing === "done") done++;
		}
		return { done, due };
	}

	/**
	 * Takes the entries as they are now: drops the entries `ids` address — a note by its path,
	 * which drops the records of a journal of that path too, a record by its own address — and
	 * counts `entries` instead. Answers with the rows whose share it changes.
	 */
	update(ids: readonly string[], entries: readonly Entry[]): Set<string> {
		const touched = new Set<string>();
		if (ids.length > 0) {
			for (const [path, kept] of this.entries) {
				for (const [id, entry] of kept) {
					if (!ids.includes(id) && !ids.includes(entry.path)) continue;
					kept.delete(id);
					touched.add(path);
				}
			}
		}
		for (const entry of entries) {
			if (this.add(entry)) touched.add(entry.trackPath);
		}

		const rows = new Set<string>();
		for (const path of touched) {
			this.closed.delete(path);
			for (const row of this.above.get(path) ?? []) rows.add(row);
		}
		return rows;
	}

	/** Counts an entry of a track at the bottom; another one is not the book's to keep. */
	private add(entry: Entry): boolean {
		const kept = this.entries.get(entry.trackPath);
		if (kept === undefined) return false;
		kept.set(entryId(entry), entry);
		return true;
	}

	/**
	 * The days a track is closed in, in order: the days its cell shows checked, every entry of
	 * the day closed in it ([[expectation]] §7). A day one open entry keeps a draft is not one
	 * of them, nor the day an entry closed later was made in.
	 */
	private closedOf(path: string): readonly string[] {
		const known = this.closed.get(path);
		if (known !== undefined) return known;

		const days = new Map<string, Entry[]>();
		for (const entry of this.entries.get(path)?.values() ?? []) {
			for (const date of daysOf(entry)) {
				const day = days.get(date);
				if (day === undefined) days.set(date, [entry]);
				else day.push(entry);
			}
		}
		const closed = Array.from(days)
			.filter(([date, day]) => cellState(day, date) === "done")
			.map(([date]) => date)
			// ISO dates sort as text.
			.sort();
		this.closed.set(path, closed);
		return closed;
	}
}
