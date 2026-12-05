import { useCallback, useImperativeHandle, useRef } from 'react';

function selectName(field) {
  if (field.disabled || field.readOnly) return;
  field.focus();
  field.select();
}

export function useEditorNameField(renameRef, reveal, disabled = false) {
  const field = useRef(null);
  const pending = useRef(false);

  useImperativeHandle(renameRef, () => ({ select() {
    if (disabled) return;
    if (field.current) selectName(field.current);
    else {
      pending.current = true;
      reveal();
    }
  } }), [reveal, disabled]);

  return useCallback(node => {
    field.current = node;
    if (node && pending.current) {
      pending.current = false;
      selectName(node);
    }
  }, []);
}
