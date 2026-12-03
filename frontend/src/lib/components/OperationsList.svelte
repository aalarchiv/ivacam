<script lang="ts">
  /// Operations list — ordered flat list of CAM operations the program
  /// runs. Each row shows an enabled checkbox, kind icon, name, tool,
  /// status badge, duplicate, and delete affordance. Click selects the
  /// op (drives the inline OpPropertiesPanel). Drag the grip to
  /// reorder.
  import { project, type OpEntry } from '../state/project.svelte';
  import { longpressTooltip } from '../actions/longpress-tooltip';
  import { opSourceCss } from '../state/op-color';
  import { warningFocus } from '../state/warning-focus.svelte';
  import { isProgramOnlyOp } from '../state/op_types';
  import OpPropertiesPanel from './OpPropertiesPanel.svelte';
  import AddOpDialogs from './AddOpDialogs.svelte';
  import OpKindPicker, {
    KIND_ICON,
    kindLabel,
    pickerHelp,
    type PickerKind,
  } from './OpKindPicker.svelte';
  import { t, type MsgKey } from '../i18n';
  import { warningMessage } from './warning-display';

  interface Props {
    /// Accordion-controlled by the sidebar parent. `active` =
    /// expanded; clicking the header asks the parent to activate.
    active: boolean;
    onActivate: () => void;
  }
  let { active, onActivate }: Props = $props();

  let pickerOpen = $state(false);
  let dragId = $state<number | null>(null);
  let dragOverId = $state<number | null>(null);

  /// Two-sided (flip-stock) view state. When the stock carries a flip
  /// registration the flat list is partitioned into Front / Back sections
  /// (matching how the two-sided emit `.retain`s ops per face and runs one
  /// program each), with an All/Front/Back filter chip. Single-sided
  /// projects — the common case — see none of this: `twoSided` is false so
  /// the list renders exactly as before.
  type SideFilter = 'all' | 'front' | 'back';
  let sideFilter = $state<SideFilter>('all');
  const SIDE_FILTERS: { value: SideFilter; labelKey: MsgKey }[] = [
    { value: 'all', labelKey: 'oplist.filter.all' },
    { value: 'front', labelKey: 'oplist.side.front' },
    { value: 'back', labelKey: 'oplist.side.back' },
  ];
  /// Front is stored as `undefined` (the wire omits it), so anything not
  /// explicitly 'back' reads as front.
  function opSide(op: OpEntry): 'front' | 'back' {
    return op.side === 'back' ? 'back' : 'front';
  }
  const twoSided = $derived(project.data.stock.flip != null);
  const frontOps = $derived(project.data.operations.filter((o) => opSide(o) === 'front'));
  const backOps = $derived(project.data.operations.filter((o) => opSide(o) === 'back'));
  /// The ops actually rendered (and navigated by the keyboard), in display
  /// order. Single-sided: raw program order. Two-sided: front group then
  /// back group, honouring the active filter chip. Reorder still targets the
  /// GLOBAL array by op id, so grouping never corrupts program order.
  const visibleOps = $derived.by(() => {
    if (!twoSided) return project.data.operations;
    if (sideFilter === 'front') return frontOps;
    if (sideFilter === 'back') return backOps;
    return [...frontOps, ...backOps];
  });

  function toolName(toolId: number): string {
    const tool = project.data.tools.find((x) => x.id === toolId);
    return tool ? tool.name : t('oplist.tool_missing', { id: toolId });
  }

  /// Per-render Set lookups for source-id / layer validity. Lifted out
  /// of statusFor() so a 5000-object DXF doesn't re-build them N times.
  /// Reads `transformedImport` so all imports' objects and layers are
  /// visible (combineImports namespaces object ids; layers union by name).
  let importedObjectsSet = $derived(
    project.transformedImport?.objects
      ? new Set(project.transformedImport.objects)
      : new Set<number>(),
  );
  let importedLayersSet = $derived.by(() => {
    const set = project.transformedImport?.layers
      ? new Set(project.transformedImport.layers.map((l) => l.name))
      : new Set<string>();
    // Synthetic text-layer geometry (`__text_<id>`) is rendered from the
    // project's TextLayers at pipeline time, not present in the imported
    // drawing's layer list — but an op sourcing it is perfectly valid.
    // Include those names so a text op (the default source AddTextDialog
    // seeds) doesn't read as an orphaned source / false ⚠ warning.
    for (const t of project.data.textLayers) set.add(`__text_${t.id}`);
    return set;
  });

  /// Orphan-source diagnostics for an op. Returns the object ids
  /// or layer names that the op points at but that the current import
  /// doesn't carry. Used by both the status chip and the inline
  /// 'Re-pick' shortcut on the row.
  function orphansFor(op: OpEntry): { objectIds: number[]; layers: string[] } {
    const objectIds = op.sourceObjects?.filter((id) => !importedObjectsSet.has(id)) ?? [];
    const layers = op.sourceLayers?.filter((l) => !importedLayersSet.has(l)) ?? [];
    return { objectIds, layers };
  }

  /// Replace this op's sourceObjects with the currently-selected
  /// objects. Convenience for the orphan recovery flow: after a source
  /// re-import that changed object ids, the user selects the new
  /// equivalents and clicks 'Re-pick'.
  function repickFromSelection(opId: number) {
    if (project.sel.selectedObjects.size === 0) return;
    project.updateOperation(opId, {
      sourceObjects: [...project.sel.selectedObjects],
      sourceLayers: null,
    });
  }

  function statusFor(op: OpEntry): { label: string; tone: 'ok' | 'warn' | 'bad'; reason: string } {
    // Program-only ops (Pause, Homing, Probe, CycleMarker,
    // GcodeInclude) carry no tool / source / geometry by design.
    // They emit a small fixed gcode sequence (M0, G28, G38.2, a
    // comment marker, or an included file) and never touch a
    // spindle / cutter. The standard validation chain below would
    // mark them red for 'Tool #0 missing'. Short-circuit to OK so
    // the row reads as a deliberate program-flow building block
    // instead of a config error.
    if (op.kind === 'pause') {
      return {
        label: '✓',
        tone: 'ok',
        reason: t('oplist.status.pause'),
      };
    }
    if (op.kind === 'homing') {
      return {
        label: '✓',
        tone: 'ok',
        reason: t('oplist.status.homing'),
      };
    }
    if (op.kind === 'probe') {
      return {
        label: '✓',
        tone: 'ok',
        reason: t('oplist.status.probe'),
      };
    }
    if (op.kind === 'cycle_marker') {
      return {
        label: '✓',
        tone: 'ok',
        reason: t('oplist.status.cycle_marker'),
      };
    }
    if (op.kind === 'gcode_include') {
      return {
        label: '✓',
        tone: 'ok',
        reason: t('oplist.status.gcode_include'),
      };
    }
    if (!project.data.tools.find((tool) => tool.id === op.toolId)) {
      return {
        label: '✘',
        tone: 'bad',
        reason: t('oplist.status.tool_missing', { id: op.toolId }),
      };
    }
    if (!project.transformedImport) {
      return {
        label: '⚠',
        tone: 'warn',
        reason: t('oplist.status.no_drawing'),
      };
    }
    if (op.sourceObjects && op.sourceObjects.length > 0) {
      const missing = op.sourceObjects.filter((id) => !importedObjectsSet.has(id));
      if (missing.length > 0) {
        return {
          label: '⚠',
          tone: 'warn',
          reason: t('oplist.status.orphan_objects', { count: missing.length }),
        };
      }
    }
    if (op.sourceLayers && op.sourceLayers.length > 0) {
      const missing = op.sourceLayers.filter((l) => !importedLayersSet.has(l));
      if (missing.length > 0) {
        return {
          label: '⚠',
          tone: 'warn',
          reason: t('oplist.status.orphan_layers', { layers: missing.join(', ') }),
        };
      }
    }
    if (project.data.dirty) {
      return {
        label: '⚠',
        tone: 'warn',
        reason: t('oplist.status.dirty'),
      };
    }
    if (!project.gen.generated) {
      return {
        label: '·',
        tone: 'warn',
        reason: t('oplist.status.not_generated'),
      };
    }
    const opWarnings = (project.gen.generated.warnings ?? []).filter((w) => w.op_id === op.id);
    if (opWarnings.length > 0) {
      const bad = opWarnings.find(
        (w) => w.kind === 'tool_kind_mismatch' || w.kind === 'tool_geometry_impossible',
      );
      const reason = opWarnings.map((w) => warningMessage(w, t)).join('\n');
      return bad ? { label: '✘', tone: 'bad', reason } : { label: '⚠', tone: 'warn', reason };
    }
    return { label: '✓', tone: 'ok', reason: t('oplist.status.up_to_date') };
  }

  /// True when this op has at least one warning that's listed in
  /// the warnings panel (pipeline `generated.warnings` keyed by op_id),
  /// so the status badge can act as a "show it in the panel" button.
  /// Status tones from non-panel reasons (missing tool, orphan source)
  /// stay a plain tooltip — there's nothing to reveal in the panel.
  function opHasPanelWarning(op: OpEntry): boolean {
    return (project.gen.generated?.warnings ?? []).some((w) => w.op_id === op.id);
  }

  function selectOp(id: number) {
    const wasSelected = project.sel.selectedOpId === id;
    project.sel.selectedOpId = wasSelected ? null : id;
    if (!wasSelected) {
      // Highlight the op's source objects on the canvas so the
      // user can see what this op will cut. Only act when sourceObjects
      // is explicitly set — when undefined the op runs over "all" or
      // "all in these layers", and overwriting the canvas selection
      // with that potentially-huge set would surprise mid-edit.
      const op = project.data.operations.find((o) => o.id === id);
      if (op?.sourceObjects && op.sourceObjects.length > 0) {
        project.selectObjects(op.sourceObjects, 'replace');
      }
      queueMicrotask(() => {
        const row = document.querySelector(`[data-op-row-id="${id}"]`) as HTMLElement | null;
        row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
    }
  }

  let addDialog = $state<import('./AddOpDialogs.svelte').AddOpDialogKind | null>(null);

  function pick(kind: PickerKind) {
    if (kind === 'qr' || kind === 'dowel' || kind === 'miter') {
      pickerOpen = false;
      addDialog = kind;
      return;
    }
    if (kind === 'pocket_outside') {
      addPocketOutside();
    } else {
      project.addOperation(kind);
    }
    pickerOpen = false;
  }

  /// Pocket-Outside is the only kind whose default params need more
  /// than `addOperation` provides — pre-wire the SourceCombine +
  /// frame_shape so the pipeline auto-derives a rectangular frame from
  /// the current selection at generate time.
  function addPocketOutside() {
    if (project.sel.selectedObjects.size === 0) return;
    const endmill = project.data.tools.find((t) => t.kind === 'endmill') ?? project.data.tools[0];
    const toolDiameter = endmill?.diameter ?? 3;
    project.history.beginTransaction('Add Pocket Outside');
    try {
      const op = project.addOperation('pocket');
      project.updateOperation(op.id, {
        name: 'Pocket Outside',
        toolId: endmill?.id ?? op.toolId,
        sourceLayers: null,
        sourceObjects: [...project.sel.selectedObjects],
        sourceCombine: 'difference',
        frameShape: 'rectangle',
        framePaddingMm: 3 * toolDiameter,
        frameCornerRadiusMm: undefined,
      });
      project.history.commitTransaction();
    } catch (e) {
      project.cancelTransaction();
      throw e;
    }
  }

  function onDragStart(e: DragEvent, id: number) {
    dragId = id;
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      // WebKit requires a setData call on dragstart for `drop` to fire.
      try {
        e.dataTransfer.setData('text/plain', String(id));
      } catch {
        /* old engines may throw inside drag handlers; harmless */
      }
    }
  }
  function onDragOver(e: DragEvent, id: number) {
    if (dragId == null || dragId === id) return;
    e.preventDefault();
    dragOverId = id;
  }
  function onDrop(_e: DragEvent, id: number) {
    if (dragId == null) return;
    const targetIdx = project.data.operations.findIndex((o) => o.id === id);
    if (targetIdx >= 0) project.reorderOperation(dragId, targetIdx);
    dragId = null;
    dragOverId = null;
  }
  function onDragEnd() {
    dragId = null;
    dragOverId = null;
  }

  /// Listbox arrow-key nav with Alt-Up/Down to reorder rows (the
  /// drag-grip's mouse-only counterpart). Roving tabindex
  /// on each row: only the selected op is in the tab order.
  function onListKey(e: KeyboardEvent) {
    // Navigate/reorder over the VISIBLE ops (respects the two-sided
    // grouping + filter). Single-sided this is just project.data.operations.
    const ops = visibleOps;
    if (ops.length === 0) return;
    const curIdx = Math.max(
      0,
      ops.findIndex((o) => o.id === project.sel.selectedOpId),
    );
    // Alt + Arrow: reorder — keyboard counterpart to drag-grip. Checked
    // BEFORE the bare-arrow navigation branches below, because both keys
    // overlap and the bare branches would otherwise swallow the event.
    if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      const dir = e.key === 'ArrowDown' ? 1 : -1;
      const dest = Math.max(0, Math.min(ops.length - 1, curIdx + dir));
      if (dest !== curIdx) {
        // Move to the GLOBAL array slot of the adjacent visible op, so
        // "move down" swaps with the neighbour the user actually sees even
        // when grouping/filtering reorders the display away from raw order.
        const globalDest = project.data.operations.findIndex((o) => o.id === ops[dest].id);
        if (globalDest >= 0) {
          project.reorderOperation(ops[curIdx].id, globalDest);
          e.preventDefault();
        }
      }
      return;
    }
    let nextIdx = curIdx;
    if (e.key === 'ArrowDown') nextIdx = Math.min(ops.length - 1, curIdx + 1);
    else if (e.key === 'ArrowUp') nextIdx = Math.max(0, curIdx - 1);
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = ops.length - 1;
    else return;
    e.preventDefault();
    selectOp(ops[nextIdx].id);
    // Move focus onto the newly-selected row to match the tabindex flip.
    queueMicrotask(() => {
      (e.currentTarget as HTMLElement | null)
        ?.querySelector<HTMLElement>(`[data-op-row-id="${ops[nextIdx].id}"] [role="option"]`)
        ?.focus();
    });
  }
</script>

<div class="ops" class:collapsed={!active}>
  <!-- Dropped nested `role="button" tabindex="0"` on the
       header — the caret + add buttons inside are already focusable, so
       the wrapper-button created duplicate Tab stops + an Enter shortcut
       that overlapped with the caret's own activate behavior.
       Shape matches TextList/Stock .group-head — grid
       layout with accent-tinted bg + border so the three accordion
       panels read as one design language. -->
  <!-- a11y note: the wrapper div is a mouse-convenience click
       area for the whole header row. Keyboard activation lives on the
       inner .caret-btn (focusable <button> that calls onActivate); this
       wrapper is intentionally not in the Tab sequence so it doesn't
       create a duplicate Tab stop or Enter shortcut that overlaps with
       the caret's own activation. -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div class="group-head" onclick={onActivate}>
    <button
      class="caret-btn"
      onclick={(e) => {
        e.stopPropagation();
        onActivate();
      }}
      title={active ? t('oplist.collapse.title') : t('oplist.expand.title')}
      aria-label={active ? t('oplist.collapse.aria') : t('oplist.activate.aria')}
    >
      {active ? '▾' : '▸'}
    </button>
    <span class="group-name">{t('oplist.title')}</span>
    <span class="group-count" title={t('oplist.count.title')}>{project.data.operations.length}</span
    >
    <button
      class="add-btn"
      onclick={(e) => {
        e.stopPropagation();
        if (!active) onActivate();
        pickerOpen = !pickerOpen;
      }}
      title={t('oplist.add.title')}
      aria-label={t('oplist.add.aria')}
    >
      +
    </button>
  </div>

  {#if active}
    {#if pickerOpen}
      <div class="picker-host">
        <OpKindPicker onPick={pick} />
      </div>
    {/if}

    {#if project.data.operations.length > 1}
      <!-- Project-level tool-change-order optimization. Groups
           consecutive same-tool ops so a T1/T2/T1 program emits one
           tool change instead of two. Pin individual ops (in the op
           panel) to lock a stability-critical order. -->
      <label class="group-by-tool" title={t('oplist.group_by_tool.title')}>
        <input
          type="checkbox"
          checked={project.data.groupOpsByTool}
          onchange={(e) => project.setGroupOpsByTool((e.currentTarget as HTMLInputElement).checked)}
        />
        {t('oplist.group_by_tool')}
      </label>
    {/if}

    <!-- One op row, factored into a snippet so both the flat (single-sided)
         list and the two-sided Front/Back grouping render identical rows. -->
    {#snippet opRow(op: OpEntry)}
      {@const status = statusFor(op)}
      {@const selected = project.sel.selectedOpId === op.id}
      {@const dragOver = dragOverId === op.id}
      {@const orphans = orphansFor(op)}
      {@const hasOrphans = orphans.objectIds.length > 0 || orphans.layers.length > 0}
      <li
        class:selected
        class:drag-over={dragOver}
        class:op-disabled={!op.enabled}
        data-op-row-id={op.id}
      >
        <div
          class="row"
          ondragover={(e) => onDragOver(e, op.id)}
          ondrop={(e) => onDrop(e, op.id)}
          onclick={() => selectOp(op.id)}
          onkeydown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') selectOp(op.id);
          }}
          role="option"
          tabindex={selected ? 0 : -1}
          aria-selected={selected}
        >
          <span
            class="grip"
            draggable="true"
            ondragstart={(e) => onDragStart(e, op.id)}
            ondragend={onDragEnd}
            title={t('oplist.grip.title')}
            aria-hidden="true">⋮⋮</span
          >
          <input
            type="checkbox"
            checked={op.enabled}
            onclick={(e) => e.stopPropagation()}
            onchange={(e) =>
              project.updateOperation(op.id, {
                enabled: (e.currentTarget as HTMLInputElement).checked,
              })}
          />
          <span class="caret" aria-hidden="true">{selected ? '▾' : '▸'}</span>
          <span
            class="ico"
            title={`${kindLabel(op.kind)} — ${pickerHelp(op.kind)}`}
            aria-label={`${kindLabel(op.kind)} — ${pickerHelp(op.kind)}`}
            style:color={op.kind === 'pause' ? null : opSourceCss(op.id, selected)}
            >{KIND_ICON[op.kind]}</span
          >
          <span class="name">{op.name}</span>
          <span class="tool"
            >{#if isProgramOnlyOp(op.kind)}
              <!-- Program-only ops carry no cutter. Render
                       a dash with the kind label so the row reads as
                       a deliberate program-flow building block instead
                       of an unconfigured cutting op. -->
              — {kindLabel(op.kind).toLowerCase()} —
            {:else}
              {toolName(op.toolId)}
            {/if}</span
          >
          {#if opHasPanelWarning(op)}
            <button
              type="button"
              class="status {status.tone} status-btn"
              use:longpressTooltip
              title={t('oplist.status_btn.title', { reason: status.reason })}
              aria-label={t('oplist.status_btn.aria', { name: op.name })}
              onclick={(e) => {
                e.stopPropagation();
                warningFocus.focus(op.id);
              }}>{status.label}</button
            >
          {:else}
            <span class="status {status.tone}" title={status.reason}>{status.label}</span>
          {/if}
          {#if hasOrphans}
            <button
              class="repick"
              disabled={project.sel.selectedObjects.size === 0}
              onclick={(e) => {
                e.stopPropagation();
                repickFromSelection(op.id);
              }}
              title={project.sel.selectedObjects.size === 0
                ? t('oplist.repick.title_empty', {
                    objects: orphans.objectIds.length,
                    layers: orphans.layers.length
                      ? t('oplist.repick.layers_suffix', { count: orphans.layers.length })
                      : '',
                  })
                : t('oplist.repick.title_ready', { count: project.sel.selectedObjects.size })}
              aria-label={t('oplist.repick.aria', { name: op.name })}
            >
              {t('oplist.repick')}
            </button>
          {/if}
          <button
            class="dup"
            use:longpressTooltip
            onclick={(e) => {
              e.stopPropagation();
              project.duplicateOperation(op.id);
            }}
            title={t('oplist.duplicate.title')}
            aria-label={t('oplist.duplicate.aria', { name: op.name })}>⎘</button
          >
          <button
            class="del"
            use:longpressTooltip
            onclick={(e) => {
              e.stopPropagation();
              project.removeOperation(op.id);
            }}
            title={t('oplist.delete.title')}
            aria-label={t('oplist.delete.aria', { name: op.name })}>×</button
          >
        </div>
        {#if selected}
          <div class="props">
            <OpPropertiesPanel embedded />
          </div>
        {/if}
      </li>
    {/snippet}

    {#if twoSided && project.data.operations.length > 0}
      <!-- Stock-face filter chips (All / Front / Back). Only shown for
           two-sided jobs; single-sided projects never see them. -->
      <div class="side-filter" role="group" aria-label={t('oplist.filter.title')}>
        {#each SIDE_FILTERS as f (f.value)}
          <button
            type="button"
            class:active={sideFilter === f.value}
            aria-pressed={sideFilter === f.value}
            title={t('oplist.filter.title')}
            onclick={() => (sideFilter = f.value)}>{t(f.labelKey)}</button
          >
        {/each}
      </div>
    {/if}

    {#if project.data.operations.length === 0}
      <div class="empty-card">
        <p class="empty-title">{t('oplist.empty.title')}</p>
        <p class="empty-sub">{t('oplist.empty.sub')}</p>
        <button class="primary-cta" type="button" onclick={() => (pickerOpen = true)}>
          {t('oplist.empty.cta')}
        </button>
      </div>
    {:else}
      <ul role="listbox" class="ops-list" tabindex="-1" onkeydown={onListKey}>
        {#each visibleOps as op, i (op.id)}
          <!-- Front/Back section header: rendered when the side changes as we
               scan the display list. Two-sided jobs only. -->
          {#if twoSided && (i === 0 || opSide(visibleOps[i - 1]) !== opSide(op))}
            {@const side = opSide(op)}
            <li class="side-head" role="presentation">
              <span class="side-name"
                >{side === 'back' ? t('oplist.side.back') : t('oplist.side.front')}</span
              >
              <span class="side-badge" title={t('oplist.side.count.title')}
                >{side === 'back' ? backOps.length : frontOps.length}</span
              >
            </li>
          {/if}
          {@render opRow(op)}
        {/each}
        {#if visibleOps.length === 0}
          <li class="side-empty" role="presentation">{t('oplist.filter.empty')}</li>
        {/if}
      </ul>
    {/if}
  {/if}
</div>

<AddOpDialogs which={addDialog} onClose={() => (addDialog = null)} />

<style>
  /* Project-level tool-grouping toggle above the ops list. */
  .group-by-tool {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.8rem;
    color: var(--text-muted, var(--text));
    margin: 0 0 0.5rem;
    cursor: pointer;
    user-select: none;
  }
  .group-by-tool input {
    margin: 0;
  }
  /* Two-sided (flip-stock) face controls. Rendered only when the stock
     carries a flip registration — single-sided projects never see them. */
  .side-filter {
    display: inline-flex;
    gap: 0.3rem;
    margin: 0 0 0.5rem;
  }
  .side-filter button {
    background: var(--bg-elevated);
    color: var(--text-muted);
    border: 1px solid var(--border);
    border-radius: 1rem;
    padding: 0.1rem 0.6rem;
    font-size: 0.72rem;
    line-height: 1.5;
    cursor: pointer;
  }
  .side-filter button:hover {
    color: var(--text);
    border-color: var(--accent);
  }
  .side-filter button.active {
    background: color-mix(in srgb, var(--accent) 16%, var(--bg-elevated));
    border-color: var(--accent);
    color: var(--text-strong);
    font-weight: 600;
  }
  /* Front/Back section header between runs of same-side ops. */
  .side-head {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    margin: 0.35rem 0 0.1rem;
    padding: 0 0.15rem;
    font-size: 0.68rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-muted);
  }
  .side-head:first-child {
    margin-top: 0;
  }
  .side-badge {
    font-size: 0.66rem;
    font-weight: 600;
    padding: 0 0.3rem;
    background: var(--bg-app);
    color: var(--text-muted);
    border-radius: 10px;
    line-height: 1.5;
  }
  /* Shown when a face filter hides every op (e.g. no back ops yet). */
  .side-empty {
    padding: 0.5rem 0.3rem;
    font-size: 0.72rem;
    color: var(--text-muted);
    font-style: italic;
  }
  .ops {
    width: 100%;
    height: 100%;
    background: var(--bg-panel);
    color: var(--text);
    border-left: 1px solid var(--border);
    overflow-y: auto;
    padding: 0.55rem 0.6rem 0.8rem;
    box-sizing: border-box;
    min-width: 0;
  }
  /* When collapsed by the accordion, the panel shrinks to its header
     strip — no body padding, no scroll bar. */
  .ops.collapsed {
    overflow-y: visible;
    padding: 0.25rem 0.6rem;
    height: auto;
  }
  .ops.collapsed .group-head {
    margin-bottom: 0;
  }
  /* Base shape lives in app.css `.group-head` / `.caret-btn`; only the
     per-panel grid + bottom margin are local. */
  .group-head {
    grid-template-columns: auto 1fr auto auto;
    margin-bottom: 0.4rem;
  }
  .group-name {
    color: var(--text-strong);
    font-weight: 600;
  }
  .group-count {
    color: var(--text-muted);
    font-size: 0.72rem;
    padding: 0 0.3rem;
    background: var(--bg-app);
    border-radius: 10px;
    line-height: 1.4;
  }
  .add-btn {
    background: var(--bg-elevated);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 3px;
    padding: 0.05rem 0.5rem;
    font-size: 0.95rem;
    line-height: 1;
    cursor: pointer;
  }
  .add-btn:hover {
    background: color-mix(in srgb, var(--accent) 14%, var(--bg-elevated));
    border-color: var(--accent);
    color: var(--text-strong);
  }
  .picker-host {
    margin-bottom: 0.4rem;
  }
  .ico {
    font-size: 0.95rem;
    color: var(--accent-strong);
    width: 1rem;
    text-align: center;
  }
  .empty-card {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 0.35rem;
    padding: 0.75rem 0.7rem;
    margin: 0.4rem 0;
    border: 1px dashed var(--border);
    border-radius: 5px;
    background: color-mix(in srgb, var(--accent) 4%, var(--bg-panel));
    text-align: center;
  }
  .empty-title {
    margin: 0;
    color: var(--text-strong);
    font-size: 0.82rem;
    font-weight: 600;
  }
  .empty-sub {
    margin: 0;
    color: var(--text-muted);
    font-size: 0.72rem;
    line-height: 1.3;
  }
  .primary-cta {
    margin-top: 0.3rem;
    background: var(--accent);
    color: #fff;
    border: 0;
    padding: 0.35rem 0.7rem;
    border-radius: 4px;
    font-size: 0.82rem;
    font-weight: 600;
    cursor: pointer;
  }
  .primary-cta:hover {
    background: var(--accent-strong);
  }
  ul.ops-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  li {
    margin: 0;
  }
  li.op-disabled .row {
    opacity: 0.55;
  }
  .row {
    display: grid;
    /* Columns: grip · enable · caret · icon · name(1fr) · tool · status ·
       [Re-pick] · duplicate · delete. The Re-pick button is conditional,
       so the row has 9 or 10 children — the trailing `auto` reserves the
       10th track so the delete `×` never wraps to a second line when
       Re-pick shows (empty/collapsed otherwise). */
    grid-template-columns: auto auto auto auto minmax(0, 1fr) minmax(0, auto) auto auto auto auto;
    align-items: center;
    gap: 0.35rem;
    padding: 0.25rem 0.4rem;
    border: 1px solid var(--border);
    border-radius: 3px;
    background: var(--bg-elevated);
    cursor: pointer;
    font-size: 0.78rem;
  }
  .row:hover {
    background: color-mix(in srgb, var(--accent) 8%, var(--bg-elevated));
  }
  li.selected > .row {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 14%, var(--bg-elevated));
    color: var(--text-strong);
  }
  li.drag-over > .row {
    border-top: 2px solid var(--accent);
  }
  .grip {
    cursor: grab;
    color: var(--text-muted);
    font-size: 0.85rem;
    line-height: 0.8;
    padding: 0 0.15rem;
  }
  .grip:hover {
    color: var(--text);
  }
  .caret {
    color: var(--text-muted);
    width: 0.8rem;
    font-size: 0.7rem;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tool {
    color: var(--text-muted);
    font-size: 0.72rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .status {
    width: 1rem;
    text-align: center;
    line-height: 1;
    font-size: 0.85rem;
    font-weight: 600;
  }
  .status.ok {
    color: var(--success);
  }
  .status.warn {
    color: var(--warn);
  }
  .status.bad {
    color: var(--error);
  }
  /* Status badge as a button when it links to a panel warning. */
  .status-btn {
    background: transparent;
    border: 0;
    padding: 0;
    cursor: pointer;
  }
  .status-btn:hover {
    filter: brightness(1.25);
  }
  .status-btn:focus-visible {
    outline: 1px solid var(--accent);
    outline-offset: 1px;
    border-radius: 2px;
  }
  .dup,
  .del {
    /* WCAG ≥24×24 hit target — was padding: 0 0.25rem on a 0.9 rem
       glyph, ~14-18 px tall depending on row gap. */
    background: transparent;
    border: 0;
    color: var(--text-muted);
    cursor: pointer;
    font-size: 0.9rem;
    line-height: 1;
    padding: 0;
    min-width: 24px;
    min-height: 24px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 3px;
  }
  .dup:hover {
    color: var(--text);
    background: var(--bg-elevated);
  }
  .del:hover {
    color: var(--error);
    background: color-mix(in srgb, var(--error) 12%, transparent);
  }
  /* Inline Re-pick shortcut on rows whose source references
     objects / layers that no longer exist in the current import.
     Disabled state surfaces a tooltip telling the user to select
     objects first. */
  .repick {
    background: color-mix(in srgb, var(--warn) 22%, transparent);
    color: var(--text-strong);
    border: 1px solid color-mix(in srgb, var(--warn) 50%, var(--border));
    border-radius: 3px;
    padding: 0.05rem 0.4rem;
    font-size: 0.7rem;
    line-height: 1.4;
    cursor: pointer;
    white-space: nowrap;
  }
  .repick:hover:not(:disabled) {
    background: color-mix(in srgb, var(--warn) 35%, transparent);
  }
  .repick:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
  .props {
    margin: 0.2rem 0 0.4rem 0.5rem;
    padding-left: 0.3rem;
    border-left: 2px solid color-mix(in srgb, var(--accent) 35%, transparent);
  }
  input[type='checkbox'] {
    accent-color: var(--accent);
  }
</style>
