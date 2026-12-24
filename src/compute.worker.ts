import { Compute, type Ask } from './compute';

const c = new Compute();
self.onmessage = (e: MessageEvent<{ id: number; ask: Ask }>) => {
  const { id, ask } = e.data;
  try { self.postMessage({ id, value: c.answer(ask) }); } catch (err) { self.postMessage({ id, error: String((err as Error)?.message ?? err) }); }
};
