# ADR-004: WebGPURenderer with automatic WebGL2 fallback, TSL materials

Status: Accepted (2026-10-02)

## Context

WebGPU (three.js WebGPURenderer) is the modern graphics API: lower overhead, better performance, compute shader support for post-FX. However, it is not yet supported on all browsers (Safari, older Android). WebGL2 remains universally supported. Authoring shaders in two APIs (GLSL and WGSL) doubles complexity. Three.js 186 introduces TSL (Three Shader Language), a JavaScript-based shader DSL that compiles to both WGSL (WebGPU) and GLSL (WebGL2), unifying the path.

## Decision

Use `WebGPURenderer` from three.js with automatic fallback to WebGL2 renderer. Author all shaders in TSL so they compile correctly for both backends. Keep a debug panel toggle to force WebGL2 on desktop for testing.

## Consequences

- Single shader codebase maintains parity across both backends.
- WebGPU browsers get lower overhead and better performance; WebGL2 fallback handles older devices gracefully.
- Debugging requires understanding TSL compilation — browser DevTools inspect both WGSL and GLSL outputs.
- Some advanced features (compute shaders, indirect draws) only work on WebGPU; structure them behind capability checks.
