/// <reference types="nativewind/types" />

// `../global.css` (NativeWind's Tailwind entry point) is imported for its side effect
// only in `app/_layout.tsx` — TS has no type information for a bare `.css` import.
declare module '*.css';
