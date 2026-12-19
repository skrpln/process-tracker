// Process Tracker — which date columns the reader sees, and which year owns them.
// Pure arithmetic: no DOM, covered by test/visible.test.ts ([[rendering#Замеры|rendering]]).

export interface ViewportMetrics {
	/** Horizontal scroll offset of the container. */
	scrollLeft: number;
	/** Inner width of the container: all of it shows date columns. */
	viewWidth: number;
	/** Width of one date column; they are all equal. */
	columnWidth: number;
	/** How many date columns the table has. */
	total: number;
}

export interface ColumnRange {
	first: number;
	last: number;
}

/**
 * Indices of the date columns in sight. A column counts as visible as soon as any part
 * of it shows. Returns `null` when there is nothing to look at.
 */
export function visibleColumnRange(metrics: ViewportMetrics): ColumnRange | null {
	const { scrollLeft, viewWidth, columnWidth, total } = metrics;
	if (columnWidth <= 0 || total <= 0 || viewWidth <= 0) return null;

	// Column i covers [i * columnWidth, (i + 1) * columnWidth) of the scrolling frame.
	const first = clamp(Math.floor(scrollLeft / columnWidth), 0, total - 1);
	const last = clamp(Math.ceil((scrollLeft + viewWidth) / columnWidth) - 1, first, total - 1);
	return { first, last };
}

/**
 * The caption to show above the pinned column, chosen from the captions of the
 * visible columns.
 *
 * At the left edge of the table the first column is in sight, and its caption is the
 * answer — otherwise an exact half-and-half split would leave the caption on the
 * month the reader scrolled away from. Everywhere else the majority rule applies.
 */
export function captionLabel(labels: string[], current: string, atStart: boolean): string {
	if (atStart && labels.length > 0) return labels[0];
	return dominantLabel(labels, current);
}

/**
 * The caption that owns the visible columns: the one taking strictly more than half
 * of them. Until another one crosses that half, the caption keeps what it already
 * shows — so it does not flicker around the boundary.
 */
export function dominantLabel(labels: string[], current: string): string {
	if (labels.length === 0) return current;

	const counts = new Map<string, number>();
	for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);

	for (const [label, count] of counts) {
		if (count * 2 > labels.length) return label;
	}
	return current;
}

/** What a date column has to hold, measured on the table the theme has laid out. */
export interface ColumnMetrics {
	/** Height of a row: the width that makes the cell square. */
	rowHeight: number;
	/** Checkbox of a cell, with the padding and borders the theme gives the cell. */
	checkbox: number;
	/** Day caption of the head, with the padding and borders of its cell. */
	caption: number;
	/** Widest mark shown in place of a checkmark, with the padding and borders of its cell. */
	mark: number;
}

/**
 * Width a date column must take, or `null` when nothing needs to change: the table is
 * not laid out yet, or the difference is under half a pixel.
 *
 * The square is the aim, not the rule. A theme decides the size of a checkbox and the
 * padding of a cell, and both live inside the column: Terminal, for one, gives a
 * checkbox six and a half character widths, and Ultra Lobster pads a cell by twenty
 * pixels on each side. A mark stands where the checkbox did, and an emoji can be wider
 * than the box. So the column takes the largest of the claims on it — a cell may be
 * wider than it is tall, never narrower, and nothing inside it is cut.
 *
 * Fitting the caption is also what keeps it readable: Obsidian clips an overflowing
 * caption with an ellipsis (`thead > tr > th { text-overflow: ellipsis }`), and a
 * column wide enough for the caption never lets that rule fire.
 */
export function columnWidth(metrics: ColumnMetrics, current: number | null): number | null {
	const claims = [metrics.rowHeight, metrics.checkbox, metrics.caption, metrics.mark].filter(
		(value) => Number.isFinite(value) && value > 0,
	);
	if (claims.length === 0) return null;

	const width = Math.round(Math.max(...claims) * 100) / 100;
	if (current !== null && Math.abs(width - current) < 0.5) return null;
	return width;
}

/**
 * How many screen pixels one CSS pixel of the table takes: the width it shows on screen over
 * the width it is laid out with. `1` when the two cannot be compared.
 *
 * A canvas zooms by a transform on the whole board (`scale(v)`), and a transform is what a
 * client rect reports and what a style never sees: measured on a board zoomed out to 95%, a
 * row of 26.5 px came back 25.2, was written back as the height of every row, and only the
 * rows that could shrink did — the names stayed taller than the checkboxes beside them
 * ([[rendering#Замеры|Замеры]]). Every client rect is divided by this before it becomes a style.
 */
export function screenScale(screenWidth: number, layoutWidth: number): number {
	if (!Number.isFinite(screenWidth) || !Number.isFinite(layoutWidth)) return 1;
	if (screenWidth <= 0 || layoutWidth <= 0) return 1;
	return screenWidth / layoutWidth;
}

/**
 * The height a row is laid out with, in CSS pixels.
 *
 * The computed `height` of a rendered box is its used height, and a transform never reaches
 * it: on a zoomed canvas it answers the same number as in a note, with no scale to guess. A
 * screen measurement divided by the scale stays as the fallback, for a box whose style gives
 * no number ([[rendering#Замеры|Замеры]]).
 */
export function layoutHeight(computed: string, screenHeight: number, scale: number): number {
	const height = Number.parseFloat(computed);
	if (Number.isFinite(height) && height > 0) return height;
	return screenHeight / scale;
}

/** One moment of the first column being dragged by the line between the names and the dates. */
export interface WidthDrag {
	/** Width of the column when the drag began, in CSS pixels. */
	start: number;
	/** How far the pointer has gone since, in screen pixels; to the left is negative. */
	moved: number;
	/** Screen pixels per CSS pixel: the zoom of a canvas, `1` in a note. */
	scale: number;
	/** The narrowest the column may be. */
	min: number;
	/** The widest: what the frame leaves once one date column has its place. */
	max: number;
}

/**
 * The width a dragged column takes, in whole CSS pixels ([[rendering#Ширина первого столбца|Ширина первого столбца]]).
 *
 * The pointer reports its way in screen pixels, and on a zoomed canvas those are not the
 * pixels a width is written in: the way is divided by the scale, as every screen measurement
 * of the table is. Where a narrow frame leaves no room between the two limits, the lower one
 * stands — a column that cannot be read is worse than dates that have to be scrolled to.
 */
export function draggedWidth(drag: WidthDrag): number {
	const scale = Number.isFinite(drag.scale) && drag.scale > 0 ? drag.scale : 1;
	const width = Math.round(drag.start + drag.moved / scale);
	return clamp(width, drag.min, Math.max(drag.min, drag.max));
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(Math.max(value, min), max);
}
