# v2.0 Anti-Sycophancy 4-Director Product Quality Rubric

Each reviewer receives its isolated `review_packets/<director>.json` **plus mandatory visual/benchmark evidence** (never score from engineering booleans alone).

## Anti-Sycophancy Scoring Rules (Mandatory)
1. **No inflated numeric scores**: You MUST NOT assign any dimension score `>= 4.5 / 5.0` unless you cite specific side-by-side visual evidence showing the live screen matches or surpasses `art_concepts/` and commercial merge-2 leaders (*Gossip Harbor* / *Travel Town*).
2. **Baseline != Approval**: Golden screenshot diff (`0 sigDiffs`) only means "unchanged since yesterday", NOT "looks good". Always judge against `benchmark_comparisons/*.png`.
3. **Every review MUST output a Concrete Gap & Elevation List** with exact file paths / layers / parameters to improve next—even when engineering gates pass.

---

## Director 1: Art Director (`art_director.json`)
- **Mandatory Inspections**:
  - `visual/benchmark_comparisons/bench_*.png` (Live vs Concept Target)
  - `visual/drama_emotion_sheet.png`
  - `visual/contact_buttons.png`, `visual/contact_close_btns.png`, `visual/contact_hud_and_modals.png`
  - `asset_audit.json`, `visual_report.json` (`benchmarkHeuristics`), `module1_designSystem`
- **Critique Gates (Engineering + Visual Craft)**:
  1. **Focal Hierarchy & DOF**: Does the subject clearly pop against the background (e.g., Care minigame background blur/depth vs `02_奢护翻新页.jpg`)?
  2. **Grounding, Perspective & Contact Shadow**: Are foreground objects anchored on surfaces with proper contact shadows rather than floating?
  3. **Text-Emotion Portrait Alignment**: Do character portraits/expressions in `drama_emotion_sheet.png` match the emotional tone of their dialogue?
  4. **UI Clutter & Prestige Differentiation**: Is screen real estate breathable (e.g., Lobby right-rail stack vs Concept 04), and do `[SSR]` / `[R]` cards & luxury modals look visibly distinct and prestigious?
  5. **Design System & Asset Hygiene**: 0 bare clickable `Graphics` buttons, consistent close (`✕`) buttons, 0 unused UI assets, 0 white halos / oversize assets, 0 leaked emojis or font issues.

## Director 2: Motion & Game-Feel Director (`motion_ux_director.json`)
- **Mandatory Inspections**:
  - `visual/motion_strips.png` + `visual_report.json` (`motionStrips`)
  - `E2_Motion`, `E3_NegativeUX`, `E3_HitArea`, `E4_SafeArea`, `E5_Chaos` in `extended_report.json`
- **Critique Gates**:
  1. **3-Beat Motion Arc**: Do merge, delivery, fake-bust stamp, and lobby renovation show clear Anticipation → Peak Impact (`140ms Δ > 0.4%`) → Settle without stagnant frames?
  2. **Tactile Press & Cross-Tick Continuity**: Press squash/bounce (`< 0.97` → `>= 0.99`), livestream particles survive `1000ms` ticks, shake tweens survive `renderItems()`.
  3. **Ergonomics & Chaos Safety**: All buttons `>= 44x44px`, 0 safe-area violations (`top=59/bottom=34`), uniform negative UX (`error_buzz` + Toast), 100% item conservation under Chaos Monkey.
  4. **L4 Real-Device Mandatory Sign-Off** (cannot be certified by headless Chromium): thumb drag friction/snapping feel, SwiftShader FPS replaced by real iOS/Android GPU profiling, 60fps sustained heat/frame-pacing test.

## Director 3: System & Economy Designer (`economy_design_director.json`)
- **Mandatory Inspections**:
  - `economy_sim.json` (Real `GameState.ts` 3-Persona Simulation)
  - `design_narrative_audit.json` (`systemFlywheel`, `narrativePacing`)
  - `module11_dataAndNarrative`, `module14_platformAndSpec`, `run_playtest.mjs` `report.json`, `E6`–`E8`
- **Critique Gates**:
  1. **D1 First-100-Energy Flow**: How many orders, stars, and story acts does an `f2p_casual` player finish before hitting their first energy wall? Is there a strong ad/progression hook at that exact moment?
  2. **Source-vs-Sink Health**: What % of cash comes from core merge orders vs passive offline income? Does order payout scale reasonably against branch (`150K–2.5M`), staff (`8K–180K`), and outfit (`12K–108K`) sinks?
  3. **Board Friction**: Is `boardChokeRatePct` (`<= 5` free cells) or `toxicOrderRatePct` (`> 25` energy/order) forcing frustrating item deletion?
  4. **System Flywheel**: Do all paid systems (Wardrobe, Staff perks, Story choices, Douyin rewarded ads) feed back into core progression, with 0 dead/unimplemented perks?
  5. **Stability & Platform Budget**: 0 softlocks, 0 unfulfillable orders, 3-state Douyin rewarded ad verified, Douyin package size within 20MB total / 4MB main budget.

## Director 4: Narrative & Audio Director (`narrative_audio_director.json`)
- **Mandatory Inspections**:
  - `design_narrative_audit.json` (`emotionAndPortraits`, `narrativePacing`)
  - `visual/drama_emotion_sheet.png`
  - `audio_dsp_audit.json`, `E1_Audio`, `module14_platformAndSpec.specAudioMissing`
- **Critique Gates**:
  1. **0 High-Severity Emotion Mismatches**: Distress/betrayal dialogue or negative emotes (`💔`/`💢`) MUST NOT render smiling/excited portraits (`deadBossMoods === 0`, `emotionMismatches === 0`).
  2. **3-Second Short-Drama Hook & Choice Meaningfulness**: Does every act hook within lines 0–2, keep lines concise for vertical reading, and give player choices meaningful emotional/state payoff?
  3. **Audio Immersion & DSP Hygiene**: 100% `docs/06` coverage & SW cache, dynamic BGM/ambience switching, merge pitch escalation, 3 distinct Care Foley sounds, 0 clipping / loop seam clicks / near-duplicate SFX pairs.
