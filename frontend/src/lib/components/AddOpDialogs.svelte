<script lang="ts">
  /// Hosts the "generator" dialogs that are opened from the operations
  /// picker but create their own geometry + op (miter, dowel, QR). Kept out
  /// of OperationsList so that component stays within its size budget.
  export type AddOpDialogKind = 'miter' | 'dowel' | 'qr';

  type MiterComp = typeof import('./AddMiterDialog.svelte').default;
  type DowelComp = typeof import('./AddDowelDialog.svelte').default;
  type QrComp = typeof import('./AddQrDialog.svelte').default;

  interface Props {
    which: AddOpDialogKind | null;
    onClose: () => void;
  }
  let { which, onClose }: Props = $props();

  let Miter = $state<MiterComp | null>(null);
  let Dowel = $state<DowelComp | null>(null);
  let Qr = $state<QrComp | null>(null);

  $effect(() => {
    if (which === 'miter' && !Miter) {
      void import('./AddMiterDialog.svelte').then((m) => (Miter = m.default));
    }
    if (which === 'dowel' && !Dowel) {
      void import('./AddDowelDialog.svelte').then((m) => (Dowel = m.default));
    }
    if (which === 'qr' && !Qr) {
      void import('./AddQrDialog.svelte').then((m) => (Qr = m.default));
    }
  });
</script>

{#if which === 'miter' && Miter}
  {@const C = Miter}
  <C open={true} {onClose} />
{:else if which === 'dowel' && Dowel}
  {@const C = Dowel}
  <C open={true} {onClose} />
{:else if which === 'qr' && Qr}
  {@const C = Qr}
  <C open={true} {onClose} />
{/if}
