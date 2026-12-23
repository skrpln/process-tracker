// Process Tracker — the rows of a table with subtracks: what stands under what ([[nested-tracks]]).
// Pure module: no Obsidian API, covered by test/outline.test.ts.

import { childrenOf, descendantsOf } from "./tree.ts";
import type { TrackTree } from "./tree.ts";

/** One row of a table whose tracks are laid out as a tree ([[expectation]] §12). */
export interface OutlineRow {
	/** The track of the row. */
	path: string;
	/** How far in the row stands: 0 at the top level, 1 under a row of it, and so on. */
	depth: number;
	/**
	 * The row as the memory of what is unfolded names it: the tracks from the top level down to
	 * this one, one path per line. A track under two parents stands in two rows, and the two
	 * fold apart.
	 */
	key: string;
	/** Whether rows stand under this one: whether it has a triangle to unfold them by. */
	folds: boolean;
}

/** How the paths of a row are joined into its key; a vault path holds no newline. */
const KEY_SEPARATOR = "\n";

/** Every track is in sight until the block hides some. */
const EVERY_TRACK = (): boolean => true;

/**
 * Lays the rows of a block out as a tree, in the order they are drawn: each row, then
 * everything under it.
 *
 * `rows` are the tracks the filter of the block chose, in the order of its `sort`; `shown`
 * answers which tracks `show: due` keeps. Under a row stand its subtracks — every track whose
 * card links to it, whether the filter chose it or not. A track the filter chose stands at the
 * top level only when no row in sight holds it; otherwise it stands under its parent and only
 * there ([[expectation]] §12).
 *
 * A subtrack out of sight does not take its own subtracks with it: the ones in sight are lifted
 * under the nearest track above them that is. A subtrack with no row in sight above it is not
 * drawn at all — the filter of the block never chose it.
 *
 * Links that run in a circle are cut where they come back: of two rows that hold each other,
 * the one first in order goes to the top level and the other under it.
 */
export function outlineRows(
	tree: TrackTree,
	rows: readonly string[],
	shown: (path: string) => boolean = EVERY_TRACK,
): OutlineRow[] {
	const inSight = rows.filter(shown);
	const held = new Set<string>();
	for (const row of inSight) {
		for (const below of descendantsOf(tree, row)) if (shown(below)) held.add(below);
	}

	// A row no other row holds is a root. Rows that only hold each other — a circle — are
	// left with none, so the first of them not reached from a root becomes one.
	const top: string[] = [];
	const reached = new Set<string>();
	const root = (path: string): void => {
		top.push(path);
		reached.add(path);
		for (const below of descendantsOf(tree, path)) reached.add(below);
	};
	for (const row of inSight) if (!held.has(row)) root(row);
	for (const row of inSight) if (!reached.has(row)) root(row);
	top.sort((left, right) => inSight.indexOf(left) - inSight.indexOf(right));

	const laid: OutlineRow[] = [];
	const lay = (path: string, above: readonly string[]): void => {
		const chain = [...above, path];
		const under = subtracksInSight(tree, path, new Set(chain), shown);
		laid.push({
			path,
			depth: above.length,
			key: chain.join(KEY_SEPARATOR),
			folds: under.length > 0,
		});
		for (const child of under) lay(child, chain);
	};
	for (const path of top) lay(path, []);
	return laid;
}

/**
 * The tracks that stand right under a row: its children in sight, and in place of a child out
 * of sight — its own subtracks in sight, found the same way. A track of the chain above the row
 * is not entered again: that is where a circle comes back.
 */
function subtracksInSight(
	tree: TrackTree,
	path: string,
	chain: ReadonlySet<string>,
	shown: (path: string) => boolean,
): string[] {
	const found = new Set<string>();
	const walk = (from: string, passed: ReadonlySet<string>): void => {
		for (const child of childrenOf(tree, from)) {
			if (chain.has(child) || passed.has(child)) continue;
			if (shown(child)) found.add(child);
			else walk(child, new Set([...passed, child]));
		}
	};
	walk(path, new Set());
	return Array.from(found).sort(
		(left, right) => (tree.order.get(left) ?? 0) - (tree.order.get(right) ?? 0),
	);
}

/**
 * The rows of the first `depth` levels ([[expectation]] §12): the rows deeper are not drawn, and
 * a row of the last level drawn has no triangle — nothing under it would unfold. Only the rows
 * are cut: the tracks below them stay in the tree and count in the cells of their rows. `null`
 * — every level.
 *
 * The level is that of the row as laid: a subtrack lifted over one out of sight stands a level
 * up, and is counted there.
 */
export function limitDepth(rows: readonly OutlineRow[], depth: number | null): OutlineRow[] {
	if (depth === null) return [...rows];
	return rows
		.filter((row) => row.depth < depth)
		.map((row) => (row.folds && row.depth === depth - 1 ? { ...row, folds: false } : row));
}

/**
 * Which rows are in sight, row for row: a row of the top level always, any other one when
 * every row above it is unfolded. `unfolded` holds the keys of the unfolded rows.
 *
 * The rows come as `outlineRows` lays them — each one right after the rows above it — so the
 * answer is read off in one pass, by the row last met on each level.
 */
export function visibleRows(
	rows: readonly Pick<OutlineRow, "depth" | "key">[],
	unfolded: ReadonlySet<string>,
): boolean[] {
	// open[d]: the last row met on level d is in sight and unfolded, so the rows under it are too.
	const open: boolean[] = [];
	return rows.map((row) => {
		const visible = row.depth === 0 || open[row.depth - 1] === true;
		open[row.depth] = visible && unfolded.has(row.key);
		return visible;
	});
}
