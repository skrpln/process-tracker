// Unit tests for telling an untouched entry from one with text of its own.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fitsTemplate, pristineNote, pristineRecord } from "../src/entry/pristine.ts";

const own = ["track", "created", "done", "closed", "date"];

describe("fitsTemplate", () => {
	it("takes the same text, blank space at the ends aside", () => {
		assert.equal(fitsTemplate("## Notes\n\n", "\n## Notes  "), true);
		assert.equal(fitsTemplate("## Notes\nslept well", "## Notes"), false);
	});

	it("lets a command of Templater become any text", () => {
		const template = "Started at <% tp.date.now(\"HH:mm\") %>\n## Notes";
		assert.equal(fitsTemplate("Started at 21:40\n## Notes", template), true);
		assert.equal(fitsTemplate("Started at 21:40\n## Notes\nslept well", template), false);
	});

	it("lets a command that wrote nothing leave no line behind", () => {
		const template = '<%* await tp.file.move("log/" + tp.file.title) %>\n## Notes';
		assert.equal(fitsTemplate("## Notes", template), true);
		assert.equal(fitsTemplate("", '<%* await tp.file.move("x") %>'), true);
	});

	it("lets a placeholder of a daily note become any text", () => {
		assert.equal(fitsTemplate("Time: 08:15", "Time: {{time}}"), true);
	});

	it("keeps the text between commands in its order", () => {
		const template = "a <% x %> b <% y %> c";
		assert.equal(fitsTemplate("a 1 b 2 c", template), true);
		assert.equal(fitsTemplate("a 1 c 2 b", template), false);
	});

	it("does not let the start and the end of the template overlap", () => {
		assert.equal(fitsTemplate("ab", "ab<% x %>b"), false);
	});
});

describe("pristineNote", () => {
	const template = {
		frontmatter: { track: null, date: null, done: false, mood: null, time: "<% tp.date.now() %>" },
		body: '<%* await tp.file.move("x") %>\n## Notes',
	};

	it("deletes in silence a note the template made, closed by a click", () => {
		const note = {
			frontmatter: {
				track: "[[meditation]]",
				created: "2026-09-14",
				done: true,
				closed: "2026-09-14 21:40",
				mood: null,
				time: "21:40",
			},
			body: "## Notes\n",
		};
		assert.equal(pristineNote(note, template, own), true);
	});

	it("sees text written into the body", () => {
		const note = { frontmatter: { track: "[[m]]", done: false }, body: "## Notes\nslept well" };
		assert.equal(pristineNote(note, template, own), false);
	});

	it("sees a property filled in, and one added — a mark among them", () => {
		const body = "## Notes";
		assert.equal(pristineNote({ frontmatter: { mood: 7 }, body }, template, own), false);
		assert.equal(pristineNote({ frontmatter: { mark: "🔥" }, body }, template, own), false);
	});

	it("does not count a property taken away", () => {
		assert.equal(pristineNote({ frontmatter: { done: false }, body: "## Notes" }, template, own), true);
	});

	it("takes a note of a track with no template for untouched while it is bare", () => {
		assert.equal(pristineNote({ frontmatter: { track: "[[m]]", done: true }, body: "" }, null, own), true);
		assert.equal(pristineNote({ frontmatter: { done: true }, body: "text" }, null, own), false);
	});

	it("counts a note as written in when its properties or the template's do not parse", () => {
		assert.equal(pristineNote({ frontmatter: null, body: "## Notes" }, template, own), false);
		const lost = { frontmatter: null, body: "" };
		assert.equal(pristineNote({ frontmatter: { done: true }, body: "" }, lost, own), false);
	});

	it("compares lists by their values", () => {
		const tagged = { frontmatter: { tags: ["habit"] }, body: "" };
		assert.equal(pristineNote({ frontmatter: { tags: ["habit"] }, body: "" }, tagged, own), true);
		assert.equal(pristineNote({ frontmatter: { tags: ["habit", "x"] }, body: "" }, tagged, own), false);
	});
});

describe("pristineRecord", () => {
	const journal = [
		"# Journal",
		"",
		"## 2026-09-29",
		"- [x] done",
		"Notes:",
		"",
		"---",
		"",
		"## 2026-09-28",
		"- [ ] done",
		"Notes:",
		"slept well",
		"",
		"---",
		"",
	].join("\n");

	it("deletes in silence a record as the plugin wrote it", () => {
		assert.equal(pristineRecord(journal, "2026-09-29", 0, "Notes:"), true);
	});

	it("sees text written into a record", () => {
		assert.equal(pristineRecord(journal, "2026-09-28", 0, "Notes:"), false);
	});

	it("takes a record of a template with no body", () => {
		assert.equal(pristineRecord("## 2026-09-29\n- [x] done \n\n---\n", "2026-09-29", 0, ""), true);
	});

	it("sees a mark, and words added to the heading or to the box", () => {
		assert.equal(pristineRecord("## 2026-09-29\n- [x] done\n### 🔥", "2026-09-29", 0, ""), false);
		assert.equal(pristineRecord("## 2026-09-29 🖤\n- [x] done", "2026-09-29", 0, ""), false);
		assert.equal(pristineRecord("## 2026-09-29\n- [x] done 30 min", "2026-09-29", 0, ""), false);
	});

	it("takes a record with no box", () => {
		assert.equal(pristineRecord("## 2026-09-29\n\n---", "2026-09-29", 0, ""), true);
	});

	it("does not answer for a record that is gone", () => {
		assert.throws(() => pristineRecord(journal, "2026-09-27", 0, ""), /no longer in the journal/);
	});
});
