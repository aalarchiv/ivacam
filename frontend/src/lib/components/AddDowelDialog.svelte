<script lang="ts">
  /// Add Dowel (Dübel) — Estlcam's dowel-indexing workflow, scoped to what
  /// the 3-axis pipeline can do today: a row of dowel holes on the stock.
  ///
  /// The dialog generates the hole circles as a small SVG, imports it as an
  /// extra drawing layer (ADD semantics — the user's own drawing stays) and
  /// creates a Drill op pointed only at the new objects (global chain ids).
  import Modal from './Modal.svelte';
  import { project } from '../state/project.svelte';
  import { t } from '../i18n';
  import { formatLength } from '../cam/units';
  import { defaultClient } from '../api/http';
  import { circlesSvg, closestTool, dowelPositions, pinPositions } from '../cam/dowel';

  interface Props {
    open: boolean;
    onClose: () => void;
  }
  let { open, onClose }: Props = $props();

  let diameterMm = $state(8);
  let depthMm = $state(12);
  let count = $state(3);
  let spacingMm = $state(32);
  let startX = $state(20);
  let startY = $state(20);
  let angleDeg = $state(0);
  let makePins = $state(false);
  let pinDiameter = $state(7.8);
  let pinOffset = $state(25);
  let busy = $state(false);
  let errorMsg = $state<string | null>(null);

  const drillTools = $derived(project.data.tools.filter((tl) => tl.kind === 'drill'));
  const pick = $derived(closestTool(drillTools, diameterMm));
  const positions = $derived(dowelPositions({ count, spacingMm, startX, startY, angleDeg }));
  const rowLength = $derived((positions.length - 1) * spacingMm);
  const pinPos = $derived(makePins ? pinPositions(positions, pinOffset, angleDeg) : []);

  async function apply() {
    if (busy) return;
    busy = true;
    errorMsg = null;
    try {
      const holeDia = pick.tool?.diameter ?? diameterMm;
      const circles = [
        ...positions.map((p) => ({ x: p.x, y: p.y, d: holeDia })),
        ...pinPos.map((p) => ({ x: p.x, y: p.y, d: pinDiameter })),
      ];
      const svg = circlesSvg(circles);
      const file = new File([svg], 'Duebel.svg', { type: 'image/svg+xml' });
      const res = await defaultClient().importFile(file);
      // combineImports namespaces chain ids by the running maximum, so the
      // new import's objects are the next ids after the current maximum.
      const base = Math.max(0, ...(project.transformedImport?.object_meta ?? []).map((m) => m.id));
      const ids = res.object_meta.map((m) => base + m.id);
      const holeIds = ids.slice(0, positions.length);
      const pinIds = ids.slice(positions.length);
      project.addImported(res, 'Duebel.svg');
      project.history.beginTransaction('Dübel');
      try {
        const op = project.addOperation('drill');
        project.updateOperation(op.id, {
          name: `Dübel ⌀${holeDia.toFixed(1)}`,
          toolId: pick.tool?.id ?? op.toolId,
          sourceLayers: null,
          sourceObjects: holeIds,
          depth: -Math.abs(depthMm),
        });
        if (makePins && pinIds.length > 0) {
          const mill =
            project.data.tools.find((tl) => tl.kind === 'endmill') ?? project.data.tools[0] ?? null;
          const pinOp = project.addOperation('profile');
          project.updateOperation(pinOp.id, {
            name: `Passstifte ⌀${pinDiameter.toFixed(1)}`,
            toolId: mill?.id ?? pinOp.toolId,
            sourceLayers: null,
            sourceObjects: pinIds,
            depth: -(Math.abs(project.data.stock.thickness) + 0.2),
            offset: 'outside',
          });
        }
        project.history.commitTransaction();
      } catch (e) {
        project.cancelTransaction();
        throw e;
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
  <Modal {onClose} width="min(520px, 95vw)" ariaLabelledBy="dowel-title">
    <header>
      <h2 id="dowel-title">{t('dialog.dowel.title')}</h2>
      <button class="dlg-close" onclick={onClose} aria-label={t('common.close')}>×</button>
    </header>

    <div class="body">
      <p class="hint">{t('dialog.dowel.intro')}</p>

      <label>
        <span>{t('dialog.dowel.diameter')}</span>
        <span class="num"
          ><input type="number" min="2" step="1" bind:value={diameterMm} /><span class="unit"
            >mm</span
          ></span
        >
      </label>
      <label>
        <span>{t('dialog.dowel.depth')}</span>
        <span class="num"
          ><input type="number" min="1" step="1" bind:value={depthMm} /><span class="unit">mm</span
          ></span
        >
      </label>

      <div class="grid2">
        <label>
          <span>{t('dialog.dowel.count')}</span>
          <input type="number" min="1" step="1" bind:value={count} />
        </label>
        <label>
          <span>{t('dialog.dowel.spacing')}</span>
          <span class="num"
            ><input type="number" min="1" step="1" bind:value={spacingMm} /><span class="unit"
              >mm</span
            ></span
          >
        </label>
        <label>
          <span>{t('dialog.dowel.start_x')}</span>
          <span class="num"
            ><input type="number" step="1" bind:value={startX} /><span class="unit">mm</span></span
          >
        </label>
        <label>
          <span>{t('dialog.dowel.start_y')}</span>
          <span class="num"
            ><input type="number" step="1" bind:value={startY} /><span class="unit">mm</span></span
          >
        </label>
        <label>
          <span>{t('dialog.dowel.angle')}</span>
          <span class="num"
            ><input type="number" min="-180" max="180" step="5" bind:value={angleDeg} /><span
              class="unit">°</span
            ></span
          >
        </label>
      </div>

      <label class="row">
        <input type="checkbox" bind:checked={makePins} />
        <span>{t('dialog.dowel.pins')}</span>
      </label>
      {#if makePins}
        <div class="grid2">
          <label>
            <span>{t('dialog.dowel.pin_diameter')}</span>
            <span class="num"
              ><input type="number" min="1" step="0.1" bind:value={pinDiameter} /><span class="unit"
                >mm</span
              ></span
            >
          </label>
          <label>
            <span>{t('dialog.dowel.pin_offset')}</span>
            <span class="num"
              ><input type="number" min="1" step="1" bind:value={pinOffset} /><span class="unit"
                >mm</span
              ></span
            >
          </label>
        </div>
      {/if}

      <dl class="plan">
        <dt>{t('dialog.dowel.holes')}</dt>
        <dd>{positions.length}</dd>
        <dt>{t('dialog.dowel.row_length')}</dt>
        <dd>{formatLength(rowLength, project.data.machine.unit)}</dd>
        {#if makePins}
          <dt>{t('dialog.dowel.pins_count')}</dt>
          <dd>{pinPos.length}</dd>
        {/if}
        <dt>{t('dialog.dowel.tool')}</dt>
        <dd>
          {pick.tool ? `${pick.tool.name} (⌀${pick.tool.diameter})` : t('dialog.dowel.no_tool')}
        </dd>
      </dl>

      {#if pick.tool && pick.deviationMm > 0.2}
        <div class="chip warn">
          {t('dialog.dowel.tool_deviation', {
            wanted: diameterMm,
            actual: pick.tool.diameter,
          })}
        </div>
      {/if}
      {#if errorMsg}
        <div class="chip err">{errorMsg}</div>
      {/if}
    </div>

    <footer>
      <button class="btn-secondary" onclick={onClose}>{t('common.cancel')}</button>
      <button class="btn-primary" disabled={busy || !pick.tool} onclick={apply}>
        {t('dialog.dowel.add')}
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
  label.row {
    display: flex;
    align-items: center;
    gap: 8px;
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
