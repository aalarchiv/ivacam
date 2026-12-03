<script lang="ts">
  /// Add QR — data becomes cuttable / engravable geometry.
  ///
  /// Encodes the text into a QR matrix, emits the dark modules as merged SVG
  /// rectangles, imports that as its own layer (ADD semantics, like the dowel
  /// generator) and creates a Pocket (milled modules) or Engrave op on the
  /// new objects only.
  import Modal from './Modal.svelte';
  import { project } from '../state/project.svelte';
  import { t } from '../i18n';
  import { formatLength } from '../cam/units';
  import { defaultClient } from '../api/http';
  import { planQr, qrSvg, type QrEc } from '../cam/qr';

  interface Props {
    open: boolean;
    onClose: () => void;
  }
  let { open, onClose }: Props = $props();

  let data = $state('https://rossmann-volxheim.de');
  let moduleMm = $state(1);
  let ec = $state<QrEc>('M');
  let quiet = $state(true);
  let originX = $state(10);
  let originY = $state(10);
  let style = $state<'pocket' | 'engrave' | 'none'>('pocket');
  let toolId = $state<number | null>(null);
  let busy = $state(false);
  let errorMsg = $state<string | null>(null);

  const quietModules = $derived(quiet ? 4 : 0);
  const plan = $derived(
    data.trim().length > 0 ? planQr(data, moduleMm, ec, quietModules) : null,
  );

  const tools = $derived(
    project.data.tools.filter((tl) => tl.kind === (style === 'engrave' ? 'engraver' : 'endmill')),
  );
  const tool = $derived(tools.find((tl) => tl.id === toolId) ?? tools[0] ?? null);

  $effect(() => {
    if (style !== 'none' && toolId == null && tools.length > 0) toolId = tools[0].id;
  });

  async function apply() {
    if (!plan || busy) return;
    busy = true;
    errorMsg = null;
    try {
      const svg = qrSvg(plan, moduleMm, originX, originY, quietModules);
      const file = new File([svg], 'QR.svg', { type: 'image/svg+xml' });
      const res = await defaultClient().importFile(file);
      const base = Math.max(
        0,
        ...(project.transformedImport?.object_meta ?? []).map((m) => m.id),
      );
      const ids = res.object_meta.map((m) => base + m.id);
      project.addImported(res, 'QR.svg');
      if (style !== 'none') {
        project.history.beginTransaction('QR');
        try {
          const op = project.addOperation(style === 'engrave' ? 'engrave' : 'pocket');
          project.updateOperation(op.id, {
            name: `QR ${data.trim().slice(0, 24)}`,
            toolId: tool?.id ?? op.toolId,
            sourceLayers: null,
            sourceObjects: ids,
            depth: style === 'engrave' ? -0.5 : -1.5,
            ...(style === 'engrave' ? { offset: 'on' as const } : {}),
          });
          project.history.commitTransaction();
        } catch (e) {
          project.cancelTransaction();
          throw e;
        }
      }
      onClose();
    } catch (e) {
      errorMsg = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }
</script>

{#if open}
  <Modal onClose={onClose} width="min(540px, 95vw)" ariaLabelledBy="qr-title">
    <header>
      <h2 id="qr-title">{t('dialog.qr.title')}</h2>
      <button class="dlg-close" onclick={onClose} aria-label={t('common.close')}>×</button>
    </header>

    <div class="body">
      <label class="full">
        <span>{t('dialog.qr.data')}</span>
        <textarea rows="2" bind:value={data}></textarea>
      </label>

      <div class="grid2">
        <label>
          <span>{t('dialog.qr.module')}</span>
          <span class="num"
            ><input type="number" min="0.2" step="0.1" bind:value={moduleMm} /><span class="unit"
              >mm</span
            ></span
          >
        </label>
        <label>
          <span>{t('dialog.qr.ec')}</span>
          <select bind:value={ec}>
            <option value="L">L (7 %)</option>
            <option value="M">M (15 %)</option>
            <option value="Q">Q (25 %)</option>
            <option value="H">H (30 %)</option>
          </select>
        </label>
        <label>
          <span>{t('dialog.qr.origin_x')}</span>
          <span class="num"
            ><input type="number" step="1" bind:value={originX} /><span class="unit">mm</span></span
          >
        </label>
        <label>
          <span>{t('dialog.qr.origin_y')}</span>
          <span class="num"
            ><input type="number" step="1" bind:value={originY} /><span class="unit">mm</span></span
          >
        </label>
      </div>

      <label class="row">
        <input type="checkbox" bind:checked={quiet} />
        <span>{t('dialog.qr.quiet')}</span>
      </label>

      <label>
        <span>{t('dialog.qr.style')}</span>
        <select bind:value={style}>
          <option value="pocket">{t('dialog.qr.style.pocket')}</option>
          <option value="engrave">{t('dialog.qr.style.engrave')}</option>
          <option value="none">{t('dialog.qr.style.none')}</option>
        </select>
      </label>

      {#if style !== 'none'}
        <label>
          <span>{t('dialog.qr.tool')}</span>
          <select bind:value={toolId}>
            {#each tools as tl (tl.id)}
              <option value={tl.id}
                >{tl.name} ({formatLength(tl.diameter, project.data.machine.unit)})</option
              >
            {/each}
            {#if tools.length === 0}
              <option value={null}>{t('dialog.qr.no_tool')}</option>
            {/if}
          </select>
        </label>
      {/if}

      {#if plan}
        <dl class="plan">
          <dt>{t('dialog.qr.modules')}</dt>
          <dd>{plan.modules} × {plan.modules}</dd>
          <dt>{t('dialog.qr.size')}</dt>
          <dd>{formatLength(plan.sizeMm, project.data.machine.unit)}</dd>
          <dt>{t('dialog.qr.rects')}</dt>
          <dd>{plan.runs.length}</dd>
        </dl>
      {/if}

      {#if errorMsg}
        <div class="chip err">{errorMsg}</div>
      {/if}
    </div>

    <footer>
      <button class="btn-secondary" onclick={onClose}>{t('common.cancel')}</button>
      <button class="btn-primary" disabled={busy || !plan} onclick={apply}>
        {t('dialog.qr.add')}
      </button>
    </footer>
  </Modal>
{/if}

<style>
  .body {
    display: grid;
    gap: 10px;
    padding: 16px;
  }
  .grid2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }
  label {
    display: grid;
    gap: 4px;
    font-size: 13px;
  }
  label.row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .num {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  input[type='number'] {
    width: 90px;
  }
  .unit {
    opacity: 0.7;
  }
  .plan {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 4px 12px;
    margin: 0;
    font-size: 13px;
  }
  .plan dt {
    opacity: 0.7;
  }
  .plan dd {
    margin: 0;
    font-variant-numeric: tabular-nums;
  }
  .chip {
    font-size: 12px;
    padding: 6px 8px;
    border-radius: 6px;
  }
  .chip.err {
    background: rgba(200, 40, 40, 0.15);
    border: 1px solid rgba(200, 40, 40, 0.45);
  }
  footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 12px 16px 16px;
  }
</style>
