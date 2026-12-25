/// <reference types="vite/client" />

declare module 'virtual:hexbuddy-catalog' {
  export const CATALOG_NAMES: {
    heroes: Record<string, string>
    items: Record<string, string>
    augments: Record<string, string>
  }
}
