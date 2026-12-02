import { useState } from 'react';

export function useSidebarGroupDrag(groupIds, onReorder) {
  const [source, setSource] = useState(null);
  const [target, setTarget] = useState(null);
  const sourceIndex = groupIds.indexOf(source);

  function end() {
    setSource(null);
    setTarget(null);
  }

  return id => {
    const index = groupIds.indexOf(id);
    if (!onReorder || index < 0) return { dragging: false, props: { draggable: false } };
    const canDrop = sourceIndex >= 0 && source !== id;
    return { dragging: source === id, props: {
      draggable: true,
      'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown',
      'data-drop-position': canDrop && target === id ? (sourceIndex < index ? 'after' : 'before') : undefined,
      onKeyDown(event) {
        if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
        const neighbor = groupIds[index + (event.key === 'ArrowUp' ? -1 : 1)];
        if (neighbor === undefined) return;
        event.preventDefault();
        onReorder(id, neighbor);
      },
      onDragStart(event) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', id);
        setSource(id);
      },
      onDragOver(event) {
        if (!canDrop) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        setTarget(id);
      },
      onDragLeave(event) {
        if (target === id && !event.currentTarget.contains(event.relatedTarget)) setTarget(null);
      },
      onDrop(event) {
        if (!canDrop) return;
        event.preventDefault();
        end();
        onReorder(source, id);
      },
      onDragEnd: end,
    } };
  };
}
