// Unit tests for the rows of a table with subtracks: what stands under what, and what is in sight.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { limitDepth, outlineRows, visibleRows } from "../src/tracks/outline.ts";
import type { OutlineRow } from "../src/tracks/outline.ts";
import { buildTrackTree } from "../src/tracks/tree.ts";
import type { TrackLinks } from "../src/tracks/tree.ts";

function track(path: string, ...parents: string[]): TrackLinks {
	return { path, parents };
}

/** Home → harmony → two tasks; Home → purchases. In the order a table sorts them, by name. */
const HOME = buildTrackTree([
	track("bedding.md", "harmony.md"),
	track("dusting.md", "harmony.md"),
	track("harmony.md", "home.md"),
	track("home.md"),
	track("purchases.md", "home.md"),
]);

/** The rows as `depth path`, with a `+` on a row that has rows under it. */
function shape(rows: OutlineRow[]): string[] {
	return rows.map((row) => `${row.depth} ${row.path}${row.folds ? " +" : ""}`);
}

describe("outlineRows", () => {
	it("leaves tracks with nothing between them at the top level, in their order", () => {
		const tree = buildTrackTree([track("a.md"), track("b.md")]);
		assert.deepEqual(shape(outlineRows(tree, ["a.md", "b.md"])), ["0 a.md", "0 b.md"]);
	});

	it("puts every subtrack under its parent and only there", () => {
		const rows = ["bedding.md", "dusting.md", "harmony.md", "home.md", "purchases.md"];
		assert.deepEqual(shape(outlineRows(HOME, rows)), [
			"0 home.md +",
			"1 harmony.md +",
			"2 bedding.md",
			"2 dusting.md",
			"1 purchases.md",
		]);
	});

	it("unfolds a row whose subtracks the filter of the block did not choose", () => {
		assert.deepEqual(shape(outlineRows(HOME, ["home.md"])), [
			"0 home.md +",
			"1 harmony.md +",
			"2 bedding.md",
			"2 dusting.md",
			"1 purchases.md",
		]);
	});

	it("keeps a track at the top level when its parent is not in the table", () => {
		assert.deepEqual(shape(outlineRows(HOME, ["harmony.md", "purchases.md"])), [
			"0 harmony.md +",
			"1 bedding.md",
			"1 dusting.md",
			"0 purchases.md",
		]);
	});

	it("takes a row out of the top level when a row further up holds it", () => {
		assert.deepEqual(shape(outlineRows(HOME, ["dusting.md", "home.md"])), [
			"0 home.md +",
			"1 harmony.md +",
			"2 bedding.md",
			"2 dusting.md",
			"1 purchases.md",
		]);
	});

	it("puts a track with two parents under each of them", () => {
		const tree = buildTrackTree([
			track("a.md"),
			track("b.md"),
			track("shared.md", "a.md", "b.md"),
		]);
		assert.deepEqual(shape(outlineRows(tree, ["a.md", "b.md", "shared.md"])), [
			"0 a.md +",
			"1 shared.md",
			"0 b.md +",
			"1 shared.md",
		]);
	});

	it("cuts a circle where it comes back, the first of it at the top", () => {
		const tree = buildTrackTree([track("a.md", "b.md"), track("b.md", "a.md")]);
		assert.deepEqual(shape(outlineRows(tree, ["a.md", "b.md"])), ["0 a.md +", "1 b.md"]);
	});

	it("keeps what hangs off a circle", () => {
		const tree = buildTrackTree([
			track("a.md", "b.md"),
			track("b.md", "a.md"),
			track("c.md", "b.md"),
		]);
		assert.deepEqual(shape(outlineRows(tree, ["a.md", "b.md", "c.md"])), [
			"0 a.md +",
			"1 b.md +",
			"2 c.md",
		]);
	});

	it("lifts the subtracks of a hidden track under the nearest one in sight", () => {
		const shown = (path: string): boolean => path !== "harmony.md";
		assert.deepEqual(shape(outlineRows(HOME, ["home.md"], shown)), [
			"0 home.md +",
			"1 bedding.md",
			"1 dusting.md",
			"1 purchases.md",
		]);
	});

	it("brings a row to the top level when the row above it is hidden", () => {
		const shown = (path: string): boolean => path !== "home.md";
		assert.deepEqual(shape(outlineRows(HOME, ["home.md", "harmony.md"], shown)), [
			"0 harmony.md +",
			"1 bedding.md",
			"1 dusting.md",
		]);
	});

	it("shows nothing of a subtrack no row in sight holds", () => {
		const shown = (path: string): boolean => path !== "home.md";
		assert.deepEqual(outlineRows(HOME, ["home.md"], shown), []);
	});

	it("names a row by the tracks from the top level down to it", () => {
		const rows = outlineRows(HOME, ["home.md"]);
		assert.deepEqual(
			rows.map((row) => row.key),
			[
				"home.md",
				"home.md\nharmony.md",
				"home.md\nharmony.md\nbedding.md",
				"home.md\nharmony.md\ndusting.md",
				"home.md\npurchases.md",
			],
		);
	});
});

describe("visibleRows", () => {
	const rows = outlineRows(HOME, ["home.md"]);

	it("shows the top level alone while nothing is unfolded", () => {
		assert.deepEqual(visibleRows(rows, new Set()), [true, false, false, false, false]);
	});

	it("shows the subtracks of an unfolded row, and not theirs", () => {
		assert.deepEqual(visibleRows(rows, new Set(["home.md"])), [true, true, false, false, true]);
	});

	it("shows a row only when every row above it is unfolded", () => {
		assert.deepEqual(visibleRows(rows, new Set(["home.md\nharmony.md"])), [
			true,
			false,
			false,
			false,
			false,
		]);
		assert.deepEqual(visibleRows(rows, new Set(["home.md", "home.md\nharmony.md"])), [
			true,
			true,
			true,
			true,
			true,
		]);
	});
});

describe("limitDepth", () => {
	const ALL = ["bedding.md", "dusting.md", "harmony.md", "home.md", "purchases.md"];

	it("keeps the rows of the first levels and takes the triangle off the last of them", () => {
		assert.deepEqual(shape(limitDepth(outlineRows(HOME, ALL), 2)), [
			"0 home.md +",
			"1 harmony.md",
			"1 purchases.md",
		]);
	});

	it("keeps the top level alone at a depth of 1", () => {
		assert.deepEqual(shape(limitDepth(outlineRows(HOME, ALL), 1)), ["0 home.md"]);
	});

	it("leaves the rows as they are when the depth is open or deeper than the tree", () => {
		const rows = outlineRows(HOME, ALL);
		assert.deepEqual(limitDepth(rows, null), rows);
		assert.deepEqual(limitDepth(rows, 3), rows);
		assert.deepEqual(limitDepth(rows, 10), rows);
	});

	it("counts the levels of the rows: a subtrack lifted over a hidden one stands a level up", () => {
		const shown = (path: string) => path !== "harmony.md";
		assert.deepEqual(shape(limitDepth(outlineRows(HOME, ALL, shown), 2)), [
			"0 home.md +",
			"1 bedding.md",
			"1 dusting.md",
			"1 purchases.md",
		]);
	});

	it("keeps the keys the memory of what is unfolded knows the rows by", () => {
		const keys = limitDepth(outlineRows(HOME, ALL), 2).map((row) => row.key);
		assert.deepEqual(keys, ["home.md", "home.md\nharmony.md", "home.md\npurchases.md"]);
	});
});
