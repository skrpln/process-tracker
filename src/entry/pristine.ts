// Process Tracker — whether an entry still is what its template made of it.
// Pure module: no Obsidian API, covered by test/pristine.test.ts ([[entry#Удаление|entry]]).

import { readRecords, scanOutline } from "./journal.ts";

/** A note split into its properties and its text: `null` properties — they do not parse. */
export interface NoteParts {
	frontmatter: Record<string, unknown> | null;
	body: string;
}

/**
 * A command of Templater, `<% %>`, or a placeholder of a daily note, `{{date}}`, with the blank
 * space around it. What it turned into is not known: the time, a moved file, nothing at all.
 */
const COMMAND = /\s*(?:<%[\s\S]*?%>|\{\{[\s\S]*?\}\})\s*/;

/** The box line the plugin writes under the heading of a record. */
const RECORD_BOX = /^- \[.\] done$/;

/**
 * Whether a text is what the template would make of it: the same text, where each command of
 * the template may have become any text at all. Blank space at the ends of the lines and of the
 * whole is not counted.
 *
 * The parts between the commands are found in order, each one as early as it stands: with
 * wildcards alone that is enough to answer, and no pattern has to be tried and taken back.
 */
export function fitsTemplate(text: string, template: string): boolean {
	const parts = tidy(template).split(COMMAND);
	const tidied = tidy(text);
	if (parts.length === 1) return tidied === parts[0];

	const first = parts[0];
	const last = parts[parts.length - 1];
	if (!tidied.startsWith(first)) return false;

	let at = first.length;
	for (const part of parts.slice(1, -1)) {
		const found = tidied.indexOf(part, at);
		if (found === -1) return false;
		at = found + part.length;
	}
	return tidied.length - last.length >= at && tidied.endsWith(last);
}

/**
 * Whether an entry note holds nothing but what its template gave it ([[expectation]] §8).
 *
 * The properties of the plugin — `own` — are not counted: the box and the days are what a click
 * writes, not what the reader does. Every other property must stand in the template with the
 * same value, or with a command there. A property the reader added — a `mark` among them — is
 * something written; one the reader took away is not.
 *
 * Values are compared, not lines: a click on the box makes Obsidian write the properties
 * again in its own way. Properties that do not parse cannot be compared, so the note counts as
 * written in; a track card with no template gives an empty one.
 */
export function pristineNote(
	note: NoteParts,
	template: NoteParts | null,
	own: readonly string[],
): boolean {
	const given = template ?? { frontmatter: {}, body: "" };
	if (note.frontmatter === null || given.frontmatter === null) return false;

	for (const [key, value] of Object.entries(note.frontmatter)) {
		if (own.includes(key)) continue;
		if (!(key in given.frontmatter)) return false;
		if (!fitsTemplate(valueText(value), valueText(given.frontmatter[key]))) return false;
	}
	return fitsTemplate(note.body, given.body);
}

/**
 * Whether a record of a journal holds nothing but what the plugin wrote: the heading of its date
 * alone, the box `- [ ] done`, the body of the template and the rule that closes it
 * ([[entry#Создание записи|entry]]). `body` is the body of the template as a record is written
 * from it, its placeholders not filled in. A record no longer in the text is no answer to give.
 */
export function pristineRecord(text: string, date: string, nth: number, body: string): boolean {
	const lines = text.split("\n").map((line) => line.replace(/\s+$/, ""));
	const record = readRecords(scanOutline(lines.join("\n"))).find(
		(item) => item.date === date && item.nth === nth,
	);
	if (record === undefined) throw new Error(`the record ${date} is no longer in the journal`);
	if (record.heading !== record.date) return false;

	const rest = lines.slice(record.body, record.end);
	if (record.box !== null) {
		if (!RECORD_BOX.test(lines[record.box.line])) return false;
		rest.splice(record.box.line - record.body, 1);
	}
	const kept = trimBlank(rest);
	if (kept[kept.length - 1] === "---") kept.pop();
	return fitsTemplate(kept.join("\n"), body);
}

/** A value of a property as text: a string as it is, nothing as nothing, the rest as JSON. */
function valueText(value: unknown): string {
	if (value === null || value === undefined) return "";
	return typeof value === "string" ? value : JSON.stringify(value);
}

/** Line breaks of one kind, no blank space at the ends of the lines and of the whole. */
function tidy(text: string): string {
	return text
		.split("\n")
		.map((line) => line.replace(/\s+$/, ""))
		.join("\n")
		.trim();
}

function trimBlank(lines: readonly string[]): string[] {
	let from = 0;
	let to = lines.length;
	while (from < to && lines[from] === "") from++;
	while (to > from && lines[to - 1] === "") to--;
	return lines.slice(from, to);
}
