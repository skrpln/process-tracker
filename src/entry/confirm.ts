// Process Tracker — the question asked before an entry with text of its own is deleted
// ([[entry#Удаление|entry]]).

import { Modal, Setting, requireApiVersion } from "obsidian";
import type { App } from "obsidian";

/**
 * Asks whether to delete an entry, and answers with the choice. `what` names it as the
 * question shows it: `"meditation 2026-09-14"`, or a record in its journal. Closing the window
 * any other way — Escape, a click beside it — is a no.
 */
export function confirmDeletion(app: App, what: string): Promise<boolean> {
	return new Promise((resolve) => {
		new DeletionModal(app, what, resolve).open();
	});
}

/**
 * A window of Obsidian's own, dressed by the theme. Delete is the red button of a warning and
 * Enter is not bound to it: what is lost here is text the reader wrote.
 */
class DeletionModal extends Modal {
	private answered = false;

	constructor(
		app: App,
		private readonly what: string,
		private readonly answer: (remove: boolean) => void,
	) {
		super(app);
	}

	onOpen(): void {
		this.titleEl.setText("Delete entry");
		this.contentEl.createEl("p", { text: `${this.what} has text of its own. Delete it?` });

		new Setting(this.contentEl)
			.addButton((button) => {
				button.setButtonText("Delete").onClick(() => this.choose(true));
				// `setDestructive` came in Obsidian 1.13; before it the red button was this class.
				if (requireApiVersion("1.13.0")) {
					button.setDestructive();
				} else {
					button.buttonEl.addClass("mod-warning");
				}
			})
			.addButton((button) => button.setButtonText("Cancel").onClick(() => this.choose(false)));
	}

	onClose(): void {
		this.contentEl.empty();
		if (!this.answered) this.answer(false);
	}

	private choose(remove: boolean): void {
		this.answered = true;
		this.answer(remove);
		this.close();
	}
}
