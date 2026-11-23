export function getCurrentWindow() {
  return {
    isMaximized: async () => false,
    isMinimized: async () => document.hidden,
    minimize: async () => {},
    toggleMaximize: async () => {},
    close: async () => {},
    onResized: async (_callback: () => void) => () => {},
    onFocusChanged: async (_callback: () => void) => () => {},
  };
}
export function getCurrentWebviewWindow() {
  return { setBackgroundColor: async (_color: string) => {} };
}
