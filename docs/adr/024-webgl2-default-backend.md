# ADR-024: WebGL2 is the default backend; WebGPU is opt-in

Status: Accepted (2026-10-02). Amends ADR-004.

## Context

The first live deploy was tested with WebGPU enabled (Chromium, SwiftShader Vulkan adapter). Three problems
showed up that the WebGL2-based e2e suite never hit:

1. three r186 sets `swizzle: 'rgba'` on every texture view. Chrome rejects that member unless the device
   enabled `texture-component-swizzle`, so the first frame threw and the game stayed on the loading screen.
2. Crowd pipelines (instanced geometry plus the crowd and shadow materials) need 9 vertex buffers; WebGPU allows 8.
3. One of the quantized (meshopt) vertex formats is not supported by three's WebGPU attribute mapping. The
   pipeline creation throws and the device is lost.

## Decision

- The game creates the renderer with `forceWebGL: true` unless the URL has `?renderer=webgpu`.
- `engine/render/Renderer` strips the identity swizzle before calling `createView`, so that the opt-in path gets
  past problem 1.
- WebGPU becomes the default again once problems 2 and 3 are fixed and verified on a real GPU. For problem 2,
  pack instance data into fewer attributes. For problem 3, dequantize or remap the format at load time.

## Consequences

- Every player gets the backend the e2e suite runs on.
- TSL materials stay as they are, because they compile to GLSL on the WebGL2 backend.
- WebGPU-only features (compute) are not available until the switch back.
