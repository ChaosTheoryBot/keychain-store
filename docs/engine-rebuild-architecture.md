# Engine rebuild — architecture

Owner spec: complete keychain generation engine rebuild (vector multicolor solids).

## Deploy constraint

Cursor Apps / Cloudflare Workers **cannot** run OpenCV / VTracer / Manifold / rembg / lib3mf. All deterministic geometry runs in `manufacturing/` on **Fly.io**, scaling independently of the website. The storefront proxies with `GEOMETRY_SERVICE_URL` + service token and renders **service meshes** in Three.js.

## Owner decisions (locked)

| Topic | Decision |
|-------|----------|
| Host | Fly.io |
| rembg | Optional; auto-bypass transparent PNG / valid SVG; manual override preserves intentional white |
| Bambu Studio CLI | Deferred until core geometry + 3MF reliable |
| Base thickness | **3 mm** default, configurable; **4 mm** supported |
| PR order | Rebuild first; reconcile stacked #29–#34 afterward |

## Requirements

1. Original artwork is source of truth  
2. Preserve SVG paths when possible  
3. Background never becomes silhouette  
4. Real solid geometry per printable color  
5. Same manufacturing geometry for preview and 3MF  
6. Cache intermediates (no OpenAI on customization-only changes)  
7. Modular Python core for future products  
8. Private authenticated geometry service with limits/timeouts  

## Packages

- `keychain_geometry` — product-agnostic vectorize → contour → solids  
- `keychain_image_prep` — solid backdrop removal  
- `keychain_manufacturing` / `keychain_worker` — existing job export path (wired to new core in later stages)  

## Staged PRs (§18)

1. Segmentation + vectorization (**this PR**)  
2–3. Contoured plate + multicolor solids (library included here; full job/runner wire-up next)  
4. Three.js preview = service meshes  
5. Names + ring  
6. NFC  
7. lib3mf / Bambu metadata  
8. Plate packing  
9. Admin diagnostics  
