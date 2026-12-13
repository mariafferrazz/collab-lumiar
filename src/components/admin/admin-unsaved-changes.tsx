"use client";

import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
} from "react";

type Draft = { isDirty: () => boolean; discard: () => void };
type RegisterDraft = (draft: Draft) => () => void;
const DraftRegistry = createContext<RegisterDraft | null>(null);

export function useAdminUnsavedChanges(draft: Draft) {
  const register = useContext(DraftRegistry);
  const { isDirty, discard } = draft;
  useEffect(
    () => register?.({ isDirty, discard }),
    [register, isDirty, discard],
  );
}

export function AdminUnsavedChanges({ children }: { children: ReactNode }) {
  const drafts = useRef(new Set<Draft>());
  const register = useRef<RegisterDraft>((draft) => {
    drafts.current.add(draft);
    return () => {
      drafts.current.delete(draft);
    };
  });

  useEffect(() => {
    function allowNavigation() {
      const pending = [...drafts.current].filter((draft) => draft.isDirty());
      if (!pending.length) return true;
      if (
        !window.confirm("Há alterações não salvas. Deseja descartá-las e sair?")
      )
        return false;
      for (const draft of pending) draft.discard();
      return true;
    }

    function confirmLink(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>("a[href]");
      if (
        !link ||
        (link.target && link.target !== "_self") ||
        link.hasAttribute("download")
      )
        return;
      const destination = new URL(link.href);
      if (
        destination.origin !== location.origin ||
        (destination.pathname === location.pathname &&
          destination.search === location.search)
      )
        return;
      if (!allowNavigation()) {
        event.preventDefault();
        event.stopPropagation();
      }
    }

    function confirmUnload(event: BeforeUnloadEvent) {
      if ([...drafts.current].some((draft) => draft.isDirty())) {
        event.preventDefault();
      }
    }

    function confirmHistory(event: Event) {
      if (
        "navigationType" in event &&
        event.navigationType === "traverse" &&
        event.cancelable &&
        !("hashChange" in event && event.hashChange) &&
        !allowNavigation()
      )
        event.preventDefault();
    }

    const navigation = (window as Window & { navigation?: EventTarget })
      .navigation;
    document.addEventListener("click", confirmLink, true);
    window.addEventListener("beforeunload", confirmUnload);
    navigation?.addEventListener("navigate", confirmHistory);
    return () => {
      document.removeEventListener("click", confirmLink, true);
      window.removeEventListener("beforeunload", confirmUnload);
      navigation?.removeEventListener("navigate", confirmHistory);
    };
  }, []);

  return (
    <DraftRegistry.Provider value={register.current}>
      {children}
    </DraftRegistry.Provider>
  );
}
