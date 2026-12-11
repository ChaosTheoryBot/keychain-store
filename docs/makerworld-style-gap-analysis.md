# MakerWorld-style flow: gap analysis

Product flow (owner clarification): **AI designs an image** from a logo upload or text prompt → customer **iterates until happy with that image** → on approval the system **automatically** runs an image-to-keychain conversion (MakerWorld-like) → customer makes **a few simple adjustments** (colors, text, ring position, size) → live preview → checkout. We print; customers do not download DIY 3MF.

Behavior studied from public MakerLab / tutorial descriptions only. No proprietary code or assets copied.

## Target customer journey

```text
Logo upload OR text prompt
        ↓
  Prompt wrapping (flat, bold, few-color, clean silhouette)
        ↓
  AI image generation / logo restyle  ←── regenerate until happy
        ↓
  Customer approves the IMAGE
        ↓
  Automatic conversion stage
    · background removal
    · AMS color reduction (≤4) + filament mapping
    · subject silhouette + border
    · name/text slot
    · ring hole (safe default size + placement)
    · thickness / layer defaults for P1S
    · live 3D preview aligned with export geometry
        ↓
  Simple adjustments: colors · text · ring position · size
        ↓
  Checkout → manufacturing 3MF/STL for owner print approval
```

## MakerWorld reference (automatic stage only)

MakerLab Image to Keychain is a **manual DIY modeling tool**: upload, toggle keep-background, set color count, stroke/outline, thickness/backing, hole, preview, download 3MF.

We reuse the **conversion ideas**, not the product shape:

| MakerWorld step | Our approach |
| --- | --- |
| Upload / prep image | In-house AI creates or restyles the image first |
| Keep background / remove | Automatic on approve (safe default: remove) |
| Color count / swatches | **Hard AMS limit: 4 total filaments** (base + border + artwork + text); customer remaps within that budget |
| Stroke / outline | Automatic silhouette border (fixed safe default) |
| Thickness / layers | Automatic P1S defaults (not a modeling panel) |
| Hole size / place | Default diameter; customer picks ring **position** |
| Preview + 3MF download | Live preview + **owner** gets 3MF after payment |

## What we already had

- Studio: prompt + optional logo upload, styles, AI generate/regenerate, history, approve  
- Intermediate manufacturable prep (quantize, corner bg removal, filament map)  
- Manufacturing: silhouette body, border, auto ring boss, raised color meshes, text, 3MF/STL  
- Configure: many options including NFC, fonts, thickness, shape plaques  
- Studio 3D preview; configure previously had **no** live 3D preview  

## Gaps vs the clarified flow

| Gap | Impact |
| --- | --- |
| Prompt wrapping was thin | AI images not steered hard enough toward convertibility |
| Conversion mixed into every generate, UX not framed as “approve image → auto keychain” | Customers saw a mini modeling tool, not image iteration then conversion |
| Configure exposed too many knobs | Feels like MakerLab CAD; owner wants colors / text / ring / size |
| Configure missing live 3D preview | Can’t verify conversion before pay |
| Hole diameter / border / layer heights not automatic defaults in checkout → job JSON | Worker used hardcodes; customer adjustments didn’t always flow through |

## Better to do differently (paid store)

1. **AI image is the creative loop** — conversion is automatic infrastructure, not a customer CAD surface.  
2. **Prompt wrapping** always pushes flat, bold, few-color, clean-silhouette, no photoreal / tiny text.  
3. **Safe automatic defaults** for border, thickness, artwork height, hole diameter — always printable on P1S + AMS.  
4. **Customer knobs stay tiny**: filament colors, name text, ring position, overall size.  
5. **We manufacture** after Stripe; no customer 3MF download.  
6. **Subject silhouette** (not generic plaques) as the default conversion body.  

## Implementation in this PR

1. Dedicated **prompt-wrapping** for generate + logo restyle  
2. **Approve → conversion snapshot** (bg remove, AMS palette, print defaults)  
3. **Configure simplified** to colors / text / ring position / size + live 3D preview  
4. Wire conversion defaults into manufacturing job payload  
5. Tests + sample conversion outputs  

## AMS 4-color hard limit (owner clarification)

Treat **4 as the TOTAL number of filament colors** on any keychain — including base/body, border, artwork regions, and text — matching the Bambu AMS 4-slot limit. Enforced in:

- AI prompt wrapping  
- Color reduction / quantization  
- Studio color editor + configure palette validation  
- Manufacturing validation + 3MF extruder assignment  
- Text forced onto an existing palette slot (never a 5th color)  

## Owner decisions still needed

- Default size (40 mm vs gift sizes) and whether size changes price  
- Default thickness (2 mm MakerLab-like vs 3 mm durability)  
- Physical ring hardware → lock default hole diameter  
- Whether using all 4 colors / larger size should change complexity surcharge  
- First P1S scrap print to confirm hole + AMS flush for silhouette 3MF  

