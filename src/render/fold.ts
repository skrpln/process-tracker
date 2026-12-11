// Process Tracker — folding the rows of subtracks, and remembering what is unfolded
// ([[nested-tracks]]).

import { MarkdownRenderChild, requireApiVersion } from "obsidian";
import type { App } from "obsidian";
import { foldKeyOf, foldRows } from "./table.ts";

/**
 * Where the unfolded rows are kept: one entry of the local storage of the vault, as Obsidian
 * keeps its folded headings — on this device, out of the notes.
 */
const STORAGE_KEY = "process-tracker-unfolded";

/** What the storage holds: note path -> the keys of the rows unfolded in its tables. */
type Unfolded = Record<string, string[]>;

/**
 * What is unfolded in the tables of subtracks, note by note ([[nested-tracks]]).
 *
 * A row is named by the tracks from the top level down to it, so the tables of one note share
 * what is unfolded, and a table drawn again — the note opened again, its mode switched, its
 * block edited — opens as the reader left it. Nothing is written into the note: unfolding a row
 * is not an edit, and another device keeps its own.
 *
 * Obsidian has kept data of this kind for a plugin since 1.8.7. In an older one nothing is
 * remembered, and every table opens folded.
 */
export class FoldMemory {
	constructor(private readonly app: App) {}

	/** The rows unfolded in the tables of a note. */
	unfoldedIn(notePath: string): Set<string> {
		return new Set(this.read()[notePath] ?? []);
	}

	/**
	 * Keeps what is unfolded in the tables of a note. Notes no longer in the vault are dropped
	 * on the way, so the entry does not grow with every note that ever held a table.
	 */
	remember(notePath: string, unfolded: ReadonlySet<string>): void {
		// The call stands inside the version check, not after an early return: the linter of
		// the community directory accepts a newer API only in this form ([[build-and-tests]]).
		if (requireApiVersion("1.8.7")) {
			const all = this.read();
			if (unfolded.size === 0) delete all[notePath];
			else all[notePath] = Array.from(unfolded);
			for (const path of Object.keys(all)) {
				if (this.app.vault.getAbstractFileByPath(path) === null) delete all[path];
			}
			this.app.saveLocalStorage(STORAGE_KEY, Object.keys(all).length === 0 ? null : all);
		}
	}

	/** The storage as it was left; anything unreadable counts as nothing unfolded. */
	private read(): Unfolded {
		// Inside the version check for the same reason as in `remember`.
		const kept: unknown = requireApiVersion("1.8.7")
			? this.app.loadLocalStorage(STORAGE_KEY)
			: null;
		if (kept === null || typeof kept !== "object" || Array.isArray(kept)) return {};

		const unfolded: Unfolded = {};
		for (const [path, keys] of Object.entries(kept as Record<string, unknown>)) {
			if (!Array.isArray(keys)) continue;
			unfolded[path] = keys.filter((key): key is string => typeof key === "string");
		}
		return unfolded;
	}
}

/**
 * Folds and unfolds the rows of one table by their triangles ([[nested-tracks]]). One listener
 * for the whole table, as for its cells; the row a click unfolds is read back from the
 * attributes the renderer wrote. The table is not drawn again: the rows are there, and only
 * which of them are hidden changes. The rows that appear are measured by the render child,
 * which watches the size of both halves.
 */
export class FoldChild extends MarkdownRenderChild {
	constructor(
		containerEl: HTMLElement,
		/** Both tables of the tracker: the triangles stand in one, the rows fold in both. */
		private readonly frame: HTMLElement,
		/** The rows unfolded now; the child changes it and hands it to `remember`. */
		private readonly unfolded: Set<string>,
		private readonly remember: (unfolded: ReadonlySet<string>) => void,
	) {
		super(containerEl);
	}

	onload(): void {
		this.registerDomEvent(this.frame, "click", (event: MouseEvent) => {
			const key = foldKeyOf(event.target);
			if (key === null) return;

			// A click in a rendered block of a note belongs to the block: the note must not
			// take it for a click into its text.
			event.preventDefault();
			if (!this.unfolded.delete(key)) this.unfolded.add(key);
			foldRows(this.frame, this.unfolded);
			this.remember(this.unfolded);
		});
	}
}
