# Changelog

## 0.1.0 — 2026-08-17

Initial release: disk-persisted execution-planning plugin for dsh.

- State machine over steps (`todo`/`active`/`done`/`cancelled`, plus derived `blocked`),
  milestones and plan lifecycle derived from storage; circular-dependency detection.
- Plan template generator (`research`/`build`/`deliverable`/`blank`) with dependency wiring.
- Deterministic completion gate (`check`) and debrief with a persisted hand-written review section.
- Three interfaces sharing one zero-dependency core: 10 `trailmap_*` dsh tools,
  the standalone `trail` CLI, and a skill (SKILL.md).
- Multi-plan support via `.trail/plans/<alias>` and the `.active` pointer.
- Atomic `map.json` writes (temp file + rename) and an append-only audit event stream.
