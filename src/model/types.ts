// Process Tracker — domain types shared across modules ([[architecture]]).

export type SortDirection = "asc" | "desc";

/**
 * How the new entries of a track are made ([[expectation]] §4): as notes of their own, or as
 * records in the journal of the track. Only the making: a table reads both kinds always.
 */
export type EntriesMode = "notes" | "journal";

/**
 * Which tracks a table shows ([[expectation]] §4): all of them, or only the regular ones whose
 * day has come ([[track-selection#Регулярность|Регулярность]]).
 */
export type ShowMode = "all" | "due";

/**
 * How a block is drawn ([[expectation]] §4): as a table of tracks over days, or as a checklist
 * of the tracks of one day ([[checklist-view]]).
 */
export type ViewMode = "table" | "checklist";

/**
 * One of the two things a click on a cell asks for ([[expectation]] §8): the entry of the day
 * — to make it or to open it — or its status, the checkmark set and taken back. Which gesture
 * asks for which is a setting ([[entry#Жесты|entry]]).
 */
export type ClickAction = "open" | "status";

/** Sort field: `name`, `ctime`, `mtime` or any frontmatter property of a track card. */
export interface SortSpec {
	field: string;
	direction: SortDirection;
}

/** Result of parsing a `process-tracker` code block. */
export interface TrackerOptions {
	/** Dataview filter expression, applied since Phase 3. `null` — not set. */
	track: string | null;
	/** First day of the interval. `null` — the interval ends today. */
	start: Date | null;
	/** Direction of the date columns: `desc` — newest first, `asc` — oldest first. */
	dates: SortDirection;
	/** Table length in days. `null` — resolve at render time. */
	days: number | null;
	sort: SortSpec;
	/**
	 * Colour of the checkmarks of this table, for the tracks whose card names none.
	 * `null` — the colour of the theme.
	 */
	trackColor: string | null;
	/** Whether a streak of closed days is threaded together ([[expectation]] §9). */
	stroke: boolean;
	/**
	 * Folder the daily notes of this table are looked for and created in; `""` — the vault root.
	 * `null` — the folder of the daily notes settings ([[daily-notes]]).
	 */
	dailyNoteDir: string | null;
	/** How the entries of this table are made, for the tracks whose card says nothing. */
	entries: EntriesMode | null;
	/**
	 * Text of the corner above the track names, with `{{month}}` and `{{year}}` filled in as
	 * the columns scroll; `""` — an empty corner ([[codeblock-syntax]]). `null` — the block
	 * names none: a table shows the month and the year, a checklist the day it was given.
	 */
	title: string | null;
	/**
	 * How the track names and the corner title stand in their column. `null` — as the settings
	 * of the plugin say.
	 */
	align: NamesAlign | null;
	/**
	 * Width of the first column in pixels: the line the plugin writes when the column is dragged
	 * ([[codeblock-syntax]]). `null` — the width of the stylesheet.
	 */
	width: number | null;
	/** Which of the tracks become rows: every one, or the ones that are due. */
	show: ShowMode;
	/** How the block is drawn: a table, or a checklist of one day. */
	view: ViewMode;
	/**
	 * Whether the rows of a table fold into a tree: a subtrack under its parent, unfolded by a
	 * triangle before the parent's name ([[expectation]] §12). A checklist ignores it.
	 */
	subtracks: boolean;
	/**
	 * How many levels of rows a table of subtracks draws; the tracks below them still count in
	 * the cells of their rows ([[nested-tracks]]). `null` — every level. A table without
	 * subtracks and a checklist ignore it.
	 */
	depth: number | null;
	/**
	 * Whether a closed cell of a table is filled with the colour of its track instead of
	 * checked, as deep as its digit mark says ([[expectation]] §9). A checklist ignores it.
	 */
	heatmap: boolean;
}

/** Alignment of the first column: the track names and the corner title. */
export type NamesAlign = "left" | "center" | "right";

/** A track card: a vault note tagged with the plugin tag. */
export interface TrackCard {
	path: string;
	/** File name without extension. */
	basename: string;
	/** Displayed name: `track_name` property, or the file name. */
	name: string;
	/** Colour of the checkmarks of this track: the `track_color` property. `null` — none. */
	color: string | null;
	/** How the new entries of this track are made: the `entries` property. `null` — not said. */
	entries: EntriesMode | null;
	/** Tags of the note, normalized: lower case, without the leading `#`. */
	tags: string[];
	frontmatter: Record<string, unknown>;
	/** File creation / modification time, ms since epoch. */
	ctime: number;
	mtime: number;
}

/**
 * The names of the properties the plugin reads and writes. Each can be renamed in the settings
 * ([[architecture#Настройки|architecture]]); the defaults are in `constants.ts`.
 */
export interface PropertyNames {
	/**
	 * Of an entry note: the link to its track card, or a list of them. Of a track card: the
	 * link to its parent track, by the same name ([[nested-tracks]]).
	 */
	track: string;
	/** Of an entry note: checks the box — only a true value counts as done. */
	done: string;
	/** Of an entry note: the day it was made. */
	created: string;
	/** Of an entry note: the day and the time it was closed. */
	closed: string;
	/** Of an entry note made by an earlier version: the day it stands in. */
	date: string;
	/** Of an entry note: the sign a closed day shows instead of the checkmark. */
	mark: string;
	/** Of a track card: overrides the displayed track name. */
	trackName: string;
	/** Of a track card: a colour of its own, in any form CSS understands. */
	trackColor: string;
	/** Of a track card: the link to the template of its entries. */
	template: string;
	/** Of a track card: how its new entries are made, `notes` or `journal`. */
	entries: string;
	/** Of a track card: the link to the journal of the track. */
	journal: string;
	/** Of a track card: how often the track is to be repeated, `6 months`. */
	recurrence: string;
}

/**
 * The days of an entry ([[expectation]] §6). It stands in the day it was made and in the day
 * it was closed; made and closed on one day, it stands there once.
 */
export interface EntryDays {
	/**
	 * The day the entry was made, `YYYY-MM-DD`: the `created` property of a note, the date in
	 * the heading of a record.
	 */
	created: string;
	/** The day the entry was closed; `null` while it is open. A done entry always has one. */
	closed: string | null;
}

/**
 * An entry of one track — a note of its own, or a record in the journal of the track. A note
 * that links to several tracks is an entry of each of them.
 */
export interface Entry extends EntryDays {
	/** The note; for a record, the journal it stands in. */
	path: string;
	/** Path of the track card the `track` property points at. */
	trackPath: string;
	/** The first visible sign of the `mark` property; `null` — no mark ([[expectation]] §6). */
	mark: string | null;
	/** Where the record stands in its journal; `null` — the entry is a note of its own. */
	record: EntryRecord | null;
}

/**
 * How an entry stands in one of its days ([[expectation]] §7): open, closed on this very day,
 * or closed on another — then the day it was made keeps its trace, which the list of the day
 * shows and the cell does not count.
 */
export type Standing = "open" | "closed" | "trace";

/** A record of a track journal: a `## YYYY-MM-DD` heading and the text under it. */
export interface EntryRecord {
	/**
	 * Which of the records of this date in this journal it is, from 0. Unlike the line, it
	 * does not move when a record of another day is written above it, so it addresses the
	 * record between renders ([[entry#Журнал трека|entry]]).
	 */
	nth: number;
	/** The text of the heading, `2026-09-28 🔥`: what a link to the record is made of. */
	heading: string;
	/** The line of the heading, from 0, as the metadata cache last saw it. */
	line: number;
}

/** State of one cell, derived from the entry behind it ([[expectation]] §7). */
export type CellState = "empty" | "draft" | "done";

/** One date column of the tracker table. */
export interface DateColumn {
	/** Local calendar date as `YYYY-MM-DD`. */
	iso: string;
	/** Day of month, 1-31. */
	day: number;
	/** Month number, 1-12. */
	month: number;
	year: number;
	isToday: boolean;
}
