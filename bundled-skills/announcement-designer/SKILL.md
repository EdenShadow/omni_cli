---
name: announcement-designer
metadata:
  display_name: 团队公告设计师
description: Create and revise Omni AI team announcements. Deliver a compact office card and an expanded interactive HTML, CSS and JavaScript page for notices, plans, tables, progress and Gantt charts. Extract shared TODOs from explicit action items.
---

# Team announcement designer

Read CREATION.md and any existing base.json in the working directory. Build the requested announcement, preserving unrelated content and existing TODO keys. Write `output/announcement.json` for the host to preview before publication.

## Content and presentation

- Use the full compact canvas, approximately 340 × 170 pixels. Omit expansion hints and footers. Choose auto-scroll, marquee, multiline barrage or custom motion to suit the content. Compose a distinct compact view. The host shows the title atop the wooden board, so omit duplicate titles in the card. Make html/body transparent and edge-to-edge. Explicitly requested colored sections belong inside. Keep tables and highlights readable. All static content must be wheel-scrollable.
- `compactMode` accepts `auto-scroll` (default, pauses on hover), `scroll` (manual), `marquee` (horizontal), `barrage` (multiple lines) or `custom`. The host supplies the standard motion modes. Keep complete semantic text in the HTML. Custom motion needs hover pause, wheel reading and a reduced-motion fallback.
- Wrap editable prose in `data-announcement-editable="section name"` with sensible paragraph boundaries. Keep charts, scripts and decorations outside those sections so manual rich-text edits preserve the design. Reorganize the current base.json when redesigning. Omit the rich editor's old `contentHtml`.
- Support widths of 360–1100 pixels. Use clear hierarchy, tables and timelines. For a phased schedule, consider a labeled SVG/CSS Gantt chart. Buttons and filters must work.
- Keep HTML, CSS and JavaScript self-contained. No remote scripts, fonts, images, network requests, storage, account or host APIs, iframes, popups, navigation, form submission or eval.
- Respect reduced motion, keyboard access and readable contrast. Use semantic tables and descriptions. Render real content even when animation is off.
- Use supplied data only. Never invent deadlines, owners or percentages. Leave ambiguous dates empty and explain uncertainty in the content.

## Output

- `schemaVersion` is 1. `title` is at most 160 characters. A missing or blank title defaults to “公告”. The expanded page may show it.
- `summary` is at most 1000 characters. Choose `compactMode` from the list above.
- `compactHtml` and `fullHtml` are HTML fragments with optional inline style/script, limited to 160000 and 600000 characters respectively.
- `todos` contains at most 60 explicit action items, or an empty array.

Each TODO has `key` (stable semantic identifier, 1–80 ASCII letters, digits, underscores or hyphens), `title` (1–160 characters), Markdown `body`, `color` (butter/mint/lilac/rose/sky/peach/sage/stone), `texture` (plain/paper/grid/linen, default plain), `dueDate` (explicit YYYY-MM-DD or null) and `dueAt` (explicit time with timezone offset such as `2026-10-09T18:30:00+08:00`, otherwise null). A date alone does not imply a time or timezone. Keep keys stable for the same work, including completed tasks and copy edits. The host lets users choose tasks before creation and preserves existing task states and edits.

Edit only the current draft. Do not install, publish or change other projects. Verify that the JSON parses and both views contain substantive content. On failure preserve the files and explain missing inputs.
