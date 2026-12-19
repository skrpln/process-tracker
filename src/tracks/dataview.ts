// Process Tracker — the Dataview adapter behind the `track` parameter and the periods of
// `show: due` and of the heatmap share. The only module that talks to the Dataview plugin;
// logic lives in tracks/query.ts, tracks/due.ts and tracks/share.ts ([[track-selection]]).

import type { App } from "obsidian";
import type { TrackCard } from "../model/types.ts";
import { isDue, toPeriod } from "./due.ts";
import type { ClosedDays, Period } from "./due.ts";
import { splitTrackQuery } from "./query.ts";

/** Result of `DataviewApi.evaluate`: a success carries a value, a failure an error. */
interface EvaluationResult {
	successful: boolean;
	value?: unknown;
	error?: unknown;
}

/**
 * The slice of the Dataview API the plugin uses. Dataview ships its types in a
 * separate package; declaring the few members we call keeps the plugin free of
 * a build dependency on it.
 */
interface DataviewApi {
	pages(source: string, originFile?: string): Iterable<unknown>;
	page(path: string, originFile?: string): unknown;
	evaluate(expression: string, context: unknown, originFile?: string): EvaluationResult;
	/** A text as a Luxon duration — `dur` of the query language; `null` when it is none. */
	duration?(text: string): unknown;
	value?: { isTruthy(value: unknown): boolean };
	/** `false` until Dataview has read every note; until then `pages` leaves the rest out. */
	index?: { initialized?: boolean };
}

interface AppWithPlugins extends App {
	plugins?: {
		plugins?: Record<string, { api?: unknown } | undefined>;
		enabledPlugins?: Set<string>;
	};
}

/**
 * Where Dataview stands: `ready` answers queries in full, `indexing` is on but answers with
 * whatever it has read so far — or not at all, while the plugin is still loading — and
 * `absent` is not on and never will be in this session.
 */
export type DataviewState = "ready" | "indexing" | "absent";

/**
 * Asked before a `track` filter is applied ([[track-selection]]). A filter applied while
 * Dataview is indexing comes back empty — its pages are left out of `pages` until they are
 * read — and that answer must not be taken for the truth.
 */
export function dataviewState(app: App): DataviewState {
	const api = getDataviewApi(app);
	if (api !== null) return api.index?.initialized === false ? "indexing" : "ready";
	return (app as AppWithPlugins).plugins?.enabledPlugins?.has("dataview") === true
		? "indexing"
		: "absent";
}

/** The Dataview API, or `null` when the plugin is missing, disabled or still loading. */
export function getDataviewApi(app: App): DataviewApi | null {
	const api = (app as AppWithPlugins).plugins?.plugins?.dataview?.api;
	if (api === null || typeof api !== "object") return null;
	const candidate = api as Partial<DataviewApi>;
	if (typeof candidate.pages !== "function") return null;
	if (typeof candidate.page !== "function") return null;
	if (typeof candidate.evaluate !== "function") return null;
	return candidate as DataviewApi;
}

/**
 * Narrows the rows by the `track` filter of the code block.
 *
 * The cards arrive already filtered by the plugin tag, so the source expression is
 * asked of the index and the condition is evaluated only on what is left — a handful
 * of pages instead of the whole vault. A filter that cannot be read never empties the
 * table: the rows stay, and the reason shows up in `warnings`.
 */
export function applyTrackFilter(
	app: App,
	tracks: TrackCard[],
	track: string | null,
	originFile: string,
	warnings: string[],
): TrackCard[] {
	if (track === null) return tracks;

	const query = splitTrackQuery(track);
	if (query.source === null && query.condition === null) {
		warnings.push(`"track: ${track}" names nothing to filter by, it is ignored.`);
		return tracks;
	}

	const api = getDataviewApi(app);
	if (api === null) {
		warnings.push('Dataview is not available, so "track" is ignored: every track card is shown.');
		return tracks;
	}

	let rows = tracks;
	if (query.source !== null) {
		const paths = queryPaths(api, query.source, originFile, warnings);
		if (paths !== null) rows = rows.filter((card) => paths.has(card.path));
	}
	if (query.condition !== null) {
		rows = filterByCondition(api, rows, query.condition, originFile, warnings);
	}
	return rows;
}

/** Paths Dataview answers with, or `null` when the source expression is unreadable. */
function queryPaths(
	api: DataviewApi,
	source: string,
	originFile: string,
	warnings: string[],
): Set<string> | null {
	try {
		const paths = new Set<string>();
		for (const page of api.pages(source, originFile)) {
			const path = pagePath(page);
			if (path !== null) paths.add(path);
		}
		return paths;
	} catch (error) {
		warnings.push(`Dataview could not read "${source}": ${describe(error)}. It is ignored.`);
		return null;
	}
}

/**
 * Keeps the cards whose page satisfies the condition. A card whose page Dataview
 * has not indexed drops out. A condition that fails on every single card is a broken
 * condition, not an empty result: the rows come back untouched, with a warning.
 */
function filterByCondition(
	api: DataviewApi,
	tracks: TrackCard[],
	condition: string,
	originFile: string,
	warnings: string[],
): TrackCard[] {
	// What Dataview said on each card it could not read the condition on.
	const errors: string[] = [];

	const rows = tracks.filter((card) => {
		const page = api.page(card.path, originFile);
		if (page === undefined || page === null) return false;

		const result = api.evaluate(condition, page, originFile);
		if (result.successful) return isTruthy(api, result.value);

		errors.push(describe(result.error));
		return false;
	});

	const [firstError] = errors;
	if (firstError === undefined) return rows;
	if (errors.length === tracks.length) {
		warnings.push(`Dataview could not read "${condition}": ${firstError}. It is ignored.`);
		return tracks;
	}
	warnings.push(`"${condition}" could not be read on every card: ${firstError}.`);
	return rows;
}

/**
 * The period a track card names, or `null` when the value is none
 * ([[track-selection#Регулярность|Регулярность]]).
 *
 * The text is read by Dataview itself — `duration` is `dur` of its query language — so the
 * plugin understands exactly the forms Dataview does: `3 days`, `2w`, `6 mo`, `1 month 2 weeks`.
 * Only a text is asked about: Dataview answers anything else with an exception, and a bare
 * number has no unit to be a period of. What Dataview read is then held to whole days
 * (`toPeriod`), so `3 hours` is turned down here, not there.
 */
export function readPeriod(api: DataviewApi, value: unknown): Period | null {
	if (typeof value !== "string" || typeof api.duration !== "function") return null;
	try {
		const duration = api.duration(value);
		if (duration === null || typeof duration !== "object") return null;
		return toPeriod(duration);
	} catch {
		return null;
	}
}

/**
 * Narrows the rows to the regular tracks whose day has come — `show: due`
 * ([[track-selection#Регулярность|Регулярность]]).
 *
 * The period of a track is the `recurrence` property of its card, under the name the settings
 * give it. A track that names no period, or one that cannot be read, is left out and nothing
 * is said — as with the colour of a card: a card lives a life of its own, and a table set over
 * every track would list under itself all the tracks that were never meant to be regular.
 * Without Dataview no period can be read at all; that is said, and every row stays, as with a
 * `track` it cannot be asked.
 */
export function applyDueFilter(
	app: App,
	tracks: TrackCard[],
	property: string,
	days: ClosedDays,
	today: string,
	warnings: string[],
): TrackCard[] {
	const api = getDataviewApi(app);
	if (api === null || typeof api.duration !== "function") {
		warnings.push('Dataview is not available, so "show: due" is ignored: every track is shown.');
		return tracks;
	}

	return tracks.filter((card) => {
		const period = readPeriod(api, card.frontmatter[property]);
		return period !== null && isDue(card.path, period, days, today);
	});
}

function pagePath(page: unknown): string | null {
	if (page === null || typeof page !== "object") return null;
	const file = (page as { file?: unknown }).file;
	if (file === null || typeof file !== "object") return null;
	const path = (file as { path?: unknown }).path;
	return typeof path === "string" ? path : null;
}

/**
 * Truthiness the way Dataview means it — an empty string, an empty list and a zero
 * are all false. Its own helper decides whenever the API exposes one.
 */
function isTruthy(api: DataviewApi, value: unknown): boolean {
	if (typeof api.value?.isTruthy === "function") return api.value.isTruthy(value);
	if (Array.isArray(value)) return value.length > 0;
	return Boolean(value);
}

function describe(error: unknown): string {
	if (error instanceof Error) return error.message;
	if (typeof error === "string") return error;
	return String(error);
}
