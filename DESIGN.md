# NightOS Design System Spec — shadcn/ui (Theme: Blue)

> **Official Design Architecture Document for NightOS Overlay.**
> All screens, widgets, and modal components in the codebase must strictly adhere to the tokens, patterns, and principles outlined in this file.

---

## 1. Visual Philosophy & Core Aesthetics

The visual language is built upon **shadcn/ui** with the **Blue Dark Mode** preset, tailored specifically for a high-performance tactical game overlay:

1. **Obsidian Dark Foundations**:
   - The root background is deep obsidian black (`#09090b` / `240 10% 3.9%`), providing zero visual clutter and maximum contrast against Roblox gameplay.
   - Cards and panels elevate subtly (`#0d0f14` / `240 10% 5.5%`) with razor-thin, crisp 1px borders (`#27272a` / `240 3.7% 15.9%`).
2. **Intentional Electric Blue Accent**:
   - The primary accent is electric sapphire blue (`#2563eb` / `hsl(221.2, 83.2%, 53.3%)`).
   - Used with intention: primary action buttons, active selector cards, radio/check dots, slider ranges, toggle switches, and live status pills.
   - **Never** used as random background fills or decorative borders on unselected elements.
3. **High-Contrast Pure White Typography**:
   - Headings and primary identifiers use crisp, pure white (`#fafafa` / `text-white`).
   - Secondary and metadata text uses high-contrast zinc (`#a1a1aa` / `text-muted-foreground`), strictly complying with **WCAG 2.2 AA (minimum 4.5:1 ratio)**.
   - No sub-12px text anywhere in the interface.
4. **Tactile Micro-interactions (Emil Kowalski Philosophy)**:
   - Buttons respond with `active:scale-[0.98]` on click.
   - Transitions are fast and intentional (`duration-150 ease-out`).
   - Focus rings are razor sharp: `focus-visible:ring-1 focus-visible:ring-primary focus-visible:border-primary`.

---

## 2. Design Tokens & Semantic Variables

These CSS variables are defined in [`src/index.css`](file:///c:/Users/EL10_gazy/Desktop/NightOS%20Overlay/src/index.css) and mapped in [`tailwind.config.js`](file:///c:/Users/EL10_gazy/Desktop/NightOS%20Overlay/tailwind.config.js):

| Token | HSL Value | Hex Equivalent | Semantic Purpose |
| :--- | :--- | :--- | :--- |
| `--background` | `240 10% 3.9%` | `#09090b` | Page and window base background |
| `--foreground` | `0 0% 98%` | `#fafafa` | Primary crisp white text |
| `--card` | `240 10% 5.5%` | `#0d0f14` | Card, dialog, and panel surface |
| `--card-foreground`| `0 0% 98%` | `#fafafa` | Text inside cards |
| `--primary` | `221.2 83.2% 53.3%` | `#2563eb` | Electric blue accent / solid buttons |
| `--primary-foreground` | `0 0% 100%` | `#ffffff` | Pure white text on primary blue |
| `--secondary` | `240 3.7% 14%` | `#18181b` | Muted dark controls and secondary badges |
| `--muted` | `240 3.7% 14%` | `#18181b` | Background for tabs lists and inactive areas |
| `--muted-foreground` | `240 5% 64.9%` | `#a1a1aa` | High-contrast secondary text (Zinc-400) |
| `--border` | `240 3.7% 15.9%` | `#27272a` | 1px razor borders on cards and inputs |
| `--input` | `240 3.7% 15.9%` | `#27272a` | Form control borders |
| `--ring` | `221.2 83.2% 53.3%` | `#2563eb` | Keyboard focus ring |
| `--radius` | `0.5rem` | `8px` | Default rounded corners |

---

## 3. Typography & Unified Font Rule

> [!TIP]
> **Single Unified Font Rule (shadcn/ui Standard)**:
> The entire application uses exactly **ONE font family: `Inter`** (`@fontsource/inter`).
> Disjointed monospace fonts (like JetBrains Mono) are completely eliminated from standard UI elements. Numbers and balances use `tabular-nums` on Inter for clean alignment without font clashes.

- **Unified Font Family**: `'Inter', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`
- **Font Rendering**: `-webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale;`

| Utility Class | Size | Weight | Usage |
| :--- | :--- | :--- | :--- |
| `text-2xl` | 24px | `font-bold` (700) | Main screen headings & character dossier name |
| `text-xl` | 20px | `font-bold` (700) | Modal window headers & section titles |
| `text-base` | 16px | `font-semibold` (600) | Subsection headers, prominent buttons |
| `text-sm` | 14px | `font-medium` (500) | Standard body, button labels, list items, input text |
| `text-xs` | 12px | `font-normal` (400) / `font-medium` (500) | Minimum allowable size: Badges, labels, financial tags, helper notes |

> [!IMPORTANT]
> Never use `text-[10px]` or `text-[11px]`. All UI text must be $\ge 12\text{px}$ to preserve readability and WCAG compliance.

---

## 4. Component Patterns & Visual Recipes

### A. The Signature "Active Selector Card" Pattern
*(As seen in the official shadcn "Kubernetes" selector and our Persona Slot cards)*

```tsx
// Active State:
<Card className="border-primary/80 ring-1 ring-primary/40 bg-primary/[0.07] p-4 rounded-xl cursor-pointer transition-all shadow-sm">
  <div className="flex items-center justify-between">
    <div className="flex items-center gap-3">
      <Avatar className="size-11 rounded-lg border border-border">
        <AvatarFallback className="bg-primary text-white font-semibold text-xs">
          JD
        </AvatarFallback>
      </Avatar>
      <div>
        <div className="flex items-center gap-2">
          <span className="font-semibold text-sm text-white">John Doe</span>
          <Badge variant="blue">Main</Badge>
        </div>
        <div className="text-xs text-muted-foreground font-mono mt-0.5">#482 • $5,500</div>
      </div>
    </div>
    {/* Active Radio Dot */}
    <div className="size-4 rounded-full bg-primary flex items-center justify-center text-white shadow-sm">
      <div className="size-1.5 rounded-full bg-white" />
    </div>
  </div>
</Card>

// Resting / Inactive State:
<Card className="border-border bg-card/40 hover:bg-card/80 hover:border-zinc-700 p-4 rounded-xl cursor-pointer transition-all">
  <div className="flex items-center justify-between">
    <div className="flex items-center gap-3">
      <Avatar className="size-11 rounded-lg border border-border">
        <AvatarFallback className="bg-muted text-muted-foreground font-semibold text-xs">
          SW
        </AvatarFallback>
      </Avatar>
      <div>
        <span className="font-semibold text-sm text-white">Sarah Williams</span>
      </div>
    </div>
    <div className="size-4 rounded-full border border-muted-foreground/30" />
  </div>
</Card>
```

---

### B. Button Hierarchy

- **Primary Action (Solid Blue)**:
  `bg-primary hover:bg-primary/90 text-white font-medium shadow-sm active:scale-[0.98]`
  Used for the single most important action (e.g. "Enter City", "Create Persona", "Save").
- **Secondary / Ghost**:
  `variant="ghost"` or `variant="outline"` with `bg-card border-border text-muted-foreground hover:text-white hover:border-zinc-700`.
- **Destructive**:
  `variant="ghost"` or `variant="destructive"` with `text-destructive hover:bg-destructive/10`.

---

### C. Status Pills & Badges

- **Syncing / Active Pill (with Spinner)**:
  ```tsx
  <Badge variant="blue" className="gap-1.5 py-1 px-3">
    <RefreshCw className="size-3 animate-spin text-primary" />
    <span>Syncing</span>
  </Badge>
  ```
- **Live Indicator Pill (with Pulse Dot)**:
  ```tsx
  <Badge variant="outline" className="gap-1.5 py-1 px-3 bg-muted/40 font-mono text-xs">
    <span className="size-2 rounded-full bg-emerald-500 animate-pulse" />
    <span>2 / 2 Personas</span>
  </Badge>
  ```

---

### D. Inputs, Sliders, Switches & Checkboxes

- **Input**:
  ```tsx
  <Input
    className="h-9 bg-card/50 border-input text-white placeholder:text-muted-foreground/60 focus-visible:border-primary focus-visible:ring-1 focus-visible:ring-primary"
    placeholder="Search..."
  />
  ```
- **Checkbox (Radix UI)**:
  Solid electric blue when checked with pure white checkmark:
  ```tsx
  <Checkbox checked={agreed} onCheckedChange={setAgreed} />
  ```
- **Slider (Radix UI)**:
  Dark secondary background track with solid blue active fill (`bg-primary`) and white draggable thumb:
  ```tsx
  <Slider value={[65]} max={100} step={1} />
  ```
- **Switch (Radix UI)**:
  Smooth toggle transition with solid blue checked background:
  ```tsx
  <Switch checked={enabled} onCheckedChange={setEnabled} />
  ```

---

### E. Dark Glassmorphism Persona Stage
*(Applied to [`NightCharacters.tsx`](file:///c:/Users/EL10_gazy/Desktop/NightOS%20Overlay/src/screens/NightCharacters.tsx) for premium dark frosted atmosphere)*

1. **Backdrop & Atmosphere**:
   - Translucent base: `bg-[#07090e]/85 backdrop-blur-2xl`.
   - Soft radial ambient glows behind frosted glass:
     - Top-left ambient blue glow: `bg-blue-600/12 blur-[150px]`.
     - Center-right ambient indigo glow: `bg-indigo-600/10 blur-[160px]`.
     - Bottom-left sky glow: `bg-sky-500/8 blur-[140px]`.
   - Ambient radial vignette & delicate tactical grid overlay.
2. **Frosted Glass Cards & Panels**:
   - Dossier & Create Panels: `bg-zinc-950/50 backdrop-blur-2xl border border-white/[0.1] rounded-2xl shadow-[0_12px_40px_rgba(0,0,0,0.6)]`.
   - Subtle top highlight edge: `before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-white/20 before:to-transparent`.
   - Frosted Stat Tiles: `bg-white/[0.03] backdrop-blur-md border border-white/[0.08] rounded-xl hover:bg-white/[0.05] transition-colors`.
   - Frosted Inputs: `bg-black/40 backdrop-blur-md border-white/10 text-white placeholder:text-muted-foreground/50 focus-visible:border-primary`.

---

## 5. Archived Component Suite (Code Recipes)

The following components were showcased and validated during development. Their implementation is preserved here for immediate reuse across future features:

```tsx
// 1. Two-Factor Authentication Security Row
<div className="flex items-center justify-between p-3 rounded-lg bg-card/40 border border-border">
  <div className="flex flex-col gap-0.5">
    <span className="text-xs font-semibold text-white">Two-Factor Authentication</span>
    <span className="text-xs text-muted-foreground">Verify via radio callsign.</span>
  </div>
  <Switch checked={twoFactor} onCheckedChange={setTwoFactor} />
</div>

// 2. Verified Banner Row
<div className="flex items-center gap-2.5 p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
  <ShieldCheck className="size-4 flex-shrink-0" />
  <span className="text-xs font-medium">Your credentials have been verified.</span>
</div>

// 3. Segmented Pill Selector ("How did you hear about us?" style)
<div className="flex flex-wrap gap-1.5">
  {tags.map((tag) => (
    <button
      key={tag.id}
      type="button"
      onClick={() => setSelected(tag.id)}
      className={`text-xs px-3 py-1 rounded-full border transition-all flex items-center gap-1.5 ${
        selected === tag.id
          ? 'bg-primary text-white border-primary shadow-sm font-medium'
          : 'bg-card/60 text-muted-foreground border-border hover:text-white hover:border-zinc-700'
      }`}
    >
      {selected === tag.id && <Check className="size-3" />}
      <span>{tag.label}</span>
    </button>
  ))}
</div>
```

---

## 6. Screen Implementation Checklist

- [x] **[`NightCharacters.tsx`](file:///c:/Users/EL10_gazy/Desktop/NightOS%20Overlay/src/screens/NightCharacters.tsx)**: Persona selection with dark glassmorphism (`backdrop-blur-2xl`, ambient blue/indigo mesh, frosted glass dossier, translucent stat tiles), active blue selector pattern, and solid blue "Enter City" button.
- [x] **[`NightMap.tsx`](file:///c:/Users/EL10_gazy/Desktop/NightOS%20Overlay/src/components/systems/NightMap.tsx)**: Mode switcher with solid blue active tab, player pin with pulsing blue ring, sharp zone badges, and interactive Radix Checkboxes Floating Layer Control Panel (ATMs, Services, Dealerships, Gas, Safe/Red Zones, Postal Codes).
- [x] **[`NightSettings.tsx`](file:///c:/Users/EL10_gazy/Desktop/NightOS%20Overlay/src/components/systems/NightSettings.tsx)**: Player-only clean settings with Keybinds, Audio, and About. Tactile blue recording states, blue Radix sliders and switches.
- [x] **[`NightMDT.tsx`](file:///c:/Users/EL10_gazy/Desktop/NightOS%20Overlay/src/components/systems/NightMDT.tsx)**: Full-bleed police terminal window, redundant title bar and portal navigation removed, minimal floating close button.

---

## 7. Official Brand Identity & Subsystem Nomenclature

> [!IMPORTANT]
> **Strict Rebranding Standard**:
> All window titles, subsystem headers, code interfaces, notifications, and dev menus must strictly use the unified **Night*** nomenclature. Legacy names (Liberty County, Night Overwolf, etc.) are permanently deprecated.

| Brand Element | Official Designation | Context / Description |
| :--- | :--- | :--- |
| **Server Name** | `Night Town RP` | Official roleplay server community name |
| **Overlay App** | `NightOS` | Official roleplay desktop overlay & bridge |
| **Phone System** | `NightPhone` | In-game smartphone with calls, messages, camera |
| **Police MDT** | `NightMDT` | Law enforcement database, warrants, vehicle lookup |
| **ATM Terminal** | `NightATM` | Physical ATM banking terminal across the county |
| **Banking System** | `NightBanking` | Citizen accounts, salary transfers, transaction logs |
| **Persona System** | `NightCharacters` | Character select, identity dossiers, character creation |
| **Police Badge** | `NightBadge` | Official LEO interactive identification badge |
| **Dealership** | `NightDealership` | Vehicle catalog, color customizer, purchase showroom |
| **Boot Screen** | `NightLoadingScreen` | Initial connection, system diagnostics, server rules |
| **Police Hub** | `NightPoliceHub` | Law enforcement operations, panic dispatch, officer duty |
| **Player HUD** | `NightHUD` | Vitals, health, stamina, voice range, tactical compass |
| **Configuration** | `NightSettings` | Keybindings, spatial audio, preferences |
| **Tactical Radio** | `NightRadio` | Team frequency transceiver with spatial radio clicks |
| **Inventory** | `NightInventory` | Player backpack, quick-slots, item weight management |
| **Tactical Map** | `NightMap` | 2D/3D satellite county map, safe zones, GPS teleports |
| **Triage System** | `NightDeath` | Unconscious state screen, respawn timers, 911 distress |
