/**
 * The viewer as an anywidget (marimo, Jupyter): synced traits in, `state` trait out, so
 * a marimo cell that reads `state` re-runs as the view settles.
 */
import { createViewer, viewerInput } from './createViewer';

/** The slice of anywidget's model this widget uses. */
interface WidgetModel {
  get(name: string): unknown;
  set(name: string, value: unknown): void;
  save_changes(): void;
  on(event: string, callback: () => void): void;
  off(event: string, callback: () => void): void;
}

const INPUT_TRAITS = ['store_url', 'coordinate_system', 'elements', 'backend'] as const;

function render({ model, el }: { model: WidgetModel; el: HTMLElement }): () => void {
  const container = document.createElement('div');
  container.style.height = `${Number(model.get('height')) || 480}px`;
  el.append(container);
  const viewer = createViewer(container);

  const sync = () => {
    // Python sends None for unset optional traits.
    const raw = Object.fromEntries(
      INPUT_TRAITS.map((name) => [name, model.get(name) ?? undefined] as const)
    );
    const parsed = viewerInput.safeParse(raw);
    if (parsed.success && parsed.data.store_url) viewer.setInput(parsed.data);
  };
  const resize = () => {
    container.style.height = `${Number(model.get('height')) || 480}px`;
  };
  for (const name of INPUT_TRAITS) model.on(`change:${name}`, sync);
  model.on('change:height', resize);
  const unsubscribe = viewer.subscribe((state) => {
    model.set('state', state);
    model.save_changes();
  });
  sync();

  return () => {
    for (const name of INPUT_TRAITS) model.off(`change:${name}`, sync);
    model.off('change:height', resize);
    unsubscribe();
    viewer.destroy();
  };
}

export default { render };
