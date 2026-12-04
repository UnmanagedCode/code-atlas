// Display names for element kinds. The kinds themselves are the backend's KINDS.
import { KINDS } from '@shared/model/schema.js';

export const KIND_LIST: readonly string[] = KINDS;

export const KIND_INFO: Record<string, { label: string; plural: string; description: string }> = {
  actor: { label: 'Actor', plural: 'Actors', description: 'A person or role using the system' },
  ui: { label: 'UI', plural: 'UIs', description: 'A user-facing surface: page, app, CLI' },
  service: { label: 'Service', plural: 'Services', description: 'A running process that serves requests' },
  module: { label: 'Module', plural: 'Modules', description: 'A code unit inside a process' },
  store: { label: 'Store', plural: 'Stores', description: 'Persistent state: database, file store, cache' },
  queue: { label: 'Queue', plural: 'Queues', description: 'An asynchronous channel: queue, topic, event bus' },
  external: { label: 'External', plural: 'External systems', description: 'A system outside this codebase' },
};

export const kindLabel = (k: string | null | undefined) => (k && KIND_INFO[k]?.label) || 'Unknown';
