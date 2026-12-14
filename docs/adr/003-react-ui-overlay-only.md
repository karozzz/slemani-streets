# ADR-003: React for UI overlay only

Status: Accepted (2026-10-02)

## Context

Menus, HUD, phone, map, and settings are deeply DOM-heavy, with layout, RTL text shaping, and i18n. React excels at these hierarchical, state-driven UIs. Three.js canvas is a single rasterized surface where text and complex layouts are expensive. The game loop does not need React's reactivity; only the UI layers do.

## Decision

React renders a fixed overlay UI hierarchy (App.tsx with screens and HUD components). The game writes state snapshots to zustand at ≤10 Hz; React subscribes via custom hooks. UI never owns game state and never blocks the render loop.

## Consequences

- Clean separation: gameplay runs at 60 Hz independent of React re-renders; UI updates are throttled and non-blocking.
- DOM remains responsive for text input, settings checkboxes, and i18n language switching.
- Three.js canvas event listeners (clicks, touches) route to game code first; UI handles only its own hit targets.
- Styling is CSS (logical properties, RTL support); no Tailwind or styled-components overhead.
