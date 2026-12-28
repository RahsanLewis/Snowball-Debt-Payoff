"use client";

import { useEffect } from "react";

// Draws nothing. For the landing page of a site that offers only the demo; the demo's own pages wake
// the detector from provider.tsx. The real app must never draw this. Next loads this file on its landing
// page all the same, so the code that calls the detector is loaded only once this is drawn.
export function WakeOnOpen() {
  useEffect(() => { import("@/demo/wake-detector").then(({ wakeDetector }) => wakeDetector(), () => {}); }, []);
  return null;
}
