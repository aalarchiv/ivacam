<script lang="ts">
  /// Add Miter (Gehrung) — Estlcam's miter-edge workflow.
  ///
  /// Builds a *chamfer* operation from a face angle + depth instead of a
  /// chamfer width: the dialog derives the width (`depth / tan(angle)`),
  /// tells the user which V-bit cone the angle needs, and warns when the
  /// selected bit cannot produce it (or is too small to reach the width).
  /// The cut itself is the existing chamfer op — constant Z along the
  /// selected closed contour, cone forming the bevel.
  import Modal from './Modal.svelte';
  import { project } from '../state/project.svelte';
  import { t } from '../i18n';
  import { formatLength } from '../cam/units';
  import { miterToolMismatch, planMiter, steppedMiterPasses } from '../cam/miter';

  interface Props {
    open: boolean;
    onClose: () => void;
  }
  let { open, onClose }: Props = $props();

  let faceAngle = $state(45);
  let depthMm = $state(5);
  let toolId = $state<number | null>(null);
  /// 'vbit' = ein Durchgang mit passendem V-Bit (Standard),
  /// 'stepped' = gestuft mit einem Schaftfräser, beliebiger Winkel (O-319).
  let mode = $state<'vbit' | 'stepped'>('vbit');
  let stepdownMm = $state(0.5);

  const endmills = $derived(project.data.tools.filter((tl) => tl.kind === 'endmill'));
  const endTool = $derived(endmills.find((tl) => tl.id === toolId) ?? endmills[0] ?? null);
  const stepped = $derived(
    steppedMiterPasses({
      faceAngleDeg: faceAngle,
      depthMm,
      stepdownMm,
      toolRadiusMm: (endTool?.diameter ?? 3) / 2,
    }),
  );

  /// Tools with a cone: V-bits first, then anything else that carries a tip
  /// angle. A plain endmill cannot cut a miter.
  const coneTools = $derived(
    project.data.tools.filter((tl) => tl.kind === 'v_bit' || (tl.tipAngleDeg ?? 0) > 0),
  );

  const tool = $derived(
    coneTools.find((tl) => tl.id === toolId) ??
      coneTools[0] ??
      project.data.tools.find((tl) => tl.id === toolId) ??
      null,
  );

  const plan = $derived(
    planMiter({
      faceAngleDeg: faceAngle,
      depthMm,
      tipAngleDeg: tool?.tipAngleDeg ?? 60,
      tipDiameterMm: tool?.tipDiameter ?? 0,
      toolDiameterMm: tool?.diameter ?? 6,
    }),
  );

  const mismatch = $derived(miterToolMismatch(plan));
  const selected = $derived(project.sel.selectedObjects.size);

  $effect(() => {
    if (toolId == null && coneTools.length > 0) toolId = coneTools[0].id;
  });

  function applyStepped() {
    if (!endTool || stepped.length === 0) return;
    project.history.beginTransaction('Gehrung (gestuft)');
    try {
      for (let i = 0; i < stepped.length; i++) {
        const st = stepped[i];
        const op = project.addOperation('profile');
        project.updateOperation(op.id, {
          name: `Gehrung ${Math.round(faceAngle)}° ${i + 1}/${stepped.length}`,
          toolId: endTool.id,
          depth: Math.max(-0.05, st.zMm),
          sourceObjects: selected > 0 ? [...project.sel.selectedObjects] : undefined,
          offset: 'inside',
          stockToLeaveMm: st.stockToLeaveMm,
          group: 'Gehrung',
        });
      }
      project.history.commitTransaction();
      onClose();
    } catch (e) {
      project.cancelTransaction();
      throw e;
    }
  }

  function apply() {
    if (mode === 'stepped') {
      applyStepped();
      return;
    }
    if (!tool) return;
    project.history.beginTransaction('Gehrung');
    try {
      const op = project.addOperation('chamfer');
      const width = Math.max(0.05, plan.effectiveWidthMm);
      project.updateOperation(op.id, {
        name: `Gehrung ${Math.round(faceAngle)}°`,
        toolId: tool.id,
        depth: -Math.max(0.05, plan.effectiveDepthMm),
        sourceObjects: selected > 0 ? [...project.sel.selectedObjects] : undefined,
        chamferWidthMm: width,
        chamferFinishPass: false,
      });
      project.history.commitTransaction();
      onClose();
    } catch (e) {
      project.cancelTransaction();
      throw e;
    }
  }
</script>

{#if open}
  <Modal {onClose} width="min(520px, 95vw)" ariaLabelledBy="miter-title">
    <header>
      <h2 id="miter-title">{t('dialog.miter.title')}</h2>
      <button class="dlg-close" onclick={onClose} aria-label={t('common.close')}>×</button>
    </header>

    <div class="body">
      <p class="hint">{t('dialog.miter.intro')}</p>

      <label>
        <span>{t('dialog.miter.mode')}</span>
        <select bind:value={mode}>
          <option value="vbit">{t('dialog.miter.mode.vbit')}</option>
          <option value="stepped">{t('dialog.miter.mode.stepped')}</option>
        </select>
      </label>

      <div class="grid2">
        <label>
          <span>{t('dialog.miter.angle')}</span>
          <span class="num"
            ><input type="number" min="1" max="89" step="1" bind:value={faceAngle} /><span
              class="unit">°</span
            ></span
          >
        </label>
        <label>
          <span>{t('dialog.miter.depth')}</span>
          <span class="num"
            ><input type="number" min="0.1" step="0.5" bind:value={depthMm} /><span class="unit"
              >mm</span
            ></span
          >
        </label>
      </div>

      {#if mode === 'stepped'}
        <div class="grid2">
          <label>
            <span>{t('dialog.miter.stepdown')}</span>
            <span class="num"
              ><input type="number" min="0.05" step="0.05" bind:value={stepdownMm} /><span
                class="unit">mm</span
              ></span
            >
          </label>
          <label>
            <span>{t('dialog.miter.passes')}</span>
            <input type="number" readonly value={stepped.length} />
          </label>
        </div>
      {/if}

      <label>
        <span>{t('dialog.miter.tool')}</span>
        <select bind:value={toolId}>
          {#each mode === 'stepped' ? endmills : coneTools as tl (tl.id)}
            <option value={tl.id}
              >{tl.name} ({formatLength(tl.diameter, project.data.machine.unit)}, {tl.tipAngleDeg ??
                60}°)</option
            >
          {/each}
          {#if (mode === 'stepped' ? endmills : coneTools).length === 0}
            <option value={null}>{t('dialog.miter.no_tool')}</option>
          {/if}
        </select>
      </label>

      <dl class="plan">
        <dt>{t('dialog.miter.width')}</dt>
        <dd>{formatLength(plan.widthMm, project.data.machine.unit)}</dd>
        <dt>{t('dialog.miter.tip_needed')}</dt>
        <dd>{plan.requiredTipAngleDeg.toFixed(0)}°</dd>
        <dt>{t('dialog.miter.source')}</dt>
        <dd>
          {selected > 0
            ? t('dialog.miter.source_selection', { n: selected })
            : t('dialog.miter.source_all')}
        </dd>
      </dl>

      {#if mode === 'stepped'}
        <div class="chip hint">{t('dialog.miter.stepped_hint', { n: stepped.length })}</div>
      {:else if plan.capped}
        <div class="chip warn">
          {t('dialog.miter.capped', {
            width: formatLength(plan.effectiveWidthMm, project.data.machine.unit),
          })}
        </div>
      {/if}
      {#if mode === 'vbit' && mismatch}
        <div class="chip warn">
          {t('dialog.miter.mismatch', { angle: plan.requiredTipAngleDeg.toFixed(0) })}
        </div>
      {/if}
    </div>

    <footer>
      <button class="btn-secondary" onclick={onClose}>{t('common.cancel')}</button>
      <button class="btn-primary" disabled={!tool} onclick={apply}>
        {t('dialog.miter.add')}
      </button>
    </footer>
  </Modal>
{/if}

<style>
  .body {
    display: grid;
    gap: 12px;
    padding: 16px;
  }
  .grid2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }
  label {
    display: grid;
    gap: 4px;
    font-size: 13px;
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
  .hint {
    margin: 0;
    font-size: 13px;
    opacity: 0.8;
  }
  .chip {
    font-size: 12px;
    padding: 6px 8px;
    border-radius: 6px;
  }
  .chip.warn {
    background: rgba(200, 140, 0, 0.15);
    border: 1px solid rgba(200, 140, 0, 0.45);
  }
  footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 12px 16px 16px;
  }
</style>
