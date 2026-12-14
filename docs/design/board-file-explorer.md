---
kind: design
title: Board File Explorer
status: current
created_at: 2026-12-12
updated_at: 2026-12-13
related: [A85]
tags: [board]
---

# Board File Explorer

## 1. Issue and scope

Review project source and documents from the local Board. The Files module is included in the
default navigation and uses the Board split-panel layout.

## 2. Context and constraints

Files follows the existing module discovery, Board shell and typed oRPC transport. Filesystem reads
use the project root of the serving application context. The existing Board origin and local
operator trust model applies.

## 3. Solution

The application service uses the project Git index and non-ignored working-tree paths to build a
directory listing on demand, and supports an optional case-insensitive `query` filter across
nested eligible paths (bounded to 200 file results). The server exposes read-only list and preview
procedures. Preview reads the current working-tree text. The web module includes a left-panel file
name filter input (`Filter files...`) matching the Plans/Designs search bar, and uses the installed
syntax highlighting stack to display source as code, including Markdown source.

## 4. Contract and compatibility

- GET /api/project/files lists immediate children of a project-relative directory, with the root
  as the default. Directories sort before files. When a non-empty `query` parameter is provided, it
  returns up to 200 eligible nested files under `path` whose project-relative paths match `query`
  case-insensitively, sorted by path.
- GET /api/project/files/preview returns the requested project-relative path and its UTF-8 text.
- Validate relative paths, reject symlinks and special files, and exclude private runtime metadata
  and common local credential paths. A preview must be part of the same project inventory.
- Limit previews to 256 KiB. Report unavailable paths, binary data and oversized files without
  returning any file content. Preview responses are non-cacheable.
- A project without Git inventory reports that file browsing is unavailable.

## 5. Tradeoffs and open questions

A Git snapshot viewer would miss current edits. An unrestricted filesystem walk would include
ignored build output and local metadata. Git inventory with bounded working-tree preview supports
review in progress while limiting the set of readable paths. The Board renders source in a
read-only view and uses plain text for extensions with no loaded grammar.

