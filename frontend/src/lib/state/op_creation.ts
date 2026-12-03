import type { ProjectState } from './project.svelte';
import type { PickerKind } from '../components/OpKindPicker.svelte';
import { planMiter } from '../cam/miter';

/// Create a new operation from the current object selection and route it
/// through the history bus as a single undoable transaction. The
/// synthetic `pocket_outside` kind expands to a regular Pocket pre-filled
/// with a rectangular frame and difference-combine; every other kind maps
/// straight to `addOperation`.
///
/// Shared verbatim by the 2D (`EntityCanvas2D`) and 3D (`Scene3D`) canvas
/// context menus. `kindLabel` is the picker's display label for `kind`
/// (e.g. "Pocket") — passed in so this helper stays free of the UI label
/// map. Callers are responsible for checking the selection is non-empty
/// and for any post-create UI (e.g. bouncing the sidebar to Operations).
export function createOpFromSelection(
  project: ProjectState,
  kind: PickerKind,
  kindLabel: string,
  sel: number[],
): void {
  project.history.beginTransaction(`New ${kindLabel} from selection`);
  try {
    if (kind === 'qr') {
      // The QR generator needs its own dialog (data, module size, EC level);
      // creating an op from a canvas selection makes no sense here.
      project.cancelTransaction();
      return;
    }
    if (kind === 'dowel') {
      // Context-menu shortcut: the user already selected the hole circles, so
      // this is just a Drill op on that selection. The full generator (holes
      // + drill op from a layout) lives in the OperationsList dialog.
      const op = project.addOperation('drill');
      project.updateOperation(op.id, {
        name: 'Dübel',
        sourceLayers: null,
        sourceObjects: sel,
      });
    } else if (kind === 'miter') {
      // Context-menu shortcut: 45° miter at 5 mm with the first V-bit in the
      // library. The OperationsList dialog exposes angle/depth/tool properly.
      const vbit =
        project.data.tools.find((t) => t.kind === 'v_bit' && (t.tipAngleDeg ?? 0) > 0) ??
        project.data.tools[0];
      const plan = planMiter({
        faceAngleDeg: 45,
        depthMm: 5,
        tipAngleDeg: vbit?.tipAngleDeg ?? 60,
        tipDiameterMm: vbit?.tipDiameter ?? 0,
        toolDiameterMm: vbit?.diameter ?? 6,
      });
      const op = project.addOperation('chamfer');
      project.updateOperation(op.id, {
        name: 'Gehrung 45°',
        toolId: vbit?.id ?? op.toolId,
        depth: -plan.effectiveDepthMm,
        sourceLayers: null,
        sourceObjects: sel,
        chamferWidthMm: Math.max(0.05, plan.effectiveWidthMm),
      });
    } else if (kind === 'pocket_outside') {
      const endmill = project.data.tools.find((t) => t.kind === 'endmill') ?? project.data.tools[0];
      const toolDiameter = endmill?.diameter ?? 3;
      const op = project.addOperation('pocket');
      project.updateOperation(op.id, {
        name: 'Pocket Outside',
        toolId: endmill?.id ?? op.toolId,
        sourceLayers: null,
        sourceObjects: sel,
        sourceCombine: 'difference',
        frameShape: 'rectangle',
        framePaddingMm: 3 * toolDiameter,
        frameCornerRadiusMm: undefined,
      });
    } else {
      const op = project.addOperation(kind);
      project.updateOperation(op.id, {
        name: `${kindLabel} from selection`,
        sourceLayers: null,
        sourceObjects: sel,
      });
    }
    project.history.commitTransaction();
  } catch (e) {
    project.cancelTransaction();
    throw e;
  }
}
