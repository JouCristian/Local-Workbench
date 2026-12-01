export const scopedDemoKey = (key: string, uid?: string) => (uid ? `${key}:cloud:${uid}` : key);
