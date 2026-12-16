import { createContext } from 'react';
import type { Task } from '../../src/domain/model';
export const ReplyLinks = createContext<{
  tasks: Task[];
  task: (task: Task) => void;
  schedule: (day?: string, time?: string) => void;
} | null>(null);

const indices = new WeakMap<Task[], Map<string, Task[]>>();
export function taskIndex(rows: Task[]) {
  const cached = indices.get(rows);
  if (cached) return cached;
  const index = new Map<string, Task[]>();
  for (const task of rows) {
    if (!task.title.trim()) continue;
    const key = task.title[0];
    const group = index.get(key) ?? [];
    group.push(task);
    index.set(key, group);
  }
  for (const group of index.values()) group.sort((a, b) => b.title.length - a.title.length);
  indices.set(rows, index);
  return index;
}
