<script lang="ts">
  /// Background (trace-over) image: load a photo or scan, place it on the
  /// stock, fade it down and trace the contours. Session-only — see
  /// `state/background-image.svelte.ts` for why it never enters the project.
  import Modal from './Modal.svelte';
  import { backgroundImage } from '../state/background-image.svelte';
  import { formatLength } from '../cam/units';
  import { project } from '../state/project.svelte';
  import { t } from '../i18n';

  interface Props {
    open: boolean;
    onClose: () => void;
  }
  let { open, onClose }: Props = $props();

  let errorMsg = $state<string | null>(null);

  async function onFile(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    errorMsg = null;
    try {
      await backgroundImage.load(file);
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  }
</script>

{#if open}
  <Modal onClose={onClose} width="min(480px, 95vw)" ariaLabelledBy="bg-title">
    <header>
      <h2 id="bg-title">{t('dialog.bg.title')}</h2>
      <button class="dlg-close" onclick={onClose} aria-label={t('common.close')}>×</button>
    </header>

    <div class="body">
      <p class="hint">{t('dialog.bg.intro')}</p>

      <label>
        <span>{t('dialog.bg.file')}</span>
        <input type="file" accept="image/*" onchange={onFile} />
      </label>

      {#if backgroundImage.state.name}
        <dl class="plan">
          <dt>{t('dialog.bg.loaded')}</dt>
          <dd>{backgroundImage.state.name}</dd>
          <dt>{t('dialog.bg.size')}</dt>
          <dd>
            {formatLength(backgroundImage.state.widthMm, project.data.machine.unit)} ×
            {formatLength(backgroundImage.state.heightMm, project.data.machine.unit)}
          </dd>
        </dl>

        <div class="grid2">
          <label>
            <span>{t('dialog.bg.pos_x')}</span>
            <span class="num"
              ><input type="number" step="1" bind:value={backgroundImage.state.x} /><span
                class="unit">mm</span
              ></span
            >
          </label>
          <label>
            <span>{t('dialog.bg.pos_y')}</span>
            <span class="num"
              ><input type="number" step="1" bind:value={backgroundImage.state.y} /><span
                class="unit">mm</span
              ></span
            >
          </label>
          <label>
            <span>{t('dialog.bg.width')}</span>
            <span class="num"
              ><input type="number" min="1" step="1" bind:value={backgroundImage.state.widthMm} /><span
                class="unit">mm</span
              ></span
            >
          </label>
          <label>
            <span>{t('dialog.bg.rotation')}</span>
            <span class="num"
              ><input
                type="number"
                min="-180"
                max="180"
                step="1"
                bind:value={backgroundImage.state.rotationDeg}
              /><span class="unit">°</span></span
            >
          </label>
        </div>

        <label>
          <span>{t('dialog.bg.opacity')}</span>
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            bind:value={backgroundImage.state.opacity}
          />
        </label>

        <label class="row">
          <input type="checkbox" bind:checked={backgroundImage.state.visible} />
          <span>{t('dialog.bg.visible')}</span>
        </label>
      {/if}

      {#if errorMsg}
        <div class="chip err">{errorMsg}</div>
      {/if}
    </div>

    <footer>
      {#if backgroundImage.state.name}
        <button class="btn-secondary" onclick={() => backgroundImage.clear()}>
          {t('dialog.bg.remove')}
        </button>
      {/if}
      <button class="btn-primary" onclick={onClose}>{t('common.done')}</button>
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
