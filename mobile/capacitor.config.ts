import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'org.localworkbench.mobile',
  appName: 'Local Workbench',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    hostname: 'workbench.zoujunyispace.cn',
  },
  android: {
    allowMixedContent: false,
    backgroundColor: '#000000',
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
    },
  },
};

export default config;
