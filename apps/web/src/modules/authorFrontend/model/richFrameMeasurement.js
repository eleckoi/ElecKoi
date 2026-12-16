// One instance per iframe load. A returning document can report its empty body
// before its scripts finish. Never replace the last good height with that sample,
// even when the row leaves the window again before frontend-ready arrives.
export function createRichFrameMeasurement(initialHeight, reportHeight, settled) {
  let ready = false, reported = false, measured, applied = initialHeight;
  function publish() {
    if (measured == null || (!ready && initialHeight != null)) return;
    if (applied !== measured) {
      applied = measured;
      reportHeight.current?.(applied);
    }
    if (ready && !reported) {
      reported = true;
      settled.current?.({ status: 'ready' });
    }
  }
  return {
    measure(value) {
      if (!Number.isFinite(value)) return;
      measured = Math.max(1, Math.ceil(value));
      publish();
    },
    ready() { ready = true; publish(); },
    fail(error) {
      if (reported) return;
      reported = true;
      settled.current?.({ status: 'error', error });
    },
  };
}
