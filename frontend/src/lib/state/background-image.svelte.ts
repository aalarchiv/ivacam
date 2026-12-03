/// Reference / background image state (trace-over bitmap).
///
/// Lives outside the project file on purpose: a photo is for tracing, never
/// part of the machining data, so it must not travel into saved projects,
/// G-code or the pipeline. Session-only, cleared with the app.

export interface BackgroundImageState {
  visible: boolean;
  /// Bottom-left corner on the stock, mm.
  x: number;
  y: number;
  /// Placed size, mm.
  widthMm: number;
  heightMm: number;
  /// CCW degrees around the image centre.
  rotationDeg: number;
  opacity: number;
  name: string | null;
}

function defaults(): BackgroundImageState {
  return {
    visible: true,
    x: 0,
    y: 0,
    widthMm: 100,
    heightMm: 100,
    rotationDeg: 0,
    opacity: 0.35,
    name: null,
  };
}

class BackgroundImageStore {
  state = $state<BackgroundImageState>(defaults());
  element = $state<HTMLImageElement | null>(null);

  async load(file: File): Promise<void> {
    const url = URL.createObjectURL(file);
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('image decode failed'));
      img.src = url;
    });
    this.element = img;
    const aspect = img.naturalHeight / Math.max(1, img.naturalWidth);
    const width = 100;
    this.state = {
      ...this.state,
      visible: true,
      name: file.name,
      widthMm: width,
      heightMm: width * aspect,
    };
  }

  clear(): void {
    this.element = null;
    this.state = defaults();
  }
}

export const backgroundImage = new BackgroundImageStore();
