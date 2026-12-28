---
name: omie-tickets
description: Read tickets/cards from an OmieAI Taskforce board inside a project. Use whenever the user asks to list tickets, cards, tasks, or board contents from OmieAI/Omie, wants to see what's on a kanban board, or asks about a specific ticket's details, status, assignees, checklist, or subtasks in OmieAI. Triggers on phrases like "show me the board", "list tickets in <project>", "what's on the kanban", "open ticket <X>", even if the user doesn't name "Taskforce" or "omieai" explicitly — any mention of boards/tickets/cards in the context of OmieAI project work should use this.
---

# Omie tickets

Read-only walk through OmieAI's Taskforce boards: pick a project, pick a board, list its cards, and optionally drill into one card's full detail. Every step after picking the project is optional — only ask if the user's request doesn't already answer it.

## Why this shape

OmieAI scopes everything by `project_id`, and a project can have multiple Taskforce boards, each with many cards. Jumping straight to "list all cards" without narrowing first either returns nothing (wrong project) or dumps too much at once. Narrowing one level at a time — project, then board, then card — keeps each question answerable from what's already on screen.

## Steps

1. **Project.** If the user already named a project, project reference, or it's obvious from conversation context, use it. Otherwise ask which project: `2868a323-d087-49fc-9483-93fa66d5464a` (ats-core), `c18a92d3-b32a-4a0b-953c-b61f1821cee1` (lilyo), `8cfe0548-8a4b-40e9-b8c1-c5dac7f8bf92` (shootingstarslab).

2. **Board.** List boards with `mcp__omieai__perform_app_action`, `action: "taskforce.board.list"`, no args, for that `project_id`. Always ask the user which board, showing the names and card counts — even if there's only one, confirm it's the right one.

3. **Column.** Read the board with `action: "taskforce.board.detail"`, `args: {boardId}`. This returns columns and their cards. Always ask the user which column to list, showing the column names and how many cards each has.

4. **Cards.** List the cards in the chosen column: title, id, status, and priority.

5. **Card detail (optional).** If the user asks about a specific card, or picks one from the list, read it with `action: "taskforce.card.read"`, `args: {boardId, taskId}`. For checklist or subtask contents, follow up with `taskforce.checklist.read` or `taskforce.subtask.read` (same `{boardId, taskId}` args) only if the user wants that depth — don't fetch it preemptively for every card.

All of these are read-only (`confirmation: "none"` in the schema) — no approval step needed.

## Notes

- `taskforce.board.list` can return zero boards for a project that doesn't use Taskforce — say so plainly rather than treating it as an error.
- Card ids and board ids are UUIDs returned by the previous step; never guess or construct one.
- If the user wants to change a card (move it, edit it, set status), that's a different, non-read action (`taskforce.card.update`, `taskforce.card.move`, `taskforce.card.status.set`, etc.) — those require confirmation and are outside what this skill covers, but calling them the same way is a one-line change if asked.
