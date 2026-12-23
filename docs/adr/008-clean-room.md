# ADR 008: Clean-room implementation

- Status: Accepted
- Date: 2026-12-22

## Context

OpenGlazier replaces the functionality of a commercial product. Copying its code, text or assets would be infringement.

## Decision

Build from a functional feature inventory only. Never copy the commercial product's code, UI assets, text, screenshots, logos or name. Vendor hardware data is keyed in or imported from files the owner is licensed to use, never scraped. Fixtures are synthetic or the owner's own data.

## Consequences

Contributors describe behaviour in their own words and tests. Reviews reject anything that looks copied.
