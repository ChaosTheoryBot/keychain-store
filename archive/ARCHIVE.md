# Archived 3D modeling (reversible)

Shock pivot (2026-12): the public site is a **2D design + ordering** tool.
Manufacturing uses MakerWorld image-to-keychain manually; website 3D/geometry/3MF
is not customer-facing.

## Archived web code
- `web/src/archive/3d-preview/` — R3F Contour/Shape keychain preview
- `web/src/archive/3d-lib-preview/` — plate geometry, silhouette, recolor
- `web/src/archive/3d-configure/` — previous Studio/Configure UI with Contour/Shape/loop

## Python manufacturing (kept in tree, not called from checkout fulfillment)
- `manufacturing/` — geometry engine, 3MF, worker

To restore 3D customer UI: move archived modules back, rewire imports, and
re-enable manufacturing job enqueue in `web/src/lib/orders/fulfillment.ts`.
