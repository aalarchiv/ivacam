<script lang="ts">
  /**
   * AddTextDialog — single-step "add editable text + create engrave op" flow.
   *
   * Phase 3 of the text-engraving rework: instead of baking the rendered
   * glyphs into `project.imported.segments` and creating an op that
   * targets the resulting object ids, we now create a persistent
   * `TextLayer` plus an Engrave op pointing at the layer's synthetic
   * geometry name (`__text_<id>`). Editing the text afterwards happens
   * via the sidebar TextList — the dialog is purely "create new".
   *
   * Bundled fonts ship under `/fonts/`. Users can also load any TTF via
   * the file picker; single-line / engraving fonts are auto-detected by
   * the Rust core (`is_single_line_font`) which drives the warning chip
   * on the Engraving style.
   */
  import { project } from '../state/project.svelte';
  import { t } from '../i18n';
  import { defaultClient } from '../api/http';
  import type { Segment, RenderTextRequest } from '../api/types';
  import type { TextFontSource, TextLayer } from '../state/project.svelte';
  import { STYLE_TABLE, describeStyleOp, engravingMismatch, type TextStyle } from './text_style';
  import type { OpPatch } from '../state/op_types';
  import { computeFootprint } from '../sim/driver';
  import { selectionOrigin } from '../canvas/selection-geometry';
  import { formatLength } from '../cam/units';
  import { DialogDraft } from './dialog-draft.svelte';
  import Modal from './Modal.svelte';
  import { onMount } from 'svelte';

  interface Props {
    open: boolean;
    onClose: () => void;
  }
  let { open, onClose }: Props = $props();

  interface BundledFont {
    label: string;
    path: string;
    /// CSS @font-face family name registered at mount time; the
    /// dropdown row + sample chip render in this family so the user
    /// previews the actual font glyphs before choosing. For
    /// SVG single-line fonts the browser can't render the glyphs
    /// natively — the family stays unregistered and the dropdown row
    /// falls back to a system-font preview with a 'single-line' chip.
    family: string;
    /// SVG 1.1 single-line fonts (ISO 3098, Hershey, …) emit one stroke
    /// per centerline at engrave time, vs TTF's filled outlines. The UI
    /// shows a 'single-line' chip on these rows and skips the FontFace
    /// registration (browsers can't render them).
    singleLine?: boolean;
  }

  const BUNDLED_FONTS: BundledFont[] = [
    {
      label: 'OSIFont (single-line, LGPL)',
      path: '/fonts/osifont-lgpl3fe.ttf',
      family: 'ivac-preview-osifont',
      singleLine: true,
    },
    {
      label: 'ISO 3098 Regular (single-line)',
      path: '/fonts/ISO3098-Regular.svg',
      family: 'ivac-preview-iso3098-regular',
      singleLine: true,
    },
    {
      label: 'ISO 3098 Italic (single-line)',
      path: '/fonts/ISO3098-Italic.svg',
      family: 'ivac-preview-iso3098-italic',
      singleLine: true,
    },
    {
      label: 'DejaVu Sans (filled-outline, bundled)',
      path: '/fonts/DejaVuSans.ttf',
      family: 'ivac-preview-dejavu',
    },
  ];
  /// Glyph sample drawn in each bundled font's family on the dropdown
  /// rows. Mixed digits / ASCII / accented / currency so the user can
  /// pick visually based on the shapes that actually matter.
  const FONT_SAMPLE = 'AaBb 0123 äöß€';

  /// Every editable field, composed into one DialogDraft so a single
  /// dirty check + discard guard covers the whole form: the close path
  /// detects "user has typed something" and prompts instead of silently
  /// discarding the draft.
  interface TextDraft {
    text: string;
    style: TextStyle;
    sizeMm: number;
    /// Horizontal stretch as a percentage. UI exposes 50–200 %;
    /// stored on TextLayer as a 0.5–2.0 multiplier.
    widthPct: number;
    posX: number;
    posY: number;
    depth: number;
    toolId: number;
    useUserFont: boolean;
    bundledFontPath: string;
    /// Name of the picked custom font file. The File object itself
    /// lives outside the draft (it isn't clone/compare material); the
    /// name stands in for it so a picked font still trips the dirty
    /// guard even after switching back to a bundled font.
    userFontName: string | null;
  }

  function freshDraft(): TextDraft {
    return {
      text: 'Text',
      style: 'engraving',
      sizeMm: 12,
      widthPct: 100,
      posX: 0,
      posY: 0,
      depth: -0.5,
      toolId: 1,
      useUserFont: false,
      bundledFontPath: BUNDLED_FONTS[0]?.path ?? '',
      userFontName: null,
    };
  }

  const dd = new DialogDraft<TextDraft>();
  dd.open(freshDraft());
  /// Narrow alias so the form reads/binds `d.text`, `d.sizeMm`, … —
  /// two-way bindings mutate the deeply-reactive dd.draft underneath.
  /// The `??` arm is unreachable (dd is opened at init, never closed).
  const d = $derived(dd.draft ?? freshDraft());

  let userFontFile = $state<File | null>(null);
  /// Dropdown popover state. Each bundled font is registered as a FontFace
  /// at mount so the rows + selected chip can render in the actual font's
  /// glyphs (vs the platform default that <select>'s option text would
  /// have used).
  let fontDropdownOpen = $state(false);
  let fontsLoaded = $state(false);
  onMount(() => {
    if (typeof document === 'undefined' || !('fonts' in document)) return;
    let cancelled = false;
    void Promise.all(
      BUNDLED_FONTS.map(async (f) => {
        // SVG 1.1 fonts can't be loaded via FontFace — browsers dropped
        // support in SVG 2. The dropdown row uses a system-font preview
        // labelled 'single-line' instead.
        if (f.singleLine) return;
        try {
          const face = new FontFace(f.family, `url(${f.path})`);
          await face.load();
          if (!cancelled) document.fonts.add(face);
        } catch (e) {
          console.warn('bundled font load failed', f, e);
        }
      }),
    ).then(() => {
      if (!cancelled) fontsLoaded = true;
    });
    return () => {
      cancelled = true;
    };
  });
  const selectedBundledFont = $derived(BUNDLED_FONTS.find((f) => f.path === d.bundledFontPath));
  function pickBundledFont(path: string) {
    d.bundledFontPath = path;
    d.useUserFont = false;
    fontDropdownOpen = false;
  }
  let busy = $state(false);
  let errorMsg = $state<string | null>(null);
  /// Last successful render's single-line / family classification — drives
  /// the "use a single-line font" chip on the Engraving style.
  let lastFontIsSingleLine = $state<boolean | null>(null);
  let lastFontFamily = $state<string | null>(null);

  /// Cache of loaded font bytes keyed by source URL/filename. Re-renders
  /// (depth tweaks etc.) don't refetch.
  const fontCache = new Map<string, Uint8Array>();
  /// Cached rendered preview, keyed by (font|text|size). The preview
  /// drives the on-canvas placement; we re-render only when the user
  /// changes the text geometry inputs.
  let previewSegments = $state<Segment[] | null>(null);

  const client = defaultClient();

  // Reset the form when reopened (dd.open also re-baselines the dirty
  // check, so the freshly-seeded form counts as clean). Center position
  // starts from current imported bbox / stock, falling back to (0, 0).
  $effect(() => {
    if (!open) return;
    const def = defaultPosition();
    dd.open({
      ...freshDraft(),
      posX: def.x,
      posY: def.y,
      depth: STYLE_TABLE['engraving'].defaultDepth ?? -0.5,
      toolId: pickDefaultTool('engraving'),
    });
    userFontFile = null;
    errorMsg = null;
    previewSegments = null;
    lastFontIsSingleLine = null;
    lastFontFamily = null;
  });

  // Re-pick a sensible default tool + depth when style changes.
  $effect(() => {
    const spec = STYLE_TABLE[d.style];
    if (spec.defaultDepth != null) d.depth = spec.defaultDepth;
    d.toolId = pickDefaultTool(d.style);
  });

  // Re-render preview whenever the text geometry inputs change. Keeps
  // the modal responsive — render is local (WASM) or one /text round
  // trip (HTTP), both well under 100 ms for a few characters.
  $effect(() => {
    if (!open) return;
    void renderPreview();
  });

  function defaultPosition(): { x: number; y: number } {
    // If the user had geometry selected when opening the dialog, anchor
    // the new text at the bottom-left (0,0) corner of the selection's
    // bbox — the canonical "place text relative to this part" flow.
    const origin = selectionOrigin(
      project.transformedImport?.object_meta ?? [],
      project.sel.selectedObjects,
    );
    if (origin) return origin;
    const margin = Math.max(0, project.data.stock.margin);
    // No drawing yet (text-only): anchor at machine home + margin. The
    // text-only auto-stock then wraps the text (bbox + margin), so this
    // keeps the workpiece near the origin instead of out at the work-area
    // centre.
    if (!project.transformedImport) {
      return { x: margin, y: margin };
    }
    // Drawing present: bottom-left corner of the stock footprint, inset by
    // the margin so the text lands ON the stock near its origin corner
    // rather than centred.
    const fp = computeFootprint(
      project.stockSizingImport,
      project.data.stock,
      project.data.machine.workArea,
    );
    return { x: fp.minX + margin, y: fp.minY + margin };
  }

  function pickDefaultTool(s: TextStyle): number {
    const want = STYLE_TABLE[s].toolKind;
    if (!want) return project.data.tools[0]?.id ?? 1;
    const match = project.data.tools.find((t) => t.kind === want);
    if (match) return match.id;
    // Fall back to any tool if the required kind isn't in the library.
    return project.data.tools[0]?.id ?? 1;
  }

  const filteredTools = $derived.by(() => {
    const want = STYLE_TABLE[d.style].toolKind;
    if (!want) return project.data.tools;
    return project.data.tools.filter((t) => t.kind === want);
  });

  const styleEngravingMismatch = $derived(
    engravingMismatch(d.style, lastFontIsSingleLine, previewSegments?.length ?? 0),
  );

  async function loadFontBytes(): Promise<Uint8Array | null> {
    if (d.useUserFont) {
      if (!userFontFile) return null;
      const key = `user:${userFontFile.name}:${userFontFile.size}`;
      const cached = fontCache.get(key);
      if (cached) return cached;
      const buf = new Uint8Array(await userFontFile.arrayBuffer());
      fontCache.set(key, buf);
      return buf;
    }
    const url = d.bundledFontPath;
    if (!url) return null;
    const cached = fontCache.get(url);
    if (cached) return cached;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`fetch ${url}: ${res.status}`);
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    fontCache.set(url, buf);
    return buf;
  }

  async function renderPreview(): Promise<void> {
    if (!d.text.trim()) {
      previewSegments = [];
      return;
    }
    try {
      const bytes = await loadFontBytes();
      if (!bytes) {
        previewSegments = null;
        return;
      }
      const req: RenderTextRequest = {
        // font_bytes is a base64 string on the wire.
        font_bytes: bytesToBase64(bytes),
        text: d.text,
        origin: { x: d.posX, y: d.posY },
        height_mm: d.sizeMm,
        layer: 'TEXT',
        color: 7,
      };
      const resp = await client.renderText(req);
      // client.renderText is the simple legacy endpoint and doesn't accept
      // width_scale. The TextLayer renderer that runs at generate time DOES
      // — so we mirror its X-stretch here for the dialog preview by scaling
      // every segment endpoint about the text origin's x. Y is untouched;
      // arc centers stretch too so the preview matches glyph curve behaviour
      // after the real render.
      const xs = Math.max(0.5, Math.min(2.0, d.widthPct / 100));
      previewSegments =
        Math.abs(xs - 1) < 1e-9
          ? resp.segments
          : resp.segments.map((s) => ({
              ...s,
              start: { ...s.start, x: d.posX + (s.start.x - d.posX) * xs },
              end: { ...s.end, x: d.posX + (s.end.x - d.posX) * xs },
              ...(s.center
                ? { center: { ...s.center, x: d.posX + (s.center.x - d.posX) * xs } }
                : {}),
            }));
      lastFontIsSingleLine = resp.single_line;
      lastFontFamily = resp.family_name ?? null;
      errorMsg = null;
    } catch (e) {
      errorMsg = e instanceof Error ? e.message : String(e);
      previewSegments = null;
    }
  }

  /// Base64-encode a Uint8Array without blowing the JS stack on bigger
  /// TTFs. String.fromCharCode(...bytes) breaks at ~100 KB; we chunk.
  function bytesToBase64(bytes: Uint8Array): string {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  async function apply() {
    busy = true;
    errorMsg = null;
    let txOpen = false;
    try {
      const bytes = await loadFontBytes();
      if (!bytes) {
        throw new Error(t('dialog.text.error.no_font'));
      }
      const trimmed = d.text.trim();
      if (trimmed.length === 0) {
        throw new Error(t('dialog.text.error.empty'));
      }
      // Refresh the single-line classification one last time so the
      // TextLayer.singleLine cached flag reflects the current font.
      await renderPreview();

      const bytes_b64 = bytesToBase64(bytes);
      const fontSource: TextFontSource = d.useUserFont
        ? {
            kind: 'user',
            filename: userFontFile?.name ?? 'font.ttf',
            bytes_b64,
          }
        : {
            kind: 'bundled',
            path: d.bundledFontPath,
            bytes_b64,
          };
      const isMultiline = trimmed.includes('\n');
      // The origin is the FIRST line's baseline, so for multiline the extra
      // lines hang BELOW it — pushing the block partly under the stock
      // origin. Anchor the whole block's bottom-left at the requested point
      // instead (using the just-rendered preview's bbox), so every line sits
      // on the stock. Single-line keeps the baseline anchor. X shift is ~0
      // for the usual left alignment.
      let originX = d.posX;
      let originY = d.posY;
      if (isMultiline && previewSegments && previewSegments.length > 0) {
        let minX = Infinity;
        let minY = Infinity;
        for (const s of previewSegments) {
          minX = Math.min(minX, s.start.x, s.end.x);
          minY = Math.min(minY, s.start.y, s.end.y);
        }
        if (Number.isFinite(minX) && Number.isFinite(minY)) {
          originX += d.posX - minX;
          originY += d.posY - minY;
        }
      }
      const layerSeed: Omit<TextLayer, 'id' | 'name'> = {
        kind: isMultiline ? 'MTEXT' : 'TEXT',
        text: trimmed,
        fontSource,
        sizeMm: d.sizeMm,
        origin: { x: originX, y: originY },
        rotationDeg: 0,
        letterSpacingMm: 0,
        lineSpacingMm: 0,
        alignment: 'left',
        widthScale: d.widthPct / 100,
        singleLine: lastFontIsSingleLine === true,
      };

      project.history.beginTransaction('Add text');
      txOpen = true;
      const layer = project.addTextLayer(layerSeed);
      // Map the chosen STIL to the correct op kind / offset / frame via
      // the shared `describeStyleOp` table, then re-source it onto the
      // text layer's synthetic geometry. `objectIds` is empty because the
      // source is the layer (`__text_<id>`), not imported chains; the
      // tool diameter drives the *Outside frame padding.
      if (d.style !== 'plain') {
        const toolDiameter = project.data.tools.find((tl) => tl.id === d.toolId)?.diameter ?? 3;
        const desc = describeStyleOp(d.style, [], d.toolId, toolDiameter, d.depth);
        if (desc) {
          const op = project.addOperation(desc.kind);
          const opName = `${t(STYLE_TABLE[d.style].label)} ${layer.name}`;
          const base = {
            name: opName,
            toolId: d.toolId,
            depth: d.depth,
            sourceObjects: undefined,
            sourceLayers: [`__text_${layer.id}`],
          };
          // `offset` (profile/engrave) and `frameShape` (pocket) live on
          // different op variants and never co-occur, so branch on kind to
          // keep the patch assignable to a single `OpEntry` variant.
          const patch: OpPatch =
            desc.kind === 'pocket'
              ? {
                  ...base,
                  sourceCombine: desc.sourceCombine,
                  frameShape: desc.frameShape,
                  framePaddingMm: desc.framePaddingMm,
                }
              : desc.kind === 'vcarve'
                ? { ...base, sourceCombine: desc.sourceCombine }
                : { ...base, offset: desc.offset };
          project.updateOperation(op.id, patch);
        }
      }
      project.history.commitTransaction();
      txOpen = false;
      project.sel.selectedTextLayerId = layer.id;
      onClose();
    } catch (e) {
      if (txOpen) project.cancelTransaction();
      errorMsg = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }

  function switchToEngravingFont() {
    // The ISO 3098 single-line fonts ship with the app (they are SVG 1.1
    // stroke fonts, one pass per centreline). Point the picker at the first
    // bundled single-line font instead of the old "nothing bundled" error.
    const single = BUNDLED_FONTS.find((f) => f.singleLine);
    if (!single) {
      d.useUserFont = true;
      errorMsg = t('dialog.text.error.no_engraving_font');
      return;
    }
    d.useUserFont = false;
    d.bundledFontPath = single.path;
    errorMsg = null;
    lastFontIsSingleLine = null;
    void renderPreview();
  }

  function onUserFontPick(e: Event) {
    const t = e.target as HTMLInputElement;
    const f = t.files?.[0];
    if (f) {
      userFontFile = f;
      d.userFontName = f.name;
      d.useUserFont = true;
    }
  }

  /// Discard guard — without it, ESC/backdrop/× discards typed text +
  /// a painstakingly-picked font without asking. DialogDraft owns the
  /// dirty check + the two-step confirm: the first close() on a dirty
  /// draft arms the prompt, the "Discard" button confirms for real.
  function close() {
    if (dd.requestClose()) onClose();
  }
</script>

{#if open}
  <Modal onClose={close} width="min(540px, 95vw)" ariaLabelledBy="addtext-title">
    <header>
      <h2 id="addtext-title">{t('dialog.text.title')}</h2>
      <button class="dlg-close" onclick={close} aria-label={t('common.close')}>×</button>
    </header>

    <div class="body">
      <label class="full" title={t('dialog.text.text.title')}>
        <span>{t('dialog.text.text')}</span>
        <textarea bind:value={d.text} rows="2"></textarea>
      </label>

      <fieldset class="full">
        <legend>{t('dialog.text.font')}</legend>
        <label class="row" title={t('dialog.text.font.bundled.title')}>
          <input type="radio" bind:group={d.useUserFont} value={false} />
          <div class="font-dd" class:open={fontDropdownOpen}>
            <button
              type="button"
              class="font-dd-button"
              disabled={d.useUserFont}
              aria-haspopup="listbox"
              aria-expanded={fontDropdownOpen}
              onclick={() => (fontDropdownOpen = !fontDropdownOpen)}
            >
              <span
                class="font-dd-sample"
                style:font-family={selectedBundledFont && fontsLoaded
                  ? `'${selectedBundledFont.family}', system-ui, sans-serif`
                  : 'system-ui, sans-serif'}
              >
                {FONT_SAMPLE}
              </span>
              <span class="font-dd-label">{selectedBundledFont?.label ?? '—'}</span>
              <span class="font-dd-caret">▾</span>
            </button>
            {#if fontDropdownOpen && !d.useUserFont}
              <ul class="font-dd-list" role="listbox">
                {#each BUNDLED_FONTS as f (f.path)}
                  <li
                    role="option"
                    tabindex="0"
                    aria-selected={f.path === d.bundledFontPath}
                    class:active={f.path === d.bundledFontPath}
                    onclick={() => pickBundledFont(f.path)}
                    onkeydown={(e) => {
                      // Keyboard-accessible font picker: Enter / Space
                      // commits the option, Escape closes the dropdown.
                      // Tab moves between options natively via the
                      // tabindex="0" on each li.
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        pickBundledFont(f.path);
                      } else if (e.key === 'Escape') {
                        fontDropdownOpen = false;
                      }
                    }}
                  >
                    <span
                      class="font-dd-sample"
                      style:font-family={fontsLoaded
                        ? `'${f.family}', system-ui, sans-serif`
                        : 'system-ui, sans-serif'}
                    >
                      {FONT_SAMPLE}
                    </span>
                    <span class="font-dd-label">{f.label}</span>
                  </li>
                {/each}
              </ul>
            {/if}
          </div>
        </label>
        <label class="row" title={t('dialog.text.font.custom.title')}>
          <input type="radio" bind:group={d.useUserFont} value={true} />
          <span class="picker">
            <input type="file" accept=".ttf,.otf" onchange={onUserFontPick} />
            {#if userFontFile}
              <span class="filename">{userFontFile.name}</span>
            {/if}
          </span>
        </label>
        {#if lastFontFamily}
          <p class="font-meta">
            {t('dialog.text.font.loaded')} <strong>{lastFontFamily}</strong>{lastFontIsSingleLine
              ? ` ${t('dialog.text.font.single_line_suffix')}`
              : ''}
          </p>
        {/if}
      </fieldset>

      <label title={t('dialog.text.size.title')}>
        <span>{t('dialog.text.size')}</span>
        <span class="field"
          ><input type="number" bind:value={d.sizeMm} step="0.5" min="0.1" /><span class="unit"
            >mm</span
          ></span
        >
      </label>
      <label title={t('dialog.text.width.title')}>
        <span>{t('dialog.text.width')}</span>
        <span class="field"
          ><input type="number" bind:value={d.widthPct} step="5" min="50" max="200" /><span
            class="unit">%</span
          ></span
        >
      </label>
      <label title={t('dialog.text.pos_x.title')}>
        <span>{t('dialog.text.pos_x')}</span>
        <span class="field"
          ><input type="number" bind:value={d.posX} step="1" /><span class="unit">mm</span></span
        >
      </label>
      <label title={t('dialog.text.pos_y.title')}>
        <span>{t('dialog.text.pos_y')}</span>
        <span class="field"
          ><input type="number" bind:value={d.posY} step="1" /><span class="unit">mm</span></span
        >
      </label>

      <fieldset class="full styles">
        <legend>{t('dialog.text.style')}</legend>
        <div class="grid">
          {#each Object.entries(STYLE_TABLE) as [k, spec] (k)}
            <label class="style-opt" title={t(spec.help)}>
              <input type="radio" bind:group={d.style} value={k as TextStyle} />
              <span>{t(spec.label)}</span>
            </label>
          {/each}
        </div>
      </fieldset>

      {#if styleEngravingMismatch}
        <div class="chip warn">
          <span>{t('dialog.text.engraving_mismatch')}</span>
          <button class="chip-btn" onclick={switchToEngravingFont}
            >{t('dialog.text.switch_font')}</button
          >
        </div>
      {/if}

      {#if STYLE_TABLE[d.style].toolKind != null}
        <label title={t('dialog.text.tool.title')}>
          <span>{t('dialog.text.tool')}</span>
          <select bind:value={d.toolId}>
            {#each filteredTools as tool (tool.id)}
              <option value={tool.id}
                >{tool.name} ({tool.kind}, {formatLength(
                  tool.diameter,
                  project.data.machine.unit,
                )})</option
              >
            {/each}
            {#if filteredTools.length === 0}
              <option value={0}
                >{t('dialog.text.no_tool', { kind: STYLE_TABLE[d.style].toolKind ?? '' })}</option
              >
            {/if}
          </select>
        </label>
      {/if}

      {#if STYLE_TABLE[d.style].defaultDepth != null}
        <label title={t('dialog.text.depth.title')}>
          <span>{t('dialog.text.depth')}</span>
          <span class="field"
            ><input type="number" bind:value={d.depth} step="0.1" /><span class="unit">mm</span
            ></span
          >
        </label>
      {/if}

      {#if errorMsg}
        <p class="error full">{errorMsg}</p>
      {/if}
    </div>

    <footer>
      {#if dd.confirmingDiscard}
        <span class="discard-prompt">{t('dialog.text.discard_prompt')}</span>
        <button class="btn-secondary" onclick={() => dd.cancelDiscard()}
          >{t('common.keep_editing')}</button
        >
        <button class="btn-danger" onclick={close}>{t('common.discard')}</button>
      {:else}
        <button class="btn-secondary" onclick={close}>{t('common.cancel')}</button>
        <button class="btn-primary" onclick={apply} disabled={busy}>{t('dialog.text.add')}</button>
      {/if}
    </footer>
  </Modal>
{/if}

<style>
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.5rem 0.7rem;
    border-bottom: 1px solid var(--border);
    background: var(--bg-elevated);
  }
  h2 {
    font-size: 0.95rem;
    margin: 0;
    color: var(--text-strong);
  }
  .body {
    padding: 0.7rem;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 0.5rem;
    overflow: auto;
  }
  .full {
    grid-column: 1 / -1;
  }
  label {
    display: grid;
    grid-template-columns: minmax(0, 7rem) minmax(0, 1fr);
    align-items: center;
    gap: 0.5rem;
    font-size: 0.78rem;
  }
  label.full {
    grid-template-columns: 7rem 1fr;
  }
  textarea,
  input[type='number'],
  select {
    background: var(--bg-input);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 3px;
    padding: 0.2rem 0.4rem;
    font-size: 0.8rem;
    font-family: inherit;
  }
  .field {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    min-width: 0;
  }
  .field input[type='number'] {
    flex: 1;
    min-width: 0;
    width: 100%;
  }
  textarea {
    resize: vertical;
    min-height: 2rem;
  }
  fieldset {
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 0.4rem 0.5rem;
    display: grid;
    gap: 0.3rem;
  }
  legend {
    font-size: 0.7rem;
    color: var(--text-muted);
    text-transform: uppercase;
    letter-spacing: 0.05em;
    padding: 0 0.3rem;
  }
  .row {
    grid-template-columns: auto 1fr;
    gap: 0.4rem;
  }
  .picker {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }
  .filename {
    color: var(--text-muted);
    font-size: 0.72rem;
  }
  .font-meta {
    margin: 0.1rem 0 0;
    font-size: 0.7rem;
    color: var(--text-muted);
  }
  .styles .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.2rem;
  }
  .style-opt {
    grid-template-columns: auto 1fr;
    gap: 0.4rem;
    cursor: pointer;
  }
  .chip {
    grid-column: 1 / -1;
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.3rem 0.5rem;
    border-radius: 4px;
    font-size: 0.75rem;
  }
  .chip.warn {
    background: color-mix(in srgb, var(--warn) 16%, var(--bg-elevated));
    border: 1px solid var(--warn);
    color: var(--text-strong);
  }
  .chip-btn {
    background: var(--bg-elevated);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 3px;
    padding: 0.1rem 0.4rem;
    font-size: 0.72rem;
    cursor: pointer;
  }
  /* Custom font dropdown with preview glyphs. <select> can't render
     different fonts per option, so we paint our own popover. Each row
     shows a sample of the font's actual glyphs next to its label so
     picking is visual rather than guess-from-name. */
  .font-dd {
    position: relative;
    min-width: 0;
  }
  .font-dd-button {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    align-items: center;
    gap: 0.4rem;
    width: 100%;
    background: var(--bg-input);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 3px;
    padding: 0.18rem 0.4rem;
    font-size: 0.78rem;
    text-align: left;
    cursor: pointer;
  }
  .font-dd-button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .font-dd-sample {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.95rem;
    color: var(--text-strong);
  }
  .font-dd-label {
    color: var(--text-muted);
    font-size: 0.7rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .font-dd-caret {
    color: var(--text-muted);
    font-size: 0.7rem;
  }
  .font-dd-list {
    position: absolute;
    top: 100%;
    left: 0;
    right: 0;
    margin: 4px 0 0;
    padding: 0.15rem;
    list-style: none;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: 4px;
    box-shadow: 0 6px 18px var(--shadow-modal);
    z-index: var(--z-dropdown);
    max-height: 14rem;
    overflow-y: auto;
  }
  .font-dd-list li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.4rem;
    padding: 0.35rem 0.5rem;
    border-radius: 3px;
    cursor: pointer;
    color: var(--text);
  }
  .font-dd-list li:hover {
    background: color-mix(in srgb, var(--accent) 14%, transparent);
  }
  .font-dd-list li.active {
    background: color-mix(in srgb, var(--accent) 22%, transparent);
  }
  .error {
    color: var(--error);
    font-size: 0.78rem;
    margin: 0;
  }
  input[type='radio'] {
    accent-color: var(--accent);
  }
  footer {
    display: flex;
    justify-content: flex-end;
    gap: 0.4rem;
    padding: 0.5rem 0.7rem;
    border-top: 1px solid var(--border);
    background: var(--bg-elevated);
  }
</style>
