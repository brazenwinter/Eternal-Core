// The full Activities page (hold R3, Core 2.0.0) opens over whatever tab is showing, like Achievements.
import { create } from "zustand";
import { useStore } from "../../store";

export const useActivitiesPage = create<{ open: boolean }>(() => ({ open: false }));

export function openActivitiesPage() {
  useStore.setState({ overlay: null, detailsId: null, gameMenu: null });
  useActivitiesPage.setState({ open: true });
}

export function closeActivitiesPage() {
  useActivitiesPage.setState({ open: false });
}
