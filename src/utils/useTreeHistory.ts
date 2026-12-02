import { useState, useCallback, useEffect, useRef } from 'react';

interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
}

export function useTreeHistory<T>(initialValue: () => T, maxHistory = 40) {
  const [state, setState] = useState<HistoryState<T>>(() => ({
    past: [],
    present: initialValue(),
    future: [],
  }));

  const presentRef = useRef<T>(state.present);
  presentRef.current = state.present;

  const setTree = useCallback(
    (updater: T | ((prev: T) => T), options?: { skipHistory?: boolean }) => {
      setState((prev) => {
        const next =
          typeof updater === 'function'
            ? (updater as (p: T) => T)(prev.present)
            : updater;
        if (next === prev.present) return prev;
        if (options?.skipHistory) {
          return { ...prev, present: next };
        }
        const nextPast = [...prev.past, prev.present].slice(-maxHistory);
        return {
          past: nextPast,
          present: next,
          future: [],
        };
      });
    },
    [maxHistory]
  );

  const pushPastSnapshot = useCallback(
    (snapshot: T) => {
      setState((prev) => {
        if (snapshot === prev.present) return prev;
        const nextPast = [...prev.past, snapshot].slice(-maxHistory);
        return {
          ...prev,
          past: nextPast,
          future: [],
        };
      });
    },
    [maxHistory]
  );

  const undo = useCallback(() => {
    setState((prev) => {
      if (prev.past.length === 0) return prev;
      const previous = prev.past[prev.past.length - 1];
      return {
        past: prev.past.slice(0, -1),
        present: previous,
        future: [prev.present, ...prev.future].slice(0, maxHistory),
      };
    });
  }, [maxHistory]);

  const redo = useCallback(() => {
    setState((prev) => {
      if (prev.future.length === 0) return prev;
      const next = prev.future[0];
      return {
        past: [...prev.past, prev.present].slice(-maxHistory),
        present: next,
        future: prev.future.slice(1),
      };
    });
  }, [maxHistory]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const key = e.key.toLowerCase();
        if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          undo();
        } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
          e.preventDefault();
          redo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo]);

  return {
    tree: state.present,
    presentRef,
    setTree,
    pushPastSnapshot,
    undo,
    redo,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
  };
}
