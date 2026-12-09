import { create } from "zustand";

export const useArtworkStore = create((set) => ({
  open: false,

  expand: () =>
    set((state) =>
      state.open
        ? state
        : {
            open: true,
          },
    ),

  collapse: () =>
    set((state) =>
      state.open
        ? {
            open: false,
          }
        : state,
    ),
}));
