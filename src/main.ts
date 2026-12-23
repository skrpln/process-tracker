// Process Tracker — plugin entry point ([[architecture]]).
// Wires the pure layers together: parse -> select -> date grid -> render.

import { Notice, Plugin, debounce, parseYaml } from "obsidian";
import type { EventRef, Events, MarkdownPostProcessorContext, TFile } from "obsidian";
import type {
	EntriesMode,
	Entry,
	EntryDays,
	PropertyNames,
	TrackCard,
	TrackerOptions,
} from "./model/types.ts";
import { parseCodeBlock } from "./codeblock/parse.ts";
import { DEFAULT_TITLE, checklistCaption } from "./codeblock/title.ts";
import { CODE_BLOCK_LANGUAGE, DEFAULT_DAYS, HOVER_SOURCE, TODAY_EVENT } from "./constants.ts";
import { confirmDailyNote } from "./daily/confirm.ts";
import { confirmDeletion } from "./entry/confirm.ts";
import {
	createDailyNote,
	dailyNotePathOf,
	dailyNotePlace,
	fillDayTemplate,
	findDailyNotes,
} from "./daily/notes.ts";
import { buildDateColumns, checklistDay, dayMoved, toIsoDate } from "./dates/grid.ts";
import { today as todayOf } from "./dates/today.ts";
import { cellAction, clickAction } from "./entry/actions.ts";
import type { CellGesture } from "./entry/actions.ts";
import { resolveEntriesMode } from "./entry/mode.ts";
import { recountNested } from "./entry/nested.ts";
import { belongsTo, recountDay, touchedDays } from "./entry/refresh.ts";
import type { CellRef } from "./entry/refresh.ts";
import {
	collectEntries,
	collectJournalEntries,
	entryAt,
	journalEntries,
	journalsOf,
	toEntries,
} from "./entry/source.ts";
import {
	buildEntryIndex,
	byId,
	countedEntries,
	entryId,
	findEntries,
	readEntryId,
} from "./entry/state.ts";
import type { EntryIndex } from "./entry/state.ts";
import { createEntry, createRecord, deleteEntry, setEntryDone } from "./entry/write.ts";
import { TrackerBlock } from "./render/block.ts";
import { ChecklistChild, renderChecklist } from "./render/checklist.ts";
import { TrackerRenderChild } from "./render/child.ts";
import { FoldChild, FoldMemory } from "./render/fold.ts";
import { CellPointerChild } from "./render/pointer.ts";
import type { CellTarget } from "./render/pointer.ts";
import { ColumnResizeChild, writeWidth } from "./render/resize.ts";
import {
	cellsAt,
	cellsOfRow,
	cellsOfTrack,
	cellsShowing,
	descendantsOfRow,
	dressDayCaption,
	entryIdsOf,
	nestedOf,
	paintCell,
	readCellRef,
	renderError,
	renderTracker,
	renderWarnings,
	rowsOfJournal,
	rowsWithDescendants,
} from "./render/table.ts";
import { ProcessTrackerSettingTab } from "./settings-tab.ts";
import { DEFAULT_SETTINGS, normalizeSettings } from "./settings.ts";
import type { ProcessTrackerSettings } from "./settings.ts";
import {
	applyDueFilter,
	applyTrackFilter,
	dataviewState,
	getDataviewApi,
	readPeriod,
} from "./tracks/dataview.ts";
import { closedDays } from "./tracks/due.ts";
import { trackParents } from "./tracks/links.ts";
import { selectTracks } from "./tracks/select.ts";
import { toTrackCard } from "./tracks/source.ts";
import { limitDepth, outlineRows } from "./tracks/outline.ts";
import type { OutlineRow } from "./tracks/outline.ts";
import { ShareBook } from "./tracks/share.ts";
import type { BottomTrack } from "./tracks/share.ts";
import { buildTrackTree, childrenOf, descendantsOf } from "./tracks/tree.ts";
import type { TrackTree } from "./tracks/tree.ts";

/**
 * How long Dataview has to stay silent before a block drawn during indexing asks for its rows
 * again: long enough to sit out the stream of notes it reads at startup, short enough to go
 * unnoticed.
 */
const INDEX_QUIET_MS = 500;

/** The rows of a block, and what their cells are counted from. */
interface BlockRows {
	tracks: TrackCard[];
	/**
	 * Where each row stands in the tree of subtracks, row for row with `tracks`; `null` — the
	 * rows are a plain list ([[nested-tracks]]).
	 */
	outline: OutlineRow[] | null;
	/** The tracks below each row that has any ([[nested-tracks]]). */
	descendants: Map<string, string[]>;
	entries: EntryIndex;
	/** How many tracks `show: due` left out of the rows. */
	notDue: number;
	/**
	 * What a heatmap counts the share of the rows by ([[rendering#Хитмап по доле|Хитмап по
	 * доле]]). Made when asked for: a block whose rows are only compared needs none.
	 */
	shares: () => ShareBook | null;
}

/** One entry the plugin has just written: its address, and what it is after the write. */
interface Write {
	id: string;
	/** An entry for each track it belongs to; none when the note is no entry any more. */
	entries: readonly Entry[];
}

export default class ProcessTrackerPlugin extends Plugin {
	settings: ProcessTrackerSettings = { ...DEFAULT_SETTINGS };

	/**
	 * Tables and checklists the reader has on screen; each one leaves when Obsidian unloads its
	 * block.
	 */
	private readonly tables = new Set<HTMLElement>();

	/** The share books of the heatmaps on screen, by table; each leaves with its table. */
	private readonly shares = new WeakMap<HTMLElement, ShareBook>();

	/** What is unfolded in the tables of subtracks, note by note, on this device. */
	private readonly folds = new FoldMemory(this.app);

	async onload(): Promise<void> {
		this.settings = normalizeSettings(await this.loadData());
		this.addSettingTab(new ProcessTrackerSettingTab(this.app, this));

		// Makes the table a source of hover previews for the core Page preview plugin, and
		// gives the reader a switch for it in its settings.
		this.registerHoverLinkSource(HOVER_SOURCE, {
			display: "Process Tracker",
			defaultMod: false,
		});

		this.registerMarkdownCodeBlockProcessor(
			CODE_BLOCK_LANGUAGE,
			(source, element, context) => this.renderBlock(source, element, context),
		);

		// An entry written outside the table — in another tab, in a hover popover, by hand.
		// The cell repaints itself; the table is not rebuilt and nothing is recounted.
		this.registerEvent(this.app.metadataCache.on("changed", (file) => this.refresh(file)));
		this.registerEvent(this.app.metadataCache.on("deleted", (file) => this.refresh(file, true)));
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	/** What the properties are called in this vault, as the settings say now. */
	private get names(): PropertyNames {
		return this.settings.properties;
	}

	/**
	 * The day the plugin counts as today ([[date-grid#Сегодня|date-grid]]): the day another
	 * plugin names through `TODAY_EVENT`, or the date of the clock and the hour the day starts.
	 * Asked anew every time it is needed, never kept.
	 */
	private today(): Date {
		return todayOf(new Date(), this.settings.dayStart, (question) =>
			this.app.workspace.trigger(TODAY_EVENT, question),
		);
	}

	/**
	 * Renders one code block. Every render builds the table anew from the metadata cache; the
	 * share book of a heatmap is built with it and lives only as long as the table does.
	 */
	private renderBlock(
		source: string,
		element: HTMLElement,
		context: MarkdownPostProcessorContext,
	): void {
		const block = new TrackerBlock(element);
		context.addChild(block);

		const draw = (): string | null => this.drawBlock(source, block, context);
		const shown = draw();
		if (shown !== null && dataviewState(this.app) === "indexing") {
			this.followIndexing(block, shown, () => this.rowsOf(source, context.sourcePath), draw);
		}
	}

	/**
	 * Draws a block in place of whatever it showed: as a table, or — for `view: checklist` — as
	 * the checklist of one day ([[checklist-view]]). Answers with the rows it drew, as a key,
	 * when the rows depend on Dataview — a `track` filter, the periods of `show: due` — and
	 * `null` otherwise.
	 *
	 * The two views part only here. The rows are chosen and the entries gathered the same way
	 * for both, and both hand a click to the same `runCellAction`: whatever closing a track
	 * comes to mean, it will mean it in a table and in a checklist alike.
	 */
	private drawBlock(
		source: string,
		block: TrackerBlock,
		context: MarkdownPostProcessorContext,
	): string | null {
		block.clear();
		const element = block.containerEl;
		try {
			const { options, warnings } = parseCodeBlock(source);
			const today = this.today();
			const rows = this.rowsFor(options, context.sourcePath, today, warnings);

			if (options.view === "checklist") {
				const redraw = (): void => {
					this.drawBlock(source, block, context);
				};
				this.drawChecklist(block, options, rows, today, context.sourcePath, redraw);
			} else {
				this.drawTable(block, options, rows, today, context, source, warnings);
			}
			renderWarnings(element, warnings);
			return options.track === null && options.show !== "due" ? null : rowKey(rows);
		} catch (error) {
			renderError(element, error instanceof Error ? error.message : String(error));
			return null;
		}
	}

	/** Draws the block as a table: tracks down, days across ([[rendering]]). */
	private drawTable(
		block: TrackerBlock,
		options: TrackerOptions,
		rows: BlockRows,
		today: Date,
		context: MarkdownPostProcessorContext,
		source: string,
		warnings: string[],
	): void {
		const element = block.containerEl;
		const sourcePath = context.sourcePath;
		const title = options.title ?? DEFAULT_TITLE;
		const columns = buildDateColumns({
			start: options.start,
			today,
			days: options.days ?? DEFAULT_DAYS,
			order: options.dates,
		});

		// The daily notes are looked up once per render, and a day that gets one elsewhere
		// waits for the next render: a caption is dressed where it is drawn
		// ([[daily-notes]]).
		const place = dailyNotePlace(this.app, options.dailyNoteDir, warnings);
		const days = columns.map((column) => column.iso);
		const unfolded = this.folds.unfoldedIn(sourcePath);
		const shares = options.heatmap ? rows.shares() : null;

		const elements = renderTracker(element, {
			tracks: rows.tracks,
			columns,
			entries: rows.entries,
			descendants: rows.descendants,
			outline: rows.outline,
			unfolded,
			heatmap: options.heatmap,
			shares,
			dailyNotes: place === null ? new Map() : findDailyNotes(this.app, place, days),
			dailyNotesCreatable: place !== null,
			trackColor: options.trackColor,
			// A heatmap shows a run of closed days by its colour, with no thread through it.
			stroke: options.stroke && !options.heatmap,
			dates: options.dates,
			title,
			// The block decides for itself; where it says nothing, the settings do. A tree of
			// subtracks stands on the left whatever they say: centred, a subtrack would not
			// stand in from its parent ([[nested-tracks]]).
			align: rows.outline !== null ? "left" : (options.align ?? this.settings.align),
			width: options.width,
			trackTag: this.settings.trackTag,
			trackFilter: options.track,
			notDue: rows.notDue,
		});
		if (elements === null) return;
		if (shares !== null) this.shares.set(elements.scroll, shares);

		// The day captions carry no month, so the corner caption follows the scroll.
		block.hold(
			new TrackerRenderChild(
				element,
				elements.frame,
				elements.scroll,
				elements.captionCell,
				elements.probe,
				columns,
				title,
				this.tables,
			),
		);
		block.hold(
			new CellPointerChild(
				element,
				elements.frame,
				this.app,
				sourcePath,
				(target, mod, alt) => {
					const action = clickAction(this.settings.tableClick, mod, alt);
					void this.runCellAction(target, action, options.entries);
				},
				{
					toggle: (entry, done, date) => this.toggleEntry(entry, done, date),
					open: (entry) => {
						void this.openEntry(entryId(entry), entry.trackPath);
					},
				},
				(caption, date) => {
					void this.newDailyNote(caption, date, options.dailyNoteDir);
				},
				this.names,
			),
		);
		if (rows.outline !== null) {
			block.hold(
				new FoldChild(element, elements.frame, unfolded, (now) => {
					this.folds.remember(sourcePath, now);
				}),
			);
		}
		block.hold(
			new ColumnResizeChild(
				element,
				elements.frame,
				elements.resizer,
				options.width,
				(width) => this.keepWidth(context, element, source, width),
			),
		);
	}

	/**
	 * Draws the block as the checklist of one day: a row for a track, and its box the cell of
	 * that day ([[checklist-view]]).
	 *
	 * Nothing of the table's geometry is set up — no measuring of rows, no scrolling, no line
	 * to drag. What is left is the pointer, the same one a table has, and a child that
	 * announces the list to the subscription to the vault.
	 *
	 * A list with no `start` is the list of the day it was drawn on, and it can outlive that
	 * day: left open overnight, it would write a closing into yesterday. So before anything is
	 * written the day is asked again; if it has moved, the block is drawn for the new day and
	 * the click writes nothing — the list may have changed, and the next click lands on the
	 * one the reader sees ([[expectation]] §8).
	 */
	private drawChecklist(
		block: TrackerBlock,
		options: TrackerOptions,
		rows: BlockRows,
		today: Date,
		sourcePath: string,
		redraw: () => void,
	): void {
		const element = block.containerEl;
		const day = checklistDay(options.start, today);
		const named = options.start !== null;

		const elements = renderChecklist(element, {
			tracks: rows.tracks,
			day,
			entries: rows.entries,
			descendants: rows.descendants,
			trackColor: options.trackColor,
			caption: checklistCaption(options.title, named ? day.iso : null),
			trackTag: this.settings.trackTag,
			trackFilter: options.track,
			notDue: rows.notDue,
			dayNamed: named,
		});
		if (elements === null) return;

		const outlived = (): boolean => {
			if (!dayMoved(options.start, day.iso, this.today())) return false;
			redraw();
			return true;
		};

		block.hold(new ChecklistChild(element, elements.list, elements.probe, this.tables));
		block.hold(
			new CellPointerChild(
				element,
				elements.list,
				this.app,
				sourcePath,
				(target, mod, alt) => {
					if (outlived()) return;
					const action = clickAction(this.settings.checklistClick, mod, alt);
					void this.runCellAction(target, action, options.entries);
				},
				{
					toggle: (entry, done, date) =>
						outlived() ? Promise.resolve(false) : this.toggleEntry(entry, done, date),
					open: (entry) => {
						void this.openEntry(entryId(entry), entry.trackPath);
					},
				},
				// A checklist has no day captions to make a daily note from.
				() => undefined,
				this.names,
			),
		);
	}

	/**
	 * The rows of a block and the entries their cells are counted from.
	 *
	 * The cards with the plugin tag come first, in order, and `track` narrows them: its
	 * expression then works on a handful of track cards instead of the whole vault. `show: due`
	 * goes last: it asks when each track was last closed, so the entries have to be gathered by
	 * then, the journals of the tracks it is about to leave out among them
	 * ([[track-selection#Регулярность|Регулярность]]).
	 *
	 * A table asks what is due today, and counts every closing there is. A checklist asks what
	 * was due on its own day, by what had been closed by then ([[checklist-view]]).
	 */
	private rowsFor(
		options: TrackerOptions,
		sourcePath: string,
		today: Date,
		warnings: string[],
	): BlockRows {
		const { cards, notes } = this.scanVault();
		const tagged = selectTracks(cards, this.settings.trackTag, options.sort);
		const filtered = applyTrackFilter(this.app, tagged, options.track, sourcePath, warnings);
		const tree = this.trackTree(tagged);

		// A table of subtracks can show every track below its rows as a row of its own, and
		// each of those counts the tracks below it in turn ([[nested-tracks]]).
		const outlined = options.subtracks && options.view === "table";
		const candidates = outlined ? withSubtracks(filtered, tagged, tree) : filtered;
		const descendants = descendantsByTrack(tree, candidates);

		// Notes are found wherever they lie; records only in the journals of these tracks
		// and of the tracks below them, whose entries count in the cells of the rows.
		const journals = new Set(candidates.map((track) => track.path));
		for (const below of descendants.values()) {
			for (const path of below) journals.add(path);
		}
		const all = [...notes, ...collectJournalEntries(this.app, Array.from(journals), this.names)];
		const entries = buildEntryIndex(all);
		const cardOf = new Map(tagged.map((track) => [track.path, track]));
		const shares = (rows: readonly TrackCard[]) => (): ShareBook | null =>
			this.shareBook(rows, descendants, tree, cardOf, all);

		const listDay =
			options.view === "checklist" ? checklistDay(options.start, today).iso : null;
		const due =
			options.show === "due"
				? applyDueFilter(
						this.app,
						candidates,
						this.names.recurrence,
						closedDays(entries, descendants, listDay),
						listDay ?? toIsoDate(today),
						warnings,
					)
				: candidates;
		if (!outlined) {
			const notDue = filtered.length - due.length;
			return { tracks: due, outline: null, descendants, entries, notDue, shares: shares(due) };
		}

		// Which of them stand where is the business of the tree: a row under its parent, a
		// subtrack out of sight leaving its own in sight to the track above it.
		// A depth cuts the rows only: the tracks below them stay among the descendants, and
		// count in the cells and the shares of the rows above them.
		const inSight = new Set(due.map((track) => track.path));
		const outline = outlineRows(
			tree,
			filtered.map((track) => track.path),
			(path) => inSight.has(path),
		);
		const laid = limitDepth(outline, options.depth).flatMap((row) => {
			const card = cardOf.get(row.path);
			return card === undefined ? [] : [{ row, card }];
		});
		const tracks = laid.map((place) => place.card);
		return {
			tracks,
			outline: laid.map((place) => place.row),
			descendants,
			entries,
			notDue: filtered.filter((track) => !inSight.has(track.path)).length,
			shares: shares(tracks),
		};
	}

	/**
	 * The share book of a heatmap ([[rendering#Хитмап по доле|Хитмап по доле]]): the tracks at
	 * the bottom of the tree below each row — the ones with nothing below them — with the period
	 * of each and the day its card was made, and their entries.
	 *
	 * The periods are read by Dataview, as `show: due` reads them; without it no track is
	 * regular, and `null` leaves every row to its marks, as does a table with no regular track
	 * at the bottom. The day of a card is the day its file was made.
	 */
	private shareBook(
		rows: readonly TrackCard[],
		descendants: ReadonlyMap<string, readonly string[]>,
		tree: TrackTree,
		cards: ReadonlyMap<string, TrackCard>,
		entries: readonly Entry[],
	): ShareBook | null {
		const api = getDataviewApi(this.app);
		if (api === null) return null;

		const bottom = new Map<string, string[]>();
		const tracks = new Map<string, BottomTrack>();
		for (const row of rows) {
			const below = (descendants.get(row.path) ?? []).filter(
				(path) => childrenOf(tree, path).length === 0,
			);
			if (below.length === 0) continue;
			bottom.set(row.path, below);
			for (const path of below) {
				const card = cards.get(path);
				if (card === undefined || tracks.has(path)) continue;
				tracks.set(path, {
					period: readPeriod(api, card.frontmatter[this.names.recurrence]),
					since: toIsoDate(new Date(card.ctime)),
				});
			}
		}
		const regular = Array.from(tracks.values()).some((track) => track.period !== null);
		return regular ? new ShareBook(bottom, tracks, entries) : null;
	}

	/**
	 * The tree of the tracks ([[nested-tracks]]), built over every card with the plugin tag in
	 * the order of the block's `sort`: a track below a row need not pass the `track` filter of
	 * the block, and the popup lists what stands below a track in the order the table lists its
	 * rows. Only the tagged cards are asked for their parents — a handful of lookups in the
	 * metadata cache.
	 */
	private trackTree(tagged: TrackCard[]): TrackTree {
		const names = this.names;
		return buildTrackTree(
			tagged.map((card) => ({ path: card.path, parents: trackParents(this.app, card.path, names) })),
		);
	}

	/**
	 * The rows a block would draw now, as a key; `null` when the block cannot be read. They are
	 * chosen as a drawing chooses them, `show: due` included, or the two would never agree.
	 */
	private rowsOf(source: string, sourcePath: string): string | null {
		try {
			const { options } = parseCodeBlock(source);
			return rowKey(this.rowsFor(options, sourcePath, this.today(), []));
		} catch {
			return null;
		}
	}

	/**
	 * Draws a block again once Dataview has read the notes it was still reading when the block
	 * was drawn ([[track-selection]]).
	 *
	 * Until a note is read, Dataview leaves it out of `pages`, so a `track` filter asked early
	 * comes back short — or empty. Reading view draws a block once and keeps it, and a canvas card
	 * or a note open at startup went on showing "nothing matches" long after.
	 *
	 * Dataview says that it has read everything only once every note has come back; one note that
	 * never does, and the word never comes. What it does say, every time, is that it has read one
	 * more note. So the block waits for those to fall quiet, asks for its rows again, and is drawn
	 * again only if they have changed. Rows that stayed the same end the wait — and so does the
	 * word that the index is ready.
	 */
	private followIndexing(
		block: TrackerBlock,
		shown: string,
		rows: () => string | null,
		draw: () => string | null,
	): void {
		// Dataview speaks on the metadata cache, under names Obsidian does not type.
		const cache: Events = this.app.metadataCache;
		const refs: EventRef[] = [];
		const stop = (): void => {
			for (const ref of refs) cache.offref(ref);
		};
		const settle = (): void => {
			const now = rows();
			if (now === null || now === shown) {
				stop();
				return;
			}
			shown = draw() ?? now;
			if (dataviewState(this.app) !== "indexing") stop();
		};

		const quiet = debounce(settle, INDEX_QUIET_MS, true);
		refs.push(cache.on("dataview:metadata-change", () => quiet()));
		refs.push(
			cache.on("dataview:index-ready", () => {
				quiet.cancel();
				settle();
				stop();
			}),
		);
		for (const ref of refs) block.registerEvent(ref);
		block.register(() => quiet.cancel());
	}

	/**
	 * Track cards and entry notes in one pass over the vault: both are read off the same
	 * metadata cache, and a render must not walk thousands of notes twice.
	 */
	private scanVault(): { cards: TrackCard[]; notes: Entry[] } {
		const cards: TrackCard[] = [];
		const notes: Entry[] = [];
		const names = this.names;
		for (const file of this.app.vault.getMarkdownFiles()) {
			cards.push(toTrackCard(this.app, file, names));
			for (const entry of toEntries(this.app, file, names)) notes.push(entry);
		}
		return { cards, notes };
	}

	/**
	 * Recounts the days of one changed note in every table and checklist on screen
	 * ([[expectation]] §9).
	 *
	 * This is the whole of the subscription to the vault: the handler reads the properties of
	 * the one file that changed and hands them to the tables, which recount the days that note
	 * touches. No index is rebuilt and no table is redrawn, so the cost does not grow with the
	 * vault; with no table on screen the handler returns before it reads anything at all.
	 *
	 * A journal is a note of many entries, so a change to it recounts the rows of the tracks that
	 * keep it, not a day ([[entry#Журнал трека|entry]]). The share book of a heatmap takes the
	 * records again too, of the tracks at the bottom that keep the note.
	 *
	 * Track cards are not watched as cards. A tag taken off a card changes the rows of the table,
	 * not a cell in it, and that is the business of the next render ([[architecture]]); a card
	 * that keeps its own journal is a journal to this handler. Nor is the link of a card to its
	 * parent watched: which tracks stand below a row is the word of the render
	 * ([[nested-tracks]]).
	 */
	private refresh(file: TFile, gone = false): void {
		if (this.tables.size === 0) return;

		const entries = gone ? [] : toEntries(this.app, file, this.names);
		this.repaint([{ id: file.path, entries }]);

		// Whether a track keeps the changed note as its journal is asked of each track once,
		// however many rows and tables have it below them.
		const answers = new Map<string, boolean>();
		const keeps = (trackPath: string): boolean => {
			let answer = answers.get(trackPath);
			if (answer === undefined) {
				answer = journalsOf(this.app, trackPath, this.names).some(
					(journal) => journal.path === file.path,
				);
				answers.set(trackPath, answer);
			}
			return answer;
		};
		for (const table of this.tables) {
			// The repaint has dropped from the share book what the note held, records too; the
			// records it holds now are counted again, and the rows above them recounted below.
			const book = this.shares.get(table);
			if (book !== undefined && !gone) {
				const keepers = Array.from(book.tracks()).filter(keeps);
				book.update([], collectJournalEntries(this.app, keepers, this.names));
			}
			this.recountJournal(table, file.path, keeps);
		}
	}

	/**
	 * Recounts, in one table, every row the changed journal can change: the rows of the tracks
	 * that keep the note as their journal, and the rows that have such a track below them
	 * ([[nested-tracks]]).
	 *
	 * The records of the row are read again from the metadata cache — the headings and the boxes
	 * of two notes at most — and the notes the cells name are read as `paint` reads them. Lines
	 * move with every record written above them, so the whole row is repainted, not the day the
	 * change was in: the addresses in the cells have to follow.
	 *
	 * Below the row the same is done for the tracks that keep the journal: their records are
	 * read again, the records the cells showed of them — and of the changed note, whoever kept
	 * it — are dropped, and every other entry from below is read by its address.
	 */
	private recountJournal(
		table: HTMLElement,
		path: string,
		keeps: (trackPath: string) => boolean,
	): void {
		const book = this.shares.get(table);
		for (const row of rowsOfJournal(table, path, keeps)) {
			const trackPath = row.dataset.track ?? "";
			const records = journalEntries(this.app, trackPath, this.names);
			const below = descendantsOfRow(row);
			const keepers = below.filter(keeps);
			const recordsBelow = collectJournalEntries(this.app, keepers, this.names);

			for (const cell of cellsOfRow(row)) {
				const day = readCellRef(cell);
				if (day === null) continue;

				const entries = records.filter((record) => belongsTo(record, day));
				for (const id of entryIdsOf(cell)) {
					if (readEntryId(id).record !== null) continue;
					const note = entryAt(this.app, id, trackPath, this.names);
					if (note !== null && belongsTo(note, day)) entries.push(note);
				}

				const nested: Entry[] = [];
				for (const ref of nestedOf(cell)) {
					const address = readEntryId(ref.id);
					const reread = address.path === path || keepers.includes(ref.trackPath);
					if (address.record !== null && reread) continue;
					const entry = entryAt(this.app, ref.id, ref.trackPath, this.names);
					if (entry !== null) nested.push(entry);
				}
				paintCell(
					cell,
					entries.sort(byId),
					recountNested(day.date, below, nested, recordsBelow),
					book?.shareOf(trackPath, day.date) ?? null,
				);
			}
		}
	}

	/**
	 * Recounts, in every table on screen, the days the changed entries touch: the days whose
	 * cells show them and the days they claim now ([[entry]]). An entry closed elsewhere
	 * appears in the day of its closing, and the day it was made keeps it as a trace. The same
	 * days are recounted in the rows of the tracks above the entry's own, whose cells it closes
	 * too ([[nested-tracks]]).
	 *
	 * A day is counted, not guessed: the cell names the entries behind it, and each of them is
	 * read again from the metadata cache — a lookup in memory, no disk — save the changed ones,
	 * which are taken as given. So a day that holds two entries answers for both, and an entry
	 * that left the day leaves the rest of it standing. The work is bounded by the entries of
	 * the days touched, not by the size of the vault.
	 *
	 * A heatmap that fills its rows by their share counts the change in its share book first. A
	 * day closed or opened below such a row moves what is due on the days after it, so the row
	 * is recounted whole, every cell of it ([[rendering#Хитмап по доле|Хитмап по доле]]).
	 */
	private repaint(writes: readonly Write[]): void {
		const ids = writes.map((write) => write.id);
		const changed = writes.flatMap((write) => write.entries);

		for (const table of this.tables) {
			const shown: CellRef[] = [];
			for (const id of ids) {
				for (const cell of cellsShowing(table, id)) {
					const day = readCellRef(cell);
					if (day !== null) shown.push(day);
				}
			}

			// The rows with tracks below them are asked for only where an entry stands to be
			// placed: an event about a note that is no entry stops here.
			const above = changed.length === 0 ? [] : rowsWithDescendants(table);
			// The share book takes the change before any cell is painted from it.
			const book = this.shares.get(table);
			const counted = book?.update(ids, changed) ?? [];
			const painted = new Set<HTMLElement>();
			// A track under two parents stands in two rows, and both show the day.
			for (const day of touchedDays(shown, changed, above)) {
				for (const cell of cellsAt(table, day)) {
					this.paint(cell, day, ids, changed, book);
					painted.add(cell);
				}
			}

			// A day closed or opened below a row changes what is due on the days after it, so
			// a row counted by its share is recounted whole ([[rendering#Хитмап по доле|Хитмап
			// по доле]]).
			for (const row of counted) {
				for (const cell of cellsOfTrack(table, row)) {
					const day = readCellRef(cell);
					if (day !== null && !painted.has(cell)) this.paint(cell, day, ids, changed, book);
				}
			}
		}
	}

	/**
	 * Repaints one cell from the entries of its day: every entry the cell names is read again
	 * from the metadata cache, and the entries the caller knows better are taken as given — as
	 * the event brought them, or as a write has just left them. The entries below the track of
	 * the cell are counted the same way, each read as an entry of the track the cell names for
	 * it ([[nested-tracks]]). In a heatmap the share of the day is read off the share book of the
	 * table.
	 */
	private paint(
		cell: HTMLElement,
		day: CellRef,
		known: readonly string[],
		changed: readonly Entry[],
		book: ShareBook | undefined,
	): void {
		const rest: Entry[] = [];
		for (const id of entryIdsOf(cell)) {
			if (known.includes(id)) continue;
			const entry = entryAt(this.app, id, day.trackPath, this.names);
			if (entry !== null) rest.push(entry);
		}

		const restBelow: Entry[] = [];
		for (const ref of nestedOf(cell)) {
			if (known.includes(ref.id)) continue;
			const entry = entryAt(this.app, ref.id, ref.trackPath, this.names);
			if (entry !== null) restBelow.push(entry);
		}

		const below = descendantsOfRow(cell.parentElement);
		paintCell(
			cell,
			recountDay(day, rest, changed),
			recountNested(day.date, below, restBelow, changed),
			book?.shareOf(day.trackPath, day.date) ?? null,
		);
	}

	/**
	 * An entry as a write has just left it, as an entry of every track it belongs to.
	 *
	 * The metadata cache catches up a moment after the write, so the days are taken as the
	 * write answered them; the tracks and the mark, which the write does not touch, are read
	 * from the cache, where they have been all along — a draft closed by a click shows its mark
	 * at once. An entry the cache has not read yet is an entry of the track clicked, with no
	 * mark to show until it has.
	 */
	private afterWrite(id: string, trackPath: string, days: EntryDays | null): Entry[] {
		if (days === null) return [];

		const address = readEntryId(id);
		if (address.record !== null) {
			const known = entryAt(this.app, id, trackPath, this.names);
			const record = known?.record ?? {
				nth: address.record.nth,
				heading: address.record.date,
				line: 0,
			};
			return [{ path: address.path, trackPath, ...days, mark: known?.mark ?? null, record }];
		}

		const file = this.app.vault.getFileByPath(address.path);
		const known = file === null ? [] : toEntries(this.app, file, this.names);
		if (known.length === 0) {
			return [{ path: address.path, trackPath, ...days, mark: null, record: null }];
		}
		return known.map((entry) => ({ ...entry, ...days }));
	}

	/**
	 * Closes or opens one entry on the day of the list it was pressed in — the list a day opens
	 * on hover ([[expectation]] §8).
	 *
	 * The days it touches are repainted at once, with the entry taken as the write left it: the
	 * file is written, but the metadata cache catches up a moment later, and reading it here
	 * would answer with the state before the write. The answer says whether the file took the
	 * change, so the box of the list can follow it.
	 */
	private async toggleEntry(entry: Entry, done: boolean, date: string): Promise<boolean> {
		const id = entryId(entry);
		let days: EntryDays | null;
		try {
			days = await setEntryDone(this.app, id, done, date, this.names);
		} catch (error) {
			new Notice(`Process Tracker: ${message(error)}`);
			return false;
		}

		this.repaint([{ id, entries: this.afterWrite(id, entry.trackPath, days) }]);
		return true;
	}

	/**
	 * Makes the daily note of a day, asked for by a click on its caption ([[daily-notes]]).
	 *
	 * The place is asked again here, not taken from the render: the settings or the folder may
	 * have changed since the table was drawn. The reader is asked first, with the path shown —
	 * a click on a number is easy to make by accident, and the daily note is a note of their own.
	 * A daily note that has appeared at that path in the meantime is opened without the question.
	 * The caption becomes a link at once: the table knows the path, and a render would draw it
	 * the same way. The daily note opens in a new tab, as a note made by a click on a cell does:
	 * the table the reader clicked in stays where it was.
	 */
	private async newDailyNote(caption: HTMLElement, date: string, dir: string | null): Promise<void> {
		try {
			const place = dailyNotePlace(this.app, dir);
			if (place === null) throw new Error("the daily notes are off, or their folder is gone");

			const path = dailyNotePathOf(place, date);
			if (this.app.vault.getFileByPath(path) === null) {
				if (!(await confirmDailyNote(this.app, path))) return;
			}

			const file = await createDailyNote(this.app, place, date);
			dressDayCaption(caption, file.path);
			await this.app.workspace.getLeaf("tab").openFile(file);
		} catch (error) {
			new Notice(`Process Tracker: ${message(error)}`);
		}
	}

	/**
	 * Keeps the width the first column was dragged to in the code block of its table, or takes
	 * the line out after a double click ([[rendering]]). Answers whether the note took it: where
	 * it could not, the column stays as dragged until the block is drawn again, and nothing is
	 * said — a failure to write is the only thing worth a `Notice`.
	 */
	private async keepWidth(
		context: MarkdownPostProcessorContext,
		element: HTMLElement,
		source: string,
		width: number | null,
	): Promise<boolean> {
		try {
			return await writeWidth(this.app, context, element, source, width);
		} catch (error) {
			new Notice(`Process Tracker: ${message(error)}`);
			return false;
		}
	}

	/**
	 * Opens one entry in a new tab, as a click on a cell of one entry does: a note as it is, a
	 * record as its journal scrolled to the heading. The line is asked of the metadata cache at
	 * the moment of the click; a record the cache has not read yet opens its journal at the top.
	 */
	private async openEntry(id: string, trackPath: string): Promise<void> {
		const path = readEntryId(id).path;
		const file = this.app.vault.getFileByPath(path);
		if (file === null) {
			new Notice(`Process Tracker: the entry note "${path}" is gone`);
			return;
		}

		const line = entryAt(this.app, id, trackPath, this.names)?.record?.line;
		const state = line === undefined ? undefined : { eState: { line } };
		await this.app.workspace.getLeaf("tab").openFile(file, state);
	}

	/**
	 * Performs what a click asks for ([[expectation]] §8) and repaints the days that changed:
	 * the cell clicked, and the other day of an entry closed or opened there. Only those: a
	 * table redrawn on every click would lose its scroll position, and noticing changes made
	 * elsewhere in the vault is the business of the subscription to `metadataCache`.
	 *
	 * `asked` is the action of the click — the entry, or its status — as the settings give it
	 * to the gesture, or the deletion Option asks for; a cell of a table and a box of a
	 * checklist both come here. A deleted entry leaves its days at once: the cells that showed
	 * it are recounted without it, before the vault reports the change.
	 */
	private async runCellAction(
		target: CellTarget,
		asked: CellGesture,
		blockMode: EntriesMode | null,
	): Promise<void> {
		const action = cellAction(target.state, target.entryIds.length, asked);
		if (action.kind === "nothing") return;

		try {
			if (action.kind === "create") {
				await this.createFor(target, action.done, blockMode);
				return;
			}

			if (action.kind === "toggleDay") {
				await this.toggleDay(target, action.done);
				return;
			}

			const id = this.liveEntryId(target);
			if (id === null) {
				throw new Error(`the entry of ${target.date} is no longer where the table left it`);
			}

			if (action.kind === "toggle") {
				const days = await setEntryDone(this.app, id, action.done, target.date, this.names);
				this.repaint([{ id, entries: this.afterWrite(id, target.trackPath, days) }]);
				return;
			}
			if (action.kind === "delete") {
				const ask = (question: string): Promise<boolean> => confirmDeletion(this.app, question);
				if (await deleteEntry(this.app, id, target.trackPath, ask, parseYaml, this.names)) {
					this.repaint([{ id, entries: [] }]);
				}
				return;
			}
			await this.openEntry(id, target.trackPath);
		} catch (error) {
			new Notice(`Process Tracker: ${message(error)}`);
		}
	}

	/**
	 * Makes the entry of an empty day — a note, or a record in the journal of the track — by
	 * the mode of the track: its card first, then the code block, then the settings
	 * ([[entry#Журнал трека|entry]]). The card is read at the click, not at the render, so a
	 * mode just changed in it counts at once.
	 */
	private async createFor(
		target: CellTarget,
		done: boolean,
		blockMode: EntriesMode | null,
	): Promise<void> {
		const card = this.app.vault.getFileByPath(target.trackPath);
		const cardMode = card === null ? null : toTrackCard(this.app, card, this.names).entries;
		const mode = resolveEntriesMode(cardMode, blockMode, this.settings.entries);

		if (mode === "journal") {
			const record = await createRecord(
				this.app,
				target.trackPath,
				target.date,
				done,
				fillDayTemplate,
				this.names,
			);
			this.repaint([{ id: entryId(record), entries: [record] }]);
			return;
		}

		const file = await createEntry(
			this.app,
			target.trackPath,
			target.date,
			done,
			this.settings.entryFolder,
			this.names,
		);
		// Made on the day of the cell, and closed on it when the click asked for that.
		const made: Entry = {
			path: file.path,
			trackPath: target.trackPath,
			created: target.date,
			closed: done ? target.date : null,
			mark: null,
			record: null,
		};
		this.repaint([{ id: file.path, entries: [made] }]);
	}

	/**
	 * Closes or opens every entry the day counts, at once ([[expectation]] §8). An entry that
	 * only left a trace here, closed on another day, is not among them.
	 *
	 * A note that will not take the change does not stop the others, and it does not pass in
	 * silence either: the count and the first reason go into a `Notice`. The days are repainted
	 * from the writes that went through; the notes that refused are read from the vault as they
	 * are, unchanged.
	 */
	private async toggleDay(target: CellTarget, done: boolean): Promise<void> {
		const writes: Write[] = [];
		const refused: string[] = [];
		for (const id of target.entryIds) {
			try {
				const days = await setEntryDone(this.app, id, done, target.date, this.names);
				writes.push({ id, entries: this.afterWrite(id, target.trackPath, days) });
			} catch (error) {
				refused.push(message(error));
			}
		}

		this.repaint(writes);
		if (refused.length === 0) return;
		throw new Error(
			`${refused.length} of ${target.entryIds.length} entries of ${target.date} ` +
				`did not take the change: ${refused[0]}`,
		);
	}

	/**
	 * The address of the one entry behind a cell — asked for only where the cell holds one.
	 *
	 * The path written into the cell can go stale between renders — Templater moves a new
	 * note while it renders it — so a path that leads nowhere is answered by looking the day
	 * up in the vault again, not by opening a link, which would quietly create an empty note
	 * at the old address. A day that has meanwhile grown a second entry is not chosen from:
	 * the click reports that the day moved on, and the next render draws it as it is.
	 *
	 * A record is taken as the cell names it: its address holds no line to go stale, and the
	 * write finds it again in the text of the journal.
	 */
	private liveEntryId(target: CellTarget): string | null {
		const written = target.entryIds[0];
		if (written !== undefined) {
			const address = readEntryId(written);
			if (address.record !== null) return written;
			if (this.app.vault.getFileByPath(address.path) !== null) return written;
		}

		const index = buildEntryIndex(collectEntries(this.app, this.names));
		const day = countedEntries(findEntries(index, target.trackPath, target.date), target.date);
		return day.length === 1 ? entryId(day[0]) : null;
	}
}

/**
 * The rows of a table as one string, to tell whether two drawings show the same tracks — and,
 * in a tree of subtracks, the same tracks under the same parents.
 */
function rowKey(rows: BlockRows): string {
	const keys = rows.outline?.map((row) => row.key) ?? rows.tracks.map((track) => track.path);
	// A key of the tree joins its paths with one line break; two never stand inside one.
	return keys.join("\n\n");
}

/**
 * The rows of a block together with every track below them, in the order of the block's `sort`
 * — the tracks a table of subtracks can show as rows ([[nested-tracks]]).
 */
function withSubtracks(rows: TrackCard[], tagged: TrackCard[], tree: TrackTree): TrackCard[] {
	const wanted = new Set(rows.map((track) => track.path));
	for (const row of rows) {
		for (const below of descendantsOf(tree, row.path)) wanted.add(below);
	}
	return tagged.filter((track) => wanted.has(track.path));
}

/**
 * The tracks below each of these that has any ([[nested-tracks]]): its children, their children
 * and so on, whether the block shows them as rows or not. Their entries count in its cells.
 */
function descendantsByTrack(tree: TrackTree, tracks: TrackCard[]): Map<string, string[]> {
	const descendants = new Map<string, string[]>();
	if (tree.children.size === 0) return descendants;
	for (const track of tracks) {
		const below = descendantsOf(tree, track.path);
		if (below.length > 0) descendants.set(track.path, below);
	}
	return descendants;
}

function message(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
