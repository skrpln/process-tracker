// Process Tracker — the day the plugin counts as today ([[date-grid#Сегодня|date-grid]]).
// Pure module: no Obsidian API, covered by test/today.test.ts.

/**
 * What the tracker sends along when it asks another plugin for today: a subscriber writes the
 * day into `day`, as `YYYY-MM-DD`. The tracker sends it with `day` empty.
 */
export interface TodayQuestion {
	day: unknown;
}

/**
 * Today, as the plugin counts it ([[expectation]] §13). Another plugin is asked first through
 * `ask`; a day it names is today, and the hour the day starts does not count then. Without an
 * answer, or with an answer that is not a day, today goes by the clock.
 *
 * Obsidian calls the subscribers of an event inside the call that triggers it, so the answer is
 * there as soon as `ask` returns.
 */
export function today(now: Date, dayStart: number, ask: (question: TodayQuestion) => void): Date {
	const question: TodayQuestion = { day: null };
	ask(question);
	return namedDay(question.day) ?? clockToday(now, dayStart);
}

/**
 * Today by the clock: the date of the computer, or the date before it until the hour the day
 * starts. With the day starting at 5, 02:30 on 12 December is still 11 December.
 *
 * The answer is the start of that day. The hours are read off the clock, not subtracted from
 * it, so a night on which the clocks move counts as any other.
 */
export function clockToday(now: Date, dayStart: number): Date {
	const back = now.getHours() < dayStart ? 1 : 0;
	return new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
}

/**
 * The day another plugin named: a string `YYYY-MM-DD` with a date the calendar has, read as
 * the start of that day. Anything else is `null`.
 */
export function namedDay(answer: unknown): Date | null {
	if (typeof answer !== "string") return null;
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(answer);
	if (match === null) return null;

	const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
	const date = new Date(year, month - 1, day);
	// The calendar rolls 30 February over into March; a date it had to roll is not a date.
	const real = date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
	return real ? date : null;
}
